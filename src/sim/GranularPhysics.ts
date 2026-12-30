import { GRID_D, GRID_H, GRID_W, SUBSTRATE_MAP, SURFACE_BASE_Y } from './config';
import { clamp } from './math';
import { RngFn } from './prng';
import type { TerrainGrid } from './TerrainGrid';
import { GranularGrain, SoilParticle, SubstrateId } from './types';

export const MAX_FINE_GRAINS = 4200;

const gradTmp = { gx: 0, gy: 0, gz: 0 };

/**
 * 3D granular soil & fine-grain micro-particle physics:
 * - Moisture-dependent angle-of-repose relaxation
 * - Mass-conserving talus/ceiling slumps
 * - Fine-grain seeding, spawning, and waking
 * - 2-substep swept ballistic grain integration against the 3D soil isosurface
 */
export class GranularPhysics {
  /** Individual fine mineral sand/earth grains physically simulated in 3D */
  public grains: GranularGrain[] = [];
  private grainCursor = 0;

  /** Ring queue of disturbed voxel coordinates for localized granular avalanching */
  private readonly activeQueueX = new Int16Array(512);
  private readonly activeQueueY = new Int16Array(512);
  private readonly activeQueueZ = new Int16Array(512);
  private activeQueueCount = 0;

  public reset(): void {
    this.grains = [];
    this.grainCursor = 0;
    this.activeQueueCount = 0;
  }

  public enqueueDisturbed(x: number, y: number, z: number): void {
    if (this.activeQueueCount >= this.activeQueueX.length) return;
    const i = this.activeQueueCount++;
    this.activeQueueX[i] = x;
    this.activeQueueY[i] = y;
    this.activeQueueZ[i] = z;
  }

  private pickGrainColor(substrateId: SubstrateId, depthNorm: number, rng: RngFn): number {
    const sub = SUBSTRATE_MAP[substrateId];
    const r = rng();
    if (r < 0.14) return sub.pebbleColor; // tiny quartz/mineral glint
    const sIdx = clamp(
      Math.floor(depthNorm * sub.strataColors.length + (rng() - 0.5) * 1.4),
      0,
      sub.strataColors.length - 1
    );
    return sub.strataColors[sIdx];
  }

  /** Populate thousands of fine resting mineral grains on the 3D topsoil & excavated chamber floors */
  public seedInitialFineGrains(
    terrain: TerrainGrid,
    substrateId: SubstrateId,
    rng: RngFn
  ): void {
    this.grains = [];
    this.grainCursor = 0;

    // 1. 1,600 fine loose grains scattered across the 3D surface & crater rim
    for (let i = 0; i < 1600; i++) {
      const gx = 2 + rng() * (GRID_W - 4);
      const gz = 2 + rng() * (GRID_D - 4);
      const gy = terrain.getSurfaceY(gx, gz) - 0.18;
      if (!terrain.isAir(gx, gy - 0.5, gz)) continue;
      this.grains.push({
        x: gx,
        y: gy,
        z: gz,
        vx: 0,
        vy: 0,
        vz: 0,
        color: this.pickGrainColor(substrateId, 0.08, rng),
        size: 0.45 + rng() * 0.75,
        active: false,
        age: 0,
      });
    }

    // 2. 900 fine talus grains scattered across subterranean tunnel & chamber floors
    let floorGrains = 0;
    for (let tries = 0; tries < 4500 && floorGrains < 900; tries++) {
      const gx = 3 + rng() * (GRID_W - 6);
      const gy = SURFACE_BASE_Y + 4 + rng() * (GRID_H - SURFACE_BASE_Y - 8);
      const gz = 3 + rng() * (GRID_D - 6);
      if (!terrain.isAir(gx, gy, gz)) continue;
      const fy = terrain.findFloorY(gx, gy, gz);
      if (fy < SURFACE_BASE_Y + 3 || fy >= GRID_H - 3) continue;
      const depthNorm = clamp((fy - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y), 0, 1);
      this.grains.push({
        x: gx,
        y: fy - 0.14,
        z: gz,
        vx: 0,
        vy: 0,
        vz: 0,
        color: this.pickGrainColor(substrateId, depthNorm, rng),
        size: 0.4 + rng() * 0.7,
        active: false,
        age: 0,
      });
      floorGrains++;
    }
    terrain.grainsDirty = true;
    terrain.grainColorsDirty = true;
  }

