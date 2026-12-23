import * as THREE from 'three';

/** Texturas de detalle fino, repetibles y compartidas por todas las figuras. */
export interface SurfaceDetail {
  /** R: relieve de poros y pliegues finos. G: manchas suaves de tono. */
  skin: THREE.Texture;
  jersey: THREE.Texture;
  twill: THREE.Texture;
  twillShade: THREE.Texture;
  leather: THREE.Texture;
  /** Mechones a lo largo de V y a lo largo de U (cada peinado reparte su textura de una forma). */
  strandV: THREE.Texture;
  strandU: THREE.Texture;
}

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function toTexture(
  size: number,
  anisotropy: number,
  pixel: (i: number) => [number, number, number],
  srgb = false
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const [r, g, b] = pixel(i);
    img.data[i * 4] = r * 255;
    img.data[i * 4 + 1] = g * 255;
    img.data[i * 4 + 2] = b * 255;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Convierte un relieve repetible en mapa de normales. */
function heightToNormal(height: Float32Array, size: number, strength: number, anisotropy: number): THREE.CanvasTexture {
  return toTexture(size, anisotropy, (i) => {
    const x = i % size;
    const y = (i / size) | 0;
    const at = (px: number, py: number) => height[((py + size) % size) * size + ((px + size) % size)];
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
    const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const inv = 1 / Math.hypot(dx, dy, 1);
    return [dx * inv * 0.5 + 0.5, dy * inv * 0.5 + 0.5, inv * 0.5 + 0.5];
  });
}

/** Distancias a los dos puntos más cercanos de una rejilla irregular y repetible. */
function cellular(size: number, cells: number, seed: number): { f1: Float32Array; f2: Float32Array } {
  const rand = random(seed);
  const px = new Float32Array(cells * cells);
  const py = new Float32Array(cells * cells);
  for (let i = 0; i < px.length; i++) {
    px[i] = rand();
    py[i] = rand();
  }
  const f1 = new Float32Array(size * size);
  const f2 = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const gy = (y / size) * cells;
      const cx = Math.floor(gx);
      const cy = Math.floor(gy);
      let a = 9;
      let b = 9;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const id = ((cy + oy + cells) % cells) * cells + ((cx + ox + cells) % cells);
          const d = Math.hypot(cx + ox + px[id] - gx, cy + oy + py[id] - gy);
          if (d < a) {
            b = a;
            a = d;
          } else if (d < b) b = d;
        }
      }
      f1[y * size + x] = a;
      f2[y * size + x] = b;
    }
  }
  return { f1, f2 };
}

