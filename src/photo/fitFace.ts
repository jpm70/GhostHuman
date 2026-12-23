import * as THREE from 'three';
import type { CharacterParams } from '../types/character';
import type { StudioEngine } from '../three/studioEngine';
import { findHair, type HairLook } from './colors';
import { detectBody, detectFace, type BodyDetection, type PhotoPoint } from './detect';
import { FACE_POINTS, facePointsOn } from './faceField';
import { project, solveLinear, solveView, toThreeCamera, type PinholeView } from './pinhole';

/** Lado (px) del encuadre en el que se comparan la foto y la figura. */
const CROP = 768;
const ROUNDS = 5;
/** Confianza en la profundidad que estima MediaPipe frente a lo que se mide en la imagen. */
const DEPTH_TRUST = 0.35;
/** Peso de conservar la profundidad de la malla frente a todo lo anterior. */
const DEPTH_PRIOR = 0.25;
/** Cuánto se iguala un lado de la cara con el otro: 1 la haría simétrica del todo. */
const SYMMETRY = 0.7;

/** Punto más alto de cada ceja. */
export const BROW_TOPS = [70, 63, 105, 66, 107, 336, 296, 334, 293, 300];
/** Distancia (m) sobre las cejas a la que su movimiento deja de notarse en la frente. */
const FOREHEAD_FADE = 0.05;

export interface FacePhoto {
  image: HTMLCanvasElement;
  crop: { x: number; y: number; size: number };
  /** Puntos en píxeles del encuadre. */
  points: PhotoPoint[];
  /** Los mismos puntos en píxeles de la foto. */
  imagePoints: PhotoPoint[];
  hair: HairLook | null;
}

export interface FittedPhoto extends FacePhoto {
  view: PinholeView;
  /** Píxel del encuadre donde está en la foto cada uno de los 468 puntos de la malla. */
  targets: Float32Array;
}

export interface FaceFit {
  shape: Float32Array;
  photos: FittedPhoto[];
  /** Error medio, en milímetros sobre la cara, en cada vuelta. */
  history: number[];
}

/** Encuadra la cara y vuelve a detectar los puntos sobre el recorte, que es más preciso. */
export async function readFacePhoto(image: HTMLCanvasElement): Promise<FacePhoto | null> {
  const body = await detectBody(image);
  const points = (await detectFace(image))?.points ?? (body && (await detectSmallFace(image, body)));
  if (!points) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.max(x1 - x0, y1 - y0) * 1.7;
  const crop = { x: (x0 + x1 - size) / 2, y: (y0 + y1) / 2 - size * 0.54, size };
  const refined = await detectFace(cropImage(image, crop, CROP));
  if (!refined) return null;
  const hair = findHair(image, points, body);
  const k = size / CROP;
  const imagePoints = refined.points.map((p) => ({ x: crop.x + p.x * k, y: crop.y + p.y * k, z: p.z * k }));
  return { image, crop, points: refined.points, imagePoints, hair };
}

/** En una foto de cuerpo entero la cara es demasiado pequeña para el detector: se amplía la cabeza. */
async function detectSmallFace(image: HTMLCanvasElement, body: BodyDetection): Promise<PhotoPoint[] | null> {
  const [nose, left, right] = [body.points[0], body.points[11], body.points[12]];
  const size = Math.hypot(left.x - right.x, left.y - right.y) * 1.3;
  if (size < 40) return null;
  const crop = { x: nose.x - size / 2, y: nose.y - size / 2, size };
  const found = await detectFace(cropImage(image, crop, CROP));
  const k = size / CROP;
  return found && found.points.map((p) => ({ x: crop.x + p.x * k, y: crop.y + p.y * k, z: p.z * k }));
}

export function cropImage(
  image: HTMLCanvasElement,
  crop: { x: number; y: number; size: number },
  size: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  const k = size / crop.size;
  ctx.drawImage(image, -crop.x * k, -crop.y * k, image.width * k, image.height * k);
  return canvas;
}

