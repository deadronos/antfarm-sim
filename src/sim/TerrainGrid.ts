import { GRID_D, GRID_H, GRID_W, SURFACE_BASE_Y, TERRARIUM_HEIGHT_CM } from './config';
import { GranularPhysics, MAX_FINE_GRAINS } from './GranularPhysics';
import { clamp, dist3 } from './math';
import { generateTerrainAndNest as runNestGenerator } from './NestGenerator';
import { RngFn } from './prng';
import { Chamber, GranularGrain, SoilParticle, SpeciesId, SubstrateId } from './types';

export { MAX_FINE_GRAINS };

export const CHUNK_W = 12;
export const CHUNK_H = 16;
export const CHUNK_D = 12;
export const CHUNKS_X = Math.ceil(GRID_W / CHUNK_W); // 7
export const CHUNKS_Y = Math.ceil(GRID_H / CHUNK_H); // 4
export const CHUNKS_Z = Math.ceil(GRID_D / CHUNK_D); // 5
export const TOTAL_CHUNKS = CHUNKS_X * CHUNKS_Y * CHUNKS_Z;

export interface Pebble {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  shade: number;
}

/**
 * Full 3D Volumetric Granular Earth Terrain Grid (GRID_W x GRID_H x GRID_D).
 *
 * Combines:
 * - Continuous 3D soil density field (0 = air/tunnel, 1 = solid earth, isosurface 0.5)
 * - 3D mineral pebbles (rockMask)
 * - 2D undulating 3D topsoil heightmap surfaceY[z * GRID_W + x]
 * - Chunk-level dirty tracking for <1ms localized Marching Cubes updates
 * - Thin delegates to `NestGenerator` and `GranularPhysics`
 */
export class TerrainGrid {
  public readonly width = GRID_W;
  public readonly height = GRID_H;
  public readonly depth = GRID_D;
  public readonly sliceSize = GRID_W * GRID_H;
  public readonly totalSize = GRID_W * GRID_H * GRID_D;

  /** Continuous 3D soil density field: indexed (z * GRID_H + y) * GRID_W + x */
  public readonly soil: Float32Array;
  /** Embedded 3D mineral pebbles (1 = rock, 0 = soil) */
  public readonly rockMask: Uint8Array;
  /** Smooth analytical pebbles for strata rendering */
  public pebbles: Pebble[] = [];
  /** 2D surface heightmap surfaceY[z * GRID_W + x] in grid Y coordinates */
  public readonly surfaceY: Float32Array;
  /** Chunk dirty flags for fast incremental 3D Marching Cubes rebuilds */
  public readonly chunkDirty: Uint8Array;

  private readonly granular = new GranularPhysics();

  /** Individual fine mineral sand/earth grains physically simulated in 3D */
  public get grains(): GranularGrain[] {
    return this.granular.grains;
  }
  public set grains(value: GranularGrain[]) {
    this.granular.grains = value;
  }

  public soilDirty = true;
  public surfaceDirty = true;
  public grainsDirty = true;
  public grainColorsDirty = true;
  public terrainVersion = 1;
  public excavatedCells = 0;

  constructor() {
    this.soil = new Float32Array(this.totalSize);
    this.rockMask = new Uint8Array(this.totalSize);
    this.surfaceY = new Float32Array(GRID_W * GRID_D);
    this.chunkDirty = new Uint8Array(TOTAL_CHUNKS);
    this.chunkDirty.fill(1);
  }

  public idx(x: number, y: number, z: number): number {
    return (z * GRID_H + y) * GRID_W + x;
  }

  public chunkIndex(cx: number, cy: number, cz: number): number {
    return (cz * CHUNKS_Y + cy) * CHUNKS_X + cx;
  }

  public markAllChunksDirty(): void {
    this.chunkDirty.fill(1);
    this.soilDirty = true;
    this.surfaceDirty = true;
    this.grainsDirty = true;
    this.grainColorsDirty = true;
  }

