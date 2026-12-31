import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { GRID_H, SURFACE_BASE_Y } from '../sim/config';
import { HeatingPadMode } from '../sim/types';
import { gridToWorldOut, WORLD_D, WORLD_H, WORLD_W } from './worldCoords';

export interface TerrariumEnclosure {
  group: THREE.Group;
  mossMat: THREE.MeshStandardMaterial;
  fungusGroup: THREE.Group;
  glassMat: THREE.MeshStandardMaterial;
  updateSurfaceProps: (engine: AntColonyEngine) => void;
  updateCondensation: (moisturePct: number, redBlend: number, dt: number) => void;
  updateHeatingPad: (mode: HeatingPadMode, redBlend: number, nowMs: number) => void;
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

  // --- 2. PHYSICAL GLASS ENCLOSURE, FRESNEL RIM & HIGH-HUMIDITY CONDENSATION ---
  // Lightweight StandardMaterial paired with the dedicated Fresnel rim shader avoids full-screen clearcoat PBR overdraw
  const glassMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xeef9f6,
      transparent: true,
      opacity: 0.075,
      roughness: 0.08,
      metalness: 0.05,
      depthWrite: false,
    })
  );

  // Subtle grazing-angle Fresnel rim highlight shader for realistic glass edge sheen
  const fresnelNormalCol = new THREE.Color(0xcffafe);
  const fresnelRedCol = new THREE.Color(0xff5247);
  const glassFresnelMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: fresnelNormalCol.clone() },
        uIntensity: { value: 0.24 },
      },
      vertexShader: `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uIntensity;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec2 vUv;
        void main() {
          vec3 N = normalize(vNormalView);
          vec3 V = normalize(vViewPos);
          float ndotv = abs(dot(N, V));
          float fresnel = pow(1.0 - ndotv, 2.8);
          float edgeX = smoothstep(0.36, 0.5, abs(vUv.x - 0.5));
          float edgeY = smoothstep(0.38, 0.5, abs(vUv.y - 0.5));
          float border = max(edgeX, edgeY) * 0.45;
          float alpha = clamp((fresnel * 0.85 + border * (0.25 + fresnel * 0.75)) * uIntensity, 0.0, 0.38);
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    })
  );

  // Front and back panes (cleanly separated from soil caps & Fresnel sheen with strict renderOrder)
  const fbGlassGeo = track(new THREE.PlaneGeometry(WORLD_W, WORLD_H));
  const frontGlass = new THREE.Mesh(fbGlassGeo, glassMat);
  frontGlass.position.set(0, 0, WORLD_D / 2 + 0.032);
  frontGlass.renderOrder = 15;
  const frontFresnel = new THREE.Mesh(fbGlassGeo, glassFresnelMat);
  frontFresnel.position.set(0, 0, WORLD_D / 2 + 0.052);
  frontFresnel.renderOrder = 16;
  const backGlass = new THREE.Mesh(fbGlassGeo, glassMat);
  backGlass.position.set(0, 0, -WORLD_D / 2 - 0.032);
  backGlass.rotation.y = Math.PI;
  backGlass.renderOrder = 15;
  group.add(frontGlass, frontFresnel, backGlass);

  // Side panes
  const lrGlassGeo = track(new THREE.PlaneGeometry(WORLD_D, WORLD_H));
  const leftGlass = new THREE.Mesh(lrGlassGeo, glassMat);
  leftGlass.position.set(-WORLD_W / 2 - 0.032, 0, 0);
  leftGlass.rotation.y = -Math.PI / 2;
  leftGlass.renderOrder = 15;
  const leftFresnel = new THREE.Mesh(lrGlassGeo, glassFresnelMat);
  leftFresnel.position.set(-WORLD_W / 2 - 0.052, 0, 0);
  leftFresnel.rotation.y = -Math.PI / 2;
  leftFresnel.renderOrder = 16;
  const rightGlass = new THREE.Mesh(lrGlassGeo, glassMat);
  rightGlass.position.set(WORLD_W / 2 + 0.032, 0, 0);
  rightGlass.rotation.y = Math.PI / 2;
  rightGlass.renderOrder = 15;
  const rightFresnel = new THREE.Mesh(lrGlassGeo, glassFresnelMat);
  rightFresnel.position.set(WORLD_W / 2 + 0.052, 0, 0);
  rightFresnel.rotation.y = Math.PI / 2;
  rightFresnel.renderOrder = 16;
  group.add(leftGlass, leftFresnel, rightGlass, rightFresnel);

  // Fine upper-corner condensation mist texture (visible when humidity > 85% RH)
  const condCanvas = document.createElement('canvas');
  condCanvas.width = 512;
  condCanvas.height = 320;
  const cCtx = condCanvas.getContext('2d')!;
  cCtx.clearRect(0, 0, 512, 320);

  // Soft misty bloom in upper-left and upper-right corners
  const drawMistCorner = (cx: number, cy: number, rx: number, ry: number) => {
    cCtx.save();
    cCtx.translate(cx, cy);
    cCtx.scale(1, ry / rx);
    const grad = cCtx.createRadialGradient(0, 0, 0, 0, 0, rx);
    grad.addColorStop(0, 'rgba(225, 245, 250, 0.58)');
    grad.addColorStop(0.45, 'rgba(215, 240, 248, 0.28)');
    grad.addColorStop(1, 'rgba(215, 240, 248, 0.0)');
    cCtx.fillStyle = grad;
    cCtx.beginPath();
    cCtx.arc(0, 0, rx, 0, Math.PI * 2);
    cCtx.fill();
    cCtx.restore();
  };
  drawMistCorner(26, 20, 175, 118);
  drawMistCorner(486, 20, 175, 118);

  // Subtle top condensation strip
  const topMistGrad = cCtx.createLinearGradient(0, 0, 0, 54);
  topMistGrad.addColorStop(0, 'rgba(220, 242, 248, 0.34)');
  topMistGrad.addColorStop(1, 'rgba(220, 242, 248, 0.0)');
  cCtx.fillStyle = topMistGrad;
  cCtx.fillRect(0, 0, 512, 54);

  // Fine micro-droplet beads clustered in the upper corners
  for (let i = 0; i < 420; i++) {
    const h1 = Math.sin(i * 12.9898 + 1.7) * 43758.5453;
    const h2 = Math.sin(i * 78.233 + 5.3) * 24634.6345;
    const h3 = Math.sin(i * 45.164 + 9.1) * 19283.1234;
    const r1 = h1 - Math.floor(h1);
    const r2 = h2 - Math.floor(h2);
    const r3 = h3 - Math.floor(h3);

    const onRight = i % 2 === 1;
    const px = onRight ? 512 - Math.pow(r1, 1.55) * 175 : Math.pow(r1, 1.55) * 175;
    const py = Math.pow(r2, 1.5) * 115;
    const cornerDist = Math.hypot((onRight ? 512 - px : px) / 175, py / 115);
    if (cornerDist > 1.0) continue;

    const rad = 0.7 + r3 * 2.1 * (1 - cornerDist * 0.65);
    const alpha = (0.28 + r3 * 0.45) * (1 - cornerDist * 0.75);
    cCtx.fillStyle = `rgba(235, 249, 255, ${alpha.toFixed(3)})`;
    cCtx.beginPath();
    cCtx.arc(px, py, rad, 0, Math.PI * 2);
    cCtx.fill();
  }

  const condTex = track(new THREE.CanvasTexture(condCanvas));
  condTex.colorSpace = THREE.SRGBColorSpace;
  const condNormalCol = new THREE.Color(0xe6f7fc);
  const condRedCol = new THREE.Color(0xff7a70);
  const condensationMat = track(
    new THREE.MeshBasicMaterial({
      map: condTex,
      color: condNormalCol.clone(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
  );
  const condensationMesh = new THREE.Mesh(fbGlassGeo, condensationMat);
  condensationMesh.position.set(0, 0, WORLD_D / 2 + 0.014);
  condensationMesh.renderOrder = 14;
  condensationMesh.visible = false;
  group.add(condensationMesh);

  let condensationOpacity = 0;
  const updateCondensation = (moisturePct: number, redBlend: number, dt: number) => {
    const target = moisturePct > 85 ? Math.min(0.58, ((moisturePct - 85) / 15) * 0.58) : 0;
    condensationOpacity += (target - condensationOpacity) * Math.min(1, dt * 3.5);
    condensationMesh.visible = condensationOpacity > 0.004;
    if (condensationMesh.visible) {
      condensationMat.opacity = condensationOpacity;
      condensationMat.color.copy(condNormalCol).lerp(condRedCol, redBlend);
    }
    glassFresnelMat.uniforms.uColor.value.copy(fresnelNormalCol).lerp(fresnelRedCol, redBlend);
  };

  // --- 2b. SLEEK 3D LAB HEATING PADS (flush outside left/right glass walls) ---
  const padH = WORLD_H * 0.56;
  const padD = WORLD_D - 0.42;
  const padY = -WORLD_H * 0.16;
  const padX = WORLD_W / 2 + 0.075;

  const padGlowCanvas = document.createElement('canvas');
  padGlowCanvas.width = 256;
  padGlowCanvas.height = 192;
  const pgCtx = padGlowCanvas.getContext('2d')!;
  pgCtx.clearRect(0, 0, 256, 192);
  // Subtle warm rounded perimeter rim trace
  pgCtx.strokeStyle = 'rgba(255, 165, 64, 0.92)';
  pgCtx.lineWidth = 10;
  pgCtx.strokeRect(12, 12, 232, 168);
  // Soft serpentine radiant heating-element lines
  pgCtx.strokeStyle = 'rgba(255, 130, 38, 0.55)';
  pgCtx.lineWidth = 4;
  pgCtx.beginPath();
  for (let row = 0; row < 5; row++) {
    const ry = 36 + row * 30;
    if (row === 0) pgCtx.moveTo(30, ry);
    else pgCtx.lineTo(row % 2 === 1 ? 226 : 30, ry);
    pgCtx.lineTo(row % 2 === 0 ? 226 : 30, ry);
  }
  pgCtx.stroke();
  const padGlowTex = track(new THREE.CanvasTexture(padGlowCanvas));
  padGlowTex.colorSpace = THREE.SRGBColorSpace;

  const padBodyGeo = track(new THREE.BoxGeometry(0.036, padH, padD));
  const padBodyMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1e2026,
      roughness: 0.9,
      metalness: 0.08,
    })
  );
  const padStripGeo = track(new THREE.BoxGeometry(0.014, 0.06, padD * 0.86));
  const padGlowGeo = track(new THREE.PlaneGeometry(padD + 0.02, padH + 0.02));
  const padNormalCol = new THREE.Color(0xff8c2b);
  const padRedCol = new THREE.Color(0xff381c);

  const buildHeatingPad = (side: -1 | 1) => {
    const padGroup = new THREE.Group();
    padGroup.position.set(side * padX, padY, 0);

    const body = new THREE.Mesh(padBodyGeo, padBodyMat);
    body.receiveShadow = true;
    padGroup.add(body);

    const rimMat = track(
      new THREE.MeshBasicMaterial({
        map: padGlowTex,
        color: padNormalCol.clone(),
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const outerGlow = new THREE.Mesh(padGlowGeo, rimMat);
    outerGlow.position.set(side * 0.02, 0, 0);
    outerGlow.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    outerGlow.renderOrder = 18;
    padGroup.add(outerGlow);

    const innerGlowMat = track(
      new THREE.MeshBasicMaterial({
        color: padNormalCol.clone(),
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const innerGlow = new THREE.Mesh(padGlowGeo, innerGlowMat);
    innerGlow.position.set(-side * 0.02, 0, 0);
    innerGlow.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    innerGlow.renderOrder = 14;
    padGroup.add(innerGlow);

    const ledMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xff8c2b,
        emissive: 0xff6b1a,
        emissiveIntensity: 0.9,
        roughness: 0.28,
        metalness: 0.1,
      })
    );
    const topStrip = new THREE.Mesh(padStripGeo, ledMat);
    topStrip.position.set(side * 0.016, padH * 0.5 - 0.04, 0);
    padGroup.add(topStrip);

    padGroup.visible = false;
    group.add(padGroup);
    return { group: padGroup, rimMat, innerGlowMat, ledMat };
  };

  const leftPad = buildHeatingPad(-1);
  const rightPad = buildHeatingPad(1);
  const padColorTmp = new THREE.Color();

  const updateHeatingPad = (mode: HeatingPadMode, redBlend: number, nowMs: number) => {
    leftPad.group.visible = mode === 'left';
    rightPad.group.visible = mode === 'right';
    const active = mode === 'left' ? leftPad : mode === 'right' ? rightPad : null;
    if (!active) return;
    const pulse = 0.85 + Math.sin(nowMs * 0.0028) * 0.15;
    padColorTmp.copy(padNormalCol).lerp(padRedCol, redBlend);
    active.rimMat.color.copy(padColorTmp);
    active.rimMat.opacity = (0.58 + 0.14 * pulse) * (1 - redBlend * 0.25);
    active.innerGlowMat.color.copy(padColorTmp);
    active.innerGlowMat.opacity = 0.14 * pulse * (1 - redBlend * 0.2);
    active.ledMat.color.copy(padColorTmp);
    active.ledMat.emissive.copy(padColorTmp);
    active.ledMat.emissiveIntensity = 0.75 + 0.35 * pulse;
  };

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
  const surfPxY = (SURFACE_BASE_Y / GRID_H) * 512;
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
  rulerMesh.position.set(WORLD_W / 2 - 0.62, 0, WORLD_D / 2 + 0.068);
  rulerMesh.renderOrder = 17;
  group.add(rulerMesh);

  // --- 3. BOTANICAL SURFACE DIORAMA (Velvet moss + sculpted GLB ferns, driftwood, quartz stones) ---
  const decorGroup = new THREE.Group();
  group.add(decorGroup);

  let currentEngine = engine;
  const surfacePosTmp = new THREE.Vector3();
  const surfaceProps: Array<{ object: THREE.Object3D; gx: number; gz: number; yOffset: number }> = [];
  const registerSurfaceProp = (object: THREE.Object3D, gx: number, gz: number, yOffset: number) => {
    const sy = currentEngine.getSurfaceY(gx, gz);
    const wp = gridToWorldOut(gx, sy, gz, surfacePosTmp);
    object.position.set(wp.x, wp.y + yOffset, wp.z);
    surfaceProps.push({ object, gx, gz, yOffset });
  };
  const updateSurfaceProps = (eng: AntColonyEngine) => {
    currentEngine = eng;
    for (let i = 0; i < surfaceProps.length; i++) {
      const p = surfaceProps[i];
      const sy = eng.getSurfaceY(p.gx, p.gz);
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

  // Lush multi-tuft velvet moss cushions distributed across the full 3D topsoil
  const mossClusters: Array<[number, number]> = [
    [10, 14],
    [18, 46],
    [28, 12],
    [54, 14],
    [66, 46],
    [74, 34],
    [14, 28],
    [72, 12],
  ];
  const tuftGeo = track(new THREE.DodecahedronGeometry(0.38, 2));
  for (const [mx, mz] of mossClusters) {
    const cluster = new THREE.Group();
    registerSurfaceProp(cluster, mx, mz, 0.04);
    for (let t = 0; t < 4; t++) {
      const tuft = new THREE.Mesh(tuftGeo, mossMat);
      const a = (t / 4) * Math.PI * 2 + mx;
      tuft.position.set(Math.cos(a) * 0.28, t === 0 ? 0.08 : 0.02, Math.sin(a) * 0.24);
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
      const fernSpots: Array<[number, number]> = [
        [12, 12],
        [24, 48],
        [62, 48],
        [72, 14],
      ];
      for (const [fx, fz] of fernSpots) {
        const fernPlant = new THREE.Group();
        registerSurfaceProp(fernPlant, fx, fz, 0.02);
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
      const branch = new THREE.Mesh(woodGeo, branchMat);
      registerSurfaceProp(branch, 22, 24, 0.16);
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
        [16, 42, 1.05],
        [36, 16, 0.85],
        [58, 38, 1.18],
        [70, 44, 0.92],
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
    updateCondensation,
    updateHeatingPad,
    dispose: () => {
      disposed = true;
      for (const d of disposables) d.dispose();
    },
  };
}
