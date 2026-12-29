import { GRID_H, GRID_W } from './config';
import { clamp, dist } from './math';
import { TerrainGrid } from './TerrainGrid';
import { AntEntity, Chamber } from './types';

export class NavFlowFields {
  private navDirty = true;
  private navImmediate = false;
  private navRebuildCooldown = 0;

  private readonly distToSurface: Int16Array;
  private readonly distToGranary: Int16Array;
  private readonly distToNursery: Int16Array;
  private readonly distToQueen: Int16Array;
  private readonly distToFungus: Int16Array;
  private readonly distToCompost: Int16Array;
  private surfaceEntrances: number[] = [Math.round(GRID_W * 0.5)];
  private readonly bfsQueue: Int32Array;

  constructor() {
    const size = GRID_W * GRID_H;
    this.distToSurface = new Int16Array(size);
    this.distToGranary = new Int16Array(size);
    this.distToNursery = new Int16Array(size);
    this.distToQueen = new Int16Array(size);
    this.distToFungus = new Int16Array(size);
    this.distToCompost = new Int16Array(size);
    this.bfsQueue = new Int32Array(size);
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

  /** P0 optimization: throttle background BFS rebuilds to 4 Hz unless interactive dig demands immediate update */
  public tickAndRebuildIfNeeded(dt: number, terrain: TerrainGrid, chambers: Chamber[]): void {
    this.navRebuildCooldown = Math.max(0, this.navRebuildCooldown - dt);
    if (this.navDirty && (this.navImmediate || this.navRebuildCooldown <= 0)) {
      this.rebuild(terrain, chambers);
    }
  }

  public findNearestEntranceX(gx: number): number {
    if (this.surfaceEntrances.length === 0) return Math.round(GRID_W * 0.5);
    let bestX = this.surfaceEntrances[0];
    let bestD = Math.abs(gx - bestX);
    for (let i = 1; i < this.surfaceEntrances.length; i++) {
      const d = Math.abs(gx - this.surfaceEntrances[i]);
      if (d < bestD) {
        bestD = d;
        bestX = this.surfaceEntrances[i];
      }
    }
    return bestX;
  }

  /** Returns BFS steps to nearest surface entrance (-1 if unreachable/solid). */
  public getSurfaceDistance(gx: number, gy: number): number {
    const ix = clamp(Math.floor(gx), 0, GRID_W - 1);
    const iy = clamp(Math.floor(gy), 0, GRID_H - 1);
    return this.distToSurface[iy * GRID_W + ix];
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
      const qc = chambers[0];
      const nc = chambers[1];
      if (qc && dist(ant.targetX, ant.targetY, qc.x, qc.y) < 15) {
        return this.distToQueen;
      }
      if (nc && dist(ant.targetX, ant.targetY, nc.x, nc.y) < 15) {
        return this.distToNursery;
      }
      // Upper thermoregulation chambers use smooth direct steering + whisker wall-following
      return ant.task === 'tending_brood' ? this.distToNursery : null;
    }
    if (ant.task === 'tending_fungus') {
      return this.distToFungus;
    }
    if (ant.task === 'patrolling' && chambers.length >= 3) {
      const dQ = dist(ant.targetX, ant.targetY, chambers[0].x, chambers[0].y);
      const dN = dist(ant.targetX, ant.targetY, chambers[1].x, chambers[1].y);
      const dG = dist(ant.targetX, ant.targetY, chambers[2].x, chambers[2].y);
      if (dQ <= dN && dQ <= dG && dQ < 12) return this.distToQueen;
      if (dN <= dG && dN < 12) return this.distToNursery;
      if (dG < 12) return this.distToGranary;
      return this.distToSurface;
    }
    return null;
  }

