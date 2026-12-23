import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  BaseArchetype,
  BottomGarment,
  CameraPreset,
  CharacterParams,
  EYE_SWATCHES,
  ExpressionId,
  FabricFinish,
  GARMENT_SWATCHES,
  HAIR_SWATCHES,
  HairStyle,
  LightingPreset,
  PoseId,
  SavedPreset,
  SKIN_SWATCHES,
  ShoesGarment,
  StudioSettings,
  TopGarment,
  ViewMode,
  deriveSmplxBetas,
} from '../types/character';
import type { ImportedModelInfo } from '../three/studioEngine';

type DockTab = 'body' | 'face' | 'hair' | 'clothing' | 'studio' | 'presets';

interface BottomDockProps {
  params: CharacterParams;
  settings: StudioSettings;
  presets: SavedPreset[];
  hasImportedModel: boolean;
  importedInfo: ImportedModelInfo | null;
  onChangeParams: (next: CharacterParams) => void;
  onChangeSettings: (next: StudioSettings) => void;
  onCameraPreset: (preset: CameraPreset) => void;
  onSavePreset: (name: string) => void;
  onLoadPreset: (preset: SavedPreset) => void;
  onDeletePreset: (id: string) => void;
  onRemoveLikeness: () => void;
  onResetCharacter: () => void;
  onClearImportedModel: () => void;
  onChangeImportedMorph: (name: string, value: number) => void;
  onResetImportedMorphs: () => void;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  isLight: boolean;
  onChange: (val: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step = 0.01,
  unit = '',
  isLight,
  onChange,
}) => {
  const display =
    unit === 'cm'
      ? `${value.toFixed(0)} cm`
      : step >= 0.01 && unit === ''
        ? value.toFixed(2)
        : `${value.toFixed(2)}${unit}`;

  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className={isLight ? 'text-[#374151] truncate' : 'text-[#d1d5db] truncate'}>
          {label}
        </span>
        <span
          className={`font-mono tabular-nums text-[11px] shrink-0 ${
            isLight ? 'text-[#6b7280]' : 'text-[#9ca3af]'
          }`}
        >
          {display}
        </span>
      </div>
      <input
        type="range"
        className="studio-slider"
        style={
          {
            '--slider-track': isLight ? 'rgba(17,19,23,0.16)' : 'rgba(255,255,255,0.16)',
            '--slider-thumb-ring': isLight ? '#f4f5f7' : '#13161b',
          } as React.CSSProperties
        }
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
};

interface SwatchPickerProps {
  label: string;
  colors: string[];
  value: string;
  isLight: boolean;
  onChange: (hex: string) => void;
}

