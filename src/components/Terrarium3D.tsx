import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { AntInstancedRenderer } from '../scene/antInstancedRenderer';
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
} from '../scene/marchingSquaresSoil';
import { buildTerrariumEnclosure } from '../scene/terrariumProps';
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

const MAX_BROOD = 64;
const MAX_FOOD = 64;
const MAX_PARTICLES = 240;

interface ProjectedChamberPin {
  id: string;
  name: string;
  depthCm: number;
  x: number;
  y: number;
  visible: boolean;
}

interface Terrarium3DProps {
  engine: AntColonyEngine;
  speed: SimSpeed;
  activeTool: ToolMode;
  digBrush: DigBrushSize;
  foodKind: FoodKind;
  overlayMode: OverlayMode;
  redLightMode: boolean;
  showChamberLabels: boolean;
  cameraPreset: CameraPreset;
  cameraPresetNonce: number;
  previewMode?: boolean;
  onInteract?: () => void;
  onExitFollow?: () => void;
}

export const Terrarium3D: React.FC<Terrarium3DProps> = ({
  engine,
  speed,
  activeTool,
  digBrush,
  foodKind,
  overlayMode,
  redLightMode,
  showChamberLabels,
  cameraPreset,
  cameraPresetNonce,
  previewMode = false,
  onInteract,
  onExitFollow,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [chamberPins, setChamberPins] = useState<ProjectedChamberPin[]>([]);

  const propsRef = useRef({
    engine,
    speed,
    activeTool,
    digBrush,
    foodKind,
    overlayMode,
    redLightMode,
    showChamberLabels,
    cameraPreset,
    previewMode,
    onInteract,
    onExitFollow,
  });
  useEffect(() => {
    propsRef.current = {
      engine,
      speed,
      activeTool,
      digBrush,
      foodKind,
      overlayMode,
      redLightMode,
      showChamberLabels,
      cameraPreset,
      previewMode,
      onInteract,
      onExitFollow,
    };
  });

  // Smooth camera transition targets
  const camGoalPos = useRef<THREE.Vector3 | null>(null);
  const camGoalTarget = useRef<THREE.Vector3 | null>(null);

  useEffect(() => {
    if (previewMode) return;
    if (cameraPreset === 'diorama') {
      camGoalPos.current = new THREE.Vector3(4.6, 2.8, 16.2);
      camGoalTarget.current = new THREE.Vector3(0, -0.35, 0);
    } else if (cameraPreset === 'cutaway') {
      camGoalPos.current = new THREE.Vector3(0, 0.15, 16.4);
      camGoalTarget.current = new THREE.Vector3(0, -0.25, 0);
    } else if (cameraPreset === 'surface') {
      camGoalPos.current = new THREE.Vector3(2.4, 5.2, 8.8);
      camGoalTarget.current = new THREE.Vector3(0, 2.9, 0);
    } else if (cameraPreset === 'queen') {
      const qc = engine.chambers[0];
      const wp = qc ? gridToWorld(qc.x, qc.y, 0) : new THREE.Vector3(0, -2.2, 0);
      camGoalPos.current = new THREE.Vector3(wp.x + 0.6, wp.y + 0.4, 5.8);
      camGoalTarget.current = new THREE.Vector3(wp.x, wp.y, 0);
    } else if (cameraPreset === 'follow') {
      camGoalPos.current = null;
      camGoalTarget.current = null;
    }
  }, [cameraPreset, cameraPresetNonce, previewMode, engine]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(previewMode ? 0x16181c : 0x111317);
    scene.fog = new THREE.FogExp2(previewMode ? 0x16181c : 0x111317, 0.014);

    const width = container.clientWidth || 960;
    const height = container.clientHeight || 600;

    const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 120);
    camera.position.set(previewMode ? 4.4 : 4.2, previewMode ? 2.6 : 2.5, previewMode ? 16.2 : 16.0);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    container.appendChild(renderer.domElement);

    // Procedural Studio IBL Environment (gives glass, brass, honeydew, and ant chitin crisp highlights!)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.target.set(0, -0.3, 0);
    controls.minDistance = 2.6;
    controls.maxDistance = 26;
    controls.maxPolarAngle = Math.PI * 0.64;
    controls.minPolarAngle = Math.PI * 0.18;
    controls.enablePan = !previewMode;
    controls.autoRotate = previewMode;
    controls.autoRotateSpeed = 0.65;

    // Cancel camera lerp or macro follow if user manually drags orbit controls
    const onControlStart = () => {
      camGoalPos.current = null;
      camGoalTarget.current = null;
      if (propsRef.current.cameraPreset === 'follow') {
        propsRef.current.onExitFollow?.();
      }
    };
    controls.addEventListener('start', onControlStart);

    // --- LIGHTING RIG (Studio Daylight + Entomology Red Observation Lamp) ---
    const hemiLight = new THREE.HemisphereLight(0xf6f4ee, 0x3b2d22, 0.68);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff1d6, 2.05);
    sunLight.position.set(8, 13, 12);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 38;
    sunLight.shadow.camera.left = -12;
    sunLight.shadow.camera.right = 12;
    sunLight.shadow.camera.top = 10;
    sunLight.shadow.camera.bottom = -10;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0xc2d8ff, 0.65);
    rimLight.position.set(-11, 5, 6);
    scene.add(rimLight);

    const cavityFill = new THREE.PointLight(0xffdfb8, 1.35, 22, 1.4);
    cavityFill.position.set(0, 0.5, 5.2);
    scene.add(cavityFill);

    // Red-spectrum entomology observation lamp (enabled in Red Lab Light mode!)
    const redLamp = new THREE.SpotLight(0xff261b, 0, 28, Math.PI * 0.42, 0.55, 1.2);
    redLamp.position.set(0, 4.5, 9.5);
    scene.add(redLamp);
    scene.add(redLamp.target);

    // Subtle dark slate laboratory workbench tabletop receiving real shadows
    const deskGeo = new THREE.PlaneGeometry(70, 70);
    const deskMat = new THREE.MeshStandardMaterial({
      color: 0x161920,
      roughness: 0.78,
      metalness: 0.12,
    });
    const deskMesh = new THREE.Mesh(deskGeo, deskMat);
    deskMesh.rotation.x = -Math.PI / 2;
    deskMesh.position.y = -WORLD_H / 2 - 0.88;
    deskMesh.receiveShadow = true;
    scene.add(deskMesh);

    const terrariumGroup = new THREE.Group();
    scene.add(terrariumGroup);

    // --- 1. MUSEUM WALNUT & GLASS ENCLOSURE + BOTANICAL DIORAMA ---
    const enclosure = buildTerrariumEnclosure(propsRef.current.engine);
    terrariumGroup.add(enclosure.group);

    // --- 2. VOLUMETRIC 3D SOIL & MARCHING SQUARES TUNNEL WALLS ---
    const soilPainter = new SoilTexturePainter();

    // Recessed subterranean back earth wall
    const backWallMat = new THREE.MeshStandardMaterial({
      map: soilPainter.backTexture,
      bumpMap: soilPainter.bumpTexture,
      bumpScale: 0.06,
      transparent: true,
      roughness: 0.96,
      metalness: 0.0,
    });
    const backWallMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W - 0.08, WORLD_H - 0.08),
      backWallMat
    );
    backWallMesh.position.set(0, 0, -WORLD_D * 0.45);
    backWallMesh.receiveShadow = true;
    terrariumGroup.add(backWallMesh);

    // True 3D extruded earthen tunnel & chamber walls (Marching Squares!)
    // Procedural tiling granular earth albedo + bump texture so interior cave walls look like damp soil!
    const wallTexCanvas = document.createElement('canvas');
    wallTexCanvas.width = 256;
    wallTexCanvas.height = 256;
    const wtCtx = wallTexCanvas.getContext('2d')!;
    const wtImg = wtCtx.createImageData(256, 256);
    for (let i = 0; i < 256 * 256; i++) {
      const n1 = Math.sin(i * 12.9898) * 43758.5453;
      const n2 = Math.sin(i * 78.233 + 3.1) * 24634.6345;
      const f1 = n1 - Math.floor(n1);
      const f2 = n2 - Math.floor(n2);
      const lum = Math.round(188 + (f1 - 0.5) * 62 + (f2 > 0.94 ? 32 : f2 < 0.06 ? -36 : 0));
      const c = Math.max(90, Math.min(245, lum));
      wtImg.data[i * 4] = c;
      wtImg.data[i * 4 + 1] = Math.round(c * 0.96);
      wtImg.data[i * 4 + 2] = Math.round(c * 0.9);
      wtImg.data[i * 4 + 3] = 255;
    }
    wtCtx.putImageData(wtImg, 0, 0);
    const wallEarthTex = new THREE.CanvasTexture(wallTexCanvas);
    wallEarthTex.wrapS = THREE.RepeatWrapping;
    wallEarthTex.wrapT = THREE.RepeatWrapping;
    wallEarthTex.repeat.set(1.8, 1.8);

    const tunnelWallMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: wallEarthTex,
      bumpMap: wallEarthTex,
      bumpScale: 0.08,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.16,
      side: THREE.DoubleSide,
    });
    const tunnelWallMesh = new THREE.Mesh(new THREE.BufferGeometry(), tunnelWallMat);
    tunnelWallMesh.receiveShadow = true;
    terrariumGroup.add(tunnelWallMesh);

    // True 3D undulating top-surface terrain mesh (with growing anthill mound!)
    const surfaceTerrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
    });
    const surfaceTerrainMesh = new THREE.Mesh(new THREE.BufferGeometry(), surfaceTerrainMat);
    surfaceTerrainMesh.receiveShadow = true;
    terrariumGroup.add(surfaceTerrainMesh);

    // Glass-pressed front stratified cutaway soil face with PBR bump map
    const frontCutawayMat = new THREE.MeshStandardMaterial({
      map: soilPainter.frontTexture,
      bumpMap: soilPainter.bumpTexture,
      bumpScale: 0.075,
      transparent: true,
      alphaTest: 0.25,
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const frontCutawayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W - 0.06, WORLD_H - 0.06),
      frontCutawayMat
    );
    frontCutawayMesh.position.set(0, 0, WORLD_D * 0.456);
    terrariumGroup.add(frontCutawayMesh);

    // Solid side soil end-caps so orbiting left/right shows rich continuous dirt
    const sideSoilMat = new THREE.MeshStandardMaterial({
      color: 0x8f643e,
      roughness: 0.95,
    });
    const soilBodyH = WORLD_H * (1 - 22 / GRID_H);
    const sideCapGeo = new THREE.PlaneGeometry(WORLD_D * 0.91, soilBodyH);
    const leftSoilCap = new THREE.Mesh(sideCapGeo, sideSoilMat);
    leftSoilCap.rotation.y = -Math.PI / 2;
    leftSoilCap.position.set(-WORLD_W / 2 + 0.04, -WORLD_H / 2 + soilBodyH / 2, 0);
    const rightSoilCap = new THREE.Mesh(sideCapGeo, sideSoilMat);
    rightSoilCap.rotation.y = Math.PI / 2;
    rightSoilCap.position.set(WORLD_W / 2 - 0.04, -WORLD_H / 2 + soilBodyH / 2, 0);
    terrariumGroup.add(leftSoilCap, rightSoilCap);

    // --- 3. SCIENTIFIC OVERLAY PLANE (Pheromone Trails / Moisture Heatmap) ---
    const overlayCanvas = document.createElement('canvas');
    overlayCanvas.width = GRID_W;
    overlayCanvas.height = GRID_H;
    const overlayCtx = overlayCanvas.getContext('2d')!;
    const overlayImg = overlayCtx.createImageData(GRID_W, GRID_H);
    const overlayTex = new THREE.CanvasTexture(overlayCanvas);
    overlayTex.minFilter = THREE.LinearFilter;
    overlayTex.magFilter = THREE.LinearFilter;

    const overlayMat = new THREE.MeshBasicMaterial({
      map: overlayTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const overlayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W - 0.04, WORLD_H - 0.04),
      overlayMat
    );
    overlayMesh.position.set(0, 0, WORLD_D * 0.472);
    overlayMesh.visible = false;
    terrariumGroup.add(overlayMesh);

    // Invisible raycast plane for Dig / Feed / Mist / Inspect interaction
    const interactPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W, WORLD_H),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    interactPlane.position.set(0, 0, WORLD_D * 0.46);
    terrariumGroup.add(interactPlane);

    // 3D Interactive Brush Reticle Ring on the glass cutaway plane
    const reticleGeo = new THREE.RingGeometry(0.42, 0.47, 32);
    const reticleMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthTest: false,
    });
    const reticleMesh = new THREE.Mesh(reticleGeo, reticleMat);
    reticleMesh.visible = false;
    reticleMesh.renderOrder = 25;
    terrariumGroup.add(reticleMesh);

    // --- 4. ANATOMICAL GPU-ANIMATED 3D ANTS (GLB InstancedMesh) ---
    const antRenderer = new AntInstancedRenderer();
    terrariumGroup.add(antRenderer.group);

    // Selected Ant 3D Tracking Reticle
    const selectRingGeo = new THREE.RingGeometry(0.36, 0.42, 32);
    const selectRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    const selectRing = new THREE.Mesh(selectRingGeo, selectRingMat);
    selectRing.renderOrder = 22;
    terrariumGroup.add(selectRing);

    // --- 5. INSTANCED BROOD (Eggs / Segmented Larvae / Silken Pupae) ---
    const broodGeo = new THREE.CapsuleGeometry(0.068, 0.12, 6, 10);
    broodGeo.rotateZ(Math.PI / 2);
    const broodMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.36,
      clearcoat: 0.45,
    });
    const broodInst = new THREE.InstancedMesh(broodGeo, broodMat, MAX_BROOD);
    terrariumGroup.add(broodInst);

    // --- 6. INSTANCED FOOD DROPS (Glistening Honeydew, Seeds, Protein, Leaf Cuttings) ---
    const foodGeo = new THREE.SphereGeometry(0.24, 14, 12);
    const foodMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.14,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    const foodInst = new THREE.InstancedMesh(foodGeo, foodMat, MAX_FOOD);
    terrariumGroup.add(foodInst);

    // --- 7. INSTANCED PARTICLES (Soil Clods, Mist Droplets, Trophallaxis Nectar Glints) ---
    const partGeo = new THREE.DodecahedronGeometry(0.11, 0);
    const partMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
    });
    const partInst = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
    terrariumGroup.add(partInst);

    // Subtle floating studio dust motes for atmospheric macro depth
    const moteCount = 45;
    const motePositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePositions[i * 3] = (Math.random() - 0.5) * (WORLD_W + 4);
      motePositions[i * 3 + 1] = (Math.random() - 0.5) * (WORLD_H + 3);
      motePositions[i * 3 + 2] = (Math.random() - 0.5) * 8 + 1.5;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    const moteMat = new THREE.PointsMaterial({
      color: 0xfef3c7,
      size: 0.055,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    const dustMotes = new THREE.Points(moteGeo, moteMat);
    scene.add(dustMotes);

    // --- HELPER: Rebuild 3D soil textures & Marching Squares geometry ---
    let lastSubstrate = '';
    let lastTerrainVersion = -1;
    let lastSurfaceDirty = true;

    const rebuildSoilVisuals = (eng: AntColonyEngine) => {
      const sub = SUBSTRATE_MAP[eng.substrateId];
      lastSubstrate = eng.substrateId;
      sideSoilMat.color.setHex(sub.strataColors[2]);
      enclosure.mossMat.color.setHex(sub.mossColor);

      soilPainter.paint(eng);
      eng.soilDirty = false;

      if (lastTerrainVersion !== eng.terrainVersion) {
        lastTerrainVersion = eng.terrainVersion;
        const nextWalls = buildVolumetricTunnelGeometry(eng);
        tunnelWallMesh.geometry.dispose();
        tunnelWallMesh.geometry = nextWalls;
      }

      if (eng.surfaceDirty || lastSurfaceDirty) {
        eng.surfaceDirty = false;
        lastSurfaceDirty = false;
        const nextSurf = buildSurfaceTerrainGeometry(eng);
        surfaceTerrainMesh.geometry.dispose();
        surfaceTerrainMesh.geometry = nextSurf;
        enclosure.updateSurfaceProps(eng);
      }
    };

    const paintScientificOverlay = (eng: AntColonyEngine, mode: OverlayMode) => {
      const d = overlayImg.data;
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
              // Crimson alarm pheromone
              d[p] = 244;
              d[p + 1] = 63;
              d[p + 2] = 94;
              d[p + 3] = Math.min(235, Math.floor(ap * 255));
            } else if (fp >= hp * 0.72) {
              // Glowing amber foraging trail
              d[p] = 245;
              d[p + 1] = 158;
              d[p + 2] = 11;
              d[p + 3] = Math.min(225, Math.floor(fp * 250));
            } else if (bp > hp) {
              // Violet brood care pheromone
              d[p] = 168;
              d[p + 1] = 85;
              d[p + 2] = 247;
              d[p + 3] = Math.min(185, Math.floor(bp * 210));
            } else {
              // Cyan-cobalt home navigation scent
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
          const m = eng.moisture[i]; // 0.15 .. 0.98
          const p = i * 4;
          // False-color hygrometer ramp: dry amber -> optimal emerald -> wet cyan-blue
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
      overlayCtx.putImageData(overlayImg, 0, 0);
      overlayTex.needsUpdate = true;
    };

    // --- POINTER INTERACTION (Dig / Feed / Mist / Inspect) ---
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let isCarving = false;
    let lastSoilRebuildMs = -Infinity;
    let soilRebuildImmediate = true;

    const getHitPoint = (
      clientX: number,
      clientY: number
    ): { gx: number; gy: number; wx: number; wy: number } | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(interactPlane);
      if (hits.length > 0) {
        const pt = hits[0].point;
        const { gx, gy } = worldToGrid(pt.x, pt.y);
        return { gx, gy, wx: pt.x, wy: pt.y };
      }
      return null;
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (propsRef.current.previewMode) return;
      if (e.button !== 0 || e.shiftKey) return;

      const hit = getHitPoint(e.clientX, e.clientY);
      if (!hit) return;

      const {
        engine: eng,
        activeTool: tool,
        digBrush: brush,
        foodKind: fKind,
        onInteract: cb,
      } = propsRef.current;

      if (tool === 'dig') {
        controls.enabled = false;
        isCarving = true;
        soilRebuildImmediate = true;
        const rad = brush === 'chamber' ? 7.8 : 4.2;
        eng.carveAt(hit.gx, hit.gy, rad, true);
        cb?.();
      } else if (tool === 'feed') {
        eng.dropFoodAt(hit.gx, hit.gy, fKind);
        cb?.();
      } else if (tool === 'mist') {
        soilRebuildImmediate = true;
        eng.mistAt(hit.gx);
        cb?.();
      } else if (tool === 'inspect') {
        const found = eng.selectAntNear(hit.gx, hit.gy);
        if (found) cb?.();
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (propsRef.current.previewMode) return;
      const hit = getHitPoint(e.clientX, e.clientY);

      if (hit && propsRef.current.activeTool !== 'inspect') {
        reticleMesh.visible = true;
        reticleMesh.position.set(hit.wx, hit.wy, WORLD_D * 0.478);
        if (propsRef.current.activeTool === 'dig') {
          reticleMat.color.setHex(0xf59e0b);
          const s = propsRef.current.digBrush === 'chamber' ? 1.55 : 0.85;
          reticleMesh.scale.setScalar(s);
        } else if (propsRef.current.activeTool === 'feed') {
          reticleMat.color.setHex(
            propsRef.current.foodKind === 'leaf'
              ? 0x4ade80
              : propsRef.current.foodKind === 'protein'
                ? 0xfb7185
                : 0xfbbf24
          );
          reticleMesh.scale.setScalar(0.7);
        } else {
          reticleMat.color.setHex(0x38bdf8);
          reticleMesh.scale.setScalar(1.35);
        }
      } else {
        reticleMesh.visible = false;
      }

      if (isCarving && hit) {
        soilRebuildImmediate = true;
        const rad = propsRef.current.digBrush === 'chamber' ? 6.8 : 3.8;
        propsRef.current.engine.carveAt(hit.gx, hit.gy, rad, false);
        propsRef.current.onInteract?.();
      }
    };

    const handlePointerUp = () => {
      if (isCarving) {
        isCarving = false;
        controls.enabled = true;
      }
    };

    const handlePointerLeave = () => {
      reticleMesh.visible = false;
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerleave', handlePointerLeave);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    // --- MAIN ANIMATION LOOP ---
    const dummy = new THREE.Object3D();
    const colorTmp = new THREE.Color();
    const posTmp = new THREE.Vector3();
    const desiredPosTmp = new THREE.Vector3();
    const projVec = new THREE.Vector3();
    let lastTime = performance.now();
    let rafId = 0;
    let overlayFrame = 0;
    let labelFrame = 0;
    let redBlend = 0;
    const bgNormal = new THREE.Color(previewMode ? 0x16181c : 0x111317);
    const bgRed = new THREE.Color(0x140405);
    const bgCur = bgNormal.clone();
    const sunNormalCol = new THREE.Color(0xfff1d6);
    const sunRedCol = new THREE.Color(0xff281c);
    const hemiSkyNormal = new THREE.Color(0xf6f4ee);
    const hemiSkyRed = new THREE.Color(0x7a1210);
    const hemiGndNormal = new THREE.Color(0x3b2d22);
    const hemiGndRed = new THREE.Color(0x1f0505);

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const realDt = Math.max(0, Math.min((now - lastTime) / 1000, 0.045));
      lastTime = now;

      const {
        engine: eng,
        speed: spd,
        overlayMode: ovMode,
        redLightMode: isRed,
        showChamberLabels: showLabels,
        cameraPreset: preset,
        previewMode: isPrev,
      } = propsRef.current;

      // 1. Step simulation
      eng.step(realDt, spd);

      // 2. Rebuild volumetric 3D soil & textures when modified (~10 Hz throttle, immediate on user sculpting)
      const soilNeedsRebuild =
        eng.soilDirty || lastSubstrate !== eng.substrateId || lastTerrainVersion !== eng.terrainVersion;
      if (
        soilNeedsRebuild &&
        (soilRebuildImmediate ||
          lastSubstrate !== eng.substrateId ||
          isCarving ||
          now - lastSoilRebuildMs >= 100)
      ) {
        rebuildSoilVisuals(eng);
        lastSoilRebuildMs = now;
        soilRebuildImmediate = false;
      }

      // 3. Circadian daylight + authentic Red-Spectrum Entomology Darkroom Lamp
      redBlend += ((isRed ? 1 : 0) - redBlend) * Math.min(1, realDt * 6);
      const sunAngle = ((eng.timeOfDayHours - 6) / 12) * Math.PI;
      const daylight = Math.max(0.28, Math.sin(sunAngle) * 0.72 + 0.45);
      sunLight.position.set(
        Math.cos(sunAngle) * 12,
        Math.max(5, Math.sin(sunAngle) * 14 + 4),
        11
      );
      // Key fix: dim RoomEnvironment IBL in Red Lab mode so white IBL doesn't wash out crimson lighting!
      scene.environmentIntensity = THREE.MathUtils.lerp(0.88, 0.05, redBlend);
      bgCur.copy(bgNormal).lerp(bgRed, redBlend);
      (scene.background as THREE.Color).copy(bgCur);
      if (scene.fog instanceof THREE.FogExp2) scene.fog.color.copy(bgCur);

      sunLight.color.copy(sunNormalCol).lerp(sunRedCol, redBlend);
      sunLight.intensity = THREE.MathUtils.lerp(2.1 * daylight, 1.15, redBlend);
      hemiLight.color.copy(hemiSkyNormal).lerp(hemiSkyRed, redBlend);
      hemiLight.groundColor.copy(hemiGndNormal).lerp(hemiGndRed, redBlend);
      hemiLight.intensity = THREE.MathUtils.lerp(0.62 * daylight + 0.16, 0.42, redBlend);
      rimLight.intensity = THREE.MathUtils.lerp(0.6, 0.02, redBlend);
      cavityFill.color.setHex(redBlend > 0.35 ? 0xff2216 : 0xffdfb8);
      cavityFill.intensity = THREE.MathUtils.lerp(1.25, 3.8, redBlend);
      redLamp.intensity = redBlend * 38;

      // 4. Living 3D Fungus Garden for Atta cephalotes
      const spec = SPECIES_MAP[eng.speciesId];
      const fungusChamber = eng.chambers.find((c) => c.kind === 'fungus');
      if (spec.hasFungusGarden && fungusChamber) {
        enclosure.fungusGroup.visible = true;
        gridToWorldOut(fungusChamber.x, fungusChamber.y + 1.2, 0, posTmp);
        enclosure.fungusGroup.position.copy(posTmp);
        const fScale = 0.6 + (eng.fungusBiomassPct / 100) * 0.65;
        enclosure.fungusGroup.scale.setScalar(fScale);
      } else {
        enclosure.fungusGroup.visible = false;
      }

      // 5. Scientific Overlays (Pheromones / Moisture Heatmap)
      overlayMesh.visible = ovMode !== 'none';
      if (ovMode !== 'none' && ++overlayFrame % 3 === 0) {
        paintScientificOverlay(eng, ovMode);
      }

      // 6. Update Anatomical GPU-Animated 3D Ants
      const { selectedPos, selectedScale } = antRenderer.update(eng);
      if (selectedPos && !isPrev) {
        selectRing.visible = true;
        selectRing.position.set(selectedPos.x, selectedPos.y, selectedPos.z + 0.14);
        const pulse = 1 + Math.sin(now * 0.007) * 0.09;
        selectRing.scale.setScalar(pulse * selectedScale);
      } else {
        selectRing.visible = false;
      }

      // 7. Smooth Camera Presets & Macro Follow-Cam!
      if (!isPrev) {
        if (preset === 'follow' && selectedPos) {
          const desiredTarget = selectedPos;
          desiredPosTmp.set(
            selectedPos.x + 0.35,
            selectedPos.y + 0.3,
            selectedPos.z + 3.4
          );
          const lerpAlpha = Math.min(1, realDt * 4.5);
          controls.target.lerp(desiredTarget, lerpAlpha);
          camera.position.lerp(desiredPosTmp, lerpAlpha);
        } else if (camGoalPos.current && camGoalTarget.current) {
          const lerpAlpha = Math.min(1, realDt * 5.2);
          camera.position.lerp(camGoalPos.current, lerpAlpha);
          controls.target.lerp(camGoalTarget.current, lerpAlpha);
          if (camera.position.distanceTo(camGoalPos.current) < 0.05) {
            camGoalPos.current = null;
            camGoalTarget.current = null;
          }
        }
      }

      // 8. Update Instanced Brood (eggs, larvae, pupae)
      let bIdx = 0;
      for (let i = 0; i < eng.brood.length && bIdx < MAX_BROOD; i++) {
        const b = eng.brood[i];
        if (b.carriedByAntId !== null) continue; // rendered in carrying ant's mandibles!
        gridToWorldOut(b.x, b.y, b.z, posTmp);
        dummy.position.copy(posTmp);
        dummy.rotation.set(0.2, (b.id % 7) * 0.35, (b.id % 5) * 0.4);
        const s = b.stage === 'egg' ? 0.52 : b.stage === 'larva' ? 0.88 : 1.12;
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        broodInst.setMatrixAt(bIdx, dummy.matrix);
        colorTmp.setHex(
          b.stage === 'egg' ? 0xfefcf5 : b.stage === 'larva' ? 0xf3e8ce : 0xd5b586
        );
        broodInst.setColorAt(bIdx, colorTmp);
        bIdx++;
      }
      broodInst.count = bIdx;
      broodInst.instanceMatrix.needsUpdate = true;
      if (broodInst.instanceColor) broodInst.instanceColor.needsUpdate = true;

      // 9. Update Instanced Food Drops
      const fCount = Math.min(eng.foodDrops.length, MAX_FOOD);
      foodInst.count = fCount;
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
        foodInst.setMatrixAt(i, dummy.matrix);
        foodInst.setColorAt(i, colorTmp);
      }
      foodInst.instanceMatrix.needsUpdate = true;
      if (foodInst.instanceColor) foodInst.instanceColor.needsUpdate = true;

      // 10. Update Instanced Soil Clods / Mist / Trophallaxis Particles
      const pCount = Math.min(eng.particles.length, MAX_PARTICLES);
      partInst.count = pCount;
      for (let i = 0; i < pCount; i++) {
        const p = eng.particles[i];
        gridToWorldOut(p.x, p.y, p.z, posTmp);
        const fade = Math.max(0.05, 1 - p.life / p.maxLife);
        dummy.position.copy(posTmp);
        dummy.rotation.set(p.life * 6, p.life * 4, 0);
        dummy.scale.setScalar(p.size * fade * 2.2);
        dummy.updateMatrix();
        partInst.setMatrixAt(i, dummy.matrix);
        colorTmp.setHex(p.color);
        partInst.setColorAt(i, colorTmp);
      }
      partInst.instanceMatrix.needsUpdate = true;
      if (partInst.instanceColor) partInst.instanceColor.needsUpdate = true;

      // Gentle ambient dust mote float
      dustMotes.rotation.y = now * 0.00004;
      dustMotes.position.y = Math.sin(now * 0.0004) * 0.12;

      controls.update();
      renderer.render(scene, camera);

      // 11. Project 3D Chamber Labels cleanly every 6 frames (~10Hz)
      if (!isPrev && showLabels && ++labelFrame % 6 === 0) {
        const w = container.clientWidth;
        const h = container.clientHeight;
        const pins: ProjectedChamberPin[] = eng.chambers.slice(0, 8).map((ch) => {
          gridToWorldOut(ch.x, ch.y - 2.6, 0.22, projVec).project(camera);
          const visible = projVec.z < 1 && projVec.x > -0.94 && projVec.x < 0.94 && projVec.y > -0.9 && projVec.y < 0.9;
          return {
            id: ch.id,
            name: ch.name,
            depthCm: ch.depthCm,
            x: (projVec.x * 0.5 + 0.5) * w,
            y: (-projVec.y * 0.5 + 0.5) * h,
            visible,
          };
        });
        setChamberPins(pins);
      } else if ((!showLabels || isPrev) && labelFrame !== -1) {
        labelFrame = -1;
        setChamberPins([]);
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      controls.dispose();
      antRenderer.dispose();
      soilPainter.dispose();
      enclosure.dispose();
      tunnelWallMesh.geometry.dispose();
      tunnelWallMat.dispose();
      wallEarthTex.dispose();
      surfaceTerrainMesh.geometry.dispose();
      surfaceTerrainMat.dispose();
      frontCutawayMesh.geometry.dispose();
      frontCutawayMat.dispose();
      backWallMesh.geometry.dispose();
      backWallMat.dispose();
      sideCapGeo.dispose();
      sideSoilMat.dispose();
      overlayMesh.geometry.dispose();
      overlayMat.dispose();
      overlayTex.dispose();
      interactPlane.geometry.dispose();
      (interactPlane.material as THREE.Material).dispose();
      reticleGeo.dispose();
      reticleMat.dispose();
      selectRingGeo.dispose();
      selectRingMat.dispose();
      broodInst.dispose();
      broodGeo.dispose();
      broodMat.dispose();
      foodInst.dispose();
      foodGeo.dispose();
      foodMat.dispose();
      partInst.dispose();
      partGeo.dispose();
      partMat.dispose();
      moteGeo.dispose();
      moteMat.dispose();
      deskGeo.dispose();
      deskMat.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [previewMode]);

  return (
    <div ref={containerRef} className="w-full h-full relative select-none overflow-hidden">
      {/* Subtle darkroom crimson rim vignette when Red Lab Lamp is active */}
      {!previewMode && redLightMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 shadow-[inset_0_0_95px_rgba(220,38,38,0.32)] transition-opacity duration-300"
        />
      )}
      {/* 3D-Projected Chamber Micro-Pins */}
      {!previewMode && showChamberLabels && chamberPins.length > 0 && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
          {chamberPins.map(
            (pin) =>
              pin.visible && (
                <div
                  key={pin.id}
                  style={{
                    transform: `translate3d(${pin.x}px, ${pin.y}px, 0) translate(-50%, -100%)`,
                  }}
                  className="absolute top-0 left-0 px-2 py-0.5 rounded bg-obsidian-950/75 backdrop-blur-md border border-white/15 flex items-center gap-1.5 shadow-lg"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400/90" />
                  <span className="font-label text-[11px] text-stone-100 whitespace-nowrap">
                    {pin.name}
                  </span>
                  <span className="font-mono text-[10px] text-stone-400 tabular-nums">
                    -{pin.depthCm.toFixed(0)}cm
                  </span>
                </div>
              )
          )}
        </div>
      )}
    </div>
  );
};
