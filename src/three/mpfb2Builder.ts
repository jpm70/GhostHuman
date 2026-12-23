import * as THREE from 'three';
import {
  CharacterParams,
  FaceLikeness,
  FabricFinish,
  PoseId,
  ViewMode,
} from '../types/character';
import {
  createHairCardAlphaTexture,
} from './proceduralTextures';
import { FaceField, facePointsOn } from '../photo/faceField';
import { createEyelashGeometry } from './eyelashes';
import { finishGarmentEdges, layerTopOverBottom, tuckBodyUnder } from './garmentLayers';
import { applyFabricDetail, applyFuzz, createSurfaceDetail, injectSkinDetail, type SurfaceDetail } from './surfaceDetail';

type Span = [number, number];

const ASSETS_BASE = `${import.meta.env.BASE_URL}assets/mpfb2`;

interface Mpfb2BoneMeta {
  name: string;
  parent: number;
  head: [number, number, number];
}

interface Mpfb2MorphMeta {
  count: number;
  indices: Span;
  deltas: Span;
}

interface Mpfb2Meta {
  license: string;
  sourceVertCount: number;
  body: {
    srcVertIndices: Span;
    positions: Span;
    uvs: Span;
    indices: Span;
    skinIndices: Span;
    skinWeights: Span;
  };
  eyelashes: {
    srcVertIndices: Span;
    positions: Span;
    uvs: Span;
    indices: Span;
  };
  garments: Record<string, Span>;
  bones: Mpfb2BoneMeta[];
  leftEyeCenter: [number, number, number];
  rightEyeCenter: [number, number, number];
  leftEyeAnchors: number[];
  rightEyeAnchors: number[];
  eyeRadius: number;
  morphs: Record<string, Mpfb2MorphMeta>;
}

interface Mpfb2SkinImages {
  sss: HTMLImageElement;
  face: HTMLImageElement;
  lips: HTMLImageElement;
  ears: HTMLImageElement;
  eyelids: HTMLImageElement;
  fingernails: HTMLImageElement;
  toenails: HTMLImageElement;
  aureolae: HTMLImageElement;
  crotch: HTMLImageElement;
  eyeIris: HTMLImageElement;
  skinYoungFemale: HTMLImageElement;
  skinYoungMale: HTMLImageElement;
  skinMatureFemale: HTMLImageElement;
  skinMatureMale: HTMLImageElement;
}

interface Mpfb2HairStyleMeta {
  id: string;
  label: string;
  author: string;
  bin: string;
  diffuse: string | null;
  normal: string | null;
  alphaMode: 'opaque' | 'blend';
  tintMode: 'solid' | 'grayscale_tint';
  refCount: number;
  renderVertCount: number;
  indexCount: number;
  indexU32: boolean;
  xScale: [number, number, number];
  yScale: [number, number, number];
  zScale: [number, number, number];
  buffers: {
    anchorIndices: Span;
    anchorWeights: Span;
    anchorOffsets: Span;
    uvs: Span;
    renderToRef: Span;
    indices: Span;
  };
}

interface Mpfb2HairMeta {
  license: string;
  styles: Record<string, Mpfb2HairStyleMeta>;
}

interface Mpfb2ExtrasMeta {
  license: string;
  items: Record<string, Mpfb2HairStyleMeta>;
}

interface LoadedMpfb2Hair {
  meta: Mpfb2HairStyleMeta;
  anchorIndices: Uint16Array;
  anchorWeights: Float32Array;
  anchorOffsets: Float32Array;
  uvs: Float32Array;
  renderToRef: Uint16Array;
  indices: Uint16Array | Uint32Array;
  diffuseImg: HTMLImageElement | null;
  normalTex: THREE.Texture | null;
}

interface LoadedMpfb2Assets {
  meta: Mpfb2Meta;
  buffer: ArrayBuffer;
  images: Mpfb2SkinImages;
  bodySrcVertIndices: Uint16Array;
  bodyBasePos: Float32Array;
  bodyUvs: Float32Array;
  bodyIndices: Uint16Array;
  srcSkinIndices: Uint8Array;
  srcSkinWeights: Float32Array;
  lashSrcVertIndices: Uint16Array;
  lashBasePos: Float32Array;
  lashUvs: Float32Array;
  lashIndices: Uint16Array;
  garmentIndices: Record<string, Uint16Array>;
  morphViews: Record<string, { indices: Uint16Array; deltas: Float32Array }>;
  srcToRenderVerts: number[][];
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`No se pudo cargar la textura: ${url}`));
    img.src = url;
  });
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function rgbCss(r: number, g: number, b: number, a = 1): string {
  const cr = Math.round(clamp01(r) * 255);
  const cg = Math.round(clamp01(g) * 255);
  const cb = Math.round(clamp01(b) * 255);
  return a < 1 ? `rgba(${cr},${cg},${cb},${a})` : `rgb(${cr},${cg},${cb})`;
}

/**
 * Crops the upper-right photorealistic MakeHuman eye from eye_iris.png (1024x1024)
 * and re-maps it onto an equirectangular sphere UV with 0.5 horizontal compensation
 * and live iris color tinting (preserving veined white sclera and black pupil).
 */
function createMpfb2EyeTexture(
  sourceImg: HTMLImageElement,
  irisHex: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const cropSize = 512;
  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = cropSize;
  cropCanvas.height = cropSize;
  const cctx = cropCanvas.getContext('2d')!;
  // Upper-right eye in MakeHuman brown_eye.png sits around (422, 22) with size ~590x590
  cctx.drawImage(sourceImg, 422, 22, 588, 588, 0, 0, cropSize, cropSize);

  const imgData = cctx.getImageData(0, 0, cropSize, cropSize);
  const d = imgData.data;
  const target = new THREE.Color(irisHex);
  const tHsl = { h: 0, s: 0, l: 0 };
  target.getHSL(tHsl, THREE.SRGBColorSpace);

  const cx = cropSize * 0.5;
  const cy = cropSize * 0.5;
  const pupilR = cropSize * 0.088;
  const irisR = cropSize * 0.215;

  for (let y = 0; y < cropSize; y++) {
    for (let x = 0; x < cropSize; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist <= pupilR) {
        // La pupila de la foto deja un cerco rojizo
        const idx = (y * cropSize + x) * 4;
        const lum = (d[idx] * 0.3 + d[idx + 1] * 0.5 + d[idx + 2] * 0.2) * 0.35;
        d[idx] = d[idx + 1] = d[idx + 2] = Math.round(lum);
      } else if (dist < irisR * 0.96) {
        const idx = (y * cropSize + x) * 4;
        const r = d[idx] / 255;
        const g = d[idx + 1] / 255;
        const b = d[idx + 2] / 255;
        const lum = r * 0.32 + g * 0.52 + b * 0.16;
        // Blend iris texture luminance with target iris hue while keeping dark limbal ring & stroma fibers
        const limbal = dist > irisR * 0.8 ? 1 - (dist - irisR * 0.8) / (irisR * 0.18) : 1;
        const tinted = new THREE.Color().setHSL(
          tHsl.h,
          Math.min(0.88, tHsl.s * 0.92 + 0.08),
          Math.min(0.76, Math.max(0.05, tHsl.l * (0.45 + lum * 2.2) * Math.max(0.32, limbal)))
        );
        const mix = 0.94;
        d[idx] = Math.round((r * (1 - mix) + tinted.r * mix) * 255);
        d[idx + 1] = Math.round((g * (1 - mix) + tinted.g * mix) * 255);
        d[idx + 2] = Math.round((b * (1 - mix) + tinted.b * mix) * 255);
      }
    }
  }
  cctx.putImageData(imgData, 0, 0);

  // En la esfera, 2:1 ya son los mismos grados por píxel en ambos ejes: el iris va sin deformar
  const outW = 2048;
  const outH = 1024;
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const octx = out.getContext('2d')!;
  const grad = octx.createRadialGradient(outW / 2, outH / 2, 48, outW / 2, outH / 2, 640);
  grad.addColorStop(0, '#ebe6e1');
  grad.addColorStop(0.65, '#dfd7cf');
  grad.addColorStop(1, '#c8b6ab');
  octx.fillStyle = grad;
  octx.fillRect(0, 0, outW, outH);

  // Difumina el borde de la foto sobre el blanco del ojo
  cctx.globalCompositeOperation = 'destination-in';
  const fade = cctx.createRadialGradient(cx, cy, cropSize * 0.34, cx, cy, cropSize * 0.5);
  fade.addColorStop(0, 'rgba(0,0,0,1)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  cctx.fillStyle = fade;
  cctx.fillRect(0, 0, cropSize, cropSize);
  // Iris de unos 12 mm de diámetro
  const eyeSize = 670;
  octx.drawImage(cropCanvas, (outW - eyeSize) / 2, (outH - eyeSize) / 2, eyeSize, eyeSize);

  const tex = new THREE.CanvasTexture(out);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

/**
 * Re-tints a real CC0 MakeHuman RGBA hair diffuse map to any target hair hex color
 * while preserving strand highlights, darker roots, and the exact alpha channel.
 */
function createTintedHairTexture(
  sourceImg: HTMLImageElement,
  hairHex: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const maxDim = 2048;
  const scale = Math.min(1, maxDim / Math.max(sourceImg.naturalWidth || 512, sourceImg.naturalHeight || 512));
  const w = Math.max(16, Math.round((sourceImg.naturalWidth || 512) * scale));
  const h = Math.max(16, Math.round((sourceImg.naturalHeight || 512) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(sourceImg, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Estimate average luminance of opaque hair pixels so dark brown & bright ginger tint consistently
  let sumLum = 0;
  let cnt = 0;
  for (let i = 0; i < d.length; i += 16) {
    if (d[i + 3] > 60) {
      sumLum += (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
      cnt++;
    }
  }
  const avgLum = Math.max(0.14, Math.min(0.75, cnt > 0 ? sumLum / cnt : 0.38));

  // Los píxeles del lienzo son sRGB: usar los componentes lineales oscurecía y enrojecía el color
  const { r: tr, g: tg, b: tb } = new THREE.Color(hairHex).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);

  const contrast = 0.62 - 0.34 * clamp01((0.299 * tr + 0.587 * tg + 0.114 * tb) * 1.4);

  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a < 4) continue;
    const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
    const norm = Math.min(1.7, lum / avgLum);
    // La textura trae brillos y sombras pintados: se suavizan, y más en pelo claro, donde parecían metal
    const shade = Math.pow(Math.max(0.12, norm), contrast) * 0.82;
    d[i] = Math.round(clamp01(tr * shade) * 255);
    d[i + 1] = Math.round(clamp01(tg * Math.pow(shade, 1.06)) * 255);
    d[i + 2] = Math.round(clamp01(tb * shade) * 255);
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

interface ZoneMask {
  x: number;
  y: number;
  w: number;
  h: number;
  values: Uint8Array;
}

const zoneMaskCache = new WeakMap<HTMLImageElement, ZoneMask>();

/** Lee cada máscara una sola vez y guarda solo el rectángulo que contiene la zona pintada. */
function getZoneMask(maskImg: HTMLImageElement, sctx: CanvasRenderingContext2D): ZoneMask {
  const cached = zoneMaskCache.get(maskImg);
  if (cached) return cached;

  const { width: cw, height: ch } = sctx.canvas;
  sctx.globalCompositeOperation = 'source-over';
  sctx.clearRect(0, 0, cw, ch);
  sctx.drawImage(maskImg, 0, 0, cw, ch);
  const px = sctx.getImageData(0, 0, cw, ch).data;

  let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (px[(y * cw + x) * 4] < 8) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const w = Math.max(0, x1 - x0 + 1);
  const h = Math.max(0, y1 - y0 + 1);
  const values = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) values[y * w + x] = px[((y + y0) * cw + x + x0) * 4]; // JPEG gris: R==G==B
  }
  const mask: ZoneMask = { x: x0, y: y0, w, h, values };
  zoneMaskCache.set(maskImg, mask);
  return mask;
}

/**
 * Helper to convert a grayscale mask image into a tinted layer on a 2048x2048 canvas.
 */
function paintZoneMask(
  targetCtx: CanvasRenderingContext2D,
  scratchCanvas: HTMLCanvasElement,
  maskImg: HTMLImageElement,
  fillCss: string,
  alpha: number,
  composite: GlobalCompositeOperation = 'source-over'
): void {
  if (alpha <= 0.005) return;
  const sctx = scratchCanvas.getContext('2d', { willReadFrequently: true })!;
  const mask = getZoneMask(maskImg, sctx);
  if (mask.w === 0) return;

  // Convert luminance mask into alpha channel
  const id = sctx.createImageData(mask.w, mask.h);
  const px = id.data;
  const col = new THREE.Color(fillCss).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  const tr = Math.round(col.r * 255);
  const tg = Math.round(col.g * 255);
  const tb = Math.round(col.b * 255);
  for (let i = 0; i < px.length; i += 4) {
    const m = mask.values[i >> 2];
    if (m >= 8) {
      px[i] = tr;
      px[i + 1] = tg;
      px[i + 2] = tb;
      px[i + 3] = Math.round(m * alpha);
    }
  }
  sctx.clearRect(0, 0, scratchCanvas.width, scratchCanvas.height);
  sctx.putImageData(id, mask.x, mask.y);

  targetCtx.save();
  targetCtx.globalCompositeOperation = composite;
  targetCtx.drawImage(scratchCanvas, 0, 0, targetCtx.canvas.width, targetCtx.canvas.height);
  targetCtx.restore();
}

function createHairCardGeometry(
  width: number,
  length: number,
  curveBack: number,
  curveSide = 0,
  segs = 6
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, length, 2, segs);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const t = clamp01((length * 0.5 - y) / length);
    const zCurve = Math.sin(t * Math.PI * 0.85) * curveBack;
    const xCurve = t * t * curveSide;
    const widthTaper = 1 - Math.pow(t, 1.8) * 0.25;
    pos.setXYZ(i, x * widthTaper + xCurve, y - length * 0.5, zCurve);
  }
  geo.computeVertexNormals();
  return geo;
}

