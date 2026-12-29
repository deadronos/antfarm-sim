import React, { useEffect, useRef, useState } from 'react';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { SPECIES_MAP } from '../sim/config';
import {
  CameraPreset,
  ColonySnapshot,
  DigBrushSize,
  FoodKind,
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
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const lastActiveSpeedRef = useRef<SimSpeed>(speed > 0 ? speed : 1);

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
        setOverlayMode((prev) => {
          const next = prev === 'pheromones' ? 'none' : 'pheromones';
          setAnnouncement(next === 'pheromones' ? 'Pheromone trails enabled.' : 'Pheromone trails hidden.');
          return next;
        });
      } else if (key === 'm') {
        setOverlayMode((prev) => {
          const next = prev === 'moisture' ? 'none' : 'moisture';
          setAnnouncement(next === 'moisture' ? 'Moisture heatmap enabled.' : 'Moisture heatmap hidden.');
          return next;
        });
      } else if (key === 'r') {
        setRedLightMode((prev) => {
          setAnnouncement(!prev ? 'Red lab observation lamp enabled.' : 'Daylight lamp restored.');
          return !prev;
        });
      } else if (key === 'l') {
        setShowChamberLabels((prev) => {
          setAnnouncement(!prev ? 'Chamber depth pins shown.' : 'Chamber depth pins hidden.');
          return !prev;
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [speed, onChangeSpeed]);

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
    setAnnouncement(`Terrarium misted. Humidity ${snapshot.moisturePct}%.`);
    onForceRefresh();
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
          onInteract={onForceRefresh}
          onExitFollow={() => setCameraPreset('diorama')}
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
          onSelectTool={setActiveTool}
          onSelectDigBrush={setDigBrush}
          onSelectFoodKind={setFoodKind}
          onToggleOverlay={toggleOverlay}
          onToggleChamberLabels={() => setShowChamberLabels((v) => !v)}
          onToggleRedLight={() => setRedLightMode((v) => !v)}
          onGlobalMist={handleGlobalMist}
        />

        <CameraPresetDock cameraPreset={cameraPreset} onSelectPreset={selectPreset} />

        <SpecimenInspectorCard
          specimen={specimen}
          specimenDepthCm={specimenDepth}
          chamberCount={snapshot.chambers.length}
          trophallaxisEvents={snapshot.trophallaxisEvents}
          cameraPreset={cameraPreset}
          collapsed={inspectorCollapsed}
          onToggleCollapsed={setInspectorCollapsed}
          onToggleFollow={() => selectPreset(cameraPreset === 'follow' ? 'diorama' : 'follow')}
        />
      </main>
    </div>
  );
};
