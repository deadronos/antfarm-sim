import { describe, expect, it } from 'vitest';
import { AntColonyEngine } from '../AntColonyEngine';
import { GRID_H, GRID_W } from '../config';
import { createMulberry32 } from '../prng';
import { ColonyConfig, SpeciesId, SubstrateId } from '../types';

const BASE_CONFIG: ColonyConfig = {
  colonyName: 'Test Formicarium',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

function shortestAngleDiff(a: number, b: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return Math.abs(diff);
}

describe('Mulberry32 PRNG', () => {
  it('produces identical sequences in [0, 1) for the same seed and diverges for different seeds', () => {
    const rngA = createMulberry32(42);
    const rngB = createMulberry32(42);
    const rngC = createMulberry32(43);

    const seqA = Array.from({ length: 50 }, () => rngA());
    const seqB = Array.from({ length: 50 }, () => rngB());
    const seqC = Array.from({ length: 50 }, () => rngC());

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('AntColonyEngine simulation invariants', () => {
  it('is deterministically repeatable with the same seed and diverges with different seeds', () => {
    const a = new AntColonyEngine(BASE_CONFIG, true, 1337);
    const b = new AntColonyEngine(BASE_CONFIG, true, 1337);
    const c = new AntColonyEngine(BASE_CONFIG, true, 7331);

    for (let i = 0; i < 180; i++) {
      a.step(1 / 60, 2);
      b.step(1 / 60, 2);
      c.step(1 / 60, 2);
    }

    expect(a.ants.length).toBe(b.ants.length);
    for (let i = 0; i < a.ants.length; i++) {
      expect(a.ants[i].x).toBe(b.ants[i].x);
      expect(a.ants[i].y).toBe(b.ants[i].y);
      expect(a.ants[i].z).toBe(b.ants[i].z);
      expect(a.ants[i].angle).toBe(b.ants[i].angle);
      expect(a.ants[i].task).toBe(b.ants[i].task);
    }
    expect(a.getSnapshot()).toEqual(b.getSnapshot());
    expect(a.soil).toEqual(b.soil);
    expect(a.foodPheromone).toEqual(b.foodPheromone);

    // Different seed produces distinct ant trajectories
    const anyMovedDifferently = a.ants.some(
      (ant, idx) => c.ants[idx] && (ant.x !== c.ants[idx].x || ant.y !== c.ants[idx].y)
    );
    expect(anyMovedDifferently).toBe(true);

    // Resetting with the original seed reproduces the exact initial snapshot
    const fresh = new AntColonyEngine(BASE_CONFIG, true, 1337);
    a.reset(BASE_CONFIG, true, 1337);
    expect(a.getSnapshot()).toEqual(fresh.getSnapshot());
  });

  it('maintains zero NaN or infinite values across species, substrates, and tools', () => {
    const combos: Array<[SpeciesId, SubstrateId]> = [
      ['lasius_niger', 'sandy_loam'],
      ['camponotus', 'forest_humus'],
      ['atta_cephalotes', 'chalk_clay'],
    ];

    for (const [speciesId, substrateId] of combos) {
      const engine = new AntColonyEngine(
        { colonyName: `Colony ${speciesId}`, speciesId, substrateId },
        true,
        2026
      );

      engine.carveAt(70, 62, 6.8);
      engine.dropFoodAt(60, 18, 'honeydew');
      engine.dropFoodAt(110, 18, 'protein');
      engine.mistAt(90);
      engine.triggerAlarm(86, 86);
      engine.setFocus('excavate');

      for (let i = 0; i < 240; i++) {
        engine.step(1 / 60, 2);
      }

      for (const ant of engine.ants) {
        expect(Number.isFinite(ant.x)).toBe(true);
        expect(Number.isFinite(ant.y)).toBe(true);
        expect(Number.isFinite(ant.z)).toBe(true);
        expect(Number.isFinite(ant.vx)).toBe(true);
        expect(Number.isFinite(ant.vy)).toBe(true);
        expect(Number.isFinite(ant.vz)).toBe(true);
        expect(Number.isFinite(ant.angle)).toBe(true);
        expect(Number.isFinite(ant.renderFlip)).toBe(true);
        expect(Number.isFinite(ant.crop)).toBe(true);
        expect(Number.isFinite(ant.energy)).toBe(true);
        expect(Number.isFinite(ant.sclerotization)).toBe(true);
        expect(Number.isFinite(ant.speedNorm)).toBe(true);
      }

      for (const b of engine.brood) {
        expect(Number.isFinite(b.x)).toBe(true);
        expect(Number.isFinite(b.y)).toBe(true);
        expect(Number.isFinite(b.z)).toBe(true);
        expect(Number.isFinite(b.progress)).toBe(true);
      }

      for (const f of engine.foodDrops) {
        expect(Number.isFinite(f.x)).toBe(true);
        expect(Number.isFinite(f.y)).toBe(true);
        expect(Number.isFinite(f.amount)).toBe(true);
      }

      const snap = engine.getSnapshot();
      expect(Number.isFinite(snap.population)).toBe(true);
      expect(Number.isFinite(snap.moisturePct)).toBe(true);
      expect(Number.isFinite(snap.temperatureC)).toBe(true);
      expect(Number.isFinite(snap.excavatedCm3)).toBe(true);
    }
  });

  it('keeps all ants grounded within terrarium bounds with zero sky-floating', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, true, 9001);

    for (let step = 0; step < 360; step++) {
      engine.step(1 / 60, 2);

      for (const ant of engine.ants) {
        expect(ant.x).toBeGreaterThanOrEqual(0);
        expect(ant.x).toBeLessThan(GRID_W);
        expect(ant.y).toBeGreaterThanOrEqual(0);
        expect(ant.y).toBeLessThan(GRID_H);
        expect(ant.z).toBeGreaterThanOrEqual(-0.65);
        expect(ant.z).toBeLessThanOrEqual(0.45);

        // No ant may float in the sky above the terrain surface contour
        const surfY = engine.getSurfaceY(ant.x);
        const minAllowedY = surfY - 1.65;
        expect(ant.y).toBeGreaterThanOrEqual(minAllowedY);
      }
    }
  });

  it('enforces smooth biological turn-rate with zero instantaneous heading reversals', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, true, 5150);
    const prevAngles = new Map<number, number>();
    for (const ant of engine.ants) {
      prevAngles.set(ant.id, ant.angle);
    }

    let maxDelta = 0;
    for (let frame = 0; frame < 300; frame++) {
      engine.step(1 / 60, 1);
      for (const ant of engine.ants) {
        const prev = prevAngles.get(ant.id);
        if (prev !== undefined) {
          const delta = shortestAngleDiff(prev, ant.angle);
          if (delta > maxDelta) maxDelta = delta;
          // At 60 Hz, bounded turn rate (~4.8-6.5 rad/s) should never jump by >= 0.45 rad/frame
          expect(delta).toBeLessThan(0.45);
        }
        prevAngles.set(ant.id, ant.angle);
      }
    }
    expect(maxDelta).toBeGreaterThan(0);
  });

  it('rebuilds BFS connectivity immediately after digging a connected tunnel', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, true, 4242);

    // Find a solid point adjacent to the Granary chamber and carve a connecting corridor into it
    const granary = engine.chambers.find((c) => c.kind === 'granary')!;
    const targetX = Math.min(GRID_W - 14, granary.x + 16);
    const targetY = granary.y + 4;

    expect(engine.isSoil(targetX, targetY)).toBe(true);
    expect(engine.getSurfaceDistance(targetX, targetY)).toBe(-1);

    const prevVersion = engine.terrainVersion;
    // Carve stepping stones connecting granary to target
    engine.carveAt(granary.x + 8, granary.y + 2, 5.2, false);
    const removed = engine.carveAt(targetX, targetY, 6.8, true);

    expect(removed).toBeGreaterThan(0);
    expect(engine.terrainVersion).toBeGreaterThan(prevVersion);
    expect(engine.isAir(targetX, targetY)).toBe(true);

    // One step triggers immediate nav rebuild (navImmediate = true)
    engine.step(1 / 60, 1);
    const distAfterDig = engine.getSurfaceDistance(targetX, targetY);
    expect(distAfterDig).toBeGreaterThan(0);
  });

  it('keeps pheromone and moisture fields strictly within valid physical bounds', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, true, 777);

    engine.mistAt(90);
    engine.dropFoodAt(55, 18, 'honeydew');
    engine.triggerAlarm(86, 86);

    for (let i = 0; i < 180; i++) {
      engine.step(1 / 60, 4);
    }

    const fields = [
      engine.foodPheromone,
      engine.homePheromone,
      engine.alarmPheromone,
      engine.broodPheromone,
      engine.moisture,
    ];

    for (const field of fields) {
      for (let i = 0; i < field.length; i++) {
        const v = field[i];
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }

    expect(engine.moisturePct).toBeGreaterThanOrEqual(0);
    expect(engine.moisturePct).toBeLessThanOrEqual(100);
    expect(engine.nectarPct).toBeGreaterThanOrEqual(0);
    expect(engine.nectarPct).toBeLessThanOrEqual(100);
    expect(engine.seedsPct).toBeGreaterThanOrEqual(0);
    expect(engine.seedsPct).toBeLessThanOrEqual(100);
    expect(engine.proteinPct).toBeGreaterThanOrEqual(0);
    expect(engine.proteinPct).toBeLessThanOrEqual(100);
    expect(engine.fungusBiomassPct).toBeGreaterThanOrEqual(0);
    expect(engine.fungusBiomassPct).toBeLessThanOrEqual(100);
  });

  it('advances brood through egg -> larva -> pupa -> pale callow eclosion and settles on excavation', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, false, 31415);
    const nursery = engine.chambers.find((c) => c.kind === 'nursery')!;
    const floorY = engine.findFloorY(nursery.x, nursery.y) - 0.55;

    // Isolate a single egg so we can observe its full lifecycle cleanly
    engine.brood = [
      {
        id: 9999,
        stage: 'egg',
        progress: 0.96,
        x: nursery.x,
        y: floorY - 3, // suspended above floor to verify gravity settling
        z: 0,
        carriedByAntId: null,
      },
    ];
    const initialAntCount = engine.ants.length;

    // Step until egg becomes larva and settles toward floor
    for (let i = 0; i < 60; i++) {
      engine.step(0.04, 4);
      if (engine.brood[0]?.stage === 'larva') break;
    }
    expect(engine.brood[0]?.stage).toBe('larva');
    expect(engine.brood[0]!.y).toBeGreaterThan(floorY - 1.0);

    // Advance larva -> pupa
    engine.brood[0]!.progress = 0.96;
    for (let i = 0; i < 60; i++) {
      engine.step(0.04, 4);
      if (engine.brood[0]?.stage === 'pupa') break;
    }
    expect(engine.brood[0]?.stage).toBe('pupa');

    // Advance pupa -> callow eclosion
    engine.brood[0]!.progress = 0.98;
    for (let i = 0; i < 60; i++) {
      engine.step(0.04, 4);
      if (engine.ants.length > initialAntCount) break;
    }

    expect(engine.ants.length).toBeGreaterThan(initialAntCount);
    const callow = engine.ants[engine.ants.length - 1];
    expect(callow.sclerotization).toBeLessThan(0.5);

    const initialSclerotization = callow.sclerotization;
    for (let i = 0; i < 60; i++) {
      engine.step(0.04, 4);
    }
    expect(callow.sclerotization).toBeGreaterThan(initialSclerotization);
  });
});

