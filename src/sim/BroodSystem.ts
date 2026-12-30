import { findChamberByKind } from './chambers';
import { GRID_D, GRID_W, SPECIES_MAP } from './config';
import { FieldSystem } from './FieldSystem';
import { clamp } from './math';
import { RngFn } from './prng';
import { TerrainGrid } from './TerrainGrid';
import { AntCaste, AntRole, BroodItem, Chamber, HeatingPadMode, SpeciesId } from './types';

/** Q10 biological thermal scaling (Q10 = 2.1 relative to 23.5°C reference) */
export function computeQ10ThermalFactor(temperatureC: number): number {
  return clamp(Math.pow(2.1, (temperatureC - 23.5) / 10), 0.45, 2.2);
}

export interface BroodUpdateContext {
  speciesId: SpeciesId;
  chambers: Chamber[];
  terrain: TerrainGrid;
  fields: FieldSystem;
  antCount: number;
  queenCrop: number;
  queenVitality: number;
  proteinPct: number;
  moisturePct: number;
  temperatureC: number;
  heatingPad?: HeatingPadMode;
  rng: RngFn;
  onQueenLayEgg: (cropCost: number) => void;
  onEclose: (
    caste: AntCaste,
    role: AntRole,
    x: number,
    y: number,
    z: number,
    nurseryName: string
  ) => void;
}

export class BroodSystem {
  public brood: BroodItem[] = [];
  private nextBroodId = 1;
  private eggLayTimer = 0;
  public recentHatches = 2;

  public reset(demoMode: boolean): void {
    this.brood = [];
    this.nextBroodId = 1;
    this.eggLayTimer = 0;
    this.recentHatches = demoMode ? 3 : 0;
  }

  public getInternalState(): { nextBroodId: number; eggLayTimer: number; recentHatches: number } {
    return {
      nextBroodId: this.nextBroodId,
      eggLayTimer: this.eggLayTimer,
      recentHatches: this.recentHatches,
    };
  }

  public setInternalState(s: {
    nextBroodId?: number;
    eggLayTimer?: number;
    recentHatches?: number;
  }): void {
    if (typeof s.nextBroodId === 'number' && Number.isFinite(s.nextBroodId)) {
      this.nextBroodId = Math.max(1, Math.floor(s.nextBroodId));
    }
    if (typeof s.eggLayTimer === 'number' && Number.isFinite(s.eggLayTimer)) {
      this.eggLayTimer = Math.max(0, s.eggLayTimer);
    }
    if (typeof s.recentHatches === 'number' && Number.isFinite(s.recentHatches)) {
      this.recentHatches = Math.max(0, Math.floor(s.recentHatches));
    }
  }

  public seedInitialBrood(
    nurseryChamber: Chamber,
    terrain: TerrainGrid,
    demoMode: boolean,
    rng: RngFn
  ): void {
    const initialBrood = demoMode ? 30 : 12;
    const stages: Array<'egg' | 'larva' | 'pupa'> = ['egg', 'larva', 'pupa'];
    for (let i = 0; i < initialBrood; i++) {
      const bx = clamp(nurseryChamber.x + (rng() - 0.5) * 6.5, 3, GRID_W - 4);
      const bz = clamp(nurseryChamber.z + (rng() - 0.5) * 6.5, 3, GRID_D - 4);
      const by = terrain.findFloorY(bx, nurseryChamber.y, bz) - 0.4 - (i % 2) * 0.25;
      this.brood.push({
        id: this.nextBroodId++,
        stage: stages[i % 3],
        progress: rng() * 0.85,
        x: bx,
        y: by,
        z: bz,
        carriedByAntId: null,
      });
    }
  }

