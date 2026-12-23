import landmarks from './faceLandmarks.json';

/**
 * Deformación suave de la cara guiada por los 468 puntos de MediaPipe. Cada punto está asociado a
 * un triángulo de la malla (faceLandmarks.json: tres vértices fuente y sus pesos); mover los puntos
 * arrastra la piel de alrededor y se apaga sola hacia orejas, cráneo y cuello.
 */

export const FACE_POINTS = landmarks.vertices.length / 3;

/** Alcance (m) de cada punto. */
const REACH = 0.042;
/** Cuánto se suaviza el ruido de la detección: 0 sigue los puntos al pie de la letra. */
const SMOOTHING = 0.06;

/** Vértice fuente más cercano a un punto. */
export function landmarkSource(point: number): number {
  const weights = landmarks.weights.slice(point * 3, point * 3 + 3);
  return landmarks.vertices[point * 3 + weights.indexOf(Math.max(...weights))];
}

/** Posición de los 468 puntos sobre una malla indexada por vértice fuente. */
export function facePointsOn(positions: Float32Array): Float32Array {
  const out = new Float32Array(FACE_POINTS * 3);
  for (let p = 0; p < FACE_POINTS; p++) {
    for (let k = 0; k < 3; k++) {
      const v = landmarks.vertices[p * 3 + k] * 3;
      const w = landmarks.weights[p * 3 + k];
      for (let a = 0; a < 3; a++) out[p * 3 + a] += positions[v + a] * w;
    }
  }
  return out;
}

function kernel(d2: number): number {
  const r = Math.sqrt(3 * d2) / REACH;
  return (1 + r) * Math.exp(-r);
}

/** Factor de Cholesky de la matriz de influencias entre puntos. */
function factorize(centers: Float32Array, smoothing: number): Float64Array {
  const n = centers.length / 3;
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      const dx = centers[i * 3] - centers[j * 3];
      const dy = centers[i * 3 + 1] - centers[j * 3 + 1];
      const dz = centers[i * 3 + 2] - centers[j * 3 + 2];
      let sum = kernel(dx * dx + dy * dy + dz * dz) + (i === j ? smoothing : 0);
      for (let k = 0; k < j; k++) sum -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = i === j ? Math.sqrt(Math.max(sum, 1e-9)) : sum / L[j * n + j];
    }
  }
  return L;
}

export class FaceField {
  private readonly factor: Float64Array;

  /** `centers`: los 468 puntos sobre la malla base, sin deformar. */
  constructor(
    private readonly centers: Float32Array,
    smoothing = SMOOTHING
  ) {
    this.factor = factorize(centers, smoothing);
  }

  /** Coeficientes que reproducen `values` (de `size` componentes) en los puntos. */
  public solve(values: ArrayLike<number>, size: number): Float32Array {
    const n = FACE_POINTS;
    const L = this.factor;
    const out = new Float32Array(n * size);
    const y = new Float64Array(n);
    for (let c = 0; c < size; c++) {
      for (let i = 0; i < n; i++) {
        let sum = values[i * size + c];
        for (let k = 0; k < i; k++) sum -= L[i * n + k] * y[k];
        y[i] = sum / L[i * n + i];
      }
      for (let i = n - 1; i >= 0; i--) {
        let sum = y[i];
        for (let k = i + 1; k < n; k++) sum -= L[k * n + i] * y[k];
        y[i] = sum / L[i * n + i];
        out[i * size + c] = y[i];
      }
    }
    return out;
  }

  /** Valor del campo en cada posición de `positions` (coordenadas de la malla base). */
  public evaluate(positions: ArrayLike<number>, coefficients: ArrayLike<number>, size: number): Float32Array {
    const count = positions.length / 3;
    const out = new Float32Array(count * size);
    const far = (REACH * 5) ** 2;
    for (let i = 0; i < count; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const z = positions[i * 3 + 2];
      // La punta de la nariz descarta de un vistazo todo lo que no es cabeza
      const nx = x - this.centers[3];
      const ny = y - this.centers[4];
      const nz = z - this.centers[5];
      if (nx * nx + ny * ny + nz * nz > 0.09) continue;
      for (let p = 0; p < FACE_POINTS; p++) {
        const dx = x - this.centers[p * 3];
        const dy = y - this.centers[p * 3 + 1];
        const dz = z - this.centers[p * 3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > far) continue;
        const k = kernel(d2);
        for (let c = 0; c < size; c++) out[i * size + c] += k * coefficients[p * size + c];
      }
    }
    return out;
  }
}
