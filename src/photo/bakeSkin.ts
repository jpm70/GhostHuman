import * as THREE from 'three';
import type { CharacterParams } from '../types/character';
import type { PhotoSkin } from '../three/mpfb2Builder';
import type { StudioEngine } from '../three/studioEngine';
import { FaceField, facePointsOn, landmarkSource } from './faceField';
import { colorGap } from './colors';
import { BROW_TOPS, cropImage, type FittedPhoto } from './fitFace';
import { project, solveLinear, toThreeCamera } from './pinhole';

/** Lado del mapa de piel al que se pasa la foto. */
const ATLAS = 4096;
/** Lado máximo del recorte de la foto que se conserva. */
const PHOTO_SIDE = 2048;

/** Contorno de la cara en los puntos de MediaPipe. */
const OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150,
  136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];
const LOWER_OVAL = OVAL.slice(7, 30);

const TO_LINEAR = Float32Array.from({ length: 256 }, (_, v) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});
const TO_SRGB = Uint8ClampedArray.from({ length: 4097 }, (_, v) => {
  const l = v / 4096;
  return Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
});
const encode = (linear: number): number => TO_SRGB[Math.max(0, Math.min(4096, Math.round(linear * 4096)))];

const smooth = THREE.MathUtils.smoothstep;
type Rgb = [number, number, number];

function pixelsOf(canvas: HTMLCanvasElement): Uint8ClampedArray {
  return canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height).data;
}

function makeCanvas(width: number, height = width): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext('2d', { willReadFrequently: true })!];
}

/** Color lineal medio alrededor de un píxel. */
function sampleArea(data: Uint8ClampedArray, side: number, x: number, y: number, radius: number): Rgb | null {
  const sum: Rgb = [0, 0, 0];
  let n = 0;
  for (let j = Math.round(y) - radius; j <= Math.round(y) + radius; j++) {
    for (let i = Math.round(x) - radius; i <= Math.round(x) + radius; i++) {
      if (i < 0 || j < 0 || i >= side || j >= side) continue;
      const o = (j * side + i) * 4;
      for (let c = 0; c < 3; c++) sum[c] += TO_LINEAR[data[o + c]];
      n++;
    }
  }
  return n ? [sum[0] / n, sum[1] / n, sum[2] / n] : null;
}

const median = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
const luminance = (c: ArrayLike<number>): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Luz según hacia dónde mira la piel: armónicos esféricos de segundo orden. */
function lightBasis(x: number, y: number, z: number): number[] {
  return [1, x, y, z, x * y, y * z, x * z, x * x - y * y, 3 * z * z - 1];
}

/** Ajuste robusto: cejas, barba, labios o brillos no son luz y pesan menos en cada vuelta. */
function robustFit(bases: number[][], values: number[], ridge: (term: number) => number): number[] {
  const size = bases[0].length;
  let solution = new Array<number>(size).fill(0);
  solution[0] = median([...values]);
  for (let round = 0; round < 8; round++) {
    const errors = bases.map((b, i) => values[i] - b.reduce((s, v, k) => s + v * solution[k], 0));
    const spread = Math.max(1e-4, median(errors.map(Math.abs)) * 1.5);
    const A = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    const b = new Array<number>(size).fill(0);
    bases.forEach((basis, i) => {
      const w = 1 / (1 + (errors[i] / spread) ** 2);
      for (let p = 0; p < size; p++) {
        b[p] += w * basis[p] * values[i];
        for (let q = 0; q < size; q++) A[p][q] += w * basis[p] * basis[q];
      }
    });
    for (let p = 1; p < size; p++) A[p][p] += bases.length * ridge(p);
    solution = solveLinear(A, b);
  }
  return solution;
}

/**
 * Ajusta la luz de una imagen a partir de muestras (color de la imagen / color de la piel).
 * La intensidad puede cambiar bastante con la orientación; el color de la luz, solo un poco.
 */
