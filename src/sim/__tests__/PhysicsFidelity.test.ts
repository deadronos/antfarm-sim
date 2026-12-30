import { describe, expect, it } from 'vitest';
import { checkTrophallaxisEncounters, createAnt } from '../AntBehavior';
import { AntColonyEngine } from '../AntColonyEngine';
import { updateSmoothSurfaceNormal3D } from '../AntLocomotion';
import { FIELD_H, FIELD_W, GRID_D, GRID_H, GRID_W } from '../config';
import { FieldSystem } from '../FieldSystem';
import { createMulberry32 } from '../prng';
import { SPATIAL_HASH_COLS, SPATIAL_HASH_LAYERS, SPATIAL_HASH_ROWS, SpatialHash } from '../SpatialHash';
import { TerrainGrid } from '../TerrainGrid';
import { ColonyConfig, SoilParticle } from '../types';

const BASE_CONFIG: ColonyConfig = {
  colonyName: '3D Granular Physics Lab',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

describe('3D SpatialHash, 3D separation & O(1) trophallaxis', () => {
  it('queries exact 3D neighbors across bucket boundaries and supports early exit & growth', () => {
    const rng = createMulberry32(1801);
    const hash = new SpatialHash(4);
    expect(hash.cols).toBe(SPATIAL_HASH_COLS);
    expect(hash.rows).toBe(SPATIAL_HASH_ROWS);
    expect(hash.layers).toBe(SPATIAL_HASH_LAYERS);

    const ants = [
      createAnt(1, 'minor', 'forager', 9.5, 9.5, 10.0, rng),
      createAnt(2, 'minor', 'forager', 10.5, 10.5, 10.5, rng), // dist ~1.5 (inside r=3)
      createAnt(3, 'minor', 'forager', 12.0, 9.5, 10.0, rng), // dist 2.5 (inside r=3)
      createAnt(4, 'minor', 'forager', 9.5, 9.5, 15.5, rng), // dist 5.5 in Z (outside r=3)
      createAnt(5, 'minor', 'forager', GRID_W - 0.1, GRID_H - 0.1, GRID_D - 0.1, rng),
    ];
    hash.rebuild(ants);

    const foundIds: number[] = [];
    hash.forEachInRadius(9.5, 9.5, 10.0, 3.0, (other) => {
      foundIds.push(other.id);
    });
    expect(foundIds.sort((a, b) => a - b)).toEqual([1, 2, 3]);

    let visitCount = 0;
    hash.forEachInRadius(9.5, 9.5, 10.0, 3.0, () => {
      visitCount++;
      return true;
    });
    expect(visitCount).toBe(1);
  });

  it('computes bounded 3D separation steering between nearby ants', () => {
    const rng = createMulberry32(1802);
    const hash = new SpatialHash();

    const antA = createAnt(10, 'minor', 'forager', 30, 30, 30, rng);
    const antB = createAnt(11, 'minor', 'forager', 31.0, 30, 30.5, rng);
    hash.rebuild([antA, antB]);

    const sep = { dx: 0, dy: 0, dz: 0 };
    hash.computeSeparation3D(antA, sep, 2.5);
    expect(sep.dx).toBeLessThan(0);
    expect(sep.dz).toBeLessThan(0);
    expect(Math.hypot(sep.dx, sep.dy, sep.dz)).toBeLessThanOrEqual(0.66);
  });

  it('performs O(1) 3D spatial-hash trophallaxis for Queen and worker pairs', () => {
    const rng = createMulberry32(1804);
    const hash = new SpatialHash();

    const queen = createAnt(1, 'queen', 'queen', 36, 44, 52, rng);
    queen.crop = 0.4;

    const nurse = createAnt(2, 'minor', 'nurse', 38.5, 44, 52, rng);
    nurse.crop = 0.85;
    nurse.carrying = 'none';
    nurse.task = 'tending_brood';

    const donor = createAnt(3, 'minor', 'forager', 20, 30, 20, rng);
    donor.crop = 0.9;
    donor.carrying = 'none';
    donor.task = 'foraging';

    const hungry = createAnt(4, 'minor', 'excavator', 21.8, 30, 20.5, rng);
    hungry.crop = 0.2;
    hungry.carrying = 'none';
    hungry.task = 'digging';

    const distant = createAnt(5, 'minor', 'excavator', 70, 50, 10, rng);
    distant.crop = 0.15;

    const ants = [queen, nurse, donor, hungry, distant];
    hash.rebuild(ants);

    const particles: SoilParticle[] = [];
    checkTrophallaxisEncounters(ants, hash, 0, (p) => particles.push(p));

    expect(nurse.task).toBe('trophallaxis');
    expect(nurse.partnerId).toBe(queen.id);
    expect(queen.crop).toBeGreaterThan(0.4);
    expect(particles.length).toBeGreaterThanOrEqual(1);
  });
});

describe('3D Cavity-aware pheromone diffusion & soil-only moisture percolation', () => {
  it('confines 3D pheromone diffusion to open cavities and blocks bleed-through across solid walls', () => {
    const terrain = new TerrainGrid();
    terrain.soil.fill(1.0);
    terrain.surfaceY.fill(12);

    // Carve two parallel 3D chambers separated by a solid soil wall at x = 40..41
    for (let z = 20; z <= 36; z++) {
      for (let y = 26; y <= 36; y++) {
        for (let x = 24; x <= 39; x++) {
          terrain.soil[terrain.idx(x, y, z)] = 0;
        }
        for (let x = 42; x <= 58; x++) {
          terrain.soil[terrain.idx(x, y, z)] = 0;
        }
      }
    }

    const fields = new FieldSystem();
    fields.initMoisture(terrain, 'sandy_loam');
    fields.depositPheromone(37, 31, 28, 'alarm', 1.0);
    fields.depositPheromone(37, 31, 28, 'food', 1.0);

    for (let step = 0; step < 12; step++) {
      fields.stepPheromonesAndMoisture(terrain, 'sandy_loam');
    }

    // Scents diffuse in X, Y, and Z inside the left 3D chamber
    expect(fields.samplePheromone(35, 31, 28, 'alarm')).toBeGreaterThan(0.01);
    expect(fields.samplePheromone(37, 31, 30, 'food')).toBeGreaterThan(0.01);

    // Solid wall (x = 40..41) and isolated right chamber (x >= 42) remain strictly zero
    expect(fields.samplePheromone(41, 31, 28, 'alarm')).toBe(0);
    expect(fields.samplePheromone(45, 31, 28, 'alarm')).toBe(0);
    expect(fields.samplePheromone(45, 31, 28, 'food')).toBe(0);
  });

  it('percolates moisture through solid 3D soil without teleporting across air cavities', () => {
    const terrain = new TerrainGrid();
    terrain.soil.fill(1.0);
    terrain.surfaceY.fill(12);

    // Carve a 3D air chamber at x=30..50, y=30..38, z=20..40
    for (let z = 20; z <= 40; z++) {
      for (let y = 30; y <= 38; y++) {
        for (let x = 30; x <= 50; x++) {
          terrain.soil[terrain.idx(x, y, z)] = 0;
        }
      }
    }

    const fields = new FieldSystem();
    fields.moisture.fill(0.35);

    // Saturate the 3D ceiling slab above the cavity (fy = 12..14)
    for (let fz = 9; fz <= 21; fz++) {
      for (let fy = 12; fy <= 14; fy++) {
        for (let fx = 14; fx <= 26; fx++) {
          fields.moisture[(fz * FIELD_H + fy) * FIELD_W + fx] = 0.92;
        }
      }
    }

    const floorBefore = fields.sampleMoisture(40, 41, 30);
    const flankBefore = fields.sampleMoisture(28, 31, 30);

    for (let step = 0; step < 20; step++) {
      fields.stepPheromonesAndMoisture(terrain, 'sandy_loam');
    }

    // Water must NOT teleport across air cavity onto floor center
    expect(fields.sampleMoisture(40, 41, 30)).toBeLessThanOrEqual(floorBefore);
    // Water routes laterally/diagonally into flanking solid soil wall
    expect(fields.sampleMoisture(28, 31, 30)).toBeGreaterThan(flankBefore + 0.04);
  });
});

describe('3D Granular earth physics: mass-conserving collapse, fine-grain ballistics & 3D surface normals', () => {
  it('conserves total 3D soil mass on dry ceiling slump and spawns fine ballistic sand grains', () => {
    const terrain = new TerrainGrid();
    terrain.soil.fill(1.0);
    terrain.surfaceY.fill(12);

    // Carve an open 3D test chamber at x=28..52, y=28..42, z=20..40
    for (let z = 20; z <= 40; z++) {
      for (let y = 28; y <= 42; y++) {
        for (let x = 28; x <= 52; x++) {
          terrain.soil[terrain.idx(x, y, z)] = 0;
        }
      }
    }

    const sumSoil = (): number => {
      let total = 0;
      for (let i = 0; i < terrain.soil.length; i++) total += terrain.soil[i];
      return total;
    };

    const massBefore = sumSoil();
    const grainsBefore = terrain.grains.length;
    const rng = createMulberry32(2026);
    const particles: SoilParticle[] = [];

    let collapsed = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (
        terrain.stepGeotechnicalSettling(
          'sandy_loam',
          28,
          () => 0.25,
          rng,
          (p) => particles.push(p)
        )
      ) {
        collapsed = true;
        break;
      }
    }

    expect(collapsed).toBe(true);
    expect(terrain.grains.length).toBeGreaterThan(grainsBefore);
    expect(Math.abs(sumSoil() - massBefore)).toBeLessThan(1e-3);

    // Step fine ballistic grains under 3D gravity and verify they fall and settle cleanly
    // without introducing positive mass drift into the 3D soil field
    const massAfterCollapse = sumSoil();
    for (let i = 0; i < 120; i++) {
      terrain.stepFineGrains(0.03, rng);
    }
    const settledCount = terrain.grains.filter((g) => !g.active).length;
    expect(settledCount).toBeGreaterThan(0);
    expect(Math.abs(sumSoil() - massAfterCollapse)).toBeLessThan(1e-5);
  });

  it('settles food drops onto the new 3D floor when underlying soil is excavated', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, false, 2002);
    const fx = 28;
    const fz = 36;
    const surfY = engine.getSurfaceY(fx, fz);
    engine.dropFoodAt(fx, surfY - 0.5, 'seed', fz);
    const drop = engine.foodDrops[engine.foodDrops.length - 1];
    const initialY = drop.y;

    engine.carveAt(fx, surfY + 2, 4.0, false, fz);
    engine.carveAt(fx, surfY + 5, 4.0, false, fz);
    for (let i = 0; i < 60; i++) {
      engine.step(0.03, 1);
    }

    expect(drop.y).toBeGreaterThan(initialY + 2.0);
  });

  it('computes smooth 3D outward soil normals for floors, curved walls, and ceilings', () => {
    const terrain = new TerrainGrid();
    terrain.soil.fill(1.0);
    terrain.surfaceY.fill(12);
    terrain.carveOrganicChamber3D(42, 34, 30, 8, 5, 7);

    const rng = createMulberry32(2003);
    const ant = createAnt(1, 'minor', 'forager', 42, 37, 30, rng);

    // On chamber floor: outward normal points skyward (normY < -0.5 in Y-down grid)
    for (let i = 0; i < 30; i++) {
      updateSmoothSurfaceNormal3D(ant, 0.05, terrain);
    }
    expect(ant.normY).toBeLessThan(-0.5);

    // On chamber ceiling: outward normal points downward into cavity (normY > 0.4)
    ant.y = 29.8;
    for (let i = 0; i < 40; i++) {
      updateSmoothSurfaceNormal3D(ant, 0.05, terrain);
    }
    expect(ant.normY).toBeGreaterThan(0.4);
  });

  it('generates genuine 3D tunnels spanning X, Y, and Z directions inside the container', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, true, 3001);
    let minZ = GRID_D;
    let maxZ = 0;
    for (const ch of engine.chambers) {
      minZ = Math.min(minZ, ch.z);
      maxZ = Math.max(maxZ, ch.z);
    }
    // Chambers span deep back glass to front glass (at least 35 cells of Z depth!)
    expect(maxZ - minZ).toBeGreaterThan(35);
    // Fine granular sand grains are seeded across 3D topsoil and chamber floors
    expect(engine.terrain.grains.length).toBeGreaterThan(1500);

    // Alarm triggered at the central hub (open 3D cavity) diffuses cleanly into adjacent tunnel air
    const hub = engine.chambers.find((c) => c.id === 'hub') || engine.chambers[0];
    expect(engine.isAir(hub.x, hub.y, hub.z)).toBe(true);
    engine.fields.alarmPheromone.fill(0);
    engine.triggerAlarm(hub.x, hub.y, hub.z);
    for (let i = 0; i < 6; i++) {
      engine.fields.stepPheromonesAndMoisture(engine.terrain, engine.substrateId);
    }
    expect(engine.fields.samplePheromone(hub.x, hub.y, hub.z, 'alarm')).toBeGreaterThan(0.15);
  });
});
