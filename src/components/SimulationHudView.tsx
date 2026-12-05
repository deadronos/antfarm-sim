import React, { useState } from 'react';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { SPECIES_MAP } from '../sim/config';
import { AntTask, ColonySnapshot, SimSpeed, ToolMode } from '../sim/types';
import { Terrarium3D } from './Terrarium3D';

interface SimulationHudViewProps {
  engine: AntColonyEngine;
  snapshot: ColonySnapshot;
  speed: SimSpeed;
  onChangeSpeed: (s: SimSpeed) => void;
  onBackToSetup: () => void;
  onOpenDashboard: () => void;
  onForceRefresh: () => void;
}

const TOOL_META: Record<ToolMode, { label: string; icon: string; hint: string }> = {
  dig: {
    label: 'Dig',
    icon: 'construction',
    hint: 'Dig Mode: Click or drag soil to carve a new chamber · Right-drag to orbit 3D',
  },
  feed: {
    label: 'Feed',
    icon: 'water_drop',
    hint: 'Feed Mode: Click anywhere to drop honeydew nectar · Right-drag to orbit 3D',
  },
  inspect: {
    label: 'Inspect',
    icon: 'biotech',
    hint: 'Inspect Mode: Click near an ant to track specimen · Drag to orbit 3D',
  },
};

function formatTaskLabel(task: AntTask): { text: string; colorClass: string } {
  switch (task) {
    case 'foraging':
      return { text: 'Foraging', colorClass: 'text-success' };
    case 'returning_food':
      return { text: 'Carrying Food', colorClass: 'text-accent' };
    case 'digging':
      return { text: 'Excavating', colorClass: 'text-light-tertiary' };
    case 'carrying_soil':
      return { text: 'Hauling Soil', colorClass: 'text-light-tertiary' };
    case 'tending_brood':
      return { text: 'Tending Brood', colorClass: 'text-light-primary' };
    case 'patrolling':
      return { text: 'Patrolling', colorClass: 'text-light-secondary' };
    case 'laying_eggs':
      return { text: 'Egg Laying', colorClass: 'text-success' };
    default:
      return { text: 'Resting', colorClass: 'text-light-on-surface-variant' };
  }
}

