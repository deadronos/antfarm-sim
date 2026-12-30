import { describe, expect, it } from 'vitest';
import { AntColonyEngine } from '../AntColonyEngine';
import { ColonyConfig, SimSpeed } from '../types';

const BASE_CONFIG: ColonyConfig = {
  colonyName: 'Substep Test Formicarium',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

const MAX_ELAPSED_S = 0.25;

describe('Dashboard bounded substepping', () => {
  it('advances simulation at true 1x/2x/4x speed instead of clamping to 0.045s', () => {
    const clampedEngine = new AntColonyEngine(BASE_CONFIG, false, 101);
    clampedEngine.step(0.25, 1);
    expect(clampedEngine.elapsedSimSeconds).toBeCloseTo(0.045, 5);

    const speeds: SimSpeed[] = [1, 2, 4];
    for (const speed of speeds) {
      const eng = new AntColonyEngine(BASE_CONFIG, false, 101);
      eng.stepBounded(0.22, speed, MAX_ELAPSED_S);
      expect(eng.elapsedSimSeconds).toBeCloseTo(0.22 * speed, 5);
    }

    const paused = new AntColonyEngine(BASE_CONFIG, false, 101);
    paused.stepBounded(0.22, 0, MAX_ELAPSED_S);
    expect(paused.elapsedSimSeconds).toBe(0);
  });

  it('caps large elapsed intervals at 0.25s to prevent catch-up stalls', () => {
    const eng = new AntColonyEngine(BASE_CONFIG, false, 202);
    eng.stepBounded(2.5, 2, MAX_ELAPSED_S);
    expect(eng.elapsedSimSeconds).toBeCloseTo(MAX_ELAPSED_S * 2, 5);
  });
});