  public update(dt: number, ctx: BroodUpdateContext): void {
    const queenChamber = findChamberByKind(ctx.chambers, 'queen', 0);
    const nursery = findChamberByKind(ctx.chambers, 'nursery', 1) ?? queenChamber;
    if (!nursery || !queenChamber) return;

    // Emit 3D brood pheromone around nursery
    ctx.fields.depositPheromone(nursery.x, nursery.y, nursery.z, 'brood', 0.16 * dt);

    // Queen lays eggs gated on queen.crop and queenVitality
    if (ctx.queenCrop > 0.35 && ctx.queenVitality > 50) {
      const cropFactor = Math.min(1, Math.max(0, (ctx.queenCrop - 0.35) / 0.55));
      const vitalityFactor = Math.min(1, Math.max(0.35, (ctx.queenVitality - 50) / 50));
      const layRate = 0.45 + 0.95 * cropFactor * vitalityFactor;
      this.eggLayTimer += dt * layRate;
      if (this.eggLayTimer > 12 && this.brood.length < 48 && ctx.antCount < 180) {
        this.eggLayTimer = 0;
        const ex = clamp(queenChamber.x + (ctx.rng() - 0.5) * 4.0, 3, GRID_W - 4);
        const ez = clamp(queenChamber.z + (ctx.rng() - 0.5) * 4.0, 3, GRID_D - 4);
        const ey = ctx.terrain.findFloorY(ex, queenChamber.y, ez) - 0.4;
        this.brood.push({
          id: this.nextBroodId++,
          stage: 'egg',
          progress: 0,
          x: ex,
          y: ey,
          z: ez,
          carriedByAntId: null,
        });
        ctx.onQueenLayEgg(0.08);
      }
    }

    const baseGrowthRate =
      (0.007 + (ctx.proteinPct / 100) * 0.011) * (ctx.moisturePct > 42 ? 1.0 : 0.45);
    const spec = SPECIES_MAP[ctx.speciesId];

    for (let i = this.brood.length - 1; i >= 0; i--) {
      const b = this.brood[i];
      if (b.carriedByAntId !== null) continue;

      ctx.fields.depositPheromone(b.x, b.y, b.z, 'brood', 0.08 * dt);

      // 3D gravity: settle smoothly onto the new floor if soil beneath was excavated
      const floorY = ctx.terrain.findFloorY(b.x, b.y, b.z) - 0.4;
      if (b.y < floorY - 0.2) {
        b.y = Math.min(floorY, b.y + 14 * dt);
      }

      const localTemp = ctx.fields.getLocalTemperatureC(
        b.y,
        ctx.terrain.getSurfaceY(b.x, b.z),
        ctx.temperatureC,
        b.x,
        ctx.heatingPad ?? 'off'
      );
      const q10 = computeQ10ThermalFactor(localTemp);
      b.progress += baseGrowthRate * q10 * dt;
      if (b.progress >= 1) {
        if (b.stage === 'egg') {
          b.stage = 'larva';
          b.progress = 0;
        } else if (b.stage === 'larva') {
          b.stage = 'pupa';
          b.progress = 0;
        } else {
          this.brood.splice(i, 1);
          if (ctx.antCount < 185) {
            const caste: AntCaste = ctx.rng() < spec.majorRatio ? 'major' : 'minor';
            const role: AntRole =
              caste === 'major'
                ? 'soldier'
                : ctx.rng() < 0.35
                  ? 'nurse'
                  : ctx.rng() < 0.55
                    ? 'forager'
                    : 'excavator';
            this.recentHatches++;
            ctx.onEclose(caste, role, b.x, b.y, b.z, nursery.name);
          }
        }
      }
    }
  }

  public getStats(): {
    eggCount: number;
    larvaCount: number;
    pupaCount: number;
    nextEclosionHours: number;
  } {
    let eggCount = 0;
    let larvaCount = 0;
    let pupaCount = 0;
    let minHours = 72;
    for (const b of this.brood) {
      if (b.stage === 'egg') eggCount++;
      else if (b.stage === 'larva') larvaCount++;
      else pupaCount++;
      const rem =
        b.stage === 'pupa'
          ? (1 - b.progress) * 24
          : b.stage === 'larva'
            ? 24 + (1 - b.progress) * 32
            : 56 + (1 - b.progress) * 20;
      if (rem < minHours) minHours = rem;
    }
    return {
      eggCount,
      larvaCount,
      pupaCount,
      nextEclosionHours: Math.max(2, Math.round(minHours)),
    };
  }
}
