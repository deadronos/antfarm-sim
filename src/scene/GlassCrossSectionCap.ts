import * as THREE from 'three';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { GRID_D, GRID_H, GRID_W, SUBSTRATE_MAP, SURFACE_BASE_Y } from '../sim/config';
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
      transparent: true,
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
    const rock = engine.rockMask;
    const sliceSize = terrain.sliceSize;
    const clampedGz = clamp(gz, 0, GRID_D - 1);
    const zOff = clampedGz * sliceSize;
    const heat = this.heatTmp;

    const sub = SUBSTRATE_MAP[engine.substrateId];
    const strata = sub.strataColors.map(hexToRgb);
    const pebbleRgb = hexToRgb(sub.pebbleColor);

    for (let py = 0; py < h; py++) {
      const gyF = (py / (h - 1)) * (GRID_H - 1);
      const gy = Math.min(GRID_H - 1, Math.floor(gyF));
      const depthNorm = clamp((gyF - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y), 0, 1);
      const sPos = depthNorm * (strata.length - 1);
      const sIdx = Math.min(strata.length - 2, Math.floor(sPos));
      const baseRgb = lerpRgb(strata[sIdx], strata[sIdx + 1], sPos - sIdx);
      const rowOff = zOff + gy * GRID_W;

      for (let px = 0; px < w; px++) {
        const pIdx = py * w + px;
        const dIdx = pIdx * 4;
        const gxF = ((flipX ? w - 1 - px : px) / (w - 1)) * (GRID_W - 1);
        const gx = Math.min(GRID_W - 1, Math.floor(gxF));

        // Smooth trilinear soil density eliminates voxel stair-stepping on topsoil & tunnel rims!
        const density = terrain.sampleSoilSmooth(gxF, gyF, clampedGz);
        if (density < 0.49) {
          data[dIdx + 3] = 0;
          continue;
        }

        const isRock = rock[rowOff + gx] === 1;
        const grain = this.grainSeed[pIdx];
        const grainMod = 0.8 + (grain / 255) * 0.4;
        const quartz = grain > 243 ? 28 : 0;
        const mVal = engine.fields.sampleMoisture(gxF, gyF, clampedGz);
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
    const rock = engine.rockMask;
    const sliceSize = terrain.sliceSize;
    const cx = clamp(gx, 0, GRID_W - 1);
    const heat = this.heatTmp;

    const sub = SUBSTRATE_MAP[engine.substrateId];
    const strata = sub.strataColors.map(hexToRgb);
    const pebbleRgb = hexToRgb(sub.pebbleColor);

    for (let py = 0; py < h; py++) {
      const gyF = (py / (h - 1)) * (GRID_H - 1);
      const gy = Math.min(GRID_H - 1, Math.floor(gyF));
      const depthNorm = clamp((gyF - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y), 0, 1);
      const sPos = depthNorm * (strata.length - 1);
      const sIdx = Math.min(strata.length - 2, Math.floor(sPos));
      const baseRgb = lerpRgb(strata[sIdx], strata[sIdx + 1], sPos - sIdx);

      for (let px = 0; px < w; px++) {
        const pIdx = py * w + px;
        const dIdx = pIdx * 4;
        const gzF = ((flipZ ? w - 1 - px : px) / (w - 1)) * (GRID_D - 1);
        const gz = Math.min(GRID_D - 1, Math.floor(gzF));
        const vi = gz * sliceSize + gy * GRID_W + cx;

        const density = terrain.sampleSoilSmooth(cx, gyF, gzF);
        if (density < 0.49) {
          data[dIdx + 3] = 0;
          continue;
        }

        const isRock = rock[vi] === 1;
        const grain = this.grainSeed[pIdx];
        const grainMod = 0.8 + (grain / 255) * 0.4;
        const quartz = grain > 243 ? 28 : 0;
        const mVal = engine.fields.sampleMoisture(cx, gyF, gzF);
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
