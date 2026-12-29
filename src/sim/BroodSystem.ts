import { SPECIES_MAP } from './config';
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
  onEclose: (caste: AntCaste, role: AntRole, x: number, y: number, nurseryName: string) => void;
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

  public seedInitialBrood(
    nurseryChamber: Chamber,
    terrain: TerrainGrid,
    demoMode: boolean,
    rng: RngFn
  ): void {
    const initialBrood = demoMode ? 30 : 12;
    const stages: Array<'egg' | 'larva' | 'pupa'> = ['egg', 'larva', 'pupa'];
    for (let i = 0; i < initialBrood; i++) {
      const bx = nurseryChamber.x + (rng() - 0.5) * 13;
      const by = terrain.findFloorY(bx, nurseryChamber.y) - 0.55 - (i % 2) * 0.35;
      this.brood.push({
        id: this.nextBroodId++,
        stage: stages[i % 3],
        progress: rng() * 0.85,
        x: bx,
        y: by,
        z: (rng() - 0.5) * 0.45,
        carriedByAntId: null,
      });
    }
  }

  public update(dt: number, ctx: BroodUpdateContext): void {
    const nursery = ctx.chambers[1] || ctx.chambers[0];
    const queenChamber = ctx.chambers[0];
    if (!nursery || !queenChamber) return;

    // Emit brood pheromone around nursery
    ctx.fields.depositPheromone(nursery.x, nursery.y, 'brood', 0.16 * dt);

    // Queen lays eggs gated on queen.crop and queenVitality (rewarding active nurse trophallaxis)
    if (ctx.queenCrop > 0.35 && ctx.queenVitality > 50) {
      const cropFactor = Math.min(1, Math.max(0, (ctx.queenCrop - 0.35) / 0.55));
      const vitalityFactor = Math.min(1, Math.max(0.35, (ctx.queenVitality - 50) / 50));
      const layRate = 0.45 + 0.95 * cropFactor * vitalityFactor;
      this.eggLayTimer += dt * layRate;
      if (this.eggLayTimer > 12 && this.brood.length < 48 && ctx.antCount < 180) {
        this.eggLayTimer = 0;
        const ex = queenChamber.x + (ctx.rng() - 0.5) * 6;
        const ey = ctx.terrain.findFloorY(ex, queenChamber.y) - 0.55;
        this.brood.push({
          id: this.nextBroodId++,
          stage: 'egg',
          progress: 0,
          x: ex,
          y: ey,
          z: (ctx.rng() - 0.5) * 0.4,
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

      // Individual brood items emit localized brood pheromone so nurses can locate stray eggs/larvae
      ctx.fields.depositPheromone(b.x, b.y, 'brood', 0.08 * dt);

      // Gravity: if the floor beneath a brood item was excavated, settle smoothly onto the new floor
      const floorY = ctx.terrain.findFloorY(b.x, b.y) - 0.55;
      if (b.y < floorY - 0.25) {
        b.y = Math.min(floorY, b.y + 18 * dt);
      }

      const localTemp = ctx.fields.getLocalTemperatureC(
        b.y,
        ctx.terrain.getSurfaceY(b.x),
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
          // Eclosion -> brand new pale golden callow ant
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
            ctx.onEclose(caste, role, b.x, b.y, nursery.name);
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