const UNIT_AXES: readonly number[] = [1, 1, 1];
const BUST_AXIS_SCALE: readonly number[] = [1, 0.35, 1.15];

/** Piel fotográfica de la cara: recorte del mapa de piel, en fracciones de su lado. */
export interface PhotoSkin {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Malla de la última figura construida, en reposo y en metros, por vértice fuente. */
export interface FigureRig {
  positions: Float32Array;
  /** Metros del mundo por unidad de la malla base. */
  scale: number;
}

export class Mpfb2HumanBuilder {
  private assets: LoadedMpfb2Assets | null = null;
  private loadingPromise: Promise<void> | null = null;
  private maxAnisotropy: number;

  private albedoCanvas: HTMLCanvasElement;
  private skinPreviewCanvas: HTMLCanvasElement;
  private roughCanvas: HTMLCanvasElement;
  private maskScratch: HTMLCanvasElement;
  private skinAlbedoTex: THREE.CanvasTexture | null = null;
  private skinRoughTex: THREE.CanvasTexture | null = null;
  private skinNormalFemaleTex: THREE.Texture | null = null;
  private skinNormalMaleTex: THREE.Texture | null = null;
  private sssTex: THREE.Texture | null = null;
  private detail: SurfaceDetail;
  private lashGeometry: THREE.BufferGeometry | null = null;
  private baseSrcPos: Float32Array | null = null;
  private faceField: FaceField | null = null;
  private likenessShift: { id: string; body: Float32Array; lashes: Float32Array } | null = null;
  private photoSkins = new Map<string, PhotoSkin>();
  /** Mapa de piel 4K: solo se crea si hay piel fotográfica. */
  private photoAlbedoCanvas: HTMLCanvasElement | null = null;
  private rig: FigureRig | null = null;
  private eyeTex: THREE.CanvasTexture | null = null;
  private hairCardAlphaTex: THREE.CanvasTexture;

  private lastSkinKey = '';
  private lastEyeKey = '';
  private pendingHiResSkin = false;
  private skinRefineTimer: number | null = null;

  private hairMeta: Mpfb2HairMeta | null = null;
  private hairCache = new Map<string, LoadedMpfb2Hair>();
  private hairLoading = new Set<string>();
  private extrasMeta: Mpfb2ExtrasMeta | null = null;
  private extrasCache = new Map<string, LoadedMpfb2Hair>();
  private extrasLoading = new Set<string>();
  private tintedHairTexCache = new Map<string, THREE.CanvasTexture>();
  private onHairLoaded?: () => void;

  private boneMap = new Map<string, THREE.Bone>();
  private boneRestQuats = new Map<string, THREE.Quaternion>();
  private leftEyeMesh: THREE.Mesh | null = null;
  private rightEyeMesh: THREE.Mesh | null = null;
  private activePose: PoseId = 'apose';
  private isLoaded = false;

  constructor(maxAnisotropy = 4, onHairLoaded?: () => void) {
    this.maxAnisotropy = maxAnisotropy;
    this.onHairLoaded = onHairLoaded;

    this.albedoCanvas = document.createElement('canvas');
    this.albedoCanvas.width = 2048;
    this.albedoCanvas.height = 2048;

    this.skinPreviewCanvas = document.createElement('canvas');
    this.skinPreviewCanvas.width = 1024;
    this.skinPreviewCanvas.height = 1024;

    this.roughCanvas = document.createElement('canvas');
    this.roughCanvas.width = 1024;
    this.roughCanvas.height = 1024;

    // 1024 scratch keeps zone mask tinting super fast while compositing onto the skin canvas
    this.maskScratch = document.createElement('canvas');
    this.maskScratch.width = 1024;
    this.maskScratch.height = 1024;

    this.detail = createSurfaceDetail(maxAnisotropy);
    this.hairCardAlphaTex = createHairCardAlphaTexture(maxAnisotropy);
  }

  public get ready(): boolean {
    return this.isLoaded && this.assets !== null;
  }

  public load(): Promise<void> {
    if (this.isLoaded) return Promise.resolve();
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = (async () => {
      const base = ASSETS_BASE;
      const [
        metaRes,
        binRes,
        sss,
        face,
        lips,
        ears,
        eyelids,
        fingernails,
        toenails,
        aureolae,
        crotch,
        eyeIris,
        skinYoungFemale,
        skinYoungMale,
        skinMatureFemale,
        skinMatureMale,
        skinNormFemaleImg,
        skinNormMaleImg,
        hairMetaRes,
        extrasMetaRes,
      ] = await Promise.all([
        fetch(`${base}/mpfb2_meta.json`).then((r) => {
          if (!r.ok) throw new Error('mpfb2_meta.json no encontrado');
          return r.json() as Promise<Mpfb2Meta>;
        }),
        fetch(`${base}/mpfb2_mesh.bin`).then((r) => {
          if (!r.ok) throw new Error('mpfb2_mesh.bin no encontrado');
          return r.arrayBuffer();
        }),
        loadImage(`${base}/textures/sss.png`),
        loadImage(`${base}/textures/mpfb_face.jpg`),
        loadImage(`${base}/textures/mpfb_lips.jpg`),
        loadImage(`${base}/textures/mpfb_ears.jpg`),
        loadImage(`${base}/textures/mpfb_eyelids.jpg`),
        loadImage(`${base}/textures/mpfb_fingernails.jpg`),
        loadImage(`${base}/textures/mpfb_toenails.jpg`),
        loadImage(`${base}/textures/mpfb_aureolae.jpg`),
        loadImage(`${base}/textures/mpfb_crotch.jpg`),
        loadImage(`${base}/textures/eye_iris.png`),
        loadImage(`${base}/textures/skin_young_female.jpg`),
        loadImage(`${base}/textures/skin_young_male.jpg`),
        loadImage(`${base}/textures/skin_mature_female.jpg`),
        loadImage(`${base}/textures/skin_mature_male.jpg`),
        loadImage(`${base}/textures/skin_normal_female.jpg`),
        loadImage(`${base}/textures/skin_normal_male.jpg`),
        fetch(`${base}/hair/hair_meta.json?v=2`)
          .then((r) => (r.ok ? (r.json() as Promise<Mpfb2HairMeta>) : null))
          .catch(() => null),
        fetch(`${base}/extras/extras_meta.json?v=2`)
          .then((r) => (r.ok ? (r.json() as Promise<Mpfb2ExtrasMeta>) : null))
          .catch(() => null),
      ]);

      this.sssTex = new THREE.Texture(sss);
      this.sssTex.colorSpace = THREE.NoColorSpace;
      this.sssTex.needsUpdate = true;

      this.skinNormalFemaleTex = new THREE.Texture(skinNormFemaleImg);
      this.skinNormalFemaleTex.colorSpace = THREE.NoColorSpace;
      this.skinNormalFemaleTex.anisotropy = Math.min(8, this.maxAnisotropy);
      this.skinNormalFemaleTex.needsUpdate = true;

      this.skinNormalMaleTex = new THREE.Texture(skinNormMaleImg);
      this.skinNormalMaleTex.colorSpace = THREE.NoColorSpace;
      this.skinNormalMaleTex.anisotropy = Math.min(8, this.maxAnisotropy);
      this.skinNormalMaleTex.needsUpdate = true;

      this.hairMeta = hairMetaRes;
      this.extrasMeta = extrasMetaRes;
      const preloads: Promise<void>[] = [];
      if (this.hairMeta?.styles?.short) {
        // Preload default short sculpted CC0 hair (151 KB) so it renders immediately on swap
        preloads.push(this.loadHairStyle('short').catch(() => undefined));
      }
      if (this.extrasMeta?.items?.eyebrows) {
        // Preload photorealistic CC0 eyebrows (5 KB) eagerly for instant realism
        preloads.push(this.loadExtra('eyebrows').catch(() => undefined));
      }
      if (preloads.length > 0) {
        await Promise.all(preloads);
      }

      const u16 = ([off, len]: Span) => new Uint16Array(binRes, off, len / 2);
      const u8 = ([off, len]: Span) => new Uint8Array(binRes, off, len);
      const f32 = ([off, len]: Span) => new Float32Array(binRes, off, len / 4);

      const bodySrcVertIndices = u16(metaRes.body.srcVertIndices);
      const srcToRenderVerts: number[][] = Array.from(
        { length: metaRes.sourceVertCount },
        () => []
      );
      for (let i = 0; i < bodySrcVertIndices.length; i++) {
        srcToRenderVerts[bodySrcVertIndices[i]].push(i);
      }

      const garmentIndices: Record<string, Uint16Array> = {};
      Object.entries(metaRes.garments).forEach(([k, span]) => {
        garmentIndices[k] = u16(span);
      });

      const morphViews: Record<string, { indices: Uint16Array; deltas: Float32Array }> = {};
      Object.entries(metaRes.morphs).forEach(([k, m]) => {
        morphViews[k] = {
          indices: u16(m.indices),
          deltas: f32(m.deltas),
        };
      });

      this.assets = {
        meta: metaRes,
        buffer: binRes,
        images: {
          sss,
          face,
          lips,
          ears,
          eyelids,
          fingernails,
          toenails,
          aureolae,
          crotch,
          eyeIris,
          skinYoungFemale,
          skinYoungMale,
          skinMatureFemale,
          skinMatureMale,
        },
        bodySrcVertIndices,
        bodyBasePos: f32(metaRes.body.positions),
        bodyUvs: f32(metaRes.body.uvs),
        bodyIndices: u16(metaRes.body.indices),
        srcSkinIndices: u8(metaRes.body.skinIndices),
        srcSkinWeights: f32(metaRes.body.skinWeights),
        lashSrcVertIndices: u16(metaRes.eyelashes.srcVertIndices),
        lashBasePos: f32(metaRes.eyelashes.positions),
        lashUvs: f32(metaRes.eyelashes.uvs),
        lashIndices: u16(metaRes.eyelashes.indices),
        garmentIndices,
        morphViews,
        srcToRenderVerts,
      };
      this.isLoaded = true;
    })();

    return this.loadingPromise;
  }

  /** Guarda la piel sacada de las fotos para las figuras con ese parecido. */
  public setPhotoSkin(id: string, skin: PhotoSkin): void {
    this.photoSkins.clear();
    this.photoSkins.set(id, skin);
    this.lastSkinKey = '';
  }

  public hasPhotoSkin(id: string): boolean {
    return this.photoSkins.has(id);
  }

  public get lastRig(): FigureRig | null {
    return this.rig;
  }

  public get skinLayout(): { uvs: Float32Array; indices: Uint16Array; sourceOf: Uint16Array } {
    const { bodyUvs, bodyIndices, bodySrcVertIndices } = this.assets!;
    return { uvs: bodyUvs, indices: bodyIndices, sourceOf: bodySrcVertIndices };
  }

  /** Malla base (sin deformar) por vértice fuente. */
  public getBasePositions(): Float32Array {
    if (!this.baseSrcPos) {
      const { meta, bodySrcVertIndices, bodyBasePos } = this.assets!;
      this.baseSrcPos = new Float32Array(meta.sourceVertCount * 3);
      bodySrcVertIndices.forEach((src, i) => {
        for (let a = 0; a < 3; a++) this.baseSrcPos![src * 3 + a] = bodyBasePos[i * 3 + a];
      });
    }
    return this.baseSrcPos;
  }

  public getFaceField(): FaceField {
    this.faceField ??= new FaceField(facePointsOn(this.getBasePositions()));
    return this.faceField;
  }

  /** Desplazamientos del parecido, calculados una vez por foto. */
  private getLikenessShift(likeness: FaceLikeness): { body: Float32Array; lashes: Float32Array } {
    if (this.likenessShift?.id !== likeness.id) {
      const field = this.getFaceField();
      this.likenessShift = {
        id: likeness.id,
        body: field.evaluate(this.getBasePositions(), likeness.shape, 3),
        lashes: field.evaluate(this.getLashGeometry().attributes.position.array, likeness.shape, 3),
      };
    }
    return this.likenessShift;
  }

