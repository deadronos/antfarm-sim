import { describe, expect, it } from 'vitest';
import { checkTrophallaxisEncounters, createAnt } from '../AntBehavior';
import { AntColonyEngine } from '../AntColonyEngine';
import { updateSmoothRenderFlip } from '../AntLocomotion';
import { GRID_H, GRID_W } from '../config';
import { FieldSystem } from '../FieldSystem';
import { createMulberry32 } from '../prng';
import { SPATIAL_HASH_COLS, SPATIAL_HASH_ROWS, SpatialHash } from '../SpatialHash';
import { TerrainGrid } from '../TerrainGrid';
import { ColonyConfig, SoilParticle } from '../types';

const BASE_CONFIG: ColonyConfig = {
  colonyName: 'Physics Lab',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

function shortestAngleDiff(a: number, b: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return Math.abs(diff);
}

describe('P2 #18: 2D SpatialHash, lateral separation & O(1) trophallaxis', () => {
  it('queries exact neighbors across bucket boundaries and supports early exit & growth', () => {
    const rng = createMulberry32(1801);
    const hash = new SpatialHash(4); // small initial capacity to test dynamic growth
    expect(hash.cols).toBe(SPATIAL_HASH_COLS);
    expect(hash.rows).toBe(SPATIAL_HASH_ROWS);

    // Place ants straddling bucket boundary x=10, y=10
    const ants = [
      createAnt(1, 'minor', 'forager', 9.5, 9.5, rng),
      createAnt(2, 'minor', 'forager', 10.5, 10.5, rng), // dist ~1.414 (inside r=3)
      createAnt(3, 'minor', 'forager', 12.0, 9.5, rng), // dist 2.5 (inside r=3)
      createAnt(4, 'minor', 'forager', 15.0, 9.5, rng), // dist 5.5 (outside r=3)
      createAnt(5, 'minor', 'forager', 179.9, 119.9, rng), // boundary clamp test
    ];
    hash.rebuild(ants);

    const foundIds: number[] = [];
    hash.forEachInRadius(9.5, 9.5, 3.0, (other) => {
      foundIds.push(other.id);
    });
    expect(foundIds.sort((a, b) => a - b)).toEqual([1, 2, 3]);

    // Early exit stops after first match
    let visitCount = 0;
    hash.forEachInRadius(9.5, 9.5, 3.0, () => {
      visitCount++;
      return true;
    });
    expect(visitCount).toBe(1);
  });

  it('produces oscillation-free right-hand passing bias for oncoming ants and lateral avoidance', () => {
    const rng = createMulberry32(1802);
    const hash = new SpatialHash();

    // Two oncoming ants facing head-on along X axis
    const antA = createAnt(10, 'minor', 'forager', 50, 60, rng);
    antA.angle = 0; // heading East (+X)
    const antB = createAnt(11, 'minor', 'forager', 51.6, 60, rng);
    antB.angle = Math.PI; // heading West (-X)

    hash.rebuild([antA, antB]);

    const steerA = hash.computeSeparationSteer(antA, 2.6);
    const steerB = hash.computeSeparationSteer(antB, 2.6);

    // Both oncoming ants yield to their own right (+1) so they pass cleanly without mirror oscillation
    expect(steerA).toBeGreaterThan(0);
    expect(steerB).toBeGreaterThan(0);
    expect(Math.abs(steerA)).toBeLessThanOrEqual(0.58);
    expect(Math.abs(steerB)).toBeLessThanOrEqual(0.58);

    // Neighbor to the right (+Y when heading East) steers left (< 0)
    const antRight = createAnt(12, 'minor', 'forager', 51.0, 61.0, rng);
    antRight.angle = 0;
    hash.rebuild([antA, antRight]);
    expect(hash.computeSeparationSteer(antA, 2.6)).toBeLessThan(0);

    // Trailing neighbor behind antA produces zero steer
    const antBehind = createAnt(13, 'minor', 'forager', 48.5, 60, rng);
    antBehind.angle = 0;
    hash.rebuild([antA, antBehind]);
    expect(hash.computeSeparationSteer(antA, 2.6)).toBe(0);
  });

  it('separates oncoming tunnel ants smoothly in live simulation without violating turn-rate bounds', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, false, 1803);
    // Carve a wide horizontal test corridor deep in solid soil
    for (let x = 50; x <= 110; x += 3) {
      engine.terrain.carveSmoothOval(x, 60, 4.0, 4.0, true);
    }
    engine.nav.rebuild(engine.terrain, engine.chambers);

    const antA = engine.ants.find((a) => a.caste === 'minor')!;
    const antB = engine.ants.find((a) => a.caste === 'minor' && a.id !== antA.id)!;
    antA.task = 'foraging';
    antA.carrying = 'none';
    antA.x = 74;
    antA.y = 60;
    antA.angle = 0;
    antA.targetX = 104;
    antA.targetY = 60;
    antA.stateTimer = 30;

    antB.task = 'foraging';
    antB.carrying = 'none';
    antB.x = 78;
    antB.y = 60;
    antB.angle = Math.PI;
    antB.targetX = 54;
    antB.targetY = 60;
    antB.stateTimer = 30;

    let prevA = antA.angle;
    let prevB = antB.angle;
    let maxLateralSeparation = 0;

    for (let i = 0; i < 60; i++) {
      engine.step(1 / 60, 1);
      expect(shortestAngleDiff(prevA, antA.angle)).toBeLessThan(0.45);
      expect(shortestAngleDiff(prevB, antB.angle)).toBeLessThan(0.45);
      prevA = antA.angle;
      prevB = antB.angle;
      maxLateralSeparation = Math.max(maxLateralSeparation, Math.abs(antA.y - antB.y));
    }

    // Lateral separation should have nudged them onto distinct vertical lanes as they passed
    expect(maxLateralSeparation).toBeGreaterThan(0.15);
  });

  it('performs O(1) spatial-hash trophallaxis for Queen and worker pairs', () => {
    const rng = createMulberry32(1804);
    const hash = new SpatialHash();

    const queen = createAnt(1, 'queen', 'queen', 86, 86, rng);
    queen.crop = 0.4;

    const nurse = createAnt(2, 'minor', 'nurse', 89, 86, rng); // 3.0 units from queen (< 5.5)
    nurse.crop = 0.85;
    nurse.carrying = 'none';
    nurse.task = 'tending_brood';

    const donor = createAnt(3, 'minor', 'forager', 40, 60, rng);
    donor.crop = 0.9;
    donor.carrying = 'none';
    donor.task = 'foraging';

    const hungry = createAnt(4, 'minor', 'excavator', 42.5, 60, rng); // 2.5 units from donor (< 4.5)
    hungry.crop = 0.2;
    hungry.carrying = 'none';
    hungry.task = 'digging';

    const distant = createAnt(5, 'minor', 'excavator', 150, 90, rng);
    distant.crop = 0.15;

    const ants = [queen, nurse, donor, hungry, distant];
    hash.rebuild(ants);

    const particles: SoilParticle[] = [];
    checkTrophallaxisEncounters(ants, hash, 0, (p) => particles.push(p));

    // Nurse fed the Queen
    expect(nurse.task).toBe('trophallaxis');
    expect(nurse.partnerId).toBe(queen.id);
    expect(queen.crop).toBeGreaterThan(0.4);

    // Donor paired with nearby hungry worker (and NOT distant worker)
    expect(donor.task).toBe('trophallaxis');
    expect(donor.partnerId).toBe(hungry.id);
    expect(hungry.task).toBe('trophallaxis');
    expect(hungry.partnerId).toBe(donor.id);
    expect(distant.task).not.toBe('trophallaxis');
    expect(particles.length).toBe(2);
  });
});

