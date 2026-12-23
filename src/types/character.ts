export type BaseArchetype = 'neutral' | 'masculine' | 'feminine';

export type HairStyle =
  | 'short'
  | 'medium'
  | 'bob'
  | 'ponytail'
  | 'updo'
  | 'curly'
  | 'buzz'
  | 'none';

export type ExpressionId = 'neutral' | 'smile' | 'serious' | 'surprise';

export type TopGarment = 'none' | 'base' | 'tshirt' | 'jacket';
export type BottomGarment = 'none' | 'base' | 'trousers';
export type ShoesGarment = 'none' | 'sneakers' | 'boots';
export type FabricFinish = 'cotton' | 'satin' | 'leather';

export type PoseId = 'apose' | 'tpose' | 'natural' | 'contrapposto' | 'portrait';
export type LightingPreset = 'neutral' | 'editorial' | 'technical' | 'silhouette';
export type ViewMode = 'pbr' | 'clay' | 'wireframe' | 'normal';
export type StudioTheme = 'dark' | 'light';
export type CameraPreset = 'full' | 'face' | 'profile' | 'back';

export interface BodyParams {
  archetype: BaseArchetype;
  heightCm: number;        // 150 - 200
  build: number;           // -1 (slim) to +1 (heavy)
  muscle: number;          // 0 to 1
  shoulders: number;       // -1 to +1
  chest: number;           // -1 to +1
  waist: number;           // -1 to +1
  hips: number;            // -1 to +1
  armLength: number;       // -1 to +1
  legLength: number;       // -1 to +1
}

export interface FaceParams {
  width: number;           // -1 to +1
  jawWidth: number;        // -1 to +1
  chinLength: number;      // -1 to +1
  cheekbones: number;      // -1 to +1
  noseLength: number;      // -1 to +1
  noseWidth: number;       // -1 to +1
  lipFullness: number;     // -1 to +1
  eyeSize: number;         // -1 to +1
  eyeSpacing: number;      // -1 to +1
  browThickness: number;   // 0 to 1
  browTilt: number;        // -1 to +1
  earSize: number;         // -1 to +1
  expression: ExpressionId;
  ageFeel: number;         // 0 to 1 (subtle roughness/contour maturity)
  skinTone: string;        // hex
  skinWarmth: number;      // -1 to +1
  skinRoughness: number;   // 0.32 to 0.78
  poreDetail: number;      // 0 to 1
  eyeColor: string;        // hex
}

export interface HairParams {
  style: HairStyle;
  volume: number;          // 0.75 to 1.3
  length: number;          // 0.75 to 1.35
  color: string;           // hex
  roughness: number;       // 0.25 to 0.85
}

export interface ClothingParams {
  top: TopGarment;
  topColor: string;
  topFinish: FabricFinish;
  bottom: BottomGarment;
  bottomColor: string;
  bottomFinish: FabricFinish;
  shoes: ShoesGarment;
  shoesColor: string;
}

/** Parecido sacado de las fotos: forma de la cara y piel fotográfica (guardada aparte por `id`). */
export interface FaceLikeness {
  id: string;
  /** Coeficientes de la deformación, tres por punto de la cara. */
  shape: number[];
  /** Tono de piel medido en la foto; si se cambia el tono, la foto se tiñe en la misma proporción. */
  skinTone: string;
}

export interface CharacterParams {
  name: string;
  body: BodyParams;
  face: FaceParams;
  hair: HairParams;
  clothing: ClothingParams;
  pose: PoseId;
  smplxBetas: number[]; // 10 standard SMPL-X shape betas derived/synced
  likeness?: FaceLikeness | null;
}

export interface StudioSettings {
  theme: StudioTheme;
  lighting: LightingPreset;
  viewMode: ViewMode;
  idleAnimation: boolean;
  turntable: boolean;
  showFloorGrid: boolean;
  dockOpen: boolean;
  referenceOpacity: number;
  referenceVisible: boolean;
  referenceMode: 'overlay' | 'side';
  meshEngine: 'mpfb2' | 'procedural';
}

export type PhotoSlotId =
  | 'face_front'
  | 'face_three_quarter'
  | 'body_front'
  | 'body_side';

export interface PhotoSlotData {
  id: PhotoSlotId;
  label: string;
  hint: string;
  required: boolean;
  dataUrl: string | null;
  /** Foto original, a toda resolución. */
  file: File | null;
  fileName: string | null;
  width: number;
  height: number;
  sizeKB: number;
}