describe('P2 #13: Worker lifespan, energy metabolism & Compost Sump necrophoresis', () => {
  it('consumes worker energy, accelerates death under starvation, and spawns a corpse carried to Compost Sump', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, false, 1301);
    const compost = engine.chambers.find((c) => c.kind === 'compost')!;
    expect(compost).toBeDefined();

    // Verify starvation accelerates energy loss and leads to death + corpse spawn
    const starvingWorker = engine.ants.find((a) => a.caste === 'minor')!;
    const starvingId = starvingWorker.id;
    engine.brood = [];
    for (const a of engine.ants) {
      if (a.caste !== 'queen') a.crop = 0.08;
    }
    starvingWorker.energy = 0.03;
    engine.nectarPct = 5;
    engine.seedsPct = 5;

    for (let i = 0; i < 80; i++) {
      engine.step(0.04, 4);
      if (engine.wasteItems.length > 0) break;
    }

    expect(engine.ants.some((a) => a.id === starvingId)).toBe(false);
    expect(engine.wasteItems.length).toBeGreaterThanOrEqual(1);
    const corpse = engine.wasteItems[0];
    expect(corpse.kind).toBe('corpse');
    expect(corpse.inCompost).toBe(false);

    // Restore colony reserves & worker vitals and place an undertaker right next to the corpse
    engine.nectarPct = 80;
    engine.seedsPct = 70;
    for (const a of engine.ants) {
      a.crop = 0.8;
      a.energy = 0.9;
    }
    const undertaker = engine.ants.find((a) => a.caste === 'minor')!;
    undertaker.carrying = 'none';
    undertaker.task = 'carrying_waste';
    undertaker.x = corpse.x;
    undertaker.y = corpse.y;
    undertaker.targetX = corpse.x;
    undertaker.targetY = corpse.y;
    undertaker.stateTimer = 30;

    // Step until undertaker picks up corpse
    for (let i = 0; i < 20; i++) {
      engine.step(0.04, 1);
      if (corpse.carriedByAntId === undertaker.id) break;
    }
    expect(undertaker.carrying).toBe('waste');
    expect(corpse.carriedByAntId).toBe(undertaker.id);

    // Move undertaker into Compost Sump delivery radius and verify drop-off
    undertaker.x = compost.x;
    undertaker.y = engine.findFloorY(compost.x, compost.y) - 1.0;
    engine.step(0.04, 1);

    expect(corpse.inCompost).toBe(true);
    expect(corpse.carriedByAntId).toBeNull();
    expect(undertaker.carrying).toBe('none');
  });

  it('keeps a normal fed colony healthy without premature collapse', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, true, 1302);
    const initialAdults = engine.ants.length;

    for (let i = 0; i < 600; i++) {
      engine.step(1 / 60, 4);
    }

    expect(engine.ants.length).toBeGreaterThanOrEqual(Math.floor(initialAdults * 0.85));
  });
});