export const SimulationHudView: React.FC<SimulationHudViewProps> = ({
  engine,
  snapshot,
  speed,
  onChangeSpeed,
  onBackToSetup,
  onOpenDashboard,
  onForceRefresh,
}) => {
  const [activeTool, setActiveTool] = useState<ToolMode>('dig');
  const [showPheromones, setShowPheromones] = useState(false);
  const [cameraResetNonce, setCameraResetNonce] = useState(0);
  const [cameraPreset, setCameraPreset] = useState<'iso' | 'front'>('iso');

  const species = SPECIES_MAP[snapshot.speciesId];
  const specimen = snapshot.selectedAnt;
  const specimenDepth = specimen ? engine.gridYToDepthCm(specimen.y) : 14.2;
  const specimenTask = specimen ? formatTaskLabel(specimen.task) : { text: 'Foraging', colorClass: 'text-success' };
  const specimenTitle = specimen
    ? specimen.caste === 'queen'
      ? 'Colony Queen'
      : specimen.caste === 'major'
        ? `Soldier #${specimen.id}`
        : `Worker #${specimen.id}`
    : 'Worker #142';
  const specimenCaste = specimen
    ? specimen.caste === 'queen'
      ? 'Royal Queen'
      : specimen.caste === 'major'
        ? 'Major Soldier'
        : 'Minor Worker'
    : 'Minor Worker';

  const handleToggle3DView = () => {
    setCameraPreset((prev) => (prev === 'iso' ? 'front' : 'iso'));
    setCameraResetNonce((n) => n + 1);
  };

  const handleMist = () => {
    engine.mistTerrarium();
    onForceRefresh();
  };

  return (
    <div className="h-screen flex flex-col relative overflow-hidden bg-light-surface text-light-on-surface">
      {/* Slim Top Telemetry Bar */}
      <header className="relative z-20 w-full bg-light-surface-container-lowest border-b-[1.5px] border-light-outline-variant px-gutter-md py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-md">
        {/* Left: Back + Colony Identity */}
        <div className="flex items-center gap-gutter-sm">
          <button
            type="button"
            onClick={onBackToSetup}
            aria-label="Back to Colony Setup"
            className="inline-flex items-center justify-center w-9 h-9 rounded bg-light-surface-container-lowest text-light-on-surface border-[1.5px] border-light-outline-variant hover:bg-light-surface-container-low hover:border-light-primary hover:text-light-primary transition-colors duration-state-change ease-state-change"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              arrow_back
            </span>
          </button>
          <div className="flex items-baseline gap-gutter-sm">
            <h1 className="font-headline text-headline-md text-light-on-surface">
              {snapshot.colonyName}
            </h1>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              {species.name}
            </span>
          </div>
        </div>

        {/* Center: Live Colony Telemetry */}
        <div className="flex items-center gap-gutter-md px-gutter-md py-1 rounded bg-light-surface-container-low border-[1.5px] border-light-outline-variant">
          <div className="flex items-center gap-1.5">
            <span
              role="status"
              aria-label={speed > 0 ? 'Simulation active' : 'Simulation paused'}
              className={`inline-block w-2 h-2 rounded-full ${
                speed > 0 ? 'bg-success' : 'bg-warning'
              }`}
            />
            <span className="font-body text-body-sm text-light-on-surface-variant">Colony</span>
            <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
              {snapshot.population}
            </span>
          </div>
          <span className="text-light-outline-variant">|</span>
          <div className="flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[16px] text-accent" aria-hidden="true">
              water_drop
            </span>
            <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
              {snapshot.moisturePct}%
            </span>
          </div>
          <span className="text-light-outline-variant">|</span>
          <div className="flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[16px] text-light-primary" aria-hidden="true">
              thermostat
            </span>
            <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
              {snapshot.temperatureC.toFixed(1)}°C
            </span>
          </div>
          <span className="text-light-outline-variant">|</span>
          <div className="flex items-center gap-1.5">
            <span className="font-body text-body-sm text-light-on-surface-variant">Food</span>
            <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
              {snapshot.nectarPct}%
            </span>
          </div>
        </div>

        {/* Right: Time Speed Controls & Dashboard Link */}
        <div className="flex items-center gap-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <span className="font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
              Speed
            </span>
            <div
              role="tablist"
              aria-label="Simulation speed"
              className="inline-flex items-center p-1 rounded bg-light-surface-container border-[1.5px] border-light-outline-variant gap-1"
            >
              {([0, 1, 2, 5] as SimSpeed[]).map((spd) => {
                const active = speed === spd;
                return (
                  <button
                    key={spd}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => onChangeSpeed(spd)}
                    className={`px-gutter-sm py-1 rounded-sm font-mono text-mono-sm tabular-nums transition-colors duration-state-change ease-state-change ${
                      active
                        ? 'bg-light-primary text-light-on-primary'
                        : 'text-light-on-surface-variant hover:bg-light-surface-container-low'
                    }`}
                  >
                    {spd}x
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenDashboard}
            className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-light-surface-container-lowest text-light-on-surface border-[1.5px] border-light-outline-variant hover:bg-light-surface-container-low hover:border-light-primary transition-colors duration-state-change ease-state-change"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              analytics
            </span>
            <span className="font-label text-label-lg">Dashboard</span>
          </button>
        </div>
      </header>

      {/* Full-Bleed 3D Terrarium Viewport */}
      <main className="relative flex-1 bg-light-surface-container overflow-hidden">
        <Terrarium3D
          engine={engine}
          speed={speed}
          activeTool={activeTool}
          showPheromones={showPheromones}
          cameraResetNonce={cameraResetNonce}
          cameraAnglePreset={cameraPreset}
          onInteract={onForceRefresh}
        />

        {/* Active Tool Hint Banner (Top Center) */}
        <div className="absolute top-gutter-md left-1/2 -translate-x-1/2 z-20 pointer-events-none">
          <div className="px-gutter-md py-1.5 rounded bg-light-surface-container-lowest/95 border-[1.5px] border-light-outline-variant flex items-center gap-gutter-sm shadow-sm">
            <span className="material-symbols-outlined text-[16px] text-light-primary" aria-hidden="true">
              {TOOL_META[activeTool].icon}
            </span>
            <span className="font-body text-body-sm text-light-on-surface whitespace-nowrap">
              {TOOL_META[activeTool].hint}
            </span>
          </div>
        </div>

        {/* Left-Edge Vertical Tool Rail */}
        <aside
          className="absolute left-gutter-md top-1/2 -translate-y-1/2 z-20 bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant rounded-md p-gutter-xs flex flex-col gap-gutter-xs shadow-sm"
          aria-label="Simulation Tools"
        >
          {(['dig', 'feed'] as ToolMode[]).map((tool) => {
            const active = activeTool === tool;
            return (
              <button
                key={tool}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveTool(tool)}
                className={`flex flex-col items-center justify-center w-16 py-gutter-sm rounded transition-colors duration-state-change ease-state-change ${
                  active
                    ? 'bg-light-primary text-light-on-primary'
                    : 'bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container-low'
                }`}
              >
                <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                  {TOOL_META[tool].icon}
                </span>
                <span className="font-label text-label-sm">{TOOL_META[tool].label}</span>
              </button>
            );
          })}

          {/* Pheromone Overlay Toggle */}
          <button
            type="button"
            aria-pressed={showPheromones}
            onClick={() => setShowPheromones((v) => !v)}
            className={`flex flex-col items-center justify-center w-16 py-gutter-sm rounded transition-colors duration-state-change ease-state-change ${
              showPheromones
                ? 'bg-light-primary text-light-on-primary'
                : 'bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container-low'
            }`}
          >
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              route
            </span>
            <span className="font-label text-label-sm">Trails</span>
          </button>

          {/* Inspect Tool */}
          <button
            type="button"
            aria-pressed={activeTool === 'inspect'}
            onClick={() => setActiveTool('inspect')}
            className={`flex flex-col items-center justify-center w-16 py-gutter-sm rounded transition-colors duration-state-change ease-state-change ${
              activeTool === 'inspect'
                ? 'bg-light-primary text-light-on-primary'
                : 'bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container-low'
            }`}
          >
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              biotech
            </span>
            <span className="font-label text-label-sm">Inspect</span>
          </button>

          <div className="w-full h-[1.5px] bg-light-outline-variant my-0.5" />

          {/* Quick Mist */}
          <button
            type="button"
            onClick={handleMist}
            aria-label="Mist terrarium"
            className="flex flex-col items-center justify-center w-16 py-gutter-sm rounded bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-primary transition-colors duration-state-change ease-state-change"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              humidity_percentage
            </span>
            <span className="font-label text-label-sm">Mist</span>
          </button>

          {/* 3D Camera Angle Toggle / Reset */}
          <button
            type="button"
            onClick={handleToggle3DView}
            aria-label="Toggle 3D camera angle"
            className="flex flex-col items-center justify-center w-16 py-gutter-sm rounded bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-primary transition-colors duration-state-change ease-state-change"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              3d_rotation
            </span>
            <span className="font-label text-label-sm">
              {cameraPreset === 'iso' ? '3D View' : 'Flat Cut'}
            </span>
          </button>
        </aside>

        {/* Bottom-Right Live Specimen Card */}
        <aside className="absolute right-gutter-md bottom-gutter-md z-20" aria-label="Live Specimen Inspector">
          <article className="w-80 rounded-md bg-light-surface-container-lowest/95 border-[1.5px] border-light-outline-variant p-gutter-md flex flex-col gap-gutter-sm shadow-sm">
            <header className="flex items-start justify-between gap-gutter-sm">
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-gutter-xs">
                  <h2 className="font-title text-title-md text-light-on-surface">{specimenTitle}</h2>
                  <span
                    role="status"
                    className={`inline-flex items-center px-1.5 py-0.5 rounded-sm bg-light-surface-container-low ${specimenTask.colorClass} border-[1.5px] border-light-outline-variant`}
                  >
                    <span className="font-label text-label-sm">{specimenTask.text}</span>
                  </span>
                </div>
                <p className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                  Caste: {specimenCaste} · Depth -{specimenDepth.toFixed(1)} cm
                </p>
              </div>
              <span className="material-symbols-outlined text-[20px] text-light-primary" aria-hidden="true">
                pest_control
              </span>
            </header>

            <p className="font-body text-body-sm text-light-on-surface-variant">
              {specimen?.logMessage ||
                'Following pheromone gradient toward surface moss. Queen brood chamber stable.'}
            </p>

            <div className="pt-gutter-xs border-t-[1.5px] border-light-outline-variant flex items-center justify-between gap-gutter-sm">
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                Chambers: <strong className="text-light-on-surface">{snapshot.chambers.length}</strong>
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                Day <strong className="text-light-on-surface">{snapshot.day}</strong> ·{' '}
                {String(snapshot.hour).padStart(2, '0')}:{String(snapshot.minute).padStart(2, '0')}
              </span>
            </div>
          </article>
        </aside>
      </main>
    </div>
  );
};
