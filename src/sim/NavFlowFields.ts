import { findChamberByKind } from './chambers';
import { FIELD_D, FIELD_H, FIELD_W, GRID_D, GRID_H, GRID_W } from './config';
import { clamp, dist3 } from './math';
import { TerrainGrid } from './TerrainGrid';
import { AntEntity, Chamber } from './types';

export interface SurfaceEntrance {
  x: number;
  z: number;
}

/**
 * Full 3D BFS Navigation Flow Fields on the 42 x 32 x 30 3D cavity grid.
 * Guides ants smoothly through winding 3D helical tunnels, vertical shafts,
 * and multi-level chambers in X, Y, and Z!
 */
export class NavFlowFields {
  private navDirty = true;
  private navImmediate = false;
  private navRebuildCooldown = 0;

  private readonly sliceSize = FIELD_W * FIELD_H;
  private readonly totalSize = FIELD_W * FIELD_H * FIELD_D;

  private readonly distToSurface: Int16Array;
  private readonly distToGranary: Int16Array;
  private readonly distToNursery: Int16Array;
  private readonly distToQueen: Int16Array;
  private readonly distToFungus: Int16Array;
  private readonly distToCompost: Int16Array;
  private readonly passable: Uint8Array;
  private readonly bfsQueue: Int32Array;

  public surfaceEntrances: SurfaceEntrance[] = [
    { x: Math.round(GRID_W * 0.5), z: Math.round(GRID_D * 0.56) },
  ];

  constructor() {
    this.distToSurface = new Int16Array(this.totalSize);
    this.distToGranary = new Int16Array(this.totalSize);
    this.distToNursery = new Int16Array(this.totalSize);
    this.distToQueen = new Int16Array(this.totalSize);
    this.distToFungus = new Int16Array(this.totalSize);
    this.distToCompost = new Int16Array(this.totalSize);
    this.passable = new Uint8Array(this.totalSize);
    this.bfsQueue = new Int32Array(this.totalSize);
  }

  public reset(): void {
    this.navDirty = true;
    this.navImmediate = false;
    this.navRebuildCooldown = 0;
  }

  public markDirty(immediate = false): void {
    this.navDirty = true;
    if (immediate) this.navImmediate = true;
  }

  /** Throttled 4Hz background BFS rebuilds unless interactive sculpt demands immediate update */
  public tickAndRebuildIfNeeded(dt: number, terrain: TerrainGrid, chambers: Chamber[]): void {
    this.navRebuildCooldown = Math.max(0, this.navRebuildCooldown - dt);
    if (this.navDirty && (this.navImmediate || this.navRebuildCooldown <= 0)) {
      this.rebuild(terrain, chambers);
    }
  }

