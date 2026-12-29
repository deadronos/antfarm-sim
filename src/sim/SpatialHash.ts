import { GRID_H, GRID_W } from './config';
import { clamp } from './math';
import { AntEntity } from './types';

export const SPATIAL_HASH_COLS = 18;
export const SPATIAL_HASH_ROWS = 12;

/**
 * Lightweight, zero-allocation-per-tick 2D spatial hash grid (18 x 12 buckets)
 * backed by flat Int32Array intrusive linked lists (head + next).
 *
 * Used for:
 * - O(1) ant-to-ant lateral separation & oncoming tunnel traffic yielding
 * - O(1) trophallaxis neighbor encounters
 */
export class SpatialHash {
  public readonly cols = SPATIAL_HASH_COLS;
  public readonly rows = SPATIAL_HASH_ROWS;
  public readonly cellW = GRID_W / SPATIAL_HASH_COLS;
  public readonly cellH = GRID_H / SPATIAL_HASH_ROWS;

  private readonly head: Int32Array;
  private next: Int32Array;
  private ants: readonly AntEntity[] = [];
  private count = 0;

  constructor(initialCapacity = 256) {
    this.head = new Int32Array(this.cols * this.rows);
    this.head.fill(-1);
    this.next = new Int32Array(initialCapacity);
  }

  /** Rebuild bucket chains in O(N) with zero heap allocations on steady-state ticks */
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
    const maxCol = this.cols - 1;
    const maxRow = this.rows - 1;

    for (let i = 0; i < this.count; i++) {
      const ant = ants[i];
      const bx = clamp(Math.floor(ant.x * invW), 0, maxCol);
      const by = clamp(Math.floor(ant.y * invH), 0, maxRow);
      const bucket = by * this.cols + bx;
      this.next[i] = this.head[bucket];
      this.head[bucket] = i;
    }
  }

  /**
   * Visit every ant within Euclidean `radius` of `(x, y)` in O(1) expected time.
   * Return `true` from `visitor` to stop early.
   */
  public forEachInRadius(
    x: number,
    y: number,
    radius: number,
    visitor: (other: AntEntity, dx: number, dy: number, d2: number) => boolean | void
  ): void {
    if (this.count === 0) return;

    const invW = 1 / this.cellW;
    const invH = 1 / this.cellH;
    const minBx = clamp(Math.floor((x - radius) * invW), 0, this.cols - 1);
    const maxBx = clamp(Math.floor((x + radius) * invW), 0, this.cols - 1);
    const minBy = clamp(Math.floor((y - radius) * invH), 0, this.rows - 1);
    const maxBy = clamp(Math.floor((y + radius) * invH), 0, this.rows - 1);
    const r2 = radius * radius;
    const ants = this.ants;

    for (let by = minBy; by <= maxBy; by++) {
      const rowOff = by * this.cols;
      for (let bx = minBx; bx <= maxBx; bx++) {
        let idx = this.head[rowOff + bx];
        while (idx !== -1) {
          const other = ants[idx];
          const dx = other.x - x;
          const dy = other.y - y;
          const d2 = dx * dx + dy * dy;
          if (d2 <= r2) {
            if (visitor(other, dx, dy, d2) === true) return;
          }
          idx = this.next[idx];
        }
      }
    }
  }

  /**
   * Zero-allocation gentle lateral separation & right-hand tunnel traffic yielding bias (radians).
   * Designed to blend smoothly into bounded-turn-rate steering without inducing oscillation.
   */
  public computeSeparationSteer(ant: AntEntity, radius = 2.6): number {
    if (this.count <= 1) return 0;

    const invW = 1 / this.cellW;
    const invH = 1 / this.cellH;
    const minBx = clamp(Math.floor((ant.x - radius) * invW), 0, this.cols - 1);
    const maxBx = clamp(Math.floor((ant.x + radius) * invW), 0, this.cols - 1);
    const minBy = clamp(Math.floor((ant.y - radius) * invH), 0, this.rows - 1);
    const maxBy = clamp(Math.floor((ant.y + radius) * invH), 0, this.rows - 1);
    const r2 = radius * radius;

    const fwdX = Math.cos(ant.angle);
    const fwdY = Math.sin(ant.angle);
    // +PI/2 clockwise right-hand normal in Y-down grid coordinates
    const rightX = -fwdY;
    const rightY = fwdX;

    let steerSum = 0;
    const ants = this.ants;

    for (let by = minBy; by <= maxBy; by++) {
      const rowOff = by * this.cols;
      for (let bx = minBx; bx <= maxBx; bx++) {
        let idx = this.head[rowOff + bx];
        while (idx !== -1) {
          const other = ants[idx];
          if (other.id !== ant.id) {
            const dx = other.x - ant.x;
            const dy = other.y - ant.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < r2 && d2 > 1e-6) {
              const ahead = dx * fwdX + dy * fwdY;
              // React only to ants ahead or beside us so trailing ants don't cause jitter
              if (ahead > -0.6) {
                const d = Math.sqrt(d2);
                const proximity = 1 - d / radius;
                const lateral = dx * rightX + dy * rightY;
                const headingDot = fwdX * Math.cos(other.angle) + fwdY * Math.sin(other.angle);

                let side: number;
                if (Math.abs(lateral) < 0.35) {
                  // Nearly head-on or aligned in a narrow tunnel:
                  // Oncoming ants consistently yield right (+1) so they pass cleanly without oscillation;
                  // same-direction ants break symmetry deterministically by id.
                  side = headingDot < -0.25 ? 1 : ant.id > other.id ? 1 : -1;
                } else {
                  // Neighbor is off to one side -> gently steer away from that side
                  side = lateral > 0 ? -1 : 1;
                }

                const encounterWeight = headingDot < -0.25 ? 1.15 : 0.72;
                steerSum += side * proximity * encounterWeight;
              }
            }
          }
          idx = this.next[idx];
        }
      }
    }

    if (steerSum === 0) return 0;
    return clamp(steerSum * 0.42, -0.58, 0.58);
  }
}
