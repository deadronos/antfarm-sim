import { GRID_D, GRID_H, GRID_W } from './config';
import { clamp } from './math';
import { AntEntity } from './types';

export const SPATIAL_HASH_COLS = 12;
export const SPATIAL_HASH_ROWS = 9;
export const SPATIAL_HASH_LAYERS = 9;

/**
 * Lightweight, zero-allocation-per-tick 3D spatial hash grid (12 x 9 x 9 buckets)
 * backed by flat Int32Array intrusive linked lists (head + next).
 */
export class SpatialHash {
  public readonly cols = SPATIAL_HASH_COLS;
  public readonly rows = SPATIAL_HASH_ROWS;
  public readonly layers = SPATIAL_HASH_LAYERS;
  public readonly cellW = GRID_W / SPATIAL_HASH_COLS;
  public readonly cellH = GRID_H / SPATIAL_HASH_ROWS;
  public readonly cellD = GRID_D / SPATIAL_HASH_LAYERS;

  private readonly head: Int32Array;
  private next: Int32Array;
  private ants: readonly AntEntity[] = [];
  private count = 0;

  constructor(initialCapacity = 256) {
    this.head = new Int32Array(this.cols * this.rows * this.layers);
    this.head.fill(-1);
    this.next = new Int32Array(initialCapacity);
  }

  public rebuild(ants: readonly AntEntity[]): void {
    this.ants = ants;
    this.count = ants.length;
    this.head.fill(-1);

    if (this.count > this.next.length) {
      let cap = this.next.length;
      while (cap < this.count) cap *= 2;
      this.next = new Int32Array(cap);
    }

    const invW = 1 / this.cellW;
    const invH = 1 / this.cellH;
    const invD = 1 / this.cellD;
    const slice = this.cols * this.rows;

    for (let i = 0; i < this.count; i++) {
      const ant = ants[i];
      const bx = clamp(Math.floor(ant.x * invW), 0, this.cols - 1);
      const by = clamp(Math.floor(ant.y * invH), 0, this.rows - 1);
      const bz = clamp(Math.floor(ant.z * invD), 0, this.layers - 1);
      const bucket = bz * slice + by * this.cols + bx;
      this.next[i] = this.head[bucket];
      this.head[bucket] = i;
    }
  }

  /**
   * Visit every ant within 3D Euclidean `radius` of `(x, y, z)` in O(1) expected time.
   */
  public forEachInRadius(
    x: number,
    y: number,
    z: number,
    radius: number,
    visitor: (other: AntEntity, dx: number, dy: number, dz: number, d2: number) => boolean | void
  ): void {
    if (this.count === 0) return;

    const invW = 1 / this.cellW;
    const invH = 1 / this.cellH;
    const invD = 1 / this.cellD;
    const minBx = clamp(Math.floor((x - radius) * invW), 0, this.cols - 1);
    const maxBx = clamp(Math.floor((x + radius) * invW), 0, this.cols - 1);
    const minBy = clamp(Math.floor((y - radius) * invH), 0, this.rows - 1);
    const maxBy = clamp(Math.floor((y + radius) * invH), 0, this.rows - 1);
    const minBz = clamp(Math.floor((z - radius) * invD), 0, this.layers - 1);
    const maxBz = clamp(Math.floor((z + radius) * invD), 0, this.layers - 1);
    const r2 = radius * radius;
    const slice = this.cols * this.rows;
    const ants = this.ants;

    for (let bz = minBz; bz <= maxBz; bz++) {
      const zOff = bz * slice;
      for (let by = minBy; by <= maxBy; by++) {
        const rowOff = zOff + by * this.cols;
        for (let bx = minBx; bx <= maxBx; bx++) {
          let idx = this.head[rowOff + bx];
          while (idx !== -1) {
            const other = ants[idx];
            const dx = other.x - x;
            const dy = other.y - y;
            const dz = other.z - z;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 <= r2) {
              if (visitor(other, dx, dy, dz, d2) === true) return;
            }
            idx = this.next[idx];
          }
        }
      }
    }
  }

  /**
   * Zero-allocation gentle 3D separation vector written into `out`.
   */
  public computeSeparation3D(
    ant: AntEntity,
    out: { dx: number; dy: number; dz: number },
    radius = 2.0
  ): void {
    out.dx = 0;
    out.dy = 0;
    out.dz = 0;
    if (this.count <= 1) return;

    const r2 = radius * radius;
    let sx = 0;
    let sy = 0;
    let sz = 0;

    this.forEachInRadius(ant.x, ant.y, ant.z, radius, (other, dx, dy, dz, d2) => {
      if (other.id === ant.id || d2 < 1e-6 || d2 >= r2) return;
      const d = Math.sqrt(d2);
      const w = (1 - d / radius) / d;
      sx -= dx * w;
      sy -= dy * w;
      sz -= dz * w;
    });

    const mag = Math.hypot(sx, sy, sz);
    if (mag > 0.65) {
      const s = 0.65 / mag;
      sx *= s;
      sy *= s;
      sz *= s;
    }
    out.dx = sx;
    out.dy = sy;
    out.dz = sz;
  }
}
