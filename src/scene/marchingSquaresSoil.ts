import * as THREE from 'three';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { GRID_H, GRID_W, SUBSTRATE_MAP, SURFACE_BASE_Y } from '../sim/config';

export const WORLD_W = 16.0;
export const WORLD_H = 10.6;
export const WORLD_D = 3.0;

export function gridToWorldOut(
  gx: number,
  gy: number,
  gz: number,
  out: THREE.Vector3
): THREE.Vector3 {
  return out.set(
    (gx / GRID_W - 0.5) * WORLD_W,
    (0.5 - gy / GRID_H) * WORLD_H,
    gz * (WORLD_D * 0.72)
  );
}

export function gridToWorld(gx: number, gy: number, gz = 0): THREE.Vector3 {
  return gridToWorldOut(gx, gy, gz, new THREE.Vector3());
}

export function worldToGrid(wx: number, wy: number): { gx: number; gy: number } {
  const gx = (wx / WORLD_W + 0.5) * GRID_W;
  const gy = (0.5 - wy / WORLD_H) * GRID_H;
  return { gx, gy };
}

function hexToRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function lerpRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

// Lookup table for Marching Squares edge segments per 4-bit case (TL=8, TR=4, BR=2, BL=1)
// Edges: 0=Top(TL-TR), 1=Right(TR-BR), 2=Bottom(BL-BR), 3=Left(TL-BL)
const MS_SEGMENTS: number[][][] = [
  [], // 0
  [[3, 2]], // 1: BL
  [[2, 1]], // 2: BR
  [[3, 1]], // 3: BL, BR
  [[0, 1]], // 4: TR
  [[3, 0], [2, 1]], // 5: TR, BL (saddle)
  [[0, 2]], // 6: TR, BR
  [[3, 0]], // 7: TR, BR, BL
  [[0, 3]], // 8: TL
  [[0, 2]], // 9: TL, BL
  [[0, 1], [3, 2]], // 10: TL, BR (saddle)
  [[0, 1]], // 11: TL, BL, BR
  [[1, 3]], // 12: TL, TR
  [[1, 2]], // 13: TL, TR, BL
  [[2, 3]], // 14: TL, TR, BR
  [], // 15
];

function interpEdge(
  edge: number,
  x: number,
  y: number,
  tl: number,
  tr: number,
  br: number,
  bl: number
): [number, number] {
  const safeT = (a: number, b: number) => {
    const d = b - a;
    if (Math.abs(d) < 1e-5) return 0.5;
    return Math.max(0.05, Math.min(0.95, (0.5 - a) / d));
  };
  switch (edge) {
    case 0:
      return [x + safeT(tl, tr), y];
    case 1:
      return [x + 1, y + safeT(tr, br)];
    case 2:
      return [x + safeT(bl, br), y + 1];
    default:
      return [x, y + safeT(tl, bl)];
  }
}

/**
 * Builds a genuine 3D volumetric extruded earthen tunnel-wall mesh using Marching Squares
 * on the continuous soil density field. Extruded across 3 Z-segments with organic wall wobble,
 * inward cavity normals, strata coloring, moisture darkening, and recessed cavity AO.
 */
