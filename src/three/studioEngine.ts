import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import {
  CameraPreset,
  CharacterParams,
  LightingPreset,
  PoseId,
  StudioSettings,
  StudioTheme,
  ViewMode,
} from '../types/character';
import { ParametricHumanBuilder } from './humanBuilder';
import { Mpfb2HumanBuilder } from './mpfb2Builder';
import { createContactShadowTexture } from './proceduralTextures';

const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _poseQuat = new THREE.Quaternion();
const _poseEuler = new THREE.Euler();

type ImportedBoneRole =
  | 'head'
  | 'neck'
  | 'spine'
  | 'chest'
  | 'leftUpperArm'
  | 'rightUpperArm'
  | 'leftForeArm'
  | 'rightForeArm'
  | 'leftThigh'
  | 'rightThigh';

interface ImportedBoneEntry {
  bone: THREE.Bone;
  rest: THREE.Quaternion;
}

export interface ImportedMorphTarget {
  name: string;
  value: number;
}

export interface ImportedModelInfo {
  name: string;
  vertices: number;
  triangles: number;
  morphTargets: ImportedMorphTarget[];
  hasSkeleton: boolean;
  boneCount: number;
}

function matchBoneRole(rawName: string): ImportedBoneRole | null {
  const n = rawName.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!n) return null;
  if (/headend|headtop/.test(n)) return null;
  if (/(^|mixamorig)head$/.test(n) || n === 'bonehead') return 'head';
  if (/(^|mixamorig)neck$/.test(n) || n === 'neck01') return 'neck';
  if (/(upperchest|spine2|spine02|spine1|chest)$/.test(n)) return 'chest';
  if (/(spine|spine01|abdomen)$/.test(n)) return 'spine';

  const isLeft = /(^l|left|_l|l$)/.test(rawName.toLowerCase()) || n.includes('left') || n.endsWith('l');
  const isRight = /(^r|right|_r|r$)/.test(rawName.toLowerCase()) || n.includes('right') || n.endsWith('r');

  if (/(upperarm|arm|shoulder)$/.test(n) && !/(forearm|lowerarm|clavicle|collar)/.test(n)) {
    if (isLeft && !isRight) return 'leftUpperArm';
    if (isRight && !isLeft) return 'rightUpperArm';
  }
  if (/(forearm|lowerarm)$/.test(n)) {
    if (isLeft && !isRight) return 'leftForeArm';
    if (isRight && !isLeft) return 'rightForeArm';
  }
  if (/(upleg|thigh|upperleg)$/.test(n)) {
    if (isLeft && !isRight) return 'leftThigh';
    if (isRight && !isLeft) return 'rightThigh';
  }
  return null;
}

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

/**
 * OBJ no admite esqueletos ni morphs: copia el modelo como mallas estáticas con la
 * pose y los morphs actuales ya aplicados a cada vértice y normal.
 */
function bakePosedMeshes(subject: THREE.Object3D): THREE.Group {
  subject.updateMatrixWorld(true);
  const out = new THREE.Group();
  const pos = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const origin = new THREE.Vector3();

  subject.traverse((child) => {
    const mesh = child as THREE.Mesh;
    const isLineOrPoints = (child as THREE.Line).isLine || (child as THREE.Points).isPoints;
    if ((!mesh.isMesh && !isLineOrPoints) || child.userData.exportRole === 'skip') return;

    let copy: THREE.Object3D;
    if (mesh.isMesh) {
      const src = mesh.geometry;
      const geo = new THREE.BufferGeometry();
      const count = src.attributes.position.count;
      const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh) : null;
      const positions = new Float32Array(count * 3);
      const normals = src.attributes.normal ? new Float32Array(count * 3) : null;

      for (let i = 0; i < count; i++) {
        mesh.getVertexPosition(i, pos).toArray(positions, i * 3);
        if (normals) {
          nrm.fromBufferAttribute(src.attributes.normal, i);
          if (skinned) {
            // La mezcla de huesos es afín: T(n) - T(0) deja solo su parte lineal
            skinned.applyBoneTransform(i, nrm);
            skinned.applyBoneTransform(i, origin.set(0, 0, 0));
            nrm.sub(origin).normalize();
          }
          nrm.toArray(normals, i * 3);
        }
      }
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      if (normals) geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      if (src.attributes.uv) geo.setAttribute('uv', src.attributes.uv);
      if (src.attributes.color) geo.setAttribute('color', src.attributes.color);
      if (src.index) geo.setIndex(src.index);
      src.groups.forEach((g) => geo.addGroup(g.start, g.count, g.materialIndex));
      copy = new THREE.Mesh(geo, mesh.material);
    } else {
      copy = child.clone(false);
    }
    copy.name = child.name;
    copy.matrixAutoUpdate = false;
    copy.matrix.copy(child.matrixWorld);
    out.add(copy);
  });

  out.updateMatrixWorld(true);
  return out;
}