describe('P2 #14: Closed colony metabolic loops', () => {
  it('does not credit reserves on dropFoodAt() and only credits upon worker delivery to Granary', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, false, 1401);
    engine.nectarPct = 50;
    engine.seedsPct = 50;
    engine.proteinPct = 50;
    engine.fungusBiomassPct = 50;

    engine.dropFoodAt(60, 18, 'honeydew');
    engine.dropFoodAt(80, 18, 'seed');
    engine.dropFoodAt(100, 18, 'protein');
    engine.dropFoodAt(120, 18, 'leaf');

    expect(engine.nectarPct).toBe(50);
    expect(engine.seedsPct).toBe(50);
    expect(engine.proteinPct).toBe(50);
    expect(engine.fungusBiomassPct).toBe(50);

    // Simulate a forager delivering honeydew directly into Granary
    const granary = engine.chambers.find((c) => c.kind === 'granary')!;
    const worker = engine.ants.find((a) => a.caste === 'minor')!;
    worker.task = 'returning_food';
    worker.carrying = 'honeydew';
    worker.x = granary.x;
    worker.y = engine.findFloorY(granary.x, granary.y) - 1.0;

    const nectarBeforeDelivery = engine.nectarPct;
    engine.step(0.04, 1);

    expect(engine.nectarPct).toBeGreaterThan(nectarBeforeDelivery);
    expect(worker.carrying).toBe('none');
  });

  it('gates Queen egg-laying on queen.crop and queenVitality rather than global nectarPct', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, false, 1402);
    const queen = engine.ants.find((a) => a.caste === 'queen')!;
    expect(queen).toBeDefined();

    // Remove other ants so nurses cannot feed the Queen during the starvation check
    engine.ants = [queen];
    engine.brood = [];
    engine.nectarPct = 95; // Global nectar is high, but Queen crop is depleted
    queen.crop = 0.2;
    engine.queenVitality = 95;

    for (let i = 0; i < 200; i++) {
      engine.step(0.04, 4);
    }
    expect(engine.brood.length).toBe(0);

    // Now replenish Queen crop -> Queen lays eggs and consumes crop
    queen.crop = 0.92;
    engine.queenVitality = 98;
    const cropBeforeLay = queen.crop;

    for (let i = 0; i < 200; i++) {
      engine.step(0.04, 4);
      if (engine.brood.length > 0) break;
    }
    expect(engine.brood.length).toBeGreaterThan(0);
    expect(queen.crop).toBeLessThan(cropBeforeLay);
  });
});
