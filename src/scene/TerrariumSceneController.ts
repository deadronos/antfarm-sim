import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { GRID_H, GRID_W, SPECIES_MAP, SUBSTRATE_MAP } from '../sim/config';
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
  buildSurfaceTerrainGeometry,
  buildVolumetricTunnelGeometry,
  gridToWorld,
  gridToWorldOut,
  SoilTexturePainter,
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
  previewMode: boolean;
  onInteract?: () => void;
  onExitFollow?: () => void;
  onChamberPinsChange?: (pins: ProjectedChamberPin[]) => void;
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
  private readonly redLamp: THREE.SpotLight;

  // Scene objects & GPU resources
  private readonly deskGeo: THREE.PlaneGeometry;
  private readonly deskMat: THREE.MeshStandardMaterial;
  private readonly enclosure: TerrariumEnclosure;
  private readonly soilPainter: SoilTexturePainter;
  private readonly backWallMesh: THREE.Mesh;
  private readonly backWallMat: THREE.MeshStandardMaterial;
  private readonly wallEarthTex: THREE.CanvasTexture;
  private readonly tunnelWallMat: THREE.MeshStandardMaterial;
  private readonly tunnelWallMesh: THREE.Mesh;
  private readonly surfaceTerrainMat: THREE.MeshStandardMaterial;
  private readonly surfaceTerrainMesh: THREE.Mesh;
  private readonly frontCutawayMat: THREE.MeshStandardMaterial;
  private readonly frontCutawayMesh: THREE.Mesh;
  private readonly sideCapGeo: THREE.PlaneGeometry;
  private readonly sideSoilMat: THREE.MeshStandardMaterial;

  // Overlay & interaction
  private readonly overlayCtx: CanvasRenderingContext2D;
  private readonly overlayImg: ImageData;
  private readonly overlayTex: THREE.CanvasTexture;
  private readonly overlayMat: THREE.MeshBasicMaterial;
  private readonly overlayMesh: THREE.Mesh;
  private readonly interactPlane: THREE.Mesh;
  private readonly reticleGeo: THREE.RingGeometry;
  private readonly reticleMat: THREE.MeshBasicMaterial;
  private readonly reticleMesh: THREE.Mesh;

  // Ants, brood, food, particles, dust
  private readonly antRenderer: AntInstancedRenderer;
  private readonly selectRingGeo: THREE.RingGeometry;
  private readonly selectRingMat: THREE.MeshBasicMaterial;
  private readonly selectRing: THREE.Mesh;
  private readonly broodGeo: THREE.CapsuleGeometry;
  private readonly broodMat: THREE.MeshPhysicalMaterial;
  private readonly broodInst: THREE.InstancedMesh;
  private readonly wasteGeo: THREE.CapsuleGeometry;
  private readonly wasteMat: THREE.MeshStandardMaterial;
  private readonly wasteInst: THREE.InstancedMesh;
  private readonly foodGeo: THREE.SphereGeometry;
  private readonly foodMat: THREE.MeshPhysicalMaterial;
  private readonly foodInst: THREE.InstancedMesh;
  private readonly partGeo: THREE.DodecahedronGeometry;
  private readonly partMat: THREE.MeshStandardMaterial;
  private readonly partInst: THREE.InstancedMesh;
  private readonly moteGeo: THREE.BufferGeometry;
  private readonly moteMat: THREE.PointsMaterial;
  private readonly dustMotes: THREE.Points;

  // Camera transition targets
  private camGoalPos: THREE.Vector3 | null = null;
  private camGoalTarget: THREE.Vector3 | null = null;

  // Interaction & rebuild state
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private isCarving = false;
  private lastSubstrate = '';
  private lastTerrainVersion = -1;
  private lastSurfaceDirty = true;
  private lastSoilRebuildMs = -Infinity;
  private soilRebuildImmediate = true;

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
  private disposed = false;

  constructor(container: HTMLElement, initialState: TerrariumSceneState) {
    this.container = container;
    this.state = { ...initialState };

    const previewMode = initialState.previewMode;
    this.bgNormal = new THREE.Color(previewMode ? 0x16181c : 0x111317);
    this.bgCur = this.bgNormal.clone();

    this.scene = new THREE.Scene();
    this.scene.background = this.bgNormal.clone();
    this.scene.fog = new THREE.FogExp2(previewMode ? 0x16181c : 0x111317, 0.014);

    const width = container.clientWidth || 960;
    const height = container.clientHeight || 600;

    this.camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 120);
    this.camera.position.set(
      previewMode ? 4.4 : 4.2,
      previewMode ? 2.6 : 2.5,
      previewMode ? 16.2 : 16.0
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
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    // Procedural Studio IBL Environment
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.target.set(0, -0.3, 0);
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 26;
    this.controls.maxPolarAngle = Math.PI * 0.64;
    this.controls.minPolarAngle = Math.PI * 0.18;
    this.controls.enablePan = !previewMode;
    this.controls.autoRotate = previewMode;
    this.controls.autoRotateSpeed = 0.65;
    this.controls.addEventListener('start', this.onControlStart);

    // --- LIGHTING RIG ---
    this.hemiLight = new THREE.HemisphereLight(0xf6f4ee, 0x3b2d22, 0.68);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.05);
    this.sunLight.position.set(8, 13, 12);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 38;
    this.sunLight.shadow.camera.left = -12;
    this.sunLight.shadow.camera.right = 12;
    this.sunLight.shadow.camera.top = 10;
    this.sunLight.shadow.camera.bottom = -10;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0xc2d8ff, 0.65);
    this.rimLight.position.set(-11, 5, 6);
    this.scene.add(this.rimLight);

    this.cavityFill = new THREE.PointLight(0xffdfb8, 1.35, 22, 1.4);
    this.cavityFill.position.set(0, 0.5, 5.2);
    this.scene.add(this.cavityFill);

    this.redLamp = new THREE.SpotLight(0xff261b, 0, 28, Math.PI * 0.42, 0.55, 1.2);
    this.redLamp.position.set(0, 4.5, 9.5);
    this.scene.add(this.redLamp);
    this.scene.add(this.redLamp.target);

    // Laboratory workbench tabletop
    this.deskGeo = new THREE.PlaneGeometry(70, 70);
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

    // 1. Museum walnut & glass enclosure + botanical diorama
    this.enclosure = buildTerrariumEnclosure(initialState.engine);
    terrariumGroup.add(this.enclosure.group);

    // 2. Volumetric 3D soil & Marching Squares tunnel walls
    this.soilPainter = new SoilTexturePainter();

    this.backWallMat = new THREE.MeshStandardMaterial({
      map: this.soilPainter.backTexture,
      bumpMap: this.soilPainter.bumpTexture,
      bumpScale: 0.06,
      transparent: true,
      roughness: 0.96,
      metalness: 0.0,
    });
    this.backWallMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W - 0.08, WORLD_H - 0.08),
      this.backWallMat
    );
    this.backWallMesh.position.set(0, 0, -WORLD_D * 0.45);
    this.backWallMesh.receiveShadow = true;
    terrariumGroup.add(this.backWallMesh);

    this.wallEarthTex = this.createGranularWallTexture();
    this.tunnelWallMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.wallEarthTex,
      bumpMap: this.wallEarthTex,
      bumpScale: 0.08,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.16,
      side: THREE.DoubleSide,
    });
    this.tunnelWallMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.tunnelWallMat);
    this.tunnelWallMesh.receiveShadow = true;
    terrariumGroup.add(this.tunnelWallMesh);

    this.surfaceTerrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
    });
    this.surfaceTerrainMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.surfaceTerrainMat);
    this.surfaceTerrainMesh.receiveShadow = true;
    terrariumGroup.add(this.surfaceTerrainMesh);

    this.frontCutawayMat = new THREE.MeshStandardMaterial({
      map: this.soilPainter.frontTexture,
      bumpMap: this.soilPainter.bumpTexture,
      bumpScale: 0.075,
      transparent: true,
      alphaTest: 0.25,
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this.frontCutawayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W - 0.06, WORLD_H - 0.06),
      this.frontCutawayMat
    );
    this.frontCutawayMesh.position.set(0, 0, WORLD_D * 0.456);
    terrariumGroup.add(this.frontCutawayMesh);

    this.sideSoilMat = new THREE.MeshStandardMaterial({
      color: 0x8f643e,
      roughness: 0.95,
    });
    const soilBodyH = WORLD_H * (1 - 22 / GRID_H);
    this.sideCapGeo = new THREE.PlaneGeometry(WORLD_D * 0.91, soilBodyH);
    const leftSoilCap = new THREE.Mesh(this.sideCapGeo, this.sideSoilMat);
    leftSoilCap.rotation.y = -Math.PI / 2;
    leftSoilCap.position.set(-WORLD_W / 2 + 0.04, -WORLD_H / 2 + soilBodyH / 2, 0);
    const rightSoilCap = new THREE.Mesh(this.sideCapGeo, this.sideSoilMat);
    rightSoilCap.rotation.y = Math.PI / 2;
    rightSoilCap.position.set(WORLD_W / 2 - 0.04, -WORLD_H / 2 + soilBodyH / 2, 0);
    terrariumGroup.add(leftSoilCap, rightSoilCap);

    // 3. Scientific overlay plane (pheromones / moisture)
    const overlayCanvas = document.createElement('canvas');
    overlayCanvas.width = GRID_W;
    overlayCanvas.height = GRID_H;
    this.overlayCtx = overlayCanvas.getContext('2d')!;
    this.overlayImg = this.overlayCtx.createImageData(GRID_W, GRID_H);
    this.overlayTex = new THREE.CanvasTexture(overlayCanvas);
    this.overlayTex.minFilter = THREE.LinearFilter;
    this.overlayTex.magFilter = THREE.LinearFilter;

    this.overlayMat = new THREE.MeshBasicMaterial({
      map: this.overlayTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.overlayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W - 0.04, WORLD_H - 0.04),
      this.overlayMat
    );
    this.overlayMesh.position.set(0, 0, WORLD_D * 0.472);
    this.overlayMesh.visible = false;
    terrariumGroup.add(this.overlayMesh);

    this.interactPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W, WORLD_H),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.interactPlane.position.set(0, 0, WORLD_D * 0.46);
    terrariumGroup.add(this.interactPlane);

    this.reticleGeo = new THREE.RingGeometry(0.42, 0.47, 32);
    this.reticleMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthTest: false,
    });
    this.reticleMesh = new THREE.Mesh(this.reticleGeo, this.reticleMat);
    this.reticleMesh.visible = false;
    this.reticleMesh.renderOrder = 25;
    terrariumGroup.add(this.reticleMesh);

    // 4. Anatomical GPU-animated 3D ants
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

    // 5. Instanced brood
    this.broodGeo = new THREE.CapsuleGeometry(0.068, 0.12, 6, 10);
    this.broodGeo.rotateZ(Math.PI / 2);
    this.broodMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.36,
      clearcoat: 0.45,
    });
    this.broodInst = new THREE.InstancedMesh(this.broodGeo, this.broodMat, MAX_BROOD);
    terrariumGroup.add(this.broodInst);

    // 5b. Instanced organic waste / deceased ants for necrophoresis
    this.wasteGeo = new THREE.CapsuleGeometry(0.062, 0.13, 5, 8);
    this.wasteGeo.rotateZ(Math.PI / 2);
    this.wasteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.05,
    });
    this.wasteInst = new THREE.InstancedMesh(this.wasteGeo, this.wasteMat, MAX_WASTE);
    terrariumGroup.add(this.wasteInst);

    // 6. Instanced food drops
    this.foodGeo = new THREE.SphereGeometry(0.24, 14, 12);
    this.foodMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.14,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    this.foodInst = new THREE.InstancedMesh(this.foodGeo, this.foodMat, MAX_FOOD);
    terrariumGroup.add(this.foodInst);

    // 7. Instanced particles
    this.partGeo = new THREE.DodecahedronGeometry(0.11, 0);
    this.partMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
    });
    this.partInst = new THREE.InstancedMesh(this.partGeo, this.partMat, MAX_PARTICLES);
    terrariumGroup.add(this.partInst);

    // Ambient studio dust motes
    const moteCount = 45;
    const motePositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePositions[i * 3] = (Math.random() - 0.5) * (WORLD_W + 4);
      motePositions[i * 3 + 1] = (Math.random() - 0.5) * (WORLD_H + 3);
      motePositions[i * 3 + 2] = (Math.random() - 0.5) * 8 + 1.5;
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

    // Pointer & resize listeners
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);

    this.resizeObserver = new ResizeObserver(() => {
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
    this.state = { ...next };
  }

  public applyCameraPreset(preset: CameraPreset): void {
    if (this.state.previewMode) return;
    if (preset === 'diorama') {
      this.camGoalPos = new THREE.Vector3(4.6, 2.8, 16.2);
      this.camGoalTarget = new THREE.Vector3(0, -0.35, 0);
    } else if (preset === 'cutaway') {
      this.camGoalPos = new THREE.Vector3(0, 0.15, 16.4);
      this.camGoalTarget = new THREE.Vector3(0, -0.25, 0);
    } else if (preset === 'surface') {
      this.camGoalPos = new THREE.Vector3(2.4, 5.2, 8.8);
      this.camGoalTarget = new THREE.Vector3(0, 2.9, 0);
    } else if (preset === 'queen') {
      const qc = this.state.engine.chambers[0];
      const wp = qc ? gridToWorld(qc.x, qc.y, 0) : new THREE.Vector3(0, -2.2, 0);
      this.camGoalPos = new THREE.Vector3(wp.x + 0.6, wp.y + 0.4, 5.8);
      this.camGoalTarget = new THREE.Vector3(wp.x, wp.y, 0);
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
    this.controls.removeEventListener('start', this.onControlStart);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.controls.dispose();
    this.antRenderer.dispose();
    this.soilPainter.dispose();
    this.enclosure.dispose();
    this.tunnelWallMesh.geometry.dispose();
    this.tunnelWallMat.dispose();
    this.wallEarthTex.dispose();
    this.surfaceTerrainMesh.geometry.dispose();
    this.surfaceTerrainMat.dispose();
    this.frontCutawayMesh.geometry.dispose();
    this.frontCutawayMat.dispose();
    this.backWallMesh.geometry.dispose();
    this.backWallMat.dispose();
    this.sideCapGeo.dispose();
    this.sideSoilMat.dispose();
    this.overlayMesh.geometry.dispose();
    this.overlayMat.dispose();
    this.overlayTex.dispose();
    this.interactPlane.geometry.dispose();
    (this.interactPlane.material as THREE.Material).dispose();
    this.reticleGeo.dispose();
    this.reticleMat.dispose();
    this.selectRingGeo.dispose();
    this.selectRingMat.dispose();
    this.broodInst.dispose();
    this.broodGeo.dispose();
    this.broodMat.dispose();
    this.wasteInst.dispose();
    this.wasteGeo.dispose();
    this.wasteMat.dispose();
    this.foodInst.dispose();
    this.foodGeo.dispose();
    this.foodMat.dispose();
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

  private createGranularWallTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(256, 256);
    for (let i = 0; i < 256 * 256; i++) {
      const n1 = Math.sin(i * 12.9898) * 43758.5453;
      const n2 = Math.sin(i * 78.233 + 3.1) * 24634.6345;
      const f1 = n1 - Math.floor(n1);
      const f2 = n2 - Math.floor(n2);
      const lum = Math.round(188 + (f1 - 0.5) * 62 + (f2 > 0.94 ? 32 : f2 < 0.06 ? -36 : 0));
      const c = Math.max(90, Math.min(245, lum));
      img.data[i * 4] = c;
      img.data[i * 4 + 1] = Math.round(c * 0.96);
      img.data[i * 4 + 2] = Math.round(c * 0.9);
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1.8, 1.8);
    return tex;
  }

  private readonly onControlStart = (): void => {
    this.camGoalPos = null;
    this.camGoalTarget = null;
    if (this.state.cameraPreset === 'follow') {
      this.state.onExitFollow?.();
    }
  };

  private getHitPoint(
    clientX: number,
    clientY: number
  ): { gx: number; gy: number; wx: number; wy: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.interactPlane);
    if (hits.length > 0) {
      const pt = hits[0].point;
      const { gx, gy } = worldToGrid(pt.x, pt.y);
      return { gx, gy, wx: pt.x, wy: pt.y };
    }
    return null;
  }

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (this.state.previewMode) return;
    if (e.button !== 0 || e.shiftKey) return;

    const hit = this.getHitPoint(e.clientX, e.clientY);
    if (!hit) return;

    const { engine, activeTool, digBrush, foodKind, onInteract } = this.state;

    if (activeTool === 'dig') {
      this.controls.enabled = false;
      this.isCarving = true;
      this.soilRebuildImmediate = true;
      const rad = digBrush === 'chamber' ? 7.8 : 4.2;
      engine.carveAt(hit.gx, hit.gy, rad, true);
      onInteract?.();
    } else if (activeTool === 'feed') {
      engine.dropFoodAt(hit.gx, hit.gy, foodKind);
      onInteract?.();
    } else if (activeTool === 'mist') {
      this.soilRebuildImmediate = true;
      engine.mistAt(hit.gx);
      onInteract?.();
    } else if (activeTool === 'inspect') {
      const found = engine.selectAntNear(hit.gx, hit.gy);
      if (found) onInteract?.();
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (this.state.previewMode) return;
    const hit = this.getHitPoint(e.clientX, e.clientY);

    if (hit && this.state.activeTool !== 'inspect') {
      this.reticleMesh.visible = true;
      this.reticleMesh.position.set(hit.wx, hit.wy, WORLD_D * 0.478);
      if (this.state.activeTool === 'dig') {
        this.reticleMat.color.setHex(0xf59e0b);
        const s = this.state.digBrush === 'chamber' ? 1.55 : 0.85;
        this.reticleMesh.scale.setScalar(s);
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
      const rad = this.state.digBrush === 'chamber' ? 6.8 : 3.8;
      this.state.engine.carveAt(hit.gx, hit.gy, rad, false);
      this.state.onInteract?.();
    }
  };

  private readonly handlePointerUp = (): void => {
    if (this.isCarving) {
      this.isCarving = false;
      this.controls.enabled = true;
    }
  };

  private readonly handlePointerLeave = (): void => {
    this.reticleMesh.visible = false;
  };

  private rebuildSoilVisuals(eng: AntColonyEngine): void {
    const sub = SUBSTRATE_MAP[eng.substrateId];
    this.lastSubstrate = eng.substrateId;
    this.sideSoilMat.color.setHex(sub.strataColors[2]);
    this.enclosure.mossMat.color.setHex(sub.mossColor);

    this.soilPainter.paint(eng);
    eng.soilDirty = false;

    if (this.lastTerrainVersion !== eng.terrainVersion) {
      this.lastTerrainVersion = eng.terrainVersion;
      const nextWalls = buildVolumetricTunnelGeometry(eng);
      this.tunnelWallMesh.geometry.dispose();
      this.tunnelWallMesh.geometry = nextWalls;
    }

    if (eng.surfaceDirty || this.lastSurfaceDirty) {
      eng.surfaceDirty = false;
      this.lastSurfaceDirty = false;
      const nextSurf = buildSurfaceTerrainGeometry(eng);
      this.surfaceTerrainMesh.geometry.dispose();
      this.surfaceTerrainMesh.geometry = nextSurf;
      this.enclosure.updateSurfaceProps(eng);
    }
  }

  private paintScientificOverlay(eng: AntColonyEngine, mode: OverlayMode): void {
    const d = this.overlayImg.data;
    d.fill(0);
    if (mode === 'pheromones') {
      for (let i = 0; i < GRID_W * GRID_H; i++) {
        const fp = eng.foodPheromone[i];
        const hp = eng.homePheromone[i];
        const ap = eng.alarmPheromone[i];
        const bp = eng.broodPheromone[i];
        const maxV = Math.max(fp, hp, ap, bp);
        if (maxV > 0.025) {
          const p = i * 4;
          if (ap >= fp && ap >= hp && ap > 0.05) {
            d[p] = 244;
            d[p + 1] = 63;
            d[p + 2] = 94;
            d[p + 3] = Math.min(235, Math.floor(ap * 255));
          } else if (fp >= hp * 0.72) {
            d[p] = 245;
            d[p + 1] = 158;
            d[p + 2] = 11;
            d[p + 3] = Math.min(225, Math.floor(fp * 250));
          } else if (bp > hp) {
            d[p] = 168;
            d[p + 1] = 85;
            d[p + 2] = 247;
            d[p + 3] = Math.min(185, Math.floor(bp * 210));
          } else {
            d[p] = 56;
            d[p + 1] = 189;
            d[p + 2] = 248;
            d[p + 3] = Math.min(175, Math.floor(hp * 200));
          }
        }
      }
    } else if (mode === 'moisture') {
      for (let i = 0; i < GRID_W * GRID_H; i++) {
        if (eng.soil[i] < 0.45) continue;
        const m = eng.moisture[i];
        const p = i * 4;
        if (m < 0.5) {
          const t = Math.max(0, (m - 0.15) / 0.35);
          d[p] = Math.round(217 * (1 - t) + 34 * t);
          d[p + 1] = Math.round(119 * (1 - t) + 197 * t);
          d[p + 2] = Math.round(6 * (1 - t) + 94 * t);
        } else {
          const t = Math.min(1, (m - 0.5) / 0.45);
          d[p] = Math.round(34 * (1 - t) + 14 * t);
          d[p + 1] = Math.round(197 * (1 - t) + 165 * t);
          d[p + 2] = Math.round(94 * (1 - t) + 233 * t);
        }
        d[p + 3] = 120;
      }
    }
    this.overlayCtx.putImageData(this.overlayImg, 0, 0);
    this.overlayTex.needsUpdate = true;
  }

  private readonly animate = (now: number): void => {
    if (this.disposed) return;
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

    // 1. Step simulation
    eng.step(realDt, spd);

    // 2. Rebuild volumetric 3D soil & textures (~10 Hz throttle, immediate on user sculpting)
    const soilNeedsRebuild =
      eng.soilDirty ||
      this.lastSubstrate !== eng.substrateId ||
      this.lastTerrainVersion !== eng.terrainVersion;
    if (
      soilNeedsRebuild &&
      (this.soilRebuildImmediate ||
        this.lastSubstrate !== eng.substrateId ||
        this.isCarving ||
        now - this.lastSoilRebuildMs >= 100)
    ) {
      this.rebuildSoilVisuals(eng);
      this.lastSoilRebuildMs = now;
      this.soilRebuildImmediate = false;
    }

    // 3. Circadian daylight + Red-Spectrum Entomology Darkroom Lamp
    this.updateLighting(eng, isRed, realDt);

    // 4. Living 3D Fungus Garden for Atta cephalotes
    const spec = SPECIES_MAP[eng.speciesId];
    const fungusChamber = eng.chambers.find((c) => c.kind === 'fungus');
    if (spec.hasFungusGarden && fungusChamber) {
      this.enclosure.fungusGroup.visible = true;
      gridToWorldOut(fungusChamber.x, fungusChamber.y + 1.2, 0, this.posTmp);
      this.enclosure.fungusGroup.position.copy(this.posTmp);
      const fScale = 0.6 + (eng.fungusBiomassPct / 100) * 0.65;
      this.enclosure.fungusGroup.scale.setScalar(fScale);
    } else {
      this.enclosure.fungusGroup.visible = false;
    }

    // 5. Scientific Overlays
    this.overlayMesh.visible = ovMode !== 'none';
    if (ovMode !== 'none' && ++this.overlayFrame % 3 === 0) {
      this.paintScientificOverlay(eng, ovMode);
    }

    // 6. Anatomical GPU-Animated 3D Ants
    const { selectedPos, selectedScale } = this.antRenderer.update(eng);
    if (selectedPos && !isPrev) {
      this.selectRing.visible = true;
      this.selectRing.position.set(selectedPos.x, selectedPos.y, selectedPos.z + 0.14);
      const pulse = 1 + Math.sin(now * 0.007) * 0.09;
      this.selectRing.scale.setScalar(pulse * selectedScale);
    } else {
      this.selectRing.visible = false;
    }

    // 7. Smooth Camera Presets & Macro Follow-Cam
    if (!isPrev) {
      if (preset === 'follow' && selectedPos) {
        this.desiredPosTmp.set(selectedPos.x + 0.35, selectedPos.y + 0.3, selectedPos.z + 3.4);
        const lerpAlpha = Math.min(1, realDt * 4.5);
        this.controls.target.lerp(selectedPos, lerpAlpha);
        this.camera.position.lerp(this.desiredPosTmp, lerpAlpha);
      } else if (this.camGoalPos && this.camGoalTarget) {
        const lerpAlpha = Math.min(1, realDt * 5.2);
        this.camera.position.lerp(this.camGoalPos, lerpAlpha);
        this.controls.target.lerp(this.camGoalTarget, lerpAlpha);
        if (this.camera.position.distanceTo(this.camGoalPos) < 0.05) {
          this.camGoalPos = null;
          this.camGoalTarget = null;
        }
      }
    }

    // 8-10. Update instanced brood, food, and particles
    this.updateInstancedEntities(eng);

    // Gentle ambient dust mote float
    this.dustMotes.rotation.y = now * 0.00004;
    this.dustMotes.position.y = Math.sin(now * 0.0004) * 0.12;

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    // 11. Project 3D Chamber Labels (~10 Hz)
    if (!isPrev && showLabels && ++this.labelFrame % 6 === 0) {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      const pins: ProjectedChamberPin[] = eng.chambers.slice(0, 8).map((ch) => {
        gridToWorldOut(ch.x, ch.y - 2.6, 0.22, this.projVec).project(this.camera);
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
      Math.cos(sunAngle) * 12,
      Math.max(5, Math.sin(sunAngle) * 14 + 4),
      11
    );
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.88, 0.05, this.redBlend);
    this.bgCur.copy(this.bgNormal).lerp(this.bgRed, this.redBlend);
    (this.scene.background as THREE.Color).copy(this.bgCur);
    if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.color.copy(this.bgCur);

    this.sunLight.color.copy(this.sunNormalCol).lerp(this.sunRedCol, this.redBlend);
    this.sunLight.intensity = THREE.MathUtils.lerp(2.1 * daylight, 1.15, this.redBlend);
    this.hemiLight.color.copy(this.hemiSkyNormal).lerp(this.hemiSkyRed, this.redBlend);
    this.hemiLight.groundColor.copy(this.hemiGndNormal).lerp(this.hemiGndRed, this.redBlend);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.62 * daylight + 0.16, 0.42, this.redBlend);
    this.rimLight.intensity = THREE.MathUtils.lerp(0.6, 0.02, this.redBlend);
    this.cavityFill.color.setHex(this.redBlend > 0.35 ? 0xff2216 : 0xffdfb8);
    this.cavityFill.intensity = THREE.MathUtils.lerp(1.25, 3.8, this.redBlend);
    this.redLamp.intensity = this.redBlend * 38;
  }

  private updateInstancedEntities(eng: AntColonyEngine): void {
    const dummy = this.dummy;
    const colorTmp = this.colorTmp;
    const posTmp = this.posTmp;

    // Brood
    let bIdx = 0;
    for (let i = 0; i < eng.brood.length && bIdx < MAX_BROOD; i++) {
      const b = eng.brood[i];
      if (b.carriedByAntId !== null) continue;
      gridToWorldOut(b.x, b.y, b.z, posTmp);
      dummy.position.copy(posTmp);
      dummy.rotation.set(0.2, (b.id % 7) * 0.35, (b.id % 5) * 0.4);
      const s = b.stage === 'egg' ? 0.52 : b.stage === 'larva' ? 0.88 : 1.12;
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      this.broodInst.setMatrixAt(bIdx, dummy.matrix);
      colorTmp.setHex(
        b.stage === 'egg' ? 0xfefcf5 : b.stage === 'larva' ? 0xf3e8ce : 0xd5b586
      );
      this.broodInst.setColorAt(bIdx, colorTmp);
      bIdx++;
    }
    this.broodInst.count = bIdx;
    this.broodInst.instanceMatrix.needsUpdate = true;
    if (this.broodInst.instanceColor) this.broodInst.instanceColor.needsUpdate = true;

    // Waste / deceased ants (necrophoresis)
    let wIdx = 0;
    for (let i = 0; i < eng.wasteItems.length && wIdx < MAX_WASTE; i++) {
      const w = eng.wasteItems[i];
      if (w.carriedByAntId !== null) continue;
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

    // Food drops
    const fCount = Math.min(eng.foodDrops.length, MAX_FOOD);
    this.foodInst.count = fCount;
    for (let i = 0; i < fCount; i++) {
      const f = eng.foodDrops[i];
      gridToWorldOut(f.x, f.y, f.z, posTmp);
      const ratio = Math.max(0.38, f.amount / f.maxAmount);
      dummy.position.set(posTmp.x, posTmp.y + 0.05, posTmp.z);
      if (f.kind === 'leaf') {
        dummy.rotation.set(0.35, i * 1.1, 0.2);
        dummy.scale.set(ratio * 1.45, ratio * 0.25, ratio * 1.05);
        colorTmp.setHex(0x4ade80);
      } else if (f.kind === 'honeydew') {
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(ratio * 1.05, ratio * 0.68, ratio * 1.05);
        colorTmp.setHex(0xf59e0b);
      } else if (f.kind === 'seed') {
        dummy.rotation.set(0.2, i * 0.8, 0.4);
        dummy.scale.set(ratio * 0.95, ratio * 0.55, ratio * 0.65);
        colorTmp.setHex(0xd9a036);
      } else {
        dummy.rotation.set(0.1, i * 0.5, 0);
        dummy.scale.set(ratio * 1.1, ratio * 0.7, ratio * 0.85);
        colorTmp.setHex(0xd97362);
      }
      dummy.updateMatrix();
      this.foodInst.setMatrixAt(i, dummy.matrix);
      this.foodInst.setColorAt(i, colorTmp);
    }
    this.foodInst.instanceMatrix.needsUpdate = true;
    if (this.foodInst.instanceColor) this.foodInst.instanceColor.needsUpdate = true;

    // Particles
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
