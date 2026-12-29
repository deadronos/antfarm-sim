import { GRID_H, GRID_W, SUBSTRATE_MAP, SURFACE_BASE_Y } from './config';
import { clamp } from './math';
import { TerrainGrid } from './TerrainGrid';
import { SubstrateId } from './types';

export type PheromoneChannel = 'food' | 'home' | 'alarm' | 'brood';

export class FieldSystem {
  /** Per-cell subsurface moisture field (0..1) */
  public readonly moisture: Float32Array;
  /** 4-channel diffusing pheromone fields */
  public readonly foodPheromone: Float32Array;
  public readonly homePheromone: Float32Array;
  public readonly alarmPheromone: Float32Array;
  public readonly broodPheromone: Float32Array;
  private readonly scratchField: Float32Array;

  public moistureDirty = true;

  constructor() {
    const size = GRID_W * GRID_H;
    this.moisture = new Float32Array(size);
    this.foodPheromone = new Float32Array(size);
    this.homePheromone = new Float32Array(size);
    this.alarmPheromone = new Float32Array(size);
    this.broodPheromone = new Float32Array(size);
    this.scratchField = new Float32Array(size);
  }

  public reset(): void {
    this.foodPheromone.fill(0);
    this.homePheromone.fill(0);
    this.alarmPheromone.fill(0);
    this.broodPheromone.fill(0);
    this.moistureDirty = true;
  }

  public initMoisture(terrain: TerrainGrid, substrateId: SubstrateId): void {
    const sub = SUBSTRATE_MAP[substrateId];
    const baseMoistNorm = sub.baseMoisture / 100;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const idx = y * GRID_W + x;
        const depth = y - terrain.surfaceY[x];
        const density = terrain.soil[idx];
        const depthNorm = clamp(depth / (GRID_H - SURFACE_BASE_Y), 0, 1);
        this.moisture[idx] =
          density >= 0.5
            ? clamp(baseMoistNorm * (0.82 + depthNorm * 0.32), 0.15, 0.96)
            : clamp(baseMoistNorm * 0.7, 0.15, 0.9);
      }
    }
    this.moistureDirty = true;
  }

  private getChannelArray(type: PheromoneChannel): Float32Array {
    if (type === 'food') return this.foodPheromone;
    if (type === 'home') return this.homePheromone;
    if (type === 'alarm') return this.alarmPheromone;
    return this.broodPheromone;
  }

  public seedPheromoneLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    type: PheromoneChannel,
    strength: number
  ): void {
    const steps = 48;
    const arr = this.getChannelArray(type);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const gx = Math.round(x0 + (x1 - x0) * t);
      const gy = Math.round(y0 + (y1 - y0) * t);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = gx + dx;
          const ny = gy + dy;
          if (nx >= 0 && nx < GRID_W && ny >= 0 && ny < GRID_H) {
            const w = Math.max(0, 1 - Math.hypot(dx, dy) / 2.6);
            arr[ny * GRID_W + nx] = Math.max(arr[ny * GRID_W + nx], strength * w);
          }
        }
      }
    }
  }

  public emitRadialPheromone(
    gx: number,
    gy: number,
    type: PheromoneChannel,
    radius: number,
    strength: number
  ): void {
    const arr = this.getChannelArray(type);
    const ix = clamp(Math.floor(gx), 2, GRID_W - 3);
    const iy = clamp(Math.floor(gy), 2, GRID_H - 3);
    const rInt = Math.ceil(radius);
    for (let dy = -rInt; dy <= rInt; dy++) {
      for (let dx = -rInt; dx <= rInt; dx++) {
        const nx = ix + dx;
        const ny = iy + dy;
        if (nx >= 0 && nx < GRID_W && ny >= 0 && ny < GRID_H) {
          const w = Math.max(0, 1 - Math.hypot(dx, dy) / (radius + 0.5));
          arr[ny * GRID_W + nx] = Math.min(1, arr[ny * GRID_W + nx] + w * strength);
        }
      }
    }
  }

  public depositPheromone(gx: number, gy: number, type: PheromoneChannel, amount: number): void {
    const ix = clamp(Math.floor(gx), 0, GRID_W - 1);
    const iy = clamp(Math.floor(gy), 0, GRID_H - 1);
    const arr = this.getChannelArray(type);
    const idx = iy * GRID_W + ix;
    arr[idx] = Math.min(1, arr[idx] + amount);
  }

  public samplePheromone(gx: number, gy: number, type: PheromoneChannel): number {
    const ix = clamp(Math.floor(gx), 0, GRID_W - 1);
    const iy = clamp(Math.floor(gy), 0, GRID_H - 1);
    const arr = this.getChannelArray(type);
    return arr[iy * GRID_W + ix];
  }

  public applyMist(terrain: TerrainGrid, centerX: number, spread: number): void {
    const minX = Math.max(2, Math.floor(centerX - spread));
    const maxX = Math.min(GRID_W - 3, Math.ceil(centerX + spread));
    for (let x = minX; x <= maxX; x++) {
      const sy = Math.floor(terrain.surfaceY[x]);
      const falloff = 1 - Math.abs(x - centerX) / (spread + 1);
      for (let y = sy; y < Math.min(GRID_H - 2, sy + 24); y++) {
        const depthFade = 1 - (y - sy) / 24;
        const idx = y * GRID_W + x;
        this.moisture[idx] = clamp(this.moisture[idx] + 0.18 * falloff * depthFade, 0.1, 0.98);
      }
    }
    this.moistureDirty = true;
  }

  /** True 2D diffusion + evaporation on pheromone channels + downward moisture percolation */
  public stepPheromonesAndMoisture(): void {
    this.diffuseAndDecay(this.foodPheromone, 0.08, 0.985);
    this.diffuseAndDecay(this.homePheromone, 0.05, 0.99);
    this.diffuseAndDecay(this.alarmPheromone, 0.16, 0.94);
    this.diffuseAndDecay(this.broodPheromone, 0.06, 0.988);

    let moistChanged = false;
    for (let y = GRID_H - 3; y >= SURFACE_BASE_Y; y--) {
      const row = y * GRID_W;
      const aboveRow = (y - 1) * GRID_W;
      for (let x = 2; x < GRID_W - 2; x++) {
        const idx = row + x;
        const above = this.moisture[aboveRow + x];
        const curr = this.moisture[idx];
        if (above > curr + 0.015) {
          const transfer = (above - curr) * 0.06;
          this.moisture[idx] = clamp(curr + transfer, 0.1, 0.98);
          this.moisture[aboveRow + x] = clamp(above - transfer * 0.7, 0.1, 0.98);
          moistChanged = true;
        }
      }
    }
    if (moistChanged) {
      this.moistureDirty = true;
    }
  }

  private diffuseAndDecay(field: Float32Array, diffuseRate: number, decay: number): void {
    const scratch = this.scratchField;
    const keep = 1 - diffuseRate;
    const neighborW = diffuseRate * 0.25;

    for (let y = 1; y < GRID_H - 1; y++) {
      const row = y * GRID_W;
      for (let x = 1; x < GRID_W - 1; x++) {
        const i = row + x;
        const v = field[i];
        const sum = field[i - 1] + field[i + 1] + field[i - GRID_W] + field[i + GRID_W];
        const next = (v * keep + sum * neighborW) * decay;
        scratch[i] = next < 0.005 ? 0 : next;
      }
    }
    field.set(scratch);
  }
}
