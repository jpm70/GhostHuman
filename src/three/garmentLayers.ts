import * as THREE from 'three';

/** Separación mínima (m) entre la prenda superior y la inferior donde se solapan. */
const LAYER_GAP = 0.004;
/** Penetración máxima (m) que se corrige; más allá se trata de otra parte del cuerpo. */
const MAX_DEPTH = 0.04;

interface Surface {
  pos: Float32Array;
  normal: Float32Array;
  index: ArrayLike<number>;
  /** Un vértice de render por cada posición distinta (las costuras UV duplican vértices). */
  unique: number[];
  /** Triángulos que tocan cada posición de `unique`. */
  faces: number[][];
}

function buildSurface(geo: THREE.BufferGeometry): Surface {
  const pos = geo.attributes.position.array as Float32Array;
  const index = geo.index!.array;
  const ids = new Map<string, number>();
  const unique: number[] = [];
  const faces: number[][] = [];
  const toUnique = new Uint32Array(pos.length / 3);
  for (let i = 0; i < toUnique.length; i++) {
    const key = `${pos[i * 3]},${pos[i * 3 + 1]},${pos[i * 3 + 2]}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = unique.length;
      ids.set(key, id);
      unique.push(i);
      faces.push([]);
    }
    toUnique[i] = id;
  }
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) faces[toUnique[index[t + k]]].push(t);
  }
  return { pos, normal: geo.attributes.normal.array as Float32Array, index, unique, faces };
}

function yRange(pos: Float32Array): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < pos.length; i += 3) {
    if (pos[i] < lo) lo = pos[i];
    if (pos[i] > hi) hi = pos[i];
  }
  return [lo, hi];
}

const _p = new THREE.Vector3();
const _c = new THREE.Vector3();
const _bestC = new THREE.Vector3();
const _n = new THREE.Vector3();
const _bary = new THREE.Vector3();
const _tri = new THREE.Triangle();

/**
 * Distancia con signo de `p` a la superficie (positiva por fuera) y normal en `outNormal`.
 * Devuelve null si `p` no queda enfrente de ella, p. ej. por encima de la cinturilla.
 */
function signedDistance(p: THREE.Vector3, s: Surface, outNormal: THREE.Vector3): number | null {
  let nearest = -1;
  let best = Infinity;
  for (let u = 0; u < s.unique.length; u++) {
    const i = s.unique[u] * 3;
    const dx = s.pos[i] - p.x;
    const dy = s.pos[i + 1] - p.y;
    const dz = s.pos[i + 2] - p.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < best) {
      best = d2;
      nearest = u;
    }
  }
  if (nearest < 0) return null;

  let bestD2 = Infinity;
  for (const t of s.faces[nearest]) {
    const a = s.index[t];
    const b = s.index[t + 1];
    const c = s.index[t + 2];
    _tri.a.fromArray(s.pos, a * 3);
    _tri.b.fromArray(s.pos, b * 3);
    _tri.c.fromArray(s.pos, c * 3);
    _tri.closestPointToPoint(p, _c);
    const d2 = _c.distanceToSquared(p);
    if (d2 >= bestD2 || !_tri.getBarycoord(_c, _bary)) continue;
    bestD2 = d2;
    _bestC.copy(_c);
    outNormal
      .fromArray(s.normal, a * 3)
      .multiplyScalar(_bary.x)
      .addScaledVector(_n.fromArray(s.normal, b * 3), _bary.y)
      .addScaledVector(_n.fromArray(s.normal, c * 3), _bary.z)
      .normalize();
  }
  if (bestD2 === Infinity) return null;

  const offset = _c.subVectors(p, _bestC);
  const len = offset.length();
  const d = offset.dot(outNormal);
  const sideways = Math.sqrt(Math.max(0, len * len - d * d));
  return sideways > 0.001 + len * 0.5 ? null : d;
}

/** Mueve los vértices de `geo` para que queden a `side * gap` o más de la otra superficie. */
function separate(
  geo: THREE.BufferGeometry,
  other: THREE.BufferGeometry,
  side: 1 | -1,
  gap: number,
  only?: ArrayLike<number>
): void {
  const surface = buildSurface(other);
  const pos = geo.attributes.position.array as Float32Array;
  const [lo, hi] = yRange(surface.pos);
  const normal = new THREE.Vector3();
  const count = only ? only.length : pos.length / 3;
  for (let n = 0; n < count; n++) {
    const i = (only ? only[n] : n) * 3;
    if (pos[i + 1] < lo - 0.02 || pos[i + 1] > hi + 0.02) continue;
    const d = signedDistance(_p.fromArray(pos, i), surface, normal);
    if (d === null) continue;
    const outside = d * side;
    if (outside >= gap || outside < -MAX_DEPTH) continue;
    _p.addScaledVector(normal, (gap - outside) * side).toArray(pos, i);
  }
  geo.attributes.position.needsUpdate = true;
}

/**
 * Coloca la prenda superior por fuera de la inferior donde se solapan: primero separa la
 * superior y después mete hacia dentro lo que aún asome de la inferior.
 */
export function layerTopOverBottom(top: THREE.BufferGeometry, bottom: THREE.BufferGeometry): void {
  separate(top, bottom, 1, LAYER_GAP);
  separate(bottom, top, -1, LAYER_GAP * 0.75);
}

/**
 * Mete bajo la prenda los vértices indicados del cuerpo. La malla de la ropa es más basta que la
 * piel y, donde el cuerpo se curva mucho, sus triángulos la atraviesan.
 */
export function tuckBodyUnder(
  body: THREE.BufferGeometry,
  garment: THREE.BufferGeometry,
  vertices: ArrayLike<number>
): void {
  separate(body, garment, -1, LAYER_GAP, vertices);
}
