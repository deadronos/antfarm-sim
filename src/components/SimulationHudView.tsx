import React, { useEffect, useRef, useState } from 'react';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { SPECIES_MAP } from '../sim/config';
import {
  AntTask,
  CameraPreset,
  ColonySnapshot,
  DigBrushSize,
  FoodKind,
  OverlayMode,
  SimSpeed,
  ToolMode,
} from '../sim/types';
import { Terrarium3D } from './Terrarium3D';

interface SimulationHudViewProps {
  engine: AntColonyEngine;
  snapshot: ColonySnapshot;
  speed: SimSpeed;
  onChangeSpeed: (s: SimSpeed) => void;
  onOpenSetup: () => void;
  onOpenDashboard: () => void;
  onForceRefresh: () => void;
}

const TOOL_META: Record<ToolMode, { label: string; icon: string; hint: string }> = {
  dig: {
    label: 'Sculpt',
    icon: 'construction',
    hint: 'Click or drag soil to carve tunnels & chambers · Right-drag to orbit 3D',
  },
  feed: {
    label: 'Feed',
    icon: 'water_drop',
    hint: 'Click surface or chambers to place food · Workers recruit via pheromones',
  },
  mist: {
    label: 'Mist',
    icon: 'humidity_percentage',
    hint: 'Click to spray moisture onto topsoil · Dampens & stabilizes sandy arches',
  },
  inspect: {
    label: 'Inspect',
    icon: 'biotech',
    hint: 'Click near any ant to track specimen & unlock Macro Follow camera',
  },
};

const FOOD_OPTIONS: Array<{ id: FoodKind; label: string; dot: string }> = [
  { id: 'honeydew', label: 'Honeydew', dot: 'bg-amber-400' },
  { id: 'seed', label: 'Seeds', dot: 'bg-yellow-500' },
  { id: 'protein', label: 'Protein', dot: 'bg-rose-400' },
  { id: 'leaf', label: 'Leaf', dot: 'bg-emerald-400' },
];

