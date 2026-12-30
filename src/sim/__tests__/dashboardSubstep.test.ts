import { describe, expect, it } from 'vitest';
import { AntColonyEngine } from '../AntColonyEngine';
import { ColonyConfig, SimSpeed } from '../types';

const BASE_CONFIG: ColonyConfig = {
  colonyName: 'Substep Test Formicarium',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

const MAX_ELAPSED_S = 0.25;
const MAX_SUBSTEP_S = 0.044;

function stepBounded(engine: AntColonyEngine, elapsedSec: number, speed: SimSpeed): void {
  if (speed <= 0) return;
  let remaining = Math.min(MAX_ELAPSED_S, Math.max(0, elapsedSec));
  while (remaining > 1e-6) {
    const dt = Math.min(remaining, MAX_SUBSTEP_S);
    engine.step(dt, speed);
    remaining -= dt;
  }
}

describe('Dashboard bounded substepping', () => {
  it('advances simulation at true 1x/2x/4x speed instead of clamping to 0.045s', () => {
    const clampedEngine = new AntColonyEngine(BASE_CONFIG, false, 101);
    clampedEngine.step(0.25, 1);
    expect(clampedEngine.elapsedSimSeconds).toBeCloseTo(0.045, 5);

    const speeds: SimSpeed[] = [1, 2, 4];
    for (const speed of speeds) {
      const eng = new AntColonyEngine(BASE_CONFIG, false, 101);
      stepBounded(eng, 0.22, speed);
      expect(eng.elapsedSimSeconds).toBeCloseTo(0.22 * speed, 5);
    }

    const paused = new AntColonyEngine(BASE_CONFIG, false, 101);
    stepBounded(paused, 0.22, 0);
    expect(paused.elapsedSimSeconds).toBe(0);
  });

  it('caps large elapsed intervals at 0.25s to prevent catch-up stalls', () => {
    const eng = new AntColonyEngine(BASE_CONFIG, false, 202);
    stepBounded(eng, 2.5, 2);
    expect(eng.elapsedSimSeconds).toBeCloseTo(MAX_ELAPSED_S * 2, 5);
  });
});