function fitLight(normals: number[][], ratios: Rgb[]): (x: number, y: number, z: number) => Rgb {
  const bases = normals.map((n) => lightBasis(n[0], n[1], n[2]));
  const strengths = ratios.map(luminance);
  const strength = robustFit(bases, strengths, (term) => (term < 4 ? 0.002 : 0.02));
  const short = bases.map((b) => b.slice(0, 4));
  const tint = [0, 1, 2].map((c) =>
    robustFit(short, ratios.map((r, i) => r[c] / Math.max(1e-4, strengths[i])), () => 0.02)
  );
  return (x, y, z) => {
    const basis = lightBasis(x, y, z);
    const total = strength.reduce((sum, s, k) => sum + s * basis[k], 0);
    return tint.map((t) => total * t.reduce((sum, s, k) => sum + s * basis[k], 0)) as Rgb;
  };
}

/** Zona aprovechable de la foto: el óvalo de la cara, sin el pelo que caiga sobre la frente. */
function usableMask(photo: FittedPhoto, side: number, crop: Uint8ClampedArray, skin: Rgb): Uint8ClampedArray {
  const k = side / photo.view.size;
  const at = (p: number) => [photo.targets[p * 2] * k, photo.targets[p * 2 + 1] * k] as const;
  const eyes = at(168);
  const chin = at(152);
  const faceSize = Math.hypot(chin[0] - eyes[0], chin[1] - eyes[1]);

  // El pelo que cae sobre la cara se reconoce por su color y porque viene de fuera; cejas, ojos y
  // barba también se parecen al pelo, pero no están unidos a él o quedan lejos del contorno.
  const CELL = Math.max(1, Math.round(faceSize / 160));
  const grid = Math.floor(side / CELL);
  const skinLum = luminance(skin);
  const skinRed = skin[0] / (skin[0] + skin[1] + skin[2]);
  const dark = new Uint8Array(grid * grid);
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const rgb = sampleArea(crop, side, (x + 0.5) * CELL, (y + 0.5) * CELL, CELL >> 1)!;
      const lum = luminance(rgb);
      const red = rgb[0] / (rgb[0] + rgb[1] + rgb[2] + 1e-4);
      let isHair = lum < skinLum * 0.42 || (lum < skinLum * 0.8 && Math.abs(red - skinRed) > 0.13);
      if (photo.hair) {
        const pixel = rgb.map(encode);
        isHair ||= colorGap(pixel, photo.hair.hair) < colorGap(pixel, photo.hair.skin) * 0.9;
      }
      if (isHair) dark[y * grid + x] = 1;
    }
  }
  const oval = OVAL.map(at).map(([x, y]) => [x / CELL, y / CELL]);
  const browLine = [...BROW_TOPS.map(at).map(([x, y]) => [x, y - faceSize * 0.08]), ...LOWER_OVAL.map(at)].map(
    ([x, y]) => [x / CELL, y / CELL]
  );
  // Por debajo de los ojos solo cuenta la franja del contorno: la barba forma parte de la cara
  const floor = (Math.max(at(33)[1], at(263)[1]) + faceSize * 0.12) / CELL;
  const middle = oval.map(([x, y]) => [
    eyes[0] / CELL + (x - eyes[0] / CELL) * 0.8,
    y,
  ]);
  const searched = (x: number, y: number) => y < floor || !insidePolygon(middle, x, y);
  const hair = new Uint8Array(grid * grid);
  const queue: number[] = [];
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const o = y * grid + x;
      if (dark[o] && !(insidePolygon(oval, x, y) && insidePolygon(browLine, x, y))) {
        hair[o] = 1;
        queue.push(o);
      }
    }
  }
  while (queue.length) {
    const o = queue.pop()!;
    const x = o % grid;
    for (const next of [x > 0 ? o - 1 : -1, x < grid - 1 ? o + 1 : -1, o - grid, o + grid]) {
      if (next < 0 || next >= hair.length || !dark[next] || hair[next]) continue;
      if (!searched(next % grid, Math.floor(next / grid))) continue;
      hair[next] = 1;
      queue.push(next);
    }
  }
  const [small, smallCtx] = makeCanvas(grid);
  const img = smallCtx.createImageData(grid, grid);
  for (let i = 0; i < hair.length; i++) {
    // Un margen alrededor: junto al mechón queda su sombra
    let near = false;
    for (let j = -4; j <= 4 && !near; j++) for (let k = -4; k <= 4; k++) near ||= hair[i + j * grid + k] === 1;
    img.data[i * 4 + 3] = near ? 0 : 255;
  }
  smallCtx.putImageData(img, 0, 0);
  const [hairless, hctx] = makeCanvas(side);
  hctx.drawImage(small, 0, 0, grid * CELL, grid * CELL);

  const trace = (ctx: CanvasRenderingContext2D) => {
    ctx.beginPath();
    OVAL.map(at).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  };
  const [soft, sctx] = makeCanvas(side);
  trace(sctx);
  sctx.clip();
  sctx.drawImage(hairless, 0, 0);
  const [out, octx] = makeCanvas(side);
  octx.filter = `blur(${(faceSize * 0.045).toFixed(1)}px)`;
  octx.drawImage(soft, 0, 0);
  // Se endurece tras difuminar para que el borde caiga hacia dentro de la zona válida
  const data = pixelsOf(out);
  const mask = new Uint8ClampedArray(side * side);
  for (let i = 0; i < mask.length; i++) mask[i] = 255 * smooth(data[i * 4 + 3] / 255, 0.5, 0.98);
  return mask;
}