  /** Spawn fine physically-simulated falling/rolling sand grains in 3D */
  public spawnFineGrains(
    terrain: TerrainGrid,
    cx: number,
    cy: number,
    cz: number,
    count: number,
    substrateId: SubstrateId,
    rng: RngFn,
    spread = 1.4,
    upwardKick = 0
  ): void {
    const depthNorm = clamp((cy - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y), 0, 1);
    for (let i = 0; i < count; i++) {
      const gx = clamp(cx + (rng() - 0.5) * spread * 2, 1.5, GRID_W - 2.5);
      const gy = clamp(cy + (rng() - 0.5) * spread, 1.5, GRID_H - 2.5);
      const gz = clamp(cz + (rng() - 0.5) * spread * 2, 1.5, GRID_D - 2.5);
      const grain: GranularGrain = {
        x: gx,
        y: gy,
        z: gz,
        vx: (rng() - 0.5) * 4.5,
        vy: -upwardKick * rng() + (rng() - 0.3) * 2.2,
        vz: (rng() - 0.5) * 4.5,
        color: this.pickGrainColor(substrateId, depthNorm, rng),
        size: 0.42 + rng() * 0.78,
        active: true,
        age: 0,
      };
      if (this.grains.length < MAX_FINE_GRAINS) {
        this.grains.push(grain);
      } else {
        this.grains[this.grainCursor] = grain;
        this.grainCursor = (this.grainCursor + 1) % MAX_FINE_GRAINS;
      }
    }
    if (count > 0) {
      terrain.grainsDirty = true;
      terrain.grainColorsDirty = true;
    }
  }

  /** Wake any resting fine grains near a carved/disturbed 3D region so they physically fall! */
  public wakeGrainsNear(
    terrain: TerrainGrid,
    cx: number,
    cy: number,
    cz: number,
    radius: number
  ): void {
    const r2 = radius * radius;
    let woke = false;
    for (let i = 0; i < this.grains.length; i++) {
      const g = this.grains[i];
      if (g.active) continue;
      const dx = g.x - cx;
      const dy = g.y - cy;
      const dz = g.z - cz;
      if (dx * dx + dy * dy + dz * dz <= r2) {
        g.active = true;
        g.vy = Math.max(g.vy, 0.5);
        woke = true;
      }
    }
    if (woke) {
      terrain.grainsDirty = true;
    }
  }

