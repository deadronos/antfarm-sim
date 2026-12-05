import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ColonyDashboardView } from './components/ColonyDashboardView';
import { ColonySetupView } from './components/ColonySetupView';
import { SimulationHudView } from './components/SimulationHudView';
import { AntColonyEngine } from './sim/AntColonyEngine';
import { ColonyConfig, ColonySnapshot, SimSpeed, ViewScreen } from './sim/types';

const DEFAULT_CONFIG: ColonyConfig = {
  colonyName: 'Oakwood Terrarium',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

export const App: React.FC = () => {
  const [screen, setScreen] = useState<ViewScreen>('setup');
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

  // Periodically sync React UI snapshot with simulation engine
  // Also advance engine gently when on Dashboard so colony remains alive across views
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (screen === 'dashboard' && speed > 0) {
        engine.step(0.25, speed);
      }
      setSnapshot(engine.getSnapshot());
    }, 250);
    return () => window.clearInterval(interval);
  }, [engine, screen, speed]);

  const handleLaunchColony = () => {
    engine.reset(config, false);
    setSpeed(1);
    refreshSnapshot();
    setScreen('sim');
  };

  const handleQuickDemo = () => {
    engine.reset(config, true);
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
        onLaunchColony={handleLaunchColony}
        onQuickDemo={handleQuickDemo}
        onOpenDashboard={handleOpenDashboard}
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
      onBackToSetup={() => setScreen('setup')}
      onOpenDashboard={handleOpenDashboard}
      onForceRefresh={refreshSnapshot}
    />
  );
};

export default App;
