import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { SimulationHudView } from './components/SimulationHudView';
import { AntColonyEngine } from './sim/AntColonyEngine';
import { ColonyConfig, ColonySnapshot, SimSpeed, ViewScreen } from './sim/types';

const ColonyDashboardView = lazy(() =>
  import('./components/ColonyDashboardView').then((m) => ({ default: m.ColonyDashboardView }))
);
const ColonySetupView = lazy(() =>
  import('./components/ColonySetupView').then((m) => ({ default: m.ColonySetupView }))
);

const ViewLoadingFallback: React.FC = () => (
  <div className="min-h-screen flex items-center justify-center bg-obsidian-950 text-stone-400 font-mono text-xs">
    Loading laboratory module…
  </div>
);

const DEFAULT_CONFIG: ColonyConfig = {
  colonyName: 'Oakwood Formicarium',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

export const App: React.FC = () => {
  // Launch directly into the live full-bleed 3D formicarium diorama!
  const [screen, setScreen] = useState<ViewScreen>('sim');
  const [config, setConfig] = useState<ColonyConfig>(DEFAULT_CONFIG);
  const [speed, setSpeed] = useState<SimSpeed>(1);

  const engineRef = useRef<AntColonyEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new AntColonyEngine(DEFAULT_CONFIG, true);
  }
  const engine = engineRef.current;

  const [snapshot, setSnapshot] = useState<ColonySnapshot>(() => engine.getSnapshot());

  const refreshSnapshot = useCallback(() => {
    setSnapshot(engine.getSnapshot());
  }, [engine]);

  // Keep UI telemetry synced smoothly; gently tick simulation when viewing Dashboard
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (screen === 'dashboard' && speed > 0) {
        engine.step(0.25, speed);
      }
      setSnapshot(engine.getSnapshot());
    }, 220);
    return () => window.clearInterval(interval);
  }, [engine, screen, speed]);

  const handleLaunchColony = (demoMode: boolean) => {
    engine.reset(config, demoMode);
    setSpeed(1);
    refreshSnapshot();
    setScreen('sim');
  };

  const handleOpenDashboard = () => {
    refreshSnapshot();
    setScreen('dashboard');
  };

  if (screen === 'setup') {
    return (
      <Suspense fallback={<ViewLoadingFallback />}>
        <ColonySetupView
          config={config}
          onChangeConfig={setConfig}
          onLaunchYoung={() => handleLaunchColony(false)}
          onLaunchMature={() => handleLaunchColony(true)}
          onReturnToSim={() => setScreen('sim')}
        />
      </Suspense>
    );
  }

  if (screen === 'dashboard') {
    return (
      <Suspense fallback={<ViewLoadingFallback />}>
        <ColonyDashboardView
          engine={engine}
          snapshot={snapshot}
          onOpenSetup={() => setScreen('setup')}
          onOpenTerrarium={() => setScreen('sim')}
          onForceRefresh={refreshSnapshot}
        />
      </Suspense>
    );
  }

  return (
    <SimulationHudView
      engine={engine}
      snapshot={snapshot}
      speed={speed}
      onChangeSpeed={setSpeed}
      onOpenSetup={() => setScreen('setup')}
      onOpenDashboard={handleOpenDashboard}
      onForceRefresh={refreshSnapshot}
    />
  );
};

export default App;
