import { describe, expect, it } from 'vitest';
import { selectThermoregulationChamber } from '../AntBehavior';
import { AntColonyEngine } from '../AntColonyEngine';
import { findChamberByKind } from '../chambers';
import { deserializeColony, serializeColony } from '../persistence';
import { createMulberry32 } from '../prng';
import { ColonyConfig } from '../types';

const TEST_CONFIG: ColonyConfig = {
  colonyName: 'Refactor Verification Colony',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

describe('Kind-based chamber lookup & legacy field removal (#51)', () => {
  it('findChamberByKind resolves chambers semantically regardless of array order', () => {
    const engine = new AntColonyEngine(TEST_CONFIG, true, 1337);
    const reversed = [...engine.chambers].reverse();

    expect(findChamberByKind(reversed, 'queen')?.id).toBe('queen');
    expect(findChamberByKind(reversed, 'nursery')?.id).toBe('nursery');
    expect(findChamberByKind(reversed, 'granary')?.id).toBe('granary');
    expect(findChamberByKind(reversed, 'compost')?.id).toBe('deep');

    // Missing kind returns undefined without fallback, or uses fallbackIndex when provided
    expect(findChamberByKind(reversed, 'fungus')).toBeUndefined();
    expect(findChamberByKind(reversed, 'fungus', 0)).toBe(reversed[0]);
    expect(findChamberByKind([], 'queen', 0)).toBeUndefined();
  });

  it('keeps thermoregulation, brood laying, nav fields, and carve alarm correct with reordered chambers', () => {
    const engine = new AntColonyEngine(TEST_CONFIG, false, 4242);
    const queenChamber = findChamberByKind(engine.chambers, 'queen')!;
    const nurseryChamber = findChamberByKind(engine.chambers, 'nursery')!;
    const granaryChamber = findChamberByKind(engine.chambers, 'granary')!;

    // Reverse chamber ordering so positional [0]/[1]/[2] point to completely different chambers
    engine.chambers = [...engine.chambers].reverse();
    engine.fields.broodPheromone.fill(0);
    engine.fields.moisture.fill(0.7);

    // 1. selectThermoregulationChamber selects nursery (not index 1)
    const thermo = selectThermoregulationChamber(
      { id: 1, stage: 'egg', progress: 0.2, x: 0, y: 0, z: 0, carriedByAntId: null },
      engine.chambers,
      engine.fields,
      21.5
    );
    expect(thermo?.id).toBe(nurseryChamber.id);

    // 2. BroodSystem deposits brood pheromone at nursery and lays eggs at queen chamber
    const prevBroodCount = engine.brood.length;
    engine.broodSystem.setInternalState({ eggLayTimer: 13 });
    engine.broodSystem.update(0.1, {
      speciesId: engine.speciesId,
      chambers: engine.chambers,
      terrain: engine.terrain,
      fields: engine.fields,
      antCount: engine.ants.length,
      queenCrop: 0.9,
      queenVitality: 98,
      proteinPct: 70,
      moisturePct: 70,
      temperatureC: 23.4,
      rng: createMulberry32(99),
      onQueenLayEgg: () => {},
      onEclose: () => {},
    });
    expect(engine.brood.length).toBe(prevBroodCount + 1);
    const newEgg = engine.brood[engine.brood.length - 1];
    expect(Math.hypot(newEgg.x - queenChamber.x, newEgg.z - queenChamber.z)).toBeLessThan(3.5);
    expect(
      engine.fields.samplePheromone(nurseryChamber.x, nurseryChamber.y, nurseryChamber.z, 'brood')
    ).toBeGreaterThan(0);

    // 3. NavFlowFields resolves queen/nursery/granary fields accurately when reordered
    engine.nav.rebuild(engine.terrain, engine.chambers);
    const worker = {
      ...engine.ants[0],
      task: 'patrolling' as const,
      targetX: granaryChamber.x,
      targetY: granaryChamber.y,
      targetZ: granaryChamber.z,
    };
    const field = engine.nav.getFieldForAnt(worker, false, false, engine.chambers);
    expect(field).not.toBeNull();
    const out = { dx: 0, dy: 0, dz: 0 };
    const distGranary = engine.nav.sampleFlowDir3D(
      granaryChamber.x,
      granaryChamber.y,
      granaryChamber.z,
      field!,
      out
    );
    // Right at granary goal, there should be no downhill neighbor (distance == 0)
    expect(distGranary).toBe(false);

    // 4. carveAt near queen chamber wall still triggers alarm when chambers are reversed
    engine.alarmLevel = 0;
    const removed = engine.carveAt(queenChamber.x + 8, queenChamber.y, 4.0, false, queenChamber.z);
    expect(removed).toBeGreaterThan(0);
    expect(engine.alarmLevel).toBeGreaterThan(0);
  });

  it('safely ignores legacy renderFlip, surfaceNormalAngle, and wallRoll keys on deserialize', () => {
    const src = new AntColonyEngine(TEST_CONFIG, false, 707);
    const payload = serializeColony(src);

    // Inject removed v2.5D fields as if loaded from an older save
    const legacyAnts = payload.ants.map((a) => ({
      ...a,
      renderFlip: -1,
      surfaceNormalAngle: 1.57,
      wallRoll: 0.42,
    }));

    const dst = new AntColonyEngine(TEST_CONFIG, false, 1);
    const res = deserializeColony(dst, { ...payload, ants: legacyAnts });
    expect(res).toEqual({ ok: true });
    expect(dst.ants.length).toBe(src.ants.length);
    for (const ant of dst.ants) {
      expect('renderFlip' in ant).toBe(false);
      expect('surfaceNormalAngle' in ant).toBe(false);
      expect('wallRoll' in ant).toBe(false);
    }
  });
});
