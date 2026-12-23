import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  Server,
  X,
} from 'lucide-react';
import { StudioTheme } from '../types/character';
import {
  COMPANION_MICA_RUNNER_PY,
  COMPANION_README_MD,
  COMPANION_REQUIREMENTS_TXT,
  COMPANION_SERVER_PY,
  COMPANION_TEXTURE_BAKER_PY,
  CompanionHealth,
  downloadCompanionBundleZip,
} from '../lib/companionBundle';

interface CompanionModalProps {
  theme: StudioTheme;
  companionUrl: string;
  health: CompanionHealth | null;
  checking: boolean;
  onChangeUrl: (url: string) => void;
  onTestConnection: () => void;
  onClose: () => void;
}

type CodeTab = 'readme' | 'server' | 'mica' | 'baker' | 'requirements';

export const CompanionModal: React.FC<CompanionModalProps> = ({
  theme,
  companionUrl,
  health,
  checking,
  onChangeUrl,
  onTestConnection,
  onClose,
}) => {
  const isLight = theme === 'light';
  const [codeTab, setCodeTab] = useState<CodeTab>('readme');
  const [copied, setCopied] = useState(false);

  const surface = isLight
    ? 'bg-[#f8f9fb] text-[#111317] border-black/12'
    : 'bg-[#14171d] text-[#f3f4f6] border-white/12';
  const divider = isLight ? 'border-black/10' : 'border-white/10';
  const box = isLight
    ? 'bg-white border-black/10'
    : 'bg-white/[0.03] border-white/10';

  const currentCode =
    codeTab === 'server'
      ? COMPANION_SERVER_PY
      : codeTab === 'mica'
        ? COMPANION_MICA_RUNNER_PY
        : codeTab === 'baker'
          ? COMPANION_TEXTURE_BAKER_PY
          : codeTab === 'requirements'
            ? COMPANION_REQUIREMENTS_TXT
            : COMPANION_README_MD;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/65"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Servidor local SMPL-X y MICA"
        className={`w-full max-w-4xl max-h-[90vh] overflow-y-auto studio-scroll rounded-xl border p-6 space-y-5 ${surface}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`flex items-start justify-between gap-4 pb-4 border-b ${divider}`}>
          <div>
            <h2 className="font-display text-lg font-semibold">
              Servidor local SMPL-X + MICA (RTX 5070 · 8 GB)
            </h2>
            <p className="text-xs text-[#9ca3af] mt-1">
              Ejecuta la reconstrucción facial y corporal en tu propia GPU sin usar APIs externas. Las cuatro etapas corren de forma secuencial liberando memoria CUDA entre cada fase.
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

        {/* Connection row */}
        <div className={`p-4 rounded-xl border space-y-3 ${box}`}>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <Server className="w-4 h-4 text-[#9ca3af] shrink-0" />
              <input
                type="url"
                value={companionUrl}
                onChange={(e) => onChangeUrl(e.target.value)}
                aria-label="URL del servidor local"
                placeholder="http://127.0.0.1:8765"
                className={`flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-lg border bg-transparent focus:outline-none focus:border-[#3b82f6] ${divider}`}
              />
            </div>
            <button
              type="button"
              disabled={checking}
              onClick={onTestConnection}
              className="flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-white/15 hover:bg-white/10 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Comprobando...' : 'Probar conexión'}</span>
            </button>
            <button
              type="button"
              onClick={() => downloadCompanionBundleZip()}
              className="flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#3b82f6] hover:bg-[#2563eb] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Descargar paquete .zip</span>
            </button>
          </div>

          {health && (
            <div className="text-xs pt-2 border-t border-white/10 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className={health.online ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                {health.online ? 'Conectado' : 'Sin conexión'}
              </span>
              {health.online && health.gpuName && (
                <span className="font-mono tabular-nums text-[#9ca3af]">
                  {health.gpuName} ({health.vramFreeGb}/{health.vramTotalGb} GB libres)
                </span>
              )}
              {health.online && (
                <span className="text-[#9ca3af]">
                  SMPL-X: {health.smplxReady ? 'Listo' : 'Faltan pesos'} · MICA: {health.micaReady ? 'Listo' : 'Faltan pesos'}
                </span>
              )}
              {health.message && (
                <span className="text-[#9ca3af] w-full mt-0.5">{health.message}</span>
              )}
            </div>
          )}
        </div>

        {/* Sequential 8 GB VRAM pipeline overview */}
        <div>
          <h3 className="text-xs font-medium text-[#9ca3af] mb-2">
            Presupuesto secuencial para portátil de 8 GB VRAM
          </h3>
          <div className={`border rounded-xl overflow-hidden ${divider}`}>
            <table className="w-full text-xs">
              <thead>
                <tr className={`border-b ${divider} text-left text-[#9ca3af]`}>
                  <th className="px-3.5 py-2 font-medium">Etapa</th>
                  <th className="px-3.5 py-2 font-medium">Motor local</th>
                  <th className="px-3.5 py-2 font-medium">Precisión</th>
                  <th className="px-3.5 py-2 font-medium text-right">VRAM estimada</th>
                </tr>
              </thead>
              <tbody>
                <tr className={`border-b ${divider}`}>
                  <td className="px-3.5 py-2">1. Proporciones 2D</td>
                  <td className="px-3.5 py-2 text-[#9ca3af]">MediaPipe Pose (opcional)</td>
                  <td className="px-3.5 py-2 font-mono">CPU</td>
                  <td className="px-3.5 py-2 text-right font-mono tabular-nums">~0.0 GB</td>
                </tr>
                <tr className={`border-b ${divider}`}>
                  <td className="px-3.5 py-2">2. Reconstrucción facial</td>
                  <td className="px-3.5 py-2 text-[#9ca3af]">MICA sobre FLAME2020 (malla aparte)</td>
                  <td className="px-3.5 py-2 font-mono">fp32</td>
                  <td className="px-3.5 py-2 text-right font-mono tabular-nums">~2.6 GB</td>
                </tr>
                <tr className={`border-b ${divider}`}>
                  <td className="px-3.5 py-2">3. Ajuste corporal</td>
                  <td className="px-3.5 py-2 text-[#9ca3af]">SMPL-X (PyTorch betas fit)</td>
                  <td className="px-3.5 py-2 font-mono">fp32</td>
                  <td className="px-3.5 py-2 text-right font-mono tabular-nums">~1.5 GB</td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2">4. Color y exportación</td>
                  <td className="px-3.5 py-2 text-[#9ca3af]">texture_baker + Trimesh → GLB</td>
                  <td className="px-3.5 py-2 font-mono">CPU</td>
                  <td className="px-3.5 py-2 text-right font-mono tabular-nums">~0.0 GB</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-[#9ca3af] mt-2">
            Los pesos de SMPL-X (smpl-x.is.tue.mpg.de), FLAME2020 (flame.is.tue.mpg.de) y MICA (github.com/Zielon/MICA) requieren registro gratuito en sus portales oficiales; el paquete .zip incluye las rutas exactas.
          </p>
        </div>

        {/* Code preview */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className={`flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg ${isLight ? 'bg-black/6' : 'bg-white/6'}`}>
              {(
                [
                  ['readme', 'README_RTX5070_8GB.md'],
                  ['server', 'companion_server.py'],
                  ['mica', 'mica_runner.py'],
                  ['baker', 'texture_baker.py'],
                  ['requirements', 'requirements.txt'],
                ] as [CodeTab, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCodeTab(id)}
                  className={`px-2.5 py-1 text-xs rounded-md font-mono transition-colors cursor-pointer ${
                    codeTab === id
                      ? isLight
                        ? 'bg-white text-[#111317] shadow-sm'
                        : 'bg-[#232833] text-white'
                      : 'text-[#9ca3af]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border ${divider} hover:bg-white/10 cursor-pointer`}
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copiado' : 'Copiar'}</span>
            </button>
          </div>
          <pre
            className={`p-4 rounded-xl border text-[11px] font-mono leading-relaxed overflow-x-auto max-h-56 studio-scroll ${
              isLight ? 'bg-white border-black/10 text-[#1f2937]' : 'bg-[#0d0f13] border-white/10 text-[#d1d5db]'
            }`}
          >
            {currentCode}
          </pre>
        </div>
      </div>
    </div>
  );
};