const SwatchPicker: React.FC<SwatchPickerProps> = ({
  label,
  colors,
  value,
  isLight,
  onChange,
}) => (
  <div className="flex flex-col gap-1.5">
    <div className="flex items-center justify-between text-xs">
      <span className={isLight ? 'text-[#374151]' : 'text-[#d1d5db]'}>{label}</span>
      <span className="font-mono tabular-nums text-[11px] text-[#9ca3af]">{value}</span>
    </div>
    <div className="flex items-center gap-1.5 flex-wrap">
      {colors.map((hex) => {
        const selected = value.toLowerCase() === hex.toLowerCase();
        return (
          <button
            key={hex}
            type="button"
            aria-label={`${label} ${hex}`}
            onClick={() => onChange(hex)}
            className={`w-6 h-6 rounded-md cursor-pointer transition-transform hover:scale-105 ${
              selected
                ? 'ring-2 ring-[#3b82f6] ring-offset-2 ' +
                  (isLight ? 'ring-offset-[#f4f5f7]' : 'ring-offset-[#13161b]')
                : isLight
                  ? 'border border-black/15'
                  : 'border border-white/15'
            }`}
            style={{ backgroundColor: hex }}
          />
        );
      })}
      <input
        type="color"
        aria-label={`Color personalizado para ${label}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-6 h-6 rounded-md cursor-pointer border-0 bg-transparent p-0"
      />
    </div>
  </div>
);

export const BottomDock: React.FC<BottomDockProps> = ({
  params,
  settings,
  presets,
  hasImportedModel,
  importedInfo,
  onChangeParams,
  onChangeSettings,
  onCameraPreset,
  onSavePreset,
  onLoadPreset,
  onDeletePreset,
  onRemoveLikeness,
  onResetCharacter,
  onClearImportedModel,
  onChangeImportedMorph,
  onResetImportedMorphs,
}) => {
  const [tab, setTab] = useState<DockTab>('body');
  const [presetName, setPresetName] = useState('');
  const [morphFilter, setMorphFilter] = useState('');
  const isLight = settings.theme === 'light';

  const panelClass = isLight
    ? 'bg-[#f4f5f7]/95 border-black/12 text-[#111317]'
    : 'bg-[#13161b]/95 border-white/12 text-[#f3f4f6]';
  const segWrap = isLight ? 'bg-black/6' : 'bg-white/6';
  const segActive = isLight
    ? 'bg-white text-[#111317] shadow-sm'
    : 'bg-[#232833] text-white';
  const segIdle = isLight
    ? 'text-[#4b5563] hover:text-[#111317]'
    : 'text-[#9ca3af] hover:text-[#f3f4f6]';
  const divider = isLight ? 'border-black/10' : 'border-white/10';

  const tabs: { id: DockTab; label: string }[] = [
    { id: 'body', label: 'Cuerpo' },
    { id: 'face', label: 'Rostro' },
    { id: 'hair', label: 'Cabello' },
    { id: 'clothing', label: 'Ropa' },
    { id: 'studio', label: 'Pose y luz' },
    { id: 'presets', label: 'Presets' },
  ];

  const updateBody = <K extends keyof CharacterParams['body']>(
    key: K,
    value: CharacterParams['body'][K]
  ) => {
    const nextBody = { ...params.body, [key]: value };
    onChangeParams({
      ...params,
      body: nextBody,
      smplxBetas: deriveSmplxBetas(nextBody),
    });
  };

  const updateFace = <K extends keyof CharacterParams['face']>(
    key: K,
    value: CharacterParams['face'][K]
  ) => {
    onChangeParams({ ...params, face: { ...params.face, [key]: value } });
  };

  const updateHair = <K extends keyof CharacterParams['hair']>(
    key: K,
    value: CharacterParams['hair'][K]
  ) => {
    onChangeParams({ ...params, hair: { ...params.hair, [key]: value } });
  };

  const updateClothing = <K extends keyof CharacterParams['clothing']>(
    key: K,
    value: CharacterParams['clothing'][K]
  ) => {
    onChangeParams({
      ...params,
      clothing: { ...params.clothing, [key]: value },
    });
  };

  const renderSegButton = <T extends string>(
    label: string,
    val: T,
    current: T,
    onSelect: (v: T) => void
  ) => (
    <button
      key={val}
      type="button"
      onClick={() => onSelect(val)}
      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        current === val ? segActive : segIdle
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(980px,calc(100vw-24px))] pointer-events-none flex flex-col items-center">
      {/* Attached collapse handle */}
      <button
        type="button"
        onClick={() =>
          onChangeSettings({ ...settings, dockOpen: !settings.dockOpen })
        }
        aria-expanded={settings.dockOpen}
        className={`pointer-events-auto flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium border border-b-0 rounded-t-lg transition-colors cursor-pointer ${panelClass}`}
      >
        {settings.dockOpen ? (
          <>
            <ChevronDown className="w-3.5 h-3.5" />
            <span>Ocultar controles (H)</span>
          </>
        ) : (
          <>
            <ChevronUp className="w-3.5 h-3.5" />
            <span>Mostrar controles (H)</span>
          </>
        )}
      </button>

      {/* Main Dock Body */}
      <div
        className={`pointer-events-auto w-full border rounded-xl overflow-hidden transition-all duration-200 ${panelClass} ${
          settings.dockOpen
            ? 'opacity-100 translate-y-0 max-h-[260px]'
            : 'opacity-0 translate-y-4 max-h-0 pointer-events-none border-0'
        }`}
      >
        {/* Tabs Header */}
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2 border-b ${divider} overflow-x-auto studio-scroll`}
        >
          <div className={`flex items-center gap-1 p-1 rounded-lg ${segWrap}`}>
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === t.id ? segActive : segIdle
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Quick camera buttons right in the dock header */}
          <div className="hidden md:flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] text-[#9ca3af] mr-1">Cámara</span>
            {(
              [
                ['full', 'Cuerpo'],
                ['face', 'Rostro'],
                ['profile', 'Perfil'],
                ['back', 'Espalda'],
              ] as [CameraPreset, string][]
            ).map(([cam, label]) => (
              <button
                key={cam}
                type="button"
                onClick={() => onCameraPreset(cam)}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${segIdle} hover:bg-white/5`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Active Tab Controls */}
        <div className="px-4 py-3 overflow-y-auto max-h-[195px] studio-scroll">
          {hasImportedModel && tab !== 'studio' && tab !== 'presets' ? (
            importedInfo && importedInfo.morphTargets.length > 0 ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-medium truncate">
                      Morph Targets ({importedInfo.morphTargets.length})
                    </span>
                    {importedInfo.hasSkeleton && (
                      <span className="text-[11px] text-[#9ca3af] font-mono">
                        · Rig {importedInfo.boneCount} huesos
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {importedInfo.morphTargets.length > 8 && (
                      <input
                        type="text"
                        value={morphFilter}
                        onChange={(e) => setMorphFilter(e.target.value)}
                        placeholder="Filtrar..."
                        aria-label="Filtrar morph targets"
                        className={`w-28 px-2 py-1 text-[11px] rounded-md border bg-transparent focus:outline-none focus:border-[#3b82f6] ${divider}`}
                      />
                    )}
                    <button
                      type="button"
                      onClick={onResetImportedMorphs}
                      className={`flex items-center gap-1 px-2 py-1 text-xs rounded-md transition-colors cursor-pointer ${segIdle}`}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClearImportedModel}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isLight ? 'border-black/15 hover:bg-black/5' : 'border-white/15 hover:bg-white/10'
                      }`}
                    >
                      Volver a figura base
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-4 gap-y-2">
                  {importedInfo.morphTargets
                    .filter((m) =>
                      morphFilter.trim()
                        ? m.name.toLowerCase().includes(morphFilter.trim().toLowerCase())
                        : true
                    )
                    .map((m) => (
                      <SliderRow
                        key={m.name}
                        label={m.name.replace(/[_-]+/g, ' ')}
                        value={m.value}
                        min={0}
                        max={1}
                        step={0.01}
                        isLight={isLight}
                        onChange={(v) => onChangeImportedMorph(m.name, v)}
                      />
                    ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="font-medium">
                    Estás inspeccionando una malla 3D importada
                    {importedInfo?.hasSkeleton
                      ? ` (rig detectado: ${importedInfo.boneCount} huesos)`
                      : ''}
                  </p>
                  <p className="text-xs text-[#9ca3af] mt-0.5">
                    Este archivo no incluye blendshapes/morph targets editables. Para esculpir en vivo una malla real, importa un GLB de MakeHuman/MPFB2 (CC0), ReadyPlayerMe o SMPL-X con morph targets.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClearImportedModel}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isLight ? 'border-black/15 hover:bg-black/5' : 'border-white/15 hover:bg-white/10'
                  }`}
                >
                  Volver a figura editable
                </button>
              </div>
            )
          ) : null}

          {(!hasImportedModel || tab === 'studio' || tab === 'presets') && (
            <>
              {tab === 'body' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[#9ca3af]">Base anatómica</span>
                      <div className={`flex items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['neutral', 'Neutra'],
                            ['masculine', 'Masculina'],
                            ['feminine', 'Femenina'],
                          ] as [BaseArchetype, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, params.body.archetype, (val) =>
                            updateBody('archetype', val)
                          )
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onResetCharacter}
                      className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer ${segIdle}`}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restablecer</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-x-4 gap-y-2.5">
                    <SliderRow label="Altura" value={params.body.heightCm} min={150} max={200} step={1} unit="cm" isLight={isLight} onChange={(v) => updateBody('heightCm', v)} />
                    <SliderRow label="Complexión" value={params.body.build} min={-1} max={1} isLight={isLight} onChange={(v) => updateBody('build', v)} />
                    <SliderRow label="Musculatura" value={params.body.muscle} min={0} max={1} isLight={isLight} onChange={(v) => updateBody('muscle', v)} />
                    <SliderRow label="Hombros" value={params.body.shoulders} min={-1} max={1} isLight={isLight} onChange={(v) => updateBody('shoulders', v)} />
                    <SliderRow label="Pecho" value={params.body.chest} min={-1} max={1} isLight={isLight} onChange={(v) => updateBody('chest', v)} />
                    <SliderRow label="Cintura" value={params.body.waist} min={-1} max={1} isLight={isLight} onChange={(v) => updateBody('waist', v)} />
                    <SliderRow label="Cadera" value={params.body.hips} min={-1} max={1} isLight={isLight} onChange={(v) => updateBody('hips', v)} />
                    <SliderRow label="Brazos" value={params.body.armLength} min={-1} max={1} isLight={isLight} onChange={(v) => updateBody('armLength', v)} />
                    <SliderRow label="Piernas" value={params.body.legLength} min={-1} max={1} isLight={isLight} onChange={(v) => updateBody('legLength', v)} />
                  </div>
                </div>
              )}

              {tab === 'face' && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-[#9ca3af]">Expresión</span>
                      <div className={`flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['neutral', 'Neutra'],
                            ['smile', 'Sonrisa'],
                            ['serious', 'Seria'],
                            ['surprise', 'Sorpresa'],
                          ] as [ExpressionId, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, params.face.expression, (val) =>
                            updateFace('expression', val)
                          )
                        )}
                      </div>
                    </div>
                    {params.likeness && (
                      <button
                        type="button"
                        onClick={onRemoveLikeness}
                        className="text-xs text-[#9ca3af] hover:text-current cursor-pointer"
                      >
                        Quitar la cara de la foto
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-[1fr_240px] gap-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-4 gap-y-2">
                      <SliderRow label="Ancho facial" value={params.face.width} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('width', v)} />
                      <SliderRow label="Mandíbula" value={params.face.jawWidth} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('jawWidth', v)} />
                      <SliderRow label="Mentón" value={params.face.chinLength} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('chinLength', v)} />
                      <SliderRow label="Pómulos" value={params.face.cheekbones} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('cheekbones', v)} />
                      <SliderRow label="Largo nariz" value={params.face.noseLength} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('noseLength', v)} />
                      <SliderRow label="Ancho nariz" value={params.face.noseWidth} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('noseWidth', v)} />
                      <SliderRow label="Labios" value={params.face.lipFullness} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('lipFullness', v)} />
                      <SliderRow label="Orejas" value={params.face.earSize} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('earSize', v)} />
                      <SliderRow label="Tamaño ojos" value={params.face.eyeSize} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('eyeSize', v)} />
                      <SliderRow label="Separación ojos" value={params.face.eyeSpacing} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('eyeSpacing', v)} />
                      <SliderRow label="Grosor cejas" value={params.face.browThickness} min={0} max={1} isLight={isLight} onChange={(v) => updateFace('browThickness', v)} />
                      <SliderRow label="Ángulo cejas" value={params.face.browTilt} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('browTilt', v)} />
                      <SliderRow label="Calidez piel" value={params.face.skinWarmth} min={-1} max={1} isLight={isLight} onChange={(v) => updateFace('skinWarmth', v)} />
                      <SliderRow label="Edad" value={params.face.ageFeel} min={0} max={1} isLight={isLight} onChange={(v) => updateFace('ageFeel', v)} />
                      <SliderRow label="Rugosidad piel" value={params.face.skinRoughness} min={0.32} max={0.78} isLight={isLight} onChange={(v) => updateFace('skinRoughness', v)} />
                      <SliderRow label="Detalle poros" value={params.face.poreDetail} min={0} max={1} isLight={isLight} onChange={(v) => updateFace('poreDetail', v)} />
                    </div>
                    <div className={`space-y-3 md:border-l md:pl-4 ${divider}`}>
                      <SwatchPicker
                        label="Tono de piel"
                        colors={SKIN_SWATCHES}
                        value={params.face.skinTone}
                        isLight={isLight}
                        onChange={(hex) => updateFace('skinTone', hex)}
                      />
                      <SwatchPicker
                        label="Color de iris"
                        colors={EYE_SWATCHES}
                        value={params.face.eyeColor}
                        isLight={isLight}
                        onChange={(hex) => updateFace('eyeColor', hex)}
                      />
                    </div>
                  </div>
                </div>
              )}

              {tab === 'hair' && (
                <div className="grid grid-cols-1 md:grid-cols-[1fr_260px] gap-4 items-start">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-[#9ca3af]">Estilo</span>
                      <div className={`flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['short', 'Corto'],
                            ['medium', 'Melena'],
                            ['bob', 'Bob'],
                            ['ponytail', 'Trenza'],
                            ['updo', 'Recogido'],
                            ['curly', 'Ondulado'],
                            ['buzz', 'Rapado'],
                            ['none', 'Sin pelo'],
                          ] as [HairStyle, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, params.hair.style, (val) =>
                            updateHair('style', val)
                          )
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-4">
                      <SliderRow label="Volumen" value={params.hair.volume} min={0.8} max={1.25} isLight={isLight} onChange={(v) => updateHair('volume', v)} />
                      <SliderRow label="Longitud" value={params.hair.length} min={0.78} max={1.32} isLight={isLight} onChange={(v) => updateHair('length', v)} />
                      <SliderRow label="Rugosidad" value={params.hair.roughness} min={0.25} max={0.85} isLight={isLight} onChange={(v) => updateHair('roughness', v)} />
                    </div>
                  </div>
                  <div className={`md:border-l md:pl-4 ${divider}`}>
                    <SwatchPicker
                      label="Tinte de cabello"
                      colors={HAIR_SWATCHES}
                      value={params.hair.color}
                      isLight={isLight}
                      onChange={(hex) => updateHair('color', hex)}
                    />
                  </div>
                </div>
              )}

              {tab === 'clothing' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">Superior</span>
                      <div className={`flex items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['none', 'No'],
                            ['base', 'Base'],
                            ['tshirt', 'Camiseta'],
                            ['jacket', 'Abrigo'],
                          ] as [TopGarment, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, params.clothing.top, (val) =>
                            updateClothing('top', val)
                          )
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#9ca3af]">Tejido</span>
                      <div className={`flex items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['cotton', 'Algodón'],
                            ['satin', 'Satinado'],
                            ['leather', 'Cuero'],
                          ] as [FabricFinish, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, params.clothing.topFinish, (val) =>
                            updateClothing('topFinish', val)
                          )
                        )}
                      </div>
                    </div>
                    <SwatchPicker label="Color superior" colors={GARMENT_SWATCHES} value={params.clothing.topColor} isLight={isLight} onChange={(c) => updateClothing('topColor', c)} />
                  </div>

                  <div className={`space-y-2.5 md:border-l md:pl-4 ${divider}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">Inferior</span>
                      <div className={`flex items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['none', 'No'],
                            ['base', 'Corto'],
                            ['trousers', 'Pantalón'],
                          ] as [BottomGarment, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, params.clothing.bottom, (val) =>
                            updateClothing('bottom', val)
                          )
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#9ca3af]">Tejido</span>
                      <div className={`flex items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['cotton', 'Algodón'],
                            ['satin', 'Satinado'],
                            ['leather', 'Cuero'],
                          ] as [FabricFinish, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, params.clothing.bottomFinish, (val) =>
                            updateClothing('bottomFinish', val)
                          )
                        )}
                      </div>
                    </div>
                    <SwatchPicker label="Color inferior" colors={GARMENT_SWATCHES} value={params.clothing.bottomColor} isLight={isLight} onChange={(c) => updateClothing('bottomColor', c)} />
                  </div>

                  <div className={`space-y-2.5 md:border-l md:pl-4 ${divider}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">Calzado</span>
                      <div className={`flex items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['none', 'Descalzo'],
                            ['sneakers', 'Tenis'],
                            ['boots', 'Botas'],
                          ] as [ShoesGarment, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, params.clothing.shoes, (val) =>
                            updateClothing('shoes', val)
                          )
                        )}
                      </div>
                    </div>
                    <SwatchPicker label="Color calzado" colors={GARMENT_SWATCHES} value={params.clothing.shoesColor} isLight={isLight} onChange={(c) => updateClothing('shoesColor', c)} />
                  </div>
                </div>
              )}

              {tab === 'studio' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-[#9ca3af]">Pose</span>
                      <div className={`flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['apose', 'A-Pose'],
                            ['tpose', 'T-Pose'],
                            ['natural', 'Natural'],
                            ['contrapposto', 'Contrapposto'],
                            ['portrait', 'Retrato'],
                          ] as [PoseId, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, params.pose, (val) =>
                            onChangeParams({ ...params, pose: val })
                          )
                        )}
                      </div>
                    </div>
                    {hasImportedModel && !importedInfo?.hasSkeleton && (
                      <p className="text-[11px] text-[#9ca3af]">
                        Esta malla importada no tiene esqueleto; las poses se aplicarán si cargas un GLB con rig.
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-[#9ca3af]">Iluminación</span>
                      <div className={`flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['neutral', 'Neutra'],
                            ['editorial', 'Editorial'],
                            ['technical', 'Técnica'],
                            ['silhouette', 'Silueta'],
                          ] as [LightingPreset, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, settings.lighting, (val) =>
                            onChangeSettings({ ...settings, lighting: val })
                          )
                        )}
                      </div>
                    </div>
                  </div>

                  <div className={`space-y-2.5 md:border-l md:pl-4 ${divider}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-[#9ca3af]">Modo de vista</span>
                      <div className={`flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg ${segWrap}`}>
                        {(
                          [
                            ['pbr', 'PBR'],
                            ['clay', 'Arcilla'],
                            ['wireframe', 'Malla'],
                            ['normal', 'Normales'],
                          ] as [ViewMode, string][]
                        ).map(([v, l]) =>
                          renderSegButton(l, v, settings.viewMode, (val) =>
                            onChangeSettings({ ...settings, viewMode: val })
                          )
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSettings({
                            ...settings,
                            theme: isLight ? 'dark' : 'light',
                          })
                        }
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          isLight ? 'border-black/15 hover:bg-black/5' : 'border-white/15 hover:bg-white/10'
                        }`}
                      >
                        Fondo: {isLight ? 'Claro' : 'Oscuro'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSettings({
                            ...settings,
                            idleAnimation: !settings.idleAnimation,
                          })
                        }
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          settings.idleAnimation
                            ? 'border-[#3b82f6] text-[#3b82f6]'
                            : isLight
                              ? 'border-black/15'
                              : 'border-white/15'
                        }`}
                      >
                        Respiración: {settings.idleAnimation ? 'Sí' : 'No'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSettings({
                            ...settings,
                            turntable: !settings.turntable,
                          })
                        }
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          settings.turntable
                            ? 'border-[#3b82f6] text-[#3b82f6]'
                            : isLight
                              ? 'border-black/15'
                              : 'border-white/15'
                        }`}
                      >
                        Giro 360°: {settings.turntable ? 'Sí' : 'No'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSettings({
                            ...settings,
                            meshEngine:
                              settings.meshEngine === 'mpfb2' ? 'procedural' : 'mpfb2',
                          })
                        }
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          settings.meshEngine === 'mpfb2'
                            ? 'border-[#3b82f6] text-[#3b82f6]'
                            : isLight
                              ? 'border-black/15'
                              : 'border-white/15'
                        }`}
                      >
                        Malla: {settings.meshEngine === 'mpfb2' ? 'MPFB2 2K' : 'Procedural'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeSettings({
                            ...settings,
                            showFloorGrid: !settings.showFloorGrid,
                          })
                        }
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          settings.showFloorGrid
                            ? 'border-[#3b82f6] text-[#3b82f6]'
                            : isLight
                              ? 'border-black/15'
                              : 'border-white/15'
                        }`}
                      >
                        Rejilla: {settings.showFloorGrid ? 'Sí' : 'No'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onCameraPreset('full')}
                        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                          isLight ? 'border-black/15 hover:bg-black/5' : 'border-white/15 hover:bg-white/10'
                        }`}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Centrar cámara</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {tab === 'presets' && (
                <div className="space-y-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = presetName.trim() || params.name || 'Nuevo preset';
                      onSavePreset(clean);
                      setPresetName('');
                    }}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <input
                      type="text"
                      value={presetName}
                      onChange={(e) => setPresetName(e.target.value)}
                      placeholder="Nombre del personaje para guardar..."
                      className={`flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border bg-transparent focus:outline-none focus:border-[#3b82f6] ${divider}`}
                    />
                    <button
                      type="submit"
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#3b82f6] hover:bg-[#2563eb] rounded-lg transition-colors cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>Guardar preset local</span>
                    </button>
                  </form>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {presets.map((p) => (
                      <div
                        key={p.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${divider} ${
                          isLight ? 'bg-white/60' : 'bg-white/[0.03]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onLoadPreset(p)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="font-medium truncate">{p.name}</div>
                          <div className="text-[11px] text-[#9ca3af] font-mono tabular-nums">
                            {p.params.body.heightCm} cm · {p.updatedAt}
                          </div>
                        </button>
                        {p.updatedAt !== 'Base' && (
                          <button
                            type="button"
                            aria-label={`Eliminar ${p.name}`}
                            onClick={() => onDeletePreset(p.id)}
                            className="p-1 text-[#9ca3af] hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
