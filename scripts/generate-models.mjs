/**
 * Procedural 3D Sculptor & glTF 2.0 (.glb) Asset Generator for Formicarium Lab v2.
 *
 * Generates anatomically sculpted 3D ant models (worker, major soldier, queen)
 * and botanical terrarium props (fern frond, driftwood branch, natural stone)
 * as standard binary glTF 2.0 (.glb) assets in public/models/.
 *
 * Custom vertex attribute `_ANIM` (vec4) encodes per-vertex animation metadata:
 *   x = partKind: 0=body, 1=legA (L1/R2/L3), 2=legB (R1/L2/R3), 3=antennaL, 4=antennaR, 5=mandibleL, 6=mandibleR, 7=gaster
 *   y = flexWeight (0 at joint root, 1 at tip — scales animation amplitude smoothly)
 *   z = pivotX (local X coordinate of joint pivot along ant forward axis)
 *   w = sideSign (+1 left / -1 right, or 0 centerline)
 *
 * Standard `COLOR_0` (vec3) encodes baked anatomical ambient occlusion & chitin shading.
 */

import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

const OUT_DIR = path.resolve(process.cwd(), 'public/models');
fs.mkdirSync(OUT_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Geometry sculpting helpers
// ---------------------------------------------------------------------------

/**
 * Tag a BufferGeometry with baked vertex colors (COLOR_0) and _ANIM (vec4)
 * while preserving triangle indices for compact GLBs and shared-vertex shading.
 */
function tagGeometry(geo, colorFn, animFn) {
  const indexed = geo.clone();
  if (!indexed.attributes.normal) {
    indexed.computeVertexNormals();
  }
  const pos = indexed.attributes.position;
  const nrm = indexed.attributes.normal;
  const count = pos.count;

  const colors = new Float32Array(count * 3);
  const anims = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = nrm.getX(i);
    const ny = nrm.getY(i);
    const nz = nrm.getZ(i);

    const c = colorFn(x, y, z, nx, ny, nz);
    colors[i * 3] = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];

    const a = animFn(x, y, z);
    anims[i * 4] = a[0];
    anims[i * 4 + 1] = a[1];
    anims[i * 4 + 2] = a[2];
    anims[i * 4 + 3] = a[3];
  }

  indexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  indexed.setAttribute('_anim', new THREE.BufferAttribute(anims, 4));
  // Strip unused UVs to keep GLB compact and consistent across merged parts
  if (indexed.attributes.uv) indexed.deleteAttribute('uv');
  return indexed;
}

/**
 * Merge an array of tagged indexed BufferGeometries into one indexed geometry.
 */
function mergeTagged(parts) {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of parts) {
    const vc = g.attributes.position.count;
    totalVerts += vc;
    totalIndices += g.index ? g.index.count : vc;
  }

  const position = new Float32Array(totalVerts * 3);
  const normal = new Float32Array(totalVerts * 3);
  const color = new Float32Array(totalVerts * 3);
  const anim = new Float32Array(totalVerts * 4);
  const indices = totalVerts <= 65535 ? new Uint16Array(totalIndices) : new Uint32Array(totalIndices);

  let vertOffset = 0;
  let idxOffset = 0;
  for (const g of parts) {
    const c = g.attributes.position.count;
    position.set(g.attributes.position.array, vertOffset * 3);
    normal.set(g.attributes.normal.array, vertOffset * 3);
    color.set(g.attributes.color.array, vertOffset * 3);
    anim.set(g.attributes._anim.array, vertOffset * 4);

    if (g.index) {
      const srcIdx = g.index.array;
      for (let i = 0; i < srcIdx.length; i++) {
        indices[idxOffset++] = srcIdx[i] + vertOffset;
      }
    } else {
      for (let i = 0; i < c; i++) {
        indices[idxOffset++] = vertOffset + i;
      }
    }
    vertOffset += c;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  out.setAttribute('color', new THREE.BufferAttribute(color, 3));
  out.setAttribute('_anim', new THREE.BufferAttribute(anim, 4));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  return out;
}

/**
 * Build a tapered organic tube along a CatmullRomCurve3 with variable radius.
 */
