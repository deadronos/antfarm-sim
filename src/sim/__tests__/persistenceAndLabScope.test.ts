import { describe, expect, it } from 'vitest';
import { AntColonyEngine, MAX_PARTICLES } from '../AntColonyEngine';
import { GRID_D, GRID_H, GRID_W } from '../config';
import { evaluateMilestones } from '../milestones';
import {
  AUTOSAVE_STORAGE_KEY,
  clearColonyStorage,
  decodeBytesRleBase64,
  decodeSeedCode,
  deserializeColony,
  encodeBytesRleBase64,
  encodeSeedCode,
  loadColonyFromStorage,
  MAX_SAVED_ANTS,
  PERSISTENCE_SCHEMA_VERSION,
  saveColonyToStorage,
  serializeColony,
} from '../persistence';
import { MAX_FINE_GRAINS } from '../TerrainGrid';
import { AntCaste, AntEntity, AntTask, ColonyConfig } from '../types';

const TEST_CONFIG: ColonyConfig = {
  colonyName: 'Persistence Lab',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe('P3 #24: Colony persistence, RLE encoding & shareable seed codes', () => {
  it('round-trips byte arrays cleanly via RLE + Base64', () => {
    const src = new Uint8Array(600);
    src.fill(0, 0, 200);
    src.fill(128, 200, 480);
    for (let i = 480; i < 600; i++) src[i] = i % 256;

    const encoded = encodeBytesRleBase64(src);
    const decoded = decodeBytesRleBase64(encoded, src.length);
    expect(decoded).not.toBeNull();
    expect(Array.from(decoded!)).toEqual(Array.from(src));
  });

  it('serializes and deserializes full colony state accurately', () => {
    const src = new AntColonyEngine(TEST_CONFIG, true, 0x12345678);
    src.carveAt(46, 36, 4.0, true, 30);
    src.dropFoodAt(32, 12, 'protein', 34);
    src.setHeatingPad('left');
    src.step(0.03, 2);

    const payload = serializeColony(src);
    expect(payload.schemaVersion).toBe(PERSISTENCE_SCHEMA_VERSION);
    expect(payload.seed).toBe(0x12345678);
    expect(payload.heatingPad).toBe('left');

    const dst = new AntColonyEngine(
      { colonyName: 'Other', speciesId: 'atta_cephalotes', substrateId: 'chalk_clay' },
      false,
      99
    );
    const result = deserializeColony(dst, payload);
    expect(result).toEqual({ ok: true });
    expect(dst.colonyName).toBe('Persistence Lab');
    expect(dst.speciesId).toBe('lasius_niger');
    expect(dst.substrateId).toBe('sandy_loam');
    expect(dst.seed).toBe(0x12345678);
    expect(dst.heatingPad).toBe('left');
    expect(dst.ants.length).toBe(src.ants.length);
    expect(dst.brood.length).toBe(src.brood.length);
    expect(dst.chambers.length).toBe(src.chambers.length);
    expect(dst.foodDrops.length).toBe(src.foodDrops.length);

    // Quantized 3D soil & 3D moisture within 1/255 tolerance
    let maxSoilDiff = 0;
    let maxMoistDiff = 0;
    for (let i = 0; i < src.soil.length; i++) {
      maxSoilDiff = Math.max(maxSoilDiff, Math.abs(src.soil[i] - dst.soil[i]));
    }
    for (let i = 0; i < src.moisture.length; i++) {
      maxMoistDiff = Math.max(maxMoistDiff, Math.abs(src.moisture[i] - dst.moisture[i]));
    }
    expect(maxSoilDiff).toBeLessThanOrEqual(1 / 255 + 1e-6);
    expect(maxMoistDiff).toBeLessThanOrEqual(1 / 255 + 1e-6);

    // All 4 pheromone channels, PRNG state, timers, and active in-flight grains round-trip accurately
    let maxPheroDiff = 0;
    for (let i = 0; i < src.foodPheromone.length; i++) {
      maxPheroDiff = Math.max(
        maxPheroDiff,
        Math.abs(src.foodPheromone[i] - dst.foodPheromone[i]),
        Math.abs(src.homePheromone[i] - dst.homePheromone[i]),
        Math.abs(src.alarmPheromone[i] - dst.alarmPheromone[i]),
        Math.abs(src.broodPheromone[i] - dst.broodPheromone[i])
      );
    }
    expect(maxPheroDiff).toBeLessThanOrEqual(1 / 255 + 1e-6);
    expect(dst.getRngState()).toBe(src.getRngState());
    expect(dst.getInternalState()).toEqual(src.getInternalState());
    expect(dst.broodSystem.getInternalState()).toEqual(src.broodSystem.getInternalState());
    expect(dst.terrain.grains.filter((g) => g.active).length).toBe(
      src.terrain.grains.filter((g) => g.active).length
    );
    // Subsequent PRNG draw matches identically with zero divergence after reload
    expect(dst.nextRandom()).toBe(src.nextRandom());
  });

  it('preserves explicit zero vitals on deserialize without falsy-zero coercion', () => {
    const src = new AntColonyEngine(TEST_CONFIG, false, 999);
    const payload = serializeColony(src);
    payload.vitals.nectarPct = 0;
    payload.vitals.seedsPct = 0;
    payload.vitals.proteinPct = 0;
    payload.vitals.fungusBiomassPct = 0;
    payload.vitals.moisturePct = 0;
    payload.vitals.queenVitality = 0;
    payload.vitals.growthPerWeek = 0;
    payload.vitals.timeOfDayHours = 0;
    payload.vitals.elapsedSimSeconds = 0;

    const dst = new AntColonyEngine(TEST_CONFIG, false, 1);
    expect(deserializeColony(dst, payload)).toEqual({ ok: true });
    expect(dst.nectarPct).toBe(0);
    expect(dst.seedsPct).toBe(0);
    expect(dst.proteinPct).toBe(0);
    expect(dst.fungusBiomassPct).toBe(0);
    expect(dst.moisturePct).toBe(0);
    expect(dst.queenVitality).toBe(0);
    expect(dst.growthPerWeek).toBe(0);
    expect(dst.timeOfDayHours).toBe(0);
    expect(dst.elapsedSimSeconds).toBe(0);
  });

  it('rejects unsupported schema versions and malformed payloads without mutating engine', () => {
    const engine = new AntColonyEngine(TEST_CONFIG, false, 42);
    const origName = engine.colonyName;
    const origAntCount = engine.ants.length;

    const badVersion = deserializeColony(engine, { schemaVersion: 999 });
    expect(badVersion.ok).toBe(false);

    const badPayload = deserializeColony(engine, 'not-an-object');
    expect(badPayload.ok).toBe(false);

    const valid = serializeColony(engine);
    const badDims = deserializeColony(engine, {
      ...valid,
      grid: { ...valid.grid, width: 999 },
    });
    expect(badDims.ok).toBe(false);

    expect(engine.colonyName).toBe(origName);
    expect(engine.ants.length).toBe(origAntCount);
  });

  it('saves, loads, and clears localStorage autosave safely', () => {
    const storage = createMemoryStorage();
    const src = new AntColonyEngine(TEST_CONFIG, false, 777);
    src.setHeatingPad('right');
    expect(saveColonyToStorage(src, storage)).toBe(true);
    expect(storage.getItem(AUTOSAVE_STORAGE_KEY)).toBeTruthy();

    const dst = new AntColonyEngine(
      { colonyName: 'Empty', speciesId: 'camponotus', substrateId: 'forest_humus' },
      false,
      1
    );
    expect(loadColonyFromStorage(dst, storage)).toBe(true);
    expect(dst.seed).toBe(777);
    expect(dst.heatingPad).toBe('right');
    expect(dst.speciesId).toBe('lasius_niger');

    clearColonyStorage(storage);
    expect(storage.getItem(AUTOSAVE_STORAGE_KEY)).toBeNull();
  });

  it('encodes and decodes shareable seed codes cleanly', () => {
    const code = encodeSeedCode(
      { speciesId: 'atta_cephalotes', substrateId: 'forest_humus' },
      0xdeadbeef
    );
    expect(code).toBe('FL2-AC-FH-DEADBEEF');
    expect(decodeSeedCode(code)).toEqual({
      speciesId: 'atta_cephalotes',
      substrateId: 'forest_humus',
      seed: 0xdeadbeef,
    });
    expect(decodeSeedCode('invalid-code')).toBeNull();
  });

  it('rejects corrupt, NaN, invalid-enum, non-object, and oversized payloads without mutating engine', () => {
    const engine = new AntColonyEngine(TEST_CONFIG, false, 42);
    const origName = engine.colonyName;
    const origAntIds = engine.ants.map((a) => a.id);
    const origRngState = engine.getRngState();
    const origTerrainVersion = engine.terrainVersion;

    const base = serializeColony(engine);

    // 1. NaN ant coordinates
    const nanAnts = base.ants.map((a, i) => (i === 0 ? { ...a, x: Number.NaN } : a));
    expect(deserializeColony(engine, { ...base, ants: nanAnts }).ok).toBe(false);

    // 2. Invalid caste
    const badCaste = base.ants.map((a, i) =>
      i === 0 ? { ...a, caste: 'alates' as AntCaste } : a
    );
    expect(deserializeColony(engine, { ...base, ants: badCaste }).ok).toBe(false);

    // 3. Invalid task
    const badTask = base.ants.map((a, i) =>
      i === 0 ? { ...a, task: 'flying' as AntTask } : a
    );
    expect(deserializeColony(engine, { ...base, ants: badTask }).ok).toBe(false);

    // 4. Non-object element in ants / brood / chambers / activeGrains
    expect(deserializeColony(engine, { ...base, ants: ['not-an-ant' as unknown as AntEntity] }).ok).toBe(false);
    expect(deserializeColony(engine, { ...base, brood: [null] }).ok).toBe(false);
    expect(deserializeColony(engine, { ...base, chambers: [42] }).ok).toBe(false);
    expect(deserializeColony(engine, { ...base, activeGrains: ['grain'] }).ok).toBe(false);

    // 5. Oversized ants array (> 300)
    const oversizedAnts = Array.from({ length: MAX_SAVED_ANTS + 1 }, (_, i) => ({
      ...base.ants[0],
      id: i + 1,
    }));
    expect(deserializeColony(engine, { ...base, ants: oversizedAnts }).ok).toBe(false);

    // 6. Oversized activeGrains (> MAX_FINE_GRAINS)
    const oversizedGrains = Array.from({ length: MAX_FINE_GRAINS + 1 }, () => ({
      x: 10,
      y: 10,
      z: 10,
      vx: 0,
      vy: 0,
      vz: 0,
      color: 0xffffff,
      size: 0.5,
      active: true,
      age: 0,
    }));
    expect(deserializeColony(engine, { ...base, activeGrains: oversizedGrains }).ok).toBe(false);

    // Engine must remain completely untouched
    expect(engine.colonyName).toBe(origName);
    expect(engine.ants.map((a) => a.id)).toEqual(origAntIds);
    expect(engine.getRngState()).toBe(origRngState);
    expect(engine.terrainVersion).toBe(origTerrainVersion);
  });

  it('clamps out-of-range finite ant fields and rejects non-finite surfaceY', () => {
    const engine = new AntColonyEngine(TEST_CONFIG, false, 123);
    const payload = serializeColony(engine);

    const badSurface = [...payload.grid.surfaceY];
    badSurface[5] = Number.POSITIVE_INFINITY;
    expect(
      deserializeColony(engine, {
        ...payload,
        grid: { ...payload.grid, surfaceY: badSurface },
      }).ok
    ).toBe(false);

    // Out-of-range finite coordinates & normalized metrics should clamp cleanly
    const clampedAnt = {
      ...payload.ants[0],
      x: 999,
      y: -50,
      z: 999,
      crop: 2.5,
      energy: -1.2,
      sclerotization: 1.8,
    };
    const dst = new AntColonyEngine(TEST_CONFIG, false, 1);
    expect(deserializeColony(dst, { ...payload, ants: [clampedAnt] })).toEqual({ ok: true });
    expect(dst.ants[0].x).toBe(GRID_W);
    expect(dst.ants[0].y).toBe(0);
    expect(dst.ants[0].z).toBe(GRID_D);
    expect(dst.ants[0].crop).toBe(1);
    expect(dst.ants[0].energy).toBe(0);
    expect(dst.ants[0].sclerotization).toBe(1);
  });

  it('re-seeds resting grains onto restored sculpted terrain while preserving PRNG state and grain cap', () => {
    const src = new AntColonyEngine(TEST_CONFIG, false, 0xabcdef01);
    // Raise a clear sculpted surface plateau and deepen another spot
    for (let z = 8; z < 20; z++) {
      for (let x = 8; x < 20; x++) {
        src.surfaceY[z * GRID_W + x] = 9.0;
        for (let y = 0; y < 9; y++) src.soil[src.terrain.idx(x, y, z)] = 0;
        for (let y = 9; y < GRID_H; y++) src.soil[src.terrain.idx(x, y, z)] = 1;
      }
    }
    src.carveAt(44, 34, 4.5, true, 28);
    src.step(0.03, 1);

    const payload = serializeColony(src);
    const dst = new AntColonyEngine(TEST_CONFIG, false, 7);
    expect(deserializeColony(dst, payload)).toEqual({ ok: true });

    // PRNG state and next draw remain identical
    expect(dst.getRngState()).toBe(src.getRngState());
    expect(dst.nextRandom()).toBe(src.nextRandom());

    // Resting grains are re-seeded on the restored heightmap & stay within MAX_FINE_GRAINS
    const resting = dst.terrain.grains.filter((g) => !g.active);
    expect(resting.length).toBeGreaterThan(500);
    expect(dst.terrain.grains.length).toBeLessThanOrEqual(MAX_FINE_GRAINS);

    const plateauGrains = resting.filter(
      (g) => g.x >= 9 && g.x <= 19 && g.z >= 9 && g.z <= 19 && g.y < 10.5
    );
    expect(plateauGrains.length).toBeGreaterThan(0);
    for (const g of plateauGrains) {
      expect(Math.abs(g.y - (dst.getSurfaceY(g.x, g.z) - 0.18))).toBeLessThan(0.05);
    }

    // Active grains cap check: restoring 3000 active grains still stays <= MAX_FINE_GRAINS
    const manyActive = Array.from({ length: 3000 }, (_, i) => ({
      x: 20 + (i % 40),
      y: 10,
      z: 20 + (Math.floor(i / 40) % 25),
      vx: 0,
      vy: 1,
      vz: 0,
      color: 0xb88b5e,
      size: 0.6,
      active: true,
      age: 0.1,
    }));
    const dstCapped = new AntColonyEngine(TEST_CONFIG, false, 2);
    expect(deserializeColony(dstCapped, { ...payload, activeGrains: manyActive })).toEqual({
      ok: true,
    });
    expect(dstCapped.terrain.grains.length).toBeLessThanOrEqual(MAX_FINE_GRAINS);
    expect(dstCapped.terrain.grains.filter((g) => g.active).length).toBe(3000);
  });

  it('caps engine.particles at MAX_PARTICLES (240) when misting repeatedly while paused', () => {
    const engine = new AntColonyEngine(TEST_CONFIG, false, 808);
    expect(MAX_PARTICLES).toBe(240);
    for (let i = 0; i < 20; i++) {
      engine.mistAt();
      engine.step(0, 0); // paused
    }
    expect(engine.particles.length).toBeLessThanOrEqual(MAX_PARTICLES);
    expect(engine.particles.length).toBe(MAX_PARTICLES);
  });
});

describe('P3 #25: Fill/Pack Soil, Heating Pad thermal gradient, specimen cycling & milestones', () => {
  it('packs soil back into carved 3D cavities and keeps ants safely in open air', () => {
    const engine = new AntColonyEngine(TEST_CONFIG, false, 2026);
    const cx = 56;
    const cy = 34;
    const cz = 30;
    engine.carveAt(cx, cy, 4.0, false, cz);
    expect(engine.isAir(cx, cy, cz)).toBe(true);

    // Place a worker inside the carved 3D pocket to verify anti-burial nudge
    const worker = engine.ants.find((a) => a.caste === 'minor')!;
    worker.x = cx;
    worker.y = cy;
    worker.z = cz;

    const prevVersion = engine.terrainVersion;
    const added = engine.packSoilAt(cx, cy, 3.8, cz);
    expect(added).toBeGreaterThan(15);
    expect(engine.terrainVersion).toBeGreaterThan(prevVersion);
    expect(engine.isSoil(cx, cy, cz)).toBe(true);
    expect(engine.isAir(worker.x, worker.y, worker.z)).toBe(true);
  });

  it('creates a lateral temperature gradient when Lab Heating Pad is set to left or right', () => {
    const engine = new AntColonyEngine(TEST_CONFIG, false, 303);
    const y = 36;

    engine.setHeatingPad('off');
    const offLeft = engine.getLocalTemperatureC(8, y);
    const offRight = engine.getLocalTemperatureC(76, y);
    expect(Math.abs(offLeft - offRight)).toBeLessThan(0.35);

    engine.setHeatingPad('left');
    const leftWarm = engine.getLocalTemperatureC(8, y);
    const leftCool = engine.getLocalTemperatureC(76, y);
    expect(leftWarm - leftCool).toBeGreaterThan(2.5);

    engine.setHeatingPad('right');
    const rightCool = engine.getLocalTemperatureC(8, y);
    const rightWarm = engine.getLocalTemperatureC(76, y);
    expect(rightWarm - rightCool).toBeGreaterThan(2.5);
  });

  it('cycles selected specimens forward and backward across the colony', () => {
    const engine = new AntColonyEngine(TEST_CONFIG, false, 555);
    const first = engine.selectedAntId;
    const next = engine.cycleSelectedAnt(1);
    expect(next).not.toBeNull();
    expect(next!.id).not.toBe(first);
    const prev = engine.cycleSelectedAnt(-1);
    expect(prev?.id).toBe(first);
  });

  it('evaluates Field Notebook Research Milestones accurately across species', () => {
    const lasius = new AntColonyEngine(TEST_CONFIG, true, 101);
    const lasiusSnap = lasius.getSnapshot();
    const lasiusMilestones = evaluateMilestones(lasiusSnap);
    expect(lasiusMilestones).toHaveLength(6);
    expect(lasiusMilestones.find((m) => m.id === 'species-specialty')?.title).toBe(
      'Abundant Granary'
    );
    expect(lasiusMilestones.find((m) => m.id === 'population-100')?.completed).toBe(true);

    const atta = new AntColonyEngine(
      { colonyName: 'Leafcutters', speciesId: 'atta_cephalotes', substrateId: 'forest_humus' },
      true,
      202
    );
    atta.fungusBiomassPct = 90;
    const attaMilestones = evaluateMilestones(atta.getSnapshot());
    const fungusMilestone = attaMilestones.find((m) => m.id === 'species-specialty');
    expect(fungusMilestone?.title).toBe('Symbiotic Mycelium');
    expect(fungusMilestone?.completed).toBe(true);
  });
});