describe('P2 #19: Cavity-aware pheromone diffusion & soil-only moisture percolation', () => {
  it('confines pheromone diffusion to open cavities and blocks bleed-through across solid soil walls', () => {
    const terrain = new TerrainGrid();
    terrain.soil.fill(1.0); // Solid earth everywhere
    terrain.surfaceY.fill(22);

    // Carve two parallel open chambers separated by a 1-cell solid rock/soil wall (x = 60)
    for (let y = 55; y <= 65; y++) {
      for (let x = 45; x <= 59; x++) {
        terrain.soil[y * GRID_W + x] = 0; // Left chamber
      }
      for (let x = 61; x <= 75; x++) {
        terrain.soil[y * GRID_W + x] = 0; // Right chamber
      }
    }

    const fields = new FieldSystem();
    fields.initMoisture(terrain, 'sandy_loam');
    fields.depositPheromone(59, 60, 'alarm', 1.0);
    fields.depositPheromone(58, 60, 'food', 1.0);

    for (let step = 0; step < 15; step++) {
      fields.stepPheromonesAndMoisture(terrain, 'sandy_loam');
    }

    // Scents diffused freely into adjacent open cells inside the left chamber
    expect(fields.samplePheromone(58, 60, 'alarm')).toBeGreaterThan(0.02);
    expect(fields.samplePheromone(57, 60, 'food')).toBeGreaterThan(0.01);
    expect(fields.samplePheromone(59, 60, 'food')).toBeGreaterThan(0.01);

    // Solid wall (x = 60) and isolated right chamber (x >= 61) remain strictly zero (zero bleed-through)
    expect(fields.samplePheromone(60, 60, 'alarm')).toBe(0);
    expect(fields.samplePheromone(61, 60, 'alarm')).toBe(0);
    expect(fields.samplePheromone(60, 60, 'food')).toBe(0);
    expect(fields.samplePheromone(61, 60, 'food')).toBe(0);
  });

  it('percolates moisture through solid soil without teleporting across air cavities and evaporates faster on exposed walls', () => {
    const terrain = new TerrainGrid();
    terrain.soil.fill(1.0);
    terrain.surfaceY.fill(22);

    // Carve a wide horizontal air cavity at y = 55..62, x = 50..70
    for (let y = 55; y <= 62; y++) {
      for (let x = 50; x <= 70; x++) {
        terrain.soil[y * GRID_W + x] = 0;
      }
    }

    const fields = new FieldSystem();
    fields.moisture.fill(0.35);

    // Saturate the soil ceiling slab directly above the cavity (y = 50..54, x = 48..72)
    for (let y = 50; y <= 54; y++) {
      for (let x = 48; x <= 72; x++) {
        fields.moisture[y * GRID_W + x] = 0.92;
      }
    }

    const floorCenterBefore = fields.sampleMoisture(60, 63);
    const flankWallBefore = fields.sampleMoisture(49, 55);

    for (let step = 0; step < 20; step++) {
      fields.stepPheromonesAndMoisture(terrain, 'sandy_loam');
    }

    // Water must NOT teleport across the empty air cavity onto the center of the chamber floor
    expect(fields.sampleMoisture(60, 63)).toBeLessThanOrEqual(floorCenterBefore);
    // Water routes diagonally/laterally around the cavity into the flanking solid soil wall
    expect(fields.sampleMoisture(49, 55)).toBeGreaterThan(flankWallBefore + 0.05);

    // Exposed tunnel wall soil evaporates faster than deep sealed interior soil
    const exposedFields = new FieldSystem();
    exposedFields.moisture.fill(0.65);
    for (let step = 0; step < 25; step++) {
      exposedFields.stepPheromonesAndMoisture(terrain, 'sandy_loam');
    }
    const exposedWallMoisture = exposedFields.sampleMoisture(49, 58); // adjacent to air cavity
    const deepInteriorMoisture = exposedFields.sampleMoisture(20, 90); // surrounded by solid soil
    expect(exposedWallMoisture).toBeLessThan(deepInteriorMoisture);
  });
});