function buildTaperedTube(points, radiusFn, tubularSegments = 12, radialSegments = 7, capEnds = true) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegments, false);

  const verts = [];
  const indices = [];

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const p = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const r = Math.max(0.001, radiusFn(t));

    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * Math.PI * 2;
      const sin = Math.sin(v);
      const cos = -Math.cos(v);
      const vx = p.x + r * (cos * N.x + sin * B.x);
      const vy = p.y + r * (cos * N.y + sin * B.y);
      const vz = p.z + r * (cos * N.z + sin * B.z);
      verts.push(vx, vy, vz);
    }
  }

  const stride = radialSegments + 1;
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  if (capEnds) {
    // Start cap
    const p0 = curve.getPointAt(0);
    const startCenter = verts.length / 3;
    verts.push(p0.x, p0.y, p0.z);
    for (let j = 0; j < radialSegments; j++) {
      indices.push(startCenter, j + 1, j);
    }
    // End cap
    const p1 = curve.getPointAt(1);
    const endCenter = verts.length / 3;
    verts.push(p1.x, p1.y, p1.z);
    const lastRing = tubularSegments * stride;
    for (let j = 0; j < radialSegments; j++) {
      indices.push(endCenter, lastRing + j, lastRing + j + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Deform a sphere with a custom function(v, origNormal) -> void
 */
function sculptedSphere(rx, ry, rz, segW, segH, deformFn) {
  const geo = new THREE.SphereGeometry(1, segW, segH);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    if (deformFn) deformFn(v);
    pos.setXYZ(i, v.x * rx, v.y * ry, v.z * rz);
  }
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Anatomical Ant Sculptor (+X = forward, +Y = dorsal/up, +Z = right side)
// ---------------------------------------------------------------------------

function buildAntModel(variant) {
  const isQueen = variant === 'queen';
  const isMajor = variant === 'major';

  const parts = [];

  // Proportions tailored to caste
  const headScale = isMajor ? 1.42 : isQueen ? 1.15 : 1.0;
  const thoraxLen = isQueen ? 1.28 : isMajor ? 1.08 : 1.0;
  const thoraxH = isQueen ? 1.38 : isMajor ? 1.12 : 1.0;
  const gasterScaleX = isQueen ? 1.65 : isMajor ? 1.1 : 1.0;
  const gasterScaleYZ = isQueen ? 1.48 : isMajor ? 1.06 : 1.0;

  // Center coordinates along X (forward = +X)
  const headX = 0.24 * thoraxLen;
  const headY = isQueen ? 0.04 : 0.03;

  // 1. CRANIUM (Heart-shaped ant head tapering toward clypeus/mandibles)
  const headGeo = sculptedSphere(0.115 * headScale, 0.095 * headScale, 0.112 * headScale, 20, 14, (v) => {
    // Taper forward toward mandibles (+X), widen cheeks toward back (-X)
    const frontFactor = Math.max(0, v.x);
    v.z *= 1.0 - frontFactor * 0.28 + Math.max(0, -v.x) * (isMajor ? 0.22 : 0.08);
    v.y *= 0.92 - frontFactor * 0.18;
    // Slight occipital notch at rear of major head
    if (isMajor && v.x < -0.5) {
      v.x += Math.exp(-v.z * v.z * 8) * 0.14;
    }
    // Slight dorsal dome
    v.y += 0.08 * (1 - v.x * v.x);
  });
  headGeo.rotateZ(-0.18);
  headGeo.translate(headX, headY, 0);
  parts.push(
    tagGeometry(
      headGeo,
      (x, y, _z, _nx, ny) => {
        const dorsal = 0.78 + Math.max(0, ny) * 0.24;
        const clypeus = x > headX + 0.05 ? 0.85 : 1.0;
        return [dorsal * clypeus, dorsal * clypeus * 0.96, dorsal * clypeus * 0.92];
      },
      () => [0, 0, headX, 0]
    )
  );

  // 2. COMPOUND EYES (Glossy dark convex ovoids)
  for (const side of [-1, 1]) {
    const eyeGeo = new THREE.SphereGeometry(0.034 * Math.min(headScale, 1.25), 10, 8);
    eyeGeo.scale(1.15, 0.92, 0.72);
    eyeGeo.translate(
      headX + 0.015 * headScale,
      headY + 0.036 * headScale,
      side * 0.084 * headScale
    );
    parts.push(
      tagGeometry(
        eyeGeo,
        () => [0.22, 0.2, 0.22],
        () => [0, 0, headX, side]
      )
    );
  }

  // 3. CURVED SERRATED MANDIBLES (Articulated in shader!)
  for (const side of [-1, 1]) {
    const mPivotX = headX + 0.085 * headScale;
    const mLen = (isMajor ? 0.13 : 0.095) * headScale;
    const mPts = [
      new THREE.Vector3(mPivotX, headY - 0.028 * headScale, side * 0.042 * headScale),
      new THREE.Vector3(mPivotX + mLen * 0.55, headY - 0.042 * headScale, side * 0.052 * headScale),
      new THREE.Vector3(mPivotX + mLen, headY - 0.048 * headScale, side * 0.012 * headScale),
    ];
    const mandGeo = buildTaperedTube(
      mPts,
      (t) => (0.022 - t * 0.014) * headScale * (1 + (t > 0.45 && t < 0.8 ? 0.22 : 0)),
      7,
      6
    );
    parts.push(
      tagGeometry(
        mandGeo,
        (x) => {
          const tip = THREE.MathUtils.clamp((x - mPivotX) / mLen, 0, 1);
          return [0.72 - tip * 0.22, 0.56 - tip * 0.2, 0.46 - tip * 0.18];
        },
        (x) => {
          const flex = THREE.MathUtils.clamp((x - mPivotX) / mLen, 0, 1);
          return [side < 0 ? 5 : 6, flex, mPivotX, side];
        }
      )
    );
  }

  // 4. GENICULATE (ELBOWED) ANTENNAE (Scape + curved funiculus)
  for (const side of [-1, 1]) {
    const aPivotX = headX + 0.062 * headScale;
    const aPivotY = headY + 0.016 * headScale;
    const aPivotZ = side * 0.036 * headScale;
    const scapeLen = 0.125 * Math.min(headScale, 1.2);
    const funLen = 0.145 * Math.min(headScale, 1.2);

    const antPts = [
      new THREE.Vector3(aPivotX, aPivotY, aPivotZ),
      new THREE.Vector3(aPivotX + scapeLen * 0.55, aPivotY + 0.055, aPivotZ + side * scapeLen * 0.72),
      // Elbow bend
      new THREE.Vector3(aPivotX + scapeLen * 0.95, aPivotY + 0.075, aPivotZ + side * scapeLen * 1.05),
      // Funiculus sweeps forward and gently down
      new THREE.Vector3(aPivotX + scapeLen + funLen * 0.52, aPivotY + 0.052, aPivotZ + side * (scapeLen + funLen * 0.22)),
      new THREE.Vector3(aPivotX + scapeLen + funLen * 0.95, aPivotY + 0.01, aPivotZ + side * (scapeLen + funLen * 0.08)),
    ];
    const antGeo = buildTaperedTube(antPts, (t) => 0.0115 * (1 - t * 0.35), 11, 5);
    parts.push(
      tagGeometry(
        antGeo,
        () => [0.68, 0.62, 0.58],
        (x, _y, z) => {
          const d = Math.hypot(x - aPivotX, z - aPivotZ);
          const flex = THREE.MathUtils.clamp(d / (scapeLen + funLen), 0, 1);
          return [side < 0 ? 3 : 4, flex, aPivotX, side];
        }
      )
    );
  }

  // 5. MESOSOMA (THORAX) — 3 distinct morphological lobes (Pronotum, Mesonotum, Propodeum)
  const pronotum = sculptedSphere(0.115 * thoraxLen, 0.082 * thoraxH, 0.084 * thoraxH, 14, 10, (v) => {
    v.y += Math.max(0, v.x) * 0.1;
  });
  pronotum.translate(0.085 * thoraxLen, 0.032 * thoraxH, 0);
  parts.push(
    tagGeometry(
      pronotum,
      (_x, _y, _z, _nx, ny) => {
        const s = 0.76 + Math.max(0, ny) * 0.26;
        return [s, s * 0.95, s * 0.92];
      },
      () => [0, 0, 0, 0]
    )
  );

  // Mesonotum (arched bridge — vaulted in Queen for wing muscles)
  const mesonotum = sculptedSphere(0.1 * thoraxLen, 0.072 * (isQueen ? 1.55 : thoraxH), 0.074 * (isQueen ? 1.35 : thoraxH), 12, 10);
  mesonotum.translate(-0.005 * thoraxLen, isQueen ? 0.07 : 0.02, 0);
  parts.push(
    tagGeometry(
      mesonotum,
      (_x, _y, _z, _nx, ny) => {
        const s = 0.74 + Math.max(0, ny) * 0.26;
        return [s, s * 0.95, s * 0.91];
      },
      () => [0, 0, 0, 0]
    )
  );

  // Propodeum (posterior slope of thorax)
  const propodeum = sculptedSphere(0.105 * thoraxLen, 0.068 * thoraxH, 0.072 * thoraxH, 12, 10, (v) => {
    if (v.x < 0) v.y -= Math.abs(v.x) * 0.22;
  });
  propodeum.translate(-0.095 * thoraxLen, 0.014 * thoraxH, 0);
  parts.push(
    tagGeometry(
      propodeum,
      (_x, _y, _z, _nx, ny) => {
        const s = 0.72 + Math.max(0, ny) * 0.24;
        return [s, s * 0.94, s * 0.9];
      },
      () => [0, 0, 0, 0]
    )
  );

  // Neck (cervical articulation)
  const neck = new THREE.CylinderGeometry(0.032, 0.038, 0.07, 8);
  neck.rotateZ(Math.PI / 2);
  neck.translate(0.165 * thoraxLen, 0.025, 0);
  parts.push(
    tagGeometry(
      neck,
      () => [0.55, 0.5, 0.48],
      () => [0, 0, 0, 0]
    )
  );

  // 6. PETIOLE NODE (Signature narrow ant waist!)
  const petioleX = -0.195 * thoraxLen;
  const petioleStalk = new THREE.CylinderGeometry(0.024, 0.026, 0.11, 8);
  petioleStalk.rotateZ(Math.PI / 2);
  petioleStalk.translate(petioleX, -0.004, 0);
  parts.push(
    tagGeometry(
      petioleStalk,
      () => [0.56, 0.52, 0.48],
      () => [0, 0, 0, 0]
    )
  );

  // Upright petiole scale/node
  const petioleNode = new THREE.SphereGeometry(0.036, 8, 8);
  petioleNode.scale(0.68, 1.35, 0.85);
  petioleNode.translate(petioleX, 0.022, 0);
  parts.push(
    tagGeometry(
      petioleNode,
      () => [0.72, 0.68, 0.64],
      () => [0, 0, 0, 0]
    )
  );

  // 7. SEGMENTED GASTER (Abdomen with sculpted tergite rings!)
  const gasterCenterX = petioleX - 0.175 * gasterScaleX;
  const gasterGeo = sculptedSphere(0.195 * gasterScaleX, 0.132 * gasterScaleYZ, 0.142 * gasterScaleYZ, 28, 18, (v) => {
    // Taper sharply at rear tip (-X) and rounded at front (+X)
    if (v.x < 0) {
      const tipT = Math.abs(v.x);
      const pinch = 1.0 - Math.pow(tipT, 1.55) * 0.42;
      v.y *= pinch;
      v.z *= pinch;
      v.y -= tipT * 0.12;
    }
    // Subtle sculpted tergite segmentation ridges along X
    const segWave = Math.sin(v.x * 13.5) * 0.028;
    const mask = 1.0 - v.x * v.x;
    v.y *= 1.0 + segWave * mask;
    v.z *= 1.0 + segWave * mask;
  });
  gasterGeo.rotateZ(0.14);
  gasterGeo.translate(gasterCenterX, 0.015, 0);
  parts.push(
    tagGeometry(
      gasterGeo,
      (x, _y, _z, _nx, ny) => {
        // Subtle inter-tergite chitin band shading
        const localX = (x - gasterCenterX) / (0.195 * gasterScaleX);
        const band = 0.92 + 0.12 * Math.cos(localX * 13.5);
        const dorsal = 0.78 + Math.max(0, ny) * 0.26;
        return [dorsal * band, dorsal * band * 0.95, dorsal * band * 0.9];
      },
      (x) => {
        const localX = THREE.MathUtils.clamp((gasterCenterX - x) / (0.2 * gasterScaleX) + 0.5, 0, 1);
        return [7, localX, petioleX, 0];
      }
    )
  );

  // 8. SIX ARTICULATED 3-SEGMENT LEGS (Alternating Tripod Gait groups!)
  // Leg specs: [coxaX, femurKneeOffset, tarsusFootOffset, legGroupIndex]
  // Tripod A (1): L1 (side=-1), R2 (side=+1), L3 (side=-1)
  // Tripod B (2): R1 (side=+1), L2 (side=-1), R3 (side=+1)
  const legSpecs = [
    // Front pair (L1 / R1)
    {
      coxaX: 0.085 * thoraxLen,
      knee: [0.175 * thoraxLen, 0.045, 0.165],
      tibia: [0.245 * thoraxLen, -0.055, 0.245],
      foot: [0.295 * thoraxLen, -0.105, 0.275],
      pairIdx: 0,
    },
    // Mid pair (L2 / R2)
    {
      coxaX: -0.01 * thoraxLen,
      knee: [-0.03 * thoraxLen, 0.055, 0.195],
      tibia: [-0.065 * thoraxLen, -0.058, 0.285],
      foot: [-0.085 * thoraxLen, -0.105, 0.325],
      pairIdx: 1,
    },
    // Rear pair (L3 / R3)
    {
      coxaX: -0.105 * thoraxLen,
      knee: [-0.21 * thoraxLen, 0.062, 0.195],
      tibia: [-0.32 * thoraxLen, -0.052, 0.295],
      foot: [-0.385 * thoraxLen, -0.105, 0.34],
      pairIdx: 2,
    },
  ];

  const legScale = isQueen ? 1.18 : isMajor ? 1.12 : 1.0;

  for (const spec of legSpecs) {
    for (const side of [-1, 1]) {
      // Determine alternating tripod group (1 = Group A, 2 = Group B)
      const isGroupA = (spec.pairIdx % 2 === 0 && side === -1) || (spec.pairIdx % 2 === 1 && side === 1);
      const partKind = isGroupA ? 1 : 2;

      const coxa = new THREE.Vector3(spec.coxaX, -0.018, side * 0.052 * thoraxH);
      const knee = new THREE.Vector3(spec.knee[0] * legScale, spec.knee[1] * legScale, side * spec.knee[2] * legScale);
      const tibia = new THREE.Vector3(spec.tibia[0] * legScale, spec.tibia[1] * legScale, side * spec.tibia[2] * legScale);
      const foot = new THREE.Vector3(spec.foot[0] * legScale, spec.foot[1] * legScale, side * spec.foot[2] * legScale);

      const legGeo = buildTaperedTube(
        [coxa, knee, tibia, foot],
        (t) => {
          // Slightly thicker femur, slender tibia & delicate tarsus
          if (t < 0.35) return 0.0165 * legScale;
          if (t < 0.75) return (0.0135 - (t - 0.35) * 0.011) * legScale;
          return 0.0075 * legScale;
        },
        11,
        5
      );

      const maxReach = coxa.distanceTo(foot);
      parts.push(
        tagGeometry(
          legGeo,
          (x, y, z) => {
            const d = Math.hypot(x - coxa.x, y - coxa.y, z - coxa.z) / maxReach;
            // Subtle warm translucent amber-brown on tarsal tips
            const shade = 0.62 + d * 0.22;
            return [shade * 1.06, shade * 0.94, shade * 0.85];
          },
          (x, y, z) => {
            const d = Math.hypot(x - coxa.x, y - coxa.y, z - coxa.z);
            const flex = THREE.MathUtils.clamp(d / maxReach, 0, 1);
            return [partKind, flex, spec.coxaX, side];
          }
        )
      );
    }
  }

  return mergeTagged(parts);
}

// ---------------------------------------------------------------------------
// Botanical Fern Frond Sculptor (Arched rachis + 18 paired organic pinnae)
// ---------------------------------------------------------------------------

function buildFernFrondModel() {
  const parts = [];

  // Central arching rachis stem
  const stemPts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.06, 0.32, 0.02),
    new THREE.Vector3(0.24, 0.68, 0.05),
    new THREE.Vector3(0.56, 0.94, 0.06),
    new THREE.Vector3(0.92, 0.98, 0.02),
    new THREE.Vector3(1.22, 0.84, -0.02),
  ];
  const stemCurve = new THREE.CatmullRomCurve3(stemPts);
  const stemGeo = buildTaperedTube(stemPts, (t) => 0.016 * (1 - t * 0.72), 16, 5);
  parts.push(
    tagGeometry(
      stemGeo,
      (_x, y) => [0.22 + y * 0.08, 0.42 + y * 0.14, 0.16 + y * 0.06],
      () => [0, 0, 0, 0]
    )
  );

  // Paired leaflets (pinnae) along the arch
  const pairCount = 11;
  for (let i = 1; i <= pairCount; i++) {
    const t = 0.14 + (i / (pairCount + 1)) * 0.82;
    const origin = stemCurve.getPointAt(t);
    const tangent = stemCurve.getTangentAt(t).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const sideVec = new THREE.Vector3().crossVectors(tangent, up).normalize();

    // Leaflets widest around middle of frond, tapering at base and tip
    const envelope = Math.sin(Math.pow(t, 0.85) * Math.PI);
    const leafletLen = 0.28 * envelope + 0.04;
    const leafletW = 0.052 * envelope + 0.012;

    for (const side of [-1, 1]) {
      const p0 = origin.clone();
      const p1 = origin
        .clone()
        .addScaledVector(sideVec, side * leafletLen * 0.45)
        .addScaledVector(tangent, leafletLen * 0.25)
        .add(new THREE.Vector3(0, 0.02, 0));
      const p2 = origin
        .clone()
        .addScaledVector(sideVec, side * leafletLen)
        .addScaledVector(tangent, leafletLen * 0.42)
        .add(new THREE.Vector3(0, -0.025, 0));

      // Flat diamond-curved blade via custom triangles
      const midPerp = tangent.clone().multiplyScalar(leafletW);
      const bladeVerts = [
        p0.x, p0.y, p0.z,
        p1.x + midPerp.x, p1.y + midPerp.y + 0.008, p1.z + midPerp.z,
        p1.x - midPerp.x, p1.y - midPerp.y + 0.008, p1.z - midPerp.z,
        p2.x, p2.y, p2.z,
      ];
      // Double-sided triangles so foliage looks lush from any orbit angle
      const bladeIndices = [
        0, 1, 2,
        1, 3, 2,
        0, 2, 1,
        1, 2, 3,
      ];
      const bladeGeo = new THREE.BufferGeometry();
      bladeGeo.setAttribute('position', new THREE.Float32BufferAttribute(bladeVerts, 3));
      bladeGeo.setIndex(bladeIndices);
      bladeGeo.computeVertexNormals();

      parts.push(
        tagGeometry(
          bladeGeo,
          () => {
            const bright = 0.72 + t * 0.35;
            return [0.22 * bright, 0.56 * bright, 0.2 * bright];
          },
          () => [0, t, 0, side]
        )
      );
    }
  }

  return mergeTagged(parts);
}

// ---------------------------------------------------------------------------
// Gnarled Terrarium Driftwood Branch Sculptor
// ---------------------------------------------------------------------------

function buildDriftwoodModel() {
  const parts = [];

  const mainPts = [
    new THREE.Vector3(-1.35, -0.06, 0.18),
    new THREE.Vector3(-0.65, 0.14, -0.05),
    new THREE.Vector3(0.1, 0.22, 0.12),
    new THREE.Vector3(0.85, 0.38, -0.14),
    new THREE.Vector3(1.45, 0.62, -0.05),
  ];
  const branchPts = [
    new THREE.Vector3(-0.1, 0.2, 0.08),
    new THREE.Vector3(0.32, 0.45, 0.32),
    new THREE.Vector3(0.68, 0.76, 0.44),
  ];
  const rootPts = [
    new THREE.Vector3(-0.75, 0.1, 0.0),
    new THREE.Vector3(-1.05, 0.04, -0.28),
    new THREE.Vector3(-1.38, -0.08, -0.45),
  ];

  const woodColor = (x, y, z, _nx, ny) => {
    const grain = Math.sin(x * 14 + y * 22 + z * 9) * 0.07;
    const mossTint = ny > 0.65 ? 0.14 : 0;
    return [
      THREE.MathUtils.clamp(0.42 + grain - mossTint * 0.5, 0.15, 0.9),
      THREE.MathUtils.clamp(0.34 + grain + mossTint * 0.45, 0.15, 0.9),
      THREE.MathUtils.clamp(0.26 + grain - mossTint * 0.35, 0.12, 0.8),
    ];
  };

  for (const [pts, rBase, rTip] of [
    [mainPts, 0.13, 0.038],
    [branchPts, 0.075, 0.022],
    [rootPts, 0.082, 0.028],
  ]) {
    const geo = buildTaperedTube(
      pts,
      (t) => THREE.MathUtils.lerp(rBase, rTip, t) * (1 + Math.sin(t * 17) * 0.1),
      18,
      9
    );
    parts.push(tagGeometry(geo, woodColor, () => [0, 0, 0, 0]));
  }

  return mergeTagged(parts);
}

// ---------------------------------------------------------------------------
// Water-Worn Quartz / Granite Terrarium Stone Sculptor
// ---------------------------------------------------------------------------

function buildQuartzRockModel() {
  const geo = sculptedSphere(0.42, 0.24, 0.34, 16, 12, (v) => {
    const n1 = Math.sin(v.x * 4.2 + v.z * 3.1) * 0.12;
    const n2 = Math.cos(v.y * 5.5 - v.x * 2.8) * 0.08;
    const flatBottom = v.y < -0.35 ? -0.35 + (v.y + 0.35) * 0.35 : v.y;
    v.y = flatBottom;
    v.multiplyScalar(1.0 + n1 + n2);
  });
  return tagGeometry(
    geo,
    (x, y, z, _nx, ny) => {
      const vein = Math.pow(Math.abs(Math.sin(x * 16 + y * 11 - z * 9)), 12) * 0.22;
      const base = 0.54 + Math.max(0, ny) * 0.18 + vein;
      return [base * 1.03, base * 1.0, base * 0.95];
    },
    () => [0, 0, 0, 0]
  );
}

// ---------------------------------------------------------------------------
// Sculpted Brood Models (Curled Segmented Larva & Matte Silk Pupal Cocoon)
// ---------------------------------------------------------------------------

function buildBroodLarvaModel() {
  // C-shaped curled grub with 9 plump annulated segments tapering at head/tail
  const pts = [
    new THREE.Vector3(-0.11, 0.04, 0.03),
    new THREE.Vector3(-0.08, -0.04, 0.01),
    new THREE.Vector3(0.0, -0.07, 0.0),
    new THREE.Vector3(0.085, -0.035, -0.01),
    new THREE.Vector3(0.115, 0.045, -0.02),
  ];
  const geo = buildTaperedTube(
    pts,
    (t) => {
      const envelope = Math.sin(Math.pow(t, 0.85) * Math.PI);
      const segRipple = 1.0 + Math.sin(t * Math.PI * 16) * 0.11;
      return (0.028 + 0.048 * envelope) * segRipple;
    },
    20,
    8,
    true
  );
  return tagGeometry(
    geo,
    (x, y, _z, _nx, ny) => {
      const segShade = 0.94 + Math.sin(x * 52) * 0.05;
      const dorsal = 0.88 + Math.max(0, ny) * 0.14;
      const belly = y < -0.03 ? 0.92 : 1.0;
      return [
        Math.min(1, 0.96 * dorsal * segShade * belly),
        Math.min(1, 0.91 * dorsal * segShade * belly),
        Math.min(1, 0.78 * dorsal * segShade * belly),
      ];
    },
    () => [0, 0, 0, 0]
  );
}

function buildBroodPupaModel() {
  // Elongated matte silk cocoon with subtle woven ridges and dark meconium tip
  const geo = sculptedSphere(0.14, 0.072, 0.072, 16, 12, (v) => {
    const weave = Math.sin(v.x * 18 + Math.atan2(v.z, v.y) * 4) * 0.028;
    const taper = 1.0 - Math.pow(Math.abs(v.x), 3.0) * 0.18;
    v.y *= taper * (1.0 + weave);
    v.z *= taper * (1.0 + weave);
  });
  return tagGeometry(
    geo,
    (x, _y, _z, _nx, ny) => {
      const meconium = x < -0.095 ? 0.58 : 1.0;
      const silk = (0.84 + Math.max(0, ny) * 0.14) * meconium;
      return [silk * 0.92, silk * 0.81, silk * 0.63];
    },
    () => [0, 0, 0, 0]
  );
}

// ---------------------------------------------------------------------------
// Sculpted Food Drop Models (Botanical Seed, Protein Morsel, Leaf Cutting)
// ---------------------------------------------------------------------------

function buildFoodSeedModel() {
  // Tapered botanical achene/seed with longitudinal hull ribs and pointed hilum
  const geo = sculptedSphere(0.23, 0.115, 0.145, 16, 12, (v) => {
    const angle = Math.atan2(v.z, v.y);
    const ribs = Math.sin(angle * 7) * 0.065 * (1.0 - v.x * v.x);
    // Pointed apical tip (+X), fuller rounded base (-X)
    const tipTaper = v.x > 0 ? 1.0 - v.x * 0.48 : 1.0 - Math.abs(v.x) * 0.12;
    v.y *= tipTaper * (1.0 + ribs);
    v.z *= tipTaper * (1.0 + ribs);
  });
  return tagGeometry(
    geo,
    (x, y, z, _nx, ny) => {
      const angle = Math.atan2(z, y);
      const stripe = 0.84 + 0.16 * Math.cos(angle * 7);
      const tipLight = x > 0.1 ? 1.12 : 1.0;
      const shade = (0.76 + Math.max(0, ny) * 0.24) * stripe * tipLight;
      return [
        Math.min(1, shade * 0.94),
        Math.min(1, shade * 0.72),
        Math.min(1, shade * 0.34),
      ];
    },
    () => [0, 0, 0, 0]
  );
}

function buildFoodProteinModel() {
  // Organic multi-lobed insect protein morsel
  const parts = [];
  const mainLobe = sculptedSphere(0.19, 0.135, 0.155, 14, 10, (v) => {
    const bump =
      Math.sin(v.x * 5.2 + v.z * 4.7) * 0.12 + Math.cos(v.y * 6.1 - v.x * 3.8) * 0.09;
    v.multiplyScalar(1.0 + bump);
    if (v.y < -0.45) v.y = -0.45 + (v.y + 0.45) * 0.4;
  });
  parts.push(
    tagGeometry(
      mainLobe,
      (x, y, _z, _nx, ny) => {
        const marb = 0.9 + Math.sin(x * 22 + y * 18) * 0.08;
        const shade = (0.76 + Math.max(0, ny) * 0.22) * marb;
        return [shade * 0.92, shade * 0.52, shade * 0.46];
      },
      () => [0, 0, 0, 0]
    )
  );

  const sideLobe = sculptedSphere(0.11, 0.095, 0.105, 10, 8, (v) => {
    v.multiplyScalar(1.0 + Math.sin(v.x * 4 + v.y * 5) * 0.1);
  });
  sideLobe.translate(0.11, -0.02, 0.075);
  parts.push(
    tagGeometry(
      sideLobe,
      (_x, _y, _z, _nx, ny) => {
        const shade = 0.74 + Math.max(0, ny) * 0.22;
        return [shade * 0.86, shade * 0.46, shade * 0.42];
      },
      () => [0, 0, 0, 0]
    )
  );
  return mergeTagged(parts);
}

function buildFoodLeafModel() {
  // Gently curled serrated leaf cutting with central midrib
  const segU = 10;
  const segV = 6;
  const verts = [];
  const indices = [];

  for (let iu = 0; iu <= segU; iu++) {
    const u = iu / segU; // 0..1 along leaf length
    const lx = (u - 0.5) * 0.62;
    const widthEnv = Math.sin(Math.pow(u, 0.85) * Math.PI);
    const serration = 1.0 + Math.sin(u * Math.PI * 10) * 0.12;
    const halfW = (0.04 + 0.2 * widthEnv) * serration;
    const archY = Math.sin(u * Math.PI) * 0.065 - u * 0.02;

    for (let iv = 0; iv <= segV; iv++) {
      const v = (iv / segV) * 2 - 1; // -1..+1 across leaf width
      const lz = v * halfW;
      // Subtle trough along central midrib + upward edge curl
      const curlY = Math.abs(v) * 0.032 + v * v * 0.025;
      verts.push(lx, archY + curlY, lz);
    }
  }

  const stride = segV + 1;
  for (let iu = 0; iu < segU; iu++) {
    for (let iv = 0; iv < segV; iv++) {
      const a = iu * stride + iv;
      const b = (iu + 1) * stride + iv;
      const c = (iu + 1) * stride + (iv + 1);
      const d = iu * stride + (iv + 1);
      indices.push(a, b, d, b, c, d);
      // Backface for clean double-sided visibility from any orbit angle
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  return tagGeometry(
    geo,
    (x, _y, z) => {
      const midrib = Math.exp(-z * z * 420) * 0.16;
      const vein = Math.sin(x * 38 + Math.abs(z) * 24) * 0.04;
      return [
        THREE.MathUtils.clamp(0.24 + midrib + vein, 0.1, 0.9),
        THREE.MathUtils.clamp(0.72 + midrib * 0.8 + vein, 0.2, 0.95),
        THREE.MathUtils.clamp(0.28 + midrib * 0.4 + vein, 0.1, 0.8),
      ];
    },
    () => [0, 0, 0, 0]
  );
}

// ---------------------------------------------------------------------------
// Minimal Spec-Compliant Binary glTF 2.0 (.glb) Writer (Zero DOM Dependency)
// ---------------------------------------------------------------------------

function writeGLB(geometry, outPath, meshName) {
  const posArr = new Float32Array(geometry.attributes.position.array);
  const nrmArr = new Float32Array(geometry.attributes.normal.array);
  const colArr = new Float32Array(geometry.attributes.color.array);
  const animArr = new Float32Array(geometry.attributes._anim.array);
  const count = posArr.length / 3;

  const useUint16 = count <= 65535;
  const idxArr = geometry.index
    ? useUint16
      ? new Uint16Array(geometry.index.array)
      : new Uint32Array(geometry.index.array)
    : null;

  // Compute POSITION min/max required by glTF 2.0 spec
  const minPos = [Infinity, Infinity, Infinity];
  const maxPos = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const x = posArr[i * 3];
    const y = posArr[i * 3 + 1];
    const z = posArr[i * 3 + 2];
    if (x < minPos[0]) minPos[0] = x;
    if (y < minPos[1]) minPos[1] = y;
    if (z < minPos[2]) minPos[2] = z;
    if (x > maxPos[0]) maxPos[0] = x;
    if (y > maxPos[1]) maxPos[1] = y;
    if (z > maxPos[2]) maxPos[2] = z;
  }

  const chunkEntries = [
    { buf: Buffer.from(posArr.buffer), target: 34962 }, // ARRAY_BUFFER
    { buf: Buffer.from(nrmArr.buffer), target: 34962 },
    { buf: Buffer.from(colArr.buffer), target: 34962 },
    { buf: Buffer.from(animArr.buffer), target: 34962 },
  ];
  if (idxArr) {
    chunkEntries.push({ buf: Buffer.from(idxArr.buffer), target: 34963 }); // ELEMENT_ARRAY_BUFFER
  }

  const bufferViews = [];
  const paddedChunks = [];
  let byteOffset = 0;
  for (const { buf, target } of chunkEntries) {
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: buf.byteLength,
      target,
    });
    paddedChunks.push(buf);
    byteOffset += buf.byteLength;
    const pad = (4 - (byteOffset % 4)) % 4;
    if (pad > 0) {
      paddedChunks.push(Buffer.alloc(pad));
      byteOffset += pad;
    }
  }

  const binBuffer = Buffer.concat(paddedChunks);

  const primitive = {
    attributes: {
      POSITION: 0,
      NORMAL: 1,
      COLOR_0: 2,
      _ANIM: 3,
    },
    mode: 4, // TRIANGLES
  };
  const accessors = [
    {
      bufferView: 0,
      componentType: 5126, // FLOAT
      count,
      type: 'VEC3',
      min: minPos,
      max: maxPos,
    },
    {
      bufferView: 1,
      componentType: 5126,
      count,
      type: 'VEC3',
    },
    {
      bufferView: 2,
      componentType: 5126,
      count,
      type: 'VEC3',
    },
    {
      bufferView: 3,
      componentType: 5126,
      count,
      type: 'VEC4',
    },
  ];
  if (idxArr) {
    primitive.indices = 4;
    accessors.push({
      bufferView: 4,
      componentType: useUint16 ? 5123 : 5125, // UNSIGNED_SHORT or UNSIGNED_INT
      count: idxArr.length,
      type: 'SCALAR',
    });
  }

  const gltf = {
    asset: { version: '2.0', generator: 'Formicarium Lab Procedural Sculptor v2' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: meshName }],
    meshes: [
      {
        name: meshName,
        primitives: [primitive],
      },
    ],
    buffers: [{ byteLength: binBuffer.byteLength }],
    bufferViews,
    accessors,
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.byteLength % 4)) % 4;
  if (jsonPad > 0) {
    jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]); // space-padded per glTF spec
  }

  const totalLength = 12 + 8 + jsonBuf.byteLength + 8 + binBuffer.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4); // version 2
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.byteLength, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuffer.byteLength, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  const glb = Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuffer]);
  fs.writeFileSync(outPath, glb);
  const tris = idxArr ? idxArr.length / 3 : count / 3;
  console.log(
    `Generated ${path.basename(outPath)} (${count} vertices, ${tris} tris, ${(glb.byteLength / 1024).toFixed(1)} KB)`
  );
}

