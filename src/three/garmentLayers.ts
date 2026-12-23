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
  /** Última consulta que miró cada triángulo, para no repetirlo. */
  seen: Uint32Array;
  queries: number;
  /** Rejilla de celdas de lado MAX_DEPTH con los índices de `unique` que caen en cada una. */
  cells: Map<number, number[]>;
}

const cellOf = (v: number) => Math.floor(v / MAX_DEPTH) + 512;
const cellKey = (x: number, y: number, z: number) => (x * 1024 + y) * 1024 + z;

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
  const cells = new Map<number, number[]>();
  unique.forEach((v, u) => {
    const key = cellKey(cellOf(pos[v * 3]), cellOf(pos[v * 3 + 1]), cellOf(pos[v * 3 + 2]));
    const cell = cells.get(key);
    if (cell) cell.push(u);
    else cells.set(key, [u]);
  });
  return { pos, normal: geo.attributes.normal.array as Float32Array, index, unique, faces, cells, seen: new Uint32Array(index.length / 3), queries: 0 };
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
const NEAR = 4;
const _near = new Int32Array(NEAR);
const _nearD2 = new Float64Array(NEAR);

/**
 * Distancia con signo de `p` a la superficie (positiva por fuera) y normal en `outNormal`.
 * Devuelve null si `p` no queda enfrente de ella, p. ej. por encima de la cinturilla.
 */
function signedDistance(
  p: THREE.Vector3,
  s: Surface,
  outNormal: THREE.Vector3,
  facing?: THREE.Vector3
): number | null {
  // Los triángulos de la ropa son grandes: con un solo vértice cercano se escapaba el correcto
  _near.fill(-1);
  _nearD2.fill(Infinity);
  const cx = cellOf(p.x);
  const cy = cellOf(p.y);
  const cz = cellOf(p.z);
  // Basta con mirar las celdas vecinas: más lejos no se corrige nada
  for (let k = 0; k < 27; k++) {
    const cell = s.cells.get(cellKey(cx + (k % 3) - 1, cy + (((k / 3) | 0) % 3) - 1, cz + ((k / 9) | 0) - 1));
    if (!cell) continue;
    for (const u of cell) {
      const i = s.unique[u] * 3;
      const dx = s.pos[i] - p.x;
      const dy = s.pos[i + 1] - p.y;
      const dz = s.pos[i + 2] - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= _nearD2[NEAR - 1]) continue;
      let slot = NEAR - 1;
      while (slot > 0 && _nearD2[slot - 1] > d2) {
        _nearD2[slot] = _nearD2[slot - 1];
        _near[slot] = _near[slot - 1];
        slot--;
      }
      _nearD2[slot] = d2;
      _near[slot] = u;
    }
  }
  if (_near[0] < 0) return null;

  let bestD2 = Infinity;
  const query = ++s.queries;
  for (let n = 0; n < NEAR * 24; n++) {
    const u = _near[(n / 24) | 0];
    const t = u < 0 ? undefined : s.faces[u][n % 24];
    if (t === undefined || s.seen[t / 3] === query) continue;
    s.seen[t / 3] = query;
    const a = s.index[t];
    const b = s.index[t + 1];
    const c = s.index[t + 2];
    _tri.a.fromArray(s.pos, a * 3);
    _tri.b.fromArray(s.pos, b * 3);
    _tri.c.fromArray(s.pos, c * 3);
    // En cuellos doblados hay tela del revés que no debe empujar la piel hacia fuera
    if (facing && _n.fromArray(s.normal, a * 3).dot(facing) < 0.1) continue;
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

/**
 * Mueve los vértices de `geo` para que queden a `side * gap` o más de la otra superficie.
 * Con `layered`, repasa los que ha movido: bajo un cuello doblado hay más de una capa de tela.
 */
function separate(
  geo: THREE.BufferGeometry,
  other: THREE.BufferGeometry,
  side: 1 | -1,
  gap: number,
  layered = false
): void {
  const surface = buildSurface(other);
  const pos = geo.attributes.position.array as Float32Array;
  const own = geo.attributes.normal.array;
  const [lo, hi] = yRange(surface.pos);
  const normal = new THREE.Vector3();
  const facing = layered ? new THREE.Vector3() : undefined;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i + 1] < lo - 0.02 || pos[i + 1] > hi + 0.02) continue;
    for (let pass = 0; pass < (layered ? 2 : 1); pass++) {
      const d = signedDistance(_p.fromArray(pos, i), surface, normal, facing?.fromArray(own, i));
      if (d === null) break;
      const outside = d * side;
      if (outside >= gap || outside < -MAX_DEPTH) break;
      _p.addScaledVector(normal, (gap - outside) * side).toArray(pos, i);
    }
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
 * Mete bajo la prenda la piel que la atraviesa. La malla de la ropa es más basta que la
 * piel y, donde el cuerpo se curva mucho, sus triángulos la atraviesan.
 */
export function tuckBodyUnder(body: THREE.BufferGeometry, garment: THREE.BufferGeometry): void {
  separate(body, garment, -1, LAYER_GAP, true);
}

interface OpenEdge {
  a: number;
  b: number;
  opposite: number;
}

