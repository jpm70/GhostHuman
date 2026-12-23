import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, RotateCcw, X } from 'lucide-react';
import {
  CameraPreset,
  CharacterParams,
  DEFAULT_CHARACTER,
  DEFAULT_STUDIO_SETTINGS,
  PHOTO_SLOT_TEMPLATES,
  PhotoSlotData,
  PhotoSlotId,
  SavedPreset,
  StudioSettings,
  loadCompanionUrl,
  loadCurrentCharacter,
  loadSavedPresets,
  persistCompanionUrl,
  persistCurrentCharacter,
  persistSavedPresets,
} from './types/character';
import { ImportedModelInfo, StudioEngine } from './three/studioEngine';
import {
  CompanionHealth,
  CompanionJobStatus,
  pingCompanionServer,
  pollJobStatus,
  submitReconstructionJob,
} from './lib/companionBundle';
import { downloadBlob, slugifyName } from './lib/exporters';
import { personalize, type PersonalizeProgress } from './photo/personalize';
import { loadSkin, pruneSkins, saveSkin } from './photo/skinStore';
import { ActiveModal, TopBar } from './components/TopBar';
import { BottomDock } from './components/BottomDock';
import { PhotosModal } from './components/PhotosModal';
import { CompanionModal } from './components/CompanionModal';
import { ExportModal } from './components/ExportModal';

