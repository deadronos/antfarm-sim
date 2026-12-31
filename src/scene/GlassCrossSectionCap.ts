import * as THREE from 'three';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import {
  FIELD_D,
  FIELD_H,
  FIELD_W,
  GRID_D,
  GRID_H,
  GRID_W,
  SUBSTRATE_MAP,
  SURFACE_BASE_Y,
} from '../sim/config';
import { clamp } from '../sim/math';

export function hexToRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

export function lerpRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// Shared moisture heatmap palette (0..1 linear/display blend stops):
// dry warm amber -> optimal emerald -> saturated sky blue
const MOISTURE_DRY_RGB: [number, number, number] = [0.78, 0.52, 0.18];
const MOISTURE_OPT_RGB: [number, number, number] = [0.16, 0.68, 0.46];
const MOISTURE_SAT_RGB: [number, number, number] = [0.08, 0.58, 0.95];

/** Zero-alloc moisture heatmap lookup writing 0..1 RGB into `out`. */
export function sampleMoistureHeatmapOut(
  mVal: number,
  out: { r: number; g: number; b: number }
): void {
  const mt = clamp((mVal - 0.2) / 0.7, 0, 1);
  if (mt < 0.5) {
    const t = mt * 2;
    out.r = MOISTURE_DRY_RGB[0] + (MOISTURE_OPT_RGB[0] - MOISTURE_DRY_RGB[0]) * t;
    out.g = MOISTURE_DRY_RGB[1] + (MOISTURE_OPT_RGB[1] - MOISTURE_DRY_RGB[1]) * t;
    out.b = MOISTURE_DRY_RGB[2] + (MOISTURE_OPT_RGB[2] - MOISTURE_DRY_RGB[2]) * t;
  } else {
    const t = (mt - 0.5) * 2;
    out.r = MOISTURE_OPT_RGB[0] + (MOISTURE_SAT_RGB[0] - MOISTURE_OPT_RGB[0]) * t;
    out.g = MOISTURE_OPT_RGB[1] + (MOISTURE_SAT_RGB[1] - MOISTURE_OPT_RGB[1]) * t;
    out.b = MOISTURE_OPT_RGB[2] + (MOISTURE_SAT_RGB[2] - MOISTURE_OPT_RGB[2]) * t;
  }
}

/**
 * High-resolution fine-grain soil cross-section cap pressed against a glass wall
 * or rendered live at the active 3D Cutaway Slice plane.
 */
export class GlassCrossSectionCap {
  public readonly mesh: THREE.Mesh;
  public readonly texture: THREE.CanvasTexture;
  public readonly geo: THREE.PlaneGeometry;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly img: ImageData;
  private readonly mat: THREE.MeshStandardMaterial;
  private readonly grainSeed: Uint8Array;
  private readonly heatTmp = { r: 0, g: 0, b: 0 };

  constructor(
    worldW: number,
    worldH: number,
    texW: number,
    texH: number,
    clipPlane: THREE.Plane | null
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = texW;
    this.canvas.height = texH;
    this.ctx = this.canvas.getContext('2d')!;
    this.img = this.ctx.createImageData(texW, texH);

    // Deterministic 2D isotropic hash table for fine sand grains (zero diagonal striping!)
    this.grainSeed = new Uint8Array(texW * texH);
    for (let py = 0; py < texH; py++) {
      for (let px = 0; px < texW; px++) {
        let h = Math.imul(px, 374761393) + Math.imul(py, 668265263);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;
        this.grainSeed[py * texW + px] = h & 255;
      }
    }

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;

    this.mat = new THREE.MeshStandardMaterial({
      map: this.texture,
      transparent: false,
      alphaTest: 0.35,
      roughness: 0.9,
      metalness: 0.02,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      clippingPlanes: clipPlane ? [clipPlane] : [],
    });

    this.geo = new THREE.PlaneGeometry(worldW, worldH);
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.userData.isCrossSectionCap = true;
    this.mesh.receiveShadow = true;
  }

  public paintZSlice(
    engine: AntColonyEngine,
    gz: number,
    flipX: boolean,
    showMoistureTint = false
  ): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const data = this.img.data;
    const terrain = engine.terrain;
    const soil = terrain.soil;
    const rock = terrain.rockMask;
    const moisture = engine.fields.moisture;
    const sliceSize = terrain.sliceSize;
    const fieldSlice = engine.fields.sliceSize;
    const clampedGz = clamp(Math.floor(gz), 0, GRID_D - 1);
    const zOff = clampedGz * sliceSize;
    const fz = clamp(Math.floor((clampedGz / GRID_D) * FIELD_D), 0, FIELD_D - 1);
    const fzOff = fz * fieldSlice;
    const heat = this.heatTmp;

