import * as THREE from 'three';
import { AntColonyEngine } from '../sim/AntColonyEngine';

/**
 * 360° museum lighting rig with circadian daylight progression and smooth
 * 660nm red-spectrum entomology darkroom lamp transition.
 */
export class TerrariumLighting {
  private readonly scene: THREE.Scene;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly cavityFill: THREE.PointLight;
  private readonly backFill: THREE.PointLight;
  private readonly redLamp: THREE.SpotLight;

  private readonly bgNormal: THREE.Color;
  private readonly bgRed = new THREE.Color(0x140405);
  private readonly bgCur: THREE.Color;
  private readonly sunNormalCol = new THREE.Color(0xfff1d6);
  private readonly sunRedCol = new THREE.Color(0xff281c);
  private readonly hemiSkyNormal = new THREE.Color(0xf6f4ee);
  private readonly hemiSkyRed = new THREE.Color(0x7a1210);
  private readonly hemiGndNormal = new THREE.Color(0x3b2d22);
  private readonly hemiGndRed = new THREE.Color(0x1f0505);

  private _redBlend = 0;

  constructor(scene: THREE.Scene, previewMode: boolean) {
    this.scene = scene;
    const bgHex = previewMode ? 0x16181c : 0x111317;
    this.bgNormal = new THREE.Color(bgHex);
    this.bgCur = this.bgNormal.clone();

    this.scene.background = this.bgNormal.clone();
    this.scene.fog = new THREE.FogExp2(bgHex, 0.011);

    // 360° museum illumination for interior 3D cavities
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
    this.redLamp.visible = false;
    this.scene.add(this.redLamp);
    this.scene.add(this.redLamp.target);
  }

  public get redBlend(): number {
    return this._redBlend;
  }

  public update(eng: AntColonyEngine, isRed: boolean, realDt: number): void {
    this._redBlend += ((isRed ? 1 : 0) - this._redBlend) * Math.min(1, realDt * 6);
    const sunAngle = ((eng.timeOfDayHours - 6) / 12) * Math.PI;
    const daylight = Math.max(0.28, Math.sin(sunAngle) * 0.72 + 0.45);
    this.sunLight.position.set(
      Math.cos(sunAngle) * 14,
      Math.max(6, Math.sin(sunAngle) * 16 + 5),
      12
    );
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.88, 0.05, this._redBlend);
    this.bgCur.copy(this.bgNormal).lerp(this.bgRed, this._redBlend);
    (this.scene.background as THREE.Color).copy(this.bgCur);
    if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.color.copy(this.bgCur);

    this.sunLight.color.copy(this.sunNormalCol).lerp(this.sunRedCol, this._redBlend);
    this.sunLight.intensity = THREE.MathUtils.lerp(2.1 * daylight, 1.15, this._redBlend);
    this.hemiLight.color.copy(this.hemiSkyNormal).lerp(this.hemiSkyRed, this._redBlend);
    this.hemiLight.groundColor.copy(this.hemiGndNormal).lerp(this.hemiGndRed, this._redBlend);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.65 * daylight + 0.16, 0.42, this._redBlend);
    this.rimLight.intensity = THREE.MathUtils.lerp(0.7, 0.02, this._redBlend);
    this.cavityFill.color.setHex(this._redBlend > 0.35 ? 0xff2216 : 0xffdfb8);
    this.cavityFill.intensity = THREE.MathUtils.lerp(1.4, 3.8, this._redBlend);
    this.backFill.intensity = THREE.MathUtils.lerp(0.85, 0.12, this._redBlend);
    this.redLamp.visible = this._redBlend > 0.005;
    this.redLamp.intensity = this._redBlend * 42;
  }

  public dispose(): void {
    this.scene.remove(this.hemiLight);
    this.scene.remove(this.sunLight);
    this.scene.remove(this.rimLight);
    this.scene.remove(this.cavityFill);
    this.scene.remove(this.backFill);
    this.scene.remove(this.redLamp);
    this.scene.remove(this.redLamp.target);
    this.hemiLight.dispose();
    this.sunLight.dispose();
    this.rimLight.dispose();
    this.cavityFill.dispose();
    this.backFill.dispose();
    this.redLamp.dispose();
  }
}