  public rebuild(terrain: TerrainGrid, chambers: Chamber[]): void {
    this.navDirty = false;
    this.navImmediate = false;
    this.navRebuildCooldown = 0.25;

    const entrances: number[] = [];
    let inMouth = false;
    let mouthStart = 0;
    for (let x = 4; x < GRID_W - 4; x++) {
      const open = terrain.isOverTunnelMouth(x);
      if (open && !inMouth) {
        inMouth = true;
        mouthStart = x;
      } else if (!open && inMouth) {
        inMouth = false;
        entrances.push(Math.round((mouthStart + x - 1) * 0.5));
      }
    }
    if (inMouth) entrances.push(Math.round((mouthStart + GRID_W - 5) * 0.5));
    this.surfaceEntrances = entrances.length > 0 ? entrances : [Math.round(GRID_W * 0.5)];

    const surfaceSeeds: Array<[number, number]> = this.surfaceEntrances.map((ex) => [
      ex,
      Math.max(4, Math.floor(terrain.surfaceY[ex]) - 1),
    ]);
    this.computeBfsField(surfaceSeeds, this.distToSurface, terrain);

    const queen = chambers[0];
    const nursery = chambers[1] || queen;
    const granary = chambers[2] || queen;
    const fungus = chambers.find((c) => c.kind === 'fungus') || chambers[3] || queen;
    const compost = chambers.find((c) => c.kind === 'compost') || chambers[3] || queen;

    if (queen) {
      const qy = Math.round(terrain.findFloorY(queen.x, queen.y) - 1.5);
      this.computeBfsField([[Math.round(queen.x), qy]], this.distToQueen, terrain);
    }
    if (nursery) {
      const ny = Math.round(terrain.findFloorY(nursery.x, nursery.y) - 1.5);
      this.computeBfsField([[Math.round(nursery.x), ny]], this.distToNursery, terrain);
    }
    if (granary) {
      const gy = Math.round(terrain.findFloorY(granary.x, granary.y) - 1.5);
      this.computeBfsField([[Math.round(granary.x), gy]], this.distToGranary, terrain);
    }
    if (fungus) {
      const fy = Math.round(terrain.findFloorY(fungus.x, fungus.y) - 1.5);
      this.computeBfsField([[Math.round(fungus.x), fy]], this.distToFungus, terrain);
    }
    if (compost) {
      const cy = Math.round(terrain.findFloorY(compost.x, compost.y) - 1.5);
      this.computeBfsField([[Math.round(compost.x), cy]], this.distToCompost, terrain);
    }
  }

  private computeBfsField(
    seeds: Array<[number, number]>,
    out: Int16Array,
    terrain: TerrainGrid
  ): void {
    out.fill(-1);
    let head = 0;
    let tail = 0;

    for (const [sx, sy] of seeds) {
      const cx = clamp(sx, 3, GRID_W - 4);
      const cy = clamp(sy, 4, GRID_H - 4);
      const idx = cy * GRID_W + cx;
      if (out[idx] === -1) {
        out[idx] = 0;
        this.bfsQueue[tail++] = idx;
      }
    }

    const dirs = [-1, 1, -GRID_W, GRID_W];
    while (head < tail) {
      const curr = this.bfsQueue[head++];
      const currDist = out[curr];
      const cx = curr % GRID_W;
      const cy = (curr - cx) / GRID_W;

      for (let d = 0; d < 4; d++) {
        const next = curr + dirs[d];
        if (next < 0 || next >= GRID_W * GRID_H) continue;
        if (out[next] !== -1) continue;
        const nx = next % GRID_W;
        const ny = (next - nx) / GRID_W;
        if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
        if (nx < 3 || nx >= GRID_W - 3 || ny < 4 || ny >= GRID_H - 3) continue;

        if (terrain.soil[next] >= 0.5) continue;
        if (ny < Math.floor(terrain.surfaceY[nx]) - 1) continue;

        out[next] = currDist + 1;
        this.bfsQueue[tail++] = next;
      }
    }
  }

  /**
   * Computes a smooth continuous weighted-gradient direction from the BFS distance field
   * (instead of snapping to a single discrete integer neighbor cell).
   */
  public sampleFlowAngle(gx: number, gy: number, field: Int16Array): number | null {
    const ix = clamp(Math.floor(gx), 3, GRID_W - 4);
    const iy = clamp(Math.floor(gy), 4, GRID_H - 4);
    const currDist = field[iy * GRID_W + ix];
    if (currDist <= 0) return null;

    let sumX = 0;
    let sumY = 0;

    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = ix + dx;
        const ny = iy + dy;
        if (nx < 3 || nx >= GRID_W - 3 || ny < 4 || ny >= GRID_H - 3) continue;
        const nd = field[ny * GRID_W + nx];
        if (nd >= 0 && nd < currDist) {
          const drop = currDist - nd;
          const invD2 = 1 / (dx * dx + dy * dy);
          const weight = drop * invD2;
          sumX += dx * weight;
          sumY += dy * weight;
        }
      }
    }

    if (sumX * sumX + sumY * sumY < 1e-6) return null;
    return Math.atan2(sumY, sumX);
  }
}