export interface BakedSkin {
  skin: PhotoSkin;
  skinTone: string;
}

/**
 * Pasa la piel de las fotos al mapa de textura de la figura. La luz de cada foto se estima y se
 * retira, para que la cara reciba la del estudio y no quede iluminada dos veces.
 */
export function bakeSkin(engine: StudioEngine, params: CharacterParams, photos: FittedPhoto[]): BakedSkin {
  const figure = engine.figure;
  const { uvs, indices, sourceOf } = figure.skinLayout;
  const base = figure.getBasePositions();
  const neutral: CharacterParams = {
    ...params,
    pose: 'apose',
    hair: { ...params.hair, style: 'none' },
    face: { ...params.face, expression: 'neutral', skinWarmth: 0 },
  };
  const renderAs = (skinTone: string) => {
    const tinted = { ...neutral, face: { ...neutral.face, skinTone } };
    const { view } = photos[0];
    const drawn = engine.shootFigure(tinted, view.size, view.size, () => toThreeCamera(view));
    return { drawn: pixelsOf(drawn), plain: pixelsOf(figure.paintPlainSkin(tinted)) };
  };

  let reference = renderAs(params.face.skinTone);
  const world = figure.lastRig!.positions;
  const count = world.length / 3;

  // Normales de la malla fuente
  const normals = new Float32Array(world.length);
  const [e1, e2] = [new THREE.Vector3(), new THREE.Vector3()];
  const corner = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < indices.length; t += 3) {
    const v = [0, 1, 2].map((k) => sourceOf[indices[t + k]]);
    v.forEach((s, k) => corner[k].fromArray(world, s * 3));
    e1.subVectors(corner[1], corner[0]).cross(e2.subVectors(corner[2], corner[0]));
    for (const s of v) {
      normals[s * 3] += e1.x;
      normals[s * 3 + 1] += e1.y;
      normals[s * 3 + 2] += e1.z;
    }
  }
  for (let v = 0; v < count; v++) e1.fromArray(normals, v * 3).normalize().toArray(normals, v * 3);
  const uvOf = new Float32Array(count * 2);
  sourceOf.forEach((src, i) => uvOf.set([uvs[i * 2], uvs[i * 2 + 1]], src * 2));

  const exactField = new FaceField(facePointsOn(base), 0.015);
  const landmarks = facePointsOn(world);

  const prepared = photos.map((photo) => {
    const { view } = photo;
    const side = Math.min(PHOTO_SIDE, Math.max(view.size, Math.round(photo.crop.size)));
    const k = side / view.size;
    const pixels = pixelsOf(cropImage(photo.image, photo.crop, side));

    // Dónde cae cada vértice en la foto: la cámara más lo poco que no explica
    const residual = new Float32Array((landmarks.length / 3) * 2);
    for (let p = 0; p < residual.length / 2; p++) {
      const [x, y] = project(view, landmarks[p * 3], landmarks[p * 3 + 1], landmarks[p * 3 + 2]);
      residual[p * 2] = photo.targets[p * 2] - x;
      residual[p * 2 + 1] = photo.targets[p * 2 + 1] - y;
    }
    const nudge = exactField.evaluate(base, exactField.solve(residual, 2), 2);
    const eye = new THREE.Vector3(0, 0, view.distance)
      .applyQuaternion(view.rotation.clone().invert())
      .add(view.center);
    const spots = new Float32Array(count * 2);
    const plainSpots = new Float32Array(count * 2);
    const facing = new Float32Array(count);
    const depth = new Float32Array(count);
    for (let v = 0; v < count; v++) {
      const [x, y, z] = project(view, world[v * 3], world[v * 3 + 1], world[v * 3 + 2]);
      plainSpots[v * 2] = x;
      plainSpots[v * 2 + 1] = y;
      spots[v * 2] = (x + nudge[v * 2]) * k;
      spots[v * 2 + 1] = (y + nudge[v * 2 + 1]) * k;
      depth[v] = z;
      e1.fromArray(world, v * 3).sub(eye).negate().normalize();
      facing[v] = e1.dot(e2.fromArray(normals, v * 3));
    }

    // Lo que tapa la nariz u otra parte de la cara no se puede copiar de esta foto
    const GRID = 192;
    const nearest = new Float32Array(GRID * GRID).fill(-Infinity);
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((j) => sourceOf[indices[t + j]]);
      if (facing[a] + facing[b] + facing[c] <= 0) continue;
      const g = GRID / view.size;
      const [ax, ay, bx, by, cx, cy] = [a, b, c].flatMap((v) => [plainSpots[v * 2] * g, plainSpots[v * 2 + 1] * g]);
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-6) continue;
      for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= Math.min(GRID - 1, Math.max(ay, by, cy)); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(GRID - 1, Math.max(ax, bx, cx)); x++) {
          const w1 = ((x + 0.5 - ax) * (cy - ay) - (cx - ax) * (y + 0.5 - ay)) / area;
          const w2 = ((bx - ax) * (y + 0.5 - ay) - (x + 0.5 - ax) * (by - ay)) / area;
          if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
          const z = depth[a] * (1 - w1 - w2) + depth[b] * w1 + depth[c] * w2;
          if (z > nearest[y * GRID + x]) nearest[y * GRID + x] = z;
        }
      }
    }
    const seen = new Float32Array(count);
    for (let v = 0; v < count; v++) {
      const gx = Math.floor((plainSpots[v * 2] * GRID) / view.size);
      const gy = Math.floor((plainSpots[v * 2 + 1] * GRID) / view.size);
      if (gx < 0 || gy < 0 || gx >= GRID || gy >= GRID) continue;
      const hidden = smooth(nearest[gy * GRID + gx] - depth[v], 0.008, 0.016);
      seen[v] = smooth(facing[v], 0.12, 0.5) * (1 - hidden);
    }

    // Muestras de piel para medir el tono y la luz
    const samples: number[] = [];
    const oval = OVAL.map((p) => [photo.targets[p * 2] * k, photo.targets[p * 2 + 1] * k]);
    for (let v = 0; v < count; v++) {
      if (seen[v] > 0.5 && insidePolygon(oval, spots[v * 2], spots[v * 2 + 1])) samples.push(v);
    }
    const colors = samples.map((v) => sampleArea(pixels, side, spots[v * 2], spots[v * 2 + 1], Math.round(3 * k))!);
    const typical = [0, 1, 2].map((c) => median(colors.map((rgb) => rgb[c]))) as Rgb;
    return { photo, side, k, pixels, spots, plainSpots, seen, samples, colors, typical };
  });

  const plainAt = (plain: Uint8ClampedArray, v: number): Rgb =>
    sampleArea(plain, 2048, uvOf[v * 2] * 2048, (1 - uvOf[v * 2 + 1]) * 2048, 4)!;
  const main = prepared[0];
  const shading = (samples: number[], colors: Rgb[], plain: Uint8ClampedArray) => {
    const light = fitLight(
      samples.map((v) => [normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]]),
      samples.map((v, i) => plainAt(plain, v).map((s, c) => colors[i][c] / Math.max(0.004, s)) as Rgb)
    );
    const perSample = samples.map((v) => light(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]));
    const level = [0, 1, 2].map((c) => median(perSample.map((l) => l[c]))) as Rgb;
    return { light, level };
  };

  // Tono de piel con el que la figura, bajo la luz del estudio, se ve como en la foto
  let tone = new THREE.Color(params.face.skinTone).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  let skinTone = params.face.skinTone;
  let exposure: Rgb = [1, 1, 1];
  for (let round = 0; round < 3; round++) {
    const { samples, plainSpots } = main;
    const drawn = samples.map((v) =>
      sampleArea(reference.drawn, main.photo.view.size, plainSpots[v * 2], plainSpots[v * 2 + 1], 3)!
    );
    const mine = shading(samples, drawn, reference.plain).level;
    const theirs = shading(samples, main.colors, reference.plain).level;
    exposure = mine;
    if (round === 2) break;
    const change = theirs.map((t, c) => (Math.max(0.02, t) / Math.max(0.02, mine[c])) ** (1 / 2.2));
    tone = {
      r: THREE.MathUtils.clamp(tone.r * change[0], 0.06, 0.97),
      g: THREE.MathUtils.clamp(tone.g * change[1], 0.04, 0.94),
      b: THREE.MathUtils.clamp(tone.b * change[2], 0.03, 0.92),
    };
    skinTone = `#${new THREE.Color().setRGB(tone.r, tone.g, tone.b, THREE.SRGBColorSpace).getHexString()}`;
    reference = renderAs(skinTone);
  }

  const layers = prepared.map((p) => {
    const { light, level } = shading(p.samples, p.colors, reference.plain);
    const gains = new Float32Array(count * 3);
    for (let v = 0; v < count; v++) {
      if (p.seen[v] <= 0) continue;
      const l = light(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]);
      // El nivel medio lleva la foto al tono de la figura; la forma de la luz se divide
      for (let c = 0; c < 3; c++) {
        const shade = THREE.MathUtils.clamp(l[c] / level[c], 0.35, 2.2);
        const match = p === main ? exposure[c] : level[c];
        gains[v * 3 + c] = 1 / (shade * Math.max(0.02, match));
      }
    }
    return { ...p, gains, mask: usableMask(p.photo, p.side, p.pixels, p.typical) };
  });

  return { skin: rasterize(layers, uvs, indices, sourceOf, reference.plain), skinTone };
}