  private getLashGeometry(): THREE.BufferGeometry {
    const { lashBasePos, lashIndices, meta } = this.assets!;
    this.lashGeometry ??= createEyelashGeometry(lashBasePos, lashIndices, meta.leftEyeCenter);
    return this.lashGeometry;
  }

  /** Piel sintética con los parámetros dados, sin la foto: sirve para igualar la luz de la foto. */
  public paintPlainSkin(params: CharacterParams): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 2048;
    this.paintSkin(params, canvas);
    return canvas;
  }

  /** Dibuja la foto sobre la piel sintética, teñida si se ha cambiado el tono de piel. */
  private paintPhotoSkin(params: CharacterParams, likeness: FaceLikeness, target: HTMLCanvasElement): void {
    const skin = this.photoSkins.get(likeness.id);
    if (!skin) return;
    const W = target.width;
    const w = Math.round(skin.width * W);
    const h = Math.round(skin.height * W);
    const patch = document.createElement('canvas');
    patch.width = w;
    patch.height = h;
    const pctx = patch.getContext('2d', { willReadFrequently: true })!;
    pctx.drawImage(skin.canvas, 0, 0, w, h);

    const now = new THREE.Color(params.face.skinTone).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    const then = new THREE.Color(likeness.skinTone).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    const warmth = params.face.skinWarmth;
    const gain = [
      (now.r / Math.max(0.02, then.r)) * (1 + warmth * 0.085),
      (now.g / Math.max(0.02, then.g)) * (1 + warmth * 0.015),
      (now.b / Math.max(0.02, then.b)) * (1 - warmth * 0.11),
    ];
    if (gain.some((g) => Math.abs(g - 1) > 0.01)) {
      const img = pctx.getImageData(0, 0, w, h);
      const d = img.data;
      const luts = gain.map((g) => Uint8ClampedArray.from({ length: 256 }, (_, v) => v * g));
      for (let i = 0; i < d.length; i += 4) {
        d[i] = luts[0][d[i]];
        d[i + 1] = luts[1][d[i + 1]];
        d[i + 2] = luts[2][d[i + 2]];
      }
      pctx.putImageData(img, 0, 0);
    }
    target.getContext('2d')!.drawImage(patch, Math.round(skin.x * W), Math.round(skin.y * W));
  }

  private ensureSkinTextures(params: CharacterParams): {
    albedo: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const key = [
      params.face.skinTone,
      params.face.skinWarmth.toFixed(2),
      params.face.ageFeel.toFixed(2),
      params.face.skinRoughness.toFixed(2),
      params.face.lipFullness.toFixed(2),
      params.body.archetype,
      this.photoSkinOf(params)?.id ?? '',
    ].join('|');

    if (
      key === this.lastSkinKey &&
      !this.pendingHiResSkin &&
      this.skinAlbedoTex &&
      this.skinRoughTex
    ) {
      return { albedo: this.skinAlbedoTex, roughness: this.skinRoughTex };
    }

    // Bake at 2K on initial paint or debounced settle; 1K during live slider dragging for smooth feedback
    const useHiRes = this.lastSkinKey === '' || this.pendingHiResSkin;
    this.pendingHiResSkin = false;
    let targetCanvas = useHiRes ? this.albedoCanvas : this.skinPreviewCanvas;
    if (this.skinRefineTimer !== null) {
      window.clearTimeout(this.skinRefineTimer);
      this.skinRefineTimer = null;
    }
    if (!useHiRes) {
      this.skinRefineTimer = window.setTimeout(() => {
        this.skinRefineTimer = null;
        this.pendingHiResSkin = true;
        this.onHairLoaded?.();
      }, 220);
    }

    this.paintSkin(params, targetCanvas);
    const likeness = this.photoSkinOf(params);
    if (likeness) {
      if (useHiRes) {
        if (!this.photoAlbedoCanvas) {
          this.photoAlbedoCanvas = document.createElement('canvas');
          this.photoAlbedoCanvas.width = 4096;
          this.photoAlbedoCanvas.height = 4096;
        }
        this.photoAlbedoCanvas.getContext('2d')!.drawImage(targetCanvas, 0, 0, 4096, 4096);
        targetCanvas = this.photoAlbedoCanvas;
      }
      this.paintPhotoSkin(params, likeness, targetCanvas);
    }
    this.paintRoughness(params);

    if (this.skinAlbedoTex) this.skinAlbedoTex.dispose();
    if (this.skinRoughTex) this.skinRoughTex.dispose();

    this.skinAlbedoTex = new THREE.CanvasTexture(targetCanvas);
    this.skinAlbedoTex.colorSpace = THREE.SRGBColorSpace;
    this.skinAlbedoTex.anisotropy = Math.min(8, this.maxAnisotropy);

    this.skinRoughTex = new THREE.CanvasTexture(this.roughCanvas);
    this.skinRoughTex.anisotropy = Math.min(8, this.maxAnisotropy);

    this.lastSkinKey = key;
    return { albedo: this.skinAlbedoTex, roughness: this.skinRoughTex };
  }

  /** Parecido de la figura, solo si su piel fotográfica ya está cargada. */
  private photoSkinOf(params: CharacterParams): FaceLikeness | null {
    return params.likeness && this.photoSkins.has(params.likeness.id) ? params.likeness : null;
  }

  private paintSkin(params: CharacterParams, targetCanvas: HTMLCanvasElement): void {
    const assets = this.assets!;
    const isFemale = params.body.archetype === 'feminine';
    const youngPhoto = isFemale
      ? assets.images.skinYoungFemale
      : assets.images.skinYoungMale;
    const maturePhoto = isFemale
      ? assets.images.skinMatureFemale
      : assets.images.skinMatureMale;

    // Measured median sRGB torso pixels of the CC0 MakeHuman photographic bases
    const refR = isFemale ? 0.85 : 0.897;
    const refG = isFemale ? 0.688 : 0.701;
    const refB = isFemale ? 0.571 : 0.577;

    // Convert target hex directly in sRGB space (matching canvas getImageData bytes!)
    const targetCol = new THREE.Color(params.face.skinTone);
    const srgbTarget = { r: 0, g: 0, b: 0 };
    targetCol.getRGB(srgbTarget, THREE.SRGBColorSpace);
    const warmth = params.face.skinWarmth;
    const tr = clamp01(srgbTarget.r * (1 + warmth * 0.085) + Math.max(0, warmth) * 0.025);
    const tg = clamp01(srgbTarget.g * (1 + warmth * 0.015));
    const tb = clamp01(srgbTarget.b * (1 - warmth * 0.11));
    const targetLum = 0.299 * tr + 0.587 * tg + 0.114 * tb;

    const W = targetCanvas.width;
    const H = targetCanvas.height;
    const ctx = targetCanvas.getContext('2d', { willReadFrequently: true })!;

    // 1) Draw genuine 2K CC0 photographic MakeHuman skin base
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1.0;
    ctx.drawImage(youngPhoto, 0, 0, W, H);

    // 2) Blend real mature photographic skin for authentic ageFeel wrinkles & tone variation
    if (params.face.ageFeel > 0.02) {
      ctx.save();
      ctx.globalAlpha = clamp01(params.face.ageFeel * 0.78);
      ctx.drawImage(maturePhoto, 0, 0, W, H);
      ctx.restore();
    }

    // 3) Per-pixel sRGB ratio re-tinting: transfers real pores, blush, lips, nails & nostrils to ANY skin tone
    const imgData = ctx.getImageData(0, 0, W, H);
    const d = imgData.data;
    const lumLift = 1.0 + (1.0 - targetLum) * 0.06;
    const invRefR = 1 / (255 * refR);
    const invRefG = 1 / (255 * refG);
    const invRefB = 1 / (255 * refB);
    const scaleR = tr * lumLift * 255;
    const scaleG = tg * lumLift * 255;
    const scaleB = tb * lumLift * 255;

    // Cada canal solo tiene 256 entradas posibles: se calculan una vez en lugar de por píxel
    const toneLut = (invRef: number, scale: number) =>
      Uint8Array.from({ length: 256 }, (_, v) =>
        Math.min(255, Math.max(0, Math.round(Math.pow(Math.min(1.6, v * invRef), 0.92) * scale)))
      );
    const lutR = toneLut(invRefR, scaleR);
    const lutG = toneLut(invRefG, scaleG);
    const lutB = toneLut(invRefB, scaleB);
    for (let i = 0; i < d.length; i += 4) {
      d[i] = lutR[d[i]];
      d[i + 1] = lutG[d[i + 1]];
      d[i + 2] = lutB[d[i + 2]];
    }
    ctx.putImageData(imgData, 0, 0);

    // 4) Subtle anatomical cavity AO darkening from MakeHuman sss.png
    ctx.save();
    ctx.globalAlpha = 0.14;
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(assets.images.sss, 0, 0, W, H);
    ctx.restore();

    // 5) Gentle live lip vitality & clean keratin nails synced to user sliders
    const lipBias = (params.face.lipFullness + 1) * 0.5;
    const lipTint = rgbCss(
      Math.min(1, srgbTarget.r * 0.72 + 0.24),
      Math.max(0, srgbTarget.g * 0.44 + 0.04),
      Math.max(0, srgbTarget.b * 0.48 + 0.05)
    );
    paintZoneMask(ctx, this.maskScratch, assets.images.lips, lipTint, 0.14 + lipBias * 0.12);

    // Keep nails softly tinted without hiding real photographic nail bed gradients
    const nailTint = rgbCss(
      Math.min(1, srgbTarget.r * 0.94 + 0.16),
      Math.min(1, srgbTarget.g * 0.88 + 0.12),
      Math.min(1, srgbTarget.b * 0.86 + 0.12)
    );
    paintZoneMask(ctx, this.maskScratch, assets.images.fingernails, nailTint, 0.22);
    paintZoneMask(ctx, this.maskScratch, assets.images.toenails, nailTint, 0.22);
  }

  private paintRoughness(params: CharacterParams): void {
    const assets = this.assets!;
    // 6) Refined zone-aware roughness map:
    //    matte limbs/torso, satin face/T-zone, soft eyelids, moist lips, glossy keratin nails
    const rCtx = this.roughCanvas.getContext('2d')!;
    const RW = this.roughCanvas.width;
    const RH = this.roughCanvas.height;
    const baseR = clamp01(params.face.skinRoughness + 0.1 + params.face.ageFeel * 0.055);
    const rVal = Math.round(baseR * 255);
    rCtx.globalCompositeOperation = 'source-over';
    rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
    rCtx.fillRect(0, 0, RW, RH);

    // Subtle cavity micro-roughness variation from sss.png
    rCtx.save();
    rCtx.globalAlpha = 0.2;
    rCtx.globalCompositeOperation = 'multiply';
    rCtx.drawImage(assets.images.sss, 0, 0, RW, RH);
    rCtx.restore();

    // Face skin slightly more satin than limbs/torso
    const faceR = Math.round(clamp01(baseR - 0.15) * 255);
    paintZoneMask(rCtx, this.maskScratch, assets.images.face, `rgb(${faceR},${faceR},${faceR})`, 0.62);

    // Eyelids soft satin
    const lidR = Math.round(clamp01(0.4) * 255);
    paintZoneMask(rCtx, this.maskScratch, assets.images.eyelids, `rgb(${lidR},${lidR},${lidR})`, 0.55);

    // Lips noticeably smoother / subtly moist
    const lipR = Math.round(clamp01(0.46) * 255);
    paintZoneMask(rCtx, this.maskScratch, assets.images.lips, `rgb(${lipR},${lipR},${lipR})`, 0.88);

    // Fingernails & toenails crisp glossy keratin
    const nailR = Math.round(clamp01(0.18) * 255);
    paintZoneMask(rCtx, this.maskScratch, assets.images.fingernails, `rgb(${nailR},${nailR},${nailR})`, 0.92);
    paintZoneMask(rCtx, this.maskScratch, assets.images.toenails, `rgb(${nailR},${nailR},${nailR})`, 0.92);
  }

  private ensureEyeTexture(eyeColor: string): THREE.CanvasTexture {
    if (eyeColor === this.lastEyeKey && this.eyeTex) return this.eyeTex;
    if (this.eyeTex) this.eyeTex.dispose();
    this.eyeTex = createMpfb2EyeTexture(this.assets!.images.eyeIris, eyeColor, this.maxAnisotropy);
    this.lastEyeKey = eyeColor;
    return this.eyeTex;
  }