export interface AnthropometricMeasurements {
  alturaCm: number;
  hombrosCm: number;
  pechoCm: number;
  cinturaCm: number;
  caderaCm: number;
  brazoCm: number;
  entrepiernaCm: number;
  cabezaCm: number;
  cuelloCm: number;
  pesoEstimadoKg: number;
}

export interface SavedPreset {
  id: string;
  name: string;
  updatedAt: string;
  params: CharacterParams;
}

export const PHOTO_SLOT_TEMPLATES: Omit<
  PhotoSlotData,
  'dataUrl' | 'file' | 'fileName' | 'width' | 'height' | 'sizeKB'
>[] = [
  {
    id: 'face_front',
    label: 'Rostro frontal',
    hint: 'De cerca, seria, luz uniforme, sin gafas ni pelo en la cara',
    required: true,
  },
  {
    id: 'face_three_quarter',
    label: 'Rostro tres cuartos',
    hint: 'Giro suave de 35°–45° para pómulos y nariz',
    required: false,
  },
  {
    id: 'body_front',
    label: 'Cuerpo frontal',
    hint: 'De la cabeza a los pies, brazos separados, ropa ajustada',
    required: true,
  },
  {
    id: 'body_side',
    label: 'Perfil lateral',
    hint: 'Solo para el servidor local: mirando a la izquierda de la foto',
    required: false,
  },
];

export const DEFAULT_CHARACTER: CharacterParams = {
  name: 'Figura Estudio 01',
  body: {
    archetype: 'neutral',
    heightCm: 176,
    build: 0.0,
    muscle: 0.42,
    shoulders: 0.08,
    chest: 0.05,
    waist: -0.05,
    hips: 0.0,
    armLength: 0.0,
    legLength: 0.05,
  },
  face: {
    width: 0.0,
    jawWidth: 0.05,
    chinLength: 0.0,
    cheekbones: 0.15,
    noseLength: 0.0,
    noseWidth: 0.0,
    lipFullness: 0.1,
    eyeSize: 0.05,
    eyeSpacing: 0.0,
    browThickness: 0.52,
    browTilt: 0.0,
    earSize: 0.0,
    expression: 'neutral',
    ageFeel: 0.25,
    skinTone: '#d4a688',
    skinWarmth: 0.08,
    skinRoughness: 0.52,
    poreDetail: 0.48,
    eyeColor: '#4c6272',
  },
  hair: {
    style: 'short',
    volume: 1.0,
    length: 1.0,
    color: '#2c221d',
    roughness: 0.55,
  },
  clothing: {
    top: 'tshirt',
    topColor: '#252932',
    topFinish: 'cotton',
    bottom: 'trousers',
    bottomColor: '#1d222b',
    bottomFinish: 'cotton',
    shoes: 'sneakers',
    shoesColor: '#d1d5db',
  },
  pose: 'natural',
  smplxBetas: [0.0, 0.2, 0.1, 0.15, 0.0, -0.1, 0.05, 0.0, 0.0, 0.0],
};

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  theme: 'dark',
  lighting: 'neutral',
  viewMode: 'pbr',
  idleAnimation: true,
  turntable: false,
  showFloorGrid: true,
  dockOpen: true,
  referenceOpacity: 0.35,
  referenceVisible: false,
  referenceMode: 'overlay',
  meshEngine: 'mpfb2',
};

