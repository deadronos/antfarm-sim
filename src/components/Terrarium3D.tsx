import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { GRID_H, GRID_W, SPECIES_MAP, SUBSTRATE_MAP } from '../sim/config';
import { SimSpeed, ToolMode } from '../sim/types';

const WORLD_W = 15;
const WORLD_H = 10;
const WORLD_D = 3.2;
const MAX_ANTS = 200;
const MAX_BROOD = 60;
const MAX_FOOD = 60;
const MAX_PARTICLES = 180;

interface Terrarium3DProps {
  engine: AntColonyEngine;
  speed: SimSpeed;
  activeTool: ToolMode;
  showPheromones: boolean;
  previewMode?: boolean;
  cameraResetNonce?: number;
  cameraAnglePreset?: 'front' | 'iso';
  onInteract?: () => void;
}

function gridToWorld(gx: number, gy: number, gz = 0): THREE.Vector3 {
  const wx = (gx / GRID_W - 0.5) * WORLD_W;
  const wy = (0.5 - gy / GRID_H) * WORLD_H;
  const wz = gz * (WORLD_D * 0.72);
  return new THREE.Vector3(wx, wy, wz);
}

function worldToGrid(wx: number, wy: number): { gx: number; gy: number } {
  const gx = (wx / WORLD_W + 0.5) * GRID_W;
  const gy = (0.5 - wy / WORLD_H) * GRID_H;
  return { gx, gy };
}

function hexToRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function lerpColor(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

export const Terrarium3D: React.FC<Terrarium3DProps> = ({
  engine,
  speed,
  activeTool,
  showPheromones,
  previewMode = false,
  cameraResetNonce = 0,
  cameraAnglePreset = 'iso',
  onInteract,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  // Keep latest props in refs for animation loop & pointer handlers
  const propsRef = useRef({
    engine,
    speed,
    activeTool,
    showPheromones,
    previewMode,
    onInteract,
  });
  propsRef.current = {
    engine,
    speed,
    activeTool,
    showPheromones,
    previewMode,
    onInteract,
  };

  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  // Respond to camera reset / angle toggle
  useEffect(() => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    if (previewMode) {
      cam.position.set(4.5, 2.8, 16.2);
      ctrl.target.set(0, -0.3, 0);
    } else if (cameraAnglePreset === 'front') {
      cam.position.set(0, 0.4, 15.8);
      ctrl.target.set(0, -0.2, 0);
    } else {
      cam.position.set(4.8, 3.0, 15.6);
      ctrl.target.set(0, -0.2, 0);
    }
    ctrl.update();
  }, [cameraResetNonce, cameraAnglePreset, previewMode]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Scene setup
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(previewMode ? 0xf4f3f1 : 0xefeeec);

    const width = container.clientWidth || 960;
    const height = container.clientHeight || 600;

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
    if (previewMode) {
      camera.position.set(4.6, 2.8, 16.4);
    } else {
      camera.position.set(3.8, 2.2, 15.6);
    }
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.target.set(0, -0.2, 0);
    controls.minDistance = 8.5;
    controls.maxDistance = 26;
    controls.maxPolarAngle = Math.PI * 0.62;
    controls.minPolarAngle = Math.PI * 0.22;
    controls.enablePan = !previewMode;
    controls.autoRotate = previewMode;
    controls.autoRotateSpeed = 0.7;
    controlsRef.current = controls;

    // Lighting — warm laboratory daylight
    const ambientLight = new THREE.AmbientLight(0xfffaf2, 0.85);
    scene.add(ambientLight);

    const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0xc7b59d, 0.55);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff4df, 1.35);
    sunLight.position.set(8, 14, 12);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 1024;
    sunLight.shadow.mapSize.height = 1024;
    scene.add(sunLight);

    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.45);
    fillLight.position.set(-10, 4, 8);
    scene.add(fillLight);

    // Subtle studio floor shadow plane
    const deskGeo = new THREE.PlaneGeometry(50, 50);
    const deskMat = new THREE.ShadowMaterial({ opacity: 0.14 });
    const deskMesh = new THREE.Mesh(deskGeo, deskMat);
    deskMesh.rotation.x = -Math.PI / 2;
    deskMesh.position.y = -WORLD_H / 2 - 0.52;
    deskMesh.receiveShadow = true;
    scene.add(deskMesh);

    // Group for the whole terrarium
    const terrariumGroup = new THREE.Group();
    scene.add(terrariumGroup);

    // 1. Wooden lab plinth base
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0xd6c7b2,
      roughness: 0.72,
      metalness: 0.05,
    });
    const baseMesh = new THREE.Mesh(
      new THREE.BoxGeometry(WORLD_W + 0.6, 0.5, WORLD_D + 0.6),
      baseMat
    );
    baseMesh.position.set(0, -WORLD_H / 2 - 0.26, 0);
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    terrariumGroup.add(baseMesh);

    // Thin anodized lab rim around base
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x3f4352,
      roughness: 0.4,
      metalness: 0.55,
    });
    const bottomRim = new THREE.Mesh(
      new THREE.BoxGeometry(WORLD_W + 0.16, 0.12, WORLD_D + 0.16),
      rimMat
    );
    bottomRim.position.set(0, -WORLD_H / 2 + 0.02, 0);
    terrariumGroup.add(bottomRim);

    // 2. Soil Canvases (front cutaway + recessed back cavity + pheromone overlay)
    const soilTexW = GRID_W * 3;
    const soilTexH = GRID_H * 3;
    const frontCanvas = document.createElement('canvas');
    frontCanvas.width = soilTexW;
    frontCanvas.height = soilTexH;
    const frontCtx = frontCanvas.getContext('2d')!;
    const frontTexture = new THREE.CanvasTexture(frontCanvas);
    frontTexture.colorSpace = THREE.SRGBColorSpace;
    frontTexture.minFilter = THREE.LinearFilter;
    frontTexture.magFilter = THREE.LinearFilter;

    const backCanvas = document.createElement('canvas');
    backCanvas.width = soilTexW;
    backCanvas.height = soilTexH;
    const backCtx = backCanvas.getContext('2d')!;
    const backTexture = new THREE.CanvasTexture(backCanvas);
    backTexture.colorSpace = THREE.SRGBColorSpace;

    const pheroCanvas = document.createElement('canvas');
    pheroCanvas.width = GRID_W;
    pheroCanvas.height = GRID_H;
    const pheroCtx = pheroCanvas.getContext('2d')!;
    const pheroTexture = new THREE.CanvasTexture(pheroCanvas);
    pheroTexture.minFilter = THREE.LinearFilter;
    pheroTexture.magFilter = THREE.LinearFilter;

    // Precompute deterministic grain noise so soil texture stays crisp & stable across redraws
    const grainNoise = new Float32Array(GRID_W * GRID_H);
    const pebbleNoise = new Float32Array(GRID_W * GRID_H);
    for (let i = 0; i < GRID_W * GRID_H; i++) {
      grainNoise[i] = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      pebbleNoise[i] = (Math.sin(i * 78.233 + 1.7) * 24634.6345) % 1;
    }

    // Back recessed earth wall
    const backWallGeo = new THREE.PlaneGeometry(WORLD_W - 0.08, WORLD_H - 0.08);
    const backWallMat = new THREE.MeshStandardMaterial({
      map: backTexture,
      transparent: true,
      roughness: 0.95,
      metalness: 0.0,
    });
    const backWallMesh = new THREE.Mesh(backWallGeo, backWallMat);
    backWallMesh.position.set(0, 0, -WORLD_D * 0.44);
    terrariumGroup.add(backWallMesh);

    // Layered cutaway soil planes (front + two parallax depth slices for 3D tunnel thickness)
    const slicePositions = [WORLD_D * 0.44, WORLD_D * 0.24, -WORLD_D * 0.02];
    const sliceMaterials: THREE.MeshStandardMaterial[] = [];
    for (let s = 0; s < slicePositions.length; s++) {
      const mat = new THREE.MeshStandardMaterial({
        map: frontTexture,
        transparent: true,
        alphaTest: 0.15,
        roughness: 0.92,
        metalness: 0.0,
        side: THREE.DoubleSide,
        color: s === 0 ? 0xffffff : s === 1 ? 0xd9cfc5 : 0xb5a697,
      });
      sliceMaterials.push(mat);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_W - 0.06, WORLD_H - 0.06), mat);
      mesh.position.set(0, 0, slicePositions[s]);
      terrariumGroup.add(mesh);
    }

    // Side solid soil end-caps so rotating the terrarium shows solid layered dirt on left & right sides
    const sideSoilMat = new THREE.MeshStandardMaterial({
      color: 0xa67c52,
      roughness: 0.94,
    });
    const soilBodyHeight = WORLD_H * (1 - 14 / GRID_H);
    const leftSoilCap = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_D * 0.9, soilBodyHeight),
      sideSoilMat
    );
    leftSoilCap.rotation.y = -Math.PI / 2;
    leftSoilCap.position.set(-WORLD_W / 2 + 0.04, -WORLD_H / 2 + soilBodyHeight / 2, 0);
    terrariumGroup.add(leftSoilCap);

    const rightSoilCap = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_D * 0.9, soilBodyHeight),
      sideSoilMat
    );
    rightSoilCap.rotation.y = Math.PI / 2;
    rightSoilCap.position.set(WORLD_W / 2 - 0.04, -WORLD_H / 2 + soilBodyHeight / 2, 0);
    terrariumGroup.add(rightSoilCap);

    // Pheromone overlay plane
    const pheroMat = new THREE.MeshBasicMaterial({
      map: pheroTexture,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const pheroMesh = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_W - 0.04, WORLD_H - 0.04), pheroMat);
    pheroMesh.position.set(0, 0, WORLD_D * 0.465);
    pheroMesh.visible = false;
    terrariumGroup.add(pheroMesh);

    // Invisible raycast plane for smooth Dig / Feed / Inspect interaction
    const interactPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(WORLD_W, WORLD_H),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    interactPlane.position.set(0, 0, WORLD_D * 0.45);
    terrariumGroup.add(interactPlane);

    // 3. Surface Botanical Decor (Moss patches, sprouting ferns, smooth pebbles, fallen twig)
    const decorGroup = new THREE.Group();
    terrariumGroup.add(decorGroup);

    const mossMat = new THREE.MeshStandardMaterial({ color: 0x4d7c3f, roughness: 0.88 });
    const fernMat = new THREE.MeshStandardMaterial({
      color: 0x3f8f47,
      roughness: 0.65,
      side: THREE.DoubleSide,
    });
    const pebbleMat = new THREE.MeshStandardMaterial({ color: 0x9e988e, roughness: 0.8 });

    // Moss cushions along surface
    const mossPositions = [12, 22, 31, 44, 74, 86, 98, 108];
    for (const mx of mossPositions) {
      const sy = propsRef.current.engine.surfaceY[mx] ?? 14;
      const wp = gridToWorld(mx, sy, (Math.sin(mx) * 0.35));
      const cushion = new THREE.Mesh(new THREE.SphereGeometry(0.65 + (mx % 3) * 0.18, 12, 8), mossMat);
      cushion.scale.set(1.5, 0.35, 1.1);
      cushion.position.set(wp.x, wp.y + 0.05, wp.z);
      decorGroup.add(cushion);
    }

    // Sprouting ferns
    const fernXs = [18, 41, 82, 103];
    for (const fx of fernXs) {
      const sy = propsRef.current.engine.surfaceY[fx] ?? 14;
      const wp = gridToWorld(fx, sy, Math.cos(fx) * 0.25);
      const fernCluster = new THREE.Group();
      fernCluster.position.set(wp.x, wp.y + 0.06, wp.z);
      for (let f = 0; f < 5; f++) {
        const angle = (f / 5) * Math.PI * 2 + fx;
        const frond = new THREE.Mesh(new THREE.ConeGeometry(0.16, 1.15, 5), fernMat);
        frond.scale.set(1, 1, 0.25);
        frond.position.set(Math.cos(angle) * 0.26, 0.45, Math.sin(angle) * 0.2);
        frond.rotation.z = -Math.cos(angle) * 0.55;
        frond.rotation.x = Math.sin(angle) * 0.45;
        fernCluster.add(frond);
      }
      decorGroup.add(fernCluster);
    }

    // Surface pebbles
    const pebbleXs = [27, 51, 68, 92];
    for (const px of pebbleXs) {
      const sy = propsRef.current.engine.surfaceY[px] ?? 14;
      const wp = gridToWorld(px, sy, (px % 2 === 0 ? 0.22 : -0.22));
      const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 1), pebbleMat);
      stone.scale.set(1.3, 0.65, 1.0);
      stone.position.set(wp.x, wp.y + 0.06, wp.z);
      decorGroup.add(stone);
    }

    // Fungus garden mesh (shown only for Atta cephalotes)
    const fungusGroup = new THREE.Group();
    const fungusMat = new THREE.MeshStandardMaterial({ color: 0xe6e0c8, roughness: 0.95 });
    for (let i = 0; i < 9; i++) {
      const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22 + (i % 3) * 0.06, 1), fungusMat);
      puff.position.set((i - 4) * 0.14, ((i * 7) % 3 - 1) * 0.1, ((i * 11) % 3 - 1) * 0.15);
      fungusGroup.add(puff);
    }
    terrariumGroup.add(fungusGroup);

    // 4. Glass Terrarium Walls & Crisp Scientific Frame
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.11,
      roughness: 0.08,
      metalness: 0.05,
      reflectivity: 0.85,
      depthWrite: false,
    });
    const glassBoxGeo = new THREE.BoxGeometry(WORLD_W, WORLD_H, WORLD_D);
    const glassMesh = new THREE.Mesh(glassBoxGeo, glassMat);
    terrariumGroup.add(glassMesh);

    const edgesGeo = new THREE.EdgesGeometry(glassBoxGeo);
    const edgesMat = new THREE.LineBasicMaterial({ color: 0x747686, transparent: true, opacity: 0.55 });
    const glassWireframe = new THREE.LineSegments(edgesGeo, edgesMat);
    terrariumGroup.add(glassWireframe);

    // 5. Instanced 3D Ants (Head, Thorax, Gaster, Carried Item)
    const antMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.45, metalness: 0.15 });
    const headGeo = new THREE.SphereGeometry(0.11, 8, 6);
    const thoraxGeo = new THREE.SphereGeometry(0.095, 8, 6);
    thoraxGeo.scale(1.3, 0.85, 0.85);
    const gasterGeo = new THREE.SphereGeometry(0.145, 8, 6);
    gasterGeo.scale(1.35, 0.95, 0.95);
    const carryGeo = new THREE.SphereGeometry(0.085, 7, 6);
    const carryMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 });

    const headInst = new THREE.InstancedMesh(headGeo, antMat, MAX_ANTS);
    const thoraxInst = new THREE.InstancedMesh(thoraxGeo, antMat, MAX_ANTS);
    const gasterInst = new THREE.InstancedMesh(gasterGeo, antMat, MAX_ANTS);
    const carryInst = new THREE.InstancedMesh(carryGeo, carryMat, MAX_ANTS);
    terrariumGroup.add(headInst, thoraxInst, gasterInst, carryInst);

    // Selected Ant 3D Tracking Ring
    const selectRingGeo = new THREE.RingGeometry(0.32, 0.4, 24);
    const selectRingMat = new THREE.MeshBasicMaterial({
      color: 0x0037b0,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    const selectRing = new THREE.Mesh(selectRingGeo, selectRingMat);
    selectRing.renderOrder = 20;
    terrariumGroup.add(selectRing);

    // 6. Instanced Brood (eggs / larvae / pupae)
    const broodGeo = new THREE.SphereGeometry(0.11, 8, 6);
    broodGeo.scale(1.5, 0.85, 0.85);
    const broodMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    const broodInst = new THREE.InstancedMesh(broodGeo, broodMat, MAX_BROOD);
    terrariumGroup.add(broodInst);

    // 7. Instanced Food Drops
    const foodGeo = new THREE.SphereGeometry(0.24, 12, 10);
    const foodMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.22,
      metalness: 0.05,
    });
    const foodInst = new THREE.InstancedMesh(foodGeo, foodMat, MAX_FOOD);
    terrariumGroup.add(foodInst);

    // 8. Instanced Soil & Mist Particles
    const partGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
    const partMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const partInst = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
    terrariumGroup.add(partInst);

    // Helper: redraw soil canvases when soil changes or substrate changes
    let lastSubstrate = '';
    const redrawSoilTextures = (eng: AntColonyEngine) => {
      const sub = SUBSTRATE_MAP[eng.substrateId];
      lastSubstrate = eng.substrateId;
      sideSoilMat.color.setHex(sub.strataColors[1]);
      mossMat.color.setHex(sub.mossColor);

      const strata = sub.strataColors.map(hexToRgb);
      const cavityRgb = hexToRgb(sub.cavityColor);
      const pebbleRgb = hexToRgb(sub.pebbleColor);

      const fImg = frontCtx.createImageData(soilTexW, soilTexH);
      const bImg = backCtx.createImageData(soilTexW, soilTexH);
      const fd = fImg.data;
      const bd = bImg.data;

      for (let gy = 0; gy < GRID_H; gy++) {
        const depthNorm = Math.max(0, (gy - 14) / (GRID_H - 14));
        const stratumPos = depthNorm * (strata.length - 1);
        const sIdx = Math.min(strata.length - 2, Math.floor(stratumPos));
        const sFrac = stratumPos - sIdx;
        const baseRgb = lerpColor(strata[sIdx], strata[sIdx + 1], sFrac);

        for (let gx = 0; gx < GRID_W; gx++) {
          const idx = gy * GRID_W + gx;
          const isSolid = eng.soil[idx] === 1;
          const surfY = eng.surfaceY[gx];
          const isBelowSurface = gy >= Math.floor(surfY);

          const grain = (Math.abs(grainNoise[idx]) - 0.5) * 22;
          const isPebble = Math.abs(pebbleNoise[idx]) > 0.965 && gy > surfY + 4;

          // Edge darkening around carved tunnels for 3D cutaway depth
          let nearAir = false;
          if (isSolid && gx > 1 && gx < GRID_W - 2 && gy > 1 && gy < GRID_H - 2) {
            if (
              eng.soil[idx - 1] === 0 ||
              eng.soil[idx + 1] === 0 ||
              eng.soil[idx - GRID_W] === 0 ||
              eng.soil[idx + GRID_W] === 0
            ) {
              nearAir = true;
            }
          }

          let fr = baseRgb[0] + grain;
          let fg = baseRgb[1] + grain;
          let fb = baseRgb[2] + grain;
          if (isPebble) {
            fr = pebbleRgb[0];
            fg = pebbleRgb[1];
            fb = pebbleRgb[2];
          } else if (gy <= Math.floor(surfY) + 1 && isSolid) {
            // Thin organic topsoil rim
            fr *= 0.76;
            fg *= 0.82;
            fb *= 0.68;
          } else if (nearAir) {
            fr *= 0.72;
            fg *= 0.7;
            fb *= 0.68;
          }

          const br = cavityRgb[0] + grain * 0.55;
          const bg = cavityRgb[1] + grain * 0.55;
          const bb = cavityRgb[2] + grain * 0.55;

          // Fill 3x3 block in texture
          for (let py = 0; py < 3; py++) {
            const ty = gy * 3 + py;
            for (let px = 0; px < 3; px++) {
              const tx = gx * 3 + px;
              const pOff = (ty * soilTexW + tx) * 4;

              if (isSolid) {
                fd[pOff] = Math.max(0, Math.min(255, fr));
                fd[pOff + 1] = Math.max(0, Math.min(255, fg));
                fd[pOff + 2] = Math.max(0, Math.min(255, fb));
                fd[pOff + 3] = 255;
              } else {
                fd[pOff + 3] = 0;
              }

              if (isBelowSurface) {
                bd[pOff] = Math.max(0, Math.min(255, br));
                bd[pOff + 1] = Math.max(0, Math.min(255, bg));
                bd[pOff + 2] = Math.max(0, Math.min(255, bb));
                bd[pOff + 3] = 255;
              } else {
                bd[pOff + 3] = 0;
              }
            }
          }
        }
      }

      frontCtx.putImageData(fImg, 0, 0);
      backCtx.putImageData(bImg, 0, 0);
      frontTexture.needsUpdate = true;
      backTexture.needsUpdate = true;
      eng.soilDirty = false;
    };

    const redrawPheromones = (eng: AntColonyEngine) => {
      const img = pheroCtx.createImageData(GRID_W, GRID_H);
      const d = img.data;
      for (let i = 0; i < GRID_W * GRID_H; i++) {
        const fp = eng.foodPheromone[i];
        const hp = eng.homePheromone[i];
        if (fp > 0.02 || hp > 0.02) {
          const p = i * 4;
          if (fp >= hp * 0.8) {
            // Amber foraging scent
            d[p] = 202;
            d[p + 1] = 138;
            d[p + 2] = 4;
            d[p + 3] = Math.min(220, Math.floor(fp * 240));
          } else {
            // Cobalt home/exploration scent
            d[p] = 29;
            d[p + 1] = 78;
            d[p + 2] = 216;
            d[p + 3] = Math.min(185, Math.floor(hp * 200));
          }
        }
      }
      pheroCtx.putImageData(img, 0, 0);
      pheroTexture.needsUpdate = true;
    };

    // Pointer interaction for Dig / Feed / Inspect
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let isCarving = false;

    const getGridHit = (clientX: number, clientY: number): { gx: number; gy: number } | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(interactPlane);
      if (hits.length > 0) {
        return worldToGrid(hits[0].point.x, hits[0].point.y);
      }
      return null;
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (propsRef.current.previewMode) return;
      if (e.button !== 0 || e.shiftKey) return; // Right-click / shift-drag orbits freely

      const hit = getGridHit(e.clientX, e.clientY);
      if (!hit) return;

      const { engine: eng, activeTool: tool, onInteract: cb } = propsRef.current;

      if (tool === 'dig') {
        controls.enabled = false;
        isCarving = true;
        eng.carveAt(hit.gx, hit.gy, 4.3, true);
        cb?.();
      } else if (tool === 'feed') {
        eng.dropFoodAt(hit.gx, hit.gy, 'honeydew');
        cb?.();
      } else if (tool === 'inspect') {
        const found = eng.selectAntNear(hit.gx, hit.gy);
        if (found) cb?.();
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isCarving || propsRef.current.previewMode) return;
      const hit = getGridHit(e.clientX, e.clientY);
      if (hit) {
        propsRef.current.engine.carveAt(hit.gx, hit.gy, 3.6, false);
        propsRef.current.onInteract?.();
      }
    };

    const handlePointerUp = () => {
      if (isCarving) {
        isCarving = false;
        controls.enabled = true;
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);

    // Resize observer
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

    // Reusable transform helpers
    const dummy = new THREE.Object3D();
    const colorTmp = new THREE.Color();
    let lastTime = performance.now();
    let rafId = 0;
    let pheroFrame = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const realDt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const { engine: eng, speed: spd, showPheromones: showPhero } = propsRef.current;

      // Step simulation
      eng.step(realDt, spd);

      // Update soil texture if dirty or substrate changed
      if (eng.soilDirty || lastSubstrate !== eng.substrateId) {
        redrawSoilTextures(eng);
      }

      // Update species material & fungus garden visibility
      const spec = SPECIES_MAP[eng.speciesId];
      antMat.color.setHex(spec.antColor);
      const fungusChamber = eng.chambers.find((c) => c.kind === 'fungus');
      if (spec.hasFungusGarden && fungusChamber) {
        fungusGroup.visible = true;
        const fp = gridToWorld(fungusChamber.x, fungusChamber.y + 1, 0);
        fungusGroup.position.copy(fp);
      } else {
        fungusGroup.visible = false;
      }

      // Daylight cycle subtle sun movement
      const sunAngle = ((eng.timeOfDayHours - 6) / 12) * Math.PI;
      sunLight.position.set(
        Math.cos(sunAngle) * 12,
        Math.max(4, Math.sin(sunAngle) * 14 + 4),
        11
      );

      // Pheromone overlay
      pheroMesh.visible = showPhero;
      if (showPhero && ++pheroFrame % 3 === 0) {
        redrawPheromones(eng);
      }

      // Update Instanced Ants
      const antCount = Math.min(eng.ants.length, MAX_ANTS);
      headInst.count = antCount;
      thoraxInst.count = antCount;
      gasterInst.count = antCount;
      carryInst.count = antCount;

      let selectedFound = false;

      for (let i = 0; i < antCount; i++) {
        const ant = eng.ants[i];
        const scale =
          ant.caste === 'queen'
            ? spec.queenScale
            : ant.caste === 'major'
              ? spec.majorScale
              : spec.minorScale;
        const wp = gridToWorld(ant.x, ant.y, ant.z);
        const worldAngle = -ant.angle; // invert Y for Three.js up-axis
        const bob = Math.sin(ant.legPhase) * 0.015;

        const dirX = Math.cos(worldAngle);
        const dirY = Math.sin(worldAngle);

        // Thorax (center)
        dummy.position.set(wp.x, wp.y + bob, wp.z);
        dummy.rotation.set(0, 0, worldAngle);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        thoraxInst.setMatrixAt(i, dummy.matrix);

        // Head (front)
        dummy.position.set(wp.x + dirX * 0.17 * scale, wp.y + dirY * 0.17 * scale + bob, wp.z);
        dummy.scale.setScalar(scale * (ant.caste === 'major' ? 1.18 : 1.0));
        dummy.updateMatrix();
        headInst.setMatrixAt(i, dummy.matrix);

        // Gaster (rear)
        dummy.position.set(wp.x - dirX * 0.21 * scale, wp.y - dirY * 0.21 * scale + bob, wp.z);
        dummy.scale.setScalar(scale * (ant.caste === 'queen' ? 1.25 : 1.0));
        dummy.updateMatrix();
        gasterInst.setMatrixAt(i, dummy.matrix);

        // Carried item
        if (ant.carrying !== 'none') {
          dummy.position.set(wp.x + dirX * 0.29 * scale, wp.y + dirY * 0.29 * scale + bob, wp.z);
          dummy.scale.setScalar(scale * 0.95);
          dummy.updateMatrix();
          carryInst.setMatrixAt(i, dummy.matrix);
          if (ant.carrying === 'honeydew') colorTmp.setHex(0xca8a04);
          else if (ant.carrying === 'seed') colorTmp.setHex(0xeab308);
          else colorTmp.setHex(SUBSTRATE_MAP[eng.substrateId].strataColors[1]);
          carryInst.setColorAt(i, colorTmp);
        } else {
          dummy.scale.setScalar(0.0001);
          dummy.updateMatrix();
          carryInst.setMatrixAt(i, dummy.matrix);
        }

        if (!propsRef.current.previewMode && ant.id === eng.selectedAntId) {
          selectedFound = true;
          selectRing.position.set(wp.x, wp.y, wp.z + 0.12);
          const pulse = 1 + Math.sin(now * 0.006) * 0.08;
          selectRing.scale.setScalar(pulse * scale);
        }
      }

      headInst.instanceMatrix.needsUpdate = true;
      thoraxInst.instanceMatrix.needsUpdate = true;
      gasterInst.instanceMatrix.needsUpdate = true;
      carryInst.instanceMatrix.needsUpdate = true;
      if (carryInst.instanceColor) carryInst.instanceColor.needsUpdate = true;
      selectRing.visible = selectedFound && !propsRef.current.previewMode;

      // Update Brood
      const broodCount = Math.min(eng.brood.length, MAX_BROOD);
      broodInst.count = broodCount;
      for (let i = 0; i < broodCount; i++) {
        const b = eng.brood[i];
        const wp = gridToWorld(b.x, b.y, b.z);
        dummy.position.set(wp.x, wp.y, wp.z);
        dummy.rotation.set(0, 0, (b.id % 5) * 0.4);
        const s = b.stage === 'egg' ? 0.55 : b.stage === 'larva' ? 0.85 : 1.05;
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        broodInst.setMatrixAt(i, dummy.matrix);
        colorTmp.setHex(
          b.stage === 'egg' ? 0xfafaf9 : b.stage === 'larva' ? 0xf5ecd7 : 0xd6b889
        );
        broodInst.setColorAt(i, colorTmp);
      }
      broodInst.instanceMatrix.needsUpdate = true;
      if (broodInst.instanceColor) broodInst.instanceColor.needsUpdate = true;

      // Update Food Drops
      const foodCount = Math.min(eng.foodDrops.length, MAX_FOOD);
      foodInst.count = foodCount;
      for (let i = 0; i < foodCount; i++) {
        const f = eng.foodDrops[i];
        const wp = gridToWorld(f.x, f.y, f.z);
        const ratio = Math.max(0.35, f.amount / f.maxAmount);
        dummy.position.set(wp.x, wp.y + 0.05, wp.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(ratio, ratio * 0.72, ratio);
        dummy.updateMatrix();
        foodInst.setMatrixAt(i, dummy.matrix);
        colorTmp.setHex(
          f.kind === 'honeydew' ? 0xca8a04 : f.kind === 'seed' ? 0xd9c28c : 0xb45309
        );
        foodInst.setColorAt(i, colorTmp);
      }
      foodInst.instanceMatrix.needsUpdate = true;
      if (foodInst.instanceColor) foodInst.instanceColor.needsUpdate = true;

      // Update Soil + Mist Particles
      let pCount = 0;
      for (let i = 0; i < eng.soilParticles.length && pCount < MAX_PARTICLES; i++) {
        const p = eng.soilParticles[i];
        const wp = gridToWorld(p.x, p.y, p.z);
        const fade = 1 - p.life / p.maxLife;
        dummy.position.copy(wp);
        dummy.rotation.set(p.life * 6, p.life * 4, 0);
        dummy.scale.setScalar(p.size * fade * 2.2);
        dummy.updateMatrix();
        partInst.setMatrixAt(pCount, dummy.matrix);
        colorTmp.setHex(p.color);
        partInst.setColorAt(pCount, colorTmp);
        pCount++;
      }
      for (let i = 0; i < eng.mistParticles.length && pCount < MAX_PARTICLES; i++) {
        const m = eng.mistParticles[i];
        const wp = gridToWorld(m.x, m.y, m.z);
        const fade = 1 - m.life / m.maxLife;
        dummy.position.copy(wp);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(0.55 * fade);
        dummy.updateMatrix();
        partInst.setMatrixAt(pCount, dummy.matrix);
        colorTmp.setHex(0x93c5fd);
        partInst.setColorAt(pCount, colorTmp);
        pCount++;
      }
      partInst.count = pCount;
      partInst.instanceMatrix.needsUpdate = true;
      if (partInst.instanceColor) partInst.instanceColor.needsUpdate = true;

      controls.update();
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [previewMode]);

  const cursorClass = previewMode
    ? 'cursor-grab'
    : activeTool === 'dig'
      ? 'cursor-crosshair'
      : activeTool === 'feed'
        ? 'cursor-cell'
        : 'cursor-pointer';

  return (
    <div
      ref={containerRef}
      className={`w-full h-full select-none ${cursorClass}`}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
};
