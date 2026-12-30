import React, { useEffect, useRef } from 'react';
import { DigBrushSize, FoodKind, HeatingPadMode, OverlayMode, ToolMode } from '../../sim/types';
import { TOOL_META } from './toolMeta';

const FOOD_OPTIONS: Array<{ id: FoodKind; label: string; dot: string }> = [
  { id: 'honeydew', label: 'Honeydew', dot: 'bg-amber-400' },
  { id: 'seed', label: 'Seeds', dot: 'bg-yellow-500' },
  { id: 'protein', label: 'Protein', dot: 'bg-rose-400' },
  { id: 'leaf', label: 'Leaf', dot: 'bg-emerald-400' },
];

const SHORTCUT_ITEMS: Array<{ keyLabel: string; action: string }> = [
  { keyLabel: 'Space', action: 'Pause / Resume' },
  { keyLabel: '1–4', action: 'Tools' },
  { keyLabel: 'P', action: 'Trails' },
  { keyLabel: 'M', action: 'Humidity' },
  { keyLabel: 'R', action: 'Red Lab' },
  { keyLabel: 'L', action: 'Pins' },
  { keyLabel: 'X', action: 'X-Ray' },
  { keyLabel: '?', action: 'Help' },
  { keyLabel: 'Shift+Drag / Right-Drag / Two-Finger', action: 'Orbit 3D' },
];

interface LabToolbarProps {
  activeTool: ToolMode;
  digBrush: DigBrushSize;
  foodKind: FoodKind;
  overlayMode: OverlayMode;
  showChamberLabels: boolean;
  redLightMode: boolean;
  heatingPad: HeatingPadMode;
  audioEnabled: boolean;
  helpOpen: boolean;
  onSelectTool: (tool: ToolMode) => void;
  onSelectDigBrush: (brush: DigBrushSize) => void;
  onSelectFoodKind: (kind: FoodKind) => void;
  onToggleOverlay: (overlay: OverlayMode) => void;
  onToggleChamberLabels: () => void;
  onToggleRedLight: () => void;
  onTapGlass: () => void;
  onCycleHeatingPad: () => void;
  onToggleAudio: () => void;
  onGlobalMist: () => void;
  onToggleHelp: () => void;
  onCloseHelp: () => void;
}