  public markRegionDirty(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number
  ): void {
    const cx0 = clamp(Math.floor((minX - 2) / CHUNK_W), 0, CHUNKS_X - 1);
    const cx1 = clamp(Math.floor((maxX + 2) / CHUNK_W), 0, CHUNKS_X - 1);
    const cy0 = clamp(Math.floor((minY - 2) / CHUNK_H), 0, CHUNKS_Y - 1);
    const cy1 = clamp(Math.floor((maxY + 2) / CHUNK_H), 0, CHUNKS_Y - 1);
    const cz0 = clamp(Math.floor((minZ - 2) / CHUNK_D), 0, CHUNKS_Z - 1);
    const cz1 = clamp(Math.floor((maxZ + 2) / CHUNK_D), 0, CHUNKS_Z - 1);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          this.chunkDirty[(cz * CHUNKS_Y + cy) * CHUNKS_X + cx] = 1;
        }
      }
    }
    this.soilDirty = true;
  }

  public reset(): void {
    this.excavatedCells = 0;
    this.soil.fill(0);
    this.rockMask.fill(0);
    this.pebbles = [];
    this.granular.reset();
    this.markAllChunksDirty();
    this.terrainVersion++;
  }

  public generateTerrainAndNest(
    substrateId: SubstrateId,
    speciesId: SpeciesId,
    demoMode: boolean,
    rng: RngFn
  ): Chamber[] {
    return runNestGenerator(this, substrateId, speciesId, demoMode, rng);
  }

  /** Re-seed resting surface & floor grains onto the current sculpted terrain */
  public reseedRestingGrains(substrateId: SubstrateId, rng: RngFn): void {
    this.granular.seedInitialFineGrains(this, substrateId, rng);
  }

  /** Spawn fine physically-simulated falling/rolling sand grains in 3D */
  public spawnFineGrains(
    cx: number,
    cy: number,
    cz: number,
    count: number,
    substrateId: SubstrateId,
    rng: RngFn,
    spread = 1.4,
    upwardKick = 0
  ): void {
    this.granular.spawnFineGrains(this, cx, cy, cz, count, substrateId, rng, spread, upwardKick);
  }

  /** Wake any resting fine grains near a carved/disturbed 3D region so they physically fall! */
  public wakeGrainsNear(cx: number, cy: number, cz: number, radius: number): void {
    this.granular.wakeGrainsNear(this, cx, cy, cz, radius);
  }

  /** Recompute surfaceY[z*GRID_W + x] from the 3D topsoil without dropping into deep tunnel shafts */
  public resyncSurfaceColumn(x: number, z: number): void {
    const ix = clamp(Math.floor(x), 0, GRID_W - 1);
    const iz = clamp(Math.floor(z), 0, GRID_D - 1);
    const zOff = iz * this.sliceSize;
    // Only scan the topsoil band (<= SURFACE_BASE_Y + 2); if soil is absent there,
    // this column is an open tunnel shaft so keep its topsoil rim height intact.
    const maxTopsoilY = Math.min(GRID_H - 3, SURFACE_BASE_Y + 2);
    for (let y = 1; y <= maxTopsoilY; y++) {
      const d = this.soil[zOff + y * GRID_W + ix];
      if (d >= 0.5) {
        const prev = this.soil[zOff + (y - 1) * GRID_W + ix];
        const frac = d > prev ? (0.5 - prev) / (d - prev) : 0;
        this.surfaceY[iz * GRID_W + ix] = y - 1 + clamp(frac, 0, 1);
        return;
      }
    }
  }

  /**
   * Real 3D slope-driven granular angle-of-repose relaxation around (cx, cy, cz).
   */
  public relaxGranularZone3D(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    moistureVal: number,
    substrateId: SubstrateId,
    rng: RngFn
  ): number {
    return this.granular.relaxGranularZone3D(
      this,
      cx,
      cy,
      cz,
      radius,
      moistureVal,
      substrateId,
      rng
    );
  }

  /**
   * Integrate 2-substep swept 3D ballistic gravity, soil-isosurface collision,
   * bouncing & slope rolling for fine grains.
   */
  public stepFineGrains(dt: number, rng: RngFn): void {
    this.granular.stepFineGrains(this, dt, rng);
  }

  public randomGroundedPoint(rng: RngFn): { x: number; y: number; z: number } {
    for (let tries = 0; tries < 140; tries++) {
      const x = 6 + rng() * (GRID_W - 12);
      const y = SURFACE_BASE_Y + 3 + rng() * (GRID_H - SURFACE_BASE_Y - 10);
      const z = 5 + rng() * (GRID_D - 10);
      if (this.isAir(x, y, z)) {
        const fy = this.findFloorY(x, y, z);
        const groundedY = Math.min(fy - 0.7, y + 4);
        if (this.isAir(x, groundedY, z)) return { x, y: groundedY, z };
        return { x, y, z };
      }
    }
    return { x: Math.round(GRID_W * 0.5), y: 24, z: Math.round(GRID_D * 0.56) };
  }

  /** Scan downward from (gx, gy, gz) to find the exact solid 3D soil floor surface */
  public findFloorY(gx: number, gy: number, gz = GRID_D * 0.5): number {
    const ix = clamp(Math.floor(gx), 1, GRID_W - 2);
    const iz = clamp(Math.floor(gz), 1, GRID_D - 2);
    const startY = clamp(Math.floor(gy), 1, GRID_H - 3);
    const zOff = iz * this.sliceSize;
    for (let y = startY; y < GRID_H - 2; y++) {
      const d = this.soil[zOff + y * GRID_W + ix];
      if (d >= 0.5) {
        const prev = y > 0 ? this.soil[zOff + (y - 1) * GRID_W + ix] : 0;
        const frac = d > prev ? (0.5 - prev) / (d - prev) : 0;
        return y - 1 + clamp(frac, 0, 1);
      }
    }
    return GRID_H - 2.5;
  }

  /** Approximate 3D distance (in grid cells) from (gx, gy, gz) to nearest solid soil cell (max 4.0) */
  public nearestSoilDist(gx: number, gy: number, gz = GRID_D * 0.5): number {
    const ix = clamp(Math.floor(gx), 2, GRID_W - 3);
    const iy = clamp(Math.floor(gy), 2, GRID_H - 3);
    const iz = clamp(Math.floor(gz), 2, GRID_D - 3);
    let bestD2 = 16;
    for (let dz = -2; dz <= 2; dz++) {
      const zOff = (iz + dz) * this.sliceSize;
      const dz2 = dz * dz;
      for (let dy = -2; dy <= 2; dy++) {
        const row = zOff + (iy + dy) * GRID_W;
        const dyz2 = dz2 + dy * dy;
        if (dyz2 >= bestD2) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const d2 = dyz2 + dx * dx;
          if (d2 >= bestD2) continue;
          if (this.soil[row + ix + dx] >= 0.5) {
            bestD2 = d2;
          }
        }
      }
    }
    return Math.sqrt(bestD2);
  }

  /** Trilinear continuous 3D soil density query */
  public sampleSoilSmooth(gx: number, gy: number, gz = GRID_D * 0.5): number {
    const cx = clamp(gx, 0, GRID_W - 1.001);
    const cy = clamp(gy, 0, GRID_H - 1.001);
    const cz = clamp(gz, 0, GRID_D - 1.001);
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const z0 = Math.floor(cz);
    const tx = cx - x0;
    const ty = cy - y0;
    const tz = cz - z0;

    const z0Off = z0 * this.sliceSize;
    const z1Off = (z0 + 1) * this.sliceSize;
    const y0Off = y0 * GRID_W + x0;
    const y1Off = (y0 + 1) * GRID_W + x0;

    const c000 = this.soil[z0Off + y0Off];
    const c100 = this.soil[z0Off + y0Off + 1];
    const c010 = this.soil[z0Off + y1Off];
    const c110 = this.soil[z0Off + y1Off + 1];
    const c001 = this.soil[z1Off + y0Off];
    const c101 = this.soil[z1Off + y0Off + 1];
    const c011 = this.soil[z1Off + y1Off];
    const c111 = this.soil[z1Off + y1Off + 1];

    const c00 = c000 + (c100 - c000) * tx;
    const c10 = c010 + (c110 - c010) * tx;
    const c01 = c001 + (c101 - c001) * tx;
    const c11 = c011 + (c111 - c011) * tx;

    const c0 = c00 + (c10 - c00) * ty;
    const c1 = c01 + (c11 - c01) * ty;
    return c0 + (c1 - c0) * tz;
  }

  /**
   * Zero-allocation central-difference 3D soil density gradient pointing INTO solid soil.
   * Writes (gx, gy, gz) into `out` and returns the gradient magnitude.
   */
  public sampleSoilGradientOut(
    x: number,
    y: number,
    z: number,
    out: { gx: number; gy: number; gz: number },
    step = 1.15
  ): number {
    const gx = this.sampleSoilSmooth(x + step, y, z) - this.sampleSoilSmooth(x - step, y, z);
    const gy = this.sampleSoilSmooth(x, y + step, z) - this.sampleSoilSmooth(x, y - step, z);
    const gz = this.sampleSoilSmooth(x, y, z + step) - this.sampleSoilSmooth(x, y, z - step);
    out.gx = gx;
    out.gy = gy;
    out.gz = gz;
    return Math.hypot(gx, gy, gz);
  }

  public isAir(gx: number, gy: number, gz = GRID_D * 0.5): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = Math.floor(gz);
    if (
      ix < 1 ||
      ix >= GRID_W - 1 ||
      iy < 1 ||
      iy >= GRID_H - 2 ||
      iz < 1 ||
      iz >= GRID_D - 1
    ) {
      return false;
    }
    return this.soil[(iz * GRID_H + iy) * GRID_W + ix] < 0.5;
  }

  public isSoil(gx: number, gy: number, gz = GRID_D * 0.5): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = Math.floor(gz);
    if (
      ix < 0 ||
      ix >= GRID_W ||
      iy < 0 ||
      iy >= GRID_H ||
      iz < 0 ||
      iz >= GRID_D
    ) {
      return true;
    }
    return this.soil[(iz * GRID_H + iy) * GRID_W + ix] >= 0.5;
  }

  /** Bilinear 2D heightmap lookup for the 3D topsoil at (gx, gz) */
  public getSurfaceY(gx: number, gz = GRID_D * 0.5): number {
    const cx = clamp(gx, 0, GRID_W - 1.001);
    const cz = clamp(gz, 0, GRID_D - 1.001);
    const x0 = Math.floor(cx);
    const z0 = Math.floor(cz);
    const tx = cx - x0;
    const tz = cz - z0;
    const r0 = z0 * GRID_W + x0;
    const r1 = (z0 + 1) * GRID_W + x0;
    const v0 = this.surfaceY[r0] * (1 - tx) + this.surfaceY[r0 + 1] * tx;
    const v1 = this.surfaceY[r1] * (1 - tx) + this.surfaceY[r1 + 1] * tx;
    return v0 * (1 - tz) + v1 * tz;
  }

  public isOverTunnelMouth(gx: number, gz = GRID_D * 0.5): boolean {
    const ix = clamp(Math.round(gx), 2, GRID_W - 3);
    const iz = clamp(Math.round(gz), 2, GRID_D - 3);
    const sy = Math.floor(this.surfaceY[iz * GRID_W + ix]);
    return !this.isSoil(ix, sy + 1, iz) && !this.isSoil(ix, sy + 2, iz);
  }

  public gridYToDepthCm(gy: number): number {
    const depthGrid = Math.max(0, gy - SURFACE_BASE_Y);
    const maxSoilGrid = GRID_H - SURFACE_BASE_Y;
    return Number(((depthGrid / maxSoilGrid) * (TERRARIUM_HEIGHT_CM * 1.02)).toFixed(1));
  }

  /** Carve a true 3D curved Bezier tunnel in X, Y, AND Z */
  public carveTunnel3D(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    radius: number,
    rng: RngFn
  ): void {
    const totalLen = dist3(x0, y0, z0, x1, y1, z1);
    const steps = Math.max(8, Math.ceil(totalLen * 1.7));
    const midOffX = (rng() - 0.5) * 7.5;
    const midOffY = (rng() - 0.5) * 4.5;
    const midOffZ = (rng() - 0.5) * 7.5;
    const mx = clamp((x0 + x1) * 0.5 + midOffX, 4, GRID_W - 5);
    const my = clamp((y0 + y1) * 0.5 + midOffY, SURFACE_BASE_Y + 3, GRID_H - 5);
    const mz = clamp((z0 + z1) * 0.5 + midOffZ, 4, GRID_D - 5);

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      const cx = omt * omt * x0 + 2 * omt * t * mx + t * t * x1;
      const cy = omt * omt * y0 + 2 * omt * t * my + t * t * y1;
      const cz = omt * omt * z0 + 2 * omt * t * mz + t * t * z1;
      const wobble = 1 + Math.sin(t * Math.PI * 5) * 0.09;
      this.carveSmoothEllipsoid3D(
        cx,
        cy,
        cz,
        radius * wobble,
        radius * 0.9 * wobble,
        radius * wobble,
        true
      );
    }
  }

  /** Carves a realistic flat-bottomed, domed-ceiling 3D subterranean chamber */
  public carveOrganicChamber3D(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number
  ): number {
    let removed = 0;
    const minX = Math.max(1, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 2, Math.ceil(cx + rx + 2));
    const minY = Math.max(3, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 3, Math.ceil(cy + ry + 2));
    const minZ = Math.max(1, Math.floor(cz - rz - 2));
    const maxZ = Math.min(GRID_D - 2, Math.ceil(cz + rz + 2));

    for (let z = minZ; z <= maxZ; z++) {
      const dz = (z - cz) / rz;
      const dz2 = dz * dz;
      const zOff = z * this.sliceSize;
      for (let y = minY; y <= maxY; y++) {
        const dyRaw = y - cy;
        const dy = dyRaw > 0 ? dyRaw / (ry * 0.68) : dyRaw / (ry * 1.12);
        const dyz2 = dy * dy + dz2;
        const yOff = zOff + y * GRID_W;
        for (let x = minX; x <= maxX; x++) {
          const dx = (x - cx) / rx;
          const organicWave = Math.sin(x * 0.52 + y * 0.41 + z * 0.47) * 0.05;
          const r = Math.sqrt(dx * dx + dyz2) + organicWave;
          if (r < 1.18) {
            const i = yOff + x;
            const prev = this.soil[i];
            const target = clamp((r - 0.82) / 0.36, 0, 1);
            if (target < prev) {
              if (prev >= 0.5 && target < 0.5) removed++;
              this.soil[i] = target;
              if (target < 0.5) this.rockMask[i] = 0;
            }
          }
        }
      }
    }

    if (removed > 0) {
      this.excavatedCells += removed;
      this.markRegionDirty(minX, maxX, minY, maxY, minZ, maxZ);
      this.terrainVersion++;
    }
    return removed;
  }

  /** Carve a smooth 3D ellipsoid (used by ants digging & user sculpt tool) */
  public carveSmoothEllipsoid3D(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    clearRocks = true
  ): number {
    let removed = 0;
    const minX = Math.max(1, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 2, Math.ceil(cx + rx + 2));
    const minY = Math.max(2, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 3, Math.ceil(cy + ry + 2));
    const minZ = Math.max(1, Math.floor(cz - rz - 2));
    const maxZ = Math.min(GRID_D - 2, Math.ceil(cz + rz + 2));

    for (let z = minZ; z <= maxZ; z++) {
      const dz = (z - cz) / rz;
      const dz2 = dz * dz;
      const zOff = z * this.sliceSize;
      for (let y = minY; y <= maxY; y++) {
        const dy = (y - cy) / ry;
        const dyz2 = dy * dy + dz2;
        const yOff = zOff + y * GRID_W;
        for (let x = minX; x <= maxX; x++) {
          const i = yOff + x;
          if (!clearRocks && this.rockMask[i] === 1) continue;
          const dx = (x - cx) / rx;
          const r = Math.sqrt(dx * dx + dyz2);
          if (r < 1.18) {
            const prev = this.soil[i];
            const target = clamp((r - 0.78) / 0.4, 0, 1);
            if (target < prev) {
              if (prev >= 0.5 && target < 0.5) removed++;
              this.soil[i] = target;
              if (target < 0.5 && clearRocks) this.rockMask[i] = 0;
            }
          }
        }
      }
    }

    if (removed > 0) {
      this.excavatedCells += removed;
      if (minY <= SURFACE_BASE_Y + 6) {
        for (let z = minZ; z <= maxZ; z++) {
          for (let x = minX; x <= maxX; x++) {
            this.resyncSurfaceColumn(x, z);
          }
        }
        this.surfaceDirty = true;
      }
      this.markRegionDirty(minX, maxX, minY, maxY, minZ, maxZ);
      this.wakeGrainsNear(cx, cy, cz, Math.max(rx, ry, rz) + 2.2);
      const ceilY = clamp(Math.floor(cy - ry - 1), SURFACE_BASE_Y + 2, GRID_H - 4);
      this.granular.enqueueDisturbed(Math.round(cx), ceilY, Math.round(cz));
      this.terrainVersion++;
    }
    return removed;
  }

  /** Backward-compatible 2D-signature helper mapping to center Z if omitted */
  public carveSmoothOval(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    clearRocks = true,
    cz = GRID_D * 0.5
  ): number {
    return this.carveSmoothEllipsoid3D(cx, cy, cz, rx, ry, (rx + ry) * 0.5, clearRocks);
  }

  /** Pack soil back into an excavated 3D region below the topsoil */
  public packSmoothEllipsoid3D(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number
  ): number {
    let added = 0;
    const minX = Math.max(1, Math.floor(cx - rx - 2));
    const maxX = Math.min(GRID_W - 2, Math.ceil(cx + rx + 2));
    const minY = Math.max(2, Math.floor(cy - ry - 2));
    const maxY = Math.min(GRID_H - 3, Math.ceil(cy + ry + 2));
    const minZ = Math.max(1, Math.floor(cz - rz - 2));
    const maxZ = Math.min(GRID_D - 2, Math.ceil(cz + rz + 2));

    for (let z = minZ; z <= maxZ; z++) {
      const dz = (z - cz) / rz;
      const dz2 = dz * dz;
      const zOff = z * this.sliceSize;
      for (let y = minY; y <= maxY; y++) {
        const dy = (y - cy) / ry;
        const dyz2 = dy * dy + dz2;
        const yOff = zOff + y * GRID_W;
        for (let x = minX; x <= maxX; x++) {
          if (y < this.surfaceY[z * GRID_W + x] - 0.5) continue;
          const dx = (x - cx) / rx;
          const r = Math.sqrt(dx * dx + dyz2);
          if (r < 1.15) {
            const i = yOff + x;
            const prev = this.soil[i];
            const target = clamp(1.0 - (r - 0.78) / 0.37, 0, 1);
            if (target > prev) {
              if (prev < 0.5 && target >= 0.5) added++;
              this.soil[i] = target;
            }
          }
        }
      }
    }

    if (added > 0) {
      this.excavatedCells = Math.max(0, this.excavatedCells - added);
      if (minY <= SURFACE_BASE_Y + 6) {
        for (let z = minZ; z <= maxZ; z++) {
          for (let x = minX; x <= maxX; x++) {
            this.resyncSurfaceColumn(x, z);
          }
        }
        this.surfaceDirty = true;
      }
      this.markRegionDirty(minX, maxX, minY, maxY, minZ, maxZ);
      this.granular.enqueueDisturbed(Math.round(cx), Math.round(cy), Math.round(cz));
      this.terrainVersion++;
    }
    return added;
  }

  public packSmoothOval(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    cz = GRID_D * 0.5
  ): number {
    return this.packSmoothEllipsoid3D(cx, cy, cz, rx, ry, (rx + ry) * 0.5);
  }

  /**
   * Deposit excavated soil onto the 3D surface anthill crater mound around (entranceX, entranceZ),
   * relaxing local slopes via 3D angle-of-repose so an authentic 3D conical crater forms!
   */
  public depositSoilOnMound(
    entranceX: number,
    entranceZ: number,
    substrateId: SubstrateId,
    rng: RngFn
  ): void {
    const theta = rng() * Math.PI * 2;
    const rad = 2.8 + rng() * 3.4;
    const mx = clamp(Math.round(entranceX + Math.cos(theta) * rad), 3, GRID_W - 4);
    const mz = clamp(Math.round(entranceZ + Math.sin(theta) * rad), 3, GRID_D - 4);
    const sIdx = mz * GRID_W + mx;
    if (this.surfaceY[sIdx] <= SURFACE_BASE_Y - 4.2) return;

    // Raise crater rim height & relax neighbors for 3D angle-of-repose cone
    this.surfaceY[sIdx] -= 0.16;
    const neighbors: Array<[number, number]> = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];
    for (const [dx, dz] of neighbors) {
      const nx = mx + dx;
      const nz = mz + dz;
      if (nx < 2 || nx >= GRID_W - 2 || nz < 2 || nz >= GRID_D - 2) continue;
      const nIdx = nz * GRID_W + nx;
      // Angle-of-repose avalanche: if height difference > 0.65 cells, spill mass outward
      const diff = this.surfaceY[nIdx] - this.surfaceY[sIdx];
      if (diff > 0.65) {
        const spill = (diff - 0.65) * 0.35;
        this.surfaceY[sIdx] += spill * 0.5;
        this.surfaceY[nIdx] -= spill * 0.5;
      } else {
        this.surfaceY[nIdx] -= 0.04;
      }
    }

    const topY = Math.floor(this.surfaceY[sIdx]);
    for (let dz = -1; dz <= 1; dz++) {
      const nz = mz + dz;
      if (nz < 1 || nz >= GRID_D - 1) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = mx + dx;
        if (nx < 1 || nx >= GRID_W - 1) continue;
        for (let y = topY; y <= topY + 2; y++) {
          if (y >= 2 && y < GRID_H - 2) {
            const vi = this.idx(nx, y, nz);
            this.soil[vi] = Math.min(1, this.soil[vi] + (dx === 0 && dz === 0 ? 0.55 : 0.22));
          }
        }
      }
    }

    // Spawn 2–3 fine loose grains rolling down the crater flank!
    this.spawnFineGrains(mx, topY - 0.3, mz, 3, substrateId, rng, 0.7, 1.2);
    this.markRegionDirty(mx - 2, mx + 2, topY - 1, topY + 3, mz - 2, mz + 2);
    this.surfaceDirty = true;
    this.terrainVersion++;
  }

  /**
   * 3D Granular Geotechnical Settling & Arch Collapse delegate.
   */
  public stepGeotechnicalSettling(
    substrateId: SubstrateId,
    moisturePct: number,
    sampleMoistureAt: (x: number, y: number, z: number) => number,
    rng: RngFn,
    onParticle: (p: SoilParticle) => void
  ): boolean {
    return this.granular.stepGeotechnicalSettling(
      this,
      substrateId,
      moisturePct,
      sampleMoistureAt,
      rng,
      onParticle
    );
  }
}
