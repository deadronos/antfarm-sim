import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { SPECIES_MAP, SUBSTRATE_MAP } from '../sim/config';
import { gridToWorldOut } from './worldCoords';

const MAX_MINORS = 180;
const MAX_MAJORS = 60;
const MAX_QUEENS = 4;
const MAX_CARRY = 200;

interface CasteBatch {
  mesh: THREE.InstancedMesh;
  stateAttr: THREE.InstancedBufferAttribute;
  stateArray: Float32Array;
  maxCount: number;
}

/**
 * Loads our sculpted binary glTF 2.0 (.glb) anatomical ant models (minor, major, queen)
 * and renders up to 244 articulated, 6-legged walking ants in just 3 GPU instanced draw calls!
 *
 * Uses a custom MeshPhysicalMaterial (iridescent chitin clearcoat) patched via onBeforeCompile
 * to animate:
 *   - Authentic alternating tripod 6-leg gait (L1/R2/L3 vs R1/L2/R3)
 *   - Independent sweeping geniculate antennae
 *   - Articulated biting/carrying mandibles
 *   - Translucent amber honeydew crop glow along gaster tergites when full!
 */
export class AntInstancedRenderer {
  public readonly group = new THREE.Group();
  public ready = false;

  private minorBatch: CasteBatch | null = null;
  private majorBatch: CasteBatch | null = null;
  private queenBatch: CasteBatch | null = null;
  private chitinMat: THREE.MeshPhysicalMaterial;

  // Distinct carried item instanced meshes (organic droplets/seeds/soil/brood + flat leaf sails!)
  private carryOrbInst: THREE.InstancedMesh;
  private carryLeafInst: THREE.InstancedMesh;

  private dummy = new THREE.Object3D();
  private posTmp = new THREE.Vector3();
  private fwdTmp = new THREE.Vector3();
  private upTmp = new THREE.Vector3();
  private rightTmp = new THREE.Vector3();
  private basisMat = new THREE.Matrix4();
  private selectedPosOut = new THREE.Vector3();
  private colorA = new THREE.Color();
  private colorB = new THREE.Color();
  private colorOut = new THREE.Color();
  private disposed = false;