export const LabToolbar: React.FC<LabToolbarProps> = ({
  activeTool,
  digBrush,
  foodKind,
  overlayMode,
  showChamberLabels,
  redLightMode,
  heatingPad,
  audioEnabled,
  helpOpen,
  onSelectTool,
  onSelectDigBrush,
  onSelectFoodKind,
  onToggleOverlay,
  onToggleChamberLabels,
  onToggleRedLight,
  onTapGlass,
  onCycleHeatingPad,
  onToggleAudio,
  onGlobalMist,
  onToggleHelp,
  onCloseHelp,
}) => {
  const toolbarRef = useRef<HTMLDivElement>(null);

  // Roving tabindex fallback for vertical role="toolbar" when native focusgroup is unsupported
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || 'focusGroup' in HTMLElement.prototype) return;

    const getItems = () => Array.from(bar.querySelectorAll<HTMLButtonElement>('button'));
    const items = getItems();
    items.forEach((b, i) => {
      b.tabIndex = i === 0 ? 0 : -1;
    });

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLButtonElement;
      const list = getItems();
      if (list.includes(target)) {
        list.forEach((b) => {
          b.tabIndex = b === target ? 0 : -1;
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const list = getItems();
      const idx = list.indexOf(document.activeElement as HTMLButtonElement);
      if (idx === -1) return;
      let nextIdx = -1;
      if (e.key === 'ArrowDown') nextIdx = (idx + 1) % list.length;
      else if (e.key === 'ArrowUp') nextIdx = (idx - 1 + list.length) % list.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = list.length - 1;
      if (nextIdx !== -1) {
        e.preventDefault();
        list[nextIdx].focus();
      }
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <aside className="absolute left-3.5 top-1/2 -translate-y-1/2 z-20 flex items-center gap-2">
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-orientation="vertical"
        aria-label="Formicarium tools and overlays"
        {...({ focusgroup: 'toolbar wrap block' } as Record<string, string>)}
        className="max-h-[calc(100vh-5.5rem)] overflow-y-auto lab-scroller bg-obsidian-900/90 backdrop-blur-md border border-white/15 rounded-xl p-1.5 flex flex-col gap-1 shadow-2xl"
      >
        <div role="group" aria-label="Interaction tools" className="flex flex-col gap-1">
          {(['dig', 'feed', 'mist', 'inspect'] as ToolMode[]).map((tool, idx) => {
            const active = activeTool === tool;
            return (
              <button
                key={tool}
                type="button"
                aria-pressed={active}
                title={`${TOOL_META[tool].label} (${idx + 1})`}
                onClick={() => onSelectTool(tool)}
                className={`min-w-[54px] min-h-[46px] px-1.5 py-1.5 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active
                    ? 'bg-amber-500 text-obsidian-950 font-semibold shadow-sm'
                    : 'text-stone-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  {TOOL_META[tool].icon}
                </span>
                <span className="font-label text-[10px] leading-none">{TOOL_META[tool].label}</span>
              </button>
            );
          })}
        </div>

        <span
          role="separator"
          aria-orientation="horizontal"
          className="w-full h-px border-t border-white/15 my-0.5"
        />

        <div role="group" aria-label="Scientific overlays" className="flex flex-col gap-1">
          <button
            type="button"
            aria-pressed={overlayMode === 'pheromones'}
            title="Pheromone Trails (P) — Amber=Food, Cyan=Home, Crimson=Alarm"
            onClick={() => onToggleOverlay('pheromones')}
            className={`min-w-[54px] min-h-[44px] px-1.5 py-1.5 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
              overlayMode === 'pheromones'
                ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                : 'text-stone-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
              route
            </span>
            <span className="font-label text-[10px] leading-none">Trails</span>
          </button>

          <button
            type="button"
            aria-pressed={overlayMode === 'moisture'}
            title="Subsurface Moisture Heatmap (M)"
            onClick={() => onToggleOverlay('moisture')}
            className={`min-w-[54px] min-h-[44px] px-1.5 py-1.5 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
              overlayMode === 'moisture'
                ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/50'
                : 'text-stone-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
              water
            </span>
            <span className="font-label text-[10px] leading-none">Humid</span>
          </button>

          <button
            type="button"
            aria-pressed={showChamberLabels}
            title="Toggle 3D Chamber Depth Labels (L)"
            onClick={onToggleChamberLabels}
            className={`min-w-[54px] min-h-[44px] px-1.5 py-1.5 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
              showChamberLabels
                ? 'bg-white/15 text-stone-100 border border-white/25'
                : 'text-stone-400 hover:bg-white/10 hover:text-stone-200'
            }`}
          >
            <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
              label
            </span>
            <span className="font-label text-[10px] leading-none">Pins</span>
          </button>

          <button
            type="button"
            aria-pressed={redLightMode}
            title="Red-Spectrum Entomology Observation Lamp (R)"
            onClick={onToggleRedLight}
            className={`min-w-[54px] min-h-[44px] px-1.5 py-1.5 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
              redLightMode
                ? 'bg-rose-600/40 text-rose-100 border border-rose-400/60'
                : 'text-stone-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="material-symbols-outlined text-[19px]" aria-hidden="true">
              nightlight
            </span>
            <span className="font-label text-[10px] leading-none">Red Lab</span>
          </button>
        </div>

        <span
          role="separator"
          aria-orientation="horizontal"
          className="w-full h-px border-t border-white/15 my-0.5"
        />

        <div role="group" aria-label="Laboratory instruments" className="flex flex-col gap-1">
          <button
            type="button"
            title="Tap Glass — Test soldier alarm response"
            onClick={onTapGlass}
            className="min-w-[54px] min-h-[42px] px-1.5 py-1 rounded-lg flex flex-col items-center justify-center gap-0.5 text-stone-300 hover:bg-rose-500/20 hover:text-rose-200 transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              vibration
            </span>
            <span className="font-label text-[10px] leading-none">Tap</span>
          </button>

          <button
            type="button"
            aria-pressed={heatingPad !== 'off'}
            title={`Lab Heating Pad Thermostat: ${heatingPad === 'off' ? 'Off' : `Warming ${heatingPad} wall`}`}
            onClick={onCycleHeatingPad}
            className={`min-w-[54px] min-h-[42px] px-1.5 py-1 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
              heatingPad !== 'off'
                ? 'bg-orange-500/25 text-orange-200 border border-orange-400/50'
                : 'text-stone-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              local_fire_department
            </span>
            <span className="font-label text-[10px] leading-none">
              {heatingPad === 'off' ? 'Heat' : heatingPad === 'left' ? 'Heat L' : 'Heat R'}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={audioEnabled}
            title={audioEnabled ? 'Mute Lab Foley Audio' : 'Enable Procedural Lab Foley Audio'}
            onClick={onToggleAudio}
            className={`min-w-[54px] min-h-[42px] px-1.5 py-1 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
              audioEnabled
                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/45'
                : 'text-stone-400 hover:bg-white/10 hover:text-stone-200'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              {audioEnabled ? 'volume_up' : 'volume_off'}
            </span>
            <span className="font-label text-[10px] leading-none">
              {audioEnabled ? 'Sound' : 'Muted'}
            </span>
          </button>
        </div>

        <span
          role="separator"
          aria-orientation="horizontal"
          className="w-full h-px border-t border-white/15 my-0.5"
        />

        <button
          type="button"
          aria-expanded={helpOpen}
          aria-controls="lab-shortcuts-popover"
          aria-label="Keyboard shortcuts and controls"
          title="Keyboard shortcuts & controls (?)"
          onClick={onToggleHelp}
          className={`min-w-[54px] min-h-[36px] px-1.5 py-1 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
            helpOpen
              ? 'bg-amber-500 text-obsidian-950 font-semibold'
              : 'text-stone-300 hover:bg-white/10 hover:text-white'
          }`}
        >
          <span className="font-mono text-[13px] font-bold leading-none" aria-hidden="true">
            ?
          </span>
          <span className="font-label text-[10px] leading-none">Help</span>
        </button>
      </div>

      {/* Keyboard & Controls Help Popover */}
      {helpOpen && (
        <section
          id="lab-shortcuts-popover"
          aria-label="Keyboard shortcuts and controls"
          className="w-64 max-w-[calc(100vw-6rem)] bg-obsidian-950/95 backdrop-blur-md border border-white/15 rounded-xl p-3 shadow-2xl flex flex-col gap-2"
        >
          <header className="flex items-center justify-between pb-1.5 border-b border-white/10">
            <h2 className="font-title text-[12px] font-bold text-stone-100">
              Keyboard &amp; Controls
            </h2>
            <button
              type="button"
              onClick={onCloseHelp}
              aria-label="Close shortcuts legend"
              className="text-stone-400 hover:text-stone-100 p-0.5 rounded transition-colors"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                close
              </span>
            </button>
          </header>
          <ul className="flex flex-col gap-1.5 text-[11px]">
            {SHORTCUT_ITEMS.map((item) => (
              <li key={item.keyLabel} className="flex items-center justify-between gap-2">
                <kbd className="px-1.5 py-0.5 rounded bg-white/10 border border-white/15 font-mono text-[10px] text-amber-300">
                  {item.keyLabel}
                </kbd>
                <span className="text-stone-300 text-right shrink-0">{item.action}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Contextual Sub-Options Flyout Pill for Dig / Feed / Mist */}
      {activeTool === 'dig' && (
        <div className="bg-obsidian-900/90 backdrop-blur-md border border-white/15 rounded-lg p-1.5 flex flex-col gap-1 shadow-xl">
          <span className="px-1.5 text-[10px] font-mono uppercase tracking-wider text-stone-400">
            Brush
          </span>
          {(['tunnel', 'chamber', 'fill'] as DigBrushSize[]).map((b) => (
            <button
              key={b}
              type="button"
              aria-pressed={digBrush === b}
              onClick={() => onSelectDigBrush(b)}
              className={`px-2.5 py-1 rounded text-[11px] font-label text-left transition-colors whitespace-nowrap ${
                digBrush === b
                  ? b === 'fill'
                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                    : 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                  : 'text-stone-300 hover:bg-white/10'
              }`}
            >
              {b === 'tunnel' ? 'Fine Tunnel' : b === 'chamber' ? 'Vault Chamber' : 'Fill / Pack Soil'}
            </button>
          ))}
        </div>
      )}

      {activeTool === 'feed' && (
        <div className="bg-obsidian-900/90 backdrop-blur-md border border-white/15 rounded-lg p-1.5 flex flex-col gap-1 shadow-xl">
          <span className="px-1.5 text-[10px] font-mono uppercase tracking-wider text-stone-400">
            Nutrient
          </span>
          {FOOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={foodKind === opt.id}
              onClick={() => onSelectFoodKind(opt.id)}
              className={`px-2.5 py-1 rounded text-[11px] font-label flex items-center gap-1.5 transition-colors ${
                foodKind === opt.id
                  ? 'bg-amber-500/25 text-amber-100 border border-amber-400/40'
                  : 'text-stone-300 hover:bg-white/10'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${opt.dot}`} />
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {activeTool === 'mist' && (
        <div className="bg-obsidian-900/90 backdrop-blur-md border border-white/15 rounded-lg p-1.5 flex flex-col gap-1 shadow-xl">
          <button
            type="button"
            onClick={onGlobalMist}
            className="px-2.5 py-1.5 rounded text-[11px] font-label bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 transition-colors whitespace-nowrap"
          >
            Mist Entire Tank
          </button>
        </div>
      )}
    </aside>
  );
};
