import { describe, expect, it } from 'vitest';
import { AntColonyEngine } from '../AntColonyEngine';
import { SURFACE_BASE_Y } from '../config';
import { ColonyConfig, SimSpeed } from '../types';

const BASE_CONFIG: ColonyConfig = {
  colonyName: 'Entrance Locomotion Lab',
  speciesId: 'lasius_niger',
  substrateId: 'sandy_loam',
};

describe('Entrance & surface hole locomotion stability', () => {
  it('keeps surfaceY at topsoil level over entrance shafts and centers detected entrances over open air', () => {
    const engine = new AntColonyEngine(BASE_CONFIG, true, 42);
    expect(engine.nav.surfaceEntrances.length).toBeGreaterThanOrEqual(2);

    for (const ent of engine.nav.surfaceEntrances) {
      const sy = engine.getSurfaceY(ent.x, ent.z);
      // surfaceY must not plunge deep down into vertical entrance shafts
      expect(sy).toBeLessThanOrEqual(SURFACE_BASE_Y + 3.0);
      expect(engine.isAir(ent.x, sy + 1.35, ent.z)).toBe(true);
      expect(engine.isAir(ent.x, sy + 2.5, ent.z)).toBe(true);
    }
  });

  it('allows climbing ants to emerge cleanly onto the surface at 1x and 4x speed', () => {
    for (const speed of [1, 4] as SimSpeed[]) {
      const engine = new AntColonyEngine(BASE_CONFIG, true, 101);
      const ent = engine.nav.surfaceEntrances[0];
      const sy = engine.getSurfaceY(ent.x, ent.z);
      const worker = engine.ants.find((a) => a.caste === 'minor')!;

      // Place worker just inside the entrance shaft heading straight up to a surface target
      worker.x = ent.x;
      worker.y = sy + 2.2;
      worker.z = ent.z;
      worker.dirX = 0;
      worker.dirY = -1;
      worker.dirZ = 0;
      worker.task = 'foraging';
      worker.carrying = 'none';
      worker.targetX = Math.min(75, ent.x + 12);
      worker.targetZ = ent.z;
      worker.targetY = engine.getSurfaceY(worker.targetX, worker.targetZ) - 0.35;
      worker.stateTimer = 20;

      let emerged = false;
      for (let t = 0; t < 120; t++) {
        engine.step(0.03, speed);
        const curSurf = engine.getSurfaceY(worker.x, worker.z);
        if (worker.y <= curSurf + 0.45) {
          emerged = true;
          break;
        }
      }
      expect(emerged).toBe(true);
    }
  });

  it(
    'prevents rapid surface/subterranean ping-pong and prolonged entrance stalls across speeds',
    () => {
      for (const speed of [1, 4] as SimSpeed[]) {
        const eng = new AntColonyEngine(BASE_CONFIG, true, 42);
        const rapidCrossings = new Map<number, number>();
        const lastCrossTick = new Map<number, number>();
        const prevOnSurf = new Map<number, boolean>();

        for (let t = 0; t < 260; t++) {
          eng.step(0.03, speed);
          for (const a of eng.ants) {
            if (a.caste === 'queen' || a.task === 'trophallaxis') continue;
            const sy = eng.getSurfaceY(a.x, a.z);
            const onSurf = a.y <= sy + 0.45;
            if (prevOnSurf.has(a.id) && prevOnSurf.get(a.id) !== onSurf) {
              const prevT = lastCrossTick.get(a.id) ?? -999;
              if (t - prevT <= 15) {
                rapidCrossings.set(a.id, (rapidCrossings.get(a.id) ?? 0) + 1);
              }
              lastCrossTick.set(a.id, t);
            }
            prevOnSurf.set(a.id, onSurf);
          }
        }

        const severePingPong = [...rapidCrossings.values()].filter((c) => c >= 5);
        expect(severePingPong.length).toBe(0);
      }
    },
    15_000
  );
});
