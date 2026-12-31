import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { gridToWorldOut } from './worldCoords';

const MAX_BROOD = 64;
const MAX_WASTE = 48;
const MAX_FOOD = 64;
const MAX_PARTICLES = 240;

/**
 * Instanced GPU pool for brood (eggs/larvae/pupae), organic waste,
 * sculpted food drops (honeydew/seed/protein/leaf), and particles.
 * Asynchronously upgrades fallback geometries to sculpted GLB meshes with a disposal guard.
 */
export class EntityInstancedPool {
  public readonly group = new THREE.Group();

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

  private readonly dummy = new THREE.Object3D();
  private readonly colorTmp = new THREE.Color();
  private readonly posTmp = new THREE.Vector3();
  private disposed = false;

  constructor() {
    // Sculpted brood
    this.eggGeo = new THREE.SphereGeometry(0.055, 10, 8);
    this.eggGeo.scale(1.45, 0.88, 0.88);
    this.eggMat = new THREE.MeshPhysicalMaterial({
      color: 0xfefcf5,
      roughness: 0.22,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    });
    this.eggInst = new THREE.InstancedMesh(this.eggGeo, this.eggMat, MAX_BROOD);
    this.eggInst.frustumCulled = false;
    this.eggInst.receiveShadow = true;
    this.group.add(this.eggInst);

    const larvaFallback = new THREE.CapsuleGeometry(0.055, 0.11, 5, 8);
    larvaFallback.rotateZ(Math.PI / 2);
    this.larvaMat = new THREE.MeshPhysicalMaterial({
      color: 0xf6ebd2,
      roughness: 0.44,
      clearcoat: 0.25,
    });
    this.larvaInst = new THREE.InstancedMesh(larvaFallback, this.larvaMat, MAX_BROOD);
    this.larvaInst.frustumCulled = false;
    this.larvaInst.receiveShadow = true;
    this.group.add(this.larvaInst);

    const pupaFallback = new THREE.CapsuleGeometry(0.068, 0.13, 5, 8);
    pupaFallback.rotateZ(Math.PI / 2);
    this.pupaMat = new THREE.MeshStandardMaterial({
      color: 0xd9bb8e,
      roughness: 0.88,
      metalness: 0.0,
    });
    this.pupaInst = new THREE.InstancedMesh(pupaFallback, this.pupaMat, MAX_BROOD);
    this.pupaInst.frustumCulled = false;
    this.pupaInst.receiveShadow = true;
    this.group.add(this.pupaInst);

    // Organic waste / deceased ants
    this.wasteGeo = new THREE.CapsuleGeometry(0.062, 0.13, 5, 8);
    this.wasteGeo.rotateZ(Math.PI / 2);
    this.wasteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.05,
    });
    this.wasteInst = new THREE.InstancedMesh(this.wasteGeo, this.wasteMat, MAX_WASTE);
    this.wasteInst.frustumCulled = false;
    this.group.add(this.wasteInst);

    // Sculpted food drops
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
    this.honeydewInst.frustumCulled = false;
    this.honeydewInst.castShadow = true;
    this.honeydewInst.receiveShadow = true;
    this.group.add(this.honeydewInst);

    const seedFallback = new THREE.SphereGeometry(0.18, 10, 8);
    seedFallback.scale(1.25, 0.65, 0.8);
    this.seedMat = new THREE.MeshStandardMaterial({
      color: 0xe6b655,
      roughness: 0.62,
      metalness: 0.02,
    });
    this.seedInst = new THREE.InstancedMesh(seedFallback, this.seedMat, MAX_FOOD);
    this.seedInst.frustumCulled = false;
    this.seedInst.castShadow = true;
    this.seedInst.receiveShadow = true;
    this.group.add(this.seedInst);

    const proteinFallback = new THREE.DodecahedronGeometry(0.18, 1);
    this.proteinMat = new THREE.MeshPhysicalMaterial({
      color: 0xe58678,
      roughness: 0.42,
      clearcoat: 0.28,
    });
    this.proteinInst = new THREE.InstancedMesh(proteinFallback, this.proteinMat, MAX_FOOD);
    this.proteinInst.frustumCulled = false;
    this.proteinInst.castShadow = true;
    this.proteinInst.receiveShadow = true;
    this.group.add(this.proteinInst);

    const leafFallback = new THREE.PlaneGeometry(0.55, 0.36);
    leafFallback.rotateX(-Math.PI / 2);
    this.leafMat = new THREE.MeshStandardMaterial({
      color: 0x52c468,
      roughness: 0.54,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.leafInst = new THREE.InstancedMesh(leafFallback, this.leafMat, MAX_FOOD);
    this.leafInst.frustumCulled = false;
    this.leafInst.castShadow = true;
    this.leafInst.receiveShadow = true;
    this.group.add(this.leafInst);

    // Mist / nectar particles
    this.partGeo = new THREE.DodecahedronGeometry(0.11, 0);
    this.partMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
    });
    this.partInst = new THREE.InstancedMesh(this.partGeo, this.partMat, MAX_PARTICLES);
    this.partInst.frustumCulled = false;
    this.group.add(this.partInst);

    this.loadSculptedEntityMeshes();
  }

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

  public update(eng: AntColonyEngine, maxVisibleGz = Infinity): void {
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
    let partIdx = 0;
    for (let i = 0; i < eng.particles.length && partIdx < MAX_PARTICLES; i++) {
      const p = eng.particles[i];
      if (p.z > maxVisibleGz) continue;
      gridToWorldOut(p.x, p.y, p.z, posTmp);
      const fade = Math.max(0.05, 1 - p.life / p.maxLife);
      dummy.position.copy(posTmp);
      dummy.rotation.set(p.life * 6, p.life * 4, 0);
      dummy.scale.setScalar(p.size * fade * 2.2);
      dummy.updateMatrix();
      this.partInst.setMatrixAt(partIdx, dummy.matrix);
      colorTmp.setHex(p.color);
      this.partInst.setColorAt(partIdx, colorTmp);
      partIdx++;
    }
    this.partInst.count = partIdx;
    this.partInst.instanceMatrix.needsUpdate = true;
    if (this.partInst.instanceColor) this.partInst.instanceColor.needsUpdate = true;
  }

  public dispose(): void {
    this.disposed = true;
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
  }
}
