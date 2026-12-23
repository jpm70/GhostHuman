import React, { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { StudioTheme } from '../types/character';

export type ActiveModal = 'none' | 'photos' | 'companion' | 'export';

interface TopBarProps {
  theme: StudioTheme;
  activeModal: ActiveModal;
  onSelectSection: (section: ActiveModal) => void;
  onTriggerImport: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  theme,
  activeModal,
  onSelectSection,
  onTriggerImport,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const isLight = theme === 'light';
  const surface = isLight
    ? 'bg-[#f4f5f7]/95 border-black/10 text-[#111317]'
    : 'bg-[#12151b]/95 border-white/10 text-[#f3f4f6]';
  const navInactive = isLight
    ? 'text-[#4b5563] hover:text-[#111317]'
    : 'text-[#9ca3af] hover:text-[#f3f4f6]';
  const navActive = isLight
    ? 'text-[#111317] border-b border-[#3b82f6]'
    : 'text-[#f3f4f6] border-b border-[#3b82f6]';

  const items: { id: ActiveModal; label: string }[] = [
    { id: 'none', label: 'Estudio' },
    { id: 'photos', label: 'Fotos' },
    { id: 'companion', label: 'Servidor local' },
    { id: 'export', label: 'Exportar' },
  ];

  const handleSelect = (id: ActiveModal) => {
    setMenuOpen(false);
    onSelectSection(id);
  };

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-30 flex items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 h-14 border-b ${surface}`}
    >
      {/* Zone 1: Single text element wordmark */}
      <button
        type="button"
        onClick={() => handleSelect('none')}
        className="font-display text-base font-bold tracking-tight whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#3b82f6] focus-visible:outline-offset-4"
      >
        GhostHuman
      </button>

      {/* Zone 2: 4 concise single-line text nav links (desktop) */}
      <nav
        aria-label="Navegación principal"
        className="hidden sm:flex items-center gap-6 text-sm font-medium"
      >
        {items.map((item) => {
          const active = activeModal === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#3b82f6] focus-visible:outline-offset-4 ${
                active ? navActive : navInactive
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: 1 primary action (+ compact mobile menu toggle on < sm) */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onTriggerImport}
          className="px-4 py-2 text-xs font-medium text-white bg-[#3b82f6] hover:bg-[#2563eb] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
        >
          Importar 3D
        </button>
        <button
          type="button"
          aria-label="Abrir menú de navegación"
          onClick={() => setMenuOpen((o) => !o)}
          className={`sm:hidden p-2 rounded-lg border cursor-pointer ${
            isLight ? 'border-black/10' : 'border-white/10'
          }`}
        >
          {menuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
        </button>
      </div>

      {menuOpen && (
        <div
          className={`sm:hidden absolute top-14 left-0 right-0 border-b px-4 py-2 flex flex-col gap-1 ${surface}`}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`text-left px-3 py-2 text-sm rounded-md cursor-pointer ${
                activeModal === item.id
                  ? 'text-[#3b82f6] font-medium'
                  : navInactive
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </header>
  );
};