function formatTask(task: AntTask): { text: string; badgeClass: string } {
  switch (task) {
    case 'foraging':
      return { text: 'Foraging', badgeClass: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30' };
    case 'returning_food':
      return { text: 'Hauling Food', badgeClass: 'text-amber-300 bg-amber-500/15 border-amber-400/30' };
    case 'digging':
      return { text: 'Excavating', badgeClass: 'text-orange-300 bg-orange-500/15 border-orange-400/30' };
    case 'carrying_soil':
      return { text: 'Mound Building', badgeClass: 'text-orange-200 bg-orange-500/15 border-orange-400/30' };
    case 'tending_brood':
      return { text: 'Brood Care', badgeClass: 'text-sky-300 bg-sky-500/15 border-sky-400/30' };
    case 'carrying_brood':
      return { text: 'Relocating Brood', badgeClass: 'text-violet-300 bg-violet-500/15 border-violet-400/30' };
    case 'tending_fungus':
      return { text: 'Fungus Farm', badgeClass: 'text-lime-300 bg-lime-500/15 border-lime-400/30' };
    case 'trophallaxis':
      return { text: 'Trophallaxis', badgeClass: 'text-amber-200 bg-amber-500/25 border-amber-300/50' };
    case 'alarm_response':
      return { text: 'Alarm Defense', badgeClass: 'text-rose-300 bg-rose-500/20 border-rose-400/40' };
    case 'patrolling':
      return { text: 'Patrolling', badgeClass: 'text-indigo-300 bg-indigo-500/15 border-indigo-400/30' };
    case 'laying_eggs':
      return { text: 'Egg Laying', badgeClass: 'text-emerald-200 bg-emerald-500/20 border-emerald-400/40' };
    default:
      return { text: 'Resting', badgeClass: 'text-stone-300 bg-white/5 border-white/10' };
  }
}

export const SimulationHudView: React.FC<SimulationHudViewProps> = ({
  engine,
  snapshot,
  speed,
  onChangeSpeed,
  onOpenSetup,
  onOpenDashboard,
  onForceRefresh,
}) => {
  const [activeTool, setActiveTool] = useState<ToolMode>('dig');
  const [digBrush, setDigBrush] = useState<DigBrushSize>('tunnel');
  const [foodKind, setFoodKind] = useState<FoodKind>(() => SPECIES_MAP[snapshot.speciesId].preferredFood);
  const [prevSpeciesId, setPrevSpeciesId] = useState(snapshot.speciesId);
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('none');
  const [redLightMode, setRedLightMode] = useState(false);
  const [showChamberLabels, setShowChamberLabels] = useState(true);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('diorama');
  const [cameraPresetNonce, setCameraPresetNonce] = useState(0);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const toolbarRef = useRef<HTMLDivElement>(null);

  // Sync preferred food when switching species
  if (prevSpeciesId !== snapshot.speciesId) {
    setPrevSpeciesId(snapshot.speciesId);
    setFoodKind(SPECIES_MAP[snapshot.speciesId].preferredFood);
  }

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

  const species = SPECIES_MAP[snapshot.speciesId];
  const specimen = snapshot.selectedAnt;
  const specimenDepth = specimen ? engine.gridYToDepthCm(specimen.y) : 14.0;
  const taskMeta = specimen ? formatTask(specimen.task) : formatTask('foraging');
  const specimenTitle = specimen
    ? specimen.caste === 'queen'
      ? 'Royal Queen'
      : specimen.caste === 'major'
        ? `Soldier #${specimen.id}`
        : `Worker #${specimen.id}`
    : 'Worker #142';

  const selectPreset = (preset: CameraPreset) => {
    setCameraPreset(preset);
    setCameraPresetNonce((n) => n + 1);
  };

  const toggleOverlay = (target: OverlayMode) => {
    setOverlayMode((prev) => (prev === target ? 'none' : target));
  };

  const handleGlobalMist = () => {
    engine.mistAt();
    setAnnouncement(`Terrarium misted. Humidity ${snapshot.moisturePct}%.`);
    onForceRefresh();
  };

  const healthDot =
    snapshot.healthStatus === 'Thriving'
      ? 'bg-emerald-400'
      : snapshot.healthStatus === 'Alert'
        ? 'bg-rose-400 animate-pulse'
        : 'bg-amber-400';

  return (
    <div className="h-screen flex flex-col relative overflow-hidden bg-obsidian-950 text-stone-100">
      {/* Live region for screen-reader toolbar action announcements */}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {/* Compact Top Telemetry Bar (< 8% viewport height) */}
      <header className="relative z-30 w-full h-12 bg-obsidian-900/95 backdrop-blur-md border-b border-white/10 px-4 py-1.5 flex items-center justify-between gap-3">
        {/* Left: Brand & Colony Identity */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-md bg-gradient-to-br from-amber-500/90 to-amber-700 text-obsidian-950 flex items-center justify-center shadow-inner shrink-0">
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              pest_control
            </span>
          </div>
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="font-headline text-[16px] font-bold tracking-tight text-stone-100 truncate">
              {snapshot.colonyName}
            </h1>
            <span className="hidden sm:inline font-mono text-[11px] text-amber-300/90 italic">
              {species.name}
            </span>
            <span className="hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[11px] text-stone-300 tabular-nums">
              <span className={`w-1.5 h-1.5 rounded-full ${healthDot}`} />
              {snapshot.healthStatus}
            </span>
          </div>
        </div>

        {/* Center: Live Biological Telemetry Pill */}
        <div className="hidden lg:flex items-center gap-3.5 px-3.5 py-1 rounded-md bg-obsidian-950/75 border border-white/10 font-mono text-[12px] tabular-nums">
          <div className="flex items-center gap-1.5" title="Total Colony Population (Adults + Brood)">
            <span className="text-stone-400 text-[11px]">POP</span>
            <span className="text-stone-100 font-semibold">{snapshot.population}</span>
          </div>
          <span className="text-white/15">|</span>
          <div className="flex items-center gap-1.5" title="Subsurface Relative Humidity">
            <span className="material-symbols-outlined text-[15px] text-sky-400" aria-hidden="true">
              water_drop
            </span>
            <span className="text-stone-100">{snapshot.moisturePct}%</span>
          </div>
          <span className="text-white/15">|</span>
          <div className="flex items-center gap-1.5" title="Terrarium Ambient Temperature">
            <span className="material-symbols-outlined text-[15px] text-amber-400" aria-hidden="true">
              thermostat
            </span>
            <span className="text-stone-100">{snapshot.temperatureC.toFixed(1)}°C</span>
          </div>
          <span className="text-white/15">|</span>
          <div className="flex items-center gap-1.5" title="Stored Colony Nectar">
            <span className="text-stone-400 text-[11px]">NECTAR</span>
            <span className="text-amber-300">{snapshot.nectarPct}%</span>
          </div>
          <span className="text-white/15">|</span>
          <div className="flex items-center gap-1.5" title="Simulation Day & Circadian Clock">
            <span className="text-stone-400 text-[11px]">DAY {snapshot.day}</span>
            <span className="text-stone-200">
              {String(snapshot.hour).padStart(2, '0')}:{String(snapshot.minute).padStart(2, '0')}
            </span>
          </div>
        </div>

        {/* Right: Speed Selector + Navigation */}
        <div className="flex items-center gap-2 shrink-0">
          <div
            role="tablist"
            aria-label="Simulation speed"
            className="inline-flex items-center p-0.5 rounded-md bg-obsidian-950/80 border border-white/10 gap-0.5"
          >
            {([0, 1, 2, 4] as SimSpeed[]).map((spd) => {
              const active = speed === spd;
              return (
                <button
                  key={spd}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => onChangeSpeed(spd)}
                  className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums transition-colors ${
                    active
                      ? 'bg-amber-500 text-obsidian-950 font-semibold'
                      : 'text-stone-400 hover:text-stone-100 hover:bg-white/5'
                  }`}
                >
                  {spd === 0 ? '❚❚' : `${spd}x`}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onOpenSetup}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 text-[12px] font-label transition-colors"
            title="Configure Species & Substrate"
          >
            <span className="material-symbols-outlined text-[16px] text-stone-300" aria-hidden="true">
              tune
            </span>
            <span className="hidden sm:inline">Setup</span>
          </button>

          <button
            type="button"
            onClick={onOpenDashboard}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-[12px] font-label transition-colors"
            title="Open Colony Analytics Dashboard"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              analytics
            </span>
            <span className="hidden sm:inline">Lab Data</span>
          </button>
        </div>
      </header>

      {/* Full-Bleed 3D Volumetric Formicarium Viewport */}
      <main className="relative flex-1 overflow-hidden">
        <Terrarium3D
          engine={engine}
          speed={speed}
          activeTool={activeTool}
          digBrush={digBrush}
          foodKind={foodKind}
          overlayMode={overlayMode}
          redLightMode={redLightMode}
          showChamberLabels={showChamberLabels}
          cameraPreset={cameraPreset}
          cameraPresetNonce={cameraPresetNonce}
          onInteract={onForceRefresh}
          onExitFollow={() => setCameraPreset('diorama')}
        />

        {/* Subtle Top-Center Contextual Hint Pill + Active Overlay Legend */}
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5">
          <div className="px-3 py-1 rounded-full bg-obsidian-950/90 backdrop-blur-md border border-white/15 flex items-center gap-2 shadow-lg">
            <span className="material-symbols-outlined text-[15px] text-amber-400" aria-hidden="true">
              {TOOL_META[activeTool].icon}
            </span>
            <span className="text-[12px] text-stone-200 whitespace-nowrap">
              {TOOL_META[activeTool].hint}
            </span>
          </div>

          {overlayMode !== 'none' && (
            <div className="px-3 py-1 rounded-full bg-obsidian-950/90 backdrop-blur-md border border-white/15 flex items-center gap-3 text-[11px] font-mono text-stone-200 shadow-lg">
              {overlayMode === 'pheromones' ? (
                <>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400" /> Food Trail
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-sky-400" /> Home Path
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-violet-400" /> Brood
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-rose-500" /> Alarm
                  </span>
                </>
              ) : (
                <>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-600" /> Dry Sand
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" /> Optimal RH
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-sky-500" /> Saturated
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Left Vertical Accessible Lab Toolbar */}
        <aside className="absolute left-3.5 top-1/2 -translate-y-1/2 z-20 flex items-center gap-2">
          <div
            ref={toolbarRef}
            role="toolbar"
            aria-orientation="vertical"
            aria-label="Formicarium tools and overlays"
            {...({ focusgroup: 'toolbar wrap block' } as Record<string, string>)}
            className="bg-obsidian-900/90 backdrop-blur-md border border-white/15 rounded-xl p-1.5 flex flex-col gap-1 shadow-2xl"
          >
            <div role="group" aria-label="Interaction tools" className="flex flex-col gap-1">
              {(['dig', 'feed', 'mist', 'inspect'] as ToolMode[]).map((tool) => {
                const active = activeTool === tool;
                return (
                  <button
                    key={tool}
                    type="button"
                    aria-pressed={active}
                    title={TOOL_META[tool].label}
                    onClick={() => setActiveTool(tool)}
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
                title="Pheromone Trails (Amber=Food, Cyan=Home, Crimson=Alarm)"
                onClick={() => toggleOverlay('pheromones')}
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
                title="Subsurface Moisture Heatmap"
                onClick={() => toggleOverlay('moisture')}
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
                title="Toggle 3D Chamber Depth Labels"
                onClick={() => setShowChamberLabels((v) => !v)}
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
                title="Red-Spectrum Entomology Observation Lamp"
                onClick={() => setRedLightMode((v) => !v)}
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
          </div>

          {/* Contextual Sub-Options Flyout Pill for Dig / Feed / Mist */}
          {activeTool === 'dig' && (
            <div className="bg-obsidian-900/90 backdrop-blur-md border border-white/15 rounded-lg p-1.5 flex flex-col gap-1 shadow-xl">
              <span className="px-1.5 text-[10px] font-mono uppercase tracking-wider text-stone-400">
                Brush
              </span>
              {(['tunnel', 'chamber'] as DigBrushSize[]).map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={digBrush === b}
                  onClick={() => setDigBrush(b)}
                  className={`px-2.5 py-1 rounded text-[11px] font-label text-left transition-colors ${
                    digBrush === b
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                      : 'text-stone-300 hover:bg-white/10'
                  }`}
                >
                  {b === 'tunnel' ? 'Fine Tunnel' : 'Vault Chamber'}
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
                  onClick={() => setFoodKind(opt.id)}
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
                onClick={handleGlobalMist}
                className="px-2.5 py-1.5 rounded text-[11px] font-label bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 transition-colors whitespace-nowrap"
              >
                Mist Entire Tank
              </button>
            </div>
          )}
        </aside>

        {/* Bottom-Center Compact Camera Preset Dock */}
        <nav
          aria-label="Camera presets"
          className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20 px-1.5 py-1 rounded-full bg-obsidian-900/90 backdrop-blur-md border border-white/15 flex items-center gap-1 shadow-xl"
        >
          {(
            [
              { id: 'diorama', label: '3D Diorama', icon: 'view_in_ar' },
              { id: 'cutaway', label: 'Cutaway', icon: 'crop_landscape' },
              { id: 'surface', label: 'Surface', icon: 'forest' },
              { id: 'queen', label: 'Royal Vault', icon: 'crown' },
              { id: 'follow', label: 'Macro Follow', icon: 'center_focus_strong' },
            ] as Array<{ id: CameraPreset; label: string; icon: string }>
          ).map((cam) => {
            const active = cameraPreset === cam.id;
            return (
              <button
                key={cam.id}
                type="button"
                aria-pressed={active}
                onClick={() => selectPreset(cam.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-label whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-amber-500 text-obsidian-950 font-semibold'
                    : 'text-stone-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  {cam.icon}
                </span>
                <span className="hidden sm:inline">{cam.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Top-Right Live Specimen Biometric Inspector (never collides with bottom camera dock!) */}
        <aside className="absolute right-3.5 top-3.5 z-20" aria-label="Live Specimen Inspector">
          {inspectorCollapsed ? (
            <button
              type="button"
              onClick={() => setInspectorCollapsed(false)}
              className="px-3 py-2 rounded-lg bg-obsidian-900/95 backdrop-blur-md border border-white/15 text-[12px] font-label text-stone-200 flex items-center gap-1.5 hover:bg-obsidian-800 shadow-xl"
            >
              <span className="material-symbols-outlined text-[16px] text-sky-400" aria-hidden="true">
                biotech
              </span>
              {specimenTitle}
            </button>
          ) : (
            <article className="w-72 rounded-xl bg-obsidian-950/90 backdrop-blur-md border border-white/15 p-3.5 flex flex-col gap-2.5 shadow-2xl">
              <header className="flex items-start justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h2 className="font-title text-[14px] font-bold text-stone-100">
                      {specimenTitle}
                    </h2>
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-label ${taskMeta.badgeClass}`}
                    >
                      {taskMeta.text}
                    </span>
                    {specimen && specimen.sclerotization < 0.8 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[10px] font-mono">
                        Callow
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[11px] text-stone-400 tabular-nums">
                    Role: <span className="text-stone-200 capitalize">{specimen?.role || 'forager'}</span> · Depth -{specimenDepth.toFixed(1)} cm
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setInspectorCollapsed(true)}
                  aria-label="Minimize specimen card"
                  className="text-stone-400 hover:text-stone-100 p-0.5 rounded"
                >
                  <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                    remove
                  </span>
                </button>
              </header>

              {/* Crop (Social Stomach) & Energy Biometric Bars */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1">
                  <div className="flex justify-between font-mono text-[10px] text-stone-400">
                    <span>Crop Nectar</span>
                    <span className="text-amber-300 tabular-nums">
                      {Math.round((specimen?.crop ?? 0.65) * 100)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-amber-500 to-amber-300 rounded-full"
                      style={{ width: `${Math.round((specimen?.crop ?? 0.65) * 100)}%` }}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex justify-between font-mono text-[10px] text-stone-400">
                    <span>Chitin Age</span>
                    <span className="text-sky-300 tabular-nums">
                      {Math.round((specimen?.sclerotization ?? 1) * 100)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-sky-500 to-sky-300 rounded-full"
                      style={{ width: `${Math.round((specimen?.sclerotization ?? 1) * 100)}%` }}
                    />
                  </div>
                </div>
              </div>

              <p className="text-[12px] leading-snug text-stone-300">
                {specimen?.logMessage ||
                  'Tracking pheromone gradient across subterranean gallery.'}
              </p>

              <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-stone-400 tabular-nums">
                  {snapshot.chambers.length} Chambers · {snapshot.trophallaxisEvents} Trophallaxis
                </span>
                <button
                  type="button"
                  onClick={() => selectPreset(cameraPreset === 'follow' ? 'diorama' : 'follow')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-label transition-colors ${
                    cameraPreset === 'follow'
                      ? 'bg-sky-500 text-obsidian-950 font-semibold'
                      : 'bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200'
                  }`}
                >
                  <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                    center_focus_strong
                  </span>
                  {cameraPreset === 'follow' ? 'Following' : 'Macro Follow'}
                </button>
              </div>
            </article>
          )}
        </aside>
      </main>
    </div>
  );
};
