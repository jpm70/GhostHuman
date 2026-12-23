import React, { useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Eye,
  Play,
  Server,
  Trash2,
  UserRound,
  Upload,
  X,
} from 'lucide-react';
import {
  PhotoSlotData,
  PhotoSlotId,
  StudioSettings,
  StudioTheme,
} from '../types/character';
import {
  CompanionHealth,
  CompanionJobStatus,
  resizeImageFileFor8Gb,
} from '../lib/companionBundle';

import type { PersonalizeProgress } from '../photo/personalize';

interface PhotosModalProps {
  theme: StudioTheme;
  photos: PhotoSlotData[];
  settings: StudioSettings;
  companionUrl: string;
  health: CompanionHealth | null;
  jobStatus: CompanionJobStatus | null;
  isSubmitting: boolean;
  photoProgress: PersonalizeProgress | null;
  onPersonalize: () => void;
  onUpdatePhoto: (id: PhotoSlotId, patch: Partial<PhotoSlotData>) => void;
  onChangeSettings: (next: StudioSettings) => void;
  onOpenCompanion: () => void;
  onStartReconstruction: () => void;
  onClose: () => void;
}

export const PhotosModal: React.FC<PhotosModalProps> = ({
  theme,
  photos,
  settings,
  companionUrl,
  health,
  jobStatus,
  isSubmitting,
  photoProgress,
  onPersonalize,
  onUpdatePhoto,
  onChangeSettings,
  onOpenCompanion,
  onStartReconstruction,
  onClose,
}) => {
  const isLight = theme === 'light';
  const [maxDim, setMaxDim] = useState<1024 | 1536>(1024);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const surface = isLight
    ? 'bg-[#f8f9fb] text-[#111317] border-black/12'
    : 'bg-[#14171d] text-[#f3f4f6] border-white/12';
  const divider = isLight ? 'border-black/10' : 'border-white/10';
  const slotCard = isLight
    ? 'bg-white border-black/10'
    : 'bg-white/[0.03] border-white/10';

  const uploadedCount = photos.filter((p) => Boolean(p.dataUrl)).length;
  const usableCount = photos.filter((p) => p.file && p.id !== 'body_side').length;
  const busy = photoProgress !== null;
  const hasReferencePhoto = photos.some(
    (p) => (p.id === 'body_front' || p.id === 'face_front') && p.dataUrl
  );

  const handleFile = async (slotId: PhotoSlotId, file: File) => {
    setErrorMsg(null);
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Selecciona un archivo de imagen válido (JPG, PNG o WebP).');
      return;
    }
    try {
      const resized = await resizeImageFileFor8Gb(file, maxDim);
      onUpdatePhoto(slotId, {
        dataUrl: resized.dataUrl,
        file,
        fileName: file.name,
        width: resized.width,
        height: resized.height,
        sizeKB: resized.sizeKB,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo procesar la fotografía.'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/65"
      onClick={busy ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tu figura a partir de fotos"
        className={`w-full max-w-4xl max-h-[90vh] overflow-y-auto studio-scroll rounded-xl border p-6 space-y-5 ${surface}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`flex items-start justify-between gap-4 pb-4 border-b ${divider}`}>
          <div>
            <h2 className="font-display text-lg font-semibold">
              Tu figura a partir de fotos
            </h2>
            <p className="text-xs text-[#9ca3af] mt-1">
              Basta con el rostro frontal o con una de cuerpo entero; con el de tres cuartos mejora el perfil, y con el de cuerpo se ajustan proporciones y colores de la ropa. Las fotos se procesan en este navegador y no salen del equipo. Después puedes seguir cambiando rostro, pelo y ropa.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Cerrar ventana"
            className="disabled:opacity-40 p-1.5 rounded-lg text-[#9ca3af] hover:text-current hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Optimization & Reference controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-[#9ca3af]">Tamaño para el servidor local</span>
            <div className={`flex items-center gap-0.5 p-0.5 rounded-lg ${isLight ? 'bg-black/6' : 'bg-white/6'}`}>
              {([1024, 1536] as const).map((dim) => (
                <button
                  key={dim}
                  type="button"
                  onClick={() => setMaxDim(dim)}
                  className={`px-2.5 py-1 rounded-md font-mono tabular-nums cursor-pointer transition-colors ${
                    maxDim === dim
                      ? isLight
                        ? 'bg-white text-[#111317] shadow-sm'
                        : 'bg-[#232833] text-white'
                      : 'text-[#9ca3af]'
                  }`}
                >
                  {dim} px
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[#9ca3af] font-mono tabular-nums">
              {uploadedCount} de {photos.length} fotos listas
            </span>
            {hasReferencePhoto && (
              <button
                type="button"
                onClick={() => {
                  onChangeSettings({
                    ...settings,
                    referenceVisible: !settings.referenceVisible,
                  });
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                  settings.referenceVisible
                    ? 'border-[#3b82f6] text-[#3b82f6]'
                    : divider
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>
                  {settings.referenceVisible
                    ? 'Ocultar referencia en visor'
                    : 'Mostrar referencia en visor'}
                </span>
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="px-3.5 py-2.5 rounded-lg border border-red-500/35 bg-red-500/10 text-xs text-red-300">
            {errorMsg}
          </div>
        )}

        {/* Casillas de fotos */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {photos.map((slot) => (
            <div
              key={slot.id}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) handleFile(slot.id, file);
              }}
              className={`flex flex-col rounded-xl border overflow-hidden ${slotCard}`}
            >
              <div className="relative aspect-[3/4] flex items-center justify-center bg-black/20 overflow-hidden">
                {slot.dataUrl ? (
                  <>
                    <img
                      src={slot.dataUrl}
                      alt={slot.label}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      aria-label={`Quitar ${slot.label}`}
                      onClick={() =>
                        onUpdatePhoto(slot.id, {
                          dataUrl: null,
                          file: null,
                          fileName: null,
                          width: 0,
                          height: 0,
                          sizeKB: 0,
                        })
                      }
                      className="absolute top-2 right-2 p-1.5 rounded-md bg-black/70 text-white hover:bg-red-600 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => inputRefs.current[slot.id]?.click()}
                    className="flex flex-col items-center gap-2 p-4 text-center text-[#9ca3af] hover:text-current transition-colors cursor-pointer w-full h-full justify-center"
                  >
                    <Camera className="w-5 h-5" />
                    <span className="text-[11px]">Subir o arrastrar</span>
                  </button>
                )}
              </div>

              <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-1 text-xs font-medium">
                    <span className="truncate">{slot.label}</span>
                    {slot.required && !slot.dataUrl && (
                      <span className="text-[10px] text-[#3b82f6] shrink-0">
                        Base
                      </span>
                    )}
                    {slot.dataUrl && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-[#9ca3af] leading-snug mt-0.5">
                    {slot.dataUrl
                      ? `${slot.width}×${slot.height} · ${slot.sizeKB} KB`
                      : slot.hint}
                  </p>
                </div>

                <input
                  ref={(el) => {
                    inputRefs.current[slot.id] = el;
                  }}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFile(slot.id, file);
                    e.target.value = '';
                  }}
                />
                {slot.dataUrl && (
                  <button
                    type="button"
                    onClick={() => inputRefs.current[slot.id]?.click()}
                    className={`w-full mt-1.5 flex items-center justify-center gap-1 py-1 text-[11px] rounded-md border ${divider} hover:bg-white/10 cursor-pointer`}
                  >
                    <Upload className="w-3 h-3" />
                    <span>Cambiar</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {photoProgress && (
          <div className={`p-3.5 rounded-xl border ${divider} space-y-2`} role="status">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="font-medium">{photoProgress.stage}</span>
              <span className="font-mono tabular-nums text-[#9ca3af]">{Math.round(photoProgress.progress)}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full transition-all duration-300 bg-[#3b82f6]"
                style={{ width: `${Math.max(4, photoProgress.progress)}%` }}
              />
            </div>
          </div>
        )}

        {/* Job progress if running or completed */}
        {jobStatus && (
          <div className={`p-3.5 rounded-xl border ${divider} space-y-2`}>
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="font-medium">{jobStatus.stage}</span>
              <span className="font-mono tabular-nums text-[#9ca3af]">
                {jobStatus.progress}%
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  jobStatus.status === 'failed' ? 'bg-red-500' : 'bg-[#3b82f6]'
                }`}
                style={{ width: `${Math.max(4, jobStatus.progress)}%` }}
              />
            </div>
            {jobStatus.error && (
              <p className="text-xs text-red-400">{jobStatus.error}</p>
            )}
          </div>
        )}

        {/* Footer actions */}
        <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t ${divider}`}>
          <div className="flex items-center gap-2 text-xs">
            <Server className="w-4 h-4 text-[#9ca3af]" />
            <span className="text-[#9ca3af]">
              {health?.online
                ? `Conectado: ${health.gpuName || 'GPU local'}`
                : 'Servidor local sin conectar'}
            </span>
            <button
              type="button"
              onClick={onOpenCompanion}
              className="text-[#3b82f6] hover:underline font-medium cursor-pointer ml-1"
            >
              Configurar servidor
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className={`disabled:opacity-45 px-4 py-2 text-xs font-medium rounded-lg border ${divider} hover:bg-white/10 cursor-pointer`}
            >
              Cerrar
            </button>
            <button
              type="button"
              disabled={uploadedCount === 0 || isSubmitting || busy}
              onClick={onStartReconstruction}
              className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium border ${divider} hover:bg-white/10 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer`}
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                {isSubmitting ? 'Procesando en GPU local...' : 'Usar el servidor local'}
              </span>
            </button>
            <button
              type="button"
              disabled={usableCount === 0 || busy}
              onClick={onPersonalize}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer"
            >
              <UserRound className="w-3.5 h-3.5" />
              <span>{busy ? 'Aplicando...' : 'Aplicar a mi figura'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