describe('P2 #20: Mass-conserving sand collapse, food drop gravity & soil-normal alignment', () => {
  it('conserves total soil mass by depositing slumped ceiling sand onto the floor below', () => {
    const terrain = new TerrainGrid();
    terrain.soil.fill(1.0);
    terrain.surfaceY.fill(22);

    // Carve a wide chamber (y = 55..66, x = 30..150) so ceiling overhang cells exist across the grid
    for (let y = 55; y <= 66; y++) {
      for (let x = 30; x <= 150; x++) {
        terrain.soil[y * GRID_W + x] = 0;
      }
    }

    const dryMoisture = new Float32Array(GRID_W * GRID_H);
    dryMoisture.fill(0.25);

    const sumSoil = (): number => {
      let total = 0;
      for (let i = 0; i < terrain.soil.length; i++) total += terrain.soil[i];
      return total;
    };

    const massBefore = sumSoil();
    const rng = createMulberry32(2001);
    const particles: SoilParticle[] = [];

    let collapsed = false;
    for (let tries = 0; tries < 200; tries++) {
      if (
        terrain.stepGeotechnicalSettling('sandy_loam', 30, dryMoisture, rng, (p) =>
          particles.push(p)
        )
      ) {
        collapsed = true;
        break;
      }
    }

    expect(collapsed).toBe(true);
    expect(particles.length).toBeGreaterThan(0);

    const massAfter = sumSoil();
    // Exact soil mass conservation (within float32 accumulation tolerance)
    expect(Math.abs(massAfter - massBefore)).toBeLessThan(1e-3);

    // Verify floor below the collapsed ceiling particle gained talus mass
    const p = particles[0];
    let floorZoneGain = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let ty = 64; ty <= 66; ty++) {
        floorZoneGain += terrain.soil[ty * GRID_W + Math.round(p.x) + dx];
      }
    }
    expect(floorZoneGain).toBeGreaterThan(0.1);
  });

  it('applies smooth floor-settling gravity to foodDrops when underlying soil is excavated', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, false, 2002);
    engine.foodDrops = [];

    const dropX = 65;
    engine.dropFoodAt(dropX, 18, 'honeydew');
    expect(engine.foodDrops.length).toBe(1);
    const initialY = engine.foodDrops[0].y;

    // Excavate a vertical pit directly underneath the food drop
    const surfY = engine.getSurfaceY(dropX);
    engine.carveAt(dropX, surfY + 2, 4.5, false);
    engine.carveAt(dropX, surfY + 8, 5.0, false);

    const expectedFloor = engine.findFloorY(dropX, initialY) - 0.45;
    expect(expectedFloor).toBeGreaterThan(initialY + 4);

    for (let i = 0; i < 60; i++) {
      engine.step(0.04, 1);
    }

    expect(engine.foodDrops[0].y).toBeGreaterThan(initialY + 4);
    expect(Math.abs(engine.foodDrops[0].y - expectedFloor)).toBeLessThan(0.5);
  });

  it('computes smooth soil-normal alignment for floors, domed ceilings, and back-wall clinging', () => {
    const terrain = new TerrainGrid();
    terrain.soil.fill(1.0);
    terrain.surfaceY.fill(22);

    // Carve an open chamber at y = 55..70, x = 50..90
    for (let y = 55; y <= 70; y++) {
      for (let x = 50; x <= 90; x++) {
        terrain.soil[y * GRID_W + x] = 0;
      }
    }

    const grad = { gx: 0, gy: 0 };
    // Near floor (y = 69.5): soil is below (+Y)
    const floorMag = terrain.sampleSoilGradientOut(70, 69.5, grad);
    expect(floorMag).toBeGreaterThan(0.5);
    expect(grad.gy).toBeGreaterThan(0);

    // Near ceiling (y = 55.5): soil is above (-Y)
    const ceilMag = terrain.sampleSoilGradientOut(70, 55.5, grad);
    expect(ceilMag).toBeGreaterThan(0.5);
    expect(grad.gy).toBeLessThan(0);

    const rng = createMulberry32(2003);
    const ant = createAnt(1, 'minor', 'forager', 70, 69.5, rng);
    ant.angle = 0; // walking East
    ant.z = 0;

    // On floor walking East -> wallRoll converges to ~0.35
    for (let i = 0; i < 40; i++) updateSmoothRenderFlip(ant, 0.05, terrain);
    expect(ant.wallRoll).toBeLessThan(0.6);

    // Move to domed ceiling walking East -> wallRoll smoothly flips to ~PI - 0.35 (legs on ceiling!)
    ant.y = 55.5;
    for (let i = 0; i < 40; i++) updateSmoothRenderFlip(ant, 0.05, terrain);
    expect(ant.wallRoll).toBeGreaterThan(Math.PI - 0.6);

    // Clinging to back wall (z = -0.58) -> wallRoll smoothly blends to ~PI/2
    ant.y = 62;
    ant.z = -0.58;
    for (let i = 0; i < 40; i++) updateSmoothRenderFlip(ant, 0.05, terrain);
    expect(Math.abs(ant.wallRoll - Math.PI * 0.5)).toBeLessThan(0.15);

    // Full engine invariant check: surfaceNormalAngle & wallRoll always finite and bounded
    const engine = new AntColonyEngine(BASE_CONFIG, true, 2004);
    for (let i = 0; i < 120; i++) {
      engine.step(1 / 60, 2);
    }
    for (const a of engine.ants) {
      expect(Number.isFinite(a.surfaceNormalAngle)).toBe(true);
      expect(Number.isFinite(a.wallRoll)).toBe(true);
      expect(a.wallRoll).toBeGreaterThanOrEqual(0.2);
      expect(a.wallRoll).toBeLessThanOrEqual(Math.PI - 0.2);
    }
  });
});
