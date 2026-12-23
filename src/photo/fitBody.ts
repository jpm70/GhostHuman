import * as THREE from 'three';
import type { BodyParams, CharacterParams } from '../types/character';
import type { StudioEngine } from '../three/studioEngine';
import { detectBody, type BodyDetection } from './detect';
import { solveLinear } from './pinhole';

/** Proporciones que se leen de una foto de cuerpo entero, en fracciones de la altura visible. */
type Proportions = Record<Measure, { value: number; trust: number }>;
type Measure = 'shoulders' | 'chest' | 'waist' | 'hips' | 'thigh' | 'arm' | 'leg';
const MEASURES: Measure[] = ['shoulders', 'chest', 'waist', 'hips', 'thigh', 'arm', 'leg'];

const ADJUSTED = ['build', 'shoulders', 'waist', 'hips', 'armLength'] as const;
type Adjusted = (typeof ADJUSTED)[number];

const VIEW = { width: 480, height: 720 };
/** Error típico de cada medida, y cuánto suele apartarse de cero cada incógnita. */
const NOISE = 0.003;
const SPREAD = 0.55;
/** Cámara habitual de una foto de cuerpo entero: a la altura del pecho y a unos tres metros. */
const CAMERA = { height: 1.4, heightSpread: 0.3, distance: 3, distanceSpread: 0.35 };

const [NOSE, L_SHOULDER, R_SHOULDER, L_ELBOW, R_ELBOW, L_WRIST, R_WRIST] = [0, 11, 12, 13, 14, 15, 16];
const [L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANKLE, R_ANKLE] = [23, 24, 25, 26, 27, 28];

/** ¿Se ve el cuerpo de la cabeza a los tobillos? */
export function isFullBody(body: BodyDetection): boolean {
  return [NOSE, L_SHOULDER, R_SHOULDER, L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANKLE, R_ANKLE].every((p) => {
    const { x, y } = body.points[p];
    return body.visibility[p] > 0.5 && x >= 0 && y >= 0 && x < body.mask.width && y < body.mask.height;
  });
}

export function measureBody(body: BodyDetection): Proportions {
  const { points: p, mask, visibility } = body;
  const mid = (a: number, b: number) => ({ x: (p[a].x + p[b].x) / 2, y: (p[a].y + p[b].y) / 2 });
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const neck = mid(L_SHOULDER, R_SHOULDER);
  const pelvis = mid(L_HIP, R_HIP);
  // La unidad es del torso a los tobillos más la cabeza: no cambia si la figura abre las piernas
  const legs = [dist(p[L_HIP], p[L_KNEE]) + dist(p[L_KNEE], p[L_ANKLE]), dist(p[R_HIP], p[R_KNEE]) + dist(p[R_KNEE], p[R_ANKLE])];
  const leg = (legs[0] + legs[1]) / 2;
  const unit = dist(p[NOSE], neck) + dist(neck, pelvis) + leg;

  const inside = (x: number, y: number): boolean => {
    const i = Math.round(x);
    const j = Math.round(y);
    return i >= 0 && j >= 0 && i < mask.width && j < mask.height && mask.data[j * mask.width + i] > 0.5;
  };
  /** Distancia del eje del cuerpo a la silueta, sin pasar del brazo. */
  const reach = (from: { x: number; y: number }, side: 1 | -1, arm: number[]): { length: number; clean: boolean } => {
    let limit = Infinity;
    for (let k = 0; k < 2; k++) {
      const [a, b] = [p[arm[k]], p[arm[k + 1]]];
      const t = (from.y - a.y) / (b.y - a.y || 1e-6);
      if (t >= 0 && t <= 1) limit = (a.x + (b.x - a.x) * t - from.x) * side - unit * 0.022;
    }
    let length = 0;
    while (length < unit && inside(from.x + side * length, from.y)) length++;
    return length <= limit ? { length, clean: true } : { length: Math.max(0, limit), clean: false };
  };
  const right = p[L_SHOULDER].x > p[R_SHOULDER].x ? 1 : -1;
  const torso = (t: number): { value: number; trust: number } => {
    let value = 0;
    let trust = 0;
    for (const shift of [-0.02, 0, 0.02]) {
      const center = { x: neck.x + (pelvis.x - neck.x) * t, y: neck.y + (pelvis.y - neck.y) * (t + shift) };
      const l = reach(center, right, [L_SHOULDER, L_ELBOW, L_WRIST]);
      const r = reach(center, right === 1 ? -1 : 1, [R_SHOULDER, R_ELBOW, R_WRIST]);
      value += (l.length + r.length) / 3 / unit;
      trust += (l.clean && r.clean ? 1 : 0.15) / 3;
    }
    return { value, trust };
  };
  const thigh = (hip: number, knee: number): number => {
    const at = { x: p[hip].x + (p[knee].x - p[hip].x) * 0.55, y: p[hip].y + (p[knee].y - p[hip].y) * 0.55 };
    let width = 0;
    for (const side of [1, -1]) for (let i = 0; i < unit * 0.2 && inside(at.x + side * i, at.y); i++) width++;
    return width / unit;
  };
  const arms = [
    dist(p[L_SHOULDER], p[L_ELBOW]) + dist(p[L_ELBOW], p[L_WRIST]),
    dist(p[R_SHOULDER], p[R_ELBOW]) + dist(p[R_ELBOW], p[R_WRIST]),
  ];
  const armSeen = Math.max(Math.min(visibility[L_ELBOW], visibility[L_WRIST]), Math.min(visibility[R_ELBOW], visibility[R_WRIST]));
  return {
    shoulders: { value: dist(p[L_SHOULDER], p[R_SHOULDER]) / unit, trust: 1 },
    chest: torso(0.3),
    waist: torso(0.62),
    hips: torso(0.97),
    thigh: { value: (thigh(L_HIP, L_KNEE) + thigh(R_HIP, R_KNEE)) / 2, trust: 0.5 },
    // Un brazo doblado hacia la cámara parece más corto: vale el más largo de los dos
    arm: { value: Math.max(...arms) / unit, trust: armSeen > 0.6 ? 0.2 : 0 },
    leg: { value: leg / unit, trust: 1 },
  };
}

