import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { labAudio } from '../audio/labAudio';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { FIELD_D, FIELD_H, FIELD_W, GRID_D, GRID_H, GRID_W, SPECIES_MAP, SUBSTRATE_MAP } from '../sim/config';
import {
  CameraPreset,
  DigBrushSize,
  FoodKind,
  OverlayMode,
  SimSpeed,
  ToolMode,
} from '../sim/types';
import { AntInstancedRenderer } from './antInstancedRenderer';
import {
  ChunkedVolumetricSoil,
  gridToWorld,
  gridToWorldOut,
  WORLD_D,
  WORLD_H,
  WORLD_W,
  worldToGrid,
} from './marchingSquaresSoil';
import { buildTerrariumEnclosure, TerrariumEnclosure } from './terrariumProps';

const MAX_BROOD = 64;
const MAX_WASTE = 48;
const MAX_FOOD = 64;
const MAX_PARTICLES = 240;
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
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly cavityFill: THREE.PointLight;
  private readonly backFill: THREE.PointLight;
  private readonly redLamp: THREE.SpotLight;

  // Scene objects & GPU resources
  private readonly deskGeo: THREE.PlaneGeometry;
  private readonly deskMat: THREE.MeshStandardMaterial;
  private readonly enclosure: TerrariumEnclosure;
  private readonly volumetricSoil: ChunkedVolumetricSoil;

  // 3D Volumetric Pheromone Cloud
  private readonly pheroGeo: THREE.SphereGeometry;
  private readonly pheroMat: THREE.MeshBasicMaterial;
  private readonly pheroInst: THREE.InstancedMesh;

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
  private readonly eggGeo: THREE.SphereGeometry;
  private readonly eggMat: THREE.MeshPhysicalMaterial;
  private readonly eggInst: THREE.InstancedMesh;
  private readonly larvaMat: THREE.MeshPhysicalMaterial;
  private readonly larvaInst: THREE.InstancedMesh;
  private readonly pupaMat: THREE.MeshStandardMaterial;
  private readonly pupaInst: THREE.InstancedMesh;
  private readonly wasteGeo: THREE.CapsuleGeometry;
  private readonly wasteMat: THREE.MeshStandardMaterial;
  private readonly wasteInst: THREE.InstancedMesh;
  private readonly honeydewGeo: THREE.SphereGeometry;
  private readonly honeydewMat: THREE.MeshPhysicalMaterial;
  private readonly honeydewInst: THREE.InstancedMesh;
  private readonly seedMat: THREE.MeshStandardMaterial;
  private readonly seedInst: THREE.InstancedMesh;
  private readonly proteinMat: THREE.MeshPhysicalMaterial;
  private readonly proteinInst: THREE.InstancedMesh;
  private readonly leafMat: THREE.MeshStandardMaterial;
  private readonly leafInst: THREE.InstancedMesh;
  private readonly partGeo: THREE.DodecahedronGeometry;
  private readonly partMat: THREE.MeshStandardMaterial;
  private readonly partInst: THREE.InstancedMesh;
  private readonly moteGeo: THREE.BufferGeometry;
  private readonly moteMat: THREE.PointsMaterial;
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
  private readonly bgNormal: THREE.Color;
  private readonly bgRed = new THREE.Color(0x140405);
  private readonly bgCur: THREE.Color;
  private readonly sunNormalCol = new THREE.Color(0xfff1d6);
  private readonly sunRedCol = new THREE.Color(0xff281c);
  private readonly hemiSkyNormal = new THREE.Color(0xf6f4ee);
  private readonly hemiSkyRed = new THREE.Color(0x7a1210);
  private readonly hemiGndNormal = new THREE.Color(0x3b2d22);
  private readonly hemiGndRed = new THREE.Color(0x1f0505);

  private lastTime = performance.now();
  private rafId = 0;
  private overlayFrame = 0;
  private labelFrame = 0;
  private redBlend = 0;
  private readonly resizeObserver: ResizeObserver;
  private contextLost = false;
  private disposed = false;

  constructor(container: HTMLElement, initialState: TerrariumSceneState) {
    this.container = container;
    this.state = { ...initialState };

    const previewMode = initialState.previewMode;
    this.bgNormal = new THREE.Color(previewMode ? 0x16181c : 0x111317);
    this.bgCur = this.bgNormal.clone();

    this.scene = new THREE.Scene();
    this.scene.background = this.bgNormal.clone();
    this.scene.fog = new THREE.FogExp2(previewMode ? 0x16181c : 0x111317, 0.011);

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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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
    this.hemiLight = new THREE.HemisphereLight(0xf6f4ee, 0x3b2d22, 0.72);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.0);
    this.sunLight.position.set(10, 15, 13);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 42;
    this.sunLight.shadow.camera.left = -13;
    this.sunLight.shadow.camera.right = 13;
    this.sunLight.shadow.camera.top = 12;
    this.sunLight.shadow.camera.bottom = -12;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0xc2d8ff, 0.7);
    this.rimLight.position.set(-12, 7, -10);
    this.scene.add(this.rimLight);

    this.cavityFill = new THREE.PointLight(0xffdfb8, 1.45, 26, 1.3);
    this.cavityFill.position.set(0, 0.5, 7.5);
    this.scene.add(this.cavityFill);

    this.backFill = new THREE.PointLight(0xdbeafe, 0.85, 26, 1.4);
    this.backFill.position.set(-2, 0.8, -7.8);
    this.scene.add(this.backFill);

    this.redLamp = new THREE.SpotLight(0xff261b, 0, 34, Math.PI * 0.45, 0.55, 1.2);
    this.redLamp.position.set(0, 6.5, 12.5);
    this.scene.add(this.redLamp);
    this.scene.add(this.redLamp.target);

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

    // 3. 3D Volumetric Pheromone Plume Motes
    this.pheroGeo = new THREE.SphereGeometry(0.11, 6, 5);
    this.pheroMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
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

    // 5. Instanced sculpted brood
    this.eggGeo = new THREE.SphereGeometry(0.055, 10, 8);
    this.eggGeo.scale(1.45, 0.88, 0.88);
    this.eggMat = new THREE.MeshPhysicalMaterial({
      color: 0xfefcf5,
      roughness: 0.22,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    });
    this.eggInst = new THREE.InstancedMesh(this.eggGeo, this.eggMat, MAX_BROOD);
    terrariumGroup.add(this.eggInst);

    const larvaFallback = new THREE.CapsuleGeometry(0.055, 0.11, 5, 8);
    larvaFallback.rotateZ(Math.PI / 2);
    this.larvaMat = new THREE.MeshPhysicalMaterial({
      color: 0xf6ebd2,
      roughness: 0.44,
      clearcoat: 0.25,
    });
    this.larvaInst = new THREE.InstancedMesh(larvaFallback, this.larvaMat, MAX_BROOD);
    terrariumGroup.add(this.larvaInst);

    const pupaFallback = new THREE.CapsuleGeometry(0.068, 0.13, 5, 8);
    pupaFallback.rotateZ(Math.PI / 2);
    this.pupaMat = new THREE.MeshStandardMaterial({
      color: 0xd9bb8e,
      roughness: 0.88,
      metalness: 0.0,
    });
    this.pupaInst = new THREE.InstancedMesh(pupaFallback, this.pupaMat, MAX_BROOD);
    terrariumGroup.add(this.pupaInst);

    // 5b. Instanced organic waste / deceased ants
    this.wasteGeo = new THREE.CapsuleGeometry(0.062, 0.13, 5, 8);
    this.wasteGeo.rotateZ(Math.PI / 2);
    this.wasteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.05,
    });
    this.wasteInst = new THREE.InstancedMesh(this.wasteGeo, this.wasteMat, MAX_WASTE);
    terrariumGroup.add(this.wasteInst);

    // 6. Instanced sculpted food drops
    this.honeydewGeo = new THREE.SphereGeometry(0.22, 14, 12);
    this.honeydewMat = new THREE.MeshPhysicalMaterial({
      color: 0xf59e0b,
      roughness: 0.08,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.92,
    });
    this.honeydewInst = new THREE.InstancedMesh(this.honeydewGeo, this.honeydewMat, MAX_FOOD);
    terrariumGroup.add(this.honeydewInst);

    const seedFallback = new THREE.SphereGeometry(0.18, 10, 8);
    seedFallback.scale(1.25, 0.65, 0.8);
    this.seedMat = new THREE.MeshStandardMaterial({
      color: 0xe6b655,
      roughness: 0.62,
      metalness: 0.02,
    });
    this.seedInst = new THREE.InstancedMesh(seedFallback, this.seedMat, MAX_FOOD);
    terrariumGroup.add(this.seedInst);

    const proteinFallback = new THREE.DodecahedronGeometry(0.18, 1);
    this.proteinMat = new THREE.MeshPhysicalMaterial({
      color: 0xe58678,
      roughness: 0.42,
      clearcoat: 0.28,
    });
    this.proteinInst = new THREE.InstancedMesh(proteinFallback, this.proteinMat, MAX_FOOD);
    terrariumGroup.add(this.proteinInst);

    const leafFallback = new THREE.PlaneGeometry(0.55, 0.36);
    leafFallback.rotateX(-Math.PI / 2);
    this.leafMat = new THREE.MeshStandardMaterial({
      color: 0x52c468,
      roughness: 0.54,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.leafInst = new THREE.InstancedMesh(leafFallback, this.leafMat, MAX_FOOD);
    terrariumGroup.add(this.leafInst);

    this.loadSculptedEntityMeshes();

    // 7. Instanced mist / nectar particles
    this.partGeo = new THREE.DodecahedronGeometry(0.11, 0);
    this.partMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
    });
    this.partInst = new THREE.InstancedMesh(this.partGeo, this.partMat, MAX_PARTICLES);
    terrariumGroup.add(this.partInst);

    // Ambient studio dust motes
    const moteCount = 55;
    const motePositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePositions[i * 3] = (Math.random() - 0.5) * (WORLD_W + 6);
      motePositions[i * 3 + 1] = (Math.random() - 0.5) * (WORLD_H + 4);
      motePositions[i * 3 + 2] = (Math.random() - 0.5) * (WORLD_D + 6);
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
    this.interactPlane.geometry.dispose();
    (this.interactPlane.material as THREE.Material).dispose();
    this.reticleGeo.dispose();
    this.reticleMat.dispose();
    this.selectRingGeo.dispose();
    this.selectRingMat.dispose();
    this.eggInst.dispose();
    this.eggGeo.dispose();
    this.eggMat.dispose();
    this.larvaInst.geometry.dispose();
    this.larvaInst.dispose();
    this.larvaMat.dispose();
    this.pupaInst.geometry.dispose();
    this.pupaInst.dispose();
    this.pupaMat.dispose();
    this.wasteInst.dispose();
    this.wasteGeo.dispose();
    this.wasteMat.dispose();
    this.honeydewInst.dispose();
    this.honeydewGeo.dispose();
    this.honeydewMat.dispose();
    this.seedInst.geometry.dispose();
    this.seedInst.dispose();
    this.seedMat.dispose();
    this.proteinInst.geometry.dispose();
    this.proteinInst.dispose();
    this.proteinMat.dispose();
    this.leafInst.geometry.dispose();
    this.leafInst.dispose();
    this.leafMat.dispose();
    this.partInst.dispose();
    this.partGeo.dispose();
    this.partMat.dispose();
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

  private loadSculptedEntityMeshes(): void {
    const loader = new GLTFLoader();
    const base = import.meta.env.BASE_URL || './';
    const targets: Array<{
      file: string;
      inst: THREE.InstancedMesh;
      mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
    }> = [
      { file: 'brood_larva.glb', inst: this.larvaInst, mat: this.larvaMat },
      { file: 'brood_pupa.glb', inst: this.pupaInst, mat: this.pupaMat },
      { file: 'food_seed.glb', inst: this.seedInst, mat: this.seedMat },
      { file: 'food_protein.glb', inst: this.proteinInst, mat: this.proteinMat },
      { file: 'food_leaf.glb', inst: this.leafInst, mat: this.leafMat },
    ];

    for (const { file, inst, mat } of targets) {
      loader.load(
        `${base}models/${file}`,
        (gltf) => {
          let loadedGeo: THREE.BufferGeometry | null = null;
          gltf.scene.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (!mesh.isMesh) return;
            if (!loadedGeo && mesh.geometry) {
              loadedGeo = mesh.geometry;
            } else if (mesh.geometry) {
              mesh.geometry.dispose();
            }
            if (Array.isArray(mesh.material)) {
              for (const m of mesh.material) m.dispose();
            } else if (mesh.material) {
              mesh.material.dispose();
            }
          });
          if (!loadedGeo) return;
          if (this.disposed) {
            (loadedGeo as THREE.BufferGeometry).dispose();
            return;
          }
          const prevGeo = inst.geometry;
          inst.geometry = loadedGeo;
          prevGeo.dispose();
          mat.color.setHex(0xffffff);
          mat.vertexColors = true;
          mat.needsUpdate = true;
        },
        undefined,
        () => {
          // Keep procedural fallback
        }
      );
    }
  }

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

  private updateVolumetricPheromones(eng: AntColonyEngine): void {
    const f = eng.fields;
    const dummy = this.dummy;
    const col = this.colorTmp;
    const pos = this.posTmp;
    const scaleX = GRID_W / FIELD_W;
    const scaleY = GRID_H / FIELD_H;
    const scaleZ = GRID_D / FIELD_D;
    let count = 0;

    for (let fz = 1; fz < FIELD_D - 1 && count < MAX_PHEROMONE_MOTES; fz++) {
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
          dummy.rotation.set(0, 0, 0);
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
    const moistureCapsDue = this.volumetricSoil.hasPendingMoistureCaps(now);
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

    // 3. Circadian daylight + Red-Spectrum Entomology Darkroom Lamp + Glass Condensation
    this.updateLighting(eng, isRed, realDt);
    this.enclosure.updateCondensation(eng.moisturePct, this.redBlend, realDt);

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
    this.pheroInst.visible = ovMode === 'pheromones';
    if (ovMode === 'pheromones' && ++this.overlayFrame % 4 === 0) {
      this.updateVolumetricPheromones(eng);
    }

    // 6. Anatomical GPU-Animated 3D Ants (all ants stay live & visible: solid in back, inside X-Ray ghost shell in front!)
    const { selectedPos, selectedScale } = this.antRenderer.update(eng);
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
    this.updateInstancedEntities(eng);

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

    // 9. Project 3D Chamber Labels (~10 Hz)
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
          x: (this.projVec.x * 0.5 + 0.5) * w,
          y: (-this.projVec.y * 0.5 + 0.5) * h,
          visible,
        };
      });
      this.state.onChamberPinsChange?.(pins);
    } else if ((!showLabels || isPrev) && this.labelFrame !== -1) {
      this.labelFrame = -1;
      this.state.onChamberPinsChange?.([]);
    }
  };

  private updateLighting(eng: AntColonyEngine, isRed: boolean, realDt: number): void {
    this.redBlend += ((isRed ? 1 : 0) - this.redBlend) * Math.min(1, realDt * 6);
    const sunAngle = ((eng.timeOfDayHours - 6) / 12) * Math.PI;
    const daylight = Math.max(0.28, Math.sin(sunAngle) * 0.72 + 0.45);
    this.sunLight.position.set(
      Math.cos(sunAngle) * 14,
      Math.max(6, Math.sin(sunAngle) * 16 + 5),
      12
    );
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.88, 0.05, this.redBlend);
    this.bgCur.copy(this.bgNormal).lerp(this.bgRed, this.redBlend);
    (this.scene.background as THREE.Color).copy(this.bgCur);
    if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.color.copy(this.bgCur);

    this.sunLight.color.copy(this.sunNormalCol).lerp(this.sunRedCol, this.redBlend);
    this.sunLight.intensity = THREE.MathUtils.lerp(2.1 * daylight, 1.15, this.redBlend);
    this.hemiLight.color.copy(this.hemiSkyNormal).lerp(this.hemiSkyRed, this.redBlend);
    this.hemiLight.groundColor.copy(this.hemiGndNormal).lerp(this.hemiGndRed, this.redBlend);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.65 * daylight + 0.16, 0.42, this.redBlend);
    this.rimLight.intensity = THREE.MathUtils.lerp(0.7, 0.02, this.redBlend);
    this.cavityFill.color.setHex(this.redBlend > 0.35 ? 0xff2216 : 0xffdfb8);
    this.cavityFill.intensity = THREE.MathUtils.lerp(1.4, 3.8, this.redBlend);
    this.backFill.intensity = THREE.MathUtils.lerp(0.85, 0.12, this.redBlend);
    this.redLamp.intensity = this.redBlend * 42;
  }

  private updateInstancedEntities(eng: AntColonyEngine, maxVisibleGz = Infinity): void {
    const dummy = this.dummy;
    const colorTmp = this.colorTmp;
    const posTmp = this.posTmp;

    // Brood
    let eggIdx = 0;
    let larvaIdx = 0;
    let pupaIdx = 0;
    for (let i = 0; i < eng.brood.length; i++) {
      const b = eng.brood[i];
      if (b.carriedByAntId !== null || b.z > maxVisibleGz) continue;
      gridToWorldOut(b.x, b.y, b.z, posTmp);
      dummy.position.copy(posTmp);
      dummy.rotation.set(0.2, (b.id % 7) * 0.35, (b.id % 5) * 0.4);
      if (b.stage === 'egg' && eggIdx < MAX_BROOD) {
        dummy.scale.setScalar(0.82);
        dummy.updateMatrix();
        this.eggInst.setMatrixAt(eggIdx++, dummy.matrix);
      } else if (b.stage === 'larva' && larvaIdx < MAX_BROOD) {
        dummy.scale.setScalar(0.95 + b.progress * 0.25);
        dummy.updateMatrix();
        this.larvaInst.setMatrixAt(larvaIdx++, dummy.matrix);
      } else if (b.stage === 'pupa' && pupaIdx < MAX_BROOD) {
        dummy.scale.setScalar(1.05);
        dummy.updateMatrix();
        this.pupaInst.setMatrixAt(pupaIdx++, dummy.matrix);
      }
    }
    this.eggInst.count = eggIdx;
    this.eggInst.instanceMatrix.needsUpdate = true;
    this.larvaInst.count = larvaIdx;
    this.larvaInst.instanceMatrix.needsUpdate = true;
    this.pupaInst.count = pupaIdx;
    this.pupaInst.instanceMatrix.needsUpdate = true;

    // Waste / deceased ants
    let wIdx = 0;
    for (let i = 0; i < eng.wasteItems.length && wIdx < MAX_WASTE; i++) {
      const w = eng.wasteItems[i];
      if (w.carriedByAntId !== null || w.z > maxVisibleGz) continue;
      gridToWorldOut(w.x, w.y, w.z, posTmp);
      dummy.position.copy(posTmp);
      dummy.rotation.set(0.3, (w.id % 9) * 0.45, (w.id % 6) * 0.3);
      const decayScale = Math.max(0.45, 1 - w.decay * 0.55);
      dummy.scale.setScalar(decayScale);
      dummy.updateMatrix();
      this.wasteInst.setMatrixAt(wIdx, dummy.matrix);
      colorTmp.setHex(w.inCompost ? 0x3b3129 : 0x524236);
      this.wasteInst.setColorAt(wIdx, colorTmp);
      wIdx++;
    }
    this.wasteInst.count = wIdx;
    this.wasteInst.instanceMatrix.needsUpdate = true;
    if (this.wasteInst.instanceColor) this.wasteInst.instanceColor.needsUpdate = true;

    // Sculpted Food Drops
    let hIdx = 0;
    let sIdx = 0;
    let prIdx = 0;
    let lIdx = 0;
    const fCount = Math.min(eng.foodDrops.length, MAX_FOOD);
    for (let i = 0; i < fCount; i++) {
      const f = eng.foodDrops[i];
      if (f.z > maxVisibleGz) continue;
      gridToWorldOut(f.x, f.y, f.z, posTmp);
      const ratio = Math.max(0.42, f.amount / f.maxAmount);
      dummy.position.set(posTmp.x, posTmp.y + 0.05, posTmp.z);
      if (f.kind === 'honeydew' && hIdx < MAX_FOOD) {
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(ratio * 1.05, ratio * 0.68, ratio * 1.05);
        dummy.updateMatrix();
        this.honeydewInst.setMatrixAt(hIdx++, dummy.matrix);
      } else if (f.kind === 'seed' && sIdx < MAX_FOOD) {
        dummy.rotation.set(0.18, i * 0.85, 0.32);
        dummy.scale.setScalar(ratio * 1.1);
        dummy.updateMatrix();
        this.seedInst.setMatrixAt(sIdx++, dummy.matrix);
      } else if (f.kind === 'protein' && prIdx < MAX_FOOD) {
        dummy.rotation.set(0.12, i * 0.65, 0.08);
        dummy.scale.setScalar(ratio * 1.08);
        dummy.updateMatrix();
        this.proteinInst.setMatrixAt(prIdx++, dummy.matrix);
      } else if (f.kind === 'leaf' && lIdx < MAX_FOOD) {
        dummy.rotation.set(0.24, i * 1.15, 0.16);
        dummy.scale.setScalar(ratio * 1.18);
        dummy.updateMatrix();
        this.leafInst.setMatrixAt(lIdx++, dummy.matrix);
      }
    }
    this.honeydewInst.count = hIdx;
    this.honeydewInst.instanceMatrix.needsUpdate = true;
    this.seedInst.count = sIdx;
    this.seedInst.instanceMatrix.needsUpdate = true;
    this.proteinInst.count = prIdx;
    this.proteinInst.instanceMatrix.needsUpdate = true;
    this.leafInst.count = lIdx;
    this.leafInst.instanceMatrix.needsUpdate = true;

    // Particles (mist / nectar / bursts)
    const pCount = Math.min(eng.particles.length, MAX_PARTICLES);
    this.partInst.count = pCount;
    for (let i = 0; i < pCount; i++) {
      const p = eng.particles[i];
      gridToWorldOut(p.x, p.y, p.z, posTmp);
      const fade = Math.max(0.05, 1 - p.life / p.maxLife);
      dummy.position.copy(posTmp);
      dummy.rotation.set(p.life * 6, p.life * 4, 0);
      dummy.scale.setScalar(p.size * fade * 2.2);
      dummy.updateMatrix();
      this.partInst.setMatrixAt(i, dummy.matrix);
      colorTmp.setHex(p.color);
      this.partInst.setColorAt(i, colorTmp);
    }
    this.partInst.instanceMatrix.needsUpdate = true;
    if (this.partInst.instanceColor) this.partInst.instanceColor.needsUpdate = true;
  }
}