function insidePolygon(polygon: number[][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

interface Layer {
  side: number;
  pixels: Uint8ClampedArray;
  spots: Float32Array;
  seen: Float32Array;
  gains: Float32Array;
  mask: Uint8ClampedArray;
}

/** Recorre los triángulos de la cara en el mapa de piel y copia la foto texel a texel. */
function rasterize(
  layers: Layer[],
  uvs: Float32Array,
  indices: Uint16Array,
  sourceOf: Uint16Array,
  plain: Uint8ClampedArray
): PhotoSkin {
  const triangles: number[] = [];
  const island = faceIsland(uvs, indices, sourceOf);
  let [x0, y0, x1, y1] = [ATLAS, ATLAS, 0, 0];
  for (let t = 0; t < indices.length; t += 3) {
    if (!island.members[indices[t]]) continue;
    const used = layers.some((layer) =>
      [0, 1, 2].some((k) => {
        const v = sourceOf[indices[t + k]];
        const x = Math.round(layer.spots[v * 2]);
        const y = Math.round(layer.spots[v * 2 + 1]);
        return layer.seen[v] > 0 && x >= 0 && y >= 0 && x < layer.side && y < layer.side && layer.mask[y * layer.side + x] > 0;
      })
    );
    if (!used) continue;
    triangles.push(t);
    for (let k = 0; k < 3; k++) {
      const x = uvs[indices[t + k] * 2] * ATLAS;
      const y = (1 - uvs[indices[t + k] * 2 + 1]) * ATLAS;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  if (!triangles.length) throw new Error('La cara de la foto no se ve con claridad suficiente.');
  // Recorte simétrico, para poder completar un lado de la cara con el otro
  const reach = Math.max(island.axis - y0, y1 - island.axis);
  const STEP = 8;
  const half = Math.ceil(reach / STEP) * STEP;
  x0 = Math.max(0, Math.floor(x0 / STEP) * STEP);
  y0 = Math.round(island.axis) - half;
  const width = Math.min(ATLAS - x0, Math.ceil((x1 - x0) / STEP) * STEP);
  const height = half * 2;
  const color = new Float32Array(width * height * 3);
  const alpha = new Float32Array(width * height);

  for (const t of triangles) {
    const corners = [0, 1, 2].map((k) => indices[t + k]);
    const src = corners.map((i) => sourceOf[i]);
    const [ax, ay, bx, by, cx, cy] = corners.flatMap((i) => [uvs[i * 2] * ATLAS - x0, (1 - uvs[i * 2 + 1]) * ATLAS - y0]);
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-6) continue;
    // Un texel de más por cada lado evita costuras entre triángulos y en los bordes de los ojos
    const slack = 1.2 / Math.sqrt(Math.abs(area));
    const top = Math.max(0, Math.floor(Math.min(ay, by, cy) - 1));
    const bottom = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy) + 1));
    const left = Math.max(0, Math.floor(Math.min(ax, bx, cx) - 1));
    const right = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx) + 1));
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        let w1 = ((x + 0.5 - ax) * (cy - ay) - (cx - ax) * (y + 0.5 - ay)) / area;
        let w2 = ((bx - ax) * (y + 0.5 - ay) - (x + 0.5 - ax) * (by - ay)) / area;
        let w0 = 1 - w1 - w2;
        if (w0 < -slack || w1 < -slack || w2 < -slack) continue;
        const o = y * width + x;
        const outside = w0 < 0 || w1 < 0 || w2 < 0;
        if (outside) {
          if (alpha[o] > 0) continue;
          // Fuera del triángulo se repite el borde: extrapolar daría colores imposibles
          [w0, w1, w2] = [Math.max(0, w0), Math.max(0, w1), Math.max(0, w2)];
          const total = w0 + w1 + w2;
          [w0, w1, w2] = [w0 / total, w1 / total, w2 / total];
        }
        let total = 0;
        let strongest = 0;
        let r = 0;
        let g = 0;
        let b = 0;
        for (const { spots, seen, gains, mask, pixels, side } of layers) {
          const px = spots[src[0] * 2] * w0 + spots[src[1] * 2] * w1 + spots[src[2] * 2] * w2 - 0.5;
          const py = spots[src[0] * 2 + 1] * w0 + spots[src[1] * 2 + 1] * w1 + spots[src[2] * 2 + 1] * w2 - 0.5;
          const ix = Math.floor(px);
          const iy = Math.floor(py);
          if (ix < 0 || iy < 0 || ix >= side - 1 || iy >= side - 1) continue;
          const see = seen[src[0]] * w0 + seen[src[1]] * w1 + seen[src[2]] * w2;
          const weight = (Math.max(0, see) * mask[iy * side + ix]) / 255;
          if (weight <= 0.002) continue;
          const fx = px - ix;
          const fy = py - iy;
          const p = (iy * side + ix) * 4;
          const q = p + side * 4;
          const kA = (1 - fx) * (1 - fy);
          const kB = fx * (1 - fy);
          const kC = (1 - fx) * fy;
          const kD = fx * fy;
          const share = weight ** 3;
          for (let c = 0; c < 3; c++) {
            const value =
              TO_LINEAR[pixels[p + c]] * kA +
              TO_LINEAR[pixels[p + 4 + c]] * kB +
              TO_LINEAR[pixels[q + c]] * kC +
              TO_LINEAR[pixels[q + 4 + c]] * kD;
            const gain = gains[src[0] * 3 + c] * w0 + gains[src[1] * 3 + c] * w1 + gains[src[2] * 3 + c] * w2;
            const lit = value * gain * share;
            if (c === 0) r += lit;
            else if (c === 1) g += lit;
            else b += lit;
          }
          total += share;
          strongest = Math.max(strongest, weight);
        }
        if (total <= 0) continue;
        alpha[o] = strongest;
        color[o * 3] = r / total;
        color[o * 3 + 1] = g / total;
        color[o * 3 + 2] = b / total;
      }
    }
  }

  fillFromOtherSide(color, alpha, width, height);
  matchEdges(color, alpha, width, height, STEP, plain, x0, y0);

  const [canvas, ctx] = makeCanvas(width, height);
  const img = ctx.createImageData(width, height);
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] <= 0) continue;
    img.data[i * 4] = encode(color[i * 3]);
    img.data[i * 4 + 1] = encode(color[i * 3 + 1]);
    img.data[i * 4 + 2] = encode(color[i * 3 + 2]);
    img.data[i * 4 + 3] = 255 * alpha[i];
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, x: x0 / ATLAS, y: y0 / ATLAS, width: width / ATLAS, height: height / ATLAS };
}

