import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ColonyDashboardView } from './components/ColonyDashboardView';
import { ColonySetupView } from './components/ColonySetupView';
import { SimulationHudView } from './components/SimulationHudView';
import { AntColonyEngine } from './sim/AntColonyEngine';
import { ColonyConfig, ColonySnapshot, SimSpeed, ViewScreen } from './sim/types';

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
      <ColonySetupView
        config={config}
        onChangeConfig={setConfig}
        onLaunchYoung={() => handleLaunchColony(false)}
        onLaunchMature={() => handleLaunchColony(true)}
        onReturnToSim={() => setScreen('sim')}
      />
    );
  }

  if (screen === 'dashboard') {
    return (
      <ColonyDashboardView
        engine={engine}
        snapshot={snapshot}
        onOpenSetup={() => setScreen('setup')}
        onOpenTerrarium={() => setScreen('sim')}
        onForceRefresh={refreshSnapshot}
      />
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