/** Descarta los agujeritos sueltos de la malla: solo cuello, mangas y bajos llevan dobladillo. */
function longBorders<T extends OpenEdge>(edges: T[], weld: Uint32Array, pos: Float32Array): T[] {
  const parent = new Map<number, number>();
  const find = (v: number): number => {
    let r = v;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(v, r);
    return r;
  };
  for (const e of edges) parent.set(find(weld[e.a]), find(weld[e.b]));
  const length = new Map<number, number>();
  for (const e of edges) {
    const loop = find(weld[e.a]);
    const size = _p.fromArray(pos, e.a * 3).distanceTo(_c.fromArray(pos, e.b * 3));
    length.set(loop, (length.get(loop) || 0) + size);
  }
  return edges.filter((e) => length.get(find(weld[e.a]))! > 0.12);
}

const HEM_THICKNESS = 0.0024;
const HEM_RETURN = 0.012;

/**
 * Da grosor a los bordes abiertos de la prenda (cuello, mangas, bajos) y anota en `hemDistance`
 * lo lejos que está cada vértice del borde, para que el material dibuje el dobladillo.
 */
export function finishGarmentEdges(geo: THREE.BufferGeometry): void {
  const pos = geo.attributes.position.array as Float32Array;
  const normal = geo.attributes.normal.array as Float32Array;
  const index = geo.index!.array;
  const count = pos.length / 3;

  const ids = new Map<string, number>();
  const weld = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const key = `${pos[i * 3]},${pos[i * 3 + 1]},${pos[i * 3 + 2]}`;
    if (!ids.has(key)) ids.set(key, i);
    weld[i] = ids.get(key)!;
  }

  const edges = new Map<string, { a: number; b: number; opposite: number; uses: number }>();
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = index[t + k];
      const b = index[t + ((k + 1) % 3)];
      const wa = weld[a];
      const wb = weld[b];
      const key = wa < wb ? `${wa}_${wb}` : `${wb}_${wa}`;
      const edge = edges.get(key);
      if (edge) edge.uses++;
      else edges.set(key, { a, b, opposite: index[t + ((k + 2) % 3)], uses: 1 });
    }
  }
  const border = longBorders([...edges.values()].filter((e) => e.uses === 1), weld, pos);

  // Dirección hacia fuera de la tela en cada punto del borde
  const outward = new Map<number, THREE.Vector3>();
  for (const { a, b, opposite } of border) {
    for (const v of [a, b]) {
      const dir = outward.get(weld[v]) || new THREE.Vector3();
      _p.fromArray(pos, v * 3);
      _c.fromArray(pos, a * 3).add(_bestC.fromArray(pos, b * 3)).multiplyScalar(0.5);
      dir.add(_c.sub(_bestC.fromArray(pos, opposite * 3)).normalize());
      outward.set(weld[v], dir);
    }
  }

  const rim = [...outward.keys()];
  const hem = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let best = Infinity;
    for (const r of rim) {
      const dx = pos[r * 3] - pos[i * 3];
      const dy = pos[r * 3 + 1] - pos[i * 3 + 1];
      const dz = pos[r * 3 + 2] - pos[i * 3 + 2];
      best = Math.min(best, dx * dx + dy * dy + dz * dz);
    }
    hem[i] = Math.sqrt(best);
  }

  // Tres filas por punto del borde: canto exterior, canto interior y vuelta por dentro
  const rowOf = new Map<number, number>();
  const source: number[] = [];
  const addPos: number[] = [];
  const addNormal: number[] = [];
  const addHem: number[] = [];
  for (const r of rim) {
    rowOf.set(r, count + source.length);
    const out = outward.get(r)!;
    _n.fromArray(normal, r * 3);
    out.addScaledVector(_n, -out.dot(_n)).normalize();
    _p.fromArray(pos, r * 3);
    const push = (alongOut: number, alongNormal: number, nx: THREE.Vector3) => {
      _c.copy(_p).addScaledVector(out, alongOut).addScaledVector(_n, alongNormal);
      addPos.push(_c.x, _c.y, _c.z);
      addNormal.push(nx.x, nx.y, nx.z);
      addHem.push(0);
      source.push(r);
    };
    push(0, 0, out);
    push(0, -HEM_THICKNESS, out);
    push(-HEM_RETURN, -HEM_THICKNESS, _bestC.copy(_n).negate());
  }
  const addIndex: number[] = [];
  for (const { a, b } of border) {
    const ra = rowOf.get(weld[a])!;
    const rb = rowOf.get(weld[b])!;
    for (let k = 0; k < 2; k++) addIndex.push(rb + k, ra + k, ra + k + 1, rb + k, ra + k + 1, rb + k + 1);
  }

  const extend = (name: string, extra: ArrayLike<number> | null) => {
    const attr = geo.attributes[name] as THREE.BufferAttribute;
    const size = attr.itemSize;
    const Type = attr.array.constructor as new (n: number) => Float32Array;
    const out = new Type(attr.array.length + source.length * size);
    out.set(attr.array as Float32Array);
    for (let i = 0; i < source.length; i++) {
      for (let k = 0; k < size; k++) {
        out[(count + i) * size + k] = extra ? extra[i * size + k] : attr.array[source[i] * size + k];
      }
    }
    geo.setAttribute(name, new THREE.BufferAttribute(out, size, attr.normalized));
  };
  geo.setAttribute('hemDistance', new THREE.BufferAttribute(hem, 1));
  extend('position', addPos);
  extend('normal', addNormal);
  extend('hemDistance', addHem);
  extend('uv', null);
  extend('skinIndex', null);
  extend('skinWeight', null);
  geo.setIndex([...Array.from(index), ...addIndex]);
}