export const BUILTIN_PRESETS: SavedPreset[] = [
  {
    id: 'preset-neutral-studio',
    name: 'Estudio Neutro',
    updatedAt: 'Base',
    params: DEFAULT_CHARACTER,
  },
  {
    id: 'preset-athletic',
    name: 'Perfil Atlético',
    updatedAt: 'Base',
    params: {
      ...DEFAULT_CHARACTER,
      name: 'Perfil Atlético',
      body: {
        archetype: 'masculine',
        heightCm: 184,
        build: 0.12,
        muscle: 0.85,
        shoulders: 0.48,
        chest: 0.38,
        waist: -0.25,
        hips: -0.15,
        armLength: 0.12,
        legLength: 0.18,
      },
      face: {
        ...DEFAULT_CHARACTER.face,
        jawWidth: 0.4,
        chinLength: 0.18,
        cheekbones: 0.28,
        browThickness: 0.72,
        skinTone: '#c38f6e',
        eyeColor: '#524030',
      },
      hair: {
        style: 'buzz',
        volume: 1.0,
        length: 0.9,
        color: '#221c19',
        roughness: 0.62,
      },
      clothing: {
        top: 'jacket',
        topColor: '#2d353c',
        topFinish: 'leather',
        bottom: 'trousers',
        bottomColor: '#191c22',
        bottomFinish: 'cotton',
        shoes: 'boots',
        shoesColor: '#1c1d21',
      },
      pose: 'contrapposto',
      smplxBetas: [0.8, 0.35, 0.65, 0.45, -0.35, 0.25, 0.15, 0.0, 0.1, 0.0],
    },
  },
  {
    id: 'preset-editorial',
    name: 'Silueta Editorial',
    updatedAt: 'Base',
    params: {
      ...DEFAULT_CHARACTER,
      name: 'Silueta Editorial',
      body: {
        archetype: 'feminine',
        heightCm: 170,
        build: -0.22,
        muscle: 0.3,
        shoulders: -0.18,
        chest: 0.15,
        waist: -0.45,
        hips: 0.42,
        armLength: 0.05,
        legLength: 0.25,
      },
      face: {
        ...DEFAULT_CHARACTER.face,
        width: -0.18,
        jawWidth: -0.32,
        cheekbones: 0.45,
        lipFullness: 0.35,
        eyeSize: 0.28,
        browThickness: 0.42,
        skinTone: '#e2baa0',
        eyeColor: '#5d7c6a',
      },
      hair: {
        style: 'medium',
        volume: 1.12,
        length: 1.15,
        color: '#4e2f1e',
        roughness: 0.42,
      },
      clothing: {
        top: 'tshirt',
        topColor: '#dedbd6',
        topFinish: 'satin',
        bottom: 'trousers',
        bottomColor: '#2c313b',
        bottomFinish: 'cotton',
        shoes: 'boots',
        shoesColor: '#2b2421',
      },
      pose: 'contrapposto',
      smplxBetas: [-0.45, -0.6, -0.3, -0.5, 0.55, 0.25, -0.15, 0.2, 0.0, 0.0],
    },
  },
  {
    id: 'preset-sculpt-mannequin',
    name: 'Maniquí Anatómico',
    updatedAt: 'Base',
    params: {
      ...DEFAULT_CHARACTER,
      name: 'Maniquí Anatómico',
      body: {
        archetype: 'neutral',
        heightCm: 178,
        build: 0.0,
        muscle: 0.6,
        shoulders: 0.15,
        chest: 0.1,
        waist: -0.15,
        hips: 0.05,
        armLength: 0.0,
        legLength: 0.05,
      },
      hair: {
        style: 'none',
        volume: 1.0,
        length: 1.0,
        color: '#302b28',
        roughness: 0.5,
      },
      clothing: {
        top: 'base',
        topColor: '#7c828c',
        topFinish: 'cotton',
        bottom: 'base',
        bottomColor: '#6b7280',
        bottomFinish: 'cotton',
        shoes: 'none',
        shoesColor: '#6b7280',
      },
      pose: 'apose',
      smplxBetas: [0.1, 0.0, 0.25, 0.1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
    },
  },
];

export const SKIN_SWATCHES = [
  '#f0d0ba',
  '#e2baa0',
  '#d4a688',
  '#c38f6e',
  '#a97455',
  '#8b5a3c',
  '#6a422b',
  '#4c2e1e',
];

export const HAIR_SWATCHES = [
  '#191615',
  '#2c221d',
  '#4e2f1e',
  '#755033',
  '#a88355',
  '#c9b086',
  '#843b29',
  '#9ca3af',
];

export const EYE_SWATCHES = [
  '#302620',
  '#524030',
  '#7b6040',
  '#4c6272',
  '#5d7c6a',
  '#3c5a7a',
];

export const GARMENT_SWATCHES = [
  '#1d222b',
  '#252932',
  '#3b4252',
  '#dedbd6',
  '#8b8f98',
  '#4b3832',
  '#2f3e3b',
  '#2b3d59',
];

export function deriveSmplxBetas(body: BodyParams): number[] {
  const heightNorm = (body.heightCm - 175) / 10;
  const archetypeBias =
    body.archetype === 'masculine' ? 0.55 : body.archetype === 'feminine' ? -0.55 : 0;
  return [
    Number(heightNorm.toFixed(3)),
    Number((body.build * 2.1).toFixed(3)),
    Number((body.muscle * 1.4 - 0.35 + archetypeBias * 0.4).toFixed(3)),
    Number((body.shoulders * 1.6 + archetypeBias * 0.35).toFixed(3)),
    Number((body.chest * 1.35).toFixed(3)),
    Number((body.waist * 1.5).toFixed(3)),
    Number((body.hips * 1.6 - archetypeBias * 0.4).toFixed(3)),
    Number((body.armLength * 1.2).toFixed(3)),
    Number((body.legLength * 1.3).toFixed(3)),
    Number((body.build * 0.4 - body.muscle * 0.35).toFixed(3)),
  ];
}

export function computeMeasurements(
  params: CharacterParams
): AnthropometricMeasurements {
  const { body, face } = params;
  const h = body.heightCm;
  const scale = h / 176;
  const arch =
    body.archetype === 'masculine' ? 1 : body.archetype === 'feminine' ? -1 : 0;

  const hombrosCm =
    (43.5 + arch * 2.4 + body.shoulders * 4.5 + body.build * 3.0 + body.muscle * 2.2) *
    scale;
  const pechoCm =
    (93.0 + arch * 2.0 + body.chest * 8.5 + body.build * 10.5 + body.muscle * 4.5) *
    scale;
  const cinturaCm =
    (76.5 + arch * 2.8 + body.waist * 10.0 + body.build * 13.0 - body.muscle * 3.5) *
    scale;
  const caderaCm =
    (95.0 - arch * 2.6 + body.hips * 9.0 + body.build * 11.0 + body.muscle * 2.0) *
    scale;
  const brazoCm = (60.0 + body.armLength * 5.0) * scale;
  const entrepiernaCm = (81.5 + body.legLength * 6.5) * scale;
  const cabezaCm = 56.2 + face.width * 1.8 + body.build * 0.7;
  const cuelloCm = 36.2 + arch * 1.6 + body.build * 2.8 + body.muscle * 1.9;
  const bmi = 22.0 + body.build * 5.8 + body.muscle * 2.4 + arch * 0.8;
  const pesoEstimadoKg = bmi * (h / 100) * (h / 100);

  return {
    alturaCm: Number(h.toFixed(1)),
    hombrosCm: Number(hombrosCm.toFixed(1)),
    pechoCm: Number(pechoCm.toFixed(1)),
    cinturaCm: Number(cinturaCm.toFixed(1)),
    caderaCm: Number(caderaCm.toFixed(1)),
    brazoCm: Number(brazoCm.toFixed(1)),
    entrepiernaCm: Number(entrepiernaCm.toFixed(1)),
    cabezaCm: Number(cabezaCm.toFixed(1)),
    cuelloCm: Number(cuelloCm.toFixed(1)),
    pesoEstimadoKg: Number(pesoEstimadoKg.toFixed(1)),
  };
}

const STORAGE_PRESETS_KEY = 'humanoit_studio_presets_v1';
const STORAGE_CURRENT_KEY = 'humanoit_studio_current_v1';
const STORAGE_COMPANION_KEY = 'humanoit_studio_companion_url_v1';

export function loadSavedPresets(): SavedPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_PRESETS_KEY);
    if (!raw) return BUILTIN_PRESETS;
    const parsed = JSON.parse(raw) as SavedPreset[];
    if (!Array.isArray(parsed) || parsed.length === 0) return BUILTIN_PRESETS;
    return parsed;
  } catch {
    return BUILTIN_PRESETS;
  }
}

