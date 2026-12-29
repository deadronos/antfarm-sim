import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { SURFACE_BASE_Y } from '../sim/config';
import { gridToWorldOut, WORLD_D, WORLD_H, WORLD_W } from './marchingSquaresSoil';

export interface TerrariumEnclosure {
  group: THREE.Group;
  mossMat: THREE.MeshStandardMaterial;
  fungusGroup: THREE.Group;
  glassMat: THREE.MeshPhysicalMaterial;
  updateSurfaceProps: (engine: AntColonyEngine) => void;
  dispose: () => void;
}

/**
 * Builds the museum-grade laboratory formicarium enclosure:
 * - Beveled American walnut plinth base with rubber studio feet & satin brass nameplate
 * - Brushed bronze/slate anodized aluminum corner posts & ventilated top rim
 * - Physical glass enclosure with authentic emerald soda-lime glass edge strips
 * - Etched depth measurement scale (0 cm .. -25 cm) on right glass edge
 * - Botanical surface diorama using sculpted GLB models (fern_frond, driftwood, quartz_rock)
 * - Living porous 3D Leucoagaricus fungus sponge for Atta cephalotes
 */
export function buildTerrariumEnclosure(engine: AntColonyEngine): TerrariumEnclosure {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  let disposed = false;
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };
  const disposeGltfScene = (root: THREE.Object3D, keepGeo?: THREE.BufferGeometry | null) => {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry && mesh.geometry !== keepGeo) {
        mesh.geometry.dispose();
      }
      if (Array.isArray(mesh.material)) {
        for (const m of mesh.material) m.dispose();
      } else if (mesh.material) {
        mesh.material.dispose();
      }
    });
  };

  // --- 1. WALNUT LABORATORY PLINTH BASE ---
  // Procedural subtle walnut wood-grain canvas texture
  const woodCanvas = document.createElement('canvas');
  woodCanvas.width = 512;
  woodCanvas.height = 128;
  const wCtx = woodCanvas.getContext('2d')!;
  const wGrad = wCtx.createLinearGradient(0, 0, 512, 0);
  wGrad.addColorStop(0, '#3a271b');
  wGrad.addColorStop(0.5, '#4c3424');
  wGrad.addColorStop(1, '#362318');
  wCtx.fillStyle = wGrad;
  wCtx.fillRect(0, 0, 512, 128);
  for (let y = 0; y < 128; y += 2) {
    wCtx.strokeStyle = `rgba(24, 14, 8, ${0.12 + Math.sin(y * 0.35) * 0.08})`;
    wCtx.beginPath();
    wCtx.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) {
      wCtx.lineTo(x, y + Math.sin(x * 0.02 + y * 0.1) * 2.2);
    }
    wCtx.stroke();
  }
  const woodTex = track(new THREE.CanvasTexture(woodCanvas));
  woodTex.colorSpace = THREE.SRGBColorSpace;
  woodTex.wrapS = THREE.RepeatWrapping;
  woodTex.wrapT = THREE.RepeatWrapping;

  const walnutMat = track(
    new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.56,
      metalness: 0.04,
    })
  );

  const plinthH = 0.68;
  const plinth = new THREE.Mesh(
    track(new THREE.BoxGeometry(WORLD_W + 0.9, plinthH, WORLD_D + 0.9)),
    walnutMat
  );
  plinth.position.set(0, -WORLD_H / 2 - plinthH / 2 - 0.04, 0);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // Subtle stepped lower molding trim
  const lowerPlinth = new THREE.Mesh(
    track(new THREE.BoxGeometry(WORLD_W + 1.12, 0.16, WORLD_D + 1.12)),
    walnutMat
  );
  lowerPlinth.position.set(0, -WORLD_H / 2 - plinthH - 0.1, 0);
  lowerPlinth.castShadow = true;
  lowerPlinth.receiveShadow = true;
  group.add(lowerPlinth);

  // Satin brushed brass accent bar + engraved specimen nameplate on plinth front
  const brassMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xc5a265,
      roughness: 0.3,
      metalness: 0.85,
    })
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x262930,
      roughness: 0.38,
      metalness: 0.72,
    })
  );

  const brassPlaque = new THREE.Mesh(track(new THREE.BoxGeometry(2.6, 0.24, 0.04)), brassMat);
  brassPlaque.position.set(0, -WORLD_H / 2 - plinthH * 0.48, WORLD_D / 2 + 0.46);
  group.add(brassPlaque);

  // Anodized slate aluminum tank channel frame (bottom, top rim, and 4 slim corner mullions)
  const frameBottom = new THREE.Mesh(
    track(new THREE.BoxGeometry(WORLD_W + 0.22, 0.14, WORLD_D + 0.22)),
    darkMetalMat
  );
  frameBottom.position.set(0, -WORLD_H / 2 + 0.02, 0);
  group.add(frameBottom);

  const postGeo = track(new THREE.BoxGeometry(0.11, WORLD_H + 0.16, 0.11));
  const cornerCoords: Array<[number, number]> = [
    [-WORLD_W / 2 - 0.02, -WORLD_D / 2 - 0.02],
    [WORLD_W / 2 + 0.02, -WORLD_D / 2 - 0.02],
    [-WORLD_W / 2 - 0.02, WORLD_D / 2 + 0.02],
    [WORLD_W / 2 + 0.02, WORLD_D / 2 + 0.02],
  ];
  for (const [cx, cz] of cornerCoords) {
    const post = new THREE.Mesh(postGeo, darkMetalMat);
    post.position.set(cx, 0.04, cz);
    post.castShadow = true;
    group.add(post);

    // Tiny brass corner cap screw accents
    const cap = new THREE.Mesh(track(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 10)), brassMat);
    cap.position.set(cx, WORLD_H / 2 + 0.14, cz);
    group.add(cap);
  }

  // Open top rim bars (4 slim perimeter rails so the tank breathes visually from above!)
  const topRailFB = track(new THREE.BoxGeometry(WORLD_W + 0.18, 0.12, 0.12));
  const topRailLR = track(new THREE.BoxGeometry(0.12, 0.12, WORLD_D + 0.18));
  const topFront = new THREE.Mesh(topRailFB, darkMetalMat);
  topFront.position.set(0, WORLD_H / 2 + 0.06, WORLD_D / 2 + 0.02);
  const topBack = new THREE.Mesh(topRailFB, darkMetalMat);
  topBack.position.set(0, WORLD_H / 2 + 0.06, -WORLD_D / 2 - 0.02);
  const topLeft = new THREE.Mesh(topRailLR, darkMetalMat);
  topLeft.position.set(-WORLD_W / 2 - 0.02, WORLD_H / 2 + 0.06, 0);
  const topRight = new THREE.Mesh(topRailLR, darkMetalMat);
  topRight.position.set(WORLD_W / 2 + 0.02, WORLD_H / 2 + 0.06, 0);
  group.add(topFront, topBack, topLeft, topRight);

  // Brass thermometer/hygrometer probe mounted cleanly inside upper right corner
  const probeRod = new THREE.Mesh(track(new THREE.CylinderGeometry(0.028, 0.028, 1.85, 8)), brassMat);
  probeRod.position.set(WORLD_W / 2 - 0.45, WORLD_H / 2 - 0.85, -WORLD_D * 0.25);
  group.add(probeRod);
  const probeTip = new THREE.Mesh(track(new THREE.CylinderGeometry(0.048, 0.042, 0.28, 10)), darkMetalMat);
  probeTip.position.set(WORLD_W / 2 - 0.45, WORLD_H / 2 - 1.8, -WORLD_D * 0.25);
  group.add(probeTip);

  // --- 2. PHYSICAL GLASS ENCLOSURE & EMERALD SODA-LIME GLASS EDGE STRIPS ---
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xeef9f6,
      transparent: true,
      opacity: 0.085,
      roughness: 0.05,
      metalness: 0.02,
      reflectivity: 0.95,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      depthWrite: false,
    })
  );

  // Front and back panes
  const fbGlassGeo = track(new THREE.PlaneGeometry(WORLD_W, WORLD_H));
  const frontGlass = new THREE.Mesh(fbGlassGeo, glassMat);
  frontGlass.position.set(0, 0, WORLD_D / 2 + 0.01);
  const backGlass = new THREE.Mesh(fbGlassGeo, glassMat);
  backGlass.position.set(0, 0, -WORLD_D / 2 - 0.01);
  backGlass.rotation.y = Math.PI;
  group.add(frontGlass, backGlass);

  // Side panes
  const lrGlassGeo = track(new THREE.PlaneGeometry(WORLD_D, WORLD_H));
  const leftGlass = new THREE.Mesh(lrGlassGeo, glassMat);
  leftGlass.position.set(-WORLD_W / 2 - 0.01, 0, 0);
  leftGlass.rotation.y = -Math.PI / 2;
  const rightGlass = new THREE.Mesh(lrGlassGeo, glassMat);
  rightGlass.position.set(WORLD_W / 2 + 0.01, 0, 0);
  rightGlass.rotation.y = Math.PI / 2;
  group.add(leftGlass, rightGlass);

  // Authentic faint emerald-teal soda-lime glass thickness edge strips
  const glassEdgeMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x7dd3c0,
      transparent: true,
      opacity: 0.32,
    })
  );
  const topGlassEdge = new THREE.Mesh(track(new THREE.BoxGeometry(WORLD_W, 0.035, 0.04)), glassEdgeMat);
  topGlassEdge.position.set(0, WORLD_H / 2 - 0.01, WORLD_D / 2);
  group.add(topGlassEdge);

  // Etched scientific depth ruler ticks on the right front glass edge (0 cm to -25 cm)
  const rulerCanvas = document.createElement('canvas');
  rulerCanvas.width = 128;
  rulerCanvas.height = 512;
  const rCtx = rulerCanvas.getContext('2d')!;
  rCtx.strokeStyle = 'rgba(220, 235, 240, 0.55)';
  rCtx.fillStyle = 'rgba(220, 235, 240, 0.68)';
  rCtx.font = '600 18px "Fira Code", monospace';
  rCtx.textAlign = 'right';
  const surfPxY = (SURFACE_BASE_Y / 120) * 512;
  for (let cm = 0; cm <= 25; cm += 1) {
    const py = surfPxY + (cm / 28) * (512 - surfPxY);
    if (py > 502) break;
    const isMajor = cm % 5 === 0;
    rCtx.lineWidth = isMajor ? 2 : 1;
    rCtx.beginPath();
    rCtx.moveTo(128, py);
    rCtx.lineTo(isMajor ? 102 : 114, py);
    rCtx.stroke();
    if (isMajor) {
      rCtx.fillText(`-${cm}cm`, 96, py + 6);
    }
  }
  const rulerTex = track(new THREE.CanvasTexture(rulerCanvas));
  const rulerMat = track(
    new THREE.MeshBasicMaterial({
      map: rulerTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    })
  );
  const rulerMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(1.15, WORLD_H)), rulerMat);
  rulerMesh.position.set(WORLD_W / 2 - 0.62, 0, WORLD_D / 2 + 0.025);
  group.add(rulerMesh);

  // --- 3. BOTANICAL SURFACE DIORAMA (Velvet moss + sculpted GLB ferns, driftwood, quartz stones) ---
  const decorGroup = new THREE.Group();
  group.add(decorGroup);

  let currentEngine = engine;
  const surfacePosTmp = new THREE.Vector3();
  const surfaceProps: Array<{ object: THREE.Object3D; gx: number; gz: number; yOffset: number }> = [];
  const registerSurfaceProp = (object: THREE.Object3D, gx: number, gz: number, yOffset: number) => {
    const sy = currentEngine.surfaceY[gx] ?? SURFACE_BASE_Y;
    const wp = gridToWorldOut(gx, sy, gz, surfacePosTmp);
    object.position.set(wp.x, wp.y + yOffset, wp.z);
    surfaceProps.push({ object, gx, gz, yOffset });
  };
  const updateSurfaceProps = (eng: AntColonyEngine) => {
    currentEngine = eng;
    for (let i = 0; i < surfaceProps.length; i++) {
      const p = surfaceProps[i];
      const sy = eng.surfaceY[p.gx] ?? SURFACE_BASE_Y;
      const wp = gridToWorldOut(p.gx, sy, p.gz, surfacePosTmp);
      p.object.position.set(wp.x, wp.y + p.yOffset, wp.z);
    }
  };

  const mossMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x457439,
      roughness: 0.92,
      metalness: 0.0,
    })
  );

  // Lush multi-tuft velvet moss cushions hugging the surface
  const mossClusters = [14, 24, 38, 62, 114, 132, 152, 166];
  const tuftGeo = track(new THREE.DodecahedronGeometry(0.32, 2));
  for (const mx of mossClusters) {
    const cluster = new THREE.Group();
    registerSurfaceProp(cluster, mx, Math.sin(mx * 0.7) * 0.28, 0.04);
    for (let t = 0; t < 4; t++) {
      const tuft = new THREE.Mesh(tuftGeo, mossMat);
      const a = (t / 4) * Math.PI * 2 + mx;
      tuft.position.set(Math.cos(a) * 0.24, t === 0 ? 0.08 : 0.02, Math.sin(a) * 0.18);
      tuft.scale.set(1.25 + (t % 2) * 0.35, 0.42 + (t === 0 ? 0.15 : 0), 1.05);
      tuft.receiveShadow = true;
      cluster.add(tuft);
    }
    decorGroup.add(cluster);
  }

  // Load sculpted GLB botanical models asynchronously
  const loader = new GLTFLoader();
  const base = import.meta.env.BASE_URL || './';

  // Sculpted Botanical Ferns (curved pinnae fronds!)
  loader.load(
    `${base}models/fern_frond.glb`,
    (gltf) => {
      if (disposed) {
        disposeGltfScene(gltf.scene);
        return;
      }
      let frondGeo: THREE.BufferGeometry | null = null;
      gltf.scene.traverse((o) => {
        if (!frondGeo && (o as THREE.Mesh).isMesh) frondGeo = (o as THREE.Mesh).geometry;
      });
      disposeGltfScene(gltf.scene, frondGeo);
      if (!frondGeo) return;
      track(frondGeo);
      const fernMat = track(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.52,
          metalness: 0.02,
          side: THREE.DoubleSide,
        })
      );
      const fernSpots = [22, 66, 128, 160];
      for (const fx of fernSpots) {
        const fernPlant = new THREE.Group();
        registerSurfaceProp(fernPlant, fx, Math.cos(fx) * 0.22, 0.02);
        const frondCount = 6;
        for (let f = 0; f < frondCount; f++) {
          const mesh = new THREE.Mesh(frondGeo, fernMat);
          const yaw = (f / frondCount) * Math.PI * 2 + fx * 0.4;
          mesh.rotation.y = yaw;
          mesh.rotation.z = 0.08 + (f % 2) * 0.14;
          const sc = 0.72 + (f % 3) * 0.18;
          mesh.scale.setScalar(sc);
          mesh.castShadow = true;
          fernPlant.add(mesh);
        }
        decorGroup.add(fernPlant);
      }
    },
    undefined,
    (err) => console.warn('Fern GLB load skipped:', err)
  );

  // Sculpted Gnarled Driftwood Branch resting naturally on the west mossy slope
  loader.load(
    `${base}models/driftwood.glb`,
    (gltf) => {
      if (disposed) {
        disposeGltfScene(gltf.scene);
        return;
      }
      let woodGeo: THREE.BufferGeometry | null = null;
      gltf.scene.traverse((o) => {
        if (!woodGeo && (o as THREE.Mesh).isMesh) woodGeo = (o as THREE.Mesh).geometry;
      });
      disposeGltfScene(gltf.scene, woodGeo);
      if (!woodGeo) return;
      track(woodGeo);
      const branchMat = track(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.84,
          metalness: 0.02,
        })
      );
      const bx = 42;
      const branch = new THREE.Mesh(woodGeo, branchMat);
      registerSurfaceProp(branch, bx, -0.15, 0.16);
      branch.rotation.set(0.08, 0.24, -0.06);
      branch.scale.setScalar(1.05);
      branch.castShadow = true;
      branch.receiveShadow = true;
      decorGroup.add(branch);
    },
    undefined,
    (err) => console.warn('Driftwood GLB load skipped:', err)
  );

  // Sculpted Quartz/Granite Surface Stones
  loader.load(
    `${base}models/quartz_rock.glb`,
    (gltf) => {
      if (disposed) {
        disposeGltfScene(gltf.scene);
        return;
      }
      let rockGeo: THREE.BufferGeometry | null = null;
      gltf.scene.traverse((o) => {
        if (!rockGeo && (o as THREE.Mesh).isMesh) rockGeo = (o as THREE.Mesh).geometry;
      });
      disposeGltfScene(gltf.scene, rockGeo);
      if (!rockGeo) return;
      track(rockGeo);
      const stoneMat = track(
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.76,
          metalness: 0.06,
        })
      );
      const rockSpots: Array<[number, number, number]> = [
        [30, 0.28, 0.95],
        [75, -0.22, 0.78],
        [108, 0.24, 1.15],
        [142, -0.18, 0.85],
      ];
      for (const [rx, rz, rScale] of rockSpots) {
        const stone = new THREE.Mesh(rockGeo, stoneMat);
        registerSurfaceProp(stone, rx, rz, 0.06);
        stone.rotation.set(0, rx * 0.7, 0);
        stone.scale.setScalar(rScale);
        stone.castShadow = true;
        stone.receiveShadow = true;
        decorGroup.add(stone);
      }
    },
    undefined,
    (err) => console.warn('Quartz rock GLB load skipped:', err)
  );

  // --- 4. LIVING 3D LEUCOAGARICUS FUNGUS GARDEN (Atta cephalotes) ---
  const fungusGroup = new THREE.Group();
  const fungusMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xe8e2cc,
      roughness: 0.94,
      metalness: 0.0,
    })
  );
  const fungusAccentMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xc5cfb5,
      roughness: 0.92,
    })
  );
  const puffGeo = track(new THREE.IcosahedronGeometry(0.2, 2));
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const rad = 0.12 + (i % 3) * 0.14;
    const puff = new THREE.Mesh(puffGeo, i % 3 === 0 ? fungusAccentMat : fungusMat);
    puff.position.set(
      Math.cos(a) * rad * 1.65,
      ((i * 5) % 4 - 1.5) * 0.1,
      Math.sin(a) * rad * 0.8
    );
    puff.scale.set(1.1, 0.85, 0.95);
    fungusGroup.add(puff);
  }
  fungusGroup.visible = false;
  group.add(fungusGroup);

  return {
    group,
    mossMat,
    fungusGroup,
    glassMat,
    updateSurfaceProps,
    dispose: () => {
      disposed = true;
      for (const d of disposables) d.dispose();
    },
  };
}
