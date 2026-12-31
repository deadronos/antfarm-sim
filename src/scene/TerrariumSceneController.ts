import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { labAudio } from '../audio/labAudio';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { FIELD_D, FIELD_H, FIELD_W, GRID_D, GRID_H, GRID_W, SPECIES_MAP, SUBSTRATE_MAP } from '../sim/config';
import { createMulberry32 } from '../sim/prng';
import {
  CameraPreset,
  DigBrushSize,
  FoodKind,
  OverlayMode,
  SimSpeed,
  ToolMode,
} from '../sim/types';
import { AntInstancedRenderer } from './antInstancedRenderer';
import { EntityInstancedPool } from './EntityInstancedPool';
import { TerrariumLighting } from './TerrariumLighting';
import { buildTerrariumEnclosure, TerrariumEnclosure } from './terrariumProps';
import { ChunkedVolumetricSoil } from './volumetricSoil';
import {
  gridToWorld,
  gridToWorldOut,
  WORLD_D,
  WORLD_H,
  WORLD_W,
  worldToGrid,
} from './worldCoords';

const MAX_PHEROMONE_MOTES = 1800;

export interface ProjectedChamberPin {
  id: string;
  name: string;
  depthCm: number;
  x: number;
  y: number;
  visible: boolean;
}

export interface TerrariumSceneState {
  engine: AntColonyEngine;
  speed: SimSpeed;
  activeTool: ToolMode;
  digBrush: DigBrushSize;
  foodKind: FoodKind;
  overlayMode: OverlayMode;
  redLightMode: boolean;
  showChamberLabels: boolean;
  cameraPreset: CameraPreset;
  cutawaySlice: number; // 0.12..1.0 (1.0 = full 3D block)
  xrayEarth: boolean;
  clipFrontEntities?: boolean;
  previewMode: boolean;
  onInteract?: () => void;
  onExitFollow?: () => void;
  onChamberPinsChange?: (pins: ProjectedChamberPin[]) => void;
  onContextLossChange?: (lost: boolean) => void;
}

export class TerrariumSceneController {
  private readonly container: HTMLElement;
  private state: TerrariumSceneState;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly envTarget: THREE.WebGLRenderTarget;
  private readonly controls: OrbitControls;

  // Lights
  private readonly lighting: TerrariumLighting;

  // Scene objects & GPU resources
  private readonly deskGeo: THREE.PlaneGeometry;
  private readonly deskMat: THREE.MeshStandardMaterial;
  private readonly enclosure: TerrariumEnclosure;
  private readonly volumetricSoil: ChunkedVolumetricSoil;

  // 3D Volumetric Pheromone Cloud
  private readonly pheroGeo: THREE.PlaneGeometry;
  private readonly pheroTex: THREE.CanvasTexture;
  private readonly pheroMat: THREE.MeshBasicMaterial;
  private readonly pheroInst: THREE.InstancedMesh;
  private readonly lastPheroCamQuat = new THREE.Quaternion();
  private lastPheroMaxGz = Infinity;
  private lastPheroVisible = false;

  // 3D Interaction planes & reticle
  private readonly interactPlane: THREE.Mesh;
  private readonly reticleGeo: THREE.RingGeometry;
  private readonly reticleMat: THREE.MeshBasicMaterial;
  private readonly reticleMesh: THREE.Mesh;

  // Ants, brood, food, particles, dust
  private readonly antRenderer: AntInstancedRenderer;
  private readonly selectRingGeo: THREE.RingGeometry;
  private readonly selectRingMat: THREE.MeshBasicMaterial;
  private readonly selectRing: THREE.Mesh;
  private readonly entityPool: EntityInstancedPool;
  private readonly moteGeo: THREE.BufferGeometry;
  private readonly moteMat: THREE.PointsMaterial;
  private readonly moteNormalCol = new THREE.Color(0xfef3c7);
  private readonly moteRedCol = new THREE.Color(0xff5247);
  private readonly dustMotes: THREE.Points;

  // Camera transition targets
  private camGoalPos: THREE.Vector3 | null = null;
  private camGoalTarget: THREE.Vector3 | null = null;

  // Interaction, multi-touch & rebuild state
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly activePointers = new Set<number>();
  private isCarving = false;
  private windowMoveAttached = false;
  private tapShake = 0;
  private reducedMotion = false;
  private readonly reducedMotionQuery: MediaQueryList | null;
  private lastSubstrate = '';
  private lastOverlayMode: OverlayMode = 'none';
  private lastTerrainVersion = -1;
  private lastSoilRebuildMs = -Infinity;
  private soilRebuildImmediate = true;
  private grainsSyncedOnce = false;

