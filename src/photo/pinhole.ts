import * as THREE from 'three';

/** Cámara de una foto: `scale` son los píxeles por metro a la altura de `center`. */
export interface PinholeView {
  size: number;
  rotation: THREE.Quaternion;
  center: THREE.Vector3;
  scale: number;
  cx: number;
  cy: number;
  distance: number;
}

/** Distancia (m) habitual al hacer un retrato; la foto apenas da pistas para medirla. */
const USUAL_DISTANCE = 0.9;

const _v = new THREE.Vector3();

/** Proyecta un punto del mundo. Devuelve [x, y, profundidad], con la profundidad en metros hacia la cámara. */
export function project(view: PinholeView, x: number, y: number, z: number): [number, number, number] {
  _v.set(x, y, z).sub(view.center).applyQuaternion(view.rotation);
  const k = view.scale / (1 - _v.z / view.distance);
  return [view.cx + _v.x * k, view.cy - _v.y * k, _v.z];
}

/** Cámara de Three.js que dibuja exactamente con el encuadre de `view`. */
export function toThreeCamera(view: PinholeView): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 20);
  const back = view.rotation.clone().invert();
  camera.position.set(0, 0, view.distance).applyQuaternion(back).add(view.center);
  camera.quaternion.copy(back);
  const near = camera.near;
  const unit = near / (view.scale * view.distance);
  camera.projectionMatrix.makePerspective(
    -view.cx * unit,
    (view.size - view.cx) * unit,
    view.cy * unit,
    -(view.size - view.cy) * unit,
    near,
    camera.far
  );
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.updateMatrixWorld(true);
  return camera;
}

/** Resuelve A·x = b por eliminación con pivote. `A` se modifica. */
export function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    [b[i], b[p]] = [b[p], b[i]];
    const pivot = A[i][i] || 1e-12;
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / pivot;
      if (f === 0) continue;
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let c = i + 1; c < n; c++) sum -= A[i][c] * x[c];
    x[i] = sum / (A[i][i] || 1e-12);
  }
  return x;
}

/**
 * Busca la cámara con la que los puntos 3D `world` caen sobre los píxeles `pixels`.
 * Los puntos que no encajan (por la forma propia de cada cara) pesan menos; `trust` puede rebajar
 * de antemano los que no son de fiar.
 */
export function solveView(
  world: Float32Array,
  pixels: Float32Array,
  size: number,
  start?: PinholeView,
  trust?: Float32Array
): PinholeView {
  const n = pixels.length / 2;
  let view = start ? { ...start, rotation: start.rotation.clone() } : firstGuess(world, pixels, size);

  const nudge = (v: PinholeView, i: number, amount: number): PinholeView => {
    if (i < 3) {
      const axis = new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0);
      const turn = new THREE.Quaternion().setFromAxisAngle(axis, amount);
      return { ...v, rotation: turn.multiply(v.rotation).normalize() };
    }
    if (i === 3) return { ...v, cx: v.cx + amount * size };
    if (i === 4) return { ...v, cy: v.cy + amount * size };
    if (i === 5) return { ...v, scale: v.scale * Math.exp(amount) };
    const k = Math.min(3, Math.max(0.3, 1 / v.distance + amount));
    return { ...v, distance: 1 / k };
  };
  const residuals = (v: PinholeView): Float64Array => {
    const r = new Float64Array(n * 2);
    for (let i = 0; i < n; i++) {
      const [x, y] = project(v, world[i * 3], world[i * 3 + 1], world[i * 3 + 2]);
      r[i * 2] = pixels[i * 2] - x;
      r[i * 2 + 1] = pixels[i * 2 + 1] - y;
    }
    return r;
  };

  const UNKNOWNS = 7;
  const STEP = 1e-4;
  // Cambiar 0,5 dioptrías la distancia ha de compensar al menos con ~0,05 % del encuadre por punto
  const priorWeight = (n * (0.0005 * size) ** 2) / 0.25;
  for (let round = 0; round < 25; round++) {
    const r = residuals(view);
    const sorted = Array.from({ length: n }, (_, i) => Math.hypot(r[i * 2], r[i * 2 + 1])).sort((a, b) => a - b);
    const typical = Math.max(sorted[n >> 1], size * 0.0005);
    const columns = Array.from({ length: UNKNOWNS }, (_, i) => {
      const moved = residuals(nudge(view, i, STEP));
      return moved.map((m, j) => (r[j] - m) / STEP);
    });
    const A = Array.from({ length: UNKNOWNS }, () => new Array<number>(UNKNOWNS).fill(0));
    const b = new Array<number>(UNKNOWNS).fill(0);
    for (let j = 0; j < r.length; j++) {
      const i = (j >> 1) * 2;
      const w = (trust ? trust[j >> 1] : 1) / (1 + (Math.hypot(r[i], r[i + 1]) / (2 * typical)) ** 2);
      for (let p = 0; p < UNKNOWNS; p++) {
        b[p] += w * columns[p][j] * r[j];
        for (let q = 0; q < UNKNOWNS; q++) A[p][q] += w * columns[p][j] * columns[q][j];
      }
    }
    A[6][6] += priorWeight;
    b[6] += priorWeight * (1 / USUAL_DISTANCE - 1 / view.distance);
    for (let p = 0; p < UNKNOWNS; p++) A[p][p] *= 1.0001;
    const step = solveLinear(A, b);
    for (let p = 0; p < UNKNOWNS; p++) view = nudge(view, p, Math.max(-0.25, Math.min(0.25, step[p])));
    if (step.every((s) => Math.abs(s) < 1e-5)) break;
  }
  return view;
}

function firstGuess(world: Float32Array, pixels: Float32Array, size: number): PinholeView {
  const n = pixels.length / 2;
  const center = new THREE.Vector3();
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    center.add(_v.fromArray(world, i * 3));
    cx += pixels[i * 2] / n;
    cy += pixels[i * 2 + 1] / n;
  }
  center.multiplyScalar(1 / n);
  let tall = 0;
  let tallPx = 0;
  for (let i = 0; i < n; i++) {
    tall += (world[i * 3 + 1] - center.y) ** 2;
    tallPx += (pixels[i * 2] - cx) ** 2 + (pixels[i * 2 + 1] - cy) ** 2;
  }
  // La anchura visible depende del giro; el alto, casi nada: el ancho típico es 0,8 veces el alto
  const scale = Math.sqrt(tallPx / (tall * 1.64));
  return { size, rotation: new THREE.Quaternion(), center, scale, cx, cy, distance: USUAL_DISTANCE };
}