export function persistSavedPresets(presets: SavedPreset[]): void {
  try {
    localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage quota errors
  }
}

export function loadCurrentCharacter(): CharacterParams {
  try {
    const raw = localStorage.getItem(STORAGE_CURRENT_KEY);
    if (!raw) return DEFAULT_CHARACTER;
    const parsed = JSON.parse(raw) as Partial<CharacterParams>;
    return {
      ...DEFAULT_CHARACTER,
      ...parsed,
      body: { ...DEFAULT_CHARACTER.body, ...(parsed.body || {}) },
      face: { ...DEFAULT_CHARACTER.face, ...(parsed.face || {}) },
      hair: { ...DEFAULT_CHARACTER.hair, ...(parsed.hair || {}) },
      clothing: { ...DEFAULT_CHARACTER.clothing, ...(parsed.clothing || {}) },
    };
  } catch {
    return DEFAULT_CHARACTER;
  }
}

export function persistCurrentCharacter(params: CharacterParams): void {
  try {
    localStorage.setItem(STORAGE_CURRENT_KEY, JSON.stringify(params));
  } catch {
    // ignore storage quota errors
  }
}

export function loadCompanionUrl(): string {
  try {
    return localStorage.getItem(STORAGE_COMPANION_KEY) || 'http://127.0.0.1:8765';
  } catch {
    return 'http://127.0.0.1:8765';
  }
}

export function persistCompanionUrl(url: string): void {
  try {
    localStorage.setItem(STORAGE_COMPANION_KEY, url);
  } catch {
    // ignore
  }
}