/** Campos donde se escribe texto; los deslizadores y selectores de color no cuentan. */
function isTextField(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA' || el.isContentEditable) return true;
  return (
    el.tagName === 'INPUT' &&
    !['range', 'color', 'file', 'checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type)
  );
}

function makeInitialPhotos(): PhotoSlotData[] {
  return PHOTO_SLOT_TEMPLATES.map((t) => ({
    ...t,
    dataUrl: null,
    file: null,
    fileName: null,
    width: 0,
    height: 0,
    sizeKB: 0,
  }));
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<StudioEngine | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const didMountParamsRef = useRef(false);
  const photoBusyRef = useRef(false);
  const didMountSettingsRef = useRef(false);

  const [params, setParams] = useState<CharacterParams>(() => loadCurrentCharacter());
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_STUDIO_SETTINGS);
  const [presets, setPresets] = useState<SavedPreset[]>(() => loadSavedPresets());
  const [activeModal, setActiveModal] = useState<ActiveModal>('none');
  const [photos, setPhotos] = useState<PhotoSlotData[]>(() => makeInitialPhotos());

  const [companionUrl, setCompanionUrl] = useState<string>(() => loadCompanionUrl());
  const [health, setHealth] = useState<CompanionHealth | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [jobStatus, setJobStatus] = useState<CompanionJobStatus | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [photoProgress, setPhotoProgress] = useState<PersonalizeProgress | null>(null);

  const [importedInfo, setImportedInfo] = useState<ImportedModelInfo | null>(null);
  const [mpfb2Status, setMpfb2Status] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [contextLost, setContextLost] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), Math.max(3800, text.length * 60));
  }, []);

  // Mount Three.js studio engine once in isolated container
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const engine = new StudioEngine(el, params, settings, {
      onContextLost: () => setContextLost(true),
      onContextRestored: () => setContextLost(false),
      onImportedModelChange: (info) => setImportedInfo(info),
      onMeshEngineStatus: (status, msg) => {
        setMpfb2Status(status);
        if (status === 'ready' && msg) showToast(msg);
        if (status === 'fallback' && msg) showToast(msg, 'error');
      },
    });
    engineRef.current = engine;

    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      engine.dispose();
      engineRef.current = null;
    };
    // Intentionally initialize WebGL engine once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync character parameter updates to Three.js and localStorage (skip initial redundant mount rebuild)
  useEffect(() => {
    persistCurrentCharacter(params);
    if (!didMountParamsRef.current) {
      didMountParamsRef.current = true;
      return;
    }
    engineRef.current?.updateCharacter(params);
  }, [params]);

  // La piel de las fotos se guarda aparte: se recupera al abrir la app o al cargar un preset
  const likenessId = params.likeness?.id;
  useEffect(() => {
    const engine = engineRef.current;
    if (!likenessId || mpfb2Status !== 'ready' || !engine || engine.figure.hasPhotoSkin(likenessId)) return;
    let cancelled = false;
    loadSkin(likenessId)
      .then((skin) => {
        if (!skin || cancelled || engineRef.current !== engine) return;
        engine.figure.setPhotoSkin(likenessId, skin);
        engine.updateCharacter(paramsRef.current);
      })
      .catch(() => showToast('No se pudo recuperar la piel de la foto; se usa la del estudio.', 'error'));
    return () => {
      cancelled = true;
    };
  }, [likenessId, mpfb2Status, showToast]);

  // Sync studio settings to Three.js (skip redundant initial call)
  useEffect(() => {
    if (!didMountSettingsRef.current) {
      didMountSettingsRef.current = true;
      return;
    }
    engineRef.current?.applySettings(settings);
  }, [settings]);

  // Persist companion URL
  useEffect(() => {
    persistCompanionUrl(companionUrl);
  }, [companionUrl]);

  // Keyboard shortcuts: H toggle dock, 1-4 camera presets, Escape close modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeModal !== 'none') {
        if (photoBusyRef.current) return;
        setActiveModal('none');
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTextField(e.target as HTMLElement | null)) {
        return;
      }

      if (e.key.toLowerCase() === 'h' && activeModal === 'none') {
        setSettings((prev) => ({ ...prev, dockOpen: !prev.dockOpen }));
      } else if (activeModal === 'none') {
        if (e.key === '1') engineRef.current?.setCameraPreset('full');
        if (e.key === '2') engineRef.current?.setCameraPreset('face');
        if (e.key === '3') engineRef.current?.setCameraPreset('profile');
        if (e.key === '4') engineRef.current?.setCameraPreset('back');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModal]);

  const handleImportFile = useCallback(
    async (file: File) => {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      if (ext === 'json') {
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          const candidate = parsed.character || parsed;
          if (!candidate.body || !candidate.face) {
            throw new Error('El JSON no contiene parámetros de personaje válidos.');
          }
          setParams({
            ...DEFAULT_CHARACTER,
            ...candidate,
            body: { ...DEFAULT_CHARACTER.body, ...candidate.body },
            face: { ...DEFAULT_CHARACTER.face, ...candidate.face },
            hair: { ...DEFAULT_CHARACTER.hair, ...(candidate.hair || {}) },
            clothing: { ...DEFAULT_CHARACTER.clothing, ...(candidate.clothing || {}) },
          });
          engineRef.current?.clearImportedModel();
          showToast(`Parámetros cargados desde ${file.name}`);
        } catch (err) {
          showToast(
            err instanceof Error ? err.message : 'No se pudo leer el JSON.',
            'error'
          );
        }
        return;
      }

      try {
        const info = await engineRef.current?.loadModelFromFile(file);
        if (info) {
          const extras: string[] = [];
          if (info.morphTargets.length > 0) extras.push(`${info.morphTargets.length} morphs`);
          if (info.hasSkeleton) extras.push(`${info.boneCount} huesos`);
          const suffix = extras.length > 0 ? ` · ${extras.join(', ')}` : '';
          showToast(`Modelo importado: ${info.name} (${info.triangles.toLocaleString()} tris${suffix})`);
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Error importando el archivo 3D.',
          'error'
        );
      }
    },
    [showToast]
  );

  const handleTestConnection = useCallback(async () => {
    setCheckingHealth(true);
    const result = await pingCompanionServer(companionUrl);
    setHealth(result);
    setCheckingHealth(false);
    if (result.online) {
      showToast(`Servidor conectado: ${result.gpuName || 'GPU local'}`);
    } else {
      showToast(result.message || 'No se pudo conectar al servidor local.', 'error');
    }
  }, [companionUrl, showToast]);

  const handlePersonalize = async () => {
    const engine = engineRef.current;
    if (!engine || photoBusyRef.current) return;
    if (!engine.figureReady) {
      showToast('Las fotos se aplican sobre la figura MPFB2, que aún no está cargada.', 'error');
      return;
    }
    photoBusyRef.current = true;
    setPhotoProgress({ stage: 'Preparando el reconocimiento', progress: 0 });
    try {
      const files = Object.fromEntries(photos.filter((p) => p.file).map((p) => [p.id, p.file!]));
      const result = await personalize(engine, params, files, setPhotoProgress);
      let saved = true;
      if (result.skin && result.params.likeness) {
        const { id } = result.params.likeness;
        engine.figure.setPhotoSkin(id, result.skin);
        try {
          await saveSkin(id, result.skin);
          await pruneSkins(new Set([id, ...presets.flatMap((p) => p.params.likeness?.id ?? [])]));
        } catch {
          saved = false;
        }
      }
      engine.clearImportedModel();
      setParams(result.params);
      engine.setCameraPreset(result.skin ? 'face' : 'full');
      setActiveModal('none');
      const notes = saved ? result.notes : [...result.notes, 'La piel no se ha podido guardar: se perderá al cerrar.'];
      showToast(notes.length ? notes.join(' ') : 'Tu figura ya tiene la cara y los colores de las fotos.');
    } catch (err) {
      engine.updateCharacter(params);
      showToast(err instanceof Error ? err.message : 'No se pudieron aplicar las fotos.', 'error');
    } finally {
      photoBusyRef.current = false;
      setPhotoProgress(null);
    }
  };

  const handleRemoveLikeness = () => {
    setParams((prev) => ({ ...prev, likeness: null }));
    showToast('Cara de la foto quitada. El cuerpo y los colores se mantienen.');
  };

  const handleStartReconstruction = useCallback(async () => {
    const activePhotos = photos.filter((p) => Boolean(p.dataUrl));
    if (activePhotos.length === 0) {
      showToast('Sube al menos una fotografía antes de reconstruir.', 'error');
      return;
    }

    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setIsSubmitting(true);
    try {
      const check = await pingCompanionServer(companionUrl);
      setHealth(check);
      if (!check.online) {
        setIsSubmitting(false);
        showToast(
          'Inicia primero el servidor local en tu RTX 5070 (pestaña Servidor local).',
          'error'
        );
        return;
      }

      const started = await submitReconstructionJob(
        companionUrl,
        activePhotos,
        params.body.archetype
      );
      setJobStatus(started);

      const poll = async () => {
        try {
          const st = await pollJobStatus(companionUrl, started.id);
          setJobStatus(st);
          if (st.status === 'completed' && st.modelUrl) {
            setIsSubmitting(false);
            const cleanUrl = companionUrl.replace(/\/+$/, '');
            await engineRef.current?.loadModelFromUrl(
              `${cleanUrl}${st.modelUrl}`,
              `smplx-mica-${started.id}.glb`
            );
            showToast('Reconstrucción corporal SMPL-X cargada en el visor 3D.');
            setActiveModal('none');
          } else if (st.status === 'failed') {
            setIsSubmitting(false);
            showToast(st.error || 'La reconstrucción local falló.', 'error');
          } else {
            pollTimerRef.current = window.setTimeout(poll, 1200);
          }
        } catch (err) {
          setIsSubmitting(false);
          showToast(
            err instanceof Error ? err.message : 'Se perdió la conexión con el trabajo.',
            'error'
          );
        }
      };

      pollTimerRef.current = window.setTimeout(poll, 900);
    } catch (err) {
      setIsSubmitting(false);
      showToast(
        err instanceof Error ? err.message : 'Error enviando fotografías al servidor.',
        'error'
      );
    }
  }, [companionUrl, params.body.archetype, photos, showToast]);

  const handleSavePreset = (name: string) => {
    const newPreset: SavedPreset = {
      id: `custom-${Date.now()}`,
      name,
      updatedAt: new Date().toLocaleDateString('es-ES', {
        day: '2-digit',
        month: 'short',
      }),
      params: { ...params, name },
    };
    const next = [newPreset, ...presets];
    setPresets(next);
    persistSavedPresets(next);
    showToast(`Preset guardado: ${name}`);
  };

  const handleDeletePreset = (id: string) => {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    persistSavedPresets(next);
  };

  const handleExportGlb = async () => {
    try {
      const blob = await engineRef.current?.exportGlb();
      if (blob) {
        downloadBlob(blob, `${slugifyName(params.name)}.glb`);
        showToast('Modelo GLB exportado.');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo exportar GLB.',
        'error'
      );
    }
  };

  const handleExportObj = () => {
    try {
      const blob = engineRef.current?.exportObj();
      if (blob) {
        downloadBlob(blob, `${slugifyName(params.name)}.obj`);
        showToast('Malla OBJ exportada.');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo exportar OBJ.',
        'error'
      );
    }
  };

  const handleCapturePng = async () => {
    try {
      const blob = await engineRef.current?.capturePng();
      if (blob) {
        downloadBlob(blob, `${slugifyName(params.name)}-studio.png`);
        showToast('Render PNG capturado.');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo capturar la imagen.',
        'error'
      );
    }
  };

  const referencePhoto =
    photos.find((p) => p.id === 'body_front' && p.dataUrl) ||
    photos.find((p) => p.id === 'face_front' && p.dataUrl) ||
    null;

  const isLight = settings.theme === 'light';

  return (
    <div
      className={`relative w-full h-full overflow-hidden select-none ${
        isLight ? 'bg-[#e6e8ec] text-[#111317]' : 'bg-[#111317] text-[#f3f4f6]'
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        // En la ventana de fotos, cada casilla gestiona su propio arrastre
        if (activeModal !== 'photos' && !isDraggingFile) setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        // relatedTarget es null al salir de la ventana y un hijo al moverse por dentro
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        if (activeModal === 'photos') return;
        const file = e.dataTransfer.files?.[0];
        if (file) handleImportFile(file);
      }}
    >
      {/* Hidden 3D / JSON import input */}
      <input
        ref={importInputRef}
        type="file"
        accept=".glb,.gltf,.obj,.ply,.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleImportFile(file);
          e.target.value = '';
        }}
      />

      {/* Top Navigation Bar (Strict 3-zone contract) */}
      <TopBar
        theme={settings.theme}
        activeModal={activeModal}
        onSelectSection={setActiveModal}
        onTriggerImport={() => importInputRef.current?.click()}
      />

      {/* Isolated WebGL Viewport Container */}
      <div
        ref={mountRef}
        className="absolute inset-0 w-full h-full"
        aria-label="Visor 3D del personaje"
      />

      {/* Optional Reference Photo Overlay in Studio */}
      {settings.referenceVisible && referencePhoto?.dataUrl && (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center pt-14 pb-24">
          <img
            src={referencePhoto.dataUrl}
            alt="Referencia fotográfica"
            className="max-h-full max-w-[46vw] object-contain"
            style={{ opacity: settings.referenceOpacity }}
          />
        </div>
      )}

      {/* Quiet Spec / Imported Mesh Info Strip (Top-Left beneath header, unboxed) */}
      <div className="fixed top-[68px] left-6 z-10 flex flex-col gap-1 pointer-events-none">
        <div
          className={`flex items-center gap-2 text-xs ${
            isLight ? 'text-[#4b5563]' : 'text-[#9ca3af]'
          }`}
        >
          <span className="font-medium text-current">
            {importedInfo ? importedInfo.name : params.name}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {importedInfo
              ? `${importedInfo.triangles.toLocaleString()} tris`
              : `${params.body.heightCm} cm`}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {importedInfo
              ? 'GLB importado'
              : settings.meshEngine === 'mpfb2' && mpfb2Status === 'ready'
                ? 'MPFB2 CC0 · 2K'
                : settings.meshEngine === 'mpfb2' && mpfb2Status === 'loading'
                  ? 'Cargando MPFB2...'
                  : 'Base procedural'}
          </span>
        </div>

        {/* Minimal reference opacity control only when a reference is toggled on */}
        {settings.referenceVisible && referencePhoto?.dataUrl && (
          <div
            className={`pointer-events-auto mt-1 flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs w-56 ${
              isLight
                ? 'bg-[#f4f5f7]/95 border-black/10'
                : 'bg-[#13161b]/95 border-white/10'
            }`}
          >
            <button
              type="button"
              onClick={() =>
                setSettings((s) => ({ ...s, referenceVisible: false }))
              }
              aria-label="Ocultar foto de referencia"
              className="text-[#9ca3af] hover:text-current cursor-pointer"
            >
              {settings.referenceVisible ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
            </button>
            <input
              type="range"
              min={0.1}
              max={0.85}
              step={0.05}
              value={settings.referenceOpacity}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  referenceOpacity: parseFloat(e.target.value),
                }))
              }
              className="studio-slider flex-1"
            />
            <span className="font-mono tabular-nums text-[10px] text-[#9ca3af]">
              {Math.round(settings.referenceOpacity * 100)}%
            </span>
          </div>
        )}
      </div>

      {/* Unified Collapsible Bottom Control Dock */}
      <BottomDock
        params={params}
        settings={settings}
        presets={presets}
        hasImportedModel={Boolean(importedInfo)}
        importedInfo={importedInfo}
        onChangeParams={setParams}
        onChangeSettings={setSettings}
        onCameraPreset={(p: CameraPreset) => engineRef.current?.setCameraPreset(p)}
        onSavePreset={handleSavePreset}
        onLoadPreset={(p) => {
          setParams(p.params);
          engineRef.current?.clearImportedModel();
          showToast(`Cargado: ${p.name}`);
        }}
        onDeletePreset={handleDeletePreset}
        onRemoveLikeness={handleRemoveLikeness}
        onResetCharacter={() => {
          setParams(DEFAULT_CHARACTER);
          engineRef.current?.clearImportedModel();
          showToast('Figura restablecida a valores base.');
        }}
        onClearImportedModel={() => {
          engineRef.current?.clearImportedModel();
          showToast('Mostrando figura paramétrica editable.');
        }}
        onChangeImportedMorph={(name, value) => {
          engineRef.current?.setImportedMorphValue(name, value);
          setImportedInfo((prev) =>
            prev
              ? {
                  ...prev,
                  morphTargets: prev.morphTargets.map((m) =>
                    m.name === name ? { ...m, value } : m
                  ),
                }
              : prev
          );
        }}
        onResetImportedMorphs={() => {
          engineRef.current?.resetImportedMorphs();
          setImportedInfo((prev) =>
            prev
              ? {
                  ...prev,
                  morphTargets: prev.morphTargets.map((m) => ({ ...m, value: 0 })),
                }
              : prev
          );
          showToast('Morph targets restablecidos.');
        }}
      />

      {/* Modals for Multi-Photo, Local Companion Server, and Export */}
      {activeModal === 'photos' && (
        <PhotosModal
          theme={settings.theme}
          photos={photos}
          settings={settings}
          companionUrl={companionUrl}
          health={health}
          jobStatus={jobStatus}
          isSubmitting={isSubmitting}
          photoProgress={photoProgress}
          onPersonalize={handlePersonalize}
          onUpdatePhoto={(id: PhotoSlotId, patch: Partial<PhotoSlotData>) => {
            const next = photos.map((slot) =>
              slot.id === id ? { ...slot, ...patch } : slot
            );
            setPhotos(next);
            const stillHasRef = next.some(
              (s) => (s.id === 'body_front' || s.id === 'face_front') && s.dataUrl
            );
            if (!stillHasRef && settings.referenceVisible) {
              setSettings((s) => ({ ...s, referenceVisible: false }));
            }
          }}
          onChangeSettings={setSettings}
          onOpenCompanion={() => setActiveModal('companion')}
          onStartReconstruction={handleStartReconstruction}
          onClose={() => setActiveModal('none')}
        />
      )}

      {activeModal === 'companion' && (
        <CompanionModal
          theme={settings.theme}
          companionUrl={companionUrl}
          health={health}
          checking={checkingHealth}
          onChangeUrl={setCompanionUrl}
          onTestConnection={handleTestConnection}
          onClose={() => setActiveModal('none')}
        />
      )}

      {activeModal === 'export' && (
        <ExportModal
          theme={settings.theme}
          params={params}
          hasImportedModel={Boolean(importedInfo)}
          onClose={() => setActiveModal('none')}
          onExportGlb={handleExportGlb}
          onExportObj={handleExportObj}
          onCapturePng={handleCapturePng}
        />
      )}

      {/* Drag & Drop 3D Overlay */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 pointer-events-none">
          <div className="px-8 py-6 rounded-xl border-2 border-dashed border-[#3b82f6] bg-[#14171d] text-center">
            <p className="font-display text-base font-semibold">
              Suelta un archivo 3D o JSON
            </p>
            <p className="text-xs text-[#9ca3af] mt-1">
              Compatible con .glb, .gltf, .obj, .ply y parámetros .json
            </p>
          </div>
        </div>
      )}

      {/* WebGL Context Lost Recovery */}
      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111317]/95 p-6">
          <div className="max-w-sm w-full rounded-xl border border-white/15 bg-[#161920] p-6 text-center space-y-3">
            <p className="font-display text-base font-semibold">
              Se perdió el contexto gráfico WebGL
            </p>
            <p className="text-xs text-[#9ca3af]">
              El navegador suspendió temporalmente la GPU. Recarga la vista para reanudar el estudio 3D.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#3b82f6] rounded-lg cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Recargar estudio</span>
            </button>
          </div>
        </div>
      )}

      {/* Toast Notifications */}
      {toast && (
        <div
          role="status"
          className={`fixed top-[68px] right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-lg border text-xs shadow-lg ${
            toast.tone === 'error'
              ? 'bg-[#2a1618] border-red-500/40 text-red-200'
              : isLight
                ? 'bg-white border-black/12 text-[#111317]'
                : 'bg-[#1a1e26] border-white/12 text-[#f3f4f6]'
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Cerrar notificación"
            className="text-[#9ca3af] hover:text-current cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