/** Ruido suave y repetible en [0, 1]. */
function softNoise(size: number, cells: number, seed: number): Float32Array {
  const rand = random(seed);
  const grid = Float32Array.from({ length: cells * cells }, () => rand());
  const out = new Float32Array(size * size);
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const gy = (y / size) * cells;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const tx = ease(gx - x0);
      const ty = ease(gy - y0);
      const at = (a: number, b: number) => grid[(b % cells) * cells + (a % cells)];
      const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
      const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
      out[y * size + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return out;
}

function createStrandTexture(anisotropy: number, alongU: boolean): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = random(9911);
  ctx.fillStyle = '#9a9a9a';
  ctx.fillRect(0, 0, size, size);
  if (alongU) {
    ctx.translate(size, 0);
    ctx.rotate(Math.PI / 2);
  }
  const strand = (x: number, light: number, alpha: number, width: number) => {
    ctx.strokeStyle = `rgba(${light},${light},${light},${alpha})`;
    ctx.lineWidth = width;
    const bend = (rand() - 0.5) * 10;
    // Se dibuja también a los lados para que la textura case al repetirse
    for (const shift of [-size, 0, size]) {
      ctx.beginPath();
      ctx.moveTo(x + shift, 0);
      ctx.bezierCurveTo(x + shift + bend, size * 0.33, x + shift - bend, size * 0.66, x + shift, size);
      ctx.stroke();
    }
  };
  for (let i = 0; i < 46; i++) strand(rand() * size, rand() > 0.5 ? 220 : 60, 0.16, 14 + rand() * 26);
  for (let i = 0; i < 1500; i++) {
    strand(rand() * size, 40 + Math.round(rand() * 215), 0.25 + rand() * 0.35, 0.7 + rand() * 1.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSurfaceDetail(maxAnisotropy: number): SurfaceDetail {
  const aniso = Math.min(8, maxAnisotropy);

  // Piel: células irregulares con surcos finos entre ellas y un poro de vez en cuando
  const S = 512;
  const fine = cellular(S, 46, 1337);
  const pores = cellular(S, 17, 77);
  const blotch = softNoise(S, 5, 21);
  const blotchFine = softNoise(S, 14, 22);
  const skin = toTexture(S, aniso, (i) => {
    const groove = Math.min(1, (fine.f2[i] - fine.f1[i]) * 2.6);
    const pore = Math.min(1, pores.f1[i] * 5.5);
    return [0.25 + 0.45 * groove + 0.3 * pore, blotch[i] * 0.65 + blotchFine[i] * 0.35, 0];
  });

  // Punto de camiseta: columnas de mallas en V
  const N = 256;
  const jerseyH = new Float32Array(N * N);
  const twillH = new Float32Array(N * N);
  const thread = random(5);
  const threads = Float32Array.from({ length: 64 }, () => 0.92 + thread() * 0.08);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = (x / N) * 16;
      const v = (y / N) * 20;
      const half = Math.abs((u % 1) - 0.5) * 2;
      jerseyH[y * N + x] =
        Math.sqrt(Math.max(0, 1 - (half * 2 - 1) ** 2)) * (0.72 + 0.28 * Math.sin((v + half * 0.7) * Math.PI * 2));
      const diagonal = ((x + y) / N) * 32;
      twillH[y * N + x] = Math.sin(diagonal * Math.PI * 2) * 0.5 + 0.5 + 0.18 * Math.sin((y / N) * 64 * Math.PI * 2);
    }
  }
  const L = 512;
  const grain = cellular(L, 34, 402);
  const leatherH = grain.f1.map((d, i) => Math.min(1, (grain.f2[i] - d) * 2.4));

  const repeat = (tex: THREE.Texture, times: number) => {
    tex.repeat.set(times, times);
    return tex;
  };

  return {
    skin,
    jersey: repeat(heightToNormal(jerseyH, N, 1.5, aniso), 26),
    twill: repeat(heightToNormal(twillH, N, 1.1, aniso), 22),
    twillShade: repeat(toTexture(
      N,
      aniso,
      (i) => {
        const shade = threads[((i % N) / 4) | 0] * (0.86 + 0.14 * twillH[i]);
        return [shade, shade, shade];
      },
      true
    ), 22),
    leather: repeat(heightToNormal(leatherH, L, 2.2, aniso), 20),
    strandV: createStrandTexture(aniso, false),
    strandU: createStrandTexture(aniso, true),
  };
}

/** Relieve a partir de una altura calculada en el propio shader (en metros). */
const BUMP_FROM_HEIGHT = /* glsl */ `
vec3 detailBump( vec3 surfPos, vec3 surfNorm, float h, float faceDir ) {
  vec3 sx = dFdx( surfPos );
  vec3 sy = dFdy( surfPos );
  vec3 r1 = cross( sy, surfNorm );
  vec3 r2 = cross( surfNorm, sx );
  float det = dot( sx, r1 ) * faceDir;
  vec3 grad = sign( det ) * ( dFdx( h ) * r1 + dFdy( h ) * r2 );
  vec3 bent = abs( det ) * surfNorm - grad;
  float len = length( bent );
  // En el canto de un triángulo las derivadas pueden anularse: se deja la normal sin relieve
  return len > 1e-12 && len < 1e12 ? bent / len : surfNorm;
}
`;

export interface SkinDetailOptions {
  detail: SurfaceDetail;
  /** Profundidad de los poros en metros. */
  poreDepth: number;
  mottling: number;
}

/** Añade poros, brillo irregular y variaciones de tono al shader de la piel. */
export function injectSkinDetail(shader: THREE.WebGLProgramParametersWithUniforms, opts: SkinDetailOptions): void {
  shader.uniforms.uSkinDetail = { value: opts.detail.skin };
  shader.uniforms.uPoreDepth = { value: opts.poreDepth };
  shader.uniforms.uMottling = { value: opts.mottling };
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      uniform sampler2D uSkinDetail;
      uniform float uPoreDepth;
      uniform float uMottling;
      ${BUMP_FROM_HEIGHT}`
    )
    .replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      float skinPore = texture2D( uSkinDetail, vMapUv * 31.0 ).r;
      float skinTone = texture2D( uSkinDetail, vMapUv * 2.3 ).g * 0.6 + texture2D( uSkinDetail, vMapUv * 7.1 ).g * 0.4 - 0.5;
      diffuseColor.rgb *= 1.0 + skinTone * uMottling * vec3( 0.10, 0.34, 0.30 );
      diffuseColor.rgb *= 0.94 + 0.08 * skinPore;`
    )
    .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      roughnessFactor = clamp( roughnessFactor + ( 0.62 - skinPore ) * 0.2, 0.05, 1.0 );`
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      normal = detailBump( - vViewPosition, normal, skinPore * uPoreDepth, faceDirection );`
    );
}

