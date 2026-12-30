import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GRID_D, GRID_H, GRID_W } from '../../sim/config';
import {
  CHUNK_D,
  CHUNK_H,
  CHUNK_W,
  CHUNKS_X,
  CHUNKS_Y,
  CHUNKS_Z,
  TerrainGrid,
  TOTAL_CHUNKS,
} from '../../sim/TerrainGrid';
import { EDGE_TABLE, TRI_TABLE } from '../marchingCubesTables';
import { gridToWorld, gridToWorldOut, WORLD_D, WORLD_H, WORLD_W, worldToGrid } from '../marchingSquaresSoil';

describe('volumetricSoil coordinate mapping & chunk bounds', () => {
  it('round-trips gridToWorldOut and worldToGrid accurately across corners and interior points', () => {
    const samples: Array<[number, number, number]> = [
      // 8 corners
      [0, 0, 0],
      [GRID_W, 0, 0],
      [0, GRID_H, 0],
      [0, 0, GRID_D],
      [GRID_W, GRID_H, 0],
      [GRID_W, 0, GRID_D],
      [0, GRID_H, GRID_D],
      [GRID_W, GRID_H, GRID_D],
      // Center & interior points
      [GRID_W * 0.5, GRID_H * 0.5, GRID_D * 0.5],
      [12.5, 34.25, 48.75],
      [71.1, 18.9, 9.4],
      [36, 43, 51],
    ];

    const out = new THREE.Vector3();
    for (const [gx, gy, gz] of samples) {
      const ret = gridToWorldOut(gx, gy, gz, out);
      expect(ret).toBe(out);
      const back = worldToGrid(out.x, out.y, out.z);
      expect(back.gx).toBeCloseTo(gx, 6);
      expect(back.gy).toBeCloseTo(gy, 6);
      expect(back.gz).toBeCloseTo(gz, 6);

      const allocated = gridToWorld(gx, gy, gz);
      expect(allocated.x).toBeCloseTo(out.x, 6);
      expect(allocated.y).toBeCloseTo(out.y, 6);
      expect(allocated.z).toBeCloseTo(out.z, 6);
    }

    // Sanity check world axis orientation
    gridToWorldOut(0, 0, 0, out);
    expect(out.x).toBeCloseTo(-WORLD_W * 0.5, 6);
    expect(out.y).toBeCloseTo(WORLD_H * 0.5, 6);
    expect(out.z).toBeCloseTo(-WORLD_D * 0.5, 6);
  });

  it('defines chunk dimensions covering the entire grid cleanly', () => {
    expect(CHUNK_W).toBeGreaterThan(0);
    expect(CHUNK_H).toBeGreaterThan(0);
    expect(CHUNK_D).toBeGreaterThan(0);
    expect(CHUNKS_X).toBe(Math.ceil(GRID_W / CHUNK_W));
    expect(CHUNKS_Y).toBe(Math.ceil(GRID_H / CHUNK_H));
    expect(CHUNKS_Z).toBe(Math.ceil(GRID_D / CHUNK_D));
    expect(CHUNKS_X * CHUNK_W).toBeGreaterThanOrEqual(GRID_W);
    expect(CHUNKS_Y * CHUNK_H).toBeGreaterThanOrEqual(GRID_H);
    expect(CHUNKS_Z * CHUNK_D).toBeGreaterThanOrEqual(GRID_D);
    expect(TOTAL_CHUNKS).toBe(CHUNKS_X * CHUNKS_Y * CHUNKS_Z);
  });

  it('clamps markRegionDirty safely at negative and out-of-bounds coordinates', () => {
    const grid = new TerrainGrid();
    grid.chunkDirty.fill(0);
    grid.soilDirty = false;

    // Out-of-bounds low corner clamps to chunk (0, 0, 0)
    grid.markRegionDirty(-100, -50, -100, -50, -100, -50);
    expect(grid.soilDirty).toBe(true);
    expect(grid.chunkDirty[grid.chunkIndex(0, 0, 0)]).toBe(1);
    expect(Array.from(grid.chunkDirty).reduce((a, b) => a + b, 0)).toBe(1);

    // Out-of-bounds high corner clamps to last chunk
    grid.chunkDirty.fill(0);
    grid.soilDirty = false;
    grid.markRegionDirty(999, 1200, 999, 1200, 999, 1200);
    expect(grid.soilDirty).toBe(true);
    expect(grid.chunkDirty[grid.chunkIndex(CHUNKS_X - 1, CHUNKS_Y - 1, CHUNKS_Z - 1)]).toBe(1);
    expect(Array.from(grid.chunkDirty).reduce((a, b) => a + b, 0)).toBe(1);

    // Interior voxel marks only its own chunk (when away from ±2 border padding)
    grid.chunkDirty.fill(0);
    const ix = CHUNK_W * 2 + 5;
    const iy = CHUNK_H * 1 + 6;
    const iz = CHUNK_D * 2 + 5;
    grid.markRegionDirty(ix, ix, iy, iy, iz, iz);
    expect(grid.chunkDirty[grid.chunkIndex(2, 1, 2)]).toBe(1);
    expect(Array.from(grid.chunkDirty).reduce((a, b) => a + b, 0)).toBe(1);

    // Full out-of-bounds span marks all chunks dirty
    grid.chunkDirty.fill(0);
    grid.markRegionDirty(-10, GRID_W + 10, -10, GRID_H + 10, -10, GRID_D + 10);
    expect(Array.from(grid.chunkDirty).every((v) => v === 1)).toBe(true);
  });
});

describe('marchingCubesTables invariants', () => {
  it('satisfies EDGE_TABLE and TRI_TABLE structural invariants across all 256 configurations', () => {
    expect(EDGE_TABLE.length).toBe(256);
    expect(TRI_TABLE.length).toBe(256);
    expect(EDGE_TABLE[0]).toBe(0);
    expect(EDGE_TABLE[255]).toBe(0);

    for (let i = 0; i < 256; i++) {
      const row = TRI_TABLE[i];
      const sentinelIdx = row.indexOf(-1);
      expect(sentinelIdx).toBeGreaterThanOrEqual(0);
      expect(sentinelIdx % 3).toBe(0);

      const edgeMask = EDGE_TABLE[i];
      if (edgeMask === 0) {
        expect(sentinelIdx).toBe(0);
        continue;
      }

      expect(sentinelIdx).toBeGreaterThan(0);
      for (let j = 0; j < sentinelIdx; j++) {
        const edge = row[j];
        expect(Number.isInteger(edge)).toBe(true);
        expect(edge).toBeGreaterThanOrEqual(0);
        expect(edge).toBeLessThanOrEqual(11);
        expect((edgeMask & (1 << edge)) !== 0).toBe(true);
      }
    }
  });
});
