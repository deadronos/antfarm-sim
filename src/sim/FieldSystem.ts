import {
  FIELD_D,
  FIELD_H,
  FIELD_W,
  GRID_D,
  GRID_H,
  GRID_W,
  SUBSTRATE_MAP,
  SURFACE_BASE_Y,
} from './config';
import { clamp } from './math';
import { TerrainGrid } from './TerrainGrid';
import { HeatingPadMode, SubstrateId } from './types';

export type PheromoneChannel = 'food' | 'home' | 'alarm' | 'brood';

/**
 * Full 3D Volumetric Field System (FIELD_W x FIELD_H x FIELD_D = 42 x 32 x 30).
 * Simulates cavity-aware 3D 6-neighbor pheromone diffusion (food, home, alarm, brood)
 * and 3D soil moisture percolation & evaporation.
 */
export class FieldSystem {
  public readonly fw = FIELD_W;
  public readonly fh = FIELD_H;
  public readonly fd = FIELD_D;
  public readonly sliceSize = FIELD_W * FIELD_H;
  public readonly totalSize = FIELD_W * FIELD_H * FIELD_D;

  /** Per-cell 3D subsurface moisture field (0..1) */
  public readonly moisture: Float32Array;
  /** 4-channel 3D diffusing pheromone fields */
  public readonly foodPheromone: Float32Array;
  public readonly homePheromone: Float32Array;
  public readonly alarmPheromone: Float32Array;
  public readonly broodPheromone: Float32Array;
  private readonly scratchField: Float32Array;
  /** Downsampled 3D soil mask (0 = air/open cavity, 1 = solid soil) */
  private readonly solidMask: Uint8Array;

  public moistureDirty = true;

  constructor() {
    this.moisture = new Float32Array(this.totalSize);
    this.foodPheromone = new Float32Array(this.totalSize);
    this.homePheromone = new Float32Array(this.totalSize);
    this.alarmPheromone = new Float32Array(this.totalSize);
    this.broodPheromone = new Float32Array(this.totalSize);
    this.scratchField = new Float32Array(this.totalSize);
    this.solidMask = new Uint8Array(this.totalSize);
  }

  public fIdx(fx: number, fy: number, fz: number): number {
    return (fz * FIELD_H + fy) * FIELD_W + fx;
  }