  private async loadAddon(kind: 'hair' | 'extra', id: string): Promise<void> {
    const metaDict = kind === 'hair' ? this.hairMeta?.styles : this.extrasMeta?.items;
    const cache = kind === 'hair' ? this.hairCache : this.extrasCache;
    const loading = kind === 'hair' ? this.hairLoading : this.extrasLoading;
    if (!metaDict || !metaDict[id]) return;
    if (cache.has(id) || loading.has(id)) return;
    loading.add(id);
    try {
      const item = metaDict[id];
      const basePath = `${ASSETS_BASE}/${kind === 'hair' ? 'hair' : 'extras'}`;
      const [binRes, diffImg, normImg] = await Promise.all([
        fetch(`${basePath}/${item.bin}?v=2`).then((r) => {
          if (!r.ok) throw new Error(`${kind} bin missing: ${item.bin}`);
          return r.arrayBuffer();
        }),
        item.diffuse ? loadImage(`${basePath}/${item.diffuse}`) : Promise.resolve(null),
        item.normal ? loadImage(`${basePath}/${item.normal}`) : Promise.resolve(null),
      ]);

      const u16 = ([off, len]: Span) => new Uint16Array(binRes, off, len / 2);
      const u32 = ([off, len]: Span) => new Uint32Array(binRes, off, len / 4);
      const f32 = ([off, len]: Span) => new Float32Array(binRes, off, len / 4);

      let normalTex: THREE.Texture | null = null;
      if (normImg) {
        const nt = new THREE.Texture(normImg);
        nt.needsUpdate = true;
        nt.anisotropy = Math.min(8, this.maxAnisotropy);
        normalTex = nt;
      }

      cache.set(id, {
        meta: item,
        anchorIndices: u16(item.buffers.anchorIndices),
        anchorWeights: f32(item.buffers.anchorWeights),
        anchorOffsets: f32(item.buffers.anchorOffsets),
        uvs: f32(item.buffers.uvs),
        renderToRef: u16(item.buffers.renderToRef),
        indices: item.indexU32 ? u32(item.buffers.indices) : u16(item.buffers.indices),
        diffuseImg: diffImg,
        normalTex,
      });
      this.onHairLoaded?.();
    } catch {
      // Keep graceful fallback if a CC0 asset fails to load
    } finally {
      loading.delete(id);
    }
  }

  private loadHairStyle(styleId: string): Promise<void> {
    return this.loadAddon('hair', styleId);
  }

  private loadExtra(itemId: string): Promise<void> {
    return this.loadAddon('extra', itemId);
  }

  private getTintedHairTex(styleId: string, img: HTMLImageElement, colorHex: string): THREE.CanvasTexture {
    const key = `${styleId}|${colorHex.toLowerCase()}`;
    const existing = this.tintedHairTexCache.get(key);
    if (existing) return existing;
    // Bound cache size cleanly
    if (this.tintedHairTexCache.size > 16) {
      const oldestKey = this.tintedHairTexCache.keys().next().value;
      if (oldestKey) {
        this.tintedHairTexCache.get(oldestKey)?.dispose();
        this.tintedHairTexCache.delete(oldestKey);
      }
    }
    const tex = createTintedHairTexture(img, colorHex, this.maxAnisotropy);
    this.tintedHairTexCache.set(key, tex);
    return tex;
  }

  private applyMorphDelta(
    srcPos: Float32Array,
    morphName: string,
    weight: number,
    axisScale: readonly number[] = UNIT_AXES
  ): void {
    if (Math.abs(weight) < 0.002) return;
    const m = this.assets!.morphViews[morphName];
    if (!m) return;
    const { indices, deltas } = m;
    for (let i = 0; i < indices.length; i++) {
      const vi = indices[i] * 3;
      const di = i * 3;
      srcPos[vi] += deltas[di] * weight * axisScale[0];
      srcPos[vi + 1] += deltas[di + 1] * weight * axisScale[1];
      srcPos[vi + 2] += deltas[di + 2] * weight * axisScale[2];
    }
  }

  public build(params: CharacterParams, viewMode: ViewMode): THREE.Group {
    const assets = this.assets!;
    const root = new THREE.Group();
    root.name = 'GhostHumanMPFB2Character';
    this.boneMap.clear();
    this.boneRestQuats.clear();
    this.activePose = params.pose;

    // 1) Compute morphed source vertex positions (0..13379)
    const srcCount = assets.meta.sourceVertCount;
    const srcPos = new Float32Array(srcCount * 3);
    for (let i = 0; i < assets.bodySrcVertIndices.length; i++) {
      const svi = assets.bodySrcVertIndices[i];
      srcPos[svi * 3] = assets.bodyBasePos[i * 3];
      srcPos[svi * 3 + 1] = assets.bodyBasePos[i * 3 + 1];
      srcPos[svi * 3 + 2] = assets.bodyBasePos[i * 3 + 2];
    }

    // Apply archetype & body morphs using real MakeHuman .target deltas
    if (params.body.archetype === 'feminine') {
      this.applyMorphDelta(srcPos, 'female', 0.72);
    } else if (params.body.archetype === 'masculine') {
      this.applyMorphDelta(srcPos, 'male', 0.72);
    }

    if (params.body.build > 0) this.applyMorphDelta(srcPos, 'weight_max', params.body.build * 0.75);
    else this.applyMorphDelta(srcPos, 'weight_min', -params.body.build * 0.75);

    const muscleDelta = (params.body.muscle - 0.35) / 0.65;
    if (muscleDelta > 0) this.applyMorphDelta(srcPos, 'muscle_max', muscleDelta * 0.78);
    else this.applyMorphDelta(srcPos, 'muscle_min', -muscleDelta * 0.65);

    const applySym = (posName: string, negName: string, val: number, scale = 0.85) => {
      if (val > 0) this.applyMorphDelta(srcPos, posName, val * scale);
      else if (val < 0) this.applyMorphDelta(srcPos, negName, -val * scale);
    };

    applySym('shoulders_incr', 'shoulders_decr', params.body.shoulders);

    // Pecho: volumen de busto en la figura femenina, pectorales en la masculina y una mezcla
    // suave en la neutra, que si no parece musculada al subir el deslizador.
    const chest = params.body.chest;
    const bustShare = { feminine: 1, neutral: 0.6, masculine: 0 }[params.body.archetype];
    if (chest > 0) {
      // El target original (maxcup) cae mucho más de lo que avanza: se frena la caída
      this.applyMorphDelta(srcPos, 'bust_incr', chest * 0.85 * bustShare, BUST_AXIS_SCALE);
      this.applyMorphDelta(srcPos, 'pec_incr', chest * 0.95 * (1 - bustShare));
      this.applyMorphDelta(srcPos, 'frontchest_incr', chest * 0.3 * (1 - bustShare));
    } else if (chest < 0) {
      this.applyMorphDelta(srcPos, 'bust_decr', -chest * 0.95 * bustShare);
      this.applyMorphDelta(srcPos, 'pec_decr', -chest * 0.95 * (1 - bustShare));
    }

    // Re-packed waist targets use front stomach_tone + pure lateral torso_scale_horiz (maxBackDZ = 0)
    applySym('waist_incr', 'waist_decr', params.body.waist, 0.9);
    // Pure lateral hip width (Z = 0) + subtle glute projection when widening hips
    applySym('hips_incr', 'hips_decr', params.body.hips, 0.95);
    if (params.body.hips > 0) {
      this.applyMorphDelta(srcPos, 'buttocks_incr', params.body.hips * 0.28);
    }

    applySym('arms_incr', 'arms_decr', params.body.armLength, 0.7);
    applySym('legs_incr', 'legs_decr', params.body.legLength, 0.75);

    // Parecido de las fotos: va antes que los deslizadores del rostro, que siguen retocando encima
    const likenessShift = params.likeness ? this.getLikenessShift(params.likeness) : null;
    if (likenessShift) for (let i = 0; i < srcPos.length; i++) srcPos[i] += likenessShift.body[i];

    // Face sculpting morphs
    applySym('head_width_incr', 'head_width_decr', params.face.width, 0.7);
    applySym('jaw_width_incr', 'jaw_width_decr', params.face.jawWidth, 0.85);
    applySym('chin_len_incr', 'chin_len_decr', params.face.chinLength, 0.8);
    applySym('cheek_incr', 'cheek_decr', params.face.cheekbones, 0.85);
    applySym('nose_len_incr', 'nose_len_decr', params.face.noseLength, 0.85);
    applySym('nose_width_incr', 'nose_width_decr', params.face.noseWidth, 0.85);
    applySym('lips_incr', 'lips_decr', params.face.lipFullness, 0.85);
    applySym('eye_size_incr', 'eye_size_decr', params.face.eyeSize, 0.75);
    applySym('eye_spacing_out', 'eye_spacing_in', params.face.eyeSpacing, 0.65);
    applySym('brow_up', 'brow_down', params.face.browThickness - 0.5, 0.4);
    applySym('brow_tilt_up', 'brow_tilt_down', params.face.browTilt, 0.85);
    applySym('ear_incr', 'ear_decr', params.face.earSize, 0.85);

    if (params.face.expression === 'smile') {
      this.applyMorphDelta(srcPos, 'expr_smile', 0.95);
    } else if (params.face.expression === 'serious') {
      this.applyMorphDelta(srcPos, 'expr_serious', 0.9);
    } else if (params.face.expression === 'surprise') {
      this.applyMorphDelta(srcPos, 'expr_surprise', 0.9);
    }

    // 2) Compute ground alignment & uniform height scaling
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < srcCount; i++) {
      const y = srcPos[i * 3 + 1];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const rawHeight = Math.max(0.5, maxY - minY);
    const heightScale = (params.body.heightCm / 100) / rawHeight;

    for (let i = 0; i < srcCount; i++) {
      srcPos[i * 3] *= heightScale;
      srcPos[i * 3 + 1] = (srcPos[i * 3 + 1] - minY) * heightScale;
      srcPos[i * 3 + 2] *= heightScale;
    }

    this.rig = { positions: srcPos, scale: heightScale };

    // 3) Copy morphed source positions to UV-split body render vertices
    const renderCount = assets.bodySrcVertIndices.length;
    const renderPos = new Float32Array(renderCount * 3);
    const renderSkinIdx = new Uint16Array(renderCount * 4);
    const renderSkinWt = new Float32Array(renderCount * 4);
    for (let i = 0; i < renderCount; i++) {
      const svi = assets.bodySrcVertIndices[i];
      renderPos[i * 3] = srcPos[svi * 3];
      renderPos[i * 3 + 1] = srcPos[svi * 3 + 1];
      renderPos[i * 3 + 2] = srcPos[svi * 3 + 2];
      for (let k = 0; k < 4; k++) {
        renderSkinIdx[i * 4 + k] = assets.srcSkinIndices[svi * 4 + k];
        renderSkinWt[i * 4 + k] = assets.srcSkinWeights[svi * 4 + k];
      }
    }

    const bodyGeo = new THREE.BufferGeometry();
    bodyGeo.setAttribute('position', new THREE.BufferAttribute(renderPos, 3));
    bodyGeo.setAttribute('uv', new THREE.BufferAttribute(assets.bodyUvs.slice(), 2));
    bodyGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(renderSkinIdx, 4));
    bodyGeo.setAttribute('skinWeight', new THREE.BufferAttribute(renderSkinWt, 4));
    bodyGeo.setIndex(new THREE.BufferAttribute(assets.bodyIndices.slice(), 1));
    bodyGeo.computeVertexNormals();

    // Average normals across UV-split copies sharing the same source vertex index => zero UV seams!
    const normAttr = bodyGeo.attributes.normal as THREE.BufferAttribute;
    const smoothN = new Float32Array(srcCount * 3);
    for (let i = 0; i < renderCount; i++) {
      const svi = assets.bodySrcVertIndices[i];
      smoothN[svi * 3] += normAttr.getX(i);
      smoothN[svi * 3 + 1] += normAttr.getY(i);
      smoothN[svi * 3 + 2] += normAttr.getZ(i);
    }
    for (let i = 0; i < srcCount; i++) {
      const nx = smoothN[i * 3];
      const ny = smoothN[i * 3 + 1];
      const nz = smoothN[i * 3 + 2];
      const len = Math.hypot(nx, ny, nz) || 1;
      smoothN[i * 3] = nx / len;
      smoothN[i * 3 + 1] = ny / len;
      smoothN[i * 3 + 2] = nz / len;
    }
    for (let i = 0; i < renderCount; i++) {
      const svi = assets.bodySrcVertIndices[i];
      normAttr.setXYZ(i, smoothN[svi * 3], smoothN[svi * 3 + 1], smoothN[svi * 3 + 2]);
    }
    normAttr.needsUpdate = true;

    // 4) Build genuine 53-bone Skeleton aligned to the MORPHED anatomy
    // Accumulate average morph displacement per bone so joints always stay centered inside limbs/head
    const boneDeltaX = new Float32Array(assets.meta.bones.length);
    const boneDeltaY = new Float32Array(assets.meta.bones.length);
    const boneDeltaZ = new Float32Array(assets.meta.bones.length);
    const boneDeltaN = new Float32Array(assets.meta.bones.length);

