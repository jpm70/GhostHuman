import * as THREE from 'three';

interface LashStrip {
  /** Línea de nacimiento y línea de puntas, con los puntos emparejados. */
  root: THREE.Vector3[];
  tip: THREE.Vector3[];
  upper: boolean;
}

const HAIR_SEGMENTS = 5;

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * La malla de MakeHuman trae cada pestaña como una tira de 5 filas pensada para una textura con
 * transparencia. Aquí se localizan sus dos bordes largos (párpado y puntas).
 */
function extractStrips(
  pos: ArrayLike<number>,
  index: ArrayLike<number>,
  eyeCenter: readonly [number, number, number]
): LashStrip[] {
  const count = pos.length / 3;
  const ids = new Map<string, number>();
  const points: THREE.Vector3[] = [];
  const weld = Array.from({ length: count }, (_, i) => {
    const key = `${pos[i * 3]},${pos[i * 3 + 1]},${pos[i * 3 + 2]}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = points.length;
      ids.set(key, id);
      points.push(new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
    }
    return id;
  });

  const uses = new Map<string, number>();
  const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const key = edgeKey(weld[index[t + k]], weld[index[t + ((k + 1) % 3)]]);
      uses.set(key, (uses.get(key) || 0) + 1);
    }
  }
  const next = new Map<number, number[]>();
  uses.forEach((n, key) => {
    if (n !== 1) return;
    const [a, b] = key.split('_').map(Number);
    next.set(a, [...(next.get(a) || []), b]);
    next.set(b, [...(next.get(b) || []), a]);
  });

  const strips: LashStrip[] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    let current: number | undefined = start;
    while (current !== undefined) {
      seen.add(current);
      loop.push(current);
      current = next.get(current)!.find((v) => !seen.has(v));
    }
    // Contorno = 2 bordes largos + 2 lados cortos de 4 tramos
    const long = loop.length / 2 - 4;
    if (!Number.isInteger(long) || long < 3) continue;
    const side = Math.sign(points[loop[0]].x);
    const center = new THREE.Vector3(side * eyeCenter[0], eyeCenter[1], eyeCenter[2]);
    const at = (i: number) => points[loop[((i % loop.length) + loop.length) % loop.length]];
    let best = -Infinity;
    let offset = 0;
    for (let o = 0; o < loop.length; o++) {
      let gain = 0;
      for (let i = 0; i <= long; i++) {
        gain += at(o + long + 4 + i).distanceTo(center) - at(o + i).distanceTo(center);
      }
      if (gain > best) {
        best = gain;
        offset = o;
      }
    }
    const root: THREE.Vector3[] = [];
    const tip: THREE.Vector3[] = [];
    for (let i = 0; i <= long; i++) {
      root.push(at(offset + i));
      tip.push(at(offset + 2 * long + 4 - i));
    }
    const midY = root.reduce((sum, p) => sum + p.y, 0) / root.length;
    strips.push({ root, tip, upper: tip[long >> 1].y > midY });
  }
  return strips;
}

function sampleLine(line: THREE.Vector3[], t: number, out: THREE.Vector3): THREE.Vector3 {
  const f = THREE.MathUtils.clamp(t, 0, 1) * (line.length - 1);
  const i = Math.min(line.length - 2, Math.floor(f));
  return out.lerpVectors(line[i], line[i + 1], f - i);
}

/** Genera pelos sueltos, curvados y afinados hacia la punta, siguiendo las tiras originales. */
export function createEyelashGeometry(
  pos: ArrayLike<number>,
  index: ArrayLike<number>,
  eyeCenter: readonly [number, number, number]
): THREE.BufferGeometry {
  const rand = random(4177);
  const vertices: number[] = [];
  const indices: number[] = [];
  const root = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const p = new THREE.Vector3();
  const ahead = new THREE.Vector3();

  for (const strip of extractStrips(pos, index, eyeCenter)) {
    const hairs = strip.upper ? 84 : 46;
    const reach = strip.upper ? 0.92 : 0.6;
    const halfWidth = strip.upper ? 0.00017 : 0.00011;
    for (let h = 0; h < hairs; h++) {
      const t = (h + rand() * 0.8) / hairs;
      // Los pelos se agrupan por las puntas en mechoncitos
      const clump = (Math.floor(t * 17) + 0.5) / 17;
      const tipT = t + (clump - t) * 0.55 + (rand() - 0.5) * 0.03;
      sampleLine(strip.root, t, root);
      sampleLine(strip.tip, tipT, tip);
      sampleLine(strip.root, Math.min(1, t + 0.05), ahead);
      sampleLine(strip.root, Math.max(0, t - 0.05), tangent);
      tangent.subVectors(ahead, tangent).normalize();
      // Más cortos hacia el lagrimal y con algo de variación
      const edge = Math.min(1, Math.min(t, 1 - t) * 6 + 0.45);
      const length = reach * edge * (0.72 + rand() * 0.28);
      const base = vertices.length / 3;
      for (let s = 0; s <= HAIR_SEGMENTS; s++) {
        const k = s / HAIR_SEGMENTS;
        p.lerpVectors(root, tip, k * length);
        // Curva: sale recta del párpado y se arquea al final
        p.y += (strip.upper ? -1 : 1) * Math.sin(k * Math.PI) * 0.0011 * length;
        const w = halfWidth * (1 - k * 0.92);
        vertices.push(p.x - tangent.x * w, p.y - tangent.y * w, p.z - tangent.z * w);
        vertices.push(p.x + tangent.x * w, p.y + tangent.y * w, p.z + tangent.z * w);
        if (s > 0) {
          const a = base + (s - 1) * 2;
          indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setIndex(indices);
  return geo;
}