  // Loop & scratch objects (zero-alloc animation loop)
  private readonly dummy = new THREE.Object3D();
  private readonly colorTmp = new THREE.Color();
  private readonly posTmp = new THREE.Vector3();
  private readonly desiredPosTmp = new THREE.Vector3();
  private readonly projVec = new THREE.Vector3();

  private lastTime = performance.now();
  private rafId = 0;
  private overlayFrame = 0;
  private labelFrame = 0;
  private lastPins: ProjectedChamberPin[] = [];
  private readonly resizeObserver: ResizeObserver;
  private contextLost = false;
  private disposed = false;

  constructor(container: HTMLElement, initialState: TerrariumSceneState) {
    this.container = container;
    this.state = { ...initialState };

    const previewMode = initialState.previewMode;
    this.scene = new THREE.Scene();

    const width = container.clientWidth || 960;
    const height = container.clientHeight || 600;

    // Near=0.5 / Far=95 gives ~5x higher 24-bit depth buffer precision to eliminate grazing Z-fighting
    this.camera = new THREE.PerspectiveCamera(36, width / height, 0.5, 95);
    // Rich 3/4 isometric studio view showcasing the full 3D glass container
    this.camera.position.set(
      previewMode ? 12.5 : 11.8,
      previewMode ? 7.2 : 6.8,
      previewMode ? 16.5 : 16.2
    );

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    // Cap pixel ratio at 1.5x to cut 2x Retina fill-rate cost by ~44% while staying crisp
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.localClippingEnabled = true;
    container.appendChild(this.renderer.domElement);

    // Procedural Studio IBL Environment
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    this.reducedMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    this.reducedMotion = this.reducedMotionQuery?.matches ?? false;
    this.reducedMotionQuery?.addEventListener('change', this.handleReducedMotionChange);

    // Full 360° 3D OrbitControls around the glass container!
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.target.set(0, -0.35, 0);
    this.controls.minDistance = 3.2;
    this.controls.maxDistance = 34;
    this.controls.maxPolarAngle = Math.PI * 0.72;
    this.controls.minPolarAngle = Math.PI * 0.08;
    this.controls.enablePan = !previewMode;
    this.controls.autoRotate = previewMode && !this.reducedMotion;
    this.controls.autoRotateSpeed = 0.65;
    this.controls.addEventListener('start', this.onControlStart);

    // --- LIGHTING RIG (360° museum illumination for interior 3D cavities) ---
    this.lighting = new TerrariumLighting(this.scene, previewMode);

    // Laboratory workbench tabletop
    this.deskGeo = new THREE.PlaneGeometry(80, 80);
    this.deskMat = new THREE.MeshStandardMaterial({
      color: 0x161920,
      roughness: 0.78,
      metalness: 0.12,
    });
    const deskMesh = new THREE.Mesh(this.deskGeo, this.deskMat);
    deskMesh.rotation.x = -Math.PI / 2;
    deskMesh.position.y = -WORLD_H / 2 - 0.88;
    deskMesh.receiveShadow = true;
    this.scene.add(deskMesh);

    const terrariumGroup = new THREE.Group();
    this.scene.add(terrariumGroup);

    // 1. Full 3D Museum Walnut & Glass Enclosure + 3D Botanical Surface Diorama
    this.enclosure = buildTerrariumEnclosure(initialState.engine);
    terrariumGroup.add(this.enclosure.group);

    // 2. Chunked 3D Marching Cubes Volumetric Granular Soil + 4,200 Fine Sand Grains
    this.volumetricSoil = new ChunkedVolumetricSoil();
    terrariumGroup.add(this.volumetricSoil.group);

    // 3. 3D Volumetric Pheromone Plume Motes (soft radial billboarded quads)
    const pheroCanvas = document.createElement('canvas');
    pheroCanvas.width = 64;
    pheroCanvas.height = 64;
    const pCtx = pheroCanvas.getContext('2d')!;
    const pGrad = pCtx.createRadialGradient(32, 32, 0, 32, 32, 32);
    pGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    pGrad.addColorStop(0.28, 'rgba(255, 255, 255, 0.65)');
    pGrad.addColorStop(0.62, 'rgba(255, 255, 255, 0.18)');
    pGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    pCtx.fillStyle = pGrad;
    pCtx.fillRect(0, 0, 64, 64);
    this.pheroTex = new THREE.CanvasTexture(pheroCanvas);

    this.pheroGeo = new THREE.PlaneGeometry(0.38, 0.38);
    this.pheroMat = new THREE.MeshBasicMaterial({
      map: this.pheroTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.pheroInst = new THREE.InstancedMesh(this.pheroGeo, this.pheroMat, MAX_PHEROMONE_MOTES);
    this.pheroInst.count = 0;
    this.pheroInst.visible = false;
    this.pheroInst.frustumCulled = false;
    terrariumGroup.add(this.pheroInst);

    // Invisible 3D interaction slice plane (tracks active cutaway depth!)
    this.interactPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W, WORLD_H),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide })
    );
    const initialCutZ =
      initialState.cutawaySlice >= 0.992
        ? WORLD_D * 0.48
        : (initialState.cutawaySlice - 0.5) * WORLD_D;
    this.interactPlane.position.set(0, 0, initialCutZ);
    terrariumGroup.add(this.interactPlane);

    // Apply initial cutaway & X-Ray state immediately on mount
    this.volumetricSoil.setCutaway(
      initialState.cutawaySlice,
      initialState.xrayEarth,
      initialState.engine
    );

    this.reticleGeo = new THREE.RingGeometry(0.4, 0.46, 32);
    this.reticleMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
      depthTest: false,
    });
    this.reticleMesh = new THREE.Mesh(this.reticleGeo, this.reticleMat);
    this.reticleMesh.visible = false;
    this.reticleMesh.renderOrder = 25;
    terrariumGroup.add(this.reticleMesh);

    // 4. Anatomical GPU-Animated 3D Ants
    this.antRenderer = new AntInstancedRenderer();
    terrariumGroup.add(this.antRenderer.group);

    this.selectRingGeo = new THREE.RingGeometry(0.36, 0.42, 32);
    this.selectRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    this.selectRing = new THREE.Mesh(this.selectRingGeo, this.selectRingMat);
    this.selectRing.renderOrder = 22;
    terrariumGroup.add(this.selectRing);

    // 5. Instanced sculpted brood, waste, food drops, and particles
    this.entityPool = new EntityInstancedPool();
    terrariumGroup.add(this.entityPool.group);

    // Ambient studio dust motes (deterministic seeded placement)
    const moteCount = 55;
    const motePositions = new Float32Array(moteCount * 3);
    const moteRng = createMulberry32(0x5eedd057);
    for (let i = 0; i < moteCount; i++) {
      motePositions[i * 3] = (moteRng() - 0.5) * (WORLD_W + 6);
      motePositions[i * 3 + 1] = (moteRng() - 0.5) * (WORLD_H + 4);
      motePositions[i * 3 + 2] = (moteRng() - 0.5) * (WORLD_D + 6);
    }
    this.moteGeo = new THREE.BufferGeometry();
    this.moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    this.moteMat = new THREE.PointsMaterial({
      color: 0xfef3c7,
      size: 0.055,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    this.dustMotes = new THREE.Points(this.moteGeo, this.moteMat);
    this.scene.add(this.dustMotes);

    // Pointer, WebGL context, & resize listeners
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);

    this.resizeObserver = new ResizeObserver(() => {
      if (this.contextLost || this.disposed) return;
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      if (w > 0 && h > 0) {
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h);
      }
    });
    this.resizeObserver.observe(this.container);

    this.rafId = requestAnimationFrame(this.animate);
  }

  public updateState(next: TerrariumSceneState): void {
    const engineChanged = next.engine !== this.state.engine;
    const sliceChanged =
      next.cutawaySlice !== this.state.cutawaySlice || next.xrayEarth !== this.state.xrayEarth;
    this.state = { ...next };
    if (engineChanged) {
      this.grainsSyncedOnce = false;
      this.soilRebuildImmediate = true;
      this.lastTerrainVersion = -1;
    }
    if (sliceChanged || engineChanged) {
      this.volumetricSoil.setCutaway(next.cutawaySlice, next.xrayEarth, next.engine);
      const cutWorldZ =
        next.cutawaySlice >= 0.992 ? WORLD_D * 0.48 : (next.cutawaySlice - 0.5) * WORLD_D;
      this.interactPlane.position.z = cutWorldZ;
    }
  }

  public triggerGlassTap(): void {
    this.tapShake = 1.0;
  }

  public applyCameraPreset(preset: CameraPreset): void {
    if (this.state.previewMode) return;
    if (preset === 'diorama') {
      this.camGoalPos = new THREE.Vector3(11.8, 6.8, 16.2);
      this.camGoalTarget = new THREE.Vector3(0, -0.35, 0);
    } else if (preset === 'cutaway') {
      this.camGoalPos = new THREE.Vector3(0, 0.35, 19.2);
      this.camGoalTarget = new THREE.Vector3(0, -0.25, 0);
    } else if (preset === 'surface') {
      this.camGoalPos = new THREE.Vector3(6.5, 11.2, 11.0);
      this.camGoalTarget = new THREE.Vector3(0, 2.8, 0);
    } else if (preset === 'queen') {
      const qc = this.state.engine.chambers[0];
      const wp = qc ? gridToWorld(qc.x, qc.y, qc.z) : new THREE.Vector3(0, -2.2, 3.5);
      this.camGoalPos = new THREE.Vector3(wp.x + 1.2, wp.y + 0.8, wp.z + 5.6);
      this.camGoalTarget = new THREE.Vector3(wp.x, wp.y, wp.z);
    } else if (preset === 'follow') {
      this.camGoalPos = null;
      this.camGoalTarget = null;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.reducedMotionQuery?.removeEventListener('change', this.handleReducedMotionChange);
    this.controls.removeEventListener('start', this.onControlStart);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.detachCarvingMoveListener();
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.controls.dispose();
    this.antRenderer.dispose();
    this.volumetricSoil.dispose();
    this.enclosure.dispose();
    this.pheroInst.dispose();
    this.pheroGeo.dispose();
    this.pheroMat.dispose();
    this.pheroTex.dispose();
    this.interactPlane.geometry.dispose();
    (this.interactPlane.material as THREE.Material).dispose();
    this.reticleGeo.dispose();
    this.reticleMat.dispose();
    this.selectRingGeo.dispose();
    this.selectRingMat.dispose();
    this.entityPool.dispose();
    this.lighting.dispose();
    this.moteGeo.dispose();
    this.moteMat.dispose();
    this.deskGeo.dispose();
    this.deskMat.dispose();
    this.envTarget.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private readonly handleReducedMotionChange = (e: MediaQueryListEvent): void => {
    this.reducedMotion = e.matches;
    this.controls.autoRotate = this.state.previewMode && !this.reducedMotion;
  };

  private readonly onControlStart = (): void => {
    this.camGoalPos = null;
    this.camGoalTarget = null;
    if (this.state.cameraPreset === 'follow') {
      this.state.onExitFollow?.();
    }
  };

  /**
   * 3D Raycasting: passes cleanly through transparent sky/window pixels of outer
   * GlassCrossSectionCap planes (`sampleSoilSmooth < 0.49`) and skips non-terrain
   * visuals (`InstancedMesh`, `LineSegments`) to hit true 3D Marching Cubes terrain
   * or solid soil on the active cutaway plane from ANY 360° camera angle.
   */
  private getHitPoint(
    clientX: number,
    clientY: number
  ): { gx: number; gy: number; gz: number; wx: number; wy: number; wz: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const engine = this.state.engine;
    const isSliced = this.state.cutawaySlice < 0.992 && !this.state.xrayEarth;

    // 1. Check solid 3D volumetric terrain chunks & opaque pixels of glass cross-section caps
    let bestSoilHit: {
      dist: number;
      gx: number;
      gy: number;
      gz: number;
      wx: number;
      wy: number;
      wz: number;
    } | null = null;

    const soilHits = this.raycaster.intersectObjects(this.volumetricSoil.group.children, false);
    for (const h of soilHits) {
      if (h.object instanceof THREE.InstancedMesh || h.object instanceof THREE.LineSegments) {
        continue;
      }
      if (!h.object.visible) continue;
      const pt = h.point;
      // Ignore clipped front portion of Marching Cubes chunks when sliced
      if (isSliced && this.volumetricSoil.sliceClipPlane.distanceToPoint(pt) < -0.02) {
        continue;
      }
      const { gx, gy, gz } = worldToGrid(pt.x, pt.y, pt.z);
      if (gx < 0 || gx > GRID_W || gy < 0 || gy > GRID_H || gz < 0 || gz > GRID_D) {
        continue;
      }
      // Pass through transparent alpha-tested sky & glass-wall chamber openings on cross-section caps
      if (
        h.object.userData.isCrossSectionCap &&
        engine.terrain.sampleSoilSmooth(gx, gy, gz) < 0.49
      ) {
        continue;
      }
      bestSoilHit = { dist: h.distance, gx, gy, gz, wx: pt.x, wy: pt.y, wz: pt.z };
      break;
    }

    // 2. When sliced, also check active cutaway plane — accept if it hits solid soil closer than chunks
    if (isSliced) {
      const sliceHits = this.raycaster.intersectObject(this.interactPlane);
      if (sliceHits.length > 0) {
        const sh = sliceHits[0];
        const pt = sh.point;
        const { gx, gy, gz } = worldToGrid(pt.x, pt.y, pt.z);
        if (
          gx >= 0 &&
          gx <= GRID_W &&
          gy >= 0 &&
          gy <= GRID_H &&
          gz >= 0 &&
          gz <= GRID_D &&
          engine.terrain.sampleSoilSmooth(gx, gy, gz) >= 0.49 &&
          (!bestSoilHit || sh.distance <= bestSoilHit.dist + 0.05)
        ) {
          return { gx, gy, gz, wx: pt.x, wy: pt.y, wz: pt.z };
        }
      }
    }

    if (bestSoilHit) {
      return {
        gx: bestSoilHit.gx,
        gy: bestSoilHit.gy,
        gz: bestSoilHit.gz,
        wx: bestSoilHit.wx,
        wy: bestSoilHit.wy,
        wz: bestSoilHit.wz,
      };
    }

    // 3. Fallback to interaction plane (e.g., X-Ray mode or open sky click)
    const fallbackHits = this.raycaster.intersectObject(this.interactPlane);
    if (fallbackHits.length > 0) {
      const pt = fallbackHits[0].point;
      const { gx, gy, gz } = worldToGrid(pt.x, pt.y, pt.z);
      return { gx, gy, gz, wx: pt.x, wy: pt.y, wz: pt.z };
    }
    return null;
  }

  /** Selects the closest 3D ant along the current camera ray (works in Diorama, Sliced, and X-Ray modes) */
  private selectAntAlongRay(clientX: number, clientY: number): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const ray = this.raycaster.ray;
    const engine = this.state.engine;
    const maxRayDistSq = 0.65 * 0.65;
    let bestId: number | null = null;
    let bestScore = Infinity;

    for (const ant of engine.ants) {
      gridToWorldOut(ant.x, ant.y, ant.z, this.posTmp);
      const dSq = ray.distanceSqToPoint(this.posTmp);
      if (dSq <= maxRayDistSq) {
        const camDist = this.camera.position.distanceTo(this.posTmp);
        const score = dSq * 4.0 + camDist * 0.015;
        if (score < bestScore) {
          bestScore = score;
          bestId = ant.id;
        }
      }
    }

    if (bestId !== null) {
      engine.selectedAntId = bestId;
      return true;
    }
    return false;
  }

  private attachCarvingMoveListener(): void {
    if (this.windowMoveAttached) return;
    window.addEventListener('pointermove', this.handlePointerMove);
    this.windowMoveAttached = true;
  }

  private detachCarvingMoveListener(): void {
    if (!this.windowMoveAttached) return;
    window.removeEventListener('pointermove', this.handlePointerMove);
    this.windowMoveAttached = false;
  }

  private readonly handleContextLost = (e: Event): void => {
    e.preventDefault();
    if (this.disposed) return;
    this.contextLost = true;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.isCarving = false;
    this.detachCarvingMoveListener();
    this.controls.enabled = true;
    this.reticleMesh.visible = false;
    this.state.onContextLossChange?.(true);
  };

  private readonly handleContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.lastTerrainVersion = -1;
    this.grainsSyncedOnce = false;
    this.soilRebuildImmediate = true;
    this.lastTime = performance.now();
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w > 0 && h > 0) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    }
    this.state.onContextLossChange?.(false);
    cancelAnimationFrame(this.rafId);
    this.rafId = requestAnimationFrame(this.animate);
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (this.state.previewMode || this.contextLost) return;

    if (e.pointerType === 'touch') {
      this.activePointers.add(e.pointerId);
      if (this.activePointers.size >= 2) {
        this.isCarving = false;
        this.detachCarvingMoveListener();
        this.controls.enabled = true;
        this.reticleMesh.visible = false;
        return;
      }
    }

    if (e.button !== 0 || e.shiftKey) return;

    const hit = this.getHitPoint(e.clientX, e.clientY);
    if (!hit) return;

    const { engine, activeTool, digBrush, foodKind, onInteract } = this.state;

    if (activeTool === 'dig') {
      this.controls.enabled = false;
      this.isCarving = true;
      this.attachCarvingMoveListener();
      this.soilRebuildImmediate = true;
      if (digBrush === 'fill') {
        engine.packSoilAt(hit.gx, hit.gy, 3.2, hit.gz);
        labAudio.playSoilSculpt(true);
      } else {
        const rad = digBrush === 'chamber' ? 4.8 : 2.9;
        engine.carveAt(hit.gx, hit.gy, rad, true, hit.gz);
        labAudio.playSoilSculpt(false);
      }
      onInteract?.();
    } else if (activeTool === 'feed') {
      engine.dropFoodAt(hit.gx, hit.gy, foodKind, hit.gz);
      labAudio.playFoodDrop(foodKind);
      onInteract?.();
    } else if (activeTool === 'mist') {
      this.soilRebuildImmediate = true;
      engine.mistAt(hit.gx, hit.gz);
      labAudio.playMistSpray();
      onInteract?.();
    } else if (activeTool === 'inspect') {
      const picked =
        this.selectAntAlongRay(e.clientX, e.clientY) ||
        engine.selectAntNear(hit.gx, hit.gy, hit.gz) !== null;
      if (picked) onInteract?.();
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (this.state.previewMode || this.contextLost) return;
    if (this.isCarving && e.currentTarget === this.renderer.domElement) return;
    if (!this.isCarving && e.target !== this.renderer.domElement) return;
    if (this.state.activeTool === 'inspect' && !this.isCarving) {
      if (this.reticleMesh.visible) this.reticleMesh.visible = false;
      return;
    }

    const hit = this.getHitPoint(e.clientX, e.clientY);

    if (hit && this.state.activeTool !== 'inspect') {
      this.reticleMesh.visible = true;
      this.reticleMesh.position.set(hit.wx, hit.wy, hit.wz);
      this.reticleMesh.lookAt(this.camera.position);
      if (this.state.activeTool === 'dig') {
        if (this.state.digBrush === 'fill') {
          this.reticleMat.color.setHex(0x34d399);
          this.reticleMesh.scale.setScalar(0.95);
        } else {
          this.reticleMat.color.setHex(0xf59e0b);
          const s = this.state.digBrush === 'chamber' ? 1.55 : 0.85;
          this.reticleMesh.scale.setScalar(s);
        }
      } else if (this.state.activeTool === 'feed') {
        this.reticleMat.color.setHex(
          this.state.foodKind === 'leaf'
            ? 0x4ade80
            : this.state.foodKind === 'protein'
              ? 0xfb7185
              : 0xfbbf24
        );
        this.reticleMesh.scale.setScalar(0.7);
      } else {
        this.reticleMat.color.setHex(0x38bdf8);
        this.reticleMesh.scale.setScalar(1.35);
      }
    } else {
      this.reticleMesh.visible = false;
    }

    if (this.isCarving && hit) {
      this.soilRebuildImmediate = true;
      if (this.state.digBrush === 'fill') {
        this.state.engine.packSoilAt(hit.gx, hit.gy, 3.0, hit.gz);
        labAudio.playSoilSculpt(true);
      } else {
        const rad = this.state.digBrush === 'chamber' ? 4.4 : 2.6;
        this.state.engine.carveAt(hit.gx, hit.gy, rad, false, hit.gz);
        labAudio.playSoilSculpt(false);
      }
      this.state.onInteract?.();
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.activePointers.delete(e.pointerId);
    }
    if (this.isCarving || this.activePointers.size === 0) {
      this.isCarving = false;
      this.detachCarvingMoveListener();
      this.controls.enabled = true;
    }
  };

  private readonly handlePointerLeave = (): void => {
    this.reticleMesh.visible = false;
  };

  private updateVolumetricPheromones(eng: AntColonyEngine, maxVisibleGz = Infinity): void {
    const f = eng.fields;
    const dummy = this.dummy;
    const col = this.colorTmp;
    const pos = this.posTmp;
    const camQuat = this.camera.quaternion;
    const scaleX = GRID_W / FIELD_W;
    const scaleY = GRID_H / FIELD_H;
    const scaleZ = GRID_D / FIELD_D;
    let count = 0;

    for (let fz = 1; fz < FIELD_D - 1 && count < MAX_PHEROMONE_MOTES; fz++) {
      if ((fz + 0.5) * scaleZ > maxVisibleGz) continue;
      const zOff = fz * f.sliceSize;
      for (let fy = 1; fy < FIELD_H - 1 && count < MAX_PHEROMONE_MOTES; fy++) {
        const rowOff = zOff + fy * FIELD_W;
        for (let fx = 1; fx < FIELD_W - 1 && count < MAX_PHEROMONE_MOTES; fx++) {
          const i = rowOff + fx;
          const fp = f.foodPheromone[i];
          const hp = f.homePheromone[i];
          const ap = f.alarmPheromone[i];
          const bp = f.broodPheromone[i];
          const maxV = Math.max(fp, hp, ap, bp);
          if (maxV < 0.055) continue;

          gridToWorldOut(
            (fx + 0.5) * scaleX,
            (fy + 0.5) * scaleY,
            (fz + 0.5) * scaleZ,
            pos
          );
          dummy.position.copy(pos);
          dummy.quaternion.copy(camQuat);
          dummy.scale.setScalar(0.55 + maxV * 1.35);
          dummy.updateMatrix();
          this.pheroInst.setMatrixAt(count, dummy.matrix);

          if (ap >= fp && ap >= hp && ap > 0.06) {
            col.setHex(0xf43f5e); // crimson alarm
          } else if (fp >= hp * 0.72) {
            col.setHex(0xf59e0b); // amber food
          } else if (bp > hp) {
            col.setHex(0xa855f7); // violet brood
          } else {
            col.setHex(0x38bdf8); // cyan home
          }
          this.pheroInst.setColorAt(count, col);
          count++;
        }
      }
    }

    this.pheroInst.count = count;
    this.pheroInst.instanceMatrix.needsUpdate = true;
    if (this.pheroInst.instanceColor) this.pheroInst.instanceColor.needsUpdate = true;
    this.lastPheroCamQuat.copy(camQuat);
    this.lastPheroMaxGz = maxVisibleGz;
  }

  private readonly animate = (now: number): void => {
    if (this.disposed || this.contextLost) return;
    this.rafId = requestAnimationFrame(this.animate);
    const realDt = Math.max(0, Math.min((now - this.lastTime) / 1000, 0.045));
    this.lastTime = now;

    const {
      engine: eng,
      speed: spd,
      overlayMode: ovMode,
      redLightMode: isRed,
      showChamberLabels: showLabels,
      cameraPreset: preset,
      previewMode: isPrev,
    } = this.state;

    // 1. Step 3D simulation & fine granular physics
    eng.step(realDt, spd);

    // 2. Rebuild dirty 3D Marching Cubes chunks (~12 Hz throttle, immediate on user sculpt/overlay switch)
    const overlayChanged = ovMode !== this.lastOverlayMode;
    const moistureCapsDue = this.volumetricSoil.hasPendingMoistureCaps(now, eng.moisturePct);
    const soilNeedsRebuild =
      eng.soilDirty ||
      eng.moistureDirty ||
      moistureCapsDue ||
      overlayChanged ||
      this.lastSubstrate !== eng.substrateId ||
      this.lastTerrainVersion !== eng.terrainVersion;

    if (
      soilNeedsRebuild &&
      (this.soilRebuildImmediate ||
        overlayChanged ||
        moistureCapsDue ||
        this.lastSubstrate !== eng.substrateId ||
        this.isCarving ||
        now - this.lastSoilRebuildMs >= 85)
    ) {
      const sub = SUBSTRATE_MAP[eng.substrateId];
      this.enclosure.mossMat.color.setHex(sub.mossColor);
      const forceAll =
        this.lastSubstrate !== eng.substrateId ||
        overlayChanged ||
        this.lastTerrainVersion === -1;
      this.volumetricSoil.syncFromEngine(
        eng,
        forceAll,
        ovMode,
        now,
        this.soilRebuildImmediate
      );
      if (this.lastSubstrate !== eng.substrateId || eng.surfaceDirty || forceAll) {
        this.enclosure.updateSurfaceProps(eng);
      }
      this.lastSubstrate = eng.substrateId;
      this.lastOverlayMode = ovMode;
      this.lastTerrainVersion = eng.terrainVersion;
      this.lastSoilRebuildMs = now;
      this.soilRebuildImmediate = false;
    }

    // 2b. Sync 4,200 fine physically-simulated 3D sand grains to GPU only when dirty
    if (!this.grainsSyncedOnce || eng.terrain.grainsDirty || eng.terrain.grainColorsDirty) {
      this.volumetricSoil.syncFineGrains(eng, !this.grainsSyncedOnce);
      this.grainsSyncedOnce = true;
    }

    // 3. Circadian daylight + Red-Spectrum Entomology Darkroom Lamp + Glass Condensation + Heating Pad
    this.lighting.update(eng, isRed, realDt);
    this.enclosure.updateCondensation(eng.moisturePct, this.lighting.redBlend, realDt);
    this.enclosure.updateHeatingPad(eng.heatingPad, this.lighting.redBlend, now);
    this.moteMat.color.copy(this.moteNormalCol).lerp(this.moteRedCol, this.lighting.redBlend);

    const maxVisibleGz =
      this.state.cutawaySlice < 0.992 && !this.state.xrayEarth && this.state.clipFrontEntities
        ? this.state.cutawaySlice * GRID_D
        : Infinity;

    // 4. Living 3D Fungus Garden for Atta cephalotes
    const spec = SPECIES_MAP[eng.speciesId];
    const fungusChamber = eng.chambers.find((c) => c.kind === 'fungus');
    if (spec.hasFungusGarden && fungusChamber) {
      this.enclosure.fungusGroup.visible = true;
      gridToWorldOut(fungusChamber.x, fungusChamber.y + 1.0, fungusChamber.z, this.posTmp);
      this.enclosure.fungusGroup.position.copy(this.posTmp);
      const fScale = 0.6 + (eng.fungusBiomassPct / 100) * 0.65;
      this.enclosure.fungusGroup.scale.setScalar(fScale);
    } else {
      this.enclosure.fungusGroup.visible = false;
    }

    // 5. 3D Volumetric Pheromone Plumes
    const showPhero = ovMode === 'pheromones';
    this.pheroInst.visible = showPhero;
    if (showPhero) {
      const camMoved = 1 - Math.abs(this.camera.quaternion.dot(this.lastPheroCamQuat)) > 1e-4;
      if (
        !this.lastPheroVisible ||
        camMoved ||
        maxVisibleGz !== this.lastPheroMaxGz ||
        ++this.overlayFrame % 4 === 0
      ) {
        this.updateVolumetricPheromones(eng, maxVisibleGz);
      }
    }
    this.lastPheroVisible = showPhero;

    // 6. Anatomical GPU-Animated 3D Ants (ghost front volume by default, or clipped when clipFrontEntities=true)
    const { selectedPos, selectedScale } = this.antRenderer.update(eng, maxVisibleGz);
    if (selectedPos && !isPrev) {
      this.selectRing.visible = true;
      this.selectRing.position.copy(selectedPos);
      this.selectRing.lookAt(this.camera.position);
      const pulse = this.reducedMotion ? 1.0 : 1 + Math.sin(now * 0.007) * 0.09;
      this.selectRing.scale.setScalar(pulse * selectedScale);
    } else {
      this.selectRing.visible = false;
    }

    // 7. Smooth Camera Presets & 3D Macro Follow-Cam
    if (!isPrev) {
      if (preset === 'follow' && selectedPos) {
        this.desiredPosTmp.set(selectedPos.x + 1.4, selectedPos.y + 1.1, selectedPos.z + 3.8);
        const lerpAlpha = this.reducedMotion ? 1 : Math.min(1, realDt * 4.5);
        this.controls.target.lerp(selectedPos, lerpAlpha);
        this.camera.position.lerp(this.desiredPosTmp, lerpAlpha);
      } else if (this.camGoalPos && this.camGoalTarget) {
        if (this.reducedMotion) {
          this.camera.position.copy(this.camGoalPos);
          this.controls.target.copy(this.camGoalTarget);
          this.camGoalPos = null;
          this.camGoalTarget = null;
        } else {
          const lerpAlpha = Math.min(1, realDt * 5.2);
          this.camera.position.lerp(this.camGoalPos, lerpAlpha);
          this.controls.target.lerp(this.camGoalTarget, lerpAlpha);
          if (this.camera.position.distanceTo(this.camGoalPos) < 0.05) {
            this.camGoalPos = null;
            this.camGoalTarget = null;
          }
        }
      }
    }

    // 8. Update instanced brood, waste, food, and particles
    this.entityPool.update(eng, maxVisibleGz);

    if (!this.reducedMotion) {
      this.dustMotes.rotation.y = now * 0.00004;
      this.dustMotes.position.y = Math.sin(now * 0.0004) * 0.12;
    }

    if (this.tapShake > 0.005) {
      this.tapShake = Math.max(0, this.tapShake - realDt * 3.2);
      if (!this.reducedMotion) {
        const amp = this.tapShake * this.tapShake * 0.11;
        this.enclosure.group.position.set(
          Math.sin(now * 0.09) * amp,
          Math.cos(now * 0.11) * amp * 0.5,
          0
        );
      } else {
        this.enclosure.group.position.set(0, 0, 0);
      }
    } else if (this.enclosure.group.position.x !== 0 || this.enclosure.group.position.y !== 0) {
      this.enclosure.group.position.set(0, 0, 0);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    // 9. Project 3D Chamber Labels (~10 Hz, skip React/compositor updates when unchanged)
    if (!isPrev && showLabels && ++this.labelFrame % 6 === 0) {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      const pins: ProjectedChamberPin[] = eng.chambers.slice(0, 8).map((ch) => {
        gridToWorldOut(ch.x, ch.y - 2.2, ch.z, this.projVec).project(this.camera);
        const visible =
          this.projVec.z < 1 &&
          this.projVec.x > -0.94 &&
          this.projVec.x < 0.94 &&
          this.projVec.y > -0.9 &&
          this.projVec.y < 0.9;
        return {
          id: ch.id,
          name: ch.name,
          depthCm: ch.depthCm,
          x: Math.round((this.projVec.x * 0.5 + 0.5) * w),
          y: Math.round((-this.projVec.y * 0.5 + 0.5) * h),
          visible,
        };
      });
      const changed =
        pins.length !== this.lastPins.length ||
        pins.some((p, i) => {
          const prev = this.lastPins[i];
          return (
            !prev ||
            prev.id !== p.id ||
            prev.visible !== p.visible ||
            prev.x !== p.x ||
            prev.y !== p.y ||
            prev.name !== p.name
          );
        });
      if (changed) {
        this.lastPins = pins;
        this.state.onChamberPinsChange?.(pins);
      }
    } else if ((!showLabels || isPrev) && this.labelFrame !== -1) {
      this.labelFrame = -1;
      if (this.lastPins.length > 0) {
        this.lastPins = [];
        this.state.onChamberPinsChange?.([]);
      }
    }
  };
}