/** Trozo del mapa de piel que contiene la cara, y la altura (texel) de su eje de simetría. */
function faceIsland(
  uvs: Float32Array,
  indices: Uint16Array,
  sourceOf: Uint16Array
): { members: Uint8Array; axis: number } {
  const noseTip = landmarkSource(1);
  const members = new Uint8Array(sourceOf.length);
  sourceOf.forEach((src, i) => {
    if (src === noseTip) members[i] = 1;
  });
  const axis = (1 - uvs[members.indexOf(1) * 2 + 1]) * ATLAS;
  for (let grown = true; grown; ) {
    grown = false;
    for (let t = 0; t < indices.length; t += 3) {
      const inside = members[indices[t]] + members[indices[t + 1]] + members[indices[t + 2]];
      if (inside === 0 || inside === 3) continue;
      members[indices[t]] = members[indices[t + 1]] = members[indices[t + 2]] = 1;
      grown = true;
    }
  }
  return { members, axis };
}

/** Lo que tapa el pelo o no se ve en un lado de la cara se toma del lado contrario. */
function fillFromOtherSide(color: Float32Array, alpha: Float32Array, width: number, height: number): void {
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const q = (height - 1 - y) * width + x;
      const [a, b] = [alpha[p], alpha[q]];
      if (a === b) continue;
      const [to, from, own, other] = a < b ? [p, q, a, b] : [q, p, b, a];
      const added = (1 - own) * other;
      for (let c = 0; c < 3; c++) {
        color[to * 3 + c] = (color[to * 3 + c] * own + color[from * 3 + c] * added) / (own + added);
      }
      alpha[to] = own + added;
    }
  }
}

