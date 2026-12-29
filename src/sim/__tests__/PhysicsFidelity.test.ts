import { describe, expect, it } from 'vitest';
import { checkTrophallaxisEncounters, createAnt } from '../AntBehavior';
import { AntColonyEngine } from '../AntColonyEngine';
import { createMulberry32 } from '../prng';
import { SPATIAL_HASH_COLS, SPATIAL_HASH_ROWS, SpatialHash } from '../SpatialHash';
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
