import { deriveSmplxBetas, type CharacterParams, type FaceParams, type PhotoSlotId } from '../types/character';
import type { PhotoSkin } from '../three/mpfb2Builder';
import type { StudioEngine } from '../three/studioEngine';
import { bakeSkin } from './bakeSkin';
import { findHair, matchHair, readClothingColors, readEyeColor, toColor } from './colors';
import { detectBody, detectFace } from './detect';
import { fitBody, isFullBody } from './fitBody';
import { fitFace, readFacePhoto, type FacePhoto, type FittedPhoto } from './fitFace';
import { toThreeCamera } from './pinhole';

/** Lado máximo con el que se trabaja: más resolución no llegaría al mapa de piel. */
const MAX_SIDE = 4096;
/** Con menos píxeles de cara, la piel sale borrosa. */
const SMALL_FACE = 700;

/** Deslizadores de forma que vuelven a cero: a partir de ahí, el cero es la cara de la foto. */
const FACE_SHAPE = [
  'width', 'jawWidth', 'chinLength', 'cheekbones', 'noseLength', 'noseWidth', 'lipFullness', 'eyeSize', 'eyeSpacing',
  'browTilt',
] as const satisfies readonly (keyof FaceParams)[];

export interface PersonalizeProgress {
  stage: string;
  /** De 0 a 100. */
  progress: number;
}

export interface Personalized {
  params: CharacterParams;
  skin: PhotoSkin | null;
  /** Avisos sobre lo que no se ha podido aprovechar de las fotos. */
  notes: string[];
}

async function openPhoto(file: Blob): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('El navegador no puede abrir una de las fotos. Guárdala como JPG o PNG.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

/** Color de pelo con el que el peinado de la figura se ve como el de la foto. */
async function fitHairColor(engine: StudioEngine, params: CharacterParams, photo: FittedPhoto): Promise<string | null> {
  if (!photo.hair) return null;
  let color = toColor(photo.hair.hair);
  if (params.hair.style === 'none' || params.hair.style === 'buzz') return color;
  // Cada peinado oscurece o aclara el color a su manera: se mide sobre la figura y se corrige
  for (let round = 0; round < 2; round++) {
    const { size } = photo.view;
    const drawn = engine.shootFigure(
      { ...params, pose: 'apose', hair: { ...params.hair, color } }, size, size, () => toThreeCamera(photo.view)
    );
    const seen = await detectFace(drawn);
    const shown = seen && findHair(drawn, seen.points, await detectBody(drawn));
    if (!shown) break;
    color = matchHair(color, photo.hair.hair, shown.hair);
  }
  return color;
}

/** Lleva las fotos a la figura: proporciones, forma de la cara, piel y colores. Todo ocurre en el navegador. */
export async function personalize(
  engine: StudioEngine,
  params: CharacterParams,
  files: Partial<Record<PhotoSlotId, Blob>>,
  onProgress: (update: PersonalizeProgress) => void
): Promise<Personalized> {
  const report = async (stage: string, progress: number) => {
    onProgress({ stage, progress });
    // Deja que se pinte el avance antes de ocupar el hilo
    await new Promise((resolve) => setTimeout(resolve, 30));
  };
  const notes: string[] = [];
  let next: CharacterParams = { ...params, likeness: null };

  await report('Abriendo las fotos', 2);
  const open = (id: PhotoSlotId) => (files[id] ? openPhoto(files[id]) : Promise.resolve(null));
  const [front, turned, fullBody] = await Promise.all([open('face_front'), open('face_three_quarter'), open('body_front')]);

  await report('Buscando la cara', 8);
  const faces: FacePhoto[] = [];
  for (const [image, label] of [[front, 'rostro frontal'], [turned, 'rostro tres cuartos']] as const) {
    if (!image) continue;
    const found = await readFacePhoto(image);
    if (found) faces.push(found);
    else notes.push(`No se ha encontrado una cara en la foto de ${label}.`);
  }
  if (!faces.length && fullBody) {
    const found = await readFacePhoto(fullBody);
    if (found) faces.push(found);
  }

  if (fullBody) {
    await report('Midiendo el cuerpo', 18);
    const body = await detectBody(fullBody);
    if (body && isFullBody(body)) {
      const measured = { ...next.body, ...(await fitBody(engine, next, body)) };
      next = { ...next, body: measured, smplxBetas: deriveSmplxBetas(measured) };
      const colors = readClothingColors(fullBody, body);
      if (colors) {
        next.clothing = { ...next.clothing, topColor: colors.top, bottomColor: colors.bottom, shoesColor: colors.shoes };
      }
    } else {
      notes.push('En la foto de cuerpo no se ve a la persona entera: las proporciones no han cambiado.');
    }
  }

  if (!faces.length) {
    if (fullBody && !front && !turned) notes.push('La cara no se distingue en la foto de cuerpo.');
    if (!fullBody || notes.some((note) => note.startsWith('En la foto de cuerpo'))) {
      throw new Error('No se ha reconocido a nadie en las fotos. Prueba con otra más cercana y con luz uniforme.');
    }
    return { params: { ...next, likeness: params.likeness }, skin: null, notes };
  }

  const face = { ...next.face, skinWarmth: 0 };
  for (const key of FACE_SHAPE) face[key] = 0;
  next = { ...next, face };
  const fit = await fitFace(engine, next, faces, (round, total) =>
    onProgress({ stage: 'Ajustando la forma de la cara', progress: 40 + (round / total) * 30 })
  );

  const id = `foto-${Date.now().toString(36)}`;
  const shape = Array.from(fit.shape, (v) => Math.round(v * 1e6) / 1e6);
  next = { ...next, likeness: { id, shape, skinTone: next.face.skinTone } };
  await report('Pasando la piel a la figura', 74);
  const { skin, skinTone } = bakeSkin(engine, next, fit.photos);

  await report('Leyendo los colores', 92);
  const main = faces[0];
  const eyeColor = readEyeColor(main.image, main.imagePoints);
  const hairColor = await fitHairColor(engine, { ...next, face: { ...next.face, skinTone } }, fit.photos[0]);
  next = {
    ...next,
    face: { ...next.face, skinTone, ...(eyeColor ? { eyeColor } : {}) },
    hair: { ...next.hair, ...(hairColor ? { color: hairColor } : {}) },
    likeness: { id, shape, skinTone },
  };
  if (main.crop.size < SMALL_FACE) notes.push('La cara ocupa pocos píxeles: con una foto más cercana la piel saldrá más nítida.');
  return { params: next, skin, notes };
}
