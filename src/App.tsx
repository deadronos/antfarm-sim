import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { SimulationHudView } from './components/SimulationHudView';
import { AntColonyEngine } from './sim/AntColonyEngine';
import {
  clearColonyStorage,
  decodeSeedCode,
  deserializeColony,
  loadColonyFromStorage,
  saveColonyToStorage,
} from './sim/persistence';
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

const DASHBOARD_TICK_MS = 220;
const MAX_DASHBOARD_ELAPSED_S = 0.25;
// Slightly below AntColonyEngine.step's 0.045s internal realDt clamp so substeps never lose time
const MAX_SIM_SUBSTEP_S = 0.044;

export const App: React.FC = () => {
  const [screen, setScreen] = useState<ViewScreen>('sim');
  const [speed, setSpeed] = useState<SimSpeed>(1);

  const [engine] = useState<AntColonyEngine>(() => {
    const eng = new AntColonyEngine(DEFAULT_CONFIG, true);
    loadColonyFromStorage(eng);
    return eng;
  });

  const [config, setConfig] = useState<ColonyConfig>(() => ({
    colonyName: engine.colonyName,
    speciesId: engine.speciesId,
    substrateId: engine.substrateId,
  }));

  const [snapshot, setSnapshot] = useState<ColonySnapshot>(() => engine.getSnapshot());

  const refreshSnapshot = useCallback(() => {
    setSnapshot(engine.getSnapshot());
  }, [engine]);

  // Keep UI telemetry synced smoothly; advance simulation at true speed when viewing Dashboard
  useEffect(() => {
    let lastTickMs = performance.now();

    const interval = window.setInterval(() => {
      const now = performance.now();
      const elapsedSec = Math.min(MAX_DASHBOARD_ELAPSED_S, Math.max(0, (now - lastTickMs) / 1000));
      lastTickMs = now;

      if (screen === 'dashboard' && speed > 0) {
        let remaining = elapsedSec;
        while (remaining > 1e-6) {
          const stepDt = Math.min(remaining, MAX_SIM_SUBSTEP_S);
          engine.step(stepDt, speed);
          remaining -= stepDt;
        }
      }
      setSnapshot(engine.getSnapshot());
    }, DASHBOARD_TICK_MS);
    return () => window.clearInterval(interval);
  }, [engine, screen, speed]);

  // Periodic localStorage autosave (~15s) + page hide flush
  useEffect(() => {
    const autosaveId = window.setInterval(() => {
      saveColonyToStorage(engine);
    }, 15_000);

    const flushSave = () => {
      saveColonyToStorage(engine);
    };
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') flushSave();
    };
    window.addEventListener('beforeunload', flushSave);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.clearInterval(autosaveId);
      window.removeEventListener('beforeunload', flushSave);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [engine]);

  const handleLaunchColony = (demoMode: boolean, explicitSeed?: number) => {
    engine.reset(config, demoMode, explicitSeed);
    saveColonyToStorage(engine);
    setSpeed(1);
    refreshSnapshot();
    setScreen('sim');
  };

  const handleApplySeedCode = (code: string): boolean => {
    const decoded = decodeSeedCode(code);
    if (!decoded) return false;
    const nextConfig: ColonyConfig = {
      colonyName: config.colonyName || DEFAULT_CONFIG.colonyName,
      speciesId: decoded.speciesId,
      substrateId: decoded.substrateId,
    };
    setConfig(nextConfig);
    engine.reset(nextConfig, true, decoded.seed);
    saveColonyToStorage(engine);
    setSpeed(1);
    refreshSnapshot();
    setScreen('sim');
    return true;
  };

  const handleImportJson = (payload: unknown): { ok: true } | { ok: false; error: string } => {
    const res = deserializeColony(engine, payload);
    if (res.ok) {
      setConfig({
        colonyName: engine.colonyName,
        speciesId: engine.speciesId,
        substrateId: engine.substrateId,
      });
      saveColonyToStorage(engine);
      refreshSnapshot();
    }
    return res;
  };

  const handleManualSave = (): boolean => {
    return saveColonyToStorage(engine);
  };

  const handleResetAutosave = () => {
    clearColonyStorage();
    engine.reset(DEFAULT_CONFIG, true);
    setConfig(DEFAULT_CONFIG);
    refreshSnapshot();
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
          activeSeed={snapshot.seed}
          onChangeConfig={setConfig}
          onLaunchYoung={() => handleLaunchColony(false)}
          onLaunchMature={() => handleLaunchColony(true)}
          onApplySeedCode={handleApplySeedCode}
          onImportJson={(payload) => {
            const res = handleImportJson(payload);
            if (res.ok) setScreen('sim');
            return res;
          }}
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
          onManualSave={handleManualSave}
          onImportJson={handleImportJson}
          onResetAutosave={handleResetAutosave}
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