export function buildVolumetricTunnelGeometry(engine: AntColonyEngine): THREE.BufferGeometry {
  const sub = SUBSTRATE_MAP[engine.substrateId];
  const strata = sub.strataColors.map(hexToRgb);
  const wallTint = hexToRgb(sub.wallColor);

  const zSlices = [WORLD_D * 0.455, WORLD_D * 0.14, -WORLD_D * 0.16, -WORLD_D * 0.445];
  // Rich subterranean earthen cavity shading (progressively deeper shadow into tank Z!)
  const zAo = [0.62, 0.46, 0.34, 0.22];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];

  const soil = engine.soil;
  const moist = engine.moisture;
  const rock = engine.rockMask;

  // Deterministic shared world-space displacement so adjacent Marching Squares quads
  // share the EXACT same vertex positions -> ZERO hairline cracks!
  const wallDispX = (wx: number, wy: number, zi: number) =>
    zi === 0 ? 0 : Math.sin(wx * 3.8 + wy * 4.4 + zi * 1.9) * 0.032;
  const wallDispY = (wx: number, wy: number, zi: number) =>
    zi === 0 ? 0 : Math.cos(wx * 4.1 - wy * 3.6 + zi * 2.3) * 0.032;

  // Step through soil cells (every cell for high fidelity smooth tunnels)
  for (let y = SURFACE_BASE_Y - 7; y < GRID_H - 2; y++) {
    const row = y * GRID_W;
    const nextRow = (y + 1) * GRID_W;
    for (let x = 2; x < GRID_W - 3; x++) {
      const tl = soil[row + x];
      const tr = soil[row + x + 1];
      const br = soil[nextRow + x + 1];
      const bl = soil[nextRow + x];

      const code =
        (tl >= 0.5 ? 8 : 0) |
        (tr >= 0.5 ? 4 : 0) |
        (br >= 0.5 ? 2 : 0) |
        (bl >= 0.5 ? 1 : 0);

      if (code === 0 || code === 15) continue;

      const segs = MS_SEGMENTS[code];
      const depthNorm = Math.max(0, Math.min(1, (y - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y)));
      const sPos = depthNorm * (strata.length - 1);
      const sIdx = Math.min(strata.length - 2, Math.floor(sPos));
      const baseRgb = lerpRgb(strata[sIdx], strata[sIdx + 1], sPos - sIdx);

      // Rich warm damp compacted earth color inside excavated chambers
      const mVal = moist[row + x];
      const moistDarken = 1.0 - Math.max(0, mVal - 0.38) * 0.45;
      const isRock = rock[row + x] === 1;
      const rBase = isRock ? 0.44 : (baseRgb[0] * 0.35 + wallTint[0] * 0.65) / 255 * moistDarken;
      const gBase = isRock ? 0.41 : (baseRgb[1] * 0.35 + wallTint[1] * 0.65) / 255 * moistDarken;
      const bBase = isRock ? 0.38 : (baseRgb[2] * 0.35 + wallTint[2] * 0.65) / 255 * moistDarken;

      for (let s = 0; s < segs.length; s++) {
        const [eA, eB] = segs[s];
        const [ax, ay] = interpEdge(eA, x, y, tl, tr, br, bl);
        const [bx, by] = interpEdge(eB, x, y, tl, tr, br, bl);

        // World XY coordinates
        const wx0 = (ax / GRID_W - 0.5) * WORLD_W;
        const wy0 = (0.5 - ay / GRID_H) * WORLD_H;
        const wx1 = (bx / GRID_W - 0.5) * WORLD_W;
        const wy1 = (0.5 - by / GRID_H) * WORLD_H;

        const dx = wx1 - wx0;
        const dy = wy1 - wy0;
        const segLen = Math.hypot(dx, dy);
        if (segLen < 1e-5) continue;

        // Outward normal pointing into AIR cavity
        const gxGrad = (tr + br) - (tl + bl);
        const gyGrad = (bl + br) - (tl + tr);
        let nx = -gxGrad;
        let ny = gyGrad;
        const nLen = Math.hypot(nx, ny) || 1;
        nx /= nLen;
        ny /= nLen;

        // Subtle warm lighting cue: floors slightly warmer, ceilings slightly deeper in shadow
        const floorShade = 0.86 + ny * 0.14;

        const crossDot = -dy * nx + dx * ny;
        const p0x = crossDot >= 0 ? wx0 : wx1;
        const p0y = crossDot >= 0 ? wy0 : wy1;
        const p1x = crossDot >= 0 ? wx1 : wx0;
        const p1y = crossDot >= 0 ? wy1 : wy0;

        // World-space UV along tunnel perimeter so earthen bump texture tiles seamlessly
        const u0 = (p0x + p0y) * 0.65;
        const u1 = (p1x + p1y) * 0.65;

        for (let zi = 0; zi < zSlices.length - 1; zi++) {
          const zA = zSlices[zi];
          const zB = zSlices[zi + 1];
          const vA = zi / (zSlices.length - 1);
          const vB = (zi + 1) / (zSlices.length - 1);

          const v0x = p0x + wallDispX(p0x, p0y, zi);
          const v0y = p0y + wallDispY(p0x, p0y, zi);
          const v1x = p1x + wallDispX(p1x, p1y, zi);
          const v1y = p1y + wallDispY(p1x, p1y, zi);
          const v2x = p1x + wallDispX(p1x, p1y, zi + 1);
          const v2y = p1y + wallDispY(p1x, p1y, zi + 1);
          const v3x = p0x + wallDispX(p0x, p0y, zi + 1);
          const v3y = p0y + wallDispY(p0x, p0y, zi + 1);

          const aoA = zAo[zi] * floorShade;
          const aoB = zAo[zi + 1] * floorShade;

          // Triangle 1: v0, v1, v2
          positions.push(v0x, v0y, zA, v1x, v1y, zA, v2x, v2y, zB);
          normals.push(nx, ny, 0.16, nx, ny, 0.16, nx, ny, 0.08);
          uvs.push(u0, vA, u1, vA, u1, vB);
          colors.push(
            rBase * aoA, gBase * aoA, bBase * aoA,
            rBase * aoA, gBase * aoA, bBase * aoA,
            rBase * aoB, gBase * aoB, bBase * aoB
          );

          // Triangle 2: v0, v2, v3
          positions.push(v0x, v0y, zA, v2x, v2y, zB, v3x, v3y, zB);
          normals.push(nx, ny, 0.16, nx, ny, 0.08, nx, ny, 0.08);
          uvs.push(u0, vA, u1, vB, u0, vB);
          colors.push(
            rBase * aoA, gBase * aoA, bBase * aoA,
            rBase * aoB, gBase * aoB, bBase * aoB,
            rBase * aoB, gBase * aoB, bBase * aoB
          );
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/**
 * Builds a real 3D undulating top-surface terrain mesh spanning the full tank Z-depth,
 * dynamically reflecting growing ant crater mounds and surface entrances!
 */
export function buildSurfaceTerrainGeometry(engine: AntColonyEngine): THREE.BufferGeometry {
  const sub = SUBSTRATE_MAP[engine.substrateId];
  const topRgb = hexToRgb(sub.strataColors[0]);
  const mossRgb = hexToRgb(sub.mossColor);

  const segX = GRID_W - 1;
  const segZ = 10;
  const zMin = -WORLD_D * 0.455;
  const zMax = WORLD_D * 0.455;

  const verts: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const vz = iz / segZ;
    const wz = zMin + vz * (zMax - zMin);
    // Gentle organic Z-contour roll (flat near glass edges so it seals cleanly)
    const edgePin = Math.sin(vz * Math.PI);

    for (let ix = 0; ix <= segX; ix++) {
      const gx = ix;
      const wx = (gx / GRID_W - 0.5) * WORLD_W;
      const sy = engine.surfaceY[gx];

      // Check if tunnel entrance cuts through surface here — subtle dip into funnel mouth!
      const isMouth = engine.soil[Math.floor(sy + 2) * GRID_W + gx] < 0.5;
      const funnelDip = isMouth ? edgePin * 0.08 : 0;
      const microHill = edgePin * (Math.sin(gx * 0.14 + vz * 4.5) * 0.032 + Math.cos(gx * 0.31) * 0.015);

      const wy = (0.5 - sy / GRID_H) * WORLD_H + microHill - funnelDip;
      verts.push(wx, wy, wz);
      uvs.push((ix / segX) * 5.2, vz * 1.4);

      // Blend organic topsoil with subtle mossy patches near flanks
      const mossPatch = Math.max(0, Math.sin(gx * 0.09 + 0.8) * Math.cos(vz * 3.1)) * 0.42;
      const grain = (Math.sin(gx * 12.7 + iz * 31.3) * 0.5 + 0.5) * 0.08;
      const darkMouth = isMouth ? 0.45 : 1.0;

      const r = ((topRgb[0] * (1 - mossPatch) + mossRgb[0] * mossPatch) / 255 + grain) * darkMouth;
      const g = ((topRgb[1] * (1 - mossPatch) + mossRgb[1] * mossPatch) / 255 + grain) * darkMouth;
      const b = ((topRgb[2] * (1 - mossPatch) + mossRgb[2] * mossPatch) / 255 + grain) * darkMouth;
      colors.push(Math.min(1, r), Math.min(1, g), Math.min(1, b));
    }
  }

  const stride = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = (iz + 1) * stride + ix;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates high-resolution (540x360) procedural PBR soil cutaway textures:
 * - frontCanvas: glass-pressed stratified soil face with pebbles, rootlets, moisture darkening, and tunnel rim AO
 * - bumpCanvas: crisp micro-grain + pebble relief + chamfered tunnel lip bump map
 * - backCanvas: rich dark subterranean cavity earthen backdrop with subtle bedding shadows
 */
export class SoilTexturePainter {
  public readonly texW = GRID_W * 3;
  public readonly texH = GRID_H * 3;

  public readonly frontCanvas: HTMLCanvasElement;
  public readonly bumpCanvas: HTMLCanvasElement;
  public readonly backCanvas: HTMLCanvasElement;

  private frontCtx: CanvasRenderingContext2D;
  private bumpCtx: CanvasRenderingContext2D;
  private backCtx: CanvasRenderingContext2D;

  private frontImg: ImageData;
  private bumpImg: ImageData;
  private backImg: ImageData;

  public readonly frontTexture: THREE.CanvasTexture;
  public readonly bumpTexture: THREE.CanvasTexture;
  public readonly backTexture: THREE.CanvasTexture;

  private grainA: Float32Array;
  private grainB: Float32Array;
  private rootMask: Float32Array;

  // Pre-baked static pebble mask/shading per terrain reset
  private cachedPebblesRef: AntColonyEngine['pebbles'] | null = null;
  private pebbleBlend: Float32Array;
  private pebbleShade: Float32Array;
  private pebbleBump: Float32Array;

  constructor() {
    this.frontCanvas = document.createElement('canvas');
    this.frontCanvas.width = this.texW;
    this.frontCanvas.height = this.texH;
    this.frontCtx = this.frontCanvas.getContext('2d')!;

    this.bumpCanvas = document.createElement('canvas');
    this.bumpCanvas.width = this.texW;
    this.bumpCanvas.height = this.texH;
    this.bumpCtx = this.bumpCanvas.getContext('2d')!;

    this.backCanvas = document.createElement('canvas');
    this.backCanvas.width = this.texW;
    this.backCanvas.height = this.texH;
    this.backCtx = this.backCanvas.getContext('2d')!;

    // Pre-allocate and reuse ImageData buffers across repaints (~2.3 MB saved per paint)
    this.frontImg = this.frontCtx.createImageData(this.texW, this.texH);
    this.bumpImg = this.bumpCtx.createImageData(this.texW, this.texH);
    this.backImg = this.backCtx.createImageData(this.texW, this.texH);

    this.frontTexture = new THREE.CanvasTexture(this.frontCanvas);
    this.frontTexture.colorSpace = THREE.SRGBColorSpace;
    this.frontTexture.minFilter = THREE.LinearMipmapLinearFilter;
    this.frontTexture.magFilter = THREE.LinearFilter;

    this.bumpTexture = new THREE.CanvasTexture(this.bumpCanvas);
    this.bumpTexture.minFilter = THREE.LinearFilter;
    this.bumpTexture.magFilter = THREE.LinearFilter;

    this.backTexture = new THREE.CanvasTexture(this.backCanvas);
    this.backTexture.colorSpace = THREE.SRGBColorSpace;
    this.backTexture.minFilter = THREE.LinearFilter;
    this.backTexture.magFilter = THREE.LinearFilter;

    // Precompute deterministic multi-scale micro-grain and hair-root fibers
    const pxCount = this.texW * this.texH;
    this.grainA = new Float32Array(pxCount);
    this.grainB = new Float32Array(pxCount);
    this.rootMask = new Float32Array(pxCount);
    this.pebbleBlend = new Float32Array(pxCount);
    this.pebbleShade = new Float32Array(pxCount);
    this.pebbleShade.fill(1.0);
    this.pebbleBump = new Float32Array(pxCount);

    for (let i = 0; i < pxCount; i++) {
      const s1 = Math.sin(i * 12.9898 + 0.13) * 43758.5453;
      const s2 = Math.sin(i * 78.233 + 4.19) * 24634.6345;
      this.grainA[i] = s1 - Math.floor(s1);
      this.grainB[i] = s2 - Math.floor(s2);
    }

    // Paint subtle organic branching rootlets descending from upper soil layer
    const rootSeeds = [38, 86, 134, 210, 325, 412, 478];
    for (const rx0 of rootSeeds) {
      let rx = rx0;
      let ry = SURFACE_BASE_Y * 3 + 2;
      const maxLen = 45 + (rx0 % 40);
      for (let step = 0; step < maxLen; step++) {
        rx += Math.sin(step * 0.18 + rx0) * 0.7;
        ry += 1.0;
        const ix = Math.round(rx);
        const iy = Math.round(ry);
        if (ix >= 2 && ix < this.texW - 2 && iy >= 2 && iy < this.texH - 2) {
          const strength = (1 - step / maxLen) * 0.85;
          this.rootMask[iy * this.texW + ix] = Math.max(this.rootMask[iy * this.texW + ix], strength);
          this.rootMask[iy * this.texW + ix + 1] = Math.max(
            this.rootMask[iy * this.texW + ix + 1],
            strength * 0.5
          );
        }
      }
    }
  }

  private bakePebbles(pebbles: AntColonyEngine['pebbles']): void {
    this.cachedPebblesRef = pebbles;
    this.pebbleBlend.fill(0);
    this.pebbleShade.fill(1.0);
    this.pebbleBump.fill(0);

    for (let pi = 0; pi < pebbles.length; pi++) {
      const p = pebbles[pi];
      const ca = Math.cos(-p.angle);
      const sa = Math.sin(-p.angle);
      // Halo extends to dist2 < 1.32 -> radius multiplier ~1.15
      const maxR = Math.max(p.rx, p.ry) * 1.16 + 0.6;
      const txMin = Math.max(0, Math.floor((p.x - maxR) * 3));
      const txMax = Math.min(this.texW - 1, Math.ceil((p.x + maxR) * 3));
      const tyMin = Math.max(0, Math.floor((p.y - maxR) * 3));
      const tyMax = Math.min(this.texH - 1, Math.ceil((p.y + maxR) * 3));

      for (let ty = tyMin; ty <= tyMax; ty++) {
        const ddy = ty / 3 - p.y;
        const rowOff = ty * this.texW;
        for (let tx = txMin; tx <= txMax; tx++) {
          const pIdx = rowOff + tx;
          if (this.pebbleBlend[pIdx] > 0) continue; // first matching pebble wins
          const ddx = tx / 3 - p.x;
          const lx = (ddx * ca - ddy * sa) / p.rx;
          const ly = (ddx * sa + ddy * ca) / p.ry;
          const dist2 = lx * lx + ly * ly;
          if (dist2 <= 1.0) {
            const edgeShade = 1.0 - Math.pow(dist2, 1.8) * 0.35;
            const lightBias = 0.92 - ly * 0.16 - lx * 0.08;
            const blend = dist2 > 0.78 ? (1.0 - dist2) / 0.22 : 1.0;
            this.pebbleBlend[pIdx] = blend;
            this.pebbleShade[pIdx] = p.shade * edgeShade * lightBias;
            this.pebbleBump[pIdx] = blend * edgeShade;
          } else if (dist2 < 1.32) {
            this.pebbleShade[pIdx] *= 1.0 - (1.32 - dist2) * 0.55;
          }
        }
      }
    }
  }

  public paint(engine: AntColonyEngine): void {
    const sub = SUBSTRATE_MAP[engine.substrateId];
    const strata = sub.strataColors.map(hexToRgb);
    const cavityRgb = hexToRgb(sub.cavityColor);
    const pebbleRgb = hexToRgb(sub.pebbleColor);

    if (this.cachedPebblesRef !== engine.pebbles) {
      this.bakePebbles(engine.pebbles);
    }

    const fd = this.frontImg.data;
    const md = this.bumpImg.data;
    const bd = this.backImg.data;

    const soil = engine.soil;
    const moist = engine.moisture;

    // Bilinear sample helper for silky-smooth anti-aliased tunnel edges!
    const sampleDensity = (fx: number, fy: number) => {
      const x0 = Math.max(0, Math.min(GRID_W - 2, Math.floor(fx)));
      const y0 = Math.max(0, Math.min(GRID_H - 2, Math.floor(fy)));
      const tx = fx - x0;
      const ty = fy - y0;
      const i00 = y0 * GRID_W + x0;
      const v0 = soil[i00] * (1 - tx) + soil[i00 + 1] * tx;
      const v1 = soil[i00 + GRID_W] * (1 - tx) + soil[i00 + GRID_W + 1] * tx;
      return v0 * (1 - ty) + v1 * ty;
    };

    for (let ty = 0; ty < this.texH; ty++) {
      const fy = ty / 3;
      const gy = Math.min(GRID_H - 1, Math.floor(fy));

      for (let tx = 0; tx < this.texW; tx++) {
        const fx = tx / 3;
        const gx = Math.min(GRID_W - 1, Math.floor(fx));
        const gIdx = gy * GRID_W + gx;
        const pIdx = ty * this.texW + tx;
        const off = pIdx * 4;

        // Geological wavy sedimentary bedding distortion
        const bedWave =
          Math.sin(fx * 0.065) * 3.2 + Math.cos(fx * 0.16 + fy * 0.04) * 1.4;
        const depthNorm = Math.max(
          0,
          Math.min(1, (fy + bedWave - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y))
        );
        const sPos = depthNorm * (strata.length - 1);
        const sIdx = Math.min(strata.length - 2, Math.floor(sPos));
        const baseRgb = lerpRgb(strata[sIdx], strata[sIdx + 1], sPos - sIdx);

        // Multi-scale granular texture (fine sand + coarser mineral flecks)
        const fineGrain = (this.grainA[pIdx] - 0.5) * 26;
        const speck = this.grainB[pIdx] > 0.965 ? 24 : this.grainB[pIdx] < 0.03 ? -22 : 0;

        // Smooth density for anti-aliased cutaway mask & chamfered rim AO
        const d = sampleDensity(fx, fy);
        const surfY = engine.surfaceY[gx];
        const belowSurface = fy >= surfY - 0.35;

        // Moisture visually darkens soil richly (like real wet earth against glass!)
        const mVal = moist[gIdx];
        const moistFactor = 1.0 - Math.max(0, mVal - 0.42) * 0.46;

        // Tunnel lip AO darkening where density is between 0.5 and 0.92
        const rimAo = d < 0.95 ? 0.62 + ((d - 0.5) / 0.45) * 0.38 : 1.0;

        // Subtle organic rootlet tinting
        const root = this.rootMask[pIdx];

        let fr = baseRgb[0] * moistFactor + fineGrain + speck;
        let fg = baseRgb[1] * moistFactor + fineGrain + speck;
        let fb = baseRgb[2] * moistFactor + fineGrain + speck;

        // Pre-baked smooth sub-pixel analytical river stones (O(1) lookup per pixel)
        const pBlend = this.pebbleBlend[pIdx];
        let isRock = false;
        let pebbleHighlight = 0;
        if (pBlend > 0) {
          isRock = true;
          const stoneMix = this.pebbleShade[pIdx];
          const grainPeb = (this.grainA[pIdx] - 0.5) * 18;
          const sr = (pebbleRgb[0] * 0.68 + baseRgb[0] * 0.32) * stoneMix + grainPeb;
          const sg = (pebbleRgb[1] * 0.66 + baseRgb[1] * 0.34) * stoneMix + grainPeb;
          const sb = (pebbleRgb[2] * 0.62 + baseRgb[2] * 0.38) * stoneMix + grainPeb;
          fr = fr * (1 - pBlend) + sr * pBlend;
          fg = fg * (1 - pBlend) + sg * pBlend;
          fb = fb * (1 - pBlend) + sb * pBlend;
          pebbleHighlight = this.pebbleBump[pIdx];
        } else {
          const halo = this.pebbleShade[pIdx];
          if (halo < 1.0) {
            fr *= halo;
            fg *= halo;
            fb *= halo;
          }
        }

        if (!isRock && fy <= surfY + 2.2 && belowSurface) {
          // Dark humus topsoil rim right under moss
          fr *= 0.64;
          fg *= 0.72;
          fb *= 0.54;
        }

        if (root > 0.05) {
          fr = fr * (1 - root * 0.5) + 178 * root * 0.5;
          fg = fg * (1 - root * 0.5) + 150 * root * 0.5;
          fb = fb * (1 - root * 0.5) + 108 * root * 0.5;
        }

        fr *= rimAo;
        fg *= rimAo;
        fb *= rimAo;

        // Smooth alpha cutoff around 0.5 isosurface
        const alpha = d <= 0.45 ? 0 : d >= 0.56 ? 255 : Math.round(((d - 0.45) / 0.11) * 255);

        fd[off] = Math.max(0, Math.min(255, fr));
        fd[off + 1] = Math.max(0, Math.min(255, fg));
        fd[off + 2] = Math.max(0, Math.min(255, fb));
        fd[off + 3] = alpha;

        // Bump height value: raised smooth pebbles + fine granular soil + chamfered tunnel lip
        const bumpVal = Math.max(
          0,
          Math.min(
            255,
            Math.round((128 + pebbleHighlight * 85 + fineGrain * 1.5 + speck) * rimAo)
          )
        );
        md[off] = bumpVal;
        md[off + 1] = bumpVal;
        md[off + 2] = bumpVal;
        md[off + 3] = 255;

        // Recessed earthen back wall (visible inside carved tunnels & chambers!)
        if (belowSurface) {
          // Subtle sedimentary streaks & depth vignette inside cavities
          const cavDepth = 0.72 + (1 - depthNorm) * 0.35;
          const br = (cavityRgb[0] * cavDepth + fineGrain * 0.55) * moistFactor;
          const bg = (cavityRgb[1] * cavDepth + fineGrain * 0.55) * moistFactor;
          const bb = (cavityRgb[2] * cavDepth + fineGrain * 0.55) * moistFactor;
          bd[off] = Math.max(0, Math.min(255, br));
          bd[off + 1] = Math.max(0, Math.min(255, bg));
          bd[off + 2] = Math.max(0, Math.min(255, bb));
          bd[off + 3] = 255;
        } else {
          bd[off + 3] = 0;
        }
      }
    }

    this.frontCtx.putImageData(this.frontImg, 0, 0);
    this.bumpCtx.putImageData(this.bumpImg, 0, 0);
    this.backCtx.putImageData(this.backImg, 0, 0);

    this.frontTexture.needsUpdate = true;
    this.bumpTexture.needsUpdate = true;
    this.backTexture.needsUpdate = true;
  }

  public dispose(): void {
    this.frontTexture.dispose();
    this.bumpTexture.dispose();
    this.backTexture.dispose();
  }
}