/**
 * Busca los deslizadores del cuerpo con los que la figura tiene las proporciones de la foto. La
 * figura se mide con el mismo detector, así que sus sesgos se cancelan. Con la figura se ajustan
 * también la altura y la distancia de la cámara, que alargan o acortan piernas y brazos. La altura
 * de la persona y el largo de sus piernas no se pueden separar de eso: se quedan los del usuario.
 */
export async function fitBody(
  engine: StudioEngine,
  params: CharacterParams,
  photo: BodyDetection
): Promise<Pick<BodyParams, Adjusted>> {
  const target = measureBody(photo);
  const draw = async (values: number[]): Promise<Proportions | null> => {
    const body = { ...params.body };
    ADJUSTED.forEach((key, i) => (body[key] = values[i] * SPREAD));
    const [cameraHeight, cameraDistance] = values.slice(ADJUSTED.length);
    const height = params.body.heightCm / 100;
    const drawn = engine.shootFigure(
      { ...params, body, pose: 'natural', likeness: null, hair: { ...params.hair, style: 'none' } },
      VIEW.width,
      VIEW.height,
      () => {
        const distance = CAMERA.distance * Math.exp(cameraDistance * CAMERA.distanceSpread);
        const fov = 2 * Math.atan((height * 0.6) / distance) * THREE.MathUtils.RAD2DEG;
        const camera = new THREE.PerspectiveCamera(fov, VIEW.width / VIEW.height, 0.1, 20);
        camera.position.set(0, CAMERA.height + cameraHeight * CAMERA.heightSpread, distance);
        camera.lookAt(0, height * 0.5, 0);
        camera.updateMatrixWorld(true);
        return camera;
      }
    );
    const seen = await detectBody(drawn);
    return seen && measureBody(seen);
  };

  // Las dos últimas incógnitas son la altura y la distancia de la cámara
  const values = new Array<number>(ADJUSTED.length + 2).fill(0);
  const rest = NOISE ** 2;
  let slopes: number[][] | null = null;
  for (let round = 0; round < 4; round++) {
    const now = await draw(values);
    if (!now) break;
    if (!slopes) {
      slopes = [];
      for (let i = 0; i < values.length; i++) {
        const up = await draw(values.map((v, j) => (i === j ? v + 1 : v)));
        const down = await draw(values.map((v, j) => (i === j ? v - 1 : v)));
        slopes.push(MEASURES.map((m) => (up && down ? (up[m].value - down[m].value) / 2 : 0)));
      }
    }
    const A = values.map((_, i) => values.map((__, j) => (i === j ? rest : 0)));
    const b = values.map((v) => -rest * v);
    MEASURES.forEach((m, k) => {
      const weight = Math.min(target[m].trust, now[m].trust);
      const miss = target[m].value - now[m].value;
      for (let i = 0; i < values.length; i++) {
        b[i] += weight * slopes![i][k] * miss;
        for (let j = 0; j < values.length; j++) A[i][j] += weight * slopes![i][k] * slopes![j][k];
      }
    });
    solveLinear(A, b).forEach((step, i) => {
      values[i] = THREE.MathUtils.clamp(values[i] + step, -1 / SPREAD, 1 / SPREAD);
    });
  }
  const result = {} as Pick<BodyParams, Adjusted>;
  ADJUSTED.forEach((key, i) => (result[key] = Math.round(values[i] * SPREAD * 100) / 100));
  return result;
}
