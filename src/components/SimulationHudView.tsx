import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { labAudio } from '../audio/labAudio';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { GRID_D, GRID_W, SPECIES_MAP } from '../sim/config';
import { evaluateMilestones } from '../sim/milestones';
import {
  CameraPreset,
  ColonySnapshot,
  DigBrushSize,
  FoodKind,
  HeatingPadMode,
  OverlayMode,
  SimSpeed,
  ToolMode,
} from '../sim/types';
import { CameraPresetDock } from './hud/CameraPresetDock';
import { LabToolbar } from './hud/LabToolbar';
import { SpecimenInspectorCard } from './hud/SpecimenInspectorCard';
import { TOOL_META } from './hud/toolMeta';
import { TopTelemetryBar } from './hud/TopTelemetryBar';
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
  const [foodKind, setFoodKind] = useState<FoodKind>(
    () => SPECIES_MAP[snapshot.speciesId].preferredFood
  );
  const [prevSpeciesId, setPrevSpeciesId] = useState(snapshot.speciesId);
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('none');
  const [redLightMode, setRedLightMode] = useState(false);
  const [showChamberLabels, setShowChamberLabels] = useState(true);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('diorama');
  const [cameraPresetNonce, setCameraPresetNonce] = useState(0);
  const [cutawaySlice, setCutawaySlice] = useState(1.0);
  const [xrayEarth, setXrayEarth] = useState(false);
  const [clipFrontEntities, setClipFrontEntities] = useState(false);
  const [tapGlassNonce, setTapGlassNonce] = useState(0);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [notebookOpen, setNotebookOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(() => labAudio.isEnabled());
  const [announcement, setAnnouncement] = useState('');
  const lastActiveSpeedRef = useRef<SimSpeed>(speed > 0 ? speed : 1);

  const {
    speciesId,
    population,
    trophallaxisEvents,
    chambers,
    excavatedCm3,
    moisturePct,
    queenVitality,
    fungusBiomassPct,
    nectarPct,
  } = snapshot;
  const chamberCount = chambers.length;

  const milestones = useMemo(
    () =>
      evaluateMilestones({
        speciesId,
        population,
        trophallaxisEvents,
        chambers: { length: chamberCount },
        excavatedCm3,
        moisturePct,
        queenVitality,
        fungusBiomassPct,
        nectarPct,
      } as ColonySnapshot),
    [
      speciesId,
      population,
      trophallaxisEvents,
      chamberCount,
      excavatedCm3,
      moisturePct,
      queenVitality,
      fungusBiomassPct,
      nectarPct,
    ]
  );
  const completedMilestones = useMemo(
    () => milestones.filter((m) => m.completed).length,
    [milestones]
  );

  const handleExitFollow = useCallback(() => setCameraPreset('diorama'), []);

  useEffect(() => {
    if (speed > 0) {
      lastActiveSpeedRef.current = speed;
    }
  }, [speed]);

  // Desktop keyboard shortcuts (Space, 1-4, P, M, R, L), ignoring text inputs
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;

      if (e.code === 'Space') {
        // Avoid hijacking Space when a focused button is being activated via keyboard
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (speed === 0) {
          const next = lastActiveSpeedRef.current || 1;
          onChangeSpeed(next);
          setAnnouncement(`Simulation resumed at ${next}x.`);
        } else {
          onChangeSpeed(0);
          setAnnouncement('Simulation paused.');
        }
        return;
      }

      const key = e.key.toLowerCase();
      if (key === '1') {
        setActiveTool('dig');
        setAnnouncement('Sculpt tool selected.');
      } else if (key === '2') {
        setActiveTool('feed');
        setAnnouncement('Feed tool selected.');
      } else if (key === '3') {
        setActiveTool('mist');
        setAnnouncement('Mist tool selected.');
      } else if (key === '4') {
        setActiveTool('inspect');
        setAnnouncement('Inspect tool selected.');
      } else if (key === 'p') {
        const next = overlayMode === 'pheromones' ? 'none' : 'pheromones';
        setOverlayMode(next);
        setAnnouncement(
          next === 'pheromones' ? 'Pheromone trails enabled.' : 'Pheromone trails hidden.'
        );
      } else if (key === 'm') {
        const next = overlayMode === 'moisture' ? 'none' : 'moisture';
        setOverlayMode(next);
        setAnnouncement(
          next === 'moisture' ? 'Moisture heatmap enabled.' : 'Moisture heatmap hidden.'
        );
      } else if (key === 'r') {
        const next = !redLightMode;
        setRedLightMode(next);
        setAnnouncement(next ? 'Red lab observation lamp enabled.' : 'Daylight lamp restored.');
      } else if (key === 'l') {
        const next = !showChamberLabels;
        setShowChamberLabels(next);
        setAnnouncement(next ? 'Chamber depth pins shown.' : 'Chamber depth pins hidden.');
      } else if (key === 'x') {
        const next = !xrayEarth;
        setXrayEarth(next);
        setAnnouncement(
          next ? 'Translucent X-Ray earth enabled.' : 'Solid granular earth restored.'
        );
      } else if (e.key === '?') {
        const next = !helpOpen;
        setHelpOpen(next);
        setAnnouncement(
          next ? 'Keyboard shortcuts legend opened.' : 'Keyboard shortcuts legend closed.'
        );
      } else if (e.key === 'Escape' && helpOpen) {
        setHelpOpen(false);
        setAnnouncement('Keyboard shortcuts legend closed.');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [speed, onChangeSpeed, overlayMode, redLightMode, showChamberLabels, xrayEarth, helpOpen]);

  // Sync preferred food when switching species
  if (prevSpeciesId !== snapshot.speciesId) {
    setPrevSpeciesId(snapshot.speciesId);
    setFoodKind(SPECIES_MAP[snapshot.speciesId].preferredFood);
  }

  const specimen = snapshot.selectedAnt;
  const specimenDepth = specimen ? engine.gridYToDepthCm(specimen.y) : 14.0;

  const selectPreset = (preset: CameraPreset) => {
    setCameraPreset(preset);
    setCameraPresetNonce((n) => n + 1);
  };

  const toggleOverlay = (target: OverlayMode) => {
    setOverlayMode((prev) => (prev === target ? 'none' : target));
  };

  const handleGlobalMist = () => {
    engine.mistAt();
    labAudio.playMistSpray();
    setAnnouncement(`Terrarium misted. Humidity ${snapshot.moisturePct}%.`);
    onForceRefresh();
  };

  const handleTapGlass = () => {
    const hub = engine.chambers.find((c) => c.id === 'hub') || engine.chambers[0];
    if (hub) {
      engine.triggerAlarm(hub.x, hub.y, hub.z);
    } else {
      engine.triggerAlarm(GRID_W * 0.5, 24, GRID_D * 0.56);
    }
    setTapGlassNonce((n) => n + 1);
    labAudio.playGlassTap();
    setAnnouncement('Tapped terrarium glass. Alarm pheromone pulse emitted.');
    onForceRefresh();
  };

  const handleCycleHeatingPad = () => {
    const order: HeatingPadMode[] = ['off', 'left', 'right'];
    const next = order[(order.indexOf(snapshot.heatingPad) + 1) % order.length];
    engine.setHeatingPad(next);
    setAnnouncement(
      next === 'off'
        ? 'Lab heating pad turned off.'
        : `Lab heating pad warming ${next} wall.`
    );
    onForceRefresh();
  };

  const handleToggleAudio = () => {
    const next = !audioEnabled;
    setAudioEnabled(next);
    labAudio.setEnabled(next);
    setAnnouncement(next ? 'Lab foley audio enabled.' : 'Lab foley audio muted.');
  };

  const handleToggleNotebook = () => {
    const next = !notebookOpen;
    setNotebookOpen(next);
    if (next && window.innerHeight < 760) {
      setInspectorCollapsed(true);
    }
  };

  const handleToggleInspectorCollapsed = (nextCollapsed: boolean) => {
    setInspectorCollapsed(nextCollapsed);
    if (!nextCollapsed && window.innerHeight < 760) {
      setNotebookOpen(false);
    }
  };

  const handleCycleSpecimen = (dir: -1 | 1) => {
    const next = engine.cycleSelectedAnt(dir);
    if (next) {
      setAnnouncement(
        `Inspecting ${next.caste === 'queen' ? 'Royal Queen' : `${next.caste} #${next.id}`}.`
      );
      onForceRefresh();
    }
  };

  return (
    <div className="h-screen flex flex-col relative overflow-hidden bg-obsidian-950 text-stone-100">
      {/* Live region for screen-reader toolbar action announcements */}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      <TopTelemetryBar
        snapshot={snapshot}
        speed={speed}
        onChangeSpeed={onChangeSpeed}
        onOpenSetup={onOpenSetup}
        onOpenDashboard={onOpenDashboard}
      />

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
          cutawaySlice={cutawaySlice}
          xrayEarth={xrayEarth}
          clipFrontEntities={clipFrontEntities}
          tapGlassNonce={tapGlassNonce}
          onInteract={onForceRefresh}
          onExitFollow={handleExitFollow}
        />

        {/* Subtle Top-Center Contextual Hint Pill + Active Overlay Legend */}
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5">
          <div className="px-3 py-1 rounded-full bg-obsidian-950/90 backdrop-blur-md border border-white/15 flex items-center gap-2 shadow-lg">
            <span
              className="material-symbols-outlined text-[15px] text-amber-400"
              aria-hidden="true"
            >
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

        <LabToolbar
          activeTool={activeTool}
          digBrush={digBrush}
          foodKind={foodKind}
          overlayMode={overlayMode}
          showChamberLabels={showChamberLabels}
          redLightMode={redLightMode}
          heatingPad={snapshot.heatingPad}
          audioEnabled={audioEnabled}
          helpOpen={helpOpen}
          onSelectTool={setActiveTool}
          onSelectDigBrush={setDigBrush}
          onSelectFoodKind={setFoodKind}
          onToggleOverlay={toggleOverlay}
          onToggleChamberLabels={() => setShowChamberLabels((v) => !v)}
          onToggleRedLight={() => setRedLightMode((v) => !v)}
          onTapGlass={handleTapGlass}
          onCycleHeatingPad={handleCycleHeatingPad}
          onToggleAudio={handleToggleAudio}
          onGlobalMist={handleGlobalMist}
          onToggleHelp={() => setHelpOpen((v) => !v)}
          onCloseHelp={() => setHelpOpen(false)}
        />

        <CameraPresetDock
          cameraPreset={cameraPreset}
          cutawaySlice={cutawaySlice}
          xrayEarth={xrayEarth}
          clipFrontEntities={clipFrontEntities}
          onSelectPreset={selectPreset}
          onChangeCutawaySlice={setCutawaySlice}
          onToggleXrayEarth={() => setXrayEarth((v) => !v)}
          onToggleClipFrontEntities={() => setClipFrontEntities((v) => !v)}
        />

        {/* Non-Intrusive Field Notebook Research Milestones Popover */}
        <aside className="absolute right-3.5 bottom-3.5 z-20 flex flex-col items-end gap-2">
          {notebookOpen && (
            <section
              aria-label="Field Notebook Research Milestones"
              className="w-72 rounded-xl bg-obsidian-950/92 backdrop-blur-md border border-white/15 p-3.5 shadow-2xl flex flex-col gap-2.5"
            >
              <header className="flex items-center justify-between pb-2 border-b border-white/10">
                <div className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-amber-400" aria-hidden="true">
                    menu_book
                  </span>
                  <h2 className="font-title text-[13px] font-bold text-stone-100">
                    Field Notebook
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                  {completedMilestones}/{milestones.length}
                </span>
              </header>

              <ul className="flex flex-col gap-2 max-h-60 overflow-y-auto lab-scroller pr-1">
                {milestones.map((m) => (
                  <li key={m.id} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={`flex items-center gap-1.5 font-medium ${
                          m.completed ? 'text-emerald-300' : 'text-stone-200'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                          {m.completed ? 'check_circle' : m.icon}
                        </span>
                        {m.title}
                      </span>
                      <span className="font-mono text-[10px] text-stone-400 tabular-nums shrink-0">
                        {m.progressLabel}
                      </span>
                    </div>
                    <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          m.completed ? 'bg-emerald-400' : 'bg-amber-400/80'
                        }`}
                        style={{ width: `${m.progressPct}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <button
            type="button"
            aria-expanded={notebookOpen}
            onClick={handleToggleNotebook}
            className={`px-3 py-1.5 rounded-full backdrop-blur-md border text-[11px] font-label flex items-center gap-1.5 shadow-xl transition-colors ${
              notebookOpen
                ? 'bg-amber-500 text-obsidian-950 border-amber-400 font-semibold'
                : 'bg-obsidian-900/90 border-white/15 text-stone-200 hover:bg-obsidian-800'
            }`}
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              menu_book
            </span>
            <span>Milestones</span>
            <span className="font-mono text-[10px] tabular-nums opacity-85">
              {completedMilestones}/{milestones.length}
            </span>
          </button>
        </aside>

        <SpecimenInspectorCard
          specimen={specimen}
          specimenDepthCm={specimenDepth}
          chamberCount={snapshot.chambers.length}
          trophallaxisEvents={snapshot.trophallaxisEvents}
          cameraPreset={cameraPreset}
          collapsed={inspectorCollapsed}
          onToggleCollapsed={handleToggleInspectorCollapsed}
          onToggleFollow={() => selectPreset(cameraPreset === 'follow' ? 'diorama' : 'follow')}
          onCycleSpecimen={handleCycleSpecimen}
        />
      </main>
    </div>
  );
};