function pointNormals(points: Float32Array): Float32Array {
  // Basta con saber qué puntos miran a la cámara: la cara se aproxima por un elipsoide
  const c = [0, 0, 0];
  for (let i = 0; i < points.length; i++) c[i % 3] += points[i] / FACE_POINTS;
  const out = new Float32Array(points.length);
  const n = new THREE.Vector3();
  for (let p = 0; p < FACE_POINTS; p++) {
    n.set(points[p * 3] - c[0], (points[p * 3 + 1] - c[1]) * 0.45, points[p * 3 + 2] - (c[2] - 0.055)).normalize();
    n.toArray(out, p * 3);
  }
  return out;
}

/** Puntos de la frente, con lo que les toca del movimiento de cada punto de las cejas. */
function foreheadFollowers(centers: Float32Array): { point: number; shares: number[] }[] {
  const top = Math.max(...BROW_TOPS.map((p) => centers[p * 3 + 1])) + 0.003;
  const out: { point: number; shares: number[] }[] = [];
  for (let point = 0; point < FACE_POINTS; point++) {
    const above = centers[point * 3 + 1] - top;
    if (above <= 0) continue;
    const near = BROW_TOPS.map((p) => Math.exp(-(((centers[p * 3] - centers[point * 3]) / 0.02) ** 2)) + 1e-4);
    const total = near.reduce((sum, v) => sum + v, 0);
    const fade = 1 - THREE.MathUtils.smoothstep(above, 0, FOREHEAD_FADE);
    out.push({ point, shares: near.map((v) => (v / total) * fade) });
  }
  return out;
}

/** Pareja de cada punto al otro lado de la cara. */
function mirrorPairs(centers: Float32Array): Uint16Array {
  const pairs = new Uint16Array(FACE_POINTS);
  for (let p = 0; p < FACE_POINTS; p++) {
    let best = Infinity;
    for (let q = 0; q < FACE_POINTS; q++) {
      const d =
        (centers[p * 3] + centers[q * 3]) ** 2 +
        (centers[p * 3 + 1] - centers[q * 3 + 1]) ** 2 +
        (centers[p * 3 + 2] - centers[q * 3 + 2]) ** 2;
      if (d < best) {
        best = d;
        pairs[p] = q;
      }
    }
  }
  return pairs;
}

/**
 * Quita de los desplazamientos lo que es mover, girar o ampliar la cabeza entera: con una sola foto
 * se confunde con la forma, y dejaría la cara torcida respecto al cráneo.
 */
function removeHeadMotion(centers: Float32Array, shifts: Float32Array): void {
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const meanFrom = new THREE.Vector3();
  const meanTo = new THREE.Vector3();
  for (let p = 0; p < FACE_POINTS; p++) {
    to.fromArray(centers, p * 3);
    meanTo.addScaledVector(to, 1 / FACE_POINTS);
    meanFrom.addScaledVector(from.fromArray(shifts, p * 3).add(to), 1 / FACE_POINTS);
  }
  const rotation = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  let scale = 1;
  for (let round = 0; round < 12; round++) {
    const torque = [0, 0, 0];
    const inertia = [1e-9, 1e-9, 1e-9];
    let dot = 0;
    let norm = 0;
    for (let p = 0; p < FACE_POINTS; p++) {
      to.fromArray(centers, p * 3);
      from.fromArray(shifts, p * 3).add(to).sub(meanFrom).applyQuaternion(rotation);
      to.sub(meanTo);
      dot += from.dot(to);
      norm += from.lengthSq();
      torque[0] += from.y * to.z - from.z * to.y;
      torque[1] += from.z * to.x - from.x * to.z;
      torque[2] += from.x * to.y - from.y * to.x;
      inertia[0] += from.y * to.y + from.z * to.z;
      inertia[1] += from.x * to.x + from.z * to.z;
      inertia[2] += from.x * to.x + from.y * to.y;
    }
    scale = dot / norm;
    turn.setFromEuler(
      new THREE.Euler(torque[0] / inertia[0], torque[1] / inertia[1], torque[2] / inertia[2])
    );
    rotation.premultiply(turn);
  }
  for (let p = 0; p < FACE_POINTS; p++) {
    to.fromArray(centers, p * 3);
    from.fromArray(shifts, p * 3).add(to).sub(meanFrom).applyQuaternion(rotation).multiplyScalar(scale);
    from.add(meanTo).sub(to).toArray(shifts, p * 3);
  }
}