export interface StudioEngineCallbacks {
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onImportedModelChange?: (info: ImportedModelInfo | null) => void;
  onMeshEngineStatus?: (status: 'loading' | 'ready' | 'fallback', message?: string) => void;
}

export class StudioEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private builder: ParametricHumanBuilder;
  private mpfb2Builder: Mpfb2HumanBuilder;
  private activeCharacterEngine: 'mpfb2' | 'procedural' = 'procedural';

  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;

  private floorMesh: THREE.Mesh;
  private floorGrid: THREE.GridHelper;
  private contactShadow: THREE.Mesh;
  private characterGroup: THREE.Group | null = null;
  /** Figuras sustituidas, pendientes de liberar cuando la nueva ya se haya dibujado. */
  private retiredCharacters: Array<{ group: THREE.Group; builder: ParametricHumanBuilder | Mpfb2HumanBuilder }> = [];
  private importedGroup: THREE.Group | null = null;
  private importedOriginalMats = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private importedMorphBindings = new Map<string, Array<{ mesh: THREE.Mesh; index: number }>>();
  private importedBones: Partial<Record<ImportedBoneRole, ImportedBoneEntry>> = {};
  private importedPose: PoseId = 'apose';
  private clayMat = new THREE.MeshStandardMaterial({ color: 0xc8c3bc, roughness: 0.62, metalness: 0.04 });
  private normalMat = new THREE.MeshNormalMaterial();

  private isSoftwareGl: boolean;
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private disposed = false;

  private activeCameraGoal: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  private currentParams: CharacterParams | null = null;
  private currentSettings: StudioSettings;
  private elapsed = 0;
  private lastTickTime = performance.now();
  private resizeObserver: ResizeObserver;
  private callbacks: StudioEngineCallbacks;

  constructor(
    container: HTMLElement,
    initialParams: CharacterParams,
    initialSettings: StudioSettings,
    callbacks: StudioEngineCallbacks = {}
  ) {
    this.container = container;
    this.currentSettings = initialSettings;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2)
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(container.clientWidth || 1, container.clientHeight || 1);
    container.appendChild(this.renderer.domElement);

    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    this.scene = new THREE.Scene();

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    // El entorno ya ilumina por todos lados: a plena intensidad quemaba la piel y la ropa clara
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    const aspect = (container.clientWidth || 1) / (container.clientHeight || 1);
    this.camera = new THREE.PerspectiveCamera(34, aspect, 0.08, 40);
    this.camera.position.set(0.45, 1.38, 3.35);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.96, 0);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.45;
    this.controls.maxDistance = 8.5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.addEventListener('start', () => {
      this.activeCameraGoal = null;
    });
    this.controls.addEventListener('change', () => {
      this.requestRender();
    });
    this.controls.update();

    // 3-Point Studio Lighting Rig
    this.hemiLight = new THREE.HemisphereLight(0xd8e4f2, 0x2c2824, 0.68);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff1de, 2.15);
    this.keyLight.position.set(2.8, 3.6, 3.2);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 12;
    const d = 1.65;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = 2.4;
    this.keyLight.shadow.camera.bottom = -0.3;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight(0xc2d4eb, 0.72);
    this.fillLight.position.set(-3.2, 2.0, 2.1);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0xdce8f8, 1.35);
    this.rimLight.position.set(-1.5, 2.7, -3.2);
    this.scene.add(this.rimLight);

    // Studio floor + contact shadow + optional precision grid
    const floorGeo = new THREE.CircleGeometry(14, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x161920,
      roughness: 0.9,
      metalness: 0.02,
    });
    this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
    this.floorMesh.receiveShadow = true;
    this.scene.add(this.floorMesh);

    const shadowGeo = new THREE.PlaneGeometry(1.45, 1.45);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: createContactShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.62,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.contactShadow.position.y = 0.002;
    this.scene.add(this.contactShadow);

    this.floorGrid = new THREE.GridHelper(6, 24, 0x2f3746, 0x202530);
    this.floorGrid.position.y = 0.003;
    const gridMats = Array.isArray(this.floorGrid.material)
      ? this.floorGrid.material
      : [this.floorGrid.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.52;
      m.depthWrite = false;
    });
    this.scene.add(this.floorGrid);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.builder = new ParametricHumanBuilder(maxAniso);
    this.mpfb2Builder = new Mpfb2HumanBuilder(maxAniso, () => {
      if (!this.disposed && this.currentSettings.meshEngine === 'mpfb2' && this.currentParams && this.mpfb2Builder.ready) {
        this.updateCharacter(this.currentParams);
      }
    });
    this.applyTheme(initialSettings.theme);
    this.applyLighting(initialSettings.lighting);
    this.setFloorGridVisible(initialSettings.showFloorGrid);
    this.updateCharacter(initialParams);

    // Load genuine CC0 MPFB2 / MakeHuman base mesh + 2K textures in background and hot-swap
    if (initialSettings.meshEngine === 'mpfb2') {
      this.ensureMpfb2Loaded();
    }

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.startLoop();
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.callbacks.onContextLost?.();
  };

  private handleContextRestored = () => {
    this.callbacks.onContextRestored?.();
    this.requestRender();
  };

  private handleResize(): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.requestRender();
  }

  private ensureMpfb2Loaded(): void {
    if (this.mpfb2Builder.ready) {
      if (this.activeCharacterEngine !== 'mpfb2' && this.currentSettings.meshEngine === 'mpfb2' && this.currentParams) {
        this.updateCharacter(this.currentParams);
      }
      return;
    }
    this.callbacks.onMeshEngineStatus?.('loading');
    this.mpfb2Builder
      .load()
      .then(() => {
        if (this.disposed) return;
        this.callbacks.onMeshEngineStatus?.('ready', 'Base MPFB2/MakeHuman CC0 (2K) cargada.');
        if (this.currentSettings.meshEngine === 'mpfb2' && this.currentParams) {
          this.updateCharacter(this.currentParams);
        }
      })
      .catch((err) => {
        if (this.disposed) return;
        this.callbacks.onMeshEngineStatus?.(
          'fallback',
          err instanceof Error ? err.message : 'No se pudo cargar MPFB2; usando base procedural.'
        );
      });
  }

  /**
   * Quita la figura de la escena sin liberarla todavía. Three.js destruye un shader al
   * liberar su último material: si se libera antes de dibujar la figura nueva, hay que
   * recompilarlos todos en cada paso de un deslizador.
   */
  private retireCharacterGroup(): void {
    if (!this.characterGroup) return;
    this.scene.remove(this.characterGroup);
    this.retiredCharacters.push({
      group: this.characterGroup,
      builder: this.activeCharacterEngine === 'mpfb2' ? this.mpfb2Builder : this.builder,
    });
    this.characterGroup = null;
  }

  /** ¿Está lista la figura MPFB2, sobre la que se aplican las fotos? */
  public get figureReady(): boolean {
    return this.mpfb2Builder.ready && this.currentSettings.meshEngine === 'mpfb2';
  }

  public get figure(): Mpfb2HumanBuilder {
    return this.mpfb2Builder;
  }

  /** Dibuja aparte una figura con otros parámetros y otra cámara, con la luz neutra y sin tocar la que se ve. */
  public shootFigure(
    params: CharacterParams,
    width: number,
    height: number,
    makeCamera: () => THREE.Camera
  ): HTMLCanvasElement {
    const shown = this.characterGroup;
    const figure = this.mpfb2Builder.build(params, 'pbr');
    const camera = makeCamera();
    const extras = [this.floorGrid, this.floorMesh, this.contactShadow, shown, this.importedGroup].filter(
      (object): object is NonNullable<typeof object> => object !== null
    );
    const wasVisible = extras.map((object) => object.visible);
    extras.forEach((object) => (object.visible = false));
    this.scene.add(figure);
    this.applyLighting('neutral');
    const ratio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.renderer.render(this.scene, camera);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d', { willReadFrequently: true })!.drawImage(this.renderer.domElement, 0, 0);

    this.scene.remove(figure);
    extras.forEach((object, i) => (object.visible = wasVisible[i]));
    this.applyLighting(this.currentSettings.lighting);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.container.clientWidth || 1, this.container.clientHeight || 1);
    // El visor se redibuja en el mismo instante: no llega a parpadear
    this.renderFrame();
    this.mpfb2Builder.disposeGroup(figure);
    return canvas;
  }

  private disposeRetiredCharacters(): void {
    for (const { group, builder } of this.retiredCharacters) builder.disposeGroup(group);
    this.retiredCharacters.length = 0;
  }

  private renderFrame(): void {
    this.renderer.render(this.scene, this.camera);
    if (this.retiredCharacters.length > 0) this.disposeRetiredCharacters();
  }

  public updateCharacter(params: CharacterParams): void {
    const prevPose = this.currentParams?.pose;
    this.currentParams = params;
    this.retireCharacterGroup();

    const useMpfb2 = this.currentSettings.meshEngine === 'mpfb2' && this.mpfb2Builder.ready;
    this.activeCharacterEngine = useMpfb2 ? 'mpfb2' : 'procedural';
    this.characterGroup = useMpfb2
      ? this.mpfb2Builder.build(params, this.currentSettings.viewMode)
      : this.builder.build(params, this.currentSettings.viewMode);
    this.characterGroup.visible = !this.importedGroup;
    this.scene.add(this.characterGroup);
    if (this.importedGroup && prevPose !== params.pose) {
      this.applyImportedPose(params.pose);
    }
    this.requestRender();
  }

  public applySettings(settings: StudioSettings): void {
    const themeChanged = settings.theme !== this.currentSettings.theme;
    const lightChanged = settings.lighting !== this.currentSettings.lighting;
    const modeChanged = settings.viewMode !== this.currentSettings.viewMode;
    const gridChanged = settings.showFloorGrid !== this.currentSettings.showFloorGrid;
    const engineChanged = settings.meshEngine !== this.currentSettings.meshEngine;
    const loopNeeded = settings.idleAnimation || settings.turntable;
    const wasLooping = this.currentSettings.idleAnimation || this.currentSettings.turntable;

    this.currentSettings = settings;

    if (themeChanged) this.applyTheme(settings.theme);
    if (lightChanged) this.applyLighting(settings.lighting);
    if (modeChanged) this.applyViewMode(settings.viewMode);
    if (gridChanged) this.setFloorGridVisible(settings.showFloorGrid);

    if (engineChanged && this.currentParams) {
      if (settings.meshEngine === 'mpfb2' && !this.mpfb2Builder.ready) {
        this.ensureMpfb2Loaded();
      } else {
        this.updateCharacter(this.currentParams);
      }
    }

    if (!settings.idleAnimation && this.currentParams) {
      if (this.activeCharacterEngine === 'mpfb2') this.mpfb2Builder.resetBreath();
      else this.builder.resetBreath();
      if (this.importedGroup) {
        this.applyImportedPose(this.importedPose);
      }
    }

    this.requestRender();
    if (loopNeeded && !wasLooping && !this.frameId) {
      this.lastTickTime = performance.now();
      this.startLoop();
    }
  }

  private applyTheme(theme: StudioTheme): void {
    const floorMat = this.floorMesh.material as THREE.MeshStandardMaterial;
    const gridMats = Array.isArray(this.floorGrid.material)
      ? this.floorGrid.material
      : [this.floorGrid.material];

    if (theme === 'light') {
      const bg = new THREE.Color('#e6e8ec');
      this.scene.background = bg;
      this.scene.fog = new THREE.Fog(bg, 5.5, 14.5);
      floorMat.color.set('#dce0e6');
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.34;
      gridMats.forEach((m, i) => {
        (m as THREE.LineBasicMaterial).color.set(i === 0 ? '#aeb6c2' : '#c6ccd6');
        m.opacity = 0.55;
      });
    } else {
      const bg = new THREE.Color('#111317');
      this.scene.background = bg;
      this.scene.fog = new THREE.Fog(bg, 5.2, 13.8);
      floorMat.color.set('#161920');
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.65;
      gridMats.forEach((m, i) => {
        (m as THREE.LineBasicMaterial).color.set(i === 0 ? '#313a4a' : '#202632');
        m.opacity = 0.5;
      });
    }
  }

  private applyLighting(preset: LightingPreset): void {
    switch (preset) {
      case 'editorial':
        this.keyLight.color.set('#ffdcb3');
        this.keyLight.intensity = 2.6;
        this.keyLight.position.set(3.4, 3.0, 2.5);
        this.fillLight.color.set('#9ab8de');
        this.fillLight.intensity = 0.42;
        this.rimLight.color.set('#f6d7b0');
        this.rimLight.intensity = 1.95;
        this.hemiLight.intensity = 0.22;
        this.renderer.toneMappingExposure = 1.1;
        break;
      case 'technical':
        this.keyLight.color.set('#f4f8ff');
        this.keyLight.intensity = 1.85;
        this.keyLight.position.set(2.0, 4.0, 3.5);
        this.fillLight.color.set('#dce6f5');
        this.fillLight.intensity = 0.8;
        this.rimLight.color.set('#c4daf7');
        this.rimLight.intensity = 1.1;
        this.hemiLight.intensity = 0.5;
        this.renderer.toneMappingExposure = 1.05;
        break;
      case 'silhouette':
        this.keyLight.color.set('#e6eef8');
        this.keyLight.intensity = 0.45;
        this.keyLight.position.set(2.2, 3.0, 2.5);
        this.fillLight.color.set('#8aa4c8');
        this.fillLight.intensity = 0.25;
        this.rimLight.color.set('#eef4ff');
        this.rimLight.intensity = 3.2;
        this.hemiLight.intensity = 0.12;
        this.renderer.toneMappingExposure = 1.15;
        break;
      default:
        this.keyLight.color.set('#fff1de');
        this.keyLight.intensity = 2.15;
        this.keyLight.position.set(2.8, 3.6, 3.2);
        this.fillLight.color.set('#c2d4eb');
        this.fillLight.intensity = 0.5;
        this.rimLight.color.set('#dce8f8');
        this.rimLight.intensity = 1.35;
        this.hemiLight.intensity = 0.3;
        this.renderer.toneMappingExposure = 1.08;
        break;
    }
  }

  private setFloorGridVisible(visible: boolean): void {
    this.floorGrid.visible = visible;
  }

  private applyViewMode(mode: ViewMode): void {
    if (this.characterGroup) {
      if (this.activeCharacterEngine === 'mpfb2') {
        this.mpfb2Builder.applyViewMode(this.characterGroup, mode);
      } else {
        this.builder.applyViewMode(this.characterGroup, mode);
      }
    }
    if (this.importedGroup) {
      this.importedGroup.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const mesh = child as THREE.Mesh;
        const orig = this.importedOriginalMats.get(mesh) || mesh.material;
        if (mode === 'clay') {
          mesh.material = this.clayMat;
        } else if (mode === 'normal') {
          mesh.material = this.normalMat;
        } else {
          mesh.material = orig;
          const mats = Array.isArray(orig) ? orig : [orig];
          mats.forEach((m) => {
            if ('wireframe' in m) {
              (m as THREE.MeshStandardMaterial).wireframe = mode === 'wireframe';
            }
          });
        }
      });
    }
  }

  public setCameraPreset(preset: CameraPreset): void {
    const active = this.getActiveSubject();
    if (active) {
      active.rotation.y = 0;
      active.updateMatrixWorld(true);
    }
    const box = active ? new THREE.Box3().setFromObject(active) : new THREE.Box3(new THREE.Vector3(-0.3, 0, -0.2), new THREE.Vector3(0.3, 1.76, 0.2));
    const h = Math.max(0.5, box.max.y - box.min.y);
    const midY = box.min.y + h * 0.52;
    const headY = box.max.y - h * 0.11;

    switch (preset) {
      case 'face':
        _targetPos.set(0.08, headY + 0.02, h * 0.44);
        _targetLook.set(0, headY, 0);
        break;
      case 'profile':
        _targetPos.set(h * 1.85, midY + 0.08, 0.12);
        _targetLook.set(0, midY, 0);
        break;
      case 'back':
        _targetPos.set(-0.2, midY + 0.12, -h * 1.9);
        _targetLook.set(0, midY, 0);
        break;
      default:
        _targetPos.set(0.45, midY + 0.42, h * 1.85);
        _targetLook.set(0, midY, 0);
        break;
    }

    this.activeCameraGoal = {
      pos: _targetPos.clone(),
      look: _targetLook.clone(),
    };
    this.requestRender();
  }

  public resetCamera(): void {
    this.setCameraPreset('full');
  }

  public getActiveSubject(): THREE.Object3D | null {
    return this.importedGroup || this.characterGroup;
  }

  public async loadModelFromFile(file: File): Promise<ImportedModelInfo> {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const buffer = await file.arrayBuffer();
    let loadedRoot: THREE.Group;

    if (ext === 'glb' || ext === 'gltf') {
      const loader = new GLTFLoader();
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        loader.parse(buffer, '', resolve, reject);
      });
      loadedRoot = gltf.scene;
    } else if (ext === 'obj') {
      const text = new TextDecoder().decode(buffer);
      loadedRoot = new OBJLoader().parse(text);
    } else if (ext === 'ply') {
      const geo = new PLYLoader().parse(buffer);
      geo.computeVertexNormals();
      const hasVertexColors = Boolean(geo.attributes.color);
      const mat = new THREE.MeshStandardMaterial({
        color: hasVertexColors ? 0xffffff : 0xcbc7c1,
        vertexColors: hasVertexColors,
        roughness: 0.56,
        metalness: 0.02,
      });
      const mesh = new THREE.Mesh(geo, mat);
      loadedRoot = new THREE.Group();
      loadedRoot.add(mesh);
    } else {
      throw new Error(`Formato no compatible: .${ext}. Usa .glb, .gltf, .obj o .ply.`);
    }

    return this.installImportedModel(loadedRoot, file.name);
  }

  public async loadModelFromUrl(url: string, label: string): Promise<ImportedModelInfo> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`No se pudo descargar el modelo (${res.status})`);
    }
    const blob = await res.blob();
    const file = new File([blob], label);
    return this.loadModelFromFile(file);
  }

  private installImportedModel(model: THREE.Group, name: string): ImportedModelInfo {
    let vertices = 0;
    let triangles = 0;
    let boneCount = 0;
    const morphBindings = new Map<string, Array<{ mesh: THREE.Mesh; index: number }>>();
    const morphValues = new Map<string, number>();
    const detectedBones: Partial<Record<ImportedBoneRole, ImportedBoneEntry>> = {};

    model.traverse((child) => {
      if ((child as THREE.Bone).isBone) {
        boneCount += 1;
        const bone = child as THREE.Bone;
        const role = matchBoneRole(bone.name);
        if (role && !detectedBones[role]) {
          detectedBones[role] = { bone, rest: bone.quaternion.clone() };
        }
      }

      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        const geo = mesh.geometry;
        vertices += geo.attributes.position ? geo.attributes.position.count : 0;
        triangles += geo.index
          ? geo.index.count / 3
          : geo.attributes.position
            ? geo.attributes.position.count / 3
            : 0;

        const dict = mesh.morphTargetDictionary;
        const influences = mesh.morphTargetInfluences;
        if (dict && influences) {
          Object.entries(dict).forEach(([targetName, idx]) => {
            if (!morphBindings.has(targetName)) {
              morphBindings.set(targetName, []);
              morphValues.set(targetName, Number(influences[idx] ?? 0));
            }
            morphBindings.get(targetName)!.push({ mesh, index: idx });
          });
        }
      }
    });

    if (vertices === 0) {
      throw new Error('El archivo 3D no contiene geometría válida (0 vértices).');
    }

    this.clearImportedModel(false);

    // Normalize scale to human height ~1.76m and ground flush on studio floor
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scaleFactor = 1.76 / maxDim;
    model.scale.setScalar(scaleFactor);

    model.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(model);
    const center = scaledBox.getCenter(new THREE.Vector3());
    model.position.x -= center.x;
    model.position.z -= center.z;
    model.position.y -= scaledBox.min.y;

    model.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.importedOriginalMats.set(mesh, mesh.material);
      }
    });

    this.importedGroup = model;
    this.importedMorphBindings = morphBindings;
    this.importedBones = detectedBones;
    this.importedPose = this.currentParams?.pose || 'apose';
    this.scene.add(model);
    if (this.characterGroup) this.characterGroup.visible = false;
    this.applyViewMode(this.currentSettings.viewMode);
    if (Object.keys(this.importedBones).length > 0 && this.currentParams) {
      this.applyImportedPose(this.currentParams.pose);
    }
    this.setCameraPreset('full');

    const morphTargets: ImportedMorphTarget[] = Array.from(morphValues.entries())
      .slice(0, 64)
      .map(([targetName, value]) => ({ name: targetName, value }));

    const info: ImportedModelInfo = {
      name,
      vertices: Math.round(vertices),
      triangles: Math.round(triangles),
      morphTargets,
      hasSkeleton: Object.keys(detectedBones).length > 0,
      boneCount,
    };
    this.callbacks.onImportedModelChange?.(info);
    return info;
  }

  public setImportedMorphValue(name: string, value: number): void {
    const bindings = this.importedMorphBindings.get(name);
    if (!bindings) return;
    const clamped = THREE.MathUtils.clamp(value, 0, 1);
    for (const { mesh, index } of bindings) {
      if (mesh.morphTargetInfluences && index < mesh.morphTargetInfluences.length) {
        mesh.morphTargetInfluences[index] = clamped;
      }
    }
    this.requestRender();
  }

  public resetImportedMorphs(): void {
    this.importedMorphBindings.forEach((bindings) => {
      for (const { mesh, index } of bindings) {
        if (mesh.morphTargetInfluences && index < mesh.morphTargetInfluences.length) {
          mesh.morphTargetInfluences[index] = 0;
        }
      }
    });
    this.requestRender();
  }

  public applyImportedPose(pose: PoseId): void {
    this.importedPose = pose;
    const entries = Object.values(this.importedBones);
    if (entries.length === 0) return;

    // Reset all tracked bones back to their imported rest pose first
    for (const entry of entries) {
      if (entry) entry.bone.quaternion.copy(entry.rest);
    }

    const rotateBone = (role: ImportedBoneRole, rx: number, ry: number, rz: number) => {
      const entry = this.importedBones[role];
      if (!entry) return;
      _poseEuler.set(rx, ry, rz, 'XYZ');
      _poseQuat.setFromEuler(_poseEuler);
      entry.bone.quaternion.copy(entry.rest).multiply(_poseQuat);
    };

    switch (pose) {
      case 'tpose':
        rotateBone('leftUpperArm', 0, 0, -0.35);
        rotateBone('rightUpperArm', 0, 0, 0.35);
        break;
      case 'natural':
        rotateBone('leftUpperArm', 0.06, 0, 0.14);
        rotateBone('rightUpperArm', 0.05, 0, -0.14);
        rotateBone('leftForeArm', -0.1, 0, 0);
        rotateBone('rightForeArm', -0.1, 0, 0);
        rotateBone('head', -0.02, 0.04, 0);
        break;
      case 'contrapposto':
        rotateBone('spine', 0, 0.05, -0.04);
        rotateBone('chest', -0.02, -0.04, 0.05);
        rotateBone('head', 0.02, 0.08, -0.03);
        rotateBone('leftUpperArm', 0.08, 0, 0.16);
        rotateBone('rightUpperArm', -0.04, 0, -0.18);
        rotateBone('leftThigh', -0.06, 0, 0.04);
        rotateBone('rightThigh', 0.04, 0, -0.04);
        break;
      case 'portrait':
        rotateBone('chest', 0, 0.12, 0);
        rotateBone('neck', 0, -0.08, 0);
        rotateBone('head', -0.03, -0.12, 0.02);
        rotateBone('leftUpperArm', 0.04, 0, 0.12);
        rotateBone('rightUpperArm', 0.04, 0, -0.12);
        break;
      default:
        // 'apose': leave imported rest pose untouched
        break;
    }

    this.requestRender();
  }

  public clearImportedModel(notify = true): void {
    if (this.importedGroup) {
      this.scene.remove(this.importedGroup);
      this.importedGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.geometry.dispose();
          if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) (mesh as THREE.SkinnedMesh).skeleton.dispose();
          const mat = this.importedOriginalMats.get(mesh) || mesh.material;
          const mats = Array.isArray(mat) ? mat : [mat];
          mats.forEach((m) => {
            if (m !== this.clayMat && m !== this.normalMat) {
              const std = m as THREE.MeshStandardMaterial;
              std.map?.dispose();
              std.normalMap?.dispose();
              std.roughnessMap?.dispose();
              std.metalnessMap?.dispose();
              std.aoMap?.dispose();
              std.emissiveMap?.dispose();
              m.dispose();
            }
          });
        }
      });
      this.importedGroup = null;
    }
    this.importedMorphBindings.clear();
    this.importedBones = {};
    this.importedPose = 'apose';
    if (this.characterGroup) {
      this.characterGroup.visible = true;
    }
    if (notify) {
      this.callbacks.onImportedModelChange?.(null);
      this.requestRender();
    }
  }

  public async exportGlb(): Promise<Blob> {
    const subject = this.getActiveSubject();
    if (!subject) throw new Error('No hay modelo 3D cargado.');

    // Temporarily swap custom onBeforeCompile SSS skin material to a clean portable
    // MeshStandardMaterial so Blender and external glTF viewers preserve the exact 2K maps.
    const swaps: Array<{ mesh: THREE.Mesh; prev: THREE.Material | THREE.Material[]; temp: THREE.MeshStandardMaterial }> = [];
    subject.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh;
      const orig = (mesh.userData.origMat as THREE.Material | undefined) || mesh.material;
      if (!Array.isArray(orig) && orig.userData?.role === 'skin') {
        const phys = orig as THREE.MeshPhysicalMaterial;
        const clean = new THREE.MeshStandardMaterial({
          name: phys.name || 'GhostHuman_Skin_2K',
          color: phys.color ? phys.color.clone() : new THREE.Color(0xffffff),
          map: phys.map || undefined,
          normalMap: phys.normalMap || undefined,
          normalScale: phys.normalScale ? phys.normalScale.clone() : undefined,
          roughnessMap: phys.roughnessMap || undefined,
          roughness: 1.0,
          metalness: 0.0,
        });
        swaps.push({ mesh, prev: mesh.material, temp: clean });
        mesh.material = clean;
      } else if (!Array.isArray(orig) && mesh.userData.exportRole === 'fuzz') {
        // Fuera de la app el rapado es una sola capa con el borde difuminado
        const clean = new THREE.MeshStandardMaterial({
          name: 'GhostHuman_Hair_Buzz',
          color: (orig as THREE.MeshStandardMaterial).color.clone(),
          roughness: 0.8,
          transparent: true,
          vertexColors: true,
        });
        swaps.push({ mesh, prev: mesh.material, temp: clean });
        mesh.material = clean;
      }
    });
    const restoreLayers = this.hideDisplayOnlyLayers(subject);

    try {
      const exporter = new GLTFExporter();
      const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        exporter.parse(
          subject,
          (result) => resolve(result as ArrayBuffer),
          (err) => reject(err),
          { binary: true }
        );
      });
      return new Blob([arrayBuffer], { type: 'model/gltf-binary' });
    } finally {
      restoreLayers();
      for (const s of swaps) {
        s.mesh.material = s.prev;
        s.temp.dispose();
      }
    }
  }

  /** Oculta las capas que solo sirven para dibujar en pantalla; devuelve cómo dejarlo todo igual. */
  private hideDisplayOnlyLayers(subject: THREE.Object3D): () => void {
    const hidden: THREE.Object3D[] = [];
    subject.traverse((child) => {
      if (child.userData.exportRole !== 'skip' || !child.visible) return;
      child.visible = false;
      hidden.push(child);
    });
    return () => hidden.forEach((child) => (child.visible = true));
  }

  public exportObj(): Blob {
    const subject = this.getActiveSubject();
    if (!subject) throw new Error('No hay modelo 3D cargado.');
    const exporter = new OBJExporter();
    const objText = exporter.parse(bakePosedMeshes(subject));
    return new Blob([objText], { type: 'text/plain;charset=utf-8' });
  }

  public capturePng(): Promise<Blob> {
    return new Promise((resolve, reject) => {
      // Synchronously render right before capture because drawing buffer clears each frame
      this.renderFrame();
      this.renderer.domElement.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('No se pudo capturar la imagen PNG.'));
        },
        'image/png',
        1.0
      );
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || !gl.fenceSync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTickTime) / 1000));
      this.lastTickTime = now;
      this.elapsed += dt;

      let needsNext = false;

      if (this.currentSettings.idleAnimation) {
        if (this.characterGroup && !this.importedGroup && this.currentParams) {
          if (this.activeCharacterEngine === 'mpfb2') {
            this.mpfb2Builder.applyIdleBreath(this.elapsed, this.currentParams.pose);
          } else {
            this.builder.applyIdleBreath(this.elapsed, this.currentParams.pose);
          }
          needsNext = true;
        } else if (this.importedGroup && this.importedBones.chest) {
          this.applyImportedPose(this.importedPose);
          const breath = Math.sin(this.elapsed * 1.45);
          _poseEuler.set(breath * 0.014, 0, 0, 'XYZ');
          _poseQuat.setFromEuler(_poseEuler);
          this.importedBones.chest.bone.quaternion.multiply(_poseQuat);
          if (this.importedBones.head) {
            _poseEuler.set(-breath * 0.008, 0, 0, 'XYZ');
            _poseQuat.setFromEuler(_poseEuler);
            this.importedBones.head.bone.quaternion.multiply(_poseQuat);
          }
          needsNext = true;
        }
      }

      if (this.currentSettings.turntable) {
        const subject = this.getActiveSubject();
        if (subject) subject.rotation.y += dt * 0.42;
        needsNext = true;
      }

      if (this.activeCameraGoal) {
        const lambda = 7.5;
        this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.activeCameraGoal.pos.x, lambda, dt);
        this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.activeCameraGoal.pos.y, lambda, dt);
        this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.activeCameraGoal.pos.z, lambda, dt);
        this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, this.activeCameraGoal.look.x, lambda, dt);
        this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, this.activeCameraGoal.look.y, lambda, dt);
        this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, this.activeCameraGoal.look.z, lambda, dt);

        if (
          this.camera.position.distanceTo(this.activeCameraGoal.pos) < 0.008 &&
          this.controls.target.distanceTo(this.activeCameraGoal.look) < 0.008
        ) {
          this.camera.position.copy(this.activeCameraGoal.pos);
          this.controls.target.copy(this.activeCameraGoal.look);
          this.activeCameraGoal = null;
        } else {
          needsNext = true;
        }
      }

      this.controls.update();
      this.renderFrame();

      if (needsNext || this.renderDirty) {
        this.renderDirty = false;
        if (this.isSoftwareGl) this.afterDraw(tick);
        else this.frameId = requestAnimationFrame(tick);
      } else {
        this.frameId = 0;
      }
    };

    if (this.isSoftwareGl) this.afterDraw(tick);
    else this.frameId = requestAnimationFrame(tick);
  }

  public requestRender(): void {
    if (this.disposed) return;
    if (this.currentSettings.idleAnimation || this.currentSettings.turntable || this.activeCameraGoal) {
      if (!this.frameId) {
        this.lastTickTime = performance.now();
        this.startLoop();
      } else {
        this.renderDirty = true;
      }
      return;
    }

    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }

    this.renderBusy = true;
    this.frameId = requestAnimationFrame(() => {
      this.frameId = 0;
      this.renderDirty = false;
      if (this.disposed) return;
      this.controls.update();
      this.renderFrame();
      const done = () => {
        this.renderBusy = false;
        if (this.renderDirty) this.requestRender();
      };
      if (this.isSoftwareGl) this.afterDraw(done);
      else done();
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.retireCharacterGroup();
    this.disposeRetiredCharacters();
    this.clearImportedModel(false);
    this.builder.dispose();
    this.mpfb2Builder.dispose();
    this.clayMat.dispose();
    this.normalMat.dispose();
    this.floorMesh.geometry.dispose();
    (this.floorMesh.material as THREE.Material).dispose();
    this.floorGrid.geometry.dispose();
    const gMats = Array.isArray(this.floorGrid.material)
      ? this.floorGrid.material
      : [this.floorGrid.material];
    gMats.forEach((m) => m.dispose());
    this.contactShadow.geometry.dispose();
    (this.contactShadow.material as THREE.MeshBasicMaterial).map?.dispose();
    (this.contactShadow.material as THREE.Material).dispose();
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
