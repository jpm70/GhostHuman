import React from 'react';
import { Download, FileCode2, Image as ImageIcon, Table2, X } from 'lucide-react';
import {
  CharacterParams,
  StudioTheme,
  computeMeasurements,
  deriveSmplxBetas,
} from '../types/character';
import { exportMeasurementsCsv, exportParamsJson } from '../lib/exporters';

interface ExportModalProps {
  theme: StudioTheme;
  params: CharacterParams;
  hasImportedModel: boolean;
  onClose: () => void;
  onExportGlb: () => void;
  onExportObj: () => void;
  onCapturePng: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  theme,
  params,
  hasImportedModel,
  onClose,
  onExportGlb,
  onExportObj,
  onCapturePng,
}) => {
  const isLight = theme === 'light';
  const measurements = computeMeasurements(params);
  const betas = deriveSmplxBetas(params.body);

  const surface = isLight
    ? 'bg-[#f8f9fb] text-[#111317] border-black/12'
    : 'bg-[#14171d] text-[#f3f4f6] border-white/12';
  const divider = isLight ? 'border-black/10' : 'border-white/10';
  const card = isLight
    ? 'border-black/10 bg-white hover:border-[#3b82f6]/60'
    : 'border-white/10 bg-white/[0.03] hover:border-[#3b82f6]/60';

  const rows = [
    ['Altura total', `${measurements.alturaCm.toFixed(1)} cm`],
    ['Anchura de hombros', `${measurements.hombrosCm.toFixed(1)} cm`],
    ['Contorno de pecho', `${measurements.pechoCm.toFixed(1)} cm`],
    ['Contorno de cintura', `${measurements.cinturaCm.toFixed(1)} cm`],
    ['Contorno de cadera', `${measurements.caderaCm.toFixed(1)} cm`],
    ['Longitud de brazo', `${measurements.brazoCm.toFixed(1)} cm`],
    ['Entrepierna', `${measurements.entrepiernaCm.toFixed(1)} cm`],
    ['Perímetro de cabeza', `${measurements.cabezaCm.toFixed(1)} cm`],
    ['Perímetro de cuello', `${measurements.cuelloCm.toFixed(1)} cm`],
    ['Peso estimado', `${measurements.pesoEstimadoKg.toFixed(1)} kg`],
  ];

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/65"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Exportar personaje y medidas"
        className={`w-full max-w-3xl max-h-[88vh] overflow-y-auto studio-scroll rounded-xl border p-6 space-y-6 ${surface}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`flex items-start justify-between gap-4 pb-4 border-b ${divider}`}>
          <div>
            <h2 className="font-display text-lg font-semibold">
              Exportar modelo y medidas
            </h2>
            <p className="text-xs text-[#9ca3af] mt-1">
              {hasImportedModel
                ? 'Exportación activa para el modelo 3D importado en escena.'
                : `${params.name} · Figura paramétrica compatible con Blender, Unreal y Unity.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="p-1.5 rounded-lg text-[#9ca3af] hover:text-current hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={onExportGlb}
            className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${card}`}
          >
            <Download className="w-4 h-4 text-[#3b82f6] mb-2" />
            <div className="text-sm font-medium">Modelo GLB (Binario)</div>
            <div className="text-xs text-[#9ca3af] mt-1">
              Malla y materiales PBR listos para motores 3D.
            </div>
          </button>

          <button
            type="button"
            onClick={onExportObj}
            className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${card}`}
          >
            <Download className="w-4 h-4 text-[#3b82f6] mb-2" />
            <div className="text-sm font-medium">Malla OBJ</div>
            <div className="text-xs text-[#9ca3af] mt-1">
              Geometría estándar para ZBrush, Maya o Blender.
            </div>
          </button>

          <button
            type="button"
            onClick={onCapturePng}
            className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${card}`}
          >
            <ImageIcon className="w-4 h-4 text-[#3b82f6] mb-2" />
            <div className="text-sm font-medium">Render de estudio PNG</div>
            <div className="text-xs text-[#9ca3af] mt-1">
              Captura exacta del encuadre actual en alta calidad.
            </div>
          </button>

          <button
            type="button"
            onClick={() => exportMeasurementsCsv(params)}
            className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${card}`}
          >
            <Table2 className="w-4 h-4 text-[#3b82f6] mb-2" />
            <div className="text-sm font-medium">Tabla CSV de medidas</div>
            <div className="text-xs text-[#9ca3af] mt-1">
              Medidas antropométricas y coeficientes SMPL-X.
            </div>
          </button>

          <button
            type="button"
            onClick={() => exportParamsJson(params)}
            className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${card}`}
          >
            <FileCode2 className="w-4 h-4 text-[#3b82f6] mb-2" />
            <div className="text-sm font-medium">Parámetros JSON</div>
            <div className="text-xs text-[#9ca3af] mt-1">
              Perfil completo editable e intercambiable con el servidor local.
            </div>
          </button>
        </div>

        {hasImportedModel && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs ${divider} ${
              isLight ? 'bg-black/[0.03] text-[#374151]' : 'bg-white/[0.03] text-[#d1d5db]'
            }`}
          >
            GLB, OBJ y PNG exportarán la malla importada actualmente en el visor. Las medidas y coeficientes SMPL-X inferiores corresponden al perfil paramétrico editable.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
          <div>
            <h3 className="text-xs font-medium text-[#9ca3af] mb-2">
              Medidas estimadas
            </h3>
            <div className={`border rounded-lg overflow-hidden ${divider}`}>
              <table className="w-full text-xs">
                <tbody>
                  {rows.map(([label, val], idx) => (
                    <tr
                      key={label}
                      className={idx !== rows.length - 1 ? `border-b ${divider}` : ''}
                    >
                      <td className="px-3 py-1.5 text-[#9ca3af]">{label}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums font-medium">
                        {val}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-medium text-[#9ca3af] mb-2">
              Vector de forma SMPL-X (betas)
            </h3>
            <div className={`border rounded-lg p-3 grid grid-cols-2 gap-2 ${divider}`}>
              {betas.map((b, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between text-xs font-mono tabular-nums"
                >
                  <span className="text-[#9ca3af]">beta_{i}</span>
                  <span>{b >= 0 ? `+${b.toFixed(3)}` : b.toFixed(3)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