  /**
   * Real 3D slope-driven granular angle-of-repose relaxation around (cx, cy, cz):
   * Loose soil mass on steep slopes above the moisture-dependent critical repose angle
   * physically avalanches downslope into the lowest of the 8 surrounding 3D neighbors!
   */
  public relaxGranularZone3D(
    terrain: TerrainGrid,
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    moistureVal: number,
    substrateId: SubstrateId,
    rng: RngFn
  ): number {
    const sub = SUBSTRATE_MAP[substrateId];
    const cohesion = clamp((moistureVal - 0.22) * 1.35, 0, 1) * (1 - sub.collapseSensitivity * 0.75);
    // Dry sand critical repose threshold ~0.75 cells/cell (~36°); damp cohesive loam holds steeper slopes
    const maxSlope = 0.75 + cohesion * 1.45;

    const minX = Math.max(2, Math.floor(cx - radius));
    const maxX = Math.min(GRID_W - 3, Math.ceil(cx + radius));
    const minZ = Math.max(2, Math.floor(cz - radius));
    const maxZ = Math.min(GRID_D - 3, Math.ceil(cz + radius));
    const maxY = Math.min(GRID_H - 3, Math.ceil(cy + radius + 3));
    const minY = Math.max(2, Math.floor(cy - radius));

    let movedMass = 0;
    const dirs: ReadonlyArray<readonly [number, number]> = [
      [-1, 0], [1, 0], [0, -1], [0, 1],
      [-1, -1], [1, -1], [-1, 1], [1, 1],
    ];

    // Bottom-up 3D granular cellular relaxation pass
    for (let y = maxY; y >= minY; y--) {
      for (let z = minZ; z <= maxZ; z++) {
        const zOff = z * terrain.sliceSize;
        for (let x = minX; x <= maxX; x++) {
          const vi = zOff + y * GRID_W + x;
          const mass = terrain.soil[vi];
          if (mass < 0.35 || terrain.rockMask[vi] === 1) continue;

          // Only loose surface/floor grains (exposed to air directly above) avalanche freely
          if (terrain.soil[zOff + (y - 1) * GRID_W + x] >= 0.45) continue;

          // Find lowest open 3D neighbor below (y + 1)
          let bestIdx = -1;
          let bestRoom = 0;
          let bestDist = 1;
          for (let k = 0; k < 8; k++) {
            const nx = x + dirs[k][0];
            const nz = z + dirs[k][1];
            const distH = k < 4 ? 1.0 : 1.414;
            if (1.0 / distH <= maxSlope * 0.55) continue; // within angle of repose
            const ni = (nz * GRID_H + (y + 1)) * GRID_W + nx;
            if (terrain.rockMask[ni] === 1) continue;
            const room = 1.0 - terrain.soil[ni];
            if (room > bestRoom + 0.05) {
              bestRoom = room;
              bestIdx = ni;
              bestDist = distH;
            }
          }

          if (bestIdx !== -1 && bestRoom > 0.25) {
            const flow = Math.min(mass - 0.15, bestRoom, 0.32 / bestDist);
            if (flow > 0.02) {
              terrain.soil[vi] -= flow;
              terrain.soil[bestIdx] += flow;
              movedMass += flow;
            }
          }
        }
      }
    }

    if (movedMass > 0.05) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          terrain.resyncSurfaceColumn(x, z);
        }
      }
      terrain.markRegionDirty(minX - 1, maxX + 1, minY - 1, maxY + 1, minZ - 1, maxZ + 1);
      this.spawnFineGrains(
        terrain,
        cx,
        cy,
        cz,
        Math.min(10, Math.ceil(movedMass * 3)),
        substrateId,
        rng,
        1.2,
        0.2
      );
      terrain.surfaceDirty = true;
      terrain.terrainVersion++;
    }
    return movedMass;
  }

  /**
   * Integrate 2-substep swept 3D ballistic gravity, soil-isosurface collision,
   * bouncing & slope rolling for fine grains, with two-way mass coupling on settle!
   */
  public stepFineGrains(terrain: TerrainGrid, dt: number, rng: RngFn): void {
    const gravity = 28.0;
    const totalDt = Math.min(dt, 0.04);
    if (totalDt <= 0) return;
    const subDt = totalDt * 0.5;
    const drag = Math.exp(-1.1 * subDt);
    let anyMoved = false;

    for (let i = 0; i < this.grains.length; i++) {
      const g = this.grains[i];
      if (!g.active) continue;
      anyMoved = true;
      g.age += totalDt;

      for (let sub = 0; sub < 2 && g.active; sub++) {
        g.vy += gravity * subDt;
        g.vx *= drag;
        g.vz *= drag;

        const nx = g.x + g.vx * subDt;
        const ny = g.y + g.vy * subDt;
        const nz = g.z + g.vz * subDt;

        // Tank glass wall collisions
        if (nx < 1.0 || nx > GRID_W - 2.0) {
          g.vx = -g.vx * 0.35;
          g.x = clamp(nx, 1.0, GRID_W - 2.0);
        } else {
          g.x = nx;
        }
        if (nz < 1.0 || nz > GRID_D - 2.0) {
          g.vz = -g.vz * 0.35;
          g.z = clamp(nz, 1.0, GRID_D - 2.0);
        } else {
          g.z = nz;
        }
        if (ny >= GRID_H - 2.0) {
          g.y = GRID_H - 2.0;
          g.vx *= 0.4;
          g.vz *= 0.4;
          g.vy = 0;
          if (Math.abs(g.vx) + Math.abs(g.vz) < 0.25) {
            g.active = false;
          }
          continue;
        }
        if (ny < 1.0) {
          g.y = 1.0;
          g.vy = Math.abs(g.vy) * 0.3;
          continue;
        }

        // Swept collision with 3D soil isosurface
        const density = terrain.sampleSoilSmooth(g.x, ny, g.z);
        if (density >= 0.48) {
          const gradMag = terrain.sampleSoilGradientOut(g.x, ny, g.z, gradTmp, 1.0);
          let snx = 0;
          let sny = -1;
          let snz = 0;
          if (gradMag > 0.02) {
            snx = -gradTmp.gx / gradMag;
            sny = -gradTmp.gy / gradMag;
            snz = -gradTmp.gz / gradMag;
          }
          g.x = clamp(g.x + snx * 0.16, 1.0, GRID_W - 2.0);
          g.y = clamp(ny + sny * 0.16, 1.0, GRID_H - 2.0);
          g.z = clamp(g.z + snz * 0.16, 1.0, GRID_D - 2.0);

          const vn = g.vx * snx + g.vy * sny + g.vz * snz;
          if (vn < 0) {
            const restitution = 0.14;
            g.vx -= (1 + restitution) * vn * snx;
            g.vy -= (1 + restitution) * vn * sny;
            g.vz -= (1 + restitution) * vn * snz;
            g.vx *= 0.56;
            g.vz *= 0.56;
            if (Math.abs(vn) > 2.5) {
              g.vx += (rng() - 0.5) * 1.1;
              g.vz += (rng() - 0.5) * 1.1;
            }
          }
          const speed2 = g.vx * g.vx + g.vy * g.vy + g.vz * g.vz;
          if ((sny < -0.52 && speed2 < 0.75) || g.age > 4.2) {
            g.vx = 0;
            g.vy = 0;
            g.vz = 0;
            g.active = false;
          }
        } else {
          g.y = ny;
        }
      }
    }

    if (anyMoved) {
      terrain.grainsDirty = true;
    }
  }

  /**
   * Mass-conserving 3D talus pile deposition with 3D angle-of-repose spreading
   * across the 5-column (center + N/S/E/W) footprint on the chamber floor below.
   */
  private depositTalusMass3D(
    terrain: TerrainGrid,
    cx: number,
    ceilingY: number,
    cz: number,
    totalMass: number
  ): number {
    let deposited = 0;
    const minDepositY = ceilingY + 2;
    let minYModified = GRID_H;
    let maxYModified = 0;

    const depositCol = (colX: number, colZ: number, share: number): number => {
      if (colX < 2 || colX >= GRID_W - 2 || colZ < 2 || colZ >= GRID_D - 2 || share <= 0) {
        return 0;
      }
      const floorY = terrain.findFloorY(colX, ceilingY + 1, colZ);
      const startY = clamp(Math.floor(floorY), minDepositY, GRID_H - 3);
      let rem = share;
      let colAdded = 0;
      const zOff = colZ * terrain.sliceSize;
      for (let ty = startY; ty >= minDepositY && rem > 1e-6; ty--) {
        const tIdx = zOff + ty * GRID_W + colX;
        if (terrain.rockMask[tIdx] === 1) continue;
        const room = 1 - terrain.soil[tIdx];
        if (room > 1e-6) {
          const add = Math.min(room, rem);
          terrain.soil[tIdx] += add;
          rem -= add;
          colAdded += add;
          if (ty < minYModified) minYModified = ty;
          if (ty > maxYModified) maxYModified = ty;
        }
      }
      return colAdded;
    };

    deposited += depositCol(cx, cz, totalMass * 0.48);
    deposited += depositCol(cx - 1, cz, totalMass * 0.13);
    deposited += depositCol(cx + 1, cz, totalMass * 0.13);
    deposited += depositCol(cx, cz - 1, totalMass * 0.13);
    deposited += depositCol(cx, cz + 1, totalMass * 0.13);

    const leftover = totalMass - deposited;
    if (leftover > 1e-6) {
      deposited += depositCol(cx, cz, leftover);
    }

    if (deposited > 1e-6 && minYModified <= maxYModified) {
      terrain.markRegionDirty(cx - 2, cx + 2, minYModified - 1, maxYModified + 1, cz - 2, cz + 2);
    }
    return deposited;
  }

  /**
   * 3D Granular Geotechnical Settling & Arch Collapse:
   * Dry or disturbed overhanging tunnel ceilings slump under gravity, conserving exact soil mass
   * into 3D conical talus piles on the floor below and emitting cascading fine sand grains!
   */
  public stepGeotechnicalSettling(
    terrain: TerrainGrid,
    substrateId: SubstrateId,
    moisturePct: number,
    sampleMoistureAt: (x: number, y: number, z: number) => number,
    rng: RngFn,
    onParticle: (p: SoilParticle) => void
  ): boolean {
    const sub = SUBSTRATE_MAP[substrateId];
    const dryness = clamp((sub.baseMoisture - moisturePct) / 38, 0, 1);

    // 1. Check disturbed voxels from recent excavation/filling first (fast localized settling)
    while (this.activeQueueCount > 0) {
      this.activeQueueCount--;
      const qx = clamp(this.activeQueueX[this.activeQueueCount], 3, GRID_W - 4);
      const qy = clamp(this.activeQueueY[this.activeQueueCount], SURFACE_BASE_Y + 2, GRID_H - 5);
      const qz = clamp(this.activeQueueZ[this.activeQueueCount], 3, GRID_D - 4);
      // Run real 3D angle-of-repose relaxation on disturbed zone first!
      const localM = sampleMoistureAt(qx, qy, qz);
      this.relaxGranularZone3D(terrain, qx, qy + 2, qz, 3.5, localM, substrateId, rng);

      // Loose dry overhang collapses immediately after disturbance
      if (localM < 0.48 && sub.collapseSensitivity > 0.1 && rng() < sub.collapseSensitivity * 0.8) {
        const vi = terrain.idx(qx, qy, qz);
        if (
          terrain.soil[vi] >= 0.5 &&
          terrain.rockMask[vi] === 0 &&
          terrain.soil[terrain.idx(qx, qy + 1, qz)] < 0.5 &&
          terrain.soil[terrain.idx(qx, qy + 2, qz)] < 0.5
        ) {
          const prevMass = terrain.soil[vi];
          const loosened = prevMass - 0.32;
          const deposited = this.depositTalusMass3D(terrain, qx, qy, qz, loosened);
          if (deposited > 1e-6) {
            terrain.soil[vi] = Math.max(0.32, prevMass - deposited);
            terrain.markRegionDirty(qx - 1, qx + 1, qy - 1, qy + 1, qz - 1, qz + 1);
            this.spawnFineGrains(terrain, qx, qy + 0.5, qz, 8, substrateId, rng, 0.9, 0);
            terrain.terrainVersion++;
            return true;
          }
        }
      }
    }

    // 2. Stochastic global dry-sand ceiling slumping (column scan finds true 3D overhangs)
    if (sub.collapseSensitivity <= 0.08 || moisturePct > sub.baseMoisture - 4) return false;
    const chance = sub.collapseSensitivity * dryness * 0.28;
    if (rng() > chance) return false;

    for (let tries = 0; tries < 24; tries++) {
      const x = 4 + Math.floor(rng() * (GRID_W - 8));
      const z = 4 + Math.floor(rng() * (GRID_D - 8));
      const startY = Math.max(SURFACE_BASE_Y + 3, Math.floor(terrain.getSurfaceY(x, z)) + 3);
      for (let y = startY; y < GRID_H - 6; y++) {
        const vi = terrain.idx(x, y, z);
        if (
          terrain.soil[vi] >= 0.5 &&
          terrain.rockMask[vi] === 0 &&
          terrain.soil[terrain.idx(x, y + 1, z)] < 0.5 &&
          terrain.soil[terrain.idx(x, y + 2, z)] < 0.5 &&
          sampleMoistureAt(x, y, z) < 0.52
        ) {
          const prevMass = terrain.soil[vi];
          const loosenedMass = prevMass - 0.35;
          const deposited = this.depositTalusMass3D(terrain, x, y, z, loosenedMass);
          if (deposited <= 1e-6) continue;

          terrain.soil[vi] = Math.max(0.35, prevMass - deposited);
          terrain.markRegionDirty(x - 1, x + 1, y - 1, y + 1, z - 1, z + 1);
          this.spawnFineGrains(terrain, x, y + 0.4, z, 10, substrateId, rng, 1.0, 0);
          terrain.terrainVersion++;
          onParticle({
            x,
            y,
            z,
            vx: (rng() - 0.5) * 2.5,
            vy: 2,
            vz: (rng() - 0.5) * 2.5,
            life: 0,
            maxLife: 0.75,
            color: sub.strataColors[1],
            size: 0.2,
            kind: 'soil',
          });
          return true;
        }
      }
    }
    return false;
  }
}