  private toFX(gx: number): number {
    return clamp(Math.floor((gx / GRID_W) * FIELD_W), 0, FIELD_W - 1);
  }
  private toFY(gy: number): number {
    return clamp(Math.floor((gy / GRID_H) * FIELD_H), 0, FIELD_H - 1);
  }
  private toFZ(gz: number): number {
    return clamp(Math.floor((gz / GRID_D) * FIELD_D), 0, FIELD_D - 1);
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
    const scaleX = GRID_W / FIELD_W;
    const scaleY = GRID_H / FIELD_H;
    const scaleZ = GRID_D / FIELD_D;

    for (let fz = 0; fz < FIELD_D; fz++) {
      const gz = Math.min(GRID_D - 1, Math.floor((fz + 0.5) * scaleZ));
      const zOff = fz * this.sliceSize;
      for (let fx = 0; fx < FIELD_W; fx++) {
        const gx = Math.min(GRID_W - 1, Math.floor((fx + 0.5) * scaleX));
        const sy = terrain.getSurfaceY(gx, gz);
        for (let fy = 0; fy < FIELD_H; fy++) {
          const gy = Math.min(GRID_H - 1, Math.floor((fy + 0.5) * scaleY));
          const depth = gy - sy;
          const density = terrain.soil[terrain.idx(gx, gy, gz)];
          const depthNorm = clamp(depth / (GRID_H - SURFACE_BASE_Y), 0, 1);
          this.moisture[zOff + fy * FIELD_W + fx] =
            density >= 0.5
              ? clamp(baseMoistNorm * (0.82 + depthNorm * 0.32), 0.15, 0.96)
              : clamp(baseMoistNorm * 0.7, 0.15, 0.9);
        }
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
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    type: PheromoneChannel,
    strength: number
  ): void {
    const steps = 32;
    const arr = this.getChannelArray(type);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const fx = this.toFX(x0 + (x1 - x0) * t);
      const fy = this.toFY(y0 + (y1 - y0) * t);
      const fz = this.toFZ(z0 + (z1 - z0) * t);
      for (let dz = -1; dz <= 1; dz++) {
        const nz = fz + dz;
        if (nz < 0 || nz >= FIELD_D) continue;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = fy + dy;
          if (ny < 0 || ny >= FIELD_H) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = fx + dx;
            if (nx < 0 || nx >= FIELD_W) continue;
            const w = Math.max(0, 1 - Math.hypot(dx, dy, dz) / 2.0);
            const idx = this.fIdx(nx, ny, nz);
            arr[idx] = Math.max(arr[idx], strength * w);
          }
        }
      }
    }
  }

  public emitRadialPheromone(
    gx: number,
    gy: number,
    gz: number,
    type: PheromoneChannel,
    radius: number,
    strength: number
  ): void {
    const arr = this.getChannelArray(type);
    const fx = this.toFX(gx);
    const fy = this.toFY(gy);
    const fz = this.toFZ(gz);
    const fRad = Math.max(1, Math.ceil((radius / GRID_W) * FIELD_W));
    for (let dz = -fRad; dz <= fRad; dz++) {
      const nz = fz + dz;
      if (nz < 0 || nz >= FIELD_D) continue;
      for (let dy = -fRad; dy <= fRad; dy++) {
        const ny = fy + dy;
        if (ny < 0 || ny >= FIELD_H) continue;
        for (let dx = -fRad; dx <= fRad; dx++) {
          const nx = fx + dx;
          if (nx < 0 || nx >= FIELD_W) continue;
          const w = Math.max(0, 1 - Math.hypot(dx, dy, dz) / (fRad + 0.5));
          const idx = this.fIdx(nx, ny, nz);
          arr[idx] = Math.min(1, arr[idx] + w * strength);
        }
      }
    }
  }

  public depositPheromone(
    gx: number,
    gy: number,
    gz: number,
    type: PheromoneChannel,
    amount: number
  ): void {
    const idx = this.fIdx(this.toFX(gx), this.toFY(gy), this.toFZ(gz));
    const arr = this.getChannelArray(type);
    arr[idx] = Math.min(1, arr[idx] + amount);
  }

  public samplePheromone(gx: number, gy: number, gz: number, type: PheromoneChannel): number {
    const idx = this.fIdx(this.toFX(gx), this.toFY(gy), this.toFZ(gz));
    return this.getChannelArray(type)[idx];
  }

  public sampleMoisture(gx: number, gy: number, gz = GRID_D * 0.5): number {
    const idx = this.fIdx(this.toFX(gx), this.toFY(gy), this.toFZ(gz));
    return this.moisture[idx];
  }

  /**
   * Zero-allocation 3D central-difference uphill gradient for diffusing pheromones.
   * Writes unit vector into `out` and returns true if peak exceeds minStrength.
   */
  public sampleGradient3D(
    gx: number,
    gy: number,
    gz: number,
    type: PheromoneChannel,
    out: { dx: number; dy: number; dz: number },
    radius = 2.6,
    minStrength = 0.035
  ): boolean {
    const pXP = this.samplePheromone(gx + radius, gy, gz, type);
    const pXM = this.samplePheromone(gx - radius, gy, gz, type);
    const pYP = this.samplePheromone(gx, gy + radius, gz, type);
    const pYM = this.samplePheromone(gx, gy - radius, gz, type);
    const pZP = this.samplePheromone(gx, gy, gz + radius, type);
    const pZM = this.samplePheromone(gx, gy, gz - radius, type);
    const pC = this.samplePheromone(gx, gy, gz, type);
    const peak = Math.max(pXP, pXM, pYP, pYM, pZP, pZM, pC);
    if (peak < minStrength) return false;
    const dx = pXP - pXM;
    const dy = pYP - pYM;
    const dz = pZP - pZM;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return false;
    out.dx = dx / len;
    out.dy = dy / len;
    out.dz = dz / len;
    return true;
  }

  /**
   * Depth-stratified microclimate temperature (°C) with optional lateral Lab Heating Pad.
   */
  public getLocalTemperatureC(
    gy: number,
    surfaceY: number,
    ambientTempC: number,
    gx?: number,
    heatingPad: HeatingPadMode = 'off'
  ): number {
    const depthNorm = clamp((gy - surfaceY) / (GRID_H - SURFACE_BASE_Y), 0, 1);
    const deepBaseline = 22.2;
    const surfaceRadiantBias = (ambientTempC - 23.35) * 1.15;
    const surfaceEffective = ambientTempC + surfaceRadiantBias;
    let temp = surfaceEffective * (1 - depthNorm * 0.68) + deepBaseline * (depthNorm * 0.68);
    if (heatingPad !== 'off' && gx !== undefined) {
      const heatNorm =
        heatingPad === 'left' ? clamp(1 - gx / GRID_W, 0, 1) : clamp(gx / GRID_W, 0, 1);
      temp += Math.pow(heatNorm, 1.35) * 4.2;
    }
    return temp;
  }

  /** Apply a 3D volumetric mist spray centered at (centerX, centerZ) on the topsoil */
  public applyMist(terrain: TerrainGrid, centerX: number, centerZ: number, spread: number): void {
    const fcx = this.toFX(centerX);
    const fcz = this.toFZ(centerZ);
    const fSpread = Math.max(2, Math.ceil((spread / GRID_W) * FIELD_W));
    const scaleX = GRID_W / FIELD_W;
    const scaleZ = GRID_D / FIELD_D;

    for (let fz = Math.max(0, fcz - fSpread); fz <= Math.min(FIELD_D - 1, fcz + fSpread); fz++) {
      for (let fx = Math.max(0, fcx - fSpread); fx <= Math.min(FIELD_W - 1, fcx + fSpread); fx++) {
        const d = Math.hypot(fx - fcx, fz - fcz);
        if (d > fSpread) continue;
        const falloff = 1 - d / (fSpread + 1);
        const sy = terrain.getSurfaceY((fx + 0.5) * scaleX, (fz + 0.5) * scaleZ);
        const fSy = this.toFY(sy);
        const maxFy = Math.min(FIELD_H - 1, fSy + 12);
        for (let fy = fSy; fy <= maxFy; fy++) {
          const depthFade = 1 - (fy - fSy) / 13;
          const idx = this.fIdx(fx, fy, fz);
          this.moisture[idx] = clamp(this.moisture[idx] + 0.2 * falloff * depthFade, 0.1, 0.98);
        }
      }
    }
    this.moistureDirty = true;
  }

  /**
   * Cavity-aware 3D pheromone diffusion + decay and 3D soil moisture percolation.
   */
  public stepPheromonesAndMoisture(terrain: TerrainGrid, substrateId: SubstrateId): void {
    // 1. Update downsampled 3D solid soil mask (0 = open cavity, 1 = solid soil)
    const soil = terrain.soil;
    for (let fz = 0; fz < FIELD_D; fz++) {
      const gz = Math.min(GRID_D - 1, fz * 2 + 1);
      const gzOff = gz * terrain.sliceSize;
      const fzOff = fz * this.sliceSize;
      for (let fy = 0; fy < FIELD_H; fy++) {
        const gy = Math.min(GRID_H - 1, fy * 2 + 1);
        const gyOff = gzOff + gy * GRID_W;
        const fyOff = fzOff + fy * FIELD_W;
        for (let fx = 0; fx < FIELD_W; fx++) {
          const gx = Math.min(GRID_W - 1, fx * 2 + 1);
          this.solidMask[fyOff + fx] = soil[gyOff + gx] >= 0.55 ? 1 : 0;
        }
      }
    }

    // 2. 3D 6-neighbor cavity-aware pheromone diffusion
    this.diffuseAndDecay3D(this.foodPheromone, 0.09, 0.984);
    this.diffuseAndDecay3D(this.homePheromone, 0.06, 0.989);
    this.diffuseAndDecay3D(this.alarmPheromone, 0.18, 0.935);
    this.diffuseAndDecay3D(this.broodPheromone, 0.07, 0.986);

    // 3. 3D Soil-only downward percolation + lateral routing around air cavities + evaporation
    const sub = SUBSTRATE_MAP[substrateId];
    const evapBase = sub.evaporationRate;
    const minFy = Math.max(1, Math.floor((SURFACE_BASE_Y - 3) / 2));
    const slice = this.sliceSize;
    let moistChanged = false;

    for (let fz = 1; fz < FIELD_D - 1; fz++) {
      const fzOff = fz * slice;
      for (let fy = FIELD_H - 2; fy >= minFy; fy--) {
        const row = fzOff + fy * FIELD_W;
        const aboveRow = fzOff + (fy - 1) * FIELD_W;
        for (let fx = 1; fx < FIELD_W - 1; fx++) {
          const aboveIdx = aboveRow + fx;
          if (this.solidMask[aboveIdx] === 0) continue;

          let above = this.moisture[aboveIdx];
          const belowIdx = row + fx;

          if (this.solidMask[belowIdx] === 1) {
            const curr = this.moisture[belowIdx];
            if (above > curr + 0.015) {
              const transfer = (above - curr) * 0.06;
              this.moisture[belowIdx] = clamp(curr + transfer, 0.1, 0.98);
              above = clamp(above - transfer * 0.7, 0.1, 0.98);
              this.moisture[aboveIdx] = above;
              moistChanged = true;
            }
          } else {
            // Route diagonally around 3D air cavity in X and Z!
            const diagOffsets = [-1, 1, -slice, slice];
            for (let k = 0; k < 4; k++) {
              const dIdx = belowIdx + diagOffsets[k];
              if (this.solidMask[dIdx] === 1 && above > this.moisture[dIdx] + 0.015) {
                const transfer = (above - this.moisture[dIdx]) * 0.025;
                this.moisture[dIdx] = clamp(this.moisture[dIdx] + transfer, 0.1, 0.98);
                above = clamp(above - transfer * 0.7, 0.1, 0.98);
                this.moisture[aboveIdx] = above;
                moistChanged = true;
              }
            }
          }
        }
      }
    }

    // 4. Evaporation along exposed 3D surface and tunnel walls
    for (let fz = 1; fz < FIELD_D - 1; fz++) {
      const fzOff = fz * slice;
      for (let fy = minFy; fy < FIELD_H - 1; fy++) {
        const row = fzOff + fy * FIELD_W;
        for (let fx = 1; fx < FIELD_W - 1; fx++) {
          const i = row + fx;
          const curr = this.moisture[i];
          if (this.solidMask[i] === 1) {
            const exposedAbove = this.solidMask[i - FIELD_W] === 0;
            const exposedSide =
              this.solidMask[i - 1] === 0 ||
              this.solidMask[i + 1] === 0 ||
              this.solidMask[i - slice] === 0 ||
              this.solidMask[i + slice] === 0 ||
              this.solidMask[i + FIELD_W] === 0;
            if (exposedAbove || exposedSide) {
              const loss = evapBase * (exposedAbove && fy <= minFy + 3 ? 0.14 : 0.075);
              const next = Math.max(0.1, curr - loss);
              if (next !== curr) {
                this.moisture[i] = next;
                moistChanged = true;
              }
            }
          } else if (curr > 0.1) {
            const next = Math.max(0.1, curr - evapBase * 0.12);
            if (next !== curr) {
              this.moisture[i] = next;
              moistChanged = true;
            }
          }
        }
      }
    }

    if (moistChanged) {
      this.moistureDirty = true;
    }
  }

  private diffuseAndDecay3D(field: Float32Array, diffuseRate: number, decay: number): void {
    const scratch = this.scratchField;
    scratch.fill(0);
    const mask = this.solidMask;
    const slice = this.sliceSize;
    const neighborW = diffuseRate / 6;

    for (let fz = 1; fz < FIELD_D - 1; fz++) {
      const fzOff = fz * slice;
      for (let fy = 1; fy < FIELD_H - 1; fy++) {
        const row = fzOff + fy * FIELD_W;
        for (let fx = 1; fx < FIELD_W - 1; fx++) {
          const i = row + fx;
          const v = field[i];
          if (mask[i] === 1) {
            if (v > 0) {
              const next = v * decay * 0.85;
              scratch[i] = next < 0.005 ? 0 : next;
            }
            continue;
          }

          let openSum = 0;
          let openCount = 0;
          if (mask[i - 1] === 0) {
            openSum += field[i - 1];
            openCount++;
          }
          if (mask[i + 1] === 0) {
            openSum += field[i + 1];
            openCount++;
          }
          if (mask[i - FIELD_W] === 0) {
            openSum += field[i - FIELD_W];
            openCount++;
          }
          if (mask[i + FIELD_W] === 0) {
            openSum += field[i + FIELD_W];
            openCount++;
          }
          if (mask[i - slice] === 0) {
            openSum += field[i - slice];
            openCount++;
          }
          if (mask[i + slice] === 0) {
            openSum += field[i + slice];
            openCount++;
          }

          const diffused = v + (openSum - openCount * v) * neighborW;
          const next = diffused * decay;
          scratch[i] = next < 0.005 ? 0 : next;
        }
      }
    }
    field.set(scratch);
  }
}