    for (let svi = 0; svi < srcCount; svi++) {
      const rIdx = assets.srcToRenderVerts[svi]?.[0];
      if (rIdx === undefined) continue;
      const bi = assets.srcSkinIndices[svi * 4];
      const bw = assets.srcSkinWeights[svi * 4];
      if (bw < 0.45) continue;
      const dx = srcPos[svi * 3] - assets.bodyBasePos[rIdx * 3] * heightScale;
      const dy = srcPos[svi * 3 + 1] - (assets.bodyBasePos[rIdx * 3 + 1] - minY) * heightScale;
      const dz = srcPos[svi * 3 + 2] - assets.bodyBasePos[rIdx * 3 + 2] * heightScale;
      boneDeltaX[bi] += dx * bw;
      boneDeltaY[bi] += dy * bw;
      boneDeltaZ[bi] += dz * bw;
      boneDeltaN[bi] += bw;
    }

    const bones: THREE.Bone[] = [];
    const worldHeads: THREE.Vector3[] = [];
    for (let i = 0; i < assets.meta.bones.length; i++) {
      const bm = assets.meta.bones[i];
      const bone = new THREE.Bone();
      bone.name = bm.name;
      const shiftX = boneDeltaN[i] > 0 ? boneDeltaX[i] / boneDeltaN[i] : 0;
      const shiftY = boneDeltaN[i] > 0 ? boneDeltaY[i] / boneDeltaN[i] : 0;
      const shiftZ = boneDeltaN[i] > 0 ? boneDeltaZ[i] / boneDeltaN[i] : 0;
      const wh = new THREE.Vector3(
        bm.head[0] * heightScale + shiftX,
        (bm.head[1] - minY) * heightScale + shiftY,
        bm.head[2] * heightScale + shiftZ
      );
      worldHeads.push(wh);
      bones.push(bone);
      this.boneMap.set(bm.name, bone);
    }
    for (let i = 0; i < bones.length; i++) {
      const pi = assets.meta.bones[i].parent;
      if (pi >= 0) {
        bones[pi].add(bones[i]);
        bones[i].position.copy(worldHeads[i]).sub(worldHeads[pi]);
      } else {
        bones[i].position.copy(worldHeads[i]);
      }
      this.boneRestQuats.set(bones[i].name, bones[i].quaternion.clone());
    }

    // CRITICAL: attach root bone and update world matrices BEFORE creating Skeleton / binding meshes,
    // otherwise Three.js computes boneInverses from identity matrices and explodes the entire mesh!
    root.add(bones[0]);
    root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    skeleton.calculateInverses();
    const bindIdentity = new THREE.Matrix4();

    // 5) Build 2K PBR Skin material with pixel-aligned anatomical normals & warm SSS terminator scattering
    const skinMaps = this.ensureSkinTextures(params);
    const skinNormalTex =
      params.body.archetype === 'feminine'
        ? this.skinNormalFemaleTex
        : this.skinNormalMaleTex;
    const normalStrength =
      0.24 + params.face.poreDetail * 0.62 + params.face.ageFeel * 0.26;
    const skinColLinear = new THREE.Color(params.face.skinTone);
    const skinLum =
      skinColLinear.r * 0.2126 +
      skinColLinear.g * 0.7152 +
      skinColLinear.b * 0.0722;
    const sssColor = new THREE.Color(
      clamp01(0.95 + params.face.skinWarmth * 0.05),
      clamp01(0.32 - params.face.skinWarmth * 0.05),
      clamp01(0.24 - params.face.skinWarmth * 0.06)
    );
    const sssStrength = 0.28 + Math.min(0.35, Math.sqrt(Math.max(0.05, skinLum)) * 0.4);

