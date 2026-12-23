import type { BodyDetection, PhotoPoint } from './detect';

/** Colores que se leen de las fotos: iris, pelo y ropa. Son medianas, así que ignoran brillos y sombras. */

type Rgb = [number, number, number];

const luma = (c: ArrayLike<number>): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** La figura muestra el iris más oscuro que el color elegido, por la sombra del párpado. */
const EYE_GAIN = 1.4;

function medianColor(pixels: Rgb[]): Rgb {
  const middle = (c: number) => pixels.map((p) => p[c]).sort((a, b) => a - b)[pixels.length >> 1];
  return [middle(0), middle(1), middle(2)];
}

function toHex(rgb: Rgb, gain = 1): string {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v * gain))).toString(16).padStart(2, '0')).join('')}`;
}

function collect(
  image: HTMLCanvasElement,
  box: { x0: number; y0: number; x1: number; y1: number },
  keep: (x: number, y: number) => boolean
): Rgb[] {
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const w = Math.min(image.width, Math.ceil(box.x1)) - x0;
  const h = Math.min(image.height, Math.ceil(box.y1)) - y0;
  if (w <= 0 || h <= 0) return [];
  const data = image.getContext('2d', { willReadFrequently: true })!.getImageData(x0, y0, w, h).data;
  const step = Math.max(1, Math.round(Math.sqrt((w * h) / 20000)));
  const out: Rgb[] = [];
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      if (!keep(x + x0, y + y0)) continue;
      const i = (y * w + x) * 4;
      out.push([data[i], data[i + 1], data[i + 2]]);
    }
  }
  return out;
}

const inMask = (body: BodyDetection, x: number, y: number): boolean => {
  const { data, width, height } = body.mask;
  const i = Math.round(x);
  const j = Math.round(y);
  return i >= 0 && j >= 0 && i < width && j < height && data[j * width + i] > 0.7;
};

/** Color del iris; null si la foto no tiene resolución para verlo. */
export function readEyeColor(image: HTMLCanvasElement, face: PhotoPoint[]): string | null {
  const pixels: Rgb[] = [];
  for (const center of [468, 473]) {
    const c = face[center];
    const radius = [1, 2, 3, 4].reduce((s, k) => s + Math.hypot(face[center + k].x - c.x, face[center + k].y - c.y), 0) / 4;
    if (radius < 4) continue;
    // Se evita la pupila, el borde y la parte de arriba, que suele dar sombra el párpado
    pixels.push(
      ...collect(image, { x0: c.x - radius, y0: c.y - radius, x1: c.x + radius, y1: c.y + radius }, (x, y) => {
        const d = Math.hypot(x - c.x, y - c.y) / radius;
        return d > 0.5 && d < 0.85 && y > c.y - radius * 0.35 && y < c.y + radius * 0.6;
      })
    );
  }
  if (pixels.length < 20) return null;
  const typical = luma(medianColor([...pixels]));
  return toHex(medianColor(pixels.filter((p) => luma(p) < typical * 1.8)), EYE_GAIN);
}

/** Tono típico de la piel y del pelo en una foto concreta. */
export interface HairLook {
  skin: Rgb;
  hair: Rgb;
}

/** Diferencia entre dos colores en la que pesa más el matiz que la luz, que cambia con las sombras. */
export function colorGap(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const log = (v: number) => Math.log(v + 4);
  const redGreen = log(a[0]) - log(a[1]) - log(b[0]) + log(b[1]);
  const greenBlue = log(a[1]) - log(a[2]) - log(b[1]) + log(b[2]);
  const light = (log(luma(a)) - log(luma(b))) * 0.35;
  return Math.hypot(redGreen, greenBlue, light);
}

/** Pelo que se ve encima de la frente; null si no hay o no se distingue de la piel. */
export function findHair(image: HTMLCanvasElement, face: PhotoPoint[], body: BodyDetection | null): HairLook | null {
  if (!body) return null;
  const top = face[10];
  const size = Math.hypot(face[152].x - top.x, face[152].y - top.y);
  const patch = size * 0.05;
  const cheeks = [50, 280, 151].flatMap((p) =>
    collect(image, { x0: face[p].x - patch, x1: face[p].x + patch, y0: face[p].y - patch, y1: face[p].y + patch }, () => true)
  );
  if (!cheeks.length) return null;
  const skin = medianColor(cheeks);
  const above = collect(
    image,
    { x0: top.x - size * 0.3, x1: top.x + size * 0.3, y0: top.y - size * 0.34, y1: top.y - size * 0.06 },
    (x, y) => inMask(body, x, y)
  );
  const hair = above.filter((p) => colorGap(p, skin) > 0.16);
  return hair.length > 60 && hair.length > above.length * 0.4 ? { skin, hair: medianColor(hair) } : null;
}

/** Corrige `current`, el color puesto en la figura, para que su pelo se vea como el de la foto. */
export function matchHair(current: string, wanted: Rgb, shown: Rgb): string {
  const value = parseInt(current.slice(1), 16);
  const now = [value >> 16, (value >> 8) & 255, value & 255];
  return toHex(now.map((v, c) => (Math.max(8, v) * (wanted[c] + 4)) / (shown[c] + 4)) as Rgb);
}

export const toColor = (rgb: Rgb): string => toHex(rgb);

/** Colores de la ropa y el calzado en una foto de cuerpo entero. */
export function readClothingColors(image: HTMLCanvasElement, body: BodyDetection): { top: string; bottom: string; shoes: string } | null {
  const p = body.points;
  const lerp = (a: PhotoPoint, b: PhotoPoint, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const around = (centers: { x: number; y: number }[], rx: number, ry: number): Rgb[] =>
    centers.flatMap((c) =>
      collect(image, { x0: c.x - rx, x1: c.x + rx, y0: c.y - ry, y1: c.y + ry }, (x, y) => inMask(body, x, y))
    );
  const chest = lerp(p[11], p[12], 0.5) as PhotoPoint;
  const pelvis = lerp(p[23], p[24], 0.5) as PhotoPoint;
  const width = Math.hypot(p[11].x - p[12].x, p[11].y - p[12].y);
  const top = around([lerp(chest, pelvis, 0.45)], width * 0.28, width * 0.3);
  const bottom = around([lerp(p[23], p[25], 0.5), lerp(p[24], p[26], 0.5)], width * 0.1, width * 0.25);
  const shoes = around([lerp(p[27], p[31], 0.7), lerp(p[28], p[32], 0.7)], width * 0.1, width * 0.08);
  if (top.length < 30 || bottom.length < 30 || shoes.length < 12) return null;
  return { top: toHex(medianColor(top)), bottom: toHex(medianColor(bottom)), shoes: toHex(medianColor(shoes)) };
}
