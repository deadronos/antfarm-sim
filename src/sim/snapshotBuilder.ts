import type { AntColonyEngine } from './AntColonyEngine';
import { AntRole, ColonySnapshot } from './types';

/**
 * Builds an immutable UI-facing snapshot of the current simulation state
 * without exposing mutable engine internals to React components.
 */
export function buildColonySnapshot(engine: AntColonyEngine): ColonySnapshot {
  let minorCount = 0;
  let majorCount = 0;
  let callowCount = 0;
  const roleCounts: Record<AntRole, number> = {
    queen: 0,
    forager: 0,
    excavator: 0,
    nurse: 0,
    soldier: 0,
  };

  for (const ant of engine.ants) {
    roleCounts[ant.role]++;
    if (ant.caste === 'minor') minorCount++;
    else if (ant.caste === 'major') majorCount++;
    if (ant.sclerotization < 0.8) callowCount++;
  }

  const { eggCount, larvaCount, pupaCount, nextEclosionHours } = engine.broodSystem.getStats();
  const selectedAnt =
    engine.ants.find((a) => a.id === engine.selectedAntId) ||
    engine.ants[1] ||
    engine.ants[0] ||
    null;

  const healthStatus: ColonySnapshot['healthStatus'] =
    engine.alarmLevel > 0.25
      ? 'Alert'
      : engine.moisturePct < 38
        ? 'Thirsty'
        : engine.nectarPct < 25
          ? 'Hungry'
          : 'Thriving';

  return {
    colonyName: engine.colonyName,
    speciesId: engine.speciesId,
    substrateId: engine.substrateId,
    seed: engine.seed,
    focus: engine.focus,
    heatingPad: engine.heatingPad,
    population: engine.ants.length + engine.broodSystem.brood.length,
    adultCount: engine.ants.length,
    minorCount,
    majorCount,
    callowCount,
    broodCount: engine.broodSystem.brood.length,
    eggCount,
    larvaCount,
    pupaCount,
    growthPerWeek: engine.growthPerWeek,
    queenVitality: Math.round(engine.queenVitality),
    nextEclosionHours,
    nectarPct: Math.round(engine.nectarPct),
    nectarMg: Math.round(engine.nectarPct * 3.7),
    seedsPct: Math.round(engine.seedsPct),
    seedsMg: Math.round(engine.seedsPct * 2.7),
    proteinPct: Math.round(engine.proteinPct),
    proteinMg: Math.round(engine.proteinPct * 2.1),
    fungusBiomassPct: Math.round(engine.fungusBiomassPct),
    moisturePct: Math.round(engine.moisturePct),
    temperatureC: engine.temperatureC,
    excavatedCm3: Math.round(engine.terrain.excavatedCells * 0.035),
    trophallaxisEvents: engine.trophallaxisEvents,
    day: engine.day,
    hour: Math.floor(engine.timeOfDayHours) % 24,
    minute: Math.floor((engine.timeOfDayHours % 1) * 60),
    timeOfDayHours: engine.timeOfDayHours,
    healthStatus,
    chambers: [...engine.chambers],
    fieldLog: [...engine.fieldLog],
    history: [...engine.history],
    selectedAnt: selectedAnt ? { ...selectedAnt } : null,
    roleCounts,
  };
}