    const skinMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: skinMaps.albedo,
      roughnessMap: skinMaps.roughness,
      roughness: 1.0,
      normalMap: skinNormalTex || undefined,
      normalScale: new THREE.Vector2(normalStrength, normalStrength),
      metalness: 0.0,
      specularIntensity: 0.62,
      sheen: 0.08,
      sheenRoughness: 0.66,
      sheenColor: skinColLinear.clone().lerp(new THREE.Color('#ffd6c4'), 0.42),
      clearcoat: 0.0,
    });
    if (this.sssTex) {
      const sssMapUniform = this.sssTex;
      skinMat.customProgramCacheKey = () => 'mpfb2-skin-sss-v2';
      skinMat.onBeforeCompile = (shader) => {
        injectSkinDetail(shader, {
          detail: this.detail,
          poreDepth: 0.00001 + params.face.poreDetail * 0.00005,
          mottling: 0.3 + params.face.ageFeel * 0.3,
        });
        shader.uniforms.uSssMap = { value: sssMapUniform };
        shader.uniforms.uSssColor = { value: sssColor };
        shader.uniforms.uSssStrength = { value: sssStrength };

        const targetAnchor = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
        const sssChunk = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
          targetAnchor,
          `${targetAnchor}
          #ifdef USE_MAP
            float rawNL_sss = dot( geometryNormal, directLight.direction );
            float sssMask_sss = clamp( texture2D( uSssMap, vMapUv ).r, 0.0, 1.0 );
            float wrapBand_sss = smoothstep( -0.45, 0.25, rawNL_sss ) * ( 1.0 - smoothstep( 0.05, 0.72, rawNL_sss ) );
            float backTrans_sss = pow( saturate( dot( geometryViewDir, -directLight.direction ) ), 3.0 ) * ( 1.0 - dotNL );
            reflectedLight.directDiffuse += directLight.color * uSssColor * material.diffuseColor * sssMask_sss * uSssStrength * ( wrapBand_sss * 0.42 + backTrans_sss * 0.22 );
          #endif`
        );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform sampler2D uSssMap;
            uniform vec3 uSssColor;
            uniform float uSssStrength;`
          )
          .replace('#include <lights_physical_pars_fragment>', sssChunk);
      };
    }
    skinMat.userData.role = 'skin';

    const bodyMesh = new THREE.SkinnedMesh(bodyGeo, skinMat);
    bodyMesh.name = 'MPFB2_Body';
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyMesh.frustumCulled = false;
    bodyMesh.bind(skeleton, bindIdentity);
    root.add(bodyMesh);

    // 6) Attach photorealistic eyes, eyebrows, eyelashes, and hair directly to head bone
    const headBone = this.boneMap.get('head') || bones[0];
    const headWorld = worldHeads[assets.meta.bones.findIndex((b) => b.name === headBone.name)] || new THREE.Vector3(0, 1.55, 0);

    const anchorDelta = (anchors: number[], baseCenter: [number, number, number]) => {
      let dx = 0, dy = 0, dz = 0;
      for (const a of anchors) {
        const bx = assets.bodyBasePos[assets.srcToRenderVerts[a]?.[0] * 3] ?? baseCenter[0];
        const by = assets.bodyBasePos[assets.srcToRenderVerts[a]?.[0] * 3 + 1] ?? baseCenter[1];
        const bz = assets.bodyBasePos[assets.srcToRenderVerts[a]?.[0] * 3 + 2] ?? baseCenter[2];
        dx += srcPos[a * 3] - bx * heightScale;
        dy += srcPos[a * 3 + 1] - (by - minY) * heightScale;
        dz += srcPos[a * 3 + 2] - bz * heightScale;
      }
      const n = Math.max(1, anchors.length);
      return new THREE.Vector3(
        baseCenter[0] * heightScale + dx / n,
        (baseCenter[1] - minY) * heightScale + dy / n,
        baseCenter[2] * heightScale + dz / n
      );
    };

    const lEyeWorld = anchorDelta(assets.meta.leftEyeAnchors, assets.meta.leftEyeCenter);
    const rEyeWorld = anchorDelta(assets.meta.rightEyeAnchors, assets.meta.rightEyeCenter);
    const eyeR = assets.meta.eyeRadius * heightScale * (1.03 + params.face.eyeSize * 0.08);
    const eyeTex = this.ensureEyeTexture(params.face.eyeColor);
    const eyeMat = new THREE.MeshPhysicalMaterial({
      map: eyeTex,
      roughness: 0.07,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
    });
    eyeMat.userData.role = 'eye';

    const eyeGeo = new THREE.SphereGeometry(eyeR, 28, 22);
    const lEye = new THREE.Mesh(eyeGeo, eyeMat);
    lEye.name = 'LeftEye';
    lEye.position.copy(lEyeWorld).sub(headWorld);
    lEye.rotation.y = -Math.PI / 2;
    headBone.add(lEye);

    const rEye = new THREE.Mesh(eyeGeo.clone(), eyeMat);
    rEye.name = 'RightEye';
    rEye.position.copy(rEyeWorld).sub(headWorld);
    rEye.rotation.y = -Math.PI / 2;
    headBone.add(rEye);
    this.leftEyeMesh = lEye;
    this.rightEyeMesh = rEye;

    // Real MPFB2 eyelash geometry locked to head bone
    const lashGeo = this.getLashGeometry().clone();
    const lashPos = lashGeo.attributes.position as THREE.BufferAttribute;
    if (likenessShift) {
      // El párpado cambia de forma además de moverse: se suma solo lo que no es del ojo entero
      const drift = [assets.meta.leftEyeAnchors, assets.meta.rightEyeAnchors].map((anchors) =>
        [0, 1, 2].map((a) => anchors.reduce((sum, v) => sum + likenessShift.body[v * 3 + a], 0) / anchors.length)
      );
      for (let i = 0; i < lashPos.count; i++) {
        const eyeDrift = drift[lashPos.getX(i) > 0 ? 0 : 1];
        for (let a = 0; a < 3; a++) {
          lashPos.setComponent(i, a, lashPos.getComponent(i, a) + likenessShift.lashes[i * 3 + a] - eyeDrift[a]);
        }
      }
    }
    for (let i = 0; i < lashPos.count; i++) {
      // Cada pestaña acompaña a su ojo aunque cambien el tamaño o la separación
      const left = lashPos.getX(i) > 0;
      const base = left ? assets.meta.leftEyeCenter : assets.meta.rightEyeCenter;
      const eye = left ? lEyeWorld : rEyeWorld;
      lashPos.setXYZ(
        i,
        (lashPos.getX(i) - base[0]) * heightScale + eye.x - headWorld.x,
        (lashPos.getY(i) - base[1]) * heightScale + eye.y - headWorld.y,
        (lashPos.getZ(i) - base[2]) * heightScale + eye.z - headWorld.z
      );
    }
    lashGeo.computeVertexNormals();
    const lashMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(params.hair.color).multiplyScalar(0.3).lerp(new THREE.Color('#120c0a'), 0.5),
      roughness: 0.55,
      side: THREE.DoubleSide,
    });
    lashMat.userData.role = 'lash';
    const lashMesh = new THREE.Mesh(lashGeo, lashMat);
    lashMesh.name = 'MPFB2_Eyelashes';
    headBone.add(lashMesh);

    // Genuine CC0 MakeHuman eyebrows fitted via .mhclo anchors; fall back to tube brows while loading
    const loadedBrows = this.extrasCache.get('eyebrows');
    if (this.photoSkinOf(params)) {
      // Las cejas ya vienen en la foto
    } else if (loadedBrows && loadedBrows.diffuseImg) {
      const browHex = `#${new THREE.Color(params.hair.color).multiplyScalar(0.82).getHexString()}`;
      const browMap = this.getTintedHairTex('extra_eyebrows', loadedBrows.diffuseImg, browHex);
      const browMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: browMap,
        roughness: 0.76,
        metalness: 0.0,
        transparent: true,
        alphaTest: Math.max(0.04, 0.18 - params.face.browThickness * 0.14),
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        side: THREE.DoubleSide,
      });
      browMat.userData.role = 'hair';
      const browMesh = this.buildCc0AddonMesh(loadedBrows, srcPos, skeleton, bindIdentity, browMat, {
        name: 'MPFB2_Eyebrows',
        inflation: 0.0004,
        castShadow: false,
      });
      browMesh.renderOrder = 2;
      root.add(browMesh);
    } else {
      if (this.extrasMeta?.items?.eyebrows) void this.loadExtra('eyebrows');
      const browColor = new THREE.Color(params.hair.color).multiplyScalar(0.72);
      const browMat = new THREE.MeshStandardMaterial({ color: browColor, roughness: 0.78 });
      browMat.userData.role = 'hair';
      const browThickness = 0.0024 + params.face.browThickness * 0.0036;
      [-1, 1].forEach((side) => {
        const eyeRef = side < 0 ? rEye.position : lEye.position;
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(eyeRef.x - side * 0.015, eyeRef.y + eyeR * 1.18, eyeRef.z + eyeR * 0.86),
          new THREE.Vector3(eyeRef.x + side * 0.005, eyeRef.y + eyeR * 1.42, eyeRef.z + eyeR * 0.78),
          new THREE.Vector3(eyeRef.x + side * 0.025, eyeRef.y + eyeR * 1.14, eyeRef.z + eyeR * 0.42),
        ]);
        const brow = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 10, browThickness * heightScale, 6, false),
          browMat
        );
        headBone.add(brow);
      });
    }

    // 7) Real CC0 MakeHuman hair fitted via exact .mhclo barycentric anchors onto morphed srcPos
    if (params.hair.style === 'buzz') {
      root.add(this.buildBuzzCut(params, bodyGeo, lEyeWorld, skeleton, bindIdentity, heightScale));
    } else if (params.hair.style !== 'none') {
      const styleId = params.hair.style;
      const loadedHair = this.hairCache.get(styleId);
      if (loadedHair) {
        const hairMesh = this.buildCc0HairMesh(
          loadedHair,
          params,
          srcPos,
          lEyeWorld,
          skeleton,
          bindIdentity
        );
        root.add(hairMesh);
      } else {
        // Trigger background lazy download for medium/ponytail/curly; fall back cleanly while loading
        if (this.hairMeta?.styles?.[styleId]) {
          void this.loadHairStyle(styleId);
        }
        const headBoneIdx = assets.meta.bones.findIndex((b) => b.name === 'head');
        let hxMin = Infinity, hxMax = -Infinity, hyMax = -Infinity, hzMin = Infinity, hzMax = -Infinity;
        const craniumMinY = lEyeWorld.y + 0.032 * heightScale;
        for (let i = 0; i < srcCount; i++) {
          if (assets.srcSkinIndices[i * 4] === headBoneIdx && assets.srcSkinWeights[i * 4] > 0.55) {
            const x = srcPos[i * 3];
            const y = srcPos[i * 3 + 1];
            const z = srcPos[i * 3 + 2];
            if (y >= craniumMinY && Math.abs(x) < 0.082 * heightScale) {
              if (x < hxMin) hxMin = x;
              if (x > hxMax) hxMax = x;
              if (y > hyMax) hyMax = y;
              if (z < hzMin) hzMin = z;
              if (z > hzMax) hzMax = z;
            }
          }
        }
        if (isFinite(hyMax)) {
          const craniumH = Math.max(0.06, hyMax - lEyeWorld.y);
          const cx = (hxMin + hxMax) * 0.5 - headWorld.x;
          const cy = lEyeWorld.y + craniumH * 0.28 - headWorld.y;
          const cz = (hzMin + hzMax) * 0.5 - headWorld.z - 0.004 * heightScale;
          const rx = (hxMax - hxMin) * 0.53 * params.hair.volume;
          const ry = craniumH * 0.78 * params.hair.volume;
          const rz = (hzMax - hzMin) * 0.53 * params.hair.volume;
          const hairGroup = this.buildHair(params, rx, ry, rz);
          hairGroup.position.set(cx, cy, cz);
          headBone.add(hairGroup);
        }
      }
    }

    // 8) Fitted zero-clip SkinnedMesh garments extracted from the exact morphed body
    const makeFabricMat = (color: string, finish: FabricFinish, role: string, weave: 'jersey' | 'twill', denim = false) => {
      const cotton = finish === 'cotton';
      const relief = finish === 'leather' ? this.detail.leather : cotton ? this.detail[weave] : null;
      const mat = new THREE.MeshPhysicalMaterial({
        color,
        roughness: finish === 'leather' ? 0.46 : finish === 'satin' ? 0.5 : 0.84,
        specularIntensity: finish === 'satin' ? 0.6 : 1,
        metalness: 0,
        map: cotton && denim ? this.detail.twillShade : null,
        normalMap: relief,
        normalScale: new THREE.Vector2(1, 1).multiplyScalar(finish === 'leather' ? 0.4 : weave === 'twill' && !denim ? 0.25 : 0.7),
        sheen: finish === 'leather' ? 0 : cotton ? 0.2 : 0.35,
        sheenRoughness: cotton ? 0.8 : 0.4,
        sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.3),
        clearcoat: finish === 'leather' ? 0.12 : 0.0,
        side: THREE.DoubleSide,
      });
      applyFabricDetail(mat, finish === 'leather' ? 0.003 : finish === 'satin' ? 0.0065 : 0.005);
      mat.userData.role = role;
      return mat;
    };

    const addGarmentShell = (
      key: string,
      inflation: number,
      mat: THREE.Material,
      name: string
    ): THREE.SkinnedMesh | null => {
      const idx = assets.garmentIndices[key];
      if (!idx || idx.length === 0) return null;

      // Compact vertex subset used by this garment
      const used = new Map<number, number>();
      const gSrc: number[] = [];
      const gPos: number[] = [];
      const gUv: number[] = [];
      const gSkinIdx: number[] = [];
      const gSkinWt: number[] = [];
      const gIdx: number[] = [];

      for (let i = 0; i < idx.length; i++) {
        const oldIdx = idx[i];
        let ni = used.get(oldIdx);
        if (ni === undefined) {
          ni = gSrc.length;
          used.set(oldIdx, ni);
          const svi = assets.bodySrcVertIndices[oldIdx];
          gSrc.push(svi);
          gPos.push(
            renderPos[oldIdx * 3] + smoothN[svi * 3] * inflation,
            renderPos[oldIdx * 3 + 1] + smoothN[svi * 3 + 1] * inflation,
            renderPos[oldIdx * 3 + 2] + smoothN[svi * 3 + 2] * inflation
          );
          gUv.push(assets.bodyUvs[oldIdx * 2], assets.bodyUvs[oldIdx * 2 + 1]);
          for (let k = 0; k < 4; k++) {
            gSkinIdx.push(renderSkinIdx[oldIdx * 4 + k]);
            gSkinWt.push(renderSkinWt[oldIdx * 4 + k]);
          }
        }
        gIdx.push(ni);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(gUv, 2));
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(gSkinIdx, 4));
      geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(gSkinWt, 4));
      geo.setIndex(gIdx);
      geo.computeVertexNormals();

      const mesh = new THREE.SkinnedMesh(geo, mat);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.bind(skeleton, bindIdentity);
      root.add(mesh);
      return mesh;
    };

    let bottomMesh: THREE.SkinnedMesh | null = null;
    let topMesh: THREE.SkinnedMesh | null = null;

    if (params.clothing.bottom === 'trousers') {
      const mat = makeFabricMat(params.clothing.bottomColor, params.clothing.bottomFinish, 'clothing', 'twill', true);
      const loadedTrousers = this.extrasCache.get('trousers');
      if (loadedTrousers) {
        bottomMesh = this.buildCc0AddonMesh(loadedTrousers, srcPos, skeleton, bindIdentity, mat, {
          name: 'MPFB2_Trousers',
          inflation: 0.0028,
        });
        root.add(bottomMesh);
      } else {
        if (this.extrasMeta?.items?.trousers) void this.loadExtra('trousers');
        bottomMesh = addGarmentShell('bottom_trousers', 0.0085, mat, 'MPFB2_bottom_trousers');
      }
    } else if (params.clothing.bottom === 'base') {
      bottomMesh = addGarmentShell(
        'bottom_base',
        0.0055,
        makeFabricMat(params.clothing.bottomColor, params.clothing.bottomFinish, 'clothing', 'jersey'),
        'MPFB2_bottom_base'
      );
    }

    if (params.clothing.top === 'tshirt' || params.clothing.top === 'jacket') {
      const mat = makeFabricMat(params.clothing.topColor, params.clothing.topFinish, 'clothing', params.clothing.top === 'jacket' ? 'twill' : 'jersey');
      const extraId =
        params.clothing.top === 'jacket'
          ? 'coat'
          : params.body.archetype === 'feminine'
            ? 'tshirt_female'
            : 'tshirt_male';
      const loadedTop = this.extrasCache.get(extraId);
      if (loadedTop) {
        topMesh = this.buildCc0AddonMesh(loadedTop, srcPos, skeleton, bindIdentity, mat, {
          name: `MPFB2_${extraId}`,
          inflation: params.clothing.top === 'jacket' ? 0.0032 : 0.0024,
        });
        root.add(topMesh);
      } else {
        if (this.extrasMeta?.items?.[extraId]) void this.loadExtra(extraId);
        topMesh = addGarmentShell(
          params.clothing.top === 'jacket' ? 'top_jacket' : 'top_tshirt',
          params.clothing.top === 'jacket' ? 0.0155 : 0.0115,
          mat,
          `MPFB2_top_${params.clothing.top}`
        );
      }
    } else if (params.clothing.top === 'base') {
      topMesh = addGarmentShell(
        'top_base',
        0.0065,
        makeFabricMat(params.clothing.topColor, params.clothing.topFinish, 'clothing', 'jersey'),
        'MPFB2_top_base'
      );
    }

    if (topMesh && bottomMesh) layerTopOverBottom(topMesh.geometry, bottomMesh.geometry);
    // Si la prenda apenas cubre, el resto de vértices queda fuera de su alcance y no se toca
    if (topMesh) tuckBodyUnder(bodyGeo, topMesh.geometry);
    if (bottomMesh) tuckBodyUnder(bodyGeo, bottomMesh.geometry);
    if (topMesh) finishGarmentEdges(topMesh.geometry);
    if (bottomMesh) finishGarmentEdges(bottomMesh.geometry);

    if (params.clothing.shoes !== 'none') {
      const isBoots = params.clothing.shoes === 'boots';
      const shoeId = isBoots ? 'boots' : 'sneakers';
      const loadedShoes = this.extrasCache.get(shoeId);
      if (loadedShoes) {
        const shoeTex =
          loadedShoes.diffuseImg && loadedShoes.meta.tintMode === 'grayscale_tint'
            ? this.getTintedHairTex(`extra_${shoeId}`, loadedShoes.diffuseImg, params.clothing.shoesColor)
            : null;
        const shoeMat = new THREE.MeshPhysicalMaterial({
          color: shoeTex ? 0xffffff : params.clothing.shoesColor,
          map: shoeTex || undefined,
          roughness: isBoots ? 0.34 : 0.56,
          metalness: 0.06,
          clearcoat: isBoots ? 0.28 : 0.05,
          side: THREE.DoubleSide,
        });
        shoeMat.userData.role = 'clothing';
        root.add(
          this.buildCc0AddonMesh(loadedShoes, srcPos, skeleton, bindIdentity, shoeMat, {
            name: `MPFB2_${shoeId}`,
            inflation: 0.002,
          })
        );
      } else {
        if (this.extrasMeta?.items?.[shoeId]) void this.loadExtra(shoeId);
        const shoeMat = new THREE.MeshPhysicalMaterial({
          color: params.clothing.shoesColor,
          roughness: isBoots ? 0.34 : 0.56,
          metalness: 0.06,
          clearcoat: isBoots ? 0.28 : 0.05,
          side: THREE.DoubleSide,
        });
        shoeMat.userData.role = 'clothing';
        addGarmentShell(
          isBoots ? 'shoes_boots' : 'shoes_sneakers',
          isBoots ? 0.012 : 0.01,
          shoeMat,
          `MPFB2_shoes_${shoeId}`
        );
      }
    }

    // 9) Apply initial pose and viewMode
    this.applyPose(params.pose);
    this.applyViewMode(root, viewMode);
    return root;
  }

  private buildCc0AddonMesh(
    addon: LoadedMpfb2Hair,
    srcPos: Float32Array,
    skeleton: THREE.Skeleton,
    bindIdentity: THREE.Matrix4,
    mat: THREE.Material,
    opts: {
      name: string;
      inflation?: number;
      castShadow?: boolean;
      hairWarp?: { lEyeWorld: THREE.Vector3; volume: number; length: number };
    }
  ): THREE.SkinnedMesh {
    const assets = this.assets!;
    const { meta, anchorIndices, anchorWeights, anchorOffsets, uvs, renderToRef, indices } = addon;
    const srcCount = assets.meta.sourceVertCount;

    // Exact MakeHuman .mhclo scale factors computed on the MORPHED srcPos (already height-scaled!)
    const axisScale = (spec: [number, number, number], axis: number) => {
      const a = Math.min(srcCount - 1, spec[0]);
      const b = Math.min(srcCount - 1, spec[1]);
      const dist = Math.abs(srcPos[a * 3 + axis] - srcPos[b * 3 + axis]);
      return spec[2] > 1e-6 ? dist / spec[2] : 1.0;
    };
    const sx = axisScale(meta.xScale, 0);
    const sy = axisScale(meta.yScale, 1);
    const sz = axisScale(meta.zScale, 2);

    const refPos = new Float32Array(meta.refCount * 3);
    const warp = opts.hairWarp;
    const skullCx = 0;
    const skullCy = warp ? warp.lEyeWorld.y + 0.04 : 0;
    const skullCz = warp ? warp.lEyeWorld.z - 0.09 : 0;
    const volAmt = warp ? (warp.volume - 1.0) * 0.28 : 0;
    const lenMul = warp ? warp.length : 1.0;

    for (let i = 0; i < meta.refCount; i++) {
      const v1 = Math.min(srcCount - 1, anchorIndices[i * 3]);
      const v2 = Math.min(srcCount - 1, anchorIndices[i * 3 + 1]);
      const v3 = Math.min(srcCount - 1, anchorIndices[i * 3 + 2]);
      const w1 = anchorWeights[i * 3];
      const w2 = anchorWeights[i * 3 + 1];
      const w3 = anchorWeights[i * 3 + 2];
      let px = w1 * srcPos[v1 * 3] + w2 * srcPos[v2 * 3] + w3 * srcPos[v3 * 3] + anchorOffsets[i * 3] * sx;
      let py = w1 * srcPos[v1 * 3 + 1] + w2 * srcPos[v2 * 3 + 1] + w3 * srcPos[v3 * 3 + 1] + anchorOffsets[i * 3 + 1] * sy;
      let pz = w1 * srcPos[v1 * 3 + 2] + w2 * srcPos[v2 * 3 + 2] + w3 * srcPos[v3 * 3 + 2] + anchorOffsets[i * 3 + 2] * sz;

      if (warp) {
        if (Math.abs(volAmt) > 0.002) {
          const dx = px - skullCx;
          const dy = py - skullCy;
          const dz = pz - skullCz;
          const radial = Math.max(0.0, Math.min(1.0, (dy + 0.04) / 0.14));
          px += dx * volAmt * (0.4 + radial * 0.6);
          py += Math.max(0, dy) * volAmt * 0.85;
          pz += dz * volAmt * (0.4 + radial * 0.6);
        }
        if (Math.abs(lenMul - 1.0) > 0.01 && py < warp.lEyeWorld.y + 0.02) {
          const drop = warp.lEyeWorld.y + 0.02 - py;
          py = warp.lEyeWorld.y + 0.02 - drop * lenMul;
        }
      }

      refPos[i * 3] = px;
      refPos[i * 3 + 1] = py;
      refPos[i * 3 + 2] = pz;
    }

    const rCount = meta.renderVertCount;
    const renderPos = new Float32Array(rCount * 3);
    const renderSkinIdx = new Uint16Array(rCount * 4);
    const renderSkinWt = new Float32Array(rCount * 4);

    for (let r = 0; r < rCount; r++) {
      const ri = renderToRef[r];
      renderPos[r * 3] = refPos[ri * 3];
      renderPos[r * 3 + 1] = refPos[ri * 3 + 1];
      renderPos[r * 3 + 2] = refPos[ri * 3 + 2];

      const anchorV = Math.min(srcCount - 1, anchorIndices[ri * 3]);
      for (let k = 0; k < 4; k++) {
        renderSkinIdx[r * 4 + k] = assets.srcSkinIndices[anchorV * 4 + k];
        renderSkinWt[r * 4 + k] = assets.srcSkinWeights[anchorV * 4 + k];
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(renderPos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs.slice(), 2));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(renderSkinIdx, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(renderSkinWt, 4));
    geo.setIndex(new THREE.BufferAttribute(indices.slice(), 1));
    geo.computeVertexNormals();

    // Average normals across UV-split copies sharing the same reference vertex for seamless sheen
    const normAttr = geo.attributes.normal as THREE.BufferAttribute;
    const smoothN = new Float32Array(meta.refCount * 3);
    for (let r = 0; r < rCount; r++) {
      const ri = renderToRef[r];
      smoothN[ri * 3] += normAttr.getX(r);
      smoothN[ri * 3 + 1] += normAttr.getY(r);
      smoothN[ri * 3 + 2] += normAttr.getZ(r);
    }
    for (let i = 0; i < meta.refCount; i++) {
      const len = Math.hypot(smoothN[i * 3], smoothN[i * 3 + 1], smoothN[i * 3 + 2]) || 1;
      smoothN[i * 3] /= len;
      smoothN[i * 3 + 1] /= len;
      smoothN[i * 3 + 2] /= len;
    }
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const inf = opts.inflation ?? 0;
    for (let r = 0; r < rCount; r++) {
      const ri = renderToRef[r];
      const nx = smoothN[ri * 3];
      const ny = smoothN[ri * 3 + 1];
      const nz = smoothN[ri * 3 + 2];
      normAttr.setXYZ(r, nx, ny, nz);
      if (inf > 0) {
        posAttr.setXYZ(
          r,
          posAttr.getX(r) + nx * inf,
          posAttr.getY(r) + ny * inf,
          posAttr.getZ(r) + nz * inf
        );
      }
    }
    normAttr.needsUpdate = true;
    if (inf > 0) posAttr.needsUpdate = true;

    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.name = opts.name;
    mesh.castShadow = opts.castShadow ?? true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.bind(skeleton, bindIdentity);
    return mesh;
  }

  /**
   * Brillo de pelo: alargado a lo ancho del mechón y teñido con su color, sin reflejo metálico.
   * `rotation` orienta el brillo según cómo reparte la textura cada peinado.
   */
  private hairFinish(params: CharacterParams, rotation: number): Partial<THREE.MeshPhysicalMaterialParameters> {
    const tint = new THREE.Color(params.hair.color).lerp(new THREE.Color('#fff4e8'), 0.8);
    return {
      roughness: Math.max(0.55, params.hair.roughness),
      metalness: 0,
      anisotropy: 0.5,
      anisotropyRotation: rotation,
      // El mapeado de tonos neutro resta el reflejo de un material corriente: con menos, el color se satura
      specularIntensity: 0.9,
      specularColor: tint,
    };
  }

  /** Pelo rapado: varias capas finas sobre el cuero cabelludo, siguiendo la línea del pelo. */
  private buildBuzzCut(
    params: CharacterParams,
    bodyGeo: THREE.BufferGeometry,
    eye: THREE.Vector3,
    skeleton: THREE.Skeleton,
    bindIdentity: THREE.Matrix4,
    scale: number
  ): THREE.Group {
    const pos = bodyGeo.attributes.position;
    const nor = bodyGeo.attributes.normal;
    const uv = bodyGeo.attributes.uv;
    const skinIndex = bodyGeo.attributes.skinIndex;
    const skinWeight = bodyGeo.attributes.skinWeight;

    // Altura de la línea del pelo respecto a los ojos según lo atrás que se esté (metros)
    const line = [
      [-0.2, -0.07], [-0.15, -0.065], [-0.125, -0.02], [-0.1, 0.012], [-0.088, -0.015],
      [-0.07, -0.012], [-0.058, 0.03], [-0.035, 0.052], [0.0, 0.066], [0.05, 0.07],
    ];
    const hairline = (z: number) => {
      let i = 1;
      while (i < line.length - 1 && z > line[i][0]) i++;
      const [z0, y0] = line[i - 1];
      const [z1, y1] = line[i];
      return y0 + (y1 - y0) * clamp01((z - z0) / (z1 - z0));
    };
    const density = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const dy = (pos.getY(i) - eye.y) / scale;
      const dz = (pos.getZ(i) - eye.z) / scale;
      if (dy < -0.09) continue;
      const ear = Math.abs(pos.getX(i)) / scale > 0.0775 && dy < 0.03 && dz > -0.125;
      if (!ear) density[i] = clamp01((dy - hairline(dz)) / 0.014 + 0.35);
    }

    const used = new Map<number, number>();
    const source: number[] = [];
    const indices: number[] = [];
    const index = bodyGeo.index!.array;
    for (let t = 0; t < index.length; t += 3) {
      if (density[index[t]] + density[index[t + 1]] + density[index[t + 2]] <= 0) continue;
      for (let k = 0; k < 3; k++) {
        const v = index[t + k];
        if (!used.has(v)) {
          used.set(v, source.length);
          source.push(v);
        }
        indices.push(used.get(v)!);
      }
    }
    const pick = (attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number) =>
      source.flatMap((v) => Array.from({ length: size }, (_, k) => attr.getComponent(v, k)));

    const group = new THREE.Group();
    group.name = 'MPFB2_Hair_buzz';
    const layers = 9;
    const hairLength = 0.0045 * params.hair.length * scale;
    const rest = pick(pos, 3);
    const normals = pick(nor, 3);
    for (let l = 0; l < layers; l++) {
      const k = l / (layers - 1);
      const geo = new THREE.BufferGeometry();
      const lift = 0.0003 + k * hairLength;
      geo.setAttribute('position', new THREE.Float32BufferAttribute(rest.map((p, i) => p + normals[i] * lift), 3));
      geo.setAttribute('restPosition', new THREE.Float32BufferAttribute(rest, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(pick(uv, 2), 2));
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(pick(skinIndex, 4), 4));
      geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(pick(skinWeight, 4), 4));
      geo.setAttribute('density', new THREE.Float32BufferAttribute(source.map((v) => density[v]), 1));
      // Transparencia por vértice para exportar: el dibujo de los pelos es un material propio de la app
      geo.setAttribute('color', new THREE.Float32BufferAttribute(source.flatMap((v) => [1, 1, 1, density[v]]), 4));
      geo.setIndex(indices);
      const mat = new THREE.MeshStandardMaterial({ color: params.hair.color, roughness: 0.8, transparent: true, depthWrite: false });
      applyFuzz(mat, k);
      mat.userData.role = 'hair';
      const mesh = new THREE.SkinnedMesh(geo, mat);
      mesh.name = `MPFB2_Hair_buzz_${l}`;
      mesh.renderOrder = l + 1;
      mesh.userData.exportRole = l === 3 ? 'fuzz' : 'skip';
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.bind(skeleton, bindIdentity);
      group.add(mesh);
    }
    return group;
  }

  private buildCc0HairMesh(
    hair: LoadedMpfb2Hair,
    params: CharacterParams,
    srcPos: Float32Array,
    lEyeWorld: THREE.Vector3,
    skeleton: THREE.Skeleton,
    bindIdentity: THREE.Matrix4
  ): THREE.SkinnedMesh {
    const { meta } = hair;
    const baseColor = new THREE.Color(params.hair.color);
    let mat: THREE.MeshPhysicalMaterial;
    if (hair.diffuseImg && meta.tintMode === 'grayscale_tint') {
      const tintedMap = this.getTintedHairTex(meta.id, hair.diffuseImg, params.hair.color);
      mat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: tintedMap,
        normalMap: hair.normalTex || undefined,
        normalScale: hair.normalTex ? new THREE.Vector2(0.35, 0.35) : undefined,
        ...this.hairFinish(params, 0),
        // En las láminas rizadas las normales van muy cruzadas y el brillo alargado saca destellos blancos
        ...(hair.normalTex ? { anisotropy: 0, specularIntensity: 0.7, roughness: 0.78 } : {}),
        alphaTest: meta.alphaMode === 'blend' ? 0.3 : 0,
        // Suaviza las puntas recortadas con el antialiasing
        alphaToCoverage: meta.alphaMode === 'blend',
        transparent: false,
        side: THREE.DoubleSide,
      });
    } else {
      mat = new THREE.MeshPhysicalMaterial({
        color: baseColor,
        // Las mallas sin textura propia (pelo corto) tienen los mechones tumbados en su mapa
        map: this.detail.strandU,
        bumpMap: this.detail.strandU,
        bumpScale: 1.6,
        ...this.hairFinish(params, Math.PI / 2),
        // Mechones macizos y facetados: el brillo alargado saca destellos blancos en los cantos
        roughness: Math.max(0.7, params.hair.roughness),
        anisotropy: 0,
        side: THREE.DoubleSide,
      });
    }
    mat.userData.role = 'hair';

    return this.buildCc0AddonMesh(hair, srcPos, skeleton, bindIdentity, mat, {
      name: `MPFB2_Hair_${meta.id}`,
      hairWarp: {
        lEyeWorld,
        volume: params.hair.volume,
        length: params.hair.length,
      },
    });
  }

  private buildHair(params: CharacterParams, rx: number, ry: number, rz: number): THREE.Group {
    const g = new THREE.Group();
    g.name = 'MPFB2_Hair';
    const baseColor = new THREE.Color(params.hair.color);
    const lenMul = params.hair.length;

    const hairMat = new THREE.MeshPhysicalMaterial({
      color: baseColor,
      map: this.detail.strandV,
      ...this.hairFinish(params, 0),
      side: THREE.DoubleSide,
    });
    hairMat.userData.role = 'hair';

    const cardMat = hairMat.clone();
    cardMat.alphaMap = this.hairCardAlphaTex;
    cardMat.alphaTest = 0.32;
    cardMat.transparent = false;
    cardMat.userData.role = 'hair';

    // Tilt cap backward around +X so the front hairline sits cleanly above the forehead & brows
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(1, 28, 20, 0, Math.PI * 2, 0, Math.PI * 0.56),
      hairMat
    );
    cap.scale.set(rx * 1.03, ry * 1.04, rz * 1.03);
    cap.position.set(0, ry * 0.02, -rz * 0.06);
    cap.rotation.x = -0.34;
    cap.castShadow = true;
    g.add(cap);

    // Back skull fullness shell so rear/profile views never show bare scalp
    const backCap = new THREE.Mesh(
      new THREE.SphereGeometry(1, 22, 16, Math.PI * 0.15, Math.PI * 0.7, Math.PI * 0.35, Math.PI * 0.42),
      hairMat
    );
    backCap.scale.set(rx * 1.01, ry * 0.98, rz * 1.01);
    backCap.position.set(0, -ry * 0.08, -rz * 0.04);
    backCap.rotation.y = Math.PI;
    g.add(backCap);

    if (params.hair.style === 'buzz') {
      cap.scale.set(rx * 1.015, ry * 1.01, rz * 1.01);
      cap.rotation.x = -0.38;
      backCap.scale.multiplyScalar(0.98);
      return g;
    }

    if (params.hair.style === 'short') {
      // Modern brushed-up / slightly side-parted crown locks — ZERO strands drooping over eyes
      for (let i = -4; i <= 4; i++) {
        const u = i / 4;
        const card = new THREE.Mesh(
          createHairCardGeometry(rx * 0.44, ry * 0.58 * lenMul, rz * 0.18, u * 0.008, 5),
          cardMat
        );
        // Flip upward so cards sweep UP and BACK from the high forehead hairline
        card.scale.y = -1;
        card.position.set(
          Math.sin(u * 0.72) * rx * 0.68,
          ry * 0.56,
          Math.cos(u * 0.72) * rz * 0.78
        );
        card.rotation.order = 'YXZ';
        card.rotation.y = u * 0.55 + 0.12;
        card.rotation.x = -1.08;
        card.castShadow = true;
        g.add(card);
      }
      // Subtle textured crown layer lying back along the top
      for (let i = -3; i <= 3; i++) {
        const u = i / 3;
        const card = new THREE.Mesh(
          createHairCardGeometry(rx * 0.46, ry * 0.72 * lenMul, rz * 0.12, u * 0.006, 5),
          cardMat
        );
        card.scale.y = -1;
        card.position.set(u * rx * 0.56, ry * 0.96, rz * 0.28);
        card.rotation.order = 'YXZ';
        card.rotation.y = u * 0.28 + 0.08;
        card.rotation.x = -1.42;
        g.add(card);
      }
      // Side & back tapered locks strictly behind the temples (|angle| >= 1.15 rad from +Z front)
      for (let i = 0; i < 14; i++) {
        const ang = 1.12 + (i / 13) * (Math.PI * 2 - 2.24);
        const card = new THREE.Mesh(
          createHairCardGeometry(rx * 0.44, ry * 0.88 * lenMul, -rz * 0.14, 0, 5),
          cardMat
        );
        card.position.set(Math.sin(ang) * rx * 0.94, ry * 0.24, Math.cos(ang) * rz * 0.94 - rz * 0.04);
        card.rotation.y = ang;
        card.rotation.x = Math.cos(ang) < -0.2 ? 0.16 : 0.05;
        g.add(card);
      }
    } else if (params.hair.style === 'medium') {
      // Wide open face corridor (|angle| >= 0.96 rad from +Z front) so eyes/cheeks are fully visible
      for (let i = 0; i < 20; i++) {
        const ang = 0.96 + (i / 19) * (Math.PI * 2 - 1.92);
        const len = ry * (1.75 + (i % 3) * 0.18) * lenMul;
        const card = new THREE.Mesh(
          createHairCardGeometry(rx * 0.52, len, -rz * 0.16, Math.sin(ang) * 0.01, 6),
          cardMat
        );
        card.position.set(Math.sin(ang) * rx * 1.0, ry * 0.36, Math.cos(ang) * rz * 1.0 - rz * 0.05);
        card.rotation.y = ang;
        card.rotation.x = Math.cos(ang) < 0 ? 0.14 : -0.02;
        card.castShadow = true;
        g.add(card);
      }
      // Subtle swept-back hairline top volume
      for (let i = -3; i <= 3; i++) {
        const u = i / 3;
        const topCard = new THREE.Mesh(
          createHairCardGeometry(rx * 0.48, ry * 0.85 * lenMul, rz * 0.1, u * 0.008, 5),
          cardMat
        );
        topCard.scale.y = -1;
        topCard.position.set(u * rx * 0.58, ry * 0.78, rz * 0.45);
        topCard.rotation.order = 'YXZ';
        topCard.rotation.y = u * 0.35;
        topCard.rotation.x = -1.26;
        g.add(topCard);
      }
    } else if (params.hair.style === 'ponytail') {
      const tie = new THREE.Mesh(
        new THREE.TorusGeometry(rx * 0.22, rx * 0.055, 8, 18),
        new THREE.MeshStandardMaterial({ color: '#1b1d23', roughness: 0.72 })
      );
      tie.position.set(0, ry * 0.08, -rz * 1.05);
      tie.rotation.x = Math.PI * 0.44;
      g.add(tie);
      for (let i = 0; i < 8; i++) {
        const ang = ((i - 3.5) / 7) * 0.85;
        const strand = new THREE.Mesh(
          createHairCardGeometry(rx * 0.42, ry * 1.85 * lenMul, -rz * 0.28, Math.sin(ang) * 0.018, 7),
          cardMat
        );
        strand.position.set(Math.sin(ang) * rx * 0.16, ry * 0.08, -rz * 1.09);
        strand.rotation.y = Math.PI + ang * 0.55;
        strand.rotation.x = 0.2;
        strand.castShadow = true;
        g.add(strand);
      }
    } else if (params.hair.style === 'curly') {
      const curlGeo = new THREE.SphereGeometry(rx * 0.32, 10, 8);
      for (let i = 0; i < 38; i++) {
        const phi = Math.acos(1 - ((i + 0.5) / 38) * 0.66);
        const theta = i * 2.399;
        // Leave the entire front face/forehead clear
        if (phi > 0.52 && Math.cos(theta) > 0.22) continue;
        const puff = new THREE.Mesh(curlGeo, hairMat);
        puff.position.set(
          Math.sin(phi) * Math.sin(theta) * rx * 1.04,
          Math.cos(phi) * ry * 1.06 + ry * 0.06,
          Math.sin(phi) * Math.cos(theta) * rz * 1.02 - rz * 0.12
        );
        puff.scale.setScalar(0.8 + (i % 4) * 0.1);
        puff.castShadow = true;
        g.add(puff);
      }
    }

    return g;
  }

  private setBoneOffset(name: string, rx: number, ry: number, rz: number): void {
    const bone = this.boneMap.get(name);
    const rest = this.boneRestQuats.get(name);
    if (!bone || !rest) return;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
    bone.quaternion.copy(rest).multiply(q);
  }

  public applyPose(pose: PoseId): void {
    this.activePose = pose;
    // Reset all bones to exact MakeHuman rest pose
    this.boneMap.forEach((bone, name) => {
      const rest = this.boneRestQuats.get(name);
      if (rest) bone.quaternion.copy(rest);
    });
    if (this.leftEyeMesh && this.rightEyeMesh) {
      this.leftEyeMesh.rotation.set(0, -Math.PI / 2, 0);
      this.rightEyeMesh.rotation.set(0, -Math.PI / 2, 0);
    }

    switch (pose) {
      case 'tpose':
        // In Three.js Y-up right-handed axes: +Z lifts left arm (+X), -Z lifts right arm (-X)
        this.setBoneOffset('upperarm_l', 0, 0, 0.72);
        this.setBoneOffset('upperarm_r', 0, 0, -0.72);
        break;
      case 'natural':
        this.setBoneOffset('upperarm_l', 0.03, 0, -0.26);
        this.setBoneOffset('upperarm_r', 0.03, 0, 0.26);
        this.setBoneOffset('lowerarm_l', -0.06, 0, 0);
        this.setBoneOffset('lowerarm_r', -0.06, 0, 0);
        this.setBoneOffset('head', -0.02, 0.05, 0);
        break;
      case 'contrapposto':
        this.setBoneOffset('spine_01', 0, 0.04, -0.04);
        this.setBoneOffset('spine_03', -0.02, -0.05, 0.05);
        this.setBoneOffset('head', 0.01, 0.08, -0.03);
        this.setBoneOffset('upperarm_l', 0.05, 0, -0.28);
        this.setBoneOffset('upperarm_r', -0.04, 0, 0.25);
        this.setBoneOffset('thigh_l', -0.05, 0, 0.04);
        this.setBoneOffset('thigh_r', 0.04, 0, -0.03);
        this.setBoneOffset('calf_l', 0.07, 0, 0);
        break;
      case 'portrait':
        this.setBoneOffset('spine_03', 0, 0.12, 0);
        this.setBoneOffset('neck_01', 0, -0.07, 0);
        this.setBoneOffset('head', -0.02, -0.12, 0.02);
        this.setBoneOffset('upperarm_l', 0.03, 0, -0.24);
        this.setBoneOffset('upperarm_r', 0.03, 0, 0.24);
        break;
      default:
        // 'apose': leave genuine MakeHuman A-pose untouched
        break;
    }
  }

  public applyIdleBreath(elapsed: number, pose: PoseId): void {
    this.applyPose(pose);
    const breath = Math.sin(elapsed * 1.45);
    const spine = this.boneMap.get('spine_03');
    if (spine) {
      spine.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(breath * 0.014, 0, 0, 'XYZ'))
      );
    }
    const head = this.boneMap.get('head');
    if (head) {
      head.quaternion.multiply(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-breath * 0.008, 0, 0, 'XYZ'))
      );
    }
    // Subtle natural eye micro-saccades for lifelike presence
    if (this.leftEyeMesh && this.rightEyeMesh) {
      const wave =
        Math.sin(elapsed * 0.72) * 0.6 +
        Math.sin(elapsed * 1.93) * 0.25 +
        Math.sin(elapsed * 3.1) * 0.15;
      const gazeY = Math.max(-0.045, Math.min(0.045, wave * 0.032));
      const gazeX = Math.sin(elapsed * 0.48 + 1.1) * 0.014;
      this.leftEyeMesh.rotation.set(gazeX, -Math.PI / 2 + gazeY, 0);
      this.rightEyeMesh.rotation.set(gazeX, -Math.PI / 2 + gazeY, 0);
    }
  }

  public resetBreath(): void {
    this.applyPose(this.activePose);
  }

  public applyViewMode(group: THREE.Group, mode: ViewMode): void {
    group.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh;
      if (!mesh.userData.origMat) {
        mesh.userData.origMat = mesh.material;
      }
      if (mode === 'clay') {
        if (!mesh.userData.clayMat) {
          mesh.userData.clayMat = new THREE.MeshStandardMaterial({
            color: 0xc8c3bc,
            roughness: 0.6,
            metalness: 0.04,
            side: THREE.DoubleSide,
          });
        }
        mesh.material = mesh.userData.clayMat;
      } else if (mode === 'normal') {
        if (!mesh.userData.normMat) {
          mesh.userData.normMat = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
        }
        mesh.material = mesh.userData.normMat;
      } else {
        mesh.material = mesh.userData.origMat;
        const m = mesh.material as THREE.MeshStandardMaterial;
        if ('wireframe' in m) {
          m.wireframe = mode === 'wireframe';
        }
      }
    });
  }

  public disposeGroup(group: THREE.Group): void {
    const shared = new Set<THREE.Texture>([
      ...Object.values(this.detail),
      this.hairCardAlphaTex,
    ]);
    if (this.skinAlbedoTex) shared.add(this.skinAlbedoTex);
    if (this.skinRoughTex) shared.add(this.skinRoughTex);
    if (this.skinNormalFemaleTex) shared.add(this.skinNormalFemaleTex);
    if (this.skinNormalMaleTex) shared.add(this.skinNormalMaleTex);
    if (this.sssTex) shared.add(this.sssTex);
    if (this.eyeTex) shared.add(this.eyeTex);
    this.tintedHairTexCache.forEach((t) => shared.add(t));
    this.hairCache.forEach((h) => {
      if (h.normalTex) shared.add(h.normalTex);
    });
    this.extrasCache.forEach((e) => {
      if (e.normalTex) shared.add(e.normalTex);
    });

    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.geometry.dispose();
        // Libera la textura de huesos que Three.js crea por cada esqueleto
        if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) (mesh as THREE.SkinnedMesh).skeleton.dispose();
        const mats = [mesh.userData.origMat, mesh.userData.clayMat, mesh.userData.normMat];
        for (const m of mats) {
          if (!m) continue;
          const std = m as THREE.MeshStandardMaterial;
          if (std.map && !shared.has(std.map)) std.map.dispose();
          if (std.normalMap && !shared.has(std.normalMap)) std.normalMap.dispose();
          m.dispose();
        }
      }
    });
  }

  public dispose(): void {
    if (this.skinRefineTimer !== null) {
      window.clearTimeout(this.skinRefineTimer);
      this.skinRefineTimer = null;
    }
    this.skinAlbedoTex?.dispose();
    this.skinRoughTex?.dispose();
    this.skinNormalFemaleTex?.dispose();
    this.skinNormalMaleTex?.dispose();
    this.sssTex?.dispose();
    Object.values(this.detail).forEach((t: THREE.Texture) => t.dispose());
    this.lashGeometry?.dispose();
    this.lashGeometry = null;
    this.eyeTex?.dispose();
    this.hairCardAlphaTex.dispose();
    this.tintedHairTexCache.forEach((t) => t.dispose());
    this.tintedHairTexCache.clear();
    this.hairCache.forEach((h) => h.normalTex?.dispose());
    this.hairCache.clear();
    this.extrasCache.forEach((e) => e.normalTex?.dispose());
    this.extrasCache.clear();
    this.leftEyeMesh = null;
    this.rightEyeMesh = null;
  }
}