// ---------------------------------------------------------------------------
// Generate all GLB models
// ---------------------------------------------------------------------------

writeGLB(buildAntModel('minor'), path.join(OUT_DIR, 'ant_minor.glb'), 'AntMinorWorker');
writeGLB(buildAntModel('major'), path.join(OUT_DIR, 'ant_major.glb'), 'AntMajorSoldier');
writeGLB(buildAntModel('queen'), path.join(OUT_DIR, 'ant_queen.glb'), 'AntQueen');
writeGLB(buildFernFrondModel(), path.join(OUT_DIR, 'fern_frond.glb'), 'FernFrond');
writeGLB(buildDriftwoodModel(), path.join(OUT_DIR, 'driftwood.glb'), 'DriftwoodBranch');
writeGLB(buildQuartzRockModel(), path.join(OUT_DIR, 'quartz_rock.glb'), 'QuartzRock');
writeGLB(buildBroodLarvaModel(), path.join(OUT_DIR, 'brood_larva.glb'), 'BroodLarva');
writeGLB(buildBroodPupaModel(), path.join(OUT_DIR, 'brood_pupa.glb'), 'BroodPupa');
writeGLB(buildFoodSeedModel(), path.join(OUT_DIR, 'food_seed.glb'), 'FoodSeed');
writeGLB(buildFoodProteinModel(), path.join(OUT_DIR, 'food_protein.glb'), 'FoodProtein');
writeGLB(buildFoodLeafModel(), path.join(OUT_DIR, 'food_leaf.glb'), 'FoodLeaf');