    const sub = SUBSTRATE_MAP[engine.substrateId];
    const strata = sub.strataColors.map(hexToRgb);
    const pebbleRgb = hexToRgb(sub.pebbleColor);
    const invW = (GRID_W - 1.001) / (w - 1);
    const invH = (GRID_H - 1.001) / (h - 1);
    const xToFx = FIELD_W / GRID_W;
    const yToFy = FIELD_H / GRID_H;

    for (let py = 0; py < h; py++) {
      const gyF = py * invH;
      const y0 = Math.floor(gyF);
      const y1 = y0 + 1 < GRID_H ? y0 + 1 : y0;
      const ty = gyF - y0;
      const depthNorm = clamp((gyF - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y), 0, 1);
      const sPos = depthNorm * (strata.length - 1);
      const sIdx = Math.min(strata.length - 2, Math.floor(sPos));
      const baseRgb = lerpRgb(strata[sIdx], strata[sIdx + 1], sPos - sIdx);
      const row0 = zOff + y0 * GRID_W;
      const row1 = zOff + y1 * GRID_W;
      const fy = Math.min(FIELD_H - 1, Math.floor(gyF * yToFy));
      const fRowOff = fzOff + fy * FIELD_W;

      for (let px = 0; px < w; px++) {
        const pIdx = py * w + px;
        const dIdx = pIdx * 4;
        const gxF = (flipX ? w - 1 - px : px) * invW;
        const x0 = Math.floor(gxF);
        const x1 = x0 + 1 < GRID_W ? x0 + 1 : x0;
        const tx = gxF - x0;

        // Direct 2D bilinear soil density on this fixed Z slice (2x fewer lookups than 3D trilinear)
        const c0 = soil[row0 + x0] + (soil[row0 + x1] - soil[row0 + x0]) * tx;
        const c1 = soil[row1 + x0] + (soil[row1 + x1] - soil[row1 + x0]) * tx;
        const density = c0 + (c1 - c0) * ty;
        if (density < 0.49) {
          data[dIdx + 3] = 0;
          continue;
        }

        const isRock = rock[row0 + x0] === 1;
        const grain = this.grainSeed[pIdx];
        const grainMod = 0.8 + (grain / 255) * 0.4;
        const quartz = grain > 243 ? 28 : 0;
        const fx = Math.min(FIELD_W - 1, Math.floor(gxF * xToFx));
        const mVal = moisture[fRowOff + fx];
        const moistDarken = 1.0 - Math.max(0, mVal - 0.35) * 0.42;

        // Subtle compacted earth rim darkening right along tunnel borders
        const edgeRim = density < 0.68 ? 0.72 + ((density - 0.49) / 0.19) * 0.28 : 1.0;
        const scale = grainMod * moistDarken * edgeRim;

        let r: number;
        let g: number;
        let b: number;
        if (isRock) {
          r = Math.min(255, pebbleRgb[0] * scale);
          g = Math.min(255, pebbleRgb[1] * scale);
          b = Math.min(255, pebbleRgb[2] * scale);
        } else {
          r = Math.min(255, baseRgb[0] * scale + quartz);
          g = Math.min(255, baseRgb[1] * scale + quartz * 0.94);
          b = Math.min(255, baseRgb[2] * scale + quartz * 0.85);
        }
        if (showMoistureTint) {
          sampleMoistureHeatmapOut(mVal, heat);
          r = r * 0.45 + heat.r * 255 * 0.55;
          g = g * 0.45 + heat.g * 255 * 0.55;
          b = b * 0.45 + heat.b * 255 * 0.55;
        }
        data[dIdx] = r;
        data[dIdx + 1] = g;
        data[dIdx + 2] = b;
        data[dIdx + 3] = 255;
      }
    }