  constructor() {
    this.chitinMat = this.createChitinMaterial();

    // Carried spherical/ovoid items (honeydew, seeds, protein, soil pellets, brood)
    const orbGeo = new THREE.SphereGeometry(0.088, 10, 8);
    const orbMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.02,
      clearcoat: 0.7,
      clearcoatRoughness: 0.15,
    });
    this.carryOrbInst = new THREE.InstancedMesh(orbGeo, orbMat, MAX_CARRY);
    this.carryOrbInst.count = 0;
    this.carryOrbInst.frustumCulled = false;
    this.group.add(this.carryOrbInst);

    // Carried green leaf fragments (for Atta cephalotes — hoisted like emerald sails!)
    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, 0);
    leafShape.quadraticCurveTo(0.14, 0.18, 0.04, 0.34);
    leafShape.quadraticCurveTo(-0.14, 0.2, 0, 0);
    const leafGeo = new THREE.ShapeGeometry(leafShape, 6);
    leafGeo.center();
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0x4ca64c,
      roughness: 0.58,
      side: THREE.DoubleSide,
    });
    this.carryLeafInst = new THREE.InstancedMesh(leafGeo, leafMat, MAX_CARRY);
    this.carryLeafInst.count = 0;
    this.carryLeafInst.frustumCulled = false;
    this.group.add(this.carryLeafInst);

    void this.loadModels();
  }

  private createChitinMaterial(): THREE.MeshPhysicalMaterial {
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.34,
      metalness: 0.08,
      clearcoat: 0.85,
      clearcoatRoughness: 0.2,
      sheen: 0.25,
      sheenRoughness: 0.55,
      sheenColor: new THREE.Color(0x8a6d56),
    });

    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec4 _anim;
          attribute vec4 aAntState; // x=legPhase, y=speedNorm, z=mandibleOpen, w=cropFullness
          varying float vCropGlow;
          `
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float partKind = _anim.x;
          float flex = _anim.y;
          float sideSign = _anim.w;

          float legPhase = aAntState.x;
          float speedNorm = aAntState.y;
          float mandOpen = aAntState.z;
          float cropFull = aAntState.w;

          vCropGlow = 0.0;

          // 1 & 2: Alternating Tripod 6-Leg Gait!
          if (partKind > 0.5 && partKind < 2.5) {
            float phaseSign = partKind < 1.5 ? 1.0 : -1.0;
            float stride = sin(legPhase) * phaseSign * speedNorm;
            float lift = max(0.0, cos(legPhase) * phaseSign) * speedNorm;
            transformed.x += stride * 0.095 * flex;
            transformed.y += lift * 0.055 * flex;
            transformed.z += sin(legPhase * 0.5) * 0.012 * flex * sideSign;
          }
          // 3 & 4: Sweeping Geniculate Antennae
          else if (partKind > 2.5 && partKind < 4.5) {
            float aSign = partKind < 3.5 ? 1.0 : -1.0;
            float sweep = sin(legPhase * 0.52 + aSign * 1.35);
            float nod = cos(legPhase * 0.78 + aSign * 0.7);
            transformed.y += nod * 0.042 * flex;
            transformed.z += sweep * 0.038 * flex * sideSign;
            transformed.x += sweep * 0.014 * flex;
          }
          // 5 & 6: Articulated Serrated Mandibles
          else if (partKind > 4.5 && partKind < 6.5) {
            float flare = mandOpen * 0.036 * flex;
            transformed.z += flare * sideSign;
            transformed.y -= flare * 0.25;
          }
          // 7: Segmented Gaster (subtle breathing & honeydew crop distension)
          else if (partKind > 6.5) {
            float swell = 1.0 + cropFull * 0.14;
            transformed.y *= swell;
            transformed.z *= swell;
            vCropGlow = cropFull * 0.35;
          }
          `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vCropGlow;
          `
        )
        .replace(
          '#include <dithering_fragment>',
          `
          // Warm translucent honeydew crop glow along full-stomach gaster membranes
          gl_FragColor.rgb += vec3(0.45, 0.26, 0.04) * vCropGlow;
          #include <dithering_fragment>
          `
        );
    };
    mat.customProgramCacheKey = () => 'ant-chitin-tripod-v2';
    return mat;
  }

  private async loadModels(): Promise<void> {
    const loader = new GLTFLoader();
    const base = import.meta.env.BASE_URL || './';

    const loadGeo = async (filename: string): Promise<THREE.BufferGeometry> => {
      const gltf = await loader.loadAsync(`${base}models/${filename}`);
      let found: THREE.BufferGeometry | null = null;
      gltf.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (!found) {
          found = mesh.geometry.clone();
        }
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          for (const m of mesh.material) m.dispose();
        } else {
          mesh.material?.dispose();
        }
      });
      if (!found) throw new Error(`No mesh geometry found in ${filename}`);
      return found;
    };

    try {
      const [minorGeo, majorGeo, queenGeo] = await Promise.all([
        loadGeo('ant_minor.glb'),
        loadGeo('ant_major.glb'),
        loadGeo('ant_queen.glb'),
      ]);
      if (this.disposed) {
        minorGeo.dispose();
        majorGeo.dispose();
        queenGeo.dispose();
        return;
      }

      this.minorBatch = this.createBatch(minorGeo, MAX_MINORS);
      this.majorBatch = this.createBatch(majorGeo, MAX_MAJORS);
      this.queenBatch = this.createBatch(queenGeo, MAX_QUEENS);
      this.ready = true;
    } catch (err) {
      console.error('Failed to load ant GLB models:', err);
    }
  }

  private createBatch(geo: THREE.BufferGeometry, maxCount: number): CasteBatch {
    const stateArray = new Float32Array(maxCount * 4);
    const stateAttr = new THREE.InstancedBufferAttribute(stateArray, 4);
    stateAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAntState', stateAttr);

    const mesh = new THREE.InstancedMesh(geo, this.chitinMat, maxCount);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    return { mesh, stateAttr, stateArray, maxCount };
  }

  public update(
    engine: AntColonyEngine,
    maxVisibleGz = Infinity
  ): { selectedPos: THREE.Vector3 | null; selectedScale: number } {
    if (!this.ready || !this.minorBatch || !this.majorBatch || !this.queenBatch) {
      return { selectedPos: null, selectedScale: 1 };
    }

    const spec = SPECIES_MAP[engine.speciesId];
    const sub = SUBSTRATE_MAP[engine.substrateId];
    this.colorA.setHex(spec.callowColor);
    this.colorB.setHex(spec.chitinColor);

    let minorIdx = 0;
    let majorIdx = 0;
    let queenIdx = 0;
    let orbIdx = 0;
    let leafIdx = 0;

    let selectedPos: THREE.Vector3 | null = null;
    let selectedScale = 1;

    for (let i = 0; i < engine.ants.length; i++) {
      const ant = engine.ants[i];
      if (ant.z > maxVisibleGz) continue;
      const batch =
        ant.caste === 'queen'
          ? this.queenBatch
          : ant.caste === 'major'
            ? this.majorBatch
            : this.minorBatch;
      const idx =
        ant.caste === 'queen' ? queenIdx : ant.caste === 'major' ? majorIdx : minorIdx;

      if (idx >= batch.maxCount) continue;
      if (ant.caste === 'queen') queenIdx++;
      else if (ant.caste === 'major') majorIdx++;
      else minorIdx++;

      const scale =
        (ant.caste === 'queen'
          ? spec.queenScale
          : ant.caste === 'major'
            ? spec.majorScale
            : spec.minorScale) * 0.92;

      const wp = gridToWorldOut(ant.x, ant.y, ant.z, this.posTmp);
      const bob = Math.sin(ant.legPhase * 2) * 0.008 * ant.speedNorm;

      // Full 3D orthonormal surface-clinging basis (GLB ant faces +X, dorsal +Y, right +Z)
      // Grid Y is downward, so World Y = -Grid Y!
      this.fwdTmp.set(ant.dirX, -ant.dirY, ant.dirZ);
      if (this.fwdTmp.lengthSq() < 1e-4) this.fwdTmp.set(1, 0, 0);
      else this.fwdTmp.normalize();

      this.upTmp.set(ant.normX, -ant.normY, ant.normZ);
      if (this.upTmp.lengthSq() < 1e-4) this.upTmp.set(0, 1, 0);
      else this.upTmp.normalize();

      // Orthonormalize right = fwd x up; if nearly collinear, pick safe fallback up
      this.rightTmp.crossVectors(this.fwdTmp, this.upTmp);
      if (this.rightTmp.lengthSq() < 1e-4) {
        this.upTmp.set(0, 1, 0);
        this.rightTmp.crossVectors(this.fwdTmp, this.upTmp);
        if (this.rightTmp.lengthSq() < 1e-4) {
          this.upTmp.set(0, 0, 1);
          this.rightTmp.crossVectors(this.fwdTmp, this.upTmp);
        }
      }
      this.rightTmp.normalize();
      this.upTmp.crossVectors(this.rightTmp, this.fwdTmp).normalize();

      this.basisMat.makeBasis(this.fwdTmp, this.upTmp, this.rightTmp);
      this.dummy.position.set(
        wp.x + this.upTmp.x * bob,
        wp.y + this.upTmp.y * bob,
        wp.z + this.upTmp.z * bob
      );
      this.dummy.quaternion.setFromRotationMatrix(this.basisMat);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      batch.mesh.setMatrixAt(idx, this.dummy.matrix);

      // Per-ant chitin tint: blend pale callow amber -> mature species chitin + subtle individual hue variance
      const jitter = ((ant.id * 37) % 100) / 100 - 0.5;
      this.colorOut.copy(this.colorA).lerp(this.colorB, ant.sclerotization);
      this.colorOut.offsetHSL(jitter * 0.015, jitter * 0.04, jitter * 0.04);
      batch.mesh.setColorAt(idx, this.colorOut);

      // Per-ant GPU animation state
      const sOff = idx * 4;
      batch.stateArray[sOff] = ant.legPhase;
      batch.stateArray[sOff + 1] = ant.speedNorm;
      batch.stateArray[sOff + 2] = ant.mandibleOpen;
      batch.stateArray[sOff + 3] = ant.crop;

      // Carried item held cleanly in front mandibles in 3D (or hoisted aloft for leafcutter sails!)
      if (ant.carrying !== 'none') {
        if (ant.carrying === 'leaf' && leafIdx < MAX_CARRY) {
          this.dummy.position.set(
            wp.x + (this.fwdTmp.x * 0.28 + this.upTmp.x * 0.16) * scale,
            wp.y + (this.fwdTmp.y * 0.28 + this.upTmp.y * 0.16) * scale,
            wp.z + (this.fwdTmp.z * 0.28 + this.upTmp.z * 0.16) * scale
          );
          this.dummy.quaternion.setFromRotationMatrix(this.basisMat);
          this.dummy.scale.setScalar(scale * 1.15);
          this.dummy.updateMatrix();
          this.carryLeafInst.setMatrixAt(leafIdx++, this.dummy.matrix);
        } else if (orbIdx < MAX_CARRY) {
          this.dummy.position.set(
            wp.x + this.fwdTmp.x * 0.34 * scale,
            wp.y + this.fwdTmp.y * 0.34 * scale,
            wp.z + this.fwdTmp.z * 0.34 * scale
          );
          this.dummy.quaternion.setFromRotationMatrix(this.basisMat);
          const itemScale =
            ant.carrying === 'brood'
              ? 1.15
              : ant.carrying === 'waste'
                ? 1.05
                : ant.carrying === 'soil'
                  ? 0.78
                  : 0.95;
          this.dummy.scale.set(
            scale * itemScale * (ant.carrying === 'brood' || ant.carrying === 'waste' ? 1.4 : 1),
            scale * itemScale * (ant.carrying === 'brood' || ant.carrying === 'waste' ? 0.8 : 1),
            scale * itemScale
          );
          this.dummy.updateMatrix();
          this.carryOrbInst.setMatrixAt(orbIdx, this.dummy.matrix);

          if (ant.carrying === 'honeydew') this.colorOut.setHex(0xf59e0b);
          else if (ant.carrying === 'seed') this.colorOut.setHex(0xeab308);
          else if (ant.carrying === 'protein') this.colorOut.setHex(0xd97766);
          else if (ant.carrying === 'brood') this.colorOut.setHex(0xfbf7ec);
          else if (ant.carrying === 'waste') this.colorOut.setHex(0x4a3d33);
          else this.colorOut.setHex(sub.strataColors[1]);

          this.carryOrbInst.setColorAt(orbIdx, this.colorOut);
          orbIdx++;
        }
      }

      if (ant.id === engine.selectedAntId) {
        selectedPos = this.selectedPosOut.copy(wp);
        selectedScale = scale;
      }
    }

    const finalize = (b: CasteBatch, count: number) => {
      b.mesh.count = count;
      b.mesh.instanceMatrix.needsUpdate = true;
      if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
      b.stateAttr.needsUpdate = true;
    };

    finalize(this.minorBatch, minorIdx);
    finalize(this.majorBatch, majorIdx);
    finalize(this.queenBatch, queenIdx);

    this.carryOrbInst.count = orbIdx;
    this.carryOrbInst.instanceMatrix.needsUpdate = true;
    if (this.carryOrbInst.instanceColor) this.carryOrbInst.instanceColor.needsUpdate = true;

    this.carryLeafInst.count = leafIdx;
    this.carryLeafInst.instanceMatrix.needsUpdate = true;

    return { selectedPos, selectedScale };
  }

  public dispose(): void {
    this.disposed = true;
    this.chitinMat.dispose();
    this.minorBatch?.mesh.geometry.dispose();
    this.minorBatch?.mesh.dispose();
    this.majorBatch?.mesh.geometry.dispose();
    this.majorBatch?.mesh.dispose();
    this.queenBatch?.mesh.geometry.dispose();
    this.queenBatch?.mesh.dispose();
    this.carryOrbInst.geometry.dispose();
    (this.carryOrbInst.material as THREE.Material).dispose();
    this.carryOrbInst.dispose();
    this.carryLeafInst.geometry.dispose();
    (this.carryLeafInst.material as THREE.Material).dispose();
    this.carryLeafInst.dispose();
  }
}