/** Pliegues, dobladillo cosido y sombra en los surcos de una prenda. */
export function applyFabricDetail(mat: THREE.MeshPhysicalMaterial, foldDepth: number): void {
  mat.customProgramCacheKey = () => 'garment-detail-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFoldDepth = { value: foldDepth };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float hemDistance;
        varying float vHem;
        varying vec3 vRest;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vHem = hemDistance;
        vRest = position;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFoldDepth;
        varying float vHem;
        varying vec3 vRest;
        ${BUMP_FROM_HEIGHT}
        float foldHash( vec3 p ) {
          p = fract( p * 0.3183099 + 0.1 );
          p *= 17.0;
          return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
        }
        float foldNoise( vec3 x ) {
          vec3 i = floor( x );
          vec3 f = fract( x );
          f = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
          return mix(
            mix( mix( foldHash( i ), foldHash( i + vec3( 1, 0, 0 ) ), f.x ),
                 mix( foldHash( i + vec3( 0, 1, 0 ) ), foldHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
            mix( mix( foldHash( i + vec3( 0, 0, 1 ) ), foldHash( i + vec3( 1, 0, 1 ) ), f.x ),
                 mix( foldHash( i + vec3( 0, 1, 1 ) ), foldHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
        }
        float foldHeight( vec3 p ) {
          // Se deforma el espacio para que los pliegues se curven en vez de parecer manchas
          vec3 q = p + 0.09 * vec3( foldNoise( p * 6.0 ), foldNoise( p * 6.0 + 9.0 ), foldNoise( p * 6.0 + 21.0 ) );
          float ridge = foldNoise( vec3( q.x * 17.0, q.y * 10.0, q.z * 17.0 ) + q.yxx * 6.0 ) * 2.0 - 1.0;
          float big = 1.0 - sqrt( ridge * ridge + 0.02 );
          float small = foldNoise( vec3( q.x * 38.0, q.y * 24.0, q.z * 38.0 ) );
          return big * big * 0.75 + small * 0.25;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float fold = foldHeight( vRest );
        float seam = smoothstep( 0.0012, 0.0, abs( vHem - 0.017 ) );
        diffuseColor.rgb *= mix( 1.0, 0.86 + 0.16 * fold, clamp( uFoldDepth * 150.0, 0.0, 1.0 ) );
        diffuseColor.rgb *= 1.0 - 0.28 * seam;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float hemRelief = 0.0007 * smoothstep( 0.0185, 0.0165, vHem ) - 0.0006 * seam;
        normal = detailBump( - vViewPosition, normal, fold * uFoldDepth + hemRelief, faceDirection );`
      );
  };
}

const FUZZ_SPACING = 0.0011;

/** Pelo rapado: cada capa conserva solo los puntos donde sigue habiendo pelo a esa altura. */
export function applyFuzz(mat: THREE.MeshStandardMaterial, layer: number): void {
  mat.customProgramCacheKey = () => 'hair-fuzz-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLayer = { value: layer };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float density;\nattribute vec3 restPosition;\nvarying float vDensity;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDensity = density;\nvRest = restPosition;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uLayer;
        varying float vDensity;
        varying vec3 vRest;
        vec3 fuzzHash( vec3 p ) {
          p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
          p += dot( p, p.yxz + 33.33 );
          return fract( ( p.xxy + p.yxx ) * p.zyx );
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 cell = vRest / ${FUZZ_SPACING};
        vec3 rnd = fuzzHash( floor( cell ) + 400.0 );
        float dist = length( fract( cell ) - 0.5 - ( rnd - 0.5 ) * 0.4 );
        // De lejos los puntos no se distinguen: se sustituyen por una cobertura media
        float far = smoothstep( 0.35, 1.1, length( fwidth( cell ) ) );
        float hair = mix( step( dist, 0.62 - uLayer * 0.42 ), 1.0, far * ( 1.0 - uLayer * 0.7 ) );
        float cover = hair * step( rnd.x * 0.9 + 0.05, vDensity );
        if ( uLayer < 0.01 ) cover = vDensity * 0.82;
        diffuseColor.a = cover;
        diffuseColor.rgb *= 0.6 + 0.5 * uLayer + 0.25 * ( rnd.y - 0.5 );
        if ( diffuseColor.a < 0.02 ) discard;`
      );
  };
}