function evenOut(shifts: Float32Array, pairs: Uint16Array): void {
  const before = shifts.slice();
  for (let p = 0; p < FACE_POINTS; p++) {
    for (let a = 0; a < 3; a++) {
      const mirrored = before[pairs[p] * 3 + a] * (a === 0 ? -1 : 1);
      shifts[p * 3 + a] += (mirrored - before[p * 3 + a]) * 0.5 * SYMMETRY;
    }
  }
}

/**
 * Deforma la cara hasta que, dibujada con la cámara de cada foto, sus puntos caen donde los de la
 * foto. Los puntos se detectan igual en la foto y en el dibujo, así que los sesgos del detector
 * se cancelan y solo queda la diferencia entre las dos caras.
 */
export async function fitFace(
  engine: StudioEngine,
  params: CharacterParams,
  photos: FacePhoto[],
  onRound?: (round: number, total: number) => void
): Promise<FaceFit> {
  const figure = engine.figure;
  const field = figure.getFaceField();
  const centers = facePointsOn(figure.getBasePositions());
  const pairs = mirrorPairs(centers);
  // Bajo el pelo, el detector se inventa la frente: ahí la malla solo acompaña a las cejas. Y aunque
  // se vea, es lisa y sus puntos son poco precisos.
  const forehead = foreheadFollowers(centers);
  const foreheadTrust = photos.some((photo) => photo.hair) ? 0 : 0.5;
  const trust = new Float32Array(FACE_POINTS).fill(1);
  for (const { point } of forehead) trust[point] = foreheadTrust;
  const pose = (shape: Float32Array | null, tag: string): CharacterParams => ({
    ...params,
    pose: 'apose',
    hair: { ...params.hair, style: 'none' },
    face: { ...params.face, expression: 'neutral' },
    likeness: shape ? { id: tag, shape: shape as unknown as number[], skinTone: params.face.skinTone } : null,
  });

  const photoPixels = photos.map((photo) => {
    const out = new Float32Array(FACE_POINTS * 2);
    for (let p = 0; p < FACE_POINTS; p++) {
      out[p * 2] = photo.points[p].x;
      out[p * 2 + 1] = photo.points[p].y;
    }
    return out;
  });
  const targets = photoPixels.map((pixels) => pixels.slice());
  const views: (PinholeView | undefined)[] = photos.map(() => undefined);
  const history: number[] = [];
  let shape: Float32Array | null = null;
  const stamp = Date.now();

  for (let round = 0; round <= ROUNDS; round++) {
    onRound?.(round, ROUNDS);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const current = pose(shape, `ajuste-${stamp}-${round}`);
    // Cada punto acumula las ecuaciones de todas las fotos en las que se ve
    const A = new Float64Array(FACE_POINTS * 9);
    const b = new Float64Array(FACE_POINTS * 3);
    let error = 0;
    let errorWeight = 0;
    let scale = 1;

    for (let i = 0; i < photos.length; i++) {
      let world = new Float32Array(0);
      let view!: PinholeView;
      const drawn = engine.shootFigure(current, CROP, CROP, () => {
        const rig = figure.lastRig!;
        scale = rig.scale;
        world = facePointsOn(rig.positions) as Float32Array<ArrayBuffer>;
        view = solveView(world, targets[i], CROP, views[i], trust);
        return toThreeCamera(view);
      });
      views[i] = view;
      const seen = await detectFace(drawn);
      if (!seen) continue;

      const normals = pointNormals(world);
      const back = view.rotation.clone().invert();
      const axes = [
        new THREE.Vector3(1, 0, 0).applyQuaternion(back),
        new THREE.Vector3(0, 1, 0).applyQuaternion(back),
        new THREE.Vector3(0, 0, 1).applyQuaternion(back),
      ];
      const n = new THREE.Vector3();
      let depthOffset = 0;
      for (let p = 0; p < FACE_POINTS; p++) depthOffset += (photos[i].points[p].z - seen.points[p].z) / FACE_POINTS;

      for (let p = 0; p < FACE_POINTS; p++) {
        const [x, y, depth] = project(view, world[p * 3], world[p * 3 + 1], world[p * 3 + 2]);
        // Lo que no es de fiar se da por bueno donde ya está
        targets[i][p * 2] = x + (photoPixels[i][p * 2] - seen.points[p].x) * trust[p];
        targets[i][p * 2 + 1] = y + (photoPixels[i][p * 2 + 1] - seen.points[p].y) * trust[p];
        const perPixel = (1 - depth / view.distance) / view.scale;
        const move = [
          (targets[i][p * 2] - x) * perPixel,
          -(targets[i][p * 2 + 1] - y) * perPixel,
          -(photos[i].points[p].z - seen.points[p].z - depthOffset) * perPixel,
        ];
        const facing = n.fromArray(normals, p * 3).dot(axes[2]);
        const visible = THREE.MathUtils.smoothstep(facing, -0.1, 0.35) + 0.02;
        const weights = [visible, visible, visible * DEPTH_TRUST ** 2];
        error += visible * trust[p] * (move[0] ** 2 + move[1] ** 2);
        errorWeight += visible * trust[p];
        axes.forEach((axis, k) => {
          const a = axis.toArray();
          for (let r = 0; r < 3; r++) {
            b[p * 3 + r] += weights[k] * a[r] * move[k];
            for (let c = 0; c < 3; c++) A[p * 9 + r * 3 + c] += weights[k] * a[r] * a[c];
          }
        });
      }
    }
    if (errorWeight === 0) throw new Error('No se pudo comparar la cara de la foto con la figura.');
    history.push(Math.sqrt(error / errorWeight) * 1000);
    if (round === ROUNDS) break;

    // La profundidad que no se ve en ninguna foto se queda cerca de la que ya tenía la malla
    const front = new THREE.Vector3(0, 0, 1).applyQuaternion(views[0]!.rotation.clone().invert()).toArray();
    const shifted = shape ? field.evaluate(centers, shape, 3) : new Float32Array(FACE_POINTS * 3);
    for (let p = 0; p < FACE_POINTS; p++) {
      const old = [0, 1, 2].map((a) => shifted[p * 3 + a] * scale);
      const pull = DEPTH_PRIOR * front.reduce((sum, f, a) => sum + f * old[a], 0);
      const M = [0, 1, 2].map((r) =>
        [0, 1, 2].map((c) => A[p * 9 + r * 3 + c] + DEPTH_PRIOR * front[r] * front[c] + (r === c ? 1e-3 : 0))
      );
      const step = solveLinear(M, [0, 1, 2].map((a) => b[p * 3 + a] - pull * front[a]));
      for (let a = 0; a < 3; a++) {
        shifted[p * 3 + a] += step[a] / scale;
      }
    }
    for (const { point, shares } of forehead) {
      for (let a = 0; a < 3; a++) {
        const follow = shares.reduce((sum, share, k) => sum + share * shifted[BROW_TOPS[k] * 3 + a], 0);
        shifted[point * 3 + a] = follow + (shifted[point * 3 + a] - follow) * foreheadTrust;
      }
    }
    removeHeadMotion(centers, shifted);
    evenOut(shifted, pairs);
    for (let i = 0; i < shifted.length; i++) shifted[i] = Math.max(-0.03, Math.min(0.03, shifted[i]));
    shape = field.solve(shifted, 3);
  }

  return {
    shape: shape!,
    photos: photos.map((photo, i) => ({ ...photo, view: views[i]!, targets: targets[i] })),
    history,
  };
}