  public findNearestEntrance(gx: number, gz: number): SurfaceEntrance {
    if (this.surfaceEntrances.length === 0) {
      return { x: Math.round(GRID_W * 0.5), z: Math.round(GRID_D * 0.56) };
    }
    let best = this.surfaceEntrances[0];
    let bestD2 = (gx - best.x) ** 2 + (gz - best.z) ** 2;
    for (let i = 1; i < this.surfaceEntrances.length; i++) {
      const e = this.surfaceEntrances[i];
      const d2 = (gx - e.x) ** 2 + (gz - e.z) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = e;
      }
    }
    return best;
  }

  public findNearestEntranceX(gx: number, gz = GRID_D * 0.5): number {
    return this.findNearestEntrance(gx, gz).x;
  }

  public getSurfaceDistance(gx: number, gy: number, gz = GRID_D * 0.5): number {
    const fx = clamp(Math.floor((gx / GRID_W) * FIELD_W), 0, FIELD_W - 1);
    const fy = clamp(Math.floor((gy / GRID_H) * FIELD_H), 0, FIELD_H - 1);
    const fz = clamp(Math.floor((gz / GRID_D) * FIELD_D), 0, FIELD_D - 1);
    return this.distToSurface[(fz * FIELD_H + fy) * FIELD_W + fx];
  }

  public getFieldForAnt(
    ant: AntEntity,
    targetOnSurface: boolean,
    hasFungusGarden: boolean,
    chambers: Chamber[]
  ): Int16Array | null {
    if (targetOnSurface || ant.task === 'carrying_soil') {
      return this.distToSurface;
    }
    if (ant.task === 'returning_food') {
      return ant.carrying === 'leaf' && hasFungusGarden ? this.distToFungus : this.distToGranary;
    }
    if (ant.task === 'carrying_waste') {
      if (ant.carrying === 'waste') {
        const compost = chambers.find((c) => c.kind === 'compost');
        return compost ? this.distToCompost : this.distToSurface;
      }
      return null;
    }
    if (ant.task === 'tending_brood' || ant.task === 'carrying_brood') {
      const qc = findChamberByKind(chambers, 'queen', 0);
      const nc = findChamberByKind(chambers, 'nursery', 1);
      if (qc && dist3(ant.targetX, ant.targetY, ant.targetZ, qc.x, qc.y, qc.z) < 12) {
        return this.distToQueen;
      }
      if (nc && dist3(ant.targetX, ant.targetY, ant.targetZ, nc.x, nc.y, nc.z) < 12) {
        return this.distToNursery;
      }
      return ant.task === 'tending_brood' ? this.distToNursery : null;
    }
    if (ant.task === 'tending_fungus') {
      return this.distToFungus;
    }
    if (ant.task === 'patrolling' && chambers.length >= 3) {
      const qc = findChamberByKind(chambers, 'queen', 0);
      const nc = findChamberByKind(chambers, 'nursery', 1);
      const gc = findChamberByKind(chambers, 'granary', 2);
      if (qc && nc && gc) {
        const dQ = dist3(ant.targetX, ant.targetY, ant.targetZ, qc.x, qc.y, qc.z);
        const dN = dist3(ant.targetX, ant.targetY, ant.targetZ, nc.x, nc.y, nc.z);
        const dG = dist3(ant.targetX, ant.targetY, ant.targetZ, gc.x, gc.y, gc.z);
        if (dQ <= dN && dQ <= dG && dQ < 12) return this.distToQueen;
        if (dN <= dG && dN < 12) return this.distToNursery;
        if (dG < 12) return this.distToGranary;
        return this.distToSurface;
      }
    }
    if (ant.task === 'digging' && ant.y < 19) {
      // Guide excavators near the surface/entrance smoothly down the vertical shaft into the nest
      return this.distToQueen;
    }
    return null;
  }

  public rebuild(terrain: TerrainGrid, chambers: Chamber[]): void {
    this.navDirty = false;
    this.navImmediate = false;
    this.navRebuildCooldown = 0.25;

    // 1. Build 3D passability mask (a half-res cell is passable if any of its 2x2x2 voxels is air
    //    AND it is at/below the topsoil — blocking open sky prevents chamber BFS from leaking upward!)
    const soil = terrain.soil;
    const slice = terrain.sliceSize;
    for (let fz = 0; fz < FIELD_D; fz++) {
      const gz0 = fz * 2;
      const gz1 = Math.min(GRID_D - 1, gz0 + 1);
      const fzOff = fz * this.sliceSize;
      for (let fx = 0; fx < FIELD_W; fx++) {
        const gx0 = fx * 2;
        const gx1 = Math.min(GRID_W - 1, gx0 + 1);
        const surfY = terrain.getSurfaceY(gx0 + 0.5, gz0 + 0.5);
        for (let fy = 0; fy < FIELD_H; fy++) {
          const gy0 = fy * 2;
          const gy1 = Math.min(GRID_H - 1, gy0 + 1);
          const fyOff = fzOff + fy * FIELD_W;
          // Exclude open sky strictly above topsoil so subterranean BFS flows stay inside tunnels
          if (gy1 < surfY - 1.0) {
            this.passable[fyOff + fx] = 0;
            continue;
          }
          const open =
            soil[gz0 * slice + gy0 * GRID_W + gx0] < 0.52 ||
            soil[gz0 * slice + gy0 * GRID_W + gx1] < 0.52 ||
            soil[gz0 * slice + gy1 * GRID_W + gx0] < 0.52 ||
            soil[gz1 * slice + gy0 * GRID_W + gx0] < 0.52 ||
            soil[gz1 * slice + gy1 * GRID_W + gx1] < 0.52;
          this.passable[fyOff + fx] = open ? 1 : 0;
        }
      }
    }

    // 2. Discover 3D surface tunnel mouths across the 2D (x, z) surface and compute each mouth's open centroid
    const clusters: Array<{ sumX: number; sumZ: number; count: number; cells: Array<[number, number]> }> = [];
    for (let gz = 4; gz < GRID_D - 4; gz += 2) {
      for (let gx = 4; gx < GRID_W - 4; gx += 2) {
        if (!terrain.isOverTunnelMouth(gx, gz)) continue;
        let cluster = clusters.find(
          (c) => Math.hypot(c.sumX / c.count - gx, c.sumZ / c.count - gz) < 7.5
        );
        if (!cluster) {
          cluster = { sumX: 0, sumZ: 0, count: 0, cells: [] };
          clusters.push(cluster);
        }
        cluster.sumX += gx;
        cluster.sumZ += gz;
        cluster.count++;
        cluster.cells.push([gx, gz]);
      }
    }
    const entrances: SurfaceEntrance[] = clusters.map((c) => {
      const cx = c.sumX / c.count;
      const cz = c.sumZ / c.count;
      // Pick the open mouth cell closest to the centroid so the entrance point is guaranteed open straight down
      let bestX = c.cells[0][0];
      let bestZ = c.cells[0][1];
      let bestD2 = Infinity;
      for (const [mx, mz] of c.cells) {
        const d2 = (mx - cx) * (mx - cx) + (mz - cz) * (mz - cz);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestX = mx;
          bestZ = mz;
        }
      }
      return { x: bestX, z: bestZ };
    });
    this.surfaceEntrances =
      entrances.length > 0
        ? entrances
        : [{ x: Math.round(GRID_W * 0.5), z: Math.round(GRID_D * 0.56) }];

    const toSeed = (gx: number, gy: number, gz: number): [number, number, number] => [
      clamp(Math.floor((gx / GRID_W) * FIELD_W), 1, FIELD_W - 2),
      clamp(Math.floor((gy / GRID_H) * FIELD_H), 1, FIELD_H - 2),
      clamp(Math.floor((gz / GRID_D) * FIELD_D), 1, FIELD_D - 2),
    ];

    const surfaceSeeds = this.surfaceEntrances.map((e) =>
      toSeed(e.x, Math.max(2, terrain.getSurfaceY(e.x, e.z) - 0.8), e.z)
    );
    // Ensure each entrance mouth cell and the cell just above it are passable for distToSurface emergence
    for (const [sx, sy, sz] of surfaceSeeds) {
      this.passable[(sz * FIELD_H + sy) * FIELD_W + sx] = 1;
      if (sy + 1 < FIELD_H - 1) {
        this.passable[(sz * FIELD_H + (sy + 1)) * FIELD_W + sx] = 1;
      }
    }
    this.computeBfs3D(surfaceSeeds, this.distToSurface);

    const queen = findChamberByKind(chambers, 'queen', 0);
    const nursery = findChamberByKind(chambers, 'nursery', 1) ?? queen;
    const granary = findChamberByKind(chambers, 'granary', 2) ?? queen;
    const fungus = findChamberByKind(chambers, 'fungus', 3) ?? queen;
    const compost = findChamberByKind(chambers, 'compost', 3) ?? queen;

    if (queen) {
      const qy = terrain.findFloorY(queen.x, queen.y, queen.z) - 1.0;
      this.computeBfs3D([toSeed(queen.x, qy, queen.z)], this.distToQueen);
    }
    if (nursery) {
      const ny = terrain.findFloorY(nursery.x, nursery.y, nursery.z) - 1.0;
      this.computeBfs3D([toSeed(nursery.x, ny, nursery.z)], this.distToNursery);
    }
    if (granary) {
      const gy = terrain.findFloorY(granary.x, granary.y, granary.z) - 1.0;
      this.computeBfs3D([toSeed(granary.x, gy, granary.z)], this.distToGranary);
    }
    if (fungus) {
      const fy = terrain.findFloorY(fungus.x, fungus.y, fungus.z) - 1.0;
      this.computeBfs3D([toSeed(fungus.x, fy, fungus.z)], this.distToFungus);
    }
    if (compost) {
      const cy = terrain.findFloorY(compost.x, compost.y, compost.z) - 1.0;
      this.computeBfs3D([toSeed(compost.x, cy, compost.z)], this.distToCompost);
    }
  }

  private computeBfs3D(seeds: Array<[number, number, number]>, distArr: Int16Array): void {
    distArr.fill(-1);
    const queue = this.bfsQueue;
    const passable = this.passable;
    const slice = this.sliceSize;
    let head = 0;
    let tail = 0;

    for (const [sx, sy, sz] of seeds) {
      const i = (sz * FIELD_H + sy) * FIELD_W + sx;
      if (distArr[i] === -1) {
        distArr[i] = 0;
        queue[tail++] = i;
      }
    }

    while (head < tail) {
      const curr = queue[head++];
      const nextDist = distArr[curr] + 1;
      const fz = Math.floor(curr / slice);
      const rem = curr - fz * slice;
      const fy = Math.floor(rem / FIELD_W);
      const fx = rem - fy * FIELD_W;

      // 6-connected 3D neighbors
      if (fx > 1) {
        const n = curr - 1;
        if (distArr[n] === -1 && passable[n] === 1) {
          distArr[n] = nextDist;
          queue[tail++] = n;
        }
      }
      if (fx < FIELD_W - 2) {
        const n = curr + 1;
        if (distArr[n] === -1 && passable[n] === 1) {
          distArr[n] = nextDist;
          queue[tail++] = n;
        }
      }
      if (fy > 1) {
        const n = curr - FIELD_W;
        if (distArr[n] === -1 && passable[n] === 1) {
          distArr[n] = nextDist;
          queue[tail++] = n;
        }
      }
      if (fy < FIELD_H - 2) {
        const n = curr + FIELD_W;
        if (distArr[n] === -1 && passable[n] === 1) {
          distArr[n] = nextDist;
          queue[tail++] = n;
        }
      }
      if (fz > 1) {
        const n = curr - slice;
        if (distArr[n] === -1 && passable[n] === 1) {
          distArr[n] = nextDist;
          queue[tail++] = n;
        }
      }
      if (fz < FIELD_D - 2) {
        const n = curr + slice;
        if (distArr[n] === -1 && passable[n] === 1) {
          distArr[n] = nextDist;
          queue[tail++] = n;
        }
      }
    }
  }

  /**
   * Sample smooth 3D unit flow direction pointing downhill toward the BFS goal.
   * Writes into `out` and returns true if a valid flow gradient exists.
   */
  public sampleFlowDir3D(
    gx: number,
    gy: number,
    gz: number,
    field: Int16Array,
    out: { dx: number; dy: number; dz: number }
  ): boolean {
    const fx = clamp(Math.floor((gx / GRID_W) * FIELD_W), 1, FIELD_W - 2);
    const fy = clamp(Math.floor((gy / GRID_H) * FIELD_H), 1, FIELD_H - 2);
    const fz = clamp(Math.floor((gz / GRID_D) * FIELD_D), 1, FIELD_D - 2);
    const cIdx = (fz * FIELD_H + fy) * FIELD_W + fx;
    const baseDist = field[cIdx];

    let sx = 0;
    let sy = 0;
    let sz = 0;
    const slice = this.sliceSize;

    for (let dz = -1; dz <= 1; dz++) {
      const zOff = (fz + dz) * slice;
      for (let dy = -1; dy <= 1; dy++) {
        const yOff = zOff + (fy + dy) * FIELD_W;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          const nd = field[yOff + fx + dx];
          if (nd >= 0 && (baseDist < 0 || nd < baseDist)) {
            const drop = baseDist < 0 ? 1 : baseDist - nd;
            const invLen = 1 / Math.hypot(dx, dy, dz);
            const w = drop * invLen;
            sx += dx * w;
            sy += dy * w;
            sz += dz * w;
          }
        }
      }
    }

    const mag = Math.hypot(sx, sy, sz);
    if (mag < 1e-4) return false;
    out.dx = sx / mag;
    out.dy = sy / mag;
    out.dz = sz / mag;
    return true;
  }
}
