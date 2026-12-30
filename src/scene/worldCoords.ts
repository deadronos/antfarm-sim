import * as THREE from 'three';
import { GRID_D, GRID_H, GRID_W } from '../sim/config';

/** Full 3D volumetric glass terrarium dimensions (35 x 26.5 x 25 cm) */
export const WORLD_W = 14.0;
export const WORLD_H = 10.6;
export const WORLD_D = 10.0;

export function gridToWorldOut(
  gx: number,
  gy: number,
  gz: number,
  out: THREE.Vector3
): THREE.Vector3 {
  return out.set(
    (gx / GRID_W - 0.5) * WORLD_W,
    (0.5 - gy / GRID_H) * WORLD_H,
    (gz / GRID_D - 0.5) * WORLD_D
  );
}

export function gridToWorld(gx: number, gy: number, gz = GRID_D * 0.5): THREE.Vector3 {
  return gridToWorldOut(gx, gy, gz, new THREE.Vector3());
}

export function worldToGrid(
  wx: number,
  wy: number,
  wz = 0
): { gx: number; gy: number; gz: number } {
  const gx = (wx / WORLD_W + 0.5) * GRID_W;
  const gy = (0.5 - wy / WORLD_H) * GRID_H;
  const gz = (wz / WORLD_D + 0.5) * GRID_D;
  return { gx, gy, gz };
}