    this.ctx.putImageData(this.img, 0, 0);
    this.texture.needsUpdate = true;
  }

  public paintXSlice(
    engine: AntColonyEngine,
    gx: number,
    flipZ: boolean,
    showMoistureTint = false
  ): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const data = this.img.data;
    const terrain = engine.terrain;
    const soil = terrain.soil;
    const rock = engine.rockMask;
    const moisture = engine.fields.moisture;
    const sliceSize = terrain.sliceSize;
    const fieldSlice = engine.fields.sliceSize;
    const cx = clamp(Math.floor(gx), 0, GRID_W - 1);
    const fx = clamp(Math.floor((cx / GRID_W) * FIELD_W), 0, FIELD_W - 1);
    const heat = this.heatTmp;

    const sub = SUBSTRATE_MAP[engine.substrateId];
    const strata = sub.strataColors.map(hexToRgb);
    const pebbleRgb = hexToRgb(sub.pebbleColor);
    const invW = (GRID_D - 1.001) / (w - 1);
    const invH = (GRID_H - 1.001) / (h - 1);
    const zToFz = FIELD_D / GRID_D;
    const yToFy = FIELD_H / GRID_H;

    for (let py = 0; py < h; py++) {
      const gyF = py * invH;
      const y0 = Math.floor(gyF);
      const y1 = y0 + 1 < GRID_H ? y0 + 1 : y0;
      const ty = gyF - y0;
      const depthNorm = clamp((gyF - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y), 0, 1);
      const sPos = depthNorm * (strata.length - 1);
      const sIdx = Math.min(strata.length - 2, Math.floor(sPos));
      const baseRgb = lerpRgb(strata[sIdx], strata[sIdx + 1], sPos - sIdx);
      const y0Off = y0 * GRID_W + cx;
      const y1Off = y1 * GRID_W + cx;
      const fy = Math.min(FIELD_H - 1, Math.floor(gyF * yToFy));
      const fyFxOff = fy * FIELD_W + fx;

      for (let px = 0; px < w; px++) {
        const pIdx = py * w + px;
        const dIdx = pIdx * 4;
        const gzF = (flipZ ? w - 1 - px : px) * invW;
        const z0 = Math.floor(gzF);
        const z1 = z0 + 1 < GRID_D ? z0 + 1 : z0;
        const tz = gzF - z0;
        const z0Off = z0 * sliceSize;
        const z1Off = z1 * sliceSize;

        // Direct 2D bilinear soil density on this fixed X slice
        const c0 = soil[z0Off + y0Off] + (soil[z1Off + y0Off] - soil[z0Off + y0Off]) * tz;
        const c1 = soil[z0Off + y1Off] + (soil[z1Off + y1Off] - soil[z0Off + y1Off]) * tz;
        const density = c0 + (c1 - c0) * ty;
        if (density < 0.49) {
          data[dIdx + 3] = 0;
          continue;
        }

        const isRock = rock[z0Off + y0Off] === 1;
        const grain = this.grainSeed[pIdx];
        const grainMod = 0.8 + (grain / 255) * 0.4;
        const quartz = grain > 243 ? 28 : 0;
        const fz = Math.min(FIELD_D - 1, Math.floor(gzF * zToFz));
        const mVal = moisture[fz * fieldSlice + fyFxOff];
        const moistDarken = 1.0 - Math.max(0, mVal - 0.35) * 0.42;
        const edgeRim = density < 0.68 ? 0.72 + ((density - 0.49) / 0.19) * 0.28 : 1.0;
        const scale = grainMod * moistDarken * edgeRim;

        let r: number;
        let g: number;
        let b: number;
        if (isRock) {
          r = Math.min(255, pebbleRgb[0] * scale);
          g = Math.min(255, pebbleRgb[1] * scale);
          b = Math.min(255, pebbleRgb[2] * scale);
        } else {
          r = Math.min(255, baseRgb[0] * scale + quartz);
          g = Math.min(255, baseRgb[1] * scale + quartz * 0.94);
          b = Math.min(255, baseRgb[2] * scale + quartz * 0.85);
        }
        if (showMoistureTint) {
          sampleMoistureHeatmapOut(mVal, heat);
          r = r * 0.45 + heat.r * 255 * 0.55;
          g = g * 0.45 + heat.g * 255 * 0.55;
          b = b * 0.45 + heat.b * 255 * 0.55;
        }
        data[dIdx] = r;
        data[dIdx + 1] = g;
        data[dIdx + 2] = b;
        data[dIdx + 3] = 255;
      }
    }

    this.ctx.putImageData(this.img, 0, 0);
    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.texture.dispose();
  }
}