/**
 * Iguala las manchas grandes de color sin tocar el detalle: junto al borde, del todo, para que no se
 * note la unión; dentro, solo los brillos (que ya pone la luz del estudio) y un poco el tinte.
 */
function matchEdges(
  color: Float32Array,
  alpha: Float32Array,
  width: number,
  height: number,
  step: number,
  plain: Uint8ClampedArray,
  x0: number,
  y0: number
): void {
  const gw = width / step;
  const gh = height / step;
  const ratio = new Float32Array(gw * gh * 3);
  const weight = new Float32Array(gw * gh);
  const cover = new Float32Array(gw * gh);
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const o = y * width + x;
      const g = Math.floor(y / step) * gw + Math.floor(x / step);
      cover[g] += alpha[o] / ((step * step) / 4);
      if (alpha[o] <= 0.05) continue;
      const q = (((y + y0) >> 1) * 2048 + ((x + x0) >> 1)) * 4;
      for (let c = 0; c < 3; c++) {
        ratio[g * 3 + c] += alpha[o] * Math.log((TO_LINEAR[plain[q + c]] + 0.01) / (color[o * 3 + c] + 0.01));
      }
      weight[g] += alpha[o];
    }
  }
  const blur = (data: Float32Array, size: number, radius: number): Float32Array => {
    let current = data;
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 0], [0, 1]]) {
      const next = new Float32Array(current.length);
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          for (let r = -radius; r <= radius; r++) {
            const sx = x + dx * r;
            const sy = y + dy * r;
            if (sx < 0 || sy < 0 || sx >= gw || sy >= gh) continue;
            for (let c = 0; c < size; c++) {
              next[(y * gw + x) * size + c] += current[(sy * gw + sx) * size + c] / (2 * radius + 1);
            }
          }
        }
      }
      current = next;
    }
    return current;
  };
  const [wide, wideWeight, inner] = [blur(ratio, 3, 6), blur(weight, 1, 6), blur(cover, 1, 10)];
  const [fine, fineWeight] = [blur(ratio, 3, 1), blur(weight, 1, 1)];
  const change = new Float32Array(gw * gh * 3);
  for (let g = 0; g < gw * gh; g++) {
    const edge = 1 - smooth(inner[g], 0.45, 0.95);
    const far = [0, 1, 2].map((c) => wide[g * 3 + c] / (wideWeight[g] + 1e-5));
    const near = [0, 1, 2].map((c) => fine[g * 3 + c] / (fineWeight[g] + 1e-5));
    const farLum = luminance(far);
    const nearLum = luminance(near);
    for (let c = 0; c < 3; c++) {
      const shine = Math.min(0, nearLum + 0.04) * 0.85 + Math.min(0, near[c] - nearLum) * 0.5;
      const inside = shine + (far[c] - farLum) * 0.35;
      change[g * 3 + c] = far[c] * edge + inside * (1 - edge);
    }
  }
  for (let y = 0; y < height; y++) {
    const gy = Math.max(0, Math.min(gh - 1.001, (y + 0.5) / step - 0.5));
    const iy = Math.floor(gy);
    for (let x = 0; x < width; x++) {
      const o = y * width + x;
      if (alpha[o] <= 0) continue;
      const gx = Math.max(0, Math.min(gw - 1.001, (x + 0.5) / step - 0.5));
      const ix = Math.floor(gx);
      const p = (iy * gw + ix) * 3;
      const q = p + gw * 3;
      const fx = gx - ix;
      const fy = gy - iy;
      for (let c = 0; c < 3; c++) {
        const top = change[p + c] * (1 - fx) + change[p + 3 + c] * fx;
        const bottom = change[q + c] * (1 - fx) + change[q + 3 + c] * fx;
        color[o * 3 + c] *= Math.exp(top * (1 - fy) + bottom * fy);
      }
    }
  }
}
