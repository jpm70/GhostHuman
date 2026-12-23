import type { FaceLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';

/**
 * Detección de cara y postura en el propio navegador (MediaPipe). Todo se sirve desde la app:
 * las fotos no salen del equipo. La librería solo se carga al usar las fotos.
 */

const MODELS = `${import.meta.env.BASE_URL}assets/mediapipe`;

/** Punto en píxeles de la foto; `z` va en la misma escala y crece al alejarse de la cámara. */
export interface PhotoPoint {
  x: number;
  y: number;
  z: number;
}

export interface FaceDetection {
  points: PhotoPoint[];
}

export interface BodyDetection {
  points: PhotoPoint[];
  /** Confianza (0–1) de que cada punto se vea en la foto. */
  visibility: number[];
  mask: { data: Float32Array; width: number; height: number };
}

type Source = HTMLCanvasElement | OffscreenCanvas;

let faceTask: Promise<FaceLandmarker> | null = null;
let poseTask: Promise<PoseLandmarker> | null = null;

/** Si la carga falla no se guarda el fallo: el siguiente intento vuelve a probar. */
function once<T>(current: Promise<T> | null, start: () => Promise<T>, forget: () => void): Promise<T> {
  return (
    current ??
    start().catch((err) => {
      forget();
      throw err;
    })
  );
}

function getFaceTask(): Promise<FaceLandmarker> {
  faceTask = once(
    faceTask,
    async () => {
      const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
      return FaceLandmarker.createFromOptions(
        { wasmLoaderPath, wasmBinaryPath },
        {
          baseOptions: { modelAssetPath: `${MODELS}/face_landmarker.task`, delegate: 'CPU' },
          runningMode: 'IMAGE',
          numFaces: 1,
        }
      );
    },
    () => (faceTask = null)
  );
  return faceTask;
}

function getPoseTask(): Promise<PoseLandmarker> {
  poseTask = once(
    poseTask,
    async () => {
      const { PoseLandmarker } = await import('@mediapipe/tasks-vision');
      return PoseLandmarker.createFromOptions(
        { wasmLoaderPath, wasmBinaryPath },
        {
          baseOptions: { modelAssetPath: `${MODELS}/pose_landmarker_heavy.task`, delegate: 'CPU' },
          runningMode: 'IMAGE',
          numPoses: 1,
          outputSegmentationMasks: true,
        }
      );
    },
    () => (poseTask = null)
  );
  return poseTask;
}

/** 478 puntos de la cara (468 de la malla y 5 por iris), o null si no hay ninguna. */
export async function detectFace(image: Source): Promise<FaceDetection | null> {
  const task = await getFaceTask();
  const found = task.detect(image).faceLandmarks[0];
  if (!found) return null;
  const { width, height } = image;
  return { points: found.map((p) => ({ x: p.x * width, y: p.y * height, z: p.z * width })) };
}

/** 33 puntos del cuerpo y la silueta de la persona, o null si no hay ninguna. */
export async function detectBody(image: Source): Promise<BodyDetection | null> {
  const task = await getPoseTask();
  const result = task.detect(image);
  try {
    const found = result.landmarks[0];
    const mask = result.segmentationMasks?.[0];
    if (!found || !mask) return null;
    const { width, height } = image;
    return {
      points: found.map((p) => ({ x: p.x * width, y: p.y * height, z: p.z * width })),
      visibility: found.map((p) => p.visibility ?? 1),
      mask: { data: mask.getAsFloat32Array().slice(), width: mask.width, height: mask.height },
    };
  } finally {
    result.close();
  }
}
