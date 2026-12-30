import * as THREE from 'three';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { GRID_D, GRID_H, GRID_W, SUBSTRATE_MAP, SURFACE_BASE_Y } from '../sim/config';
import { clamp } from '../sim/math';
import {
  CHUNK_D,
  CHUNK_H,
  CHUNK_W,
  CHUNKS_X,
  CHUNKS_Y,
  CHUNKS_Z,
  MAX_FINE_GRAINS,
  TOTAL_CHUNKS,
} from '../sim/TerrainGrid';
import { CORNER_OFFSETS, EDGE_CORNERS, EDGE_TABLE, TRI_TABLE } from './marchingCubesTables';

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

/**
 * High-fidelity PBR Granular Earth material patched with a 3D world-space
 * multi-scale procedural sand/silt/quartz micro-grain shader + screen-space micro-bump!
 */
export function createGranularSoilMaterial(clipPlane: THREE.Plane): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.14,
    side: THREE.DoubleSide,
    clippingPlanes: [clipPlane],
    clipShadows: true,
  });

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSoilWorldPos;
        `
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSoilWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSoilWorldPos;

        float soilHash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float soilGrainNoise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n000 = soilHash31(i);
          float n100 = soilHash31(i + vec3(1.0, 0.0, 0.0));
          float n010 = soilHash31(i + vec3(0.0, 1.0, 0.0));
          float n110 = soilHash31(i + vec3(1.0, 1.0, 0.0));
          float n001 = soilHash31(i + vec3(0.0, 0.0, 1.0));
          float n101 = soilHash31(i + vec3(1.0, 0.0, 1.0));
          float n011 = soilHash31(i + vec3(0.0, 1.0, 1.0));
          float n111 = soilHash31(i + vec3(1.0, 1.0, 1.0));
          return mix(
            mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
            mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
            f.z
          );
        }
        `
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Multi-scale 3D granular sand/silt/quartz mineral micro-detail
        float gCoarse = soilGrainNoise(vSoilWorldPos * 11.0);
        float gMed = soilGrainNoise(vSoilWorldPos * 34.0);
        float gFine = soilHash31(floor(vSoilWorldPos * 96.0));
        float gMicro = soilHash31(floor(vSoilWorldPos * 190.0));

        // Geological micro-bedding ripple
        float strataRipple = sin(vSoilWorldPos.y * 9.5 + gCoarse * 2.6) * 0.06;

        // Combine granular albedo modulation
        float grainMod = 0.80 + gCoarse * 0.14 + gMed * 0.12 + gFine * 0.10 + strataRipple;
        diffuseColor.rgb *= grainMod;

        // Subtle quartz/feldspar micro-mineral flecks
        float quartzSpeck = step(0.945, gMicro) * 0.16;
        diffuseColor.rgb += vec3(quartzSpeck * 1.05, quartzSpeck * 0.98, quartzSpeck * 0.88);

        // Darken interior backfaces so deep cavities and clipped soil interiors never leak sky/background
        if (!gl_FrontFacing) {
          diffuseColor.rgb *= 0.42;
        }
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // Distance-attenuated 3D smooth granular micro-relief bump (clamped for ANGLE/D3D11 stability!)
        float camDist = length(vViewPosition);
        float bumpFade = clamp(1.0 - (camDist - 5.0) / 16.0, 0.12, 0.55);
        float hGrain = soilGrainNoise(vSoilWorldPos * 32.0) * 0.72 + soilGrainNoise(vSoilWorldPos * 74.0) * 0.28;
        vec3 dPosX = dFdx(vSoilWorldPos);
        vec3 dPosY = dFdy(vSoilWorldPos);
        float dHX = clamp(dFdx(hGrain), -0.22, 0.22);
        float dHY = clamp(dFdy(hGrain), -0.22, 0.22);
        vec3 grainPerturb = normalize(normal - (dPosX * dHX + dPosY * dHY) * 2.4);
        normal = normalize(mix(normal, grainPerturb, bumpFade));
        `
      );
  };

  return mat;
}

/**
 * Chunked 3D Marching Cubes Volumetric Terrain + 4 Outer Glass Cross-Sections
 * + Live Z-Cutaway Slice Cap + X-Ray Translucent Earth Mode + 4,200 GPU Fine Grains!
 */
export class ChunkedVolumetricSoil {
  public readonly group = new THREE.Group();
  public readonly sliceClipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), WORLD_D * 0.55);
  public readonly invSliceClipPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -WORLD_D * 0.55);

  private readonly soilMat: THREE.MeshStandardMaterial;
  private readonly ghostSoilMat: THREE.MeshPhysicalMaterial;
  private readonly ghostGroup = new THREE.Group();
  private readonly sliceFrame: THREE.LineSegments;
  private readonly chunkMeshes: Array<THREE.Mesh | null> = new Array(TOTAL_CHUNKS).fill(null);
  private readonly ghostChunkMeshes: Array<THREE.Mesh | null> = new Array(TOTAL_CHUNKS).fill(null);

  // 4 Outer Glass-Face Cross-Section Caps + Dynamic Cutaway Slice Cap + Ghost Front Shell Caps
  private readonly capFront: GlassCrossSectionCap;
  private readonly capBack: GlassCrossSectionCap;
  private readonly capLeft: GlassCrossSectionCap;
  private readonly capRight: GlassCrossSectionCap;
  private readonly capSlice: GlassCrossSectionCap;
  private readonly ghostCapFrontMat: THREE.MeshBasicMaterial;
  private readonly ghostCapLeftMat: THREE.MeshBasicMaterial;
  private readonly ghostCapRightMat: THREE.MeshBasicMaterial;
  private readonly ghostCapFront: THREE.Mesh;
  private readonly ghostCapLeft: THREE.Mesh;
  private readonly ghostCapRight: THREE.Mesh;

  // GPU-Instanced Fine Sand Grains (up to 4,200 physical micro-grains!)
  private readonly grainGeo: THREE.DodecahedronGeometry;
  private readonly grainMat: THREE.MeshStandardMaterial;
  private readonly grainInst: THREE.InstancedMesh;
  private readonly grainDummy = new THREE.Object3D();
  private readonly grainPosTmp = new THREE.Vector3();
  private readonly grainColorTmp = new THREE.Color();

  private currentSliceNorm = 1.0; // 1.0 = full 3D block, 0.1..0.99 = cutaway slice
  private xrayMode = false;
  private capDirtyFront = true;
  private capDirtyBack = true;
  private capDirtyLeft = true;
  private capDirtyRight = true;
  private capDirtySlice = true;
  private moistureCapPending = false;
  private lastMoistureCapPaintMs = -Infinity;
  private static readonly MOISTURE_CAP_INTERVAL_MS = 1000;
  private grainsInitialized = false;
  private lastSubstrate = '';

  // Scratch arrays & objects for Marching Cubes cell evaluation (zero per-cell alloc)
  private readonly cornerVal = new Float32Array(8);
  private readonly edgeVertX = new Float32Array(12);
  private readonly edgeVertY = new Float32Array(12);
  private readonly edgeVertZ = new Float32Array(12);
  private readonly edgeNormX = new Float32Array(12);
  private readonly edgeNormY = new Float32Array(12);
  private readonly edgeNormZ = new Float32Array(12);
  private readonly gradTmp = { x: 0, y: 0, z: 0 };

  constructor() {
    this.soilMat = createGranularSoilMaterial(this.sliceClipPlane);
    // Crisp warm-amber frosted X-Ray earth material for the sliced-away front volume (100% - slice%)
    // Makes tunnel floors, chamber domes & topsoil clearly visible around front ants!
    this.ghostSoilMat = new THREE.MeshPhysicalMaterial({
      color: 0xe6cdb0,
      emissive: 0x8b643c,
      emissiveIntensity: 0.24,
      vertexColors: true,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      roughness: 0.42,
      metalness: 0.02,
      clearcoat: 0.6,
      clearcoatRoughness: 0.22,
      envMapIntensity: 0.45,
      side: THREE.DoubleSide,
      clippingPlanes: [this.invSliceClipPlane],
    });
    this.ghostGroup.visible = false;
    this.ghostGroup.renderOrder = 10;
    this.group.add(this.ghostGroup);

    // Subtle scientific amber laser-frame marking the active 3D cutaway plane
    const frameGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(WORLD_W, WORLD_H));
    const frameMat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.65,
    });
    this.sliceFrame = new THREE.LineSegments(frameGeo, frameMat);
    this.sliceFrame.visible = false;
    this.sliceFrame.renderOrder = 12;
    this.group.add(this.sliceFrame);

    // Build 4 outer glass-wall cross-section caps (4 px/cell high-res, corner-trimmed to avoid corner Z-fighting)
    this.capFront = new GlassCrossSectionCap(
      WORLD_W - 0.035,
      WORLD_H,
      GRID_W * 4,
      GRID_H * 4,
      null
    );
    this.capFront.mesh.position.set(0, 0, WORLD_D * 0.5 - 0.015);
    this.group.add(this.capFront.mesh);

    this.capBack = new GlassCrossSectionCap(
      WORLD_W - 0.035,
      WORLD_H,
      GRID_W * 4,
      GRID_H * 4,
      null
    );
    this.capBack.mesh.rotation.y = Math.PI;
    this.capBack.mesh.position.set(0, 0, -WORLD_D * 0.5 + 0.015);
    this.group.add(this.capBack.mesh);

    this.capLeft = new GlassCrossSectionCap(
      WORLD_D - 0.035,
      WORLD_H,
      GRID_D * 4,
      GRID_H * 4,
      this.sliceClipPlane
    );
    this.capLeft.mesh.rotation.y = -Math.PI / 2;
    this.capLeft.mesh.position.set(-WORLD_W * 0.5 + 0.015, 0, 0);
    this.group.add(this.capLeft.mesh);

    this.capRight = new GlassCrossSectionCap(
      WORLD_D - 0.035,
      WORLD_H,
      GRID_D * 4,
      GRID_H * 4,
      this.sliceClipPlane
    );
    this.capRight.mesh.rotation.y = Math.PI / 2;
    this.capRight.mesh.position.set(WORLD_W * 0.5 - 0.015, 0, 0);
    this.group.add(this.capRight.mesh);

    this.capSlice = new GlassCrossSectionCap(
      WORLD_W - 0.035,
      WORLD_H,
      GRID_W * 4,
      GRID_H * 4,
      null
    );
    this.capSlice.mesh.visible = false;
    this.group.add(this.capSlice.mesh);

    // Subtle translucent ghost outer-wall earth caps for the sliced-away front (100% - slice%)
    // so the front soil volume reads as translucent glass-earth instead of an empty void!
    this.ghostCapFrontMat = new THREE.MeshBasicMaterial({
      map: this.capFront.texture,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.ghostCapFront = new THREE.Mesh(this.capFront.geo, this.ghostCapFrontMat);
    this.ghostCapFront.position.copy(this.capFront.mesh.position);
    this.ghostCapFront.renderOrder = 9;
    this.ghostGroup.add(this.ghostCapFront);

    this.ghostCapLeftMat = new THREE.MeshBasicMaterial({
      map: this.capLeft.texture,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.FrontSide,
      clippingPlanes: [this.invSliceClipPlane],
    });
    this.ghostCapLeft = new THREE.Mesh(this.capLeft.geo, this.ghostCapLeftMat);
    this.ghostCapLeft.rotation.copy(this.capLeft.mesh.rotation);
    this.ghostCapLeft.position.copy(this.capLeft.mesh.position);
    this.ghostCapLeft.renderOrder = 9;
    this.ghostGroup.add(this.ghostCapLeft);

    this.ghostCapRightMat = new THREE.MeshBasicMaterial({
      map: this.capRight.texture,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.FrontSide,
      clippingPlanes: [this.invSliceClipPlane],
    });
    this.ghostCapRight = new THREE.Mesh(this.capRight.geo, this.ghostCapRightMat);
    this.ghostCapRight.rotation.copy(this.capRight.mesh.rotation);
    this.ghostCapRight.position.copy(this.capRight.mesh.position);
    this.ghostCapRight.renderOrder = 9;
    this.ghostGroup.add(this.ghostCapRight);

    // Fine 3D mineral sand grains instanced mesh (visible in both solid & ghostly cutaway front!)
    this.grainGeo = new THREE.DodecahedronGeometry(0.036, 0);
    this.grainMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.06,
    });
    this.grainInst = new THREE.InstancedMesh(this.grainGeo, this.grainMat, MAX_FINE_GRAINS);
    this.grainInst.count = 0;
    this.grainInst.frustumCulled = false;
    this.group.add(this.grainInst);
  }

  private markAllCapsDirty(): void {
    this.capDirtyFront = true;
    this.capDirtyBack = true;
    this.capDirtyLeft = true;
    this.capDirtyRight = true;
    this.capDirtySlice = true;
  }

  private getActiveSliceGz(): number {
    return clamp(Math.floor(this.currentSliceNorm * (GRID_D - 1)), 1, GRID_D - 2);
  }

  private flushDirtyCaps(engine: AntColonyEngine): void {
    if (this.xrayMode) return;
    const isSliced = this.currentSliceNorm < 0.992;

    if (this.capDirtyFront) {
      this.capFront.paintZSlice(engine, GRID_D - 1, false);
      this.capDirtyFront = false;
    }
    if (this.capDirtyBack) {
      this.capBack.paintZSlice(engine, 0, true);
      this.capDirtyBack = false;
    }
    if (this.capDirtyLeft) {
      this.capLeft.paintXSlice(engine, 0, false);
      this.capDirtyLeft = false;
    }
    if (this.capDirtyRight) {
      this.capRight.paintXSlice(engine, GRID_W - 1, true);
      this.capDirtyRight = false;
    }
    if (isSliced && this.capDirtySlice) {
      this.capSlice.paintZSlice(engine, this.getActiveSliceGz(), false);
      this.capDirtySlice = false;
    }
  }

  public hasPendingMoistureCaps(nowMs: number): boolean {
    return (
      this.moistureCapPending &&
      !this.xrayMode &&
      nowMs - this.lastMoistureCapPaintMs >= ChunkedVolumetricSoil.MOISTURE_CAP_INTERVAL_MS
    );
  }

  public setCutaway(sliceNorm: number, xray: boolean, engine: AntColonyEngine): void {
    const clampedSlice = clamp(sliceNorm, 0.12, 1.0);
    const sliceChanged = Math.abs(clampedSlice - this.currentSliceNorm) > 0.002;
    const xrayChanged = xray !== this.xrayMode;

    this.currentSliceNorm = clampedSlice;
    this.xrayMode = xray;

    const cutWorldZ = (clampedSlice - 0.5) * WORLD_D;
    this.sliceClipPlane.constant = clampedSlice >= 0.995 ? WORLD_D * 0.6 : cutWorldZ;
    // Slight 0.018 separation between solid cut plane and ghost front volume prevents cutaway Z-fighting
    this.invSliceClipPlane.constant = -(cutWorldZ + 0.018);

    if (xrayChanged) {
      this.soilMat.transparent = xray;
      this.soilMat.opacity = xray ? 0.24 : 1.0;
      this.soilMat.depthWrite = !xray;
      this.soilMat.side = THREE.DoubleSide;
      this.soilMat.needsUpdate = true;
    }

    const isSliced = clampedSlice < 0.992;
    this.ghostGroup.visible = !xray && isSliced;
    this.sliceFrame.visible = !xray && isSliced;
    this.capFront.mesh.visible = !xray && !isSliced;
    this.capBack.mesh.visible = !xray;
    this.capLeft.mesh.visible = !xray;
    this.capRight.mesh.visible = !xray;
    this.capSlice.mesh.visible = !xray && isSliced;

    if (sliceChanged || xrayChanged) {
      this.capDirtySlice = true;
    }

    if (isSliced && !xray) {
      this.capSlice.mesh.position.set(0, 0, cutWorldZ - 0.02);
      this.sliceFrame.position.set(0, 0, cutWorldZ + 0.01);
    }

    if (!xray) {
      if (xrayChanged && this.moistureCapPending) {
        this.markAllCapsDirty();
        this.moistureCapPending = false;
        this.lastMoistureCapPaintMs = performance.now();
      }
      this.flushDirtyCaps(engine);
    }
  }

  /**
   * Rebuilds only dirty 3D Marching Cubes chunks (typically 1-2 chunks = <0.8ms!)
   * and refreshes only touched outer glass cross-section caps, throttling passive
   * moisture-only repaints to ~1 Hz.
   */
  public syncFromEngine(
    engine: AntColonyEngine,
    forceAll = false,
    overlayMode: 'none' | 'pheromones' | 'moisture' = 'none',
    nowMs: number = performance.now(),
    immediate = false
  ): void {
    const subChanged = this.lastSubstrate !== engine.substrateId;
    if (subChanged || forceAll) {
      this.lastSubstrate = engine.substrateId;
      engine.terrain.markAllChunksDirty();
      this.markAllCapsDirty();
    }

    const dirty = engine.terrain.chunkDirty;
    const isSliced = this.currentSliceNorm < 0.992;
    const sliceGz = this.getActiveSliceGz();
    let anyChunkRebuilt = false;

    for (let cz = 0; cz < CHUNKS_Z; cz++) {
      const zStart = cz * CHUNK_D;
      const zEnd = Math.min(GRID_D - 1, zStart + CHUNK_D);
      const touchesBack = cz === 0;
      const touchesFront = cz === CHUNKS_Z - 1;
      const touchesSlice = isSliced && sliceGz >= zStart && sliceGz <= zEnd;
      for (let cy = 0; cy < CHUNKS_Y; cy++) {
        for (let cx = 0; cx < CHUNKS_X; cx++) {
          const ci = (cz * CHUNKS_Y + cy) * CHUNKS_X + cx;
          if (!dirty[ci] && !forceAll) continue;
          dirty[ci] = 0;
          this.rebuildChunk(engine, cx, cy, cz, ci, overlayMode === 'moisture');
          anyChunkRebuilt = true;
          if (touchesFront) this.capDirtyFront = true;
          if (touchesBack) this.capDirtyBack = true;
          if (cx === 0) this.capDirtyLeft = true;
          if (cx === CHUNKS_X - 1) this.capDirtyRight = true;
          if (touchesSlice) this.capDirtySlice = true;
        }
      }
    }

    const allVisibleCapsDirty =
      this.capDirtyFront &&
      this.capDirtyBack &&
      this.capDirtyLeft &&
      this.capDirtyRight &&
      (!isSliced || this.capDirtySlice);
    if (allVisibleCapsDirty && (subChanged || forceAll || immediate || anyChunkRebuilt)) {
      this.moistureCapPending = false;
      this.lastMoistureCapPaintMs = nowMs;
    }

    if (engine.fields.moistureDirty) {
      if (subChanged || forceAll || immediate || allVisibleCapsDirty) {
        this.markAllCapsDirty();
        this.moistureCapPending = false;
        this.lastMoistureCapPaintMs = nowMs;
      } else {
        this.moistureCapPending = true;
      }
      engine.fields.moistureDirty = false;
    }

    if (
      this.moistureCapPending &&
      !this.xrayMode &&
      nowMs - this.lastMoistureCapPaintMs >= ChunkedVolumetricSoil.MOISTURE_CAP_INTERVAL_MS
    ) {
      this.markAllCapsDirty();
      this.moistureCapPending = false;
      this.lastMoistureCapPaintMs = nowMs;
    }

    if (!this.xrayMode) {
      this.flushDirtyCaps(engine);
    }

    if (anyChunkRebuilt || subChanged || forceAll) {
      engine.terrain.soilDirty = false;
      engine.terrain.surfaceDirty = false;
    }
  }

  /** Sync all fine physically-simulated 3D sand grains to the GPU InstancedMesh */
  public syncFineGrains(engine: AntColonyEngine, forceColors = false): void {
    const terrain = engine.terrain;
    const grains = terrain.grains;
    const count = Math.min(grains.length, MAX_FINE_GRAINS);
    const dummy = this.grainDummy;
    const pos = this.grainPosTmp;
    const col = this.grainColorTmp;
    const updateColors = !this.grainsInitialized || forceColors || terrain.grainColorsDirty;

    for (let i = 0; i < count; i++) {
      const g = grains[i];
      gridToWorldOut(g.x, g.y, g.z, pos);
      dummy.position.copy(pos);
      const s = g.size;
      dummy.scale.set(s * 1.15, s * 0.85, s * 1.05);
      // Deterministic organic grain rotation from index + live tumble when falling
      const spin = g.active ? g.age * 7.5 : 0;
      dummy.rotation.set(i * 1.37 + spin, i * 2.11 + spin * 0.7, i * 0.73);
      dummy.updateMatrix();
      this.grainInst.setMatrixAt(i, dummy.matrix);
      if (updateColors) {
        col.setHex(g.color);
        this.grainInst.setColorAt(i, col);
      }
    }

    this.grainInst.count = count;
    this.grainInst.instanceMatrix.needsUpdate = true;
    if (updateColors && this.grainInst.instanceColor) {
      this.grainInst.instanceColor.needsUpdate = true;
    }
    this.grainsInitialized = true;
    terrain.grainsDirty = false;
    terrain.grainColorsDirty = false;
  }

  private rebuildChunk(
    engine: AntColonyEngine,
    cx: number,
    cy: number,
    cz: number,
    chunkIdx: number,
    showMoistureTint: boolean
  ): void {
    const x0 = cx * CHUNK_W;
    const y0 = cy * CHUNK_H;
    const z0 = cz * CHUNK_D;
    // Mesh all the way to GRID-1 so the 3D isosurface meets all 4 glass walls flush with zero gap!
    const x1 = Math.min(GRID_W - 1, x0 + CHUNK_W);
    const y1 = Math.min(GRID_H - 1, y0 + CHUNK_H);
    const z1 = Math.min(GRID_D - 1, z0 + CHUNK_D);

    const terrain = engine.terrain;
    const soil = terrain.soil;
    const rock = terrain.rockMask;
    const sliceSize = terrain.sliceSize;
    const sub = SUBSTRATE_MAP[engine.substrateId];
    const strata = sub.strataColors.map(hexToRgb);
    const wallTint = hexToRgb(sub.wallColor);
    const mossRgb = hexToRgb(sub.mossColor);

    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];

    const sx = WORLD_W / GRID_W;
    const sy = WORLD_H / GRID_H;
    const sz = WORLD_D / GRID_D;
    const halfW = WORLD_W * 0.5;
    const halfH = WORLD_H * 0.5;
    const halfD = WORLD_D * 0.5;

    const gradTmp = this.gradTmp;
    const sampleGrad = (gx: number, gy: number, gz: number): void => {
      const ix = clamp(gx, 1, GRID_W - 2);
      const iy = clamp(gy, 1, GRID_H - 2);
      const iz = clamp(gz, 1, GRID_D - 2);
      const base = (iz * GRID_H + iy) * GRID_W + ix;
      // Gradient pointing INTO air (World space: +X = +gx, +Y = -gy, +Z = +gz)
      const nx = -(soil[base + 1] - soil[base - 1]);
      const ny = soil[base + GRID_W] - soil[base - GRID_W];
      const nz = -(soil[base + sliceSize] - soil[base - sliceSize]);
      const len = Math.hypot(nx, ny, nz) || 1;
      gradTmp.x = nx / len;
      gradTmp.y = ny / len;
      gradTmp.z = nz / len;
    };

    const cVal = this.cornerVal;
    const evX = this.edgeVertX;
    const evY = this.edgeVertY;
    const evZ = this.edgeVertZ;
    const enX = this.edgeNormX;
    const enY = this.edgeNormY;
    const enZ = this.edgeNormZ;

    for (let z = z0; z < z1; z++) {
      const zOff0 = z * sliceSize;
      const zOff1 = (z + 1) * sliceSize;
      for (let y = y0; y < y1; y++) {
        const yOff0 = y * GRID_W;
        const yOff1 = (y + 1) * GRID_W;
        for (let x = x0; x < x1; x++) {
          cVal[0] = soil[zOff0 + yOff0 + x];
          cVal[1] = soil[zOff0 + yOff0 + x + 1];
          cVal[2] = soil[zOff0 + yOff1 + x + 1];
          cVal[3] = soil[zOff0 + yOff1 + x];
          cVal[4] = soil[zOff1 + yOff0 + x];
          cVal[5] = soil[zOff1 + yOff0 + x + 1];
          cVal[6] = soil[zOff1 + yOff1 + x + 1];
          cVal[7] = soil[zOff1 + yOff1 + x];

          let cubeIndex = 0;
          if (cVal[0] >= 0.5) cubeIndex |= 1;
          if (cVal[1] >= 0.5) cubeIndex |= 2;
          if (cVal[2] >= 0.5) cubeIndex |= 4;
          if (cVal[3] >= 0.5) cubeIndex |= 8;
          if (cVal[4] >= 0.5) cubeIndex |= 16;
          if (cVal[5] >= 0.5) cubeIndex |= 32;
          if (cVal[6] >= 0.5) cubeIndex |= 64;
          if (cVal[7] >= 0.5) cubeIndex |= 128;

          const edges = EDGE_TABLE[cubeIndex];
          if (edges === 0) continue;

          // Compute interpolated vertices & smooth analytical normals on active edges
          for (let e = 0; e < 12; e++) {
            if ((edges & (1 << e)) === 0) continue;
            const [a, b] = EDGE_CORNERS[e];
            const va = cVal[a];
            const vb = cVal[b];
            const d = vb - va;
            const t = Math.abs(d) > 1e-5 ? clamp((0.5 - va) / d, 0.02, 0.98) : 0.5;
            const oa = CORNER_OFFSETS[a];
            const ob = CORNER_OFFSETS[b];
            const gx = x + oa[0] + (ob[0] - oa[0]) * t;
            const gy = y + oa[1] + (ob[1] - oa[1]) * t;
            const gz = z + oa[2] + (ob[2] - oa[2]) * t;

            // Clamp Marching Cubes vertices strictly inside outer glass cross-section caps
            // (cap planes sit at ±(halfW - 0.015) and ±(halfD - 0.015)) -> zero coplanar Z-fighting!
            evX[e] = clamp(gx * sx - halfW, -halfW + 0.024, halfW - 0.024);
            evY[e] = halfH - gy * sy;
            evZ[e] = clamp(gz * sz - halfD, -halfD + 0.024, halfD - 0.024);

            sampleGrad(x + oa[0], y + oa[1], z + oa[2]);
            const nax = gradTmp.x;
            const nay = gradTmp.y;
            const naz = gradTmp.z;
            sampleGrad(x + ob[0], y + ob[1], z + ob[2]);
            const nx = nax + (gradTmp.x - nax) * t;
            const ny = nay + (gradTmp.y - nay) * t;
            const nz = naz + (gradTmp.z - naz) * t;
            const nl = Math.hypot(nx, ny, nz) || 1;
            enX[e] = nx / nl;
            enY[e] = ny / nl;
            enZ[e] = nz / nl;
          }

          // Compute vertex soil strata color, topsoil moss, moisture darkening & cavity AO
          const surfY = terrain.getSurfaceY(x + 0.5, z + 0.5);
          const isTopSurface = y <= surfY + 1.1;
          const depthNorm = clamp((y - SURFACE_BASE_Y) / (GRID_H - SURFACE_BASE_Y), 0, 1);
          const sPos = depthNorm * (strata.length - 1);
          const sIdx = Math.min(strata.length - 2, Math.floor(sPos));
          const strataRgb = lerpRgb(strata[sIdx], strata[sIdx + 1], sPos - sIdx);

          const mVal = engine.fields.sampleMoisture(x + 0.5, y + 0.5, z + 0.5);
          const moistDarken = 1.0 - Math.max(0, mVal - 0.35) * 0.42;
          const isRock = rock[zOff0 + yOff0 + x] === 1;

          let rBase: number;
          let gBase: number;
          let bBase: number;

          if (isRock) {
            rBase = 0.52;
            gBase = 0.49;
            bBase = 0.45;
          } else if (isTopSurface) {
            // Subtle mossy/loamy topsoil tint away from the entrance crater
            const mossPatch =
              Math.sin(x * 0.28 + z * 0.22) * Math.cos(x * 0.14 - z * 0.26) > 0.32 ? 0.32 : 0.0;
            rBase = ((strataRgb[0] * (1 - mossPatch) + mossRgb[0] * mossPatch) / 255) * moistDarken;
            gBase = ((strataRgb[1] * (1 - mossPatch) + mossRgb[1] * mossPatch) / 255) * moistDarken;
            bBase = ((strataRgb[2] * (1 - mossPatch) + mossRgb[2] * mossPatch) / 255) * moistDarken;
          } else {
            // Subterranean tunnel wall: rich warm damp earth with deep cavity AO
            const depthAo = 0.72 - depthNorm * 0.22;
            rBase = ((strataRgb[0] * 0.42 + wallTint[0] * 0.58) / 255) * moistDarken * depthAo;
            gBase = ((strataRgb[1] * 0.42 + wallTint[1] * 0.58) / 255) * moistDarken * depthAo;
            bBase = ((strataRgb[2] * 0.42 + wallTint[2] * 0.58) / 255) * moistDarken * depthAo;
          }

          if (showMoistureTint) {
            const mt = clamp((mVal - 0.2) / 0.7, 0, 1);
            rBase = rBase * 0.45 + (0.08 * mt + 0.65 * (1 - mt)) * 0.55;
            gBase = gBase * 0.45 + (0.58 * mt + 0.45 * (1 - mt)) * 0.55;
            bBase = bBase * 0.45 + (0.95 * mt + 0.18 * (1 - mt)) * 0.55;
          }

          const tri = TRI_TABLE[cubeIndex];
          for (let i = 0; tri[i] !== -1; i += 3) {
            const e0 = tri[i];
            const e1 = tri[i + 1];
            const e2 = tri[i + 2];

            const ax = evX[e0], ay = evY[e0], az = evZ[e0];
            const bx = evX[e1], by = evY[e1], bz = evZ[e1];
            const cxv = evX[e2], cyv = evY[e2], czv = evZ[e2];

            const n0x = enX[e0], n0y = enY[e0], n0z = enZ[e0];
            const n1x = enX[e1], n1y = enY[e1], n1z = enZ[e1];
            const n2x = enX[e2], n2y = enY[e2], n2z = enZ[e2];

            // Guarantee outward winding into air cavity using analytical outward normal
            const ux = bx - ax, uy = by - ay, uz = bz - az;
            const vx = cxv - ax, vy = cyv - ay, vz = czv - az;
            const fx = uy * vz - uz * vy;
            const fy = uz * vx - ux * vz;
            const fz = ux * vy - uy * vx;
            const avgNx = n0x + n1x + n2x;
            const avgNy = n0y + n1y + n2y;
            const avgNz = n0z + n1z + n2z;
            const flip = fx * avgNx + fy * avgNy + fz * avgNz < 0;

            const floorTint0 = 0.88 + n0y * 0.12;
            const floorTint1 = 0.88 + n1y * 0.12;
            const floorTint2 = 0.88 + n2y * 0.12;

            if (!flip) {
              positions.push(ax, ay, az, bx, by, bz, cxv, cyv, czv);
              normals.push(n0x, n0y, n0z, n1x, n1y, n1z, n2x, n2y, n2z);
              colors.push(
                rBase * floorTint0, gBase * floorTint0, bBase * floorTint0,
                rBase * floorTint1, gBase * floorTint1, bBase * floorTint1,
                rBase * floorTint2, gBase * floorTint2, bBase * floorTint2
              );
            } else {
              positions.push(ax, ay, az, cxv, cyv, czv, bx, by, bz);
              normals.push(n0x, n0y, n0z, n2x, n2y, n2z, n1x, n1y, n1z);
              colors.push(
                rBase * floorTint0, gBase * floorTint0, bBase * floorTint0,
                rBase * floorTint2, gBase * floorTint2, bBase * floorTint2,
                rBase * floorTint1, gBase * floorTint1, bBase * floorTint1
              );
            }
          }
        }
      }
    }

    const oldMesh = this.chunkMeshes[chunkIdx];
    const oldGhost = this.ghostChunkMeshes[chunkIdx];
    if (positions.length === 0) {
      if (oldMesh) {
        this.group.remove(oldMesh);
        oldMesh.geometry.dispose();
        this.chunkMeshes[chunkIdx] = null;
      }
      if (oldGhost) {
        this.ghostGroup.remove(oldGhost);
        this.ghostChunkMeshes[chunkIdx] = null;
      }
      return;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

    if (oldMesh) {
      oldMesh.geometry.dispose();
      oldMesh.geometry = geo;
    } else {
      const mesh = new THREE.Mesh(geo, this.soilMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.chunkMeshes[chunkIdx] = mesh;
    }

    // Share the exact same BufferGeometry for the ghostly X-Ray shell of the sliced-away front volume!
    if (oldGhost) {
      oldGhost.geometry = geo;
    } else {
      const ghost = new THREE.Mesh(geo, this.ghostSoilMat);
      ghost.renderOrder = 8;
      this.ghostGroup.add(ghost);
      this.ghostChunkMeshes[chunkIdx] = ghost;
    }
  }

  public dispose(): void {
    for (let i = 0; i < this.chunkMeshes.length; i++) {
      const m = this.chunkMeshes[i];
      if (m) {
        m.geometry.dispose();
        this.chunkMeshes[i] = null;
      }
      this.ghostChunkMeshes[i] = null;
    }
    this.soilMat.dispose();
    this.ghostSoilMat.dispose();
    this.sliceFrame.geometry.dispose();
    (this.sliceFrame.material as THREE.Material).dispose();
    this.capFront.dispose();
    this.capBack.dispose();
    this.capLeft.dispose();
    this.capRight.dispose();
    this.capSlice.dispose();
    this.ghostCapFrontMat.dispose();
    this.ghostCapLeftMat.dispose();
    this.ghostCapRightMat.dispose();
    this.grainInst.dispose();
    this.grainGeo.dispose();
    this.grainMat.dispose();
  }
}

/**
 * High-resolution fine-grain soil cross-section cap pressed against a glass wall
 * or rendered live at the active 3D Cutaway Slice plane.
 */
class GlassCrossSectionCap {
  public readonly mesh: THREE.Mesh;
  public readonly texture: THREE.CanvasTexture;
  public readonly geo: THREE.PlaneGeometry;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly img: ImageData;
  private readonly mat: THREE.MeshStandardMaterial;
  private readonly grainSeed: Uint8Array;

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

  public paintZSlice(engine: AntColonyEngine, gz: number, flipX: boolean): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const data = this.img.data;
    const terrain = engine.terrain;
    const rock = engine.rockMask;
    const sliceSize = terrain.sliceSize;
    const clampedGz = clamp(gz, 0, GRID_D - 1);
    const zOff = clampedGz * sliceSize;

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

        if (isRock) {
          data[dIdx] = Math.min(255, pebbleRgb[0] * scale);
          data[dIdx + 1] = Math.min(255, pebbleRgb[1] * scale);
          data[dIdx + 2] = Math.min(255, pebbleRgb[2] * scale);
        } else {
          data[dIdx] = Math.min(255, baseRgb[0] * scale + quartz);
          data[dIdx + 1] = Math.min(255, baseRgb[1] * scale + quartz * 0.94);
          data[dIdx + 2] = Math.min(255, baseRgb[2] * scale + quartz * 0.85);
        }
        data[dIdx + 3] = 255;
      }
    }

    this.ctx.putImageData(this.img, 0, 0);
    this.texture.needsUpdate = true;
  }

  public paintXSlice(engine: AntColonyEngine, gx: number, flipZ: boolean): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const data = this.img.data;
    const terrain = engine.terrain;
    const rock = engine.rockMask;
    const sliceSize = terrain.sliceSize;
    const cx = clamp(gx, 0, GRID_W - 1);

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

        if (isRock) {
          data[dIdx] = Math.min(255, pebbleRgb[0] * scale);
          data[dIdx + 1] = Math.min(255, pebbleRgb[1] * scale);
          data[dIdx + 2] = Math.min(255, pebbleRgb[2] * scale);
        } else {
          data[dIdx] = Math.min(255, baseRgb[0] * scale + quartz);
          data[dIdx + 1] = Math.min(255, baseRgb[1] * scale + quartz * 0.94);
          data[dIdx + 2] = Math.min(255, baseRgb[2] * scale + quartz * 0.85);
        }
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
