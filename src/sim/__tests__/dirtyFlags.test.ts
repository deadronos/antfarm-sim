import { describe, expect, it } from 'vitest';
import { AntColonyEngine } from '../AntColonyEngine';
import { GRID_D, GRID_H, GRID_W } from '../config';
import { deserializeColony, serializeColony } from '../persistence';
import { createMulberry32 } from '../prng';
import {
  CHUNK_D,
  CHUNK_H,
  CHUNK_W,
  CHUNKS_X,
  CHUNKS_Y,
  CHUNKS_Z,
  TerrainGrid,
} from '../TerrainGrid';
import { ColonyConfig } from '../types';

const TEST_CONFIG: ColonyConfig = {
  colonyName: 'Dirty Flag Test Colony',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

describe('TerrainGrid grain dirty flags (#42)', () => {
  it('initializes, resets, and marks all chunks with both grainsDirty and grainColorsDirty', () => {
    const terrain = new TerrainGrid();
    expect(terrain.grainsDirty).toBe(true);
    expect(terrain.grainColorsDirty).toBe(true);

    terrain.grainsDirty = false;
    terrain.grainColorsDirty = false;
    terrain.reset();
    expect(terrain.grainsDirty).toBe(true);
    expect(terrain.grainColorsDirty).toBe(true);

    terrain.grainsDirty = false;
    terrain.grainColorsDirty = false;
    terrain.markAllChunksDirty();
    expect(terrain.grainsDirty).toBe(true);
    expect(terrain.grainColorsDirty).toBe(true);
  });

  it('sets grainsDirty and grainColorsDirty on spawnFineGrains only when count > 0', () => {
    const rng = createMulberry32(4201);
    const terrain = new TerrainGrid();
    terrain.grainsDirty = false;
    terrain.grainColorsDirty = false;

    terrain.spawnFineGrains(30, 20, 30, 0, 'sandy_loam', rng);
    expect(terrain.grainsDirty).toBe(false);
    expect(terrain.grainColorsDirty).toBe(false);

    terrain.spawnFineGrains(30, 20, 30, 5, 'sandy_loam', rng);
    expect(terrain.grainsDirty).toBe(true);
    expect(terrain.grainColorsDirty).toBe(true);
  });

  it('sets only grainsDirty when waking resting grains near a disturbed region', () => {
    const rng = createMulberry32(4202);
    const terrain = new TerrainGrid();
    terrain.generateTerrainAndNest('sandy_loam', 'lasius_niger', false, rng);
    terrain.grainsDirty = false;
    terrain.grainColorsDirty = false;

    // Far outside any grain position (corner outside bounds)
    terrain.wakeGrainsNear(-50, -50, -50, 1);
    expect(terrain.grainsDirty).toBe(false);
    expect(terrain.grainColorsDirty).toBe(false);

    const sample = terrain.grains[0];
    expect(sample).toBeDefined();
    terrain.wakeGrainsNear(sample.x, sample.y, sample.z, 2);
    expect(sample.active).toBe(true);
    expect(terrain.grainsDirty).toBe(true);
    expect(terrain.grainColorsDirty).toBe(false);
  });

  it('skips grainsDirty when paused or when all grains are resting, and marks only grainsDirty during motion/settle', () => {
    const rng = createMulberry32(4203);
    const terrain = new TerrainGrid();
    terrain.soil.fill(0);
    terrain.grains = [
      {
        x: 20,
        y: GRID_H - 3.5,
        z: 20,
        vx: 0,
        vy: 0,
        vz: 0,
        color: 0xffffff,
        size: 0.6,
        active: false,
        age: 0,
      },
    ];
    terrain.grainsDirty = false;
    terrain.grainColorsDirty = false;

    // Resting grain -> no upload needed
    terrain.stepFineGrains(0.016, rng);
    expect(terrain.grainsDirty).toBe(false);
    expect(terrain.grainColorsDirty).toBe(false);

    // Activate grain, paused (dt = 0) -> no upload needed
    terrain.grains[0].active = true;
    terrain.stepFineGrains(0, rng);
    expect(terrain.grainsDirty).toBe(false);
    expect(terrain.grainColorsDirty).toBe(false);

    // Stepping active grain marks grainsDirty only (colors unchanged)
    terrain.stepFineGrains(0.03, rng);
    expect(terrain.grainsDirty).toBe(true);
    expect(terrain.grainColorsDirty).toBe(false);

    // Step until settled against floor, then confirm subsequent idle ticks stay clean
    let guard = 0;
    while (terrain.grains[0].active && guard++ < 200) {
      terrain.grainsDirty = false;
      terrain.stepFineGrains(0.03, rng);
      expect(terrain.grainsDirty).toBe(true);
      expect(terrain.grainColorsDirty).toBe(false);
    }
    expect(terrain.grains[0].active).toBe(false);

    terrain.grainsDirty = false;
    terrain.stepFineGrains(0.03, rng);
    expect(terrain.grainsDirty).toBe(false);
    expect(terrain.grainColorsDirty).toBe(false);
  });

  it('sets grainsDirty and grainColorsDirty after deserializing a saved colony', () => {
    const src = new AntColonyEngine(TEST_CONFIG, false, 4204);
    const snapshot = serializeColony(src);

    const dst = new AntColonyEngine(TEST_CONFIG, false, 4205);
    dst.terrain.grainsDirty = false;
    dst.terrain.grainColorsDirty = false;

    const result = deserializeColony(dst, snapshot);
    expect(result.ok).toBe(true);
    expect(dst.terrain.grainsDirty).toBe(true);
    expect(dst.terrain.grainColorsDirty).toBe(true);
  });

  it('keeps chunk dirty marking localized to interior chunks without touching wall chunks', () => {
    const terrain = new TerrainGrid();
    terrain.chunkDirty.fill(0);

    const interiorX = Math.floor(GRID_W / 2);
    const interiorY = Math.floor(GRID_H / 2);
    const interiorZ = Math.floor(GRID_D / 2);
    terrain.markRegionDirty(
      interiorX,
      interiorX,
      interiorY,
      interiorY,
      interiorZ,
      interiorZ
    );

    const dirtyCoords: Array<{ cx: number; cy: number; cz: number }> = [];
    for (let cz = 0; cz < CHUNKS_Z; cz++) {
      for (let cy = 0; cy < CHUNKS_Y; cy++) {
        for (let cx = 0; cx < CHUNKS_X; cx++) {
          if (terrain.chunkDirty[terrain.chunkIndex(cx, cy, cz)]) {
            dirtyCoords.push({ cx, cy, cz });
          }
        }
      }
    }

    expect(dirtyCoords.length).toBeGreaterThan(0);
    for (const { cx, cy, cz } of dirtyCoords) {
      expect(cx).toBeGreaterThan(0);
      expect(cx).toBeLessThan(CHUNKS_X - 1);
      expect(cz).toBeGreaterThan(0);
      expect(cz).toBeLessThan(CHUNKS_Z - 1);
      expect(cy * CHUNK_H).toBeLessThan(GRID_H);
      expect(cx * CHUNK_W).toBeLessThan(GRID_W);
      expect(cz * CHUNK_D).toBeLessThan(GRID_D);
    }
  });
});
