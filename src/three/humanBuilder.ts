import * as THREE from 'three';
import {
  CharacterParams,
  FabricFinish,
  PoseId,
  ViewMode,
} from '../types/character';
import {
  createFabricBumpTexture,
  createFaceAlbedoTexture,
  createHairCardAlphaTexture,
  createHairStrandTexture,
  createIrisTexture,
  createSkinTextures,
} from './proceduralTextures';

interface LoftRing {
  y: number;
  rx: number;
  rz: number;
  ox?: number;
  oz?: number;
  mod?: (theta: number, nx: number, nz: number) => number;
  frontBias?: number;
  backBias?: number;
}

function createLoftedGeometry(
  rings: LoftRing[],
  radialSegments = 30,
  capBottom = true,
  capTop = true
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const rowStride = radialSegments + 1;

  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const v = rings.length > 1 ? i / (rings.length - 1) : 0;
    const ox = r.ox ?? 0;
    const oz = r.oz ?? 0;

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const nx = Math.cos(theta);
      const nz = Math.sin(theta);

      const m = r.mod ? r.mod(theta, nx, nz) : 1.0;
      let zScale = r.rz;
      if (nz > 0 && r.frontBias) zScale *= r.frontBias;
      if (nz < 0 && r.backBias) zScale *= r.backBias;

      const x = ox + nx * r.rx * m;
      const z = oz + nz * zScale * m;
      positions.push(x, r.y, z);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * rowStride + j;
      const b = a + 1;
      const c = (i + 1) * rowStride + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  if (capBottom && rings.length > 0) {
    const first = rings[0];
    const centerIdx = positions.length / 3;
    positions.push(first.ox ?? 0, first.y, first.oz ?? 0);
    uvs.push(0.5, 0);
    for (let j = 0; j < radialSegments; j++) {
      indices.push(centerIdx, j, j + 1);
    }
  }

  if (capTop && rings.length > 0) {
    const lastIdx = rings.length - 1;
    const last = rings[lastIdx];
    const centerIdx = positions.length / 3;
    positions.push(last.ox ?? 0, last.y, last.oz ?? 0);
    uvs.push(0.5, 1);
    const start = lastIdx * rowStride;
    for (let j = 0; j < radialSegments; j++) {
      indices.push(centerIdx, start + j + 1, start + j);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a curved tapered strip geometry suitable for feathery hair cards. */
function createHairCardGeometry(
  curve: THREE.CatmullRomCurve3,
  widthTop: number,
  widthBottom: number,
  segments = 10
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const _p = new THREE.Vector3();
  const _t = new THREE.Vector3();
  const _n = new THREE.Vector3();
  const _side = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i <= segments; i++) {
    const v = i / segments;
    curve.getPoint(v, _p);
    curve.getTangent(v, _t).normalize();

    // Outward normal approximately pointing away from skull center
    _n.copy(_p).normalize();
    _side.crossVectors(_t, _n).normalize();
    if (_side.lengthSq() < 0.001) {
      _side.crossVectors(_t, _up).normalize();
    }

    const halfW = THREE.MathUtils.lerp(widthTop, widthBottom, v) * 0.5;
    // Slight crown arch across card width for volume
    const leftX = _p.x - _side.x * halfW;
    const leftY = _p.y - _side.y * halfW;
    const leftZ = _p.z - _side.z * halfW;

    const midX = _p.x + _n.x * halfW * 0.22;
    const midY = _p.y + _n.y * halfW * 0.22;
    const midZ = _p.z + _n.z * halfW * 0.22;

    const rightX = _p.x + _side.x * halfW;
    const rightY = _p.y + _side.y * halfW;
    const rightZ = _p.z + _side.z * halfW;

    positions.push(leftX, leftY, leftZ, midX, midY, midZ, rightX, rightY, rightZ);
    uvs.push(0, 1 - v, 0.5, 1 - v, 1, 1 - v);
  }

  for (let i = 0; i < segments; i++) {
    const r = i * 3;
    const n = (i + 1) * 3;
    indices.push(r, n, r + 1, r + 1, n, n + 1);
    indices.push(r + 1, n + 1, r + 2, r + 2, n + 1, n + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildSculptedHeadGeometry(params: CharacterParams): THREE.BufferGeometry {
  const { face, body } = params;
  const arch =
    body.archetype === 'masculine' ? 1 : body.archetype === 'feminine' ? -1 : 0;

  const geo = new THREE.SphereGeometry(0.098, 48, 38);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  const headWidth = 0.88 + face.width * 0.1 + arch * 0.03;
  const jawWidth = 0.88 + face.jawWidth * 0.16 + arch * 0.07;
  const chinLen = 1.0 + face.chinLength * 0.18;
  const cheek = 0.0085 + face.cheekbones * 0.0095 - arch * 0.002;
  const craniumScale = 1.04 + body.build * 0.03;

  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const ny = v.y / 0.098;
    const nx = v.x / 0.098;
    const nz = v.z / 0.098;

    let x = v.x * headWidth;
    let y = v.y * 1.24;
    let z = v.z * 1.08;

    // Flatten temples subtly for realistic cranial plane
    if (ny > -0.1 && ny < 0.56 && Math.abs(nx) > 0.62 && nz > -0.22) {
      x *= 0.935;
    }

    // Cranial vault / occipital rounding at back
    if (ny > 0.14 && nz < -0.1) {
      z -= 0.015 * Math.sin(Math.min(1, (ny - 0.14) * 1.2) * Math.PI);
      x *= craniumScale;
    }

    // Forehead plane slope
    if (ny > 0.3 && nz > 0.2) {
      z -= (ny - 0.3) * 0.019 * nz;
    }

    // Subtle brow ridge & glabella dip
    if (ny > 0.15 && ny < 0.37 && nz > 0.4) {
      const browBand = Math.exp(-Math.pow((ny - 0.25) / 0.085, 2));
      const horiz = Math.exp(-Math.pow(Math.abs(nx) / 0.72, 2));
      const glabellaDip = 1 - 0.3 * Math.exp(-Math.pow(nx / 0.12, 2));
      z += browBand * horiz * glabellaDip * (0.0085 + arch * 0.003);
    }

    // Eye socket recesses
    if (nz > 0.4 && ny > -0.05 && ny < 0.23) {
      const socketY = Math.exp(-Math.pow((ny - 0.10) / 0.082, 2));
      const socketXL = Math.exp(-Math.pow((nx + 0.33) / 0.20, 2));
      const socketXR = Math.exp(-Math.pow((nx - 0.33) / 0.20, 2));
      z -= (socketXL + socketXR) * socketY * 0.0145;
    }

    // Zygomatic cheekbone arches
    if (nz > 0.12 && ny > -0.26 && ny < 0.09) {
      const cY = Math.exp(-Math.pow((ny + 0.075) / 0.115, 2));
      const cX = Math.exp(-Math.pow((Math.abs(nx) - 0.56) / 0.23, 2));
      z += cY * cX * cheek * 0.92;
      x += Math.sign(nx) * cY * cX * cheek * 0.88;
    }

    // Integrated subtle nasolabial mound around mouth so lips blend seamlessly
    if (nz > 0.55 && ny > -0.58 && ny < -0.2) {
      const moundY = Math.exp(-Math.pow((ny + 0.40) / 0.16, 2));
      const moundX = Math.exp(-Math.pow(nx / 0.36, 2));
      z += moundY * moundX * 0.0075;
    }

    // Lower face taper into jawline & defined chin
    if (ny < 0) {
      const t = Math.min(1, -ny);
      const jawFactor = THREE.MathUtils.lerp(1.0, jawWidth * 0.61, Math.pow(t, 1.15));
      x *= jawFactor;
      if (nz > 0) {
        y *= 1.0 + Math.pow(t, 1.42) * 0.145 * chinLen;
        const chinSpot =
          Math.exp(-Math.pow(nx / 0.30, 2)) *
          Math.exp(-Math.pow((ny + 0.86) / 0.22, 2));
        z += chinSpot * (0.0135 + face.chinLength * 0.008 + arch * 0.003);
      } else {
        // Under-jaw tuck so neck connects organically
        y += Math.pow(t, 1.28) * 0.025 * Math.max(0, -nz);
      }
      // Gonial jaw angle
      const gonial =
        Math.exp(-Math.pow((ny + 0.44) / 0.18, 2)) *
        Math.exp(-Math.pow((Math.abs(nx) - 0.72) / 0.2, 2));
      x += Math.sign(nx) * gonial * (0.005 + face.jawWidth * 0.006 + arch * 0.0045);
    }

    // Cheek fullness from build slider
    if (ny > -0.58 && ny < -0.1 && nz > 0.25) {
      const fullness =
        Math.exp(-Math.pow((ny + 0.3) / 0.2, 2)) *
        Math.exp(-Math.pow((Math.abs(nx) - 0.48) / 0.26, 2));
      x += Math.sign(nx) * fullness * Math.max(-0.003, body.build * 0.009);
      z += fullness * Math.max(-0.002, body.build * 0.006);
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

function buildHandGroup(
  side: -1 | 1,
  skinMat: THREE.MeshPhysicalMaterial,
  scaleFactor: number
): THREE.Group {
  const hand = new THREE.Group();
  hand.scale.setScalar(scaleFactor);

  // Sculpted palm with subtle knuckle swell
  const palmGeo = new THREE.BoxGeometry(0.068, 0.082, 0.022, 4, 4, 2);
  const pPos = palmGeo.attributes.position as THREE.BufferAttribute;
  const tv = new THREE.Vector3();
  for (let i = 0; i < pPos.count; i++) {
    tv.fromBufferAttribute(pPos, i);
    const ty = (tv.y + 0.041) / 0.082;
    tv.x *= 0.8 + Math.sin(ty * Math.PI * 0.85) * 0.25;
    tv.z *= 0.9 - ty * 0.12 + (ty > 0.72 ? 0.1 : 0);
    pPos.setXYZ(i, tv.x, tv.y, tv.z);
  }
  palmGeo.computeVertexNormals();
  const palm = new THREE.Mesh(palmGeo, skinMat);
  palm.position.set(0, -0.041, 0);
  palm.castShadow = true;
  palm.receiveShadow = true;
  hand.add(palm);

  // Four articulated tapered fingers with gentle natural curl
  const fingerSpecs = [
    { x: -0.024, len: 0.066, r: 0.0080, spread: -0.04, curl: 0.18 },
    { x: -0.008, len: 0.075, r: 0.0084, spread: -0.01, curl: 0.22 },
    { x: 0.009, len: 0.070, r: 0.0079, spread: 0.02, curl: 0.26 },
    { x: 0.025, len: 0.056, r: 0.0069, spread: 0.06, curl: 0.30 },
  ];
  fingerSpecs.forEach((f) => {
    const fRoot = new THREE.Group();
    fRoot.position.set(f.x * side, -0.08, 0.002);
    fRoot.rotation.z = f.spread * side;
    fRoot.rotation.x = f.curl * 0.5;
    hand.add(fRoot);

    const prox = new THREE.Mesh(
      new THREE.CylinderGeometry(f.r * 0.84, f.r, f.len * 0.55, 10),
      skinMat
    );
    prox.position.set(0, -f.len * 0.275, 0);
    prox.castShadow = true;
    fRoot.add(prox);

    const distPivot = new THREE.Group();
    distPivot.position.set(0, -f.len * 0.55, 0);
    distPivot.rotation.x = f.curl * 0.7;
    fRoot.add(distPivot);

    const dist = new THREE.Mesh(
      new THREE.CylinderGeometry(f.r * 0.66, f.r * 0.82, f.len * 0.45, 10),
      skinMat
    );
    dist.position.set(0, -f.len * 0.225, 0);
    dist.castShadow = true;
    distPivot.add(dist);

    const tip = new THREE.Mesh(new THREE.SphereGeometry(f.r * 0.66, 10, 8), skinMat);
    tip.position.set(0, -f.len * 0.45, 0);
    distPivot.add(tip);
  });

  // Thumb
  const thumbGeo = new THREE.CylinderGeometry(0.0074, 0.0104, 0.054, 10);
  const thumb = new THREE.Mesh(thumbGeo, skinMat);
  thumb.position.set(-0.036 * side, -0.044, 0.016);
  thumb.rotation.z = -0.58 * side;
  thumb.rotation.x = 0.42;
  thumb.castShadow = true;
  hand.add(thumb);

  const thumbTip = new THREE.Mesh(new THREE.SphereGeometry(0.0074, 10, 8), skinMat);
  thumbTip.position.set(0, -0.027, 0);
  thumb.add(thumbTip);

  return hand;
}

function buildFootGroup(
  side: -1 | 1,
  skinMat: THREE.MeshPhysicalMaterial,
  shoeType: CharacterParams['clothing']['shoes'],
  shoeColor: string,
  footScale: number
): THREE.Group {
  const foot = new THREE.Group();
  foot.scale.setScalar(footScale);

  const footLength = 0.245;
  const footProfile = createLoftedGeometry(
    [
      { y: -0.02, rx: 0.036, rz: 0.044, oz: -0.01 },
      { y: 0.04, rx: 0.039, rz: 0.048, oz: 0.01 },
      { y: 0.11, rx: 0.044, rz: 0.036, oz: -0.004 },
      { y: 0.18, rx: 0.046, rz: 0.028, oz: -0.012 },
      { y: 0.23, rx: 0.034, rz: 0.018, oz: -0.018 },
    ],
    20,
    true,
    true
  );
  footProfile.rotateX(Math.PI / 2);
  footProfile.translate(0, 0.026, -0.035);

  if (shoeType === 'none') {
    const bare = new THREE.Mesh(footProfile, skinMat);
    bare.castShadow = true;
    bare.receiveShadow = true;
    foot.add(bare);
    return foot;
  }

  const upperMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(shoeColor),
    roughness: shoeType === 'boots' ? 0.34 : 0.62,
    metalness: shoeType === 'boots' ? 0.06 : 0.02,
    clearcoat: shoeType === 'boots' ? 0.34 : 0.06,
    clearcoatRoughness: 0.34,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(shoeColor).multiplyScalar(0.72),
    roughness: 0.72,
    metalness: 0.02,
  });

  const soleMat = new THREE.MeshStandardMaterial({
    color: shoeType === 'boots' ? new THREE.Color('#191a1d') : new THREE.Color('#e5e7eb'),
    roughness: 0.84,
    metalness: 0.0,
  });

  const upper = new THREE.Mesh(footProfile, upperMat);
  upper.scale.set(1.08, 1.12, 1.04);
  upper.position.y = 0.012;
  upper.castShadow = true;
  upper.receiveShadow = true;
  foot.add(upper);

  // Midsole / sole grounded at y = 0
  const soleGeo = new THREE.BoxGeometry(
    0.098,
    shoeType === 'boots' ? 0.028 : 0.022,
    footLength + 0.016,
    2,
    1,
    6
  );
  const sPos = soleGeo.attributes.position as THREE.BufferAttribute;
  const tv = new THREE.Vector3();
  for (let i = 0; i < sPos.count; i++) {
    tv.fromBufferAttribute(sPos, i);
    const tz = (tv.z + footLength * 0.5) / footLength;
    const widthCurve = tz > 0.72 ? 0.78 + (1 - tz) * 0.7 : tz < 0.2 ? 0.82 + tz : 1.0;
    tv.x *= widthCurve;
    if (tz > 0.8 && tv.y > 0) tv.y *= 0.85;
    sPos.setXYZ(i, tv.x, tv.y, tv.z);
  }
  soleGeo.computeVertexNormals();
  const sole = new THREE.Mesh(soleGeo, soleMat);
  sole.position.set(side * 0.002, shoeType === 'boots' ? 0.014 : 0.011, 0.07);
  sole.castShadow = true;
  sole.receiveShadow = true;
  foot.add(sole);

  // Lacing eyelets / tongue bars
  const laceMat = new THREE.MeshStandardMaterial({
    color: shoeType === 'boots' ? new THREE.Color('#202226') : new THREE.Color('#f3f4f6'),
    roughness: 0.78,
  });
  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.0045, 0.007), laceMat);
    bar.position.set(0, 0.056 + t * 0.022, 0.095 - t * 0.05);
    bar.rotation.x = 0.42;
    foot.add(bar);
  }

  // Toe bumper & heel counter
  const heelTab = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.044, 0.016), accentMat);
  heelTab.position.set(0, 0.052, -0.045);
  foot.add(heelTab);

  if (shoeType === 'boots') {
    const shaft = new THREE.Mesh(
      createLoftedGeometry(
        [
          { y: 0.02, rx: 0.052, rz: 0.062 },
          { y: 0.12, rx: 0.050, rz: 0.056 },
          { y: 0.19, rx: 0.054, rz: 0.058 },
        ],
        20,
        false,
        true
      ),
      upperMat
    );
    shaft.position.set(0, 0.01, -0.005);
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    foot.add(shaft);

    const welt = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.006, 0.258), accentMat);
    welt.position.set(side * 0.002, 0.026, 0.068);
    foot.add(welt);
  } else {
    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.044, 0.011, 8, 18),
      accentMat
    );
    collar.rotation.x = Math.PI / 2 - 0.15;
    collar.position.set(0, 0.076, -0.005);
    foot.add(collar);
  }

  return foot;
}

function buildHairGroup(
  params: CharacterParams,
  hairMat: THREE.MeshPhysicalMaterial,
  hairCardMat: THREE.MeshPhysicalMaterial
): THREE.Group {
  const hair = new THREE.Group();
  const { style, volume, length } = params.hair;
  if (style === 'none') return hair;

  const wScale = (0.9 + params.face.width * 0.09) * volume;

  if (style === 'buzz') {
    const capGeo = new THREE.SphereGeometry(0.104, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.61);
    const cap = new THREE.Mesh(capGeo, hairMat);
    cap.scale.set(0.94 * wScale, 1.19, 1.09);
    cap.position.set(0, 0.016, -0.011);
    cap.rotation.x = -0.17;
    cap.castShadow = true;
    hair.add(cap);
    return hair;
  }

  // Base inner volume shell preventing scalp gaps beneath layered cards
  const crownGeo = new THREE.SphereGeometry(0.107, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.63);
  const cPos = crownGeo.attributes.position as THREE.BufferAttribute;
  const tv = new THREE.Vector3();
  for (let i = 0; i < cPos.count; i++) {
    tv.fromBufferAttribute(cPos, i);
    if (tv.z > 0.04 && tv.y < 0.03) {
      tv.y += 0.025;
      tv.z -= 0.008;
    }
    cPos.setXYZ(i, tv.x, tv.y, tv.z);
  }
  crownGeo.computeVertexNormals();
  const crown = new THREE.Mesh(crownGeo, hairMat);
  crown.scale.set(0.96 * wScale, 1.19 * (0.96 + (volume - 1) * 0.22), 1.11 * volume);
  crown.position.set(0, 0.021, -0.015);
  crown.rotation.x = -0.16;
  crown.castShadow = true;
  crown.receiveShadow = true;
  hair.add(crown);

  if (style === 'short') {
    // Layered feathery swept cards across top & crown
    for (let i = -4; i <= 4; i++) {
      const f = i / 4;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(f * 0.072 * wScale, 0.095 - Math.abs(f) * 0.016, 0.068 - Math.abs(f) * 0.018),
        new THREE.Vector3(f * 0.078 * wScale + 0.008, 0.144 * volume - Math.abs(f) * 0.022, 0.012),
        new THREE.Vector3(f * 0.082 * wScale, 0.105 - Math.abs(f) * 0.02, -0.088),
        new THREE.Vector3(f * 0.075 * wScale, 0.005, -0.118 * volume),
      ]);
      const card = new THREE.Mesh(
        createHairCardGeometry(curve, 0.048 * volume, 0.034 * volume, 10),
        hairCardMat
      );
      card.castShadow = true;
      hair.add(card);
    }
    // Side tapered fade cards
    ([-1, 1] as const).forEach((s) => {
      for (let j = 0; j < 2; j++) {
        const zOff = 0.015 - j * 0.045;
        const sideCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(s * 0.084 * wScale, 0.095, zOff),
          new THREE.Vector3(s * 0.102 * wScale, 0.045, zOff - 0.01),
          new THREE.Vector3(s * 0.098 * wScale, -0.018, zOff - 0.018),
        ]);
        const card = new THREE.Mesh(
          createHairCardGeometry(sideCurve, 0.042, 0.024, 8),
          hairCardMat
        );
        hair.add(card);
      }
    });
  } else if (style === 'medium' || style === 'bob') {
    const dropY = (style === 'bob' ? -0.115 : -0.17) * length;
    const count = 16;
    for (let i = 0; i < count; i++) {
      const a = Math.PI * 0.08 + (i / (count - 1)) * Math.PI * 0.84;
      const sx = Math.cos(a) * 0.099 * wScale;
      const sz = -Math.sin(a) * 0.112 * volume;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.65, 0.122, sz * 0.62),
        new THREE.Vector3(sx * 1.05, 0.03, sz * 1.05),
        new THREE.Vector3(sx * 1.15, dropY * 0.45, sz * 1.04 - 0.012),
        new THREE.Vector3(sx * 1.12, dropY, sz * 0.94 - 0.018),
      ]);
      const card = new THREE.Mesh(
        createHairCardGeometry(curve, 0.058 * volume, 0.042 * volume, 12),
        hairCardMat
      );
      card.castShadow = true;
      hair.add(card);
    }
    // Soft framing curtain bangs
    ([-1, 1] as const).forEach((s) => {
      for (let k = 0; k < 2; k++) {
        const bangCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(s * (0.02 + k * 0.018), 0.118, 0.072 - k * 0.012),
          new THREE.Vector3(s * (0.078 + k * 0.012) * wScale, 0.052, 0.054 - k * 0.01),
          new THREE.Vector3(s * (0.102 + k * 0.008) * wScale, -0.065 * length, 0.028 - k * 0.012),
        ]);
        const bang = new THREE.Mesh(
          createHairCardGeometry(bangCurve, 0.044 * volume, 0.028 * volume, 10),
          hairCardMat
        );
        bang.castShadow = true;
        hair.add(bang);
      }
    });
  } else if (style === 'ponytail' || style === 'updo') {
    if (style === 'updo') {
      const bun = new THREE.Mesh(
        new THREE.SphereGeometry(0.056 * volume, 16, 12),
        hairMat
      );
      bun.position.set(0, 0.088, -0.112);
      bun.scale.set(1.05, 0.92, 0.98);
      bun.castShadow = true;
      hair.add(bun);
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.044 * volume, 0.007, 8, 18),
        new THREE.MeshStandardMaterial({ color: 0x16181e, roughness: 0.72 })
      );
      band.position.set(0, 0.072, -0.095);
      band.rotation.x = 0.75;
      hair.add(band);
    } else {
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.026, 0.007, 8, 18),
        new THREE.MeshStandardMaterial({ color: 0x16181e, roughness: 0.72 })
      );
      band.position.set(0, 0.045, -0.125);
      band.rotation.x = 0.25;
      hair.add(band);

      for (let i = -3; i <= 3; i++) {
        const f = i / 3;
        const tailCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(f * 0.012, 0.048, -0.125),
          new THREE.Vector3(f * 0.026, 0.022, -0.175 - Math.abs(f) * 0.005),
          new THREE.Vector3(f * 0.042, -0.09 * length, -0.205 + Math.abs(f) * 0.012),
          new THREE.Vector3(f * 0.036, -0.23 * length, -0.175 + Math.abs(f) * 0.018),
        ]);
        const card = new THREE.Mesh(
          createHairCardGeometry(tailCurve, 0.046 * volume, 0.028 * volume, 12),
          hairCardMat
        );
        card.castShadow = true;
        hair.add(card);
      }
    }
  } else if (style === 'curly') {
    const puffGeo = new THREE.IcosahedronGeometry(0.036 * volume, 2);
    const placements: [number, number, number, number][] = [
      [0, 0.125, 0.02, 1.2],
      [-0.045, 0.118, 0.025, 1.05],
      [0.045, 0.118, 0.025, 1.05],
      [-0.082, 0.075, 0.0, 1.0],
      [0.082, 0.075, 0.0, 1.0],
      [-0.095, 0.035, -0.04, 0.95],
      [0.095, 0.035, -0.04, 0.95],
      [0, 0.122, -0.045, 1.25],
      [-0.055, 0.105, -0.068, 1.1],
      [0.055, 0.105, -0.068, 1.1],
      [0, 0.065, -0.105, 1.12],
      [-0.052, 0.04, -0.098, 1.0],
      [0.052, 0.04, -0.098, 1.0],
      [-0.062, 0.108, 0.05, 0.85],
      [0.062, 0.108, 0.05, 0.85],
      [0, 0.118, 0.062, 0.92],
      [-0.075, 0.082, 0.042, 0.88],
      [0.075, 0.082, 0.042, 0.88],
    ];
    placements.forEach(([px, py, pz, s]) => {
      const puff = new THREE.Mesh(puffGeo, hairMat);
      puff.position.set(px * wScale, py, pz * volume);
      puff.scale.setScalar(s * (0.9 + (length - 1) * 0.2));
      puff.castShadow = true;
      hair.add(puff);
    });
  }

  return hair;
}

function getFabricProps(finish: FabricFinish): {
  roughness: number;
  metalness: number;
  sheen: number;
  clearcoat: number;
  bumpScale: number;
} {
  switch (finish) {
    case 'satin':
      return { roughness: 0.36, metalness: 0.08, sheen: 0.95, clearcoat: 0.18, bumpScale: 0.002 };
    case 'leather':
      return { roughness: 0.32, metalness: 0.12, sheen: 0.15, clearcoat: 0.45, bumpScale: 0.004 };
    default:
      return { roughness: 0.88, metalness: 0.0, sheen: 0.52, clearcoat: 0.0, bumpScale: 0.0058 };
  }
}

export interface CharacterRig {
  root: THREE.Group;
  hipsPivot: THREE.Group;
  spinePivot: THREE.Group;
  chestPivot: THREE.Group;
  neckPivot: THREE.Group;
  headPivot: THREE.Group;
  leftShoulderPivot: THREE.Group;
  rightShoulderPivot: THREE.Group;
  leftElbowPivot: THREE.Group;
  rightElbowPivot: THREE.Group;
  leftHipPivot: THREE.Group;
  rightHipPivot: THREE.Group;
  leftKneePivot: THREE.Group;
  rightKneePivot: THREE.Group;
}

export class ParametricHumanBuilder {
  private maxAnisotropy: number;
  private skinTex: ReturnType<typeof createSkinTextures>;
  private fabricBump: THREE.CanvasTexture;
  private hairBump: THREE.CanvasTexture;
  private hairCardAlpha: THREE.CanvasTexture;
  private irisTex: THREE.CanvasTexture | null = null;
  private faceAlbedoTex: THREE.CanvasTexture | null = null;
  private currentEyeColor = '';
  private currentFaceKey = '';
  public rig: CharacterRig | null = null;

  private clayMat: THREE.MeshStandardMaterial;
  private normalMat: THREE.MeshNormalMaterial;
  private originalMaterials = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private wireframeBackup = new WeakMap<THREE.Material, boolean>();

  constructor(maxAnisotropy: number) {
    this.maxAnisotropy = maxAnisotropy;
    this.skinTex = createSkinTextures(maxAnisotropy);
    this.fabricBump = createFabricBumpTexture(maxAnisotropy);
    this.hairBump = createHairStrandTexture(maxAnisotropy);
    this.hairCardAlpha = createHairCardAlphaTexture(maxAnisotropy);

    this.clayMat = new THREE.MeshStandardMaterial({
      color: 0xc8c3bc,
      roughness: 0.62,
      metalness: 0.04,
    });
    this.normalMat = new THREE.MeshNormalMaterial();
  }

  public build(params: CharacterParams, viewMode: ViewMode = 'pbr'): THREE.Group {
    const { body, face, hair, clothing } = params;
    const arch =
      body.archetype === 'masculine' ? 1 : body.archetype === 'feminine' ? -1 : 0;

    const heightScale = body.heightCm / 176;
    const legLenFactor = 1.0 + body.legLength * 0.09;
    const armLenFactor = 1.0 + body.armLength * 0.085;

    // Materials
    const skinColor = new THREE.Color(face.skinTone);
    if (face.skinWarmth !== 0) {
      skinColor.offsetHSL(face.skinWarmth * -0.015, face.skinWarmth * 0.08, 0);
    }
    const effectiveRoughness = Math.min(
      0.86,
      Math.max(0.32, face.skinRoughness + face.ageFeel * 0.14)
    );

    const skinMat = new THREE.MeshPhysicalMaterial({
      color: skinColor,
      roughness: effectiveRoughness,
      metalness: 0.0,
      bumpMap: this.skinTex.bumpMap,
      bumpScale: 0.0012 + face.poreDetail * 0.0022 + face.ageFeel * 0.0015,
      roughnessMap: this.skinTex.roughnessMap,
      sheen: 0.25,
      sheenRoughness: 0.65,
      sheenColor: skinColor.clone().lerp(new THREE.Color('#ff9b85'), 0.45),
      clearcoat: 0.07,
      clearcoatRoughness: 0.64,
    });

    // Dedicated facial albedo color-zone map (blush, eye sockets, nose tip warmth, jaw shading)
    const faceKey = `${face.skinTone}|${face.skinWarmth.toFixed(2)}|${face.ageFeel.toFixed(2)}`;
    if (this.currentFaceKey !== faceKey || !this.faceAlbedoTex) {
      this.faceAlbedoTex?.dispose();
      this.faceAlbedoTex = createFaceAlbedoTexture(
        face.skinTone,
        face.skinWarmth,
        face.ageFeel,
        this.maxAnisotropy
      );
      this.faceAlbedoTex.wrapS = THREE.RepeatWrapping;
      // Align equirectangular canvas center u=0.5 with SphereGeometry +Z front (u=0.25)
      this.faceAlbedoTex.offset.x = 0.25;
      this.currentFaceKey = faceKey;
    }

    const headSkinMat = new THREE.MeshPhysicalMaterial({
      map: this.faceAlbedoTex,
      roughness: effectiveRoughness - 0.03,
      metalness: 0.0,
      bumpMap: this.skinTex.bumpMap,
      bumpScale: 0.0014 + face.poreDetail * 0.0025 + face.ageFeel * 0.0018,
      roughnessMap: this.skinTex.roughnessMap,
      sheen: 0.28,
      sheenRoughness: 0.62,
      sheenColor: skinColor.clone().lerp(new THREE.Color('#ff9882'), 0.48),
      clearcoat: 0.09,
      clearcoatRoughness: 0.56,
    });

    const lipColor = skinColor
      .clone()
      .lerp(new THREE.Color('#a6484e'), 0.50 - face.ageFeel * 0.08);
    const lipMat = new THREE.MeshPhysicalMaterial({
      color: lipColor,
      roughness: 0.34,
      metalness: 0.0,
      clearcoat: 0.34,
      clearcoatRoughness: 0.32,
    });

    if (this.currentEyeColor !== face.eyeColor || !this.irisTex) {
      this.irisTex?.dispose();
      this.irisTex = createIrisTexture(face.eyeColor, this.maxAnisotropy);
      this.currentEyeColor = face.eyeColor;
    }

    const eyeMat = new THREE.MeshPhysicalMaterial({
      map: this.irisTex,
      roughness: 0.05,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      ior: 1.4,
    });

    const lashMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(hair.color).multiplyScalar(0.45),
      roughness: 0.72,
    });

    const hairColor = new THREE.Color(hair.color);
    const hairMat = new THREE.MeshPhysicalMaterial({
      color: hairColor,
      roughness: hair.roughness,
      metalness: 0.06,
      bumpMap: this.hairBump,
      bumpScale: 0.004,
      sheen: 0.55,
      sheenRoughness: 0.45,
      sheenColor: hairColor.clone().lerp(new THREE.Color('#ffffff'), 0.32),
      side: THREE.DoubleSide,
    });

    const hairCardMat = new THREE.MeshPhysicalMaterial({
      color: hairColor,
      alphaMap: this.hairCardAlpha,
      alphaTest: 0.34,
      roughness: hair.roughness,
      metalness: 0.05,
      bumpMap: this.hairBump,
      bumpScale: 0.0035,
      sheen: 0.58,
      sheenRoughness: 0.44,
      sheenColor: hairColor.clone().lerp(new THREE.Color('#ffffff'), 0.35),
      side: THREE.DoubleSide,
    });

    const topFinish = getFabricProps(clothing.topFinish);
    const topMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(clothing.topColor),
      roughness: topFinish.roughness,
      metalness: topFinish.metalness,
      sheen: topFinish.sheen,
      sheenRoughness: 0.55,
      clearcoat: topFinish.clearcoat,
      clearcoatRoughness: 0.38,
      bumpMap: this.fabricBump,
      bumpScale: topFinish.bumpScale,
      side: THREE.DoubleSide,
    });

    const topTrimMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(clothing.topColor).multiplyScalar(0.84),
      roughness: Math.min(0.95, topFinish.roughness + 0.08),
      bumpMap: this.fabricBump,
      bumpScale: topFinish.bumpScale * 1.15,
    });

    const bottomFinish = getFabricProps(clothing.bottomFinish);
    const bottomMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(clothing.bottomColor),
      roughness: bottomFinish.roughness,
      metalness: bottomFinish.metalness,
      sheen: bottomFinish.sheen,
      sheenRoughness: 0.6,
      clearcoat: bottomFinish.clearcoat,
      clearcoatRoughness: 0.4,
      bumpMap: this.fabricBump,
      bumpScale: bottomFinish.bumpScale,
      side: THREE.DoubleSide,
    });

    const bottomTrimMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(clothing.bottomColor).multiplyScalar(0.82),
      roughness: Math.min(0.95, bottomFinish.roughness + 0.08),
    });

    // Anatomical dimensions (meters at height 1.76m)
    const hipWidth = 0.146 + body.hips * 0.032 + body.build * 0.034 - arch * 0.015;
    const waistWidth = 0.124 + body.waist * 0.03 + body.build * 0.044 - body.muscle * 0.01 + arch * 0.012;
    const chestWidth = 0.164 + body.chest * 0.028 + body.build * 0.03 + body.muscle * 0.028 + arch * 0.016;
    const shoulderWidth = 0.196 + body.shoulders * 0.032 + body.muscle * 0.022 + body.build * 0.016 + arch * 0.018;
    const torsoDepth = 0.107 + body.chest * 0.018 + body.build * 0.028 + body.muscle * 0.013;

    const hipHeight = 0.905 * legLenFactor;
    const legUpperLen = 0.43 * legLenFactor;
    const legLowerLen = 0.415 * legLenFactor;

    const root = new THREE.Group();
    root.name = 'GhostHumanParametricCharacter';

    const hipsPivot = new THREE.Group();
    hipsPivot.position.set(0, hipHeight, 0);
    root.add(hipsPivot);

    // Sculpted Pelvis with glute rounding & iliac taper
    const pelvisGeo = createLoftedGeometry(
      [
        { y: -0.06, rx: hipWidth * 0.72, rz: torsoDepth * 0.78, backBias: 1.15 },
        {
          y: 0.0,
          rx: hipWidth,
          rz: torsoDepth * 1.0,
          backBias: 1.24 + Math.max(0, -arch) * 0.1,
          mod: (_t, nx, nz) => (nz < -0.25 ? 1.0 + 0.05 * Math.abs(nx) : 1.0),
        },
        { y: 0.075, rx: hipWidth * 0.96, rz: torsoDepth * 0.94, backBias: 1.12 },
        { y: 0.14, rx: waistWidth * 1.04, rz: torsoDepth * 0.88 },
      ],
      32,
      true,
      false
    );
    const pelvisMesh = new THREE.Mesh(pelvisGeo, clothing.bottom === 'none' ? skinMat : bottomMat);
    pelvisMesh.castShadow = true;
    pelvisMesh.receiveShadow = true;
    hipsPivot.add(pelvisMesh);

    // Waistband / belt detail when wearing trousers
    if (clothing.bottom === 'trousers') {
      const waistband = new THREE.Mesh(
        createLoftedGeometry(
          [
            { y: 0.105, rx: waistWidth * 1.07, rz: torsoDepth * 0.92 },
            { y: 0.148, rx: waistWidth * 1.06, rz: torsoDepth * 0.91 },
          ],
          32,
          false,
          true
        ),
        bottomTrimMat
      );
      hipsPivot.add(waistband);
      const flySeam = new THREE.Mesh(
        new THREE.BoxGeometry(0.006, 0.135, 0.012),
        bottomTrimMat
      );
      flySeam.position.set(0, 0.055, torsoDepth * 0.92);
      hipsPivot.add(flySeam);
    }

    // Spine / Waist Pivot
    const spinePivot = new THREE.Group();
    spinePivot.position.set(0, 0.125, 0);
    hipsPivot.add(spinePivot);

    const torsoTopY = 0.42;
    const torsoMatChoice = clothing.top === 'none' ? skinMat : topMat;
    const bustBoost =
      arch < 0 ? 1.24 + body.chest * 0.12 : 1.0 + body.chest * 0.08 + body.muscle * 0.11;

    // Pectoral / sternal / shoulder blade modulation
    const chestMod = (_t: number, nx: number, nz: number) => {
      if (nz > 0.35) {
        // Subtle sternal groove between left & right chest
        const groove = 1.0 - (0.025 + body.muscle * 0.03) * Math.exp(-Math.pow(nx / 0.18, 2));
        return groove;
      }
      if (nz < -0.35) {
        // Subtle spine valley along back
        const spineDip = 1.0 - 0.032 * Math.exp(-Math.pow(nx / 0.2, 2));
        return spineDip;
      }
      return 1.0;
    };

    const torsoGeo = createLoftedGeometry(
      [
        { y: -0.015, rx: waistWidth * 1.03, rz: torsoDepth * 0.87 },
        { y: 0.07, rx: waistWidth, rz: torsoDepth * 0.86, oz: 0.004 },
        {
          y: 0.175,
          rx: THREE.MathUtils.lerp(waistWidth, chestWidth, 0.64),
          rz: torsoDepth * 0.96,
          oz: 0.006,
          mod: chestMod,
        },
        {
          y: 0.278,
          rx: chestWidth,
          rz: torsoDepth * 1.04,
          oz: 0.008,
          frontBias: bustBoost,
          mod: chestMod,
        },
        { y: 0.358, rx: shoulderWidth * 0.93, rz: torsoDepth * 0.86, oz: 0.002 },
        { y: torsoTopY, rx: 0.083 + body.muscle * 0.016, rz: 0.068, oz: -0.004 },
      ],
      34,
      false,
      true
    );
    const torsoMesh = new THREE.Mesh(torsoGeo, torsoMatChoice);
    torsoMesh.castShadow = true;
    torsoMesh.receiveShadow = true;
    spinePivot.add(torsoMesh);

    if (clothing.top === 'jacket') {
      const jacketGeo = createLoftedGeometry(
        [
          { y: -0.048, rx: waistWidth * 1.15, rz: torsoDepth * 1.02 },
          { y: 0.07, rx: waistWidth * 1.13, rz: torsoDepth * 1.03, oz: 0.006 },
          { y: 0.27, rx: chestWidth * 1.09, rz: torsoDepth * 1.14, oz: 0.01, frontBias: bustBoost * 0.98 },
          { y: 0.365, rx: shoulderWidth * 1.02, rz: torsoDepth * 0.96, oz: 0.002 },
          { y: 0.422, rx: 0.095 + body.muscle * 0.014, rz: 0.082, oz: -0.004 },
        ],
        32,
        true,
        true
      );
      const jacket = new THREE.Mesh(jacketGeo, topMat);
      jacket.castShadow = true;
      jacket.receiveShadow = true;
      spinePivot.add(jacket);

      // Hem rib trim
      const hem = new THREE.Mesh(
        createLoftedGeometry(
          [
            { y: -0.056, rx: waistWidth * 1.13, rz: torsoDepth * 1.0 },
            { y: -0.025, rx: waistWidth * 1.16, rz: torsoDepth * 1.03 },
          ],
          32,
          false,
          true
        ),
        topTrimMat
      );
      spinePivot.add(hem);

      // Stand-up collar
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.088, 0.095, 0.05, 24, 1, true, Math.PI * 0.2, Math.PI * 1.6),
        topTrimMat
      );
      collar.material = topTrimMat.clone();
      collar.material.side = THREE.DoubleSide;
      collar.position.set(0, 0.43, -0.006);
      spinePivot.add(collar);

      // Center storm placket + metallic zipper + pull tab
      const placket = new THREE.Mesh(
        new THREE.BoxGeometry(0.024, 0.45, 0.012),
        topTrimMat
      );
      placket.position.set(0, 0.185, torsoDepth * 1.05 + 0.008);
      spinePivot.add(placket);

      const metalMat = new THREE.MeshStandardMaterial({
        color: 0xbec5d0,
        metalness: 0.88,
        roughness: 0.24,
      });
      const zipper = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.44, 0.015), metalMat);
      zipper.position.set(0, 0.19, torsoDepth * 1.05 + 0.014);
      spinePivot.add(zipper);

      const pull = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.022, 0.012), metalMat);
      pull.position.set(0, 0.37, torsoDepth * 1.05 + 0.022);
      spinePivot.add(pull);

      // Angled waist welt pockets
      ([-1, 1] as const).forEach((s) => {
        const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.012, 0.014), topTrimMat);
        pocket.position.set(s * waistWidth * 0.62, 0.055, torsoDepth * 0.96);
        pocket.rotation.z = s * -0.45;
        pocket.rotation.y = s * 0.32;
        spinePivot.add(pocket);
      });
    } else if (clothing.top === 'tshirt') {
      const neckRib = new THREE.Mesh(
        new THREE.TorusGeometry(0.072, 0.011, 8, 26),
        topTrimMat
      );
      neckRib.rotation.x = Math.PI / 2 + 0.18;
      neckRib.position.set(0, 0.416, 0.006);
      spinePivot.add(neckRib);

      // Bottom tee hem ring
      const hem = new THREE.Mesh(
        createLoftedGeometry(
          [
            { y: -0.022, rx: waistWidth * 1.045, rz: torsoDepth * 0.89 },
            { y: 0.004, rx: waistWidth * 1.04, rz: torsoDepth * 0.885 },
          ],
          32,
          false,
          true
        ),
        topTrimMat
      );
      spinePivot.add(hem);
    }

    // Chest Pivot
    const chestPivot = new THREE.Group();
    chestPivot.position.set(0, 0.31, 0);
    spinePivot.add(chestPivot);

    // Neck Pivot with subtle sternocleidomastoid curve
    const neckPivot = new THREE.Group();
    neckPivot.position.set(0, 0.105, -0.004);
    chestPivot.add(neckPivot);

    const neckRadius = 0.052 + body.muscle * 0.009 + body.build * 0.007 + arch * 0.005;
    const neckGeo = createLoftedGeometry(
      [
        { y: -0.028, rx: neckRadius * 1.32, rz: neckRadius * 1.2 },
        { y: 0.035, rx: neckRadius * 0.98, rz: neckRadius * 0.96, oz: 0.004 },
        { y: 0.095, rx: neckRadius * 1.0, rz: neckRadius * 1.02, oz: 0.008 },
      ],
      24,
      false,
      false
    );
    const neckMesh = new THREE.Mesh(neckGeo, skinMat);
    neckMesh.castShadow = true;
    neckMesh.receiveShadow = true;
    neckPivot.add(neckMesh);

    // Head Pivot
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.175, 0.012);
    neckPivot.add(headPivot);

    const headGeo = buildSculptedHeadGeometry(params);
    const headMesh = new THREE.Mesh(headGeo, headSkinMat);
    headMesh.castShadow = true;
    headMesh.receiveShadow = true;
    headPivot.add(headMesh);

    // Sculpted Nose (bridge + tip + alae + subtle septum shadow)
    const noseLen = 0.044 + face.noseLength * 0.012;
    const noseW = 0.015 + face.noseWidth * 0.006;
    const noseGroup = new THREE.Group();
    noseGroup.position.set(0, -0.004, 0.099);

    const bridgeGeo = new THREE.ConeGeometry(noseW * 1.02, noseLen, 14);
    bridgeGeo.rotateX(Math.PI * 0.12);
    const bridge = new THREE.Mesh(bridgeGeo, skinMat);
    bridge.scale.set(0.84, 1.0, 1.32);
    bridge.position.set(0, 0.002, 0.008);
    noseGroup.add(bridge);

    const tip = new THREE.Mesh(new THREE.SphereGeometry(noseW * 0.66, 14, 12), skinMat);
    tip.position.set(0, -noseLen * 0.34, 0.017 + face.noseLength * 0.003);
    noseGroup.add(tip);

    ([-1, 1] as const).forEach((s) => {
      const ala = new THREE.Mesh(new THREE.SphereGeometry(noseW * 0.44, 10, 8), skinMat);
      ala.position.set(s * noseW * 0.56, -noseLen * 0.38, 0.007);
      noseGroup.add(ala);
    });
    headPivot.add(noseGroup);

    // Lips (upper cupid's bow + lower lip + subtle seam)
    const lipScale = 0.8 + face.lipFullness * 0.38;
    const lipY = -0.048 - face.chinLength * 0.004;
    const upperLip = new THREE.Mesh(
      new THREE.TorusGeometry(0.019, 0.0046 * lipScale, 8, 20, Math.PI * 0.84),
      lipMat
    );
    upperLip.rotation.z = Math.PI * 0.08;
    upperLip.rotation.x = Math.PI * 0.08;
    upperLip.scale.set(1.12, 0.42, 0.82);
    upperLip.position.set(0, lipY + 0.002, 0.089);
    headPivot.add(upperLip);

    const lowerLip = new THREE.Mesh(
      new THREE.SphereGeometry(0.011, 16, 12),
      lipMat
    );
    lowerLip.scale.set(2.05, 0.56 * lipScale, 0.84);
    lowerLip.position.set(0, lipY - 0.004 * lipScale, 0.091);
    headPivot.add(lowerLip);

    // Eyes, Upper/Lower Eyelids, Lash Line, Eyebrows & Ears
    const eyeSep = 0.031 + face.eyeSpacing * 0.005;
    const eyeScale = 1.0 + face.eyeSize * 0.16;
    const eyeY = 0.012;
    const eyeZ = 0.084;

    ([-1, 1] as const).forEach((s) => {
      const eyeBall = new THREE.Mesh(
        new THREE.SphereGeometry(0.0122 * eyeScale, 20, 16),
        eyeMat
      );
      eyeBall.rotation.y = -Math.PI / 2;
      eyeBall.position.set(s * eyeSep, eyeY, eyeZ);
      headPivot.add(eyeBall);

      // Upper eyelid fold
      const upperLid = new THREE.Mesh(
        new THREE.TorusGeometry(0.0134 * eyeScale, 0.0026, 6, 16, Math.PI * 0.94),
        skinMat
      );
      upperLid.position.set(s * eyeSep, eyeY + 0.0022, eyeZ + 0.0042);
      upperLid.rotation.z = Math.PI * 0.03;
      upperLid.rotation.x = 0.25;
      headPivot.add(upperLid);

      // Subtle dark upper eyelash line framing iris
      const lashLine = new THREE.Mesh(
        new THREE.TorusGeometry(0.0128 * eyeScale, 0.0011, 6, 16, Math.PI * 0.86),
        lashMat
      );
      lashLine.position.set(s * eyeSep, eyeY + 0.0016, eyeZ + 0.0054);
      lashLine.rotation.z = Math.PI * 0.07;
      lashLine.rotation.x = 0.22;
      headPivot.add(lashLine);

      // Lower eyelid gentle rim
      const lowerLid = new THREE.Mesh(
        new THREE.TorusGeometry(0.0128 * eyeScale, 0.0018, 6, 14, Math.PI * 0.78),
        skinMat
      );
      lowerLid.position.set(s * eyeSep, eyeY - 0.0022, eyeZ + 0.0038);
      lowerLid.rotation.z = Math.PI * 1.11;
      lowerLid.rotation.x = -0.22;
      headPivot.add(lowerLid);

      // Sculpted eyebrow arch
      const browCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * (eyeSep - 0.014), eyeY + 0.022 + face.browTilt * 0.004, eyeZ + 0.009),
        new THREE.Vector3(s * (eyeSep + 0.002), eyeY + 0.0265, eyeZ + 0.006),
        new THREE.Vector3(s * (eyeSep + 0.019), eyeY + 0.020 - face.browTilt * 0.004, eyeZ - 0.004),
      ]);
      const brow = new THREE.Mesh(
        new THREE.TubeGeometry(browCurve, 12, 0.002 + face.browThickness * 0.0026, 6, false),
        hairMat
      );
      headPivot.add(brow);

      // Sculpted Ear (helix rim + inner concha recess disk)
      const earScale = 0.88 + face.earSize * 0.25;
      const earGroup = new THREE.Group();
      earGroup.position.set(s * (0.088 + face.width * 0.009), -0.002, -0.006);
      earGroup.rotation.y = s * Math.PI * 0.42;
      earGroup.scale.setScalar(earScale);

      const helix = new THREE.Mesh(
        new THREE.TorusGeometry(0.020, 0.0066, 8, 18, Math.PI * 1.48),
        skinMat
      );
      helix.scale.set(0.68, 1.15, 0.58);
      helix.rotation.z = s > 0 ? -Math.PI * 0.65 : Math.PI * 0.65;
      earGroup.add(helix);

      const concha = new THREE.Mesh(
        new THREE.SphereGeometry(0.012, 10, 8),
        skinMat
      );
      concha.scale.set(0.55, 1.0, 0.35);
      earGroup.add(concha);

      headPivot.add(earGroup);
    });

    // Layered Hair Group
    const hairGroup = buildHairGroup(params, hairMat, hairCardMat);
    headPivot.add(hairGroup);

    // Arms (Left & Right symmetrical pivots)
    const armThickness = 1.0 + body.build * 0.24 + body.muscle * 0.2 + arch * 0.04;
    const upperArmLen = 0.285 * armLenFactor;
    const forearmLen = 0.255 * armLenFactor;

    const buildArm = (side: -1 | 1) => {
      const shoulderPivot = new THREE.Group();
      shoulderPivot.position.set(side * (shoulderWidth * 0.94), 0.048, -0.004);
      chestPivot.add(shoulderPivot);

      const hasShortSleeve = clothing.top === 'tshirt';
      const hasLongSleeve = clothing.top === 'jacket';

      const deltMat = hasShortSleeve || hasLongSleeve ? topMat : skinMat;
      const delt = new THREE.Mesh(
        new THREE.SphereGeometry(0.056 * armThickness * (hasLongSleeve ? 1.1 : 1.0), 20, 16),
        deltMat
      );
      delt.scale.set(1.0, 1.1, 0.96);
      delt.castShadow = true;
      delt.receiveShadow = true;
      shoulderPivot.add(delt);

      const upperArmGeo = createLoftedGeometry(
        [
          { y: -upperArmLen, rx: 0.036 * armThickness, rz: 0.038 * armThickness },
          { y: -upperArmLen * 0.55, rx: 0.044 * armThickness, rz: 0.046 * armThickness, oz: 0.004 },
          { y: 0, rx: 0.048 * armThickness, rz: 0.05 * armThickness },
        ],
        20,
        true,
        true
      );
      const upperArmMesh = new THREE.Mesh(
        upperArmGeo,
        hasLongSleeve ? topMat : skinMat
      );
      upperArmMesh.scale.setScalar(hasLongSleeve ? 1.12 : 1.0);
      upperArmMesh.castShadow = true;
      upperArmMesh.receiveShadow = true;
      shoulderPivot.add(upperArmMesh);

      if (hasShortSleeve) {
        const sleeveGeo = createLoftedGeometry(
          [
            { y: -upperArmLen * 0.58, rx: 0.049 * armThickness, rz: 0.051 * armThickness },
            { y: -upperArmLen * 0.15, rx: 0.054 * armThickness, rz: 0.056 * armThickness },
            { y: 0.015, rx: 0.056 * armThickness, rz: 0.058 * armThickness },
          ],
          20,
          false,
          true
        );
        const sleeve = new THREE.Mesh(sleeveGeo, topMat);
        sleeve.castShadow = true;
        sleeve.receiveShadow = true;
        shoulderPivot.add(sleeve);

        const hem = new THREE.Mesh(
          new THREE.TorusGeometry(0.05 * armThickness, 0.004, 6, 20),
          topTrimMat
        );
        hem.rotation.x = Math.PI / 2;
        hem.position.set(0, -upperArmLen * 0.58, 0);
        shoulderPivot.add(hem);
      }

      const elbowPivot = new THREE.Group();
      elbowPivot.position.set(0, -upperArmLen, 0);
      shoulderPivot.add(elbowPivot);

      const elbowJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.035 * armThickness * (hasLongSleeve ? 1.08 : 1.0), 14, 12),
        hasLongSleeve ? topMat : skinMat
      );
      elbowPivot.add(elbowJoint);

      const forearmGeo = createLoftedGeometry(
        [
          { y: -forearmLen, rx: 0.026 * armThickness, rz: 0.024 * armThickness },
          { y: -forearmLen * 0.45, rx: 0.034 * armThickness, rz: 0.035 * armThickness },
          { y: 0, rx: 0.037 * armThickness, rz: 0.038 * armThickness },
        ],
        18,
        true,
        true
      );
      const forearmMesh = new THREE.Mesh(forearmGeo, hasLongSleeve ? topMat : skinMat);
      forearmMesh.scale.setScalar(hasLongSleeve ? 1.08 : 1.0);
      forearmMesh.castShadow = true;
      forearmMesh.receiveShadow = true;
      elbowPivot.add(forearmMesh);

      if (hasLongSleeve) {
        const cuff = new THREE.Mesh(
          createLoftedGeometry(
            [
              { y: -forearmLen - 0.005, rx: 0.031 * armThickness, rz: 0.029 * armThickness },
              { y: -forearmLen + 0.038, rx: 0.033 * armThickness, rz: 0.031 * armThickness },
            ],
            18,
            false,
            true
          ),
          topTrimMat
        );
        elbowPivot.add(cuff);
      }

      const hand = buildHandGroup(side, skinMat, 0.96 + body.build * 0.06);
      hand.position.set(0, -forearmLen + 0.008, 0);
      elbowPivot.add(hand);

      return { shoulderPivot, elbowPivot };
    };

    const leftArm = buildArm(-1);
    const rightArm = buildArm(1);

    // Legs (Left & Right)
    const legThickness = 1.0 + body.build * 0.22 + body.muscle * 0.16 + body.hips * 0.1;
    const hasTrousers = clothing.bottom === 'trousers';
    const hasShorts = clothing.bottom === 'base';

    const buildLeg = (side: -1 | 1) => {
      const hipPivot = new THREE.Group();
      hipPivot.position.set(side * (hipWidth * 0.54), -0.02, 0);
      hipsPivot.add(hipPivot);

      const thighMat = hasTrousers || hasShorts ? bottomMat : skinMat;
      const thighGeo = createLoftedGeometry(
        [
          { y: -legUpperLen, rx: 0.056 * legThickness, rz: 0.058 * legThickness },
          { y: -legUpperLen * 0.5, rx: 0.072 * legThickness, rz: 0.078 * legThickness, oz: 0.008 },
          { y: 0.02, rx: 0.082 * legThickness, rz: 0.086 * legThickness },
        ],
        24,
        true,
        true
      );
      const thighMesh = new THREE.Mesh(thighGeo, hasTrousers ? bottomMat : skinMat);
      if (hasTrousers) {
        thighMesh.scale.set(1.07, 1.0, 1.07);
      }
      thighMesh.castShadow = true;
      thighMesh.receiveShadow = true;
      hipPivot.add(thighMesh);

      if (hasShorts) {
        const shortGeo = createLoftedGeometry(
          [
            { y: -legUpperLen * 0.48, rx: 0.078 * legThickness, rz: 0.083 * legThickness },
            { y: 0.025, rx: 0.088 * legThickness, rz: 0.092 * legThickness },
          ],
          22,
          false,
          true
        );
        const shorts = new THREE.Mesh(shortGeo, thighMat);
        shorts.castShadow = true;
        hipPivot.add(shorts);
      }

      const kneePivot = new THREE.Group();
      kneePivot.position.set(0, -legUpperLen, 0);
      hipPivot.add(kneePivot);

      const calfMat = hasTrousers ? bottomMat : skinMat;
      const knee = new THREE.Mesh(
        new THREE.SphereGeometry(0.053 * legThickness * (hasTrousers ? 1.06 : 1.0), 16, 12),
        calfMat
      );
      kneePivot.add(knee);

      const calfGeo = createLoftedGeometry(
        [
          { y: -legLowerLen, rx: 0.036 * legThickness, rz: 0.04 * legThickness },
          { y: -legLowerLen * 0.62, rx: 0.043 * legThickness, rz: 0.048 * legThickness, oz: -0.004 },
          { y: -legLowerLen * 0.3, rx: 0.058 * legThickness, rz: 0.064 * legThickness, oz: -0.012 },
          { y: 0, rx: 0.053 * legThickness, rz: 0.055 * legThickness },
        ],
        22,
        true,
        true
      );
      const calfMesh = new THREE.Mesh(calfGeo, calfMat);
      if (hasTrousers) {
        calfMesh.scale.set(1.12, 1.0, 1.12);
      }
      calfMesh.castShadow = true;
      calfMesh.receiveShadow = true;
      kneePivot.add(calfMesh);

      if (hasTrousers) {
        const cuff = new THREE.Mesh(
          new THREE.TorusGeometry(0.044 * legThickness, 0.006, 6, 20),
          bottomTrimMat
        );
        cuff.rotation.x = Math.PI / 2;
        cuff.position.set(0, -legLowerLen + 0.012, 0);
        kneePivot.add(cuff);
      }

      const foot = buildFootGroup(
        side,
        skinMat,
        clothing.shoes,
        clothing.shoesColor,
        0.95 + (heightScale - 1) * 0.35
      );
      foot.position.set(0, -legLowerLen - 0.025, 0.02);
      kneePivot.add(foot);

      return { hipPivot, kneePivot };
    };

    const leftLeg = buildLeg(-1);
    const rightLeg = buildLeg(1);

    this.rig = {
      root,
      hipsPivot,
      spinePivot,
      chestPivot,
      neckPivot,
      headPivot,
      leftShoulderPivot: leftArm.shoulderPivot,
      rightShoulderPivot: rightArm.shoulderPivot,
      leftElbowPivot: leftArm.elbowPivot,
      rightElbowPivot: rightArm.elbowPivot,
      leftHipPivot: leftLeg.hipPivot,
      rightHipPivot: rightLeg.hipPivot,
      leftKneePivot: leftLeg.kneePivot,
      rightKneePivot: rightLeg.kneePivot,
    };

    this.applyPose(params.pose);

    root.scale.setScalar(heightScale);
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    root.position.y -= box.min.y;
    root.updateMatrixWorld(true);

    root.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        this.originalMaterials.set(mesh, mesh.material);
      }
    });

    this.applyViewMode(root, viewMode);
    return root;
  }

  public applyPose(pose: PoseId): void {
    if (!this.rig) return;
    const r = this.rig;

    r.hipsPivot.rotation.set(0, 0, 0);
    r.spinePivot.rotation.set(0, 0, 0);
    r.chestPivot.rotation.set(0, 0, 0);
    r.neckPivot.rotation.set(0, 0, 0);
    r.headPivot.rotation.set(0, 0, 0);
    r.leftShoulderPivot.rotation.set(0, 0, 0);
    r.rightShoulderPivot.rotation.set(0, 0, 0);
    r.leftElbowPivot.rotation.set(0, 0, 0);
    r.rightElbowPivot.rotation.set(0, 0, 0);
    r.leftHipPivot.rotation.set(0, 0, 0);
    r.rightHipPivot.rotation.set(0, 0, 0);
    r.leftKneePivot.rotation.set(0, 0, 0);
    r.rightKneePivot.rotation.set(0, 0, 0);

    switch (pose) {
      case 'tpose':
        r.leftShoulderPivot.rotation.z = -Math.PI * 0.48;
        r.rightShoulderPivot.rotation.z = Math.PI * 0.48;
        break;
      case 'apose':
        r.leftShoulderPivot.rotation.z = -0.46;
        r.rightShoulderPivot.rotation.z = 0.46;
        r.leftHipPivot.rotation.z = -0.05;
        r.rightHipPivot.rotation.z = 0.05;
        break;
      case 'natural':
        r.leftShoulderPivot.rotation.set(0.05, 0, -0.14);
        r.rightShoulderPivot.rotation.set(-0.04, 0, 0.14);
        r.leftElbowPivot.rotation.x = -0.14;
        r.rightElbowPivot.rotation.x = -0.1;
        r.leftHipPivot.rotation.z = -0.03;
        r.rightHipPivot.rotation.z = 0.03;
        r.headPivot.rotation.y = 0.06;
        break;
      case 'contrapposto':
        r.hipsPivot.rotation.set(0.02, -0.12, 0.065);
        r.spinePivot.rotation.set(-0.02, 0.08, -0.045);
        r.chestPivot.rotation.set(0, 0.06, -0.03);
        r.headPivot.rotation.set(-0.03, -0.12, 0.02);
        r.leftShoulderPivot.rotation.set(0.08, 0, -0.22);
        r.rightShoulderPivot.rotation.set(-0.18, 0.1, 0.16);
        r.leftElbowPivot.rotation.x = -0.18;
        r.rightElbowPivot.rotation.x = -0.58;
        r.leftHipPivot.rotation.set(-0.05, 0, -0.06);
        r.rightHipPivot.rotation.set(0.18, 0, 0.04);
        r.rightKneePivot.rotation.x = 0.24;
        break;
      case 'portrait':
        r.spinePivot.rotation.y = -0.14;
        r.chestPivot.rotation.y = -0.1;
        r.headPivot.rotation.set(-0.02, 0.22, 0.03);
        r.leftShoulderPivot.rotation.set(0.04, 0, -0.12);
        r.rightShoulderPivot.rotation.set(0.02, 0, 0.12);
        r.leftElbowPivot.rotation.x = -0.16;
        r.rightElbowPivot.rotation.x = -0.18;
        r.leftHipPivot.rotation.z = -0.025;
        r.rightHipPivot.rotation.z = 0.025;
        break;
    }

    r.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(r.root);
    r.root.position.y -= box.min.y;
  }

  public resetBreath(): void {
    if (!this.rig) return;
    this.rig.chestPivot.scale.set(1, 1, 1);
  }

  public applyIdleBreath(elapsed: number, pose: PoseId): void {
    if (!this.rig) return;
    const breath = Math.sin(elapsed * 1.45);
    const sway = Math.sin(elapsed * 0.65);

    const baseChestScale = 1 + breath * 0.012;
    this.rig.chestPivot.scale.set(baseChestScale, 1, 1 + breath * 0.024);

    if (pose !== 'tpose' && pose !== 'apose') {
      this.rig.headPivot.rotation.x = breath * 0.014 + (pose === 'portrait' ? -0.02 : 0);
      this.rig.spinePivot.rotation.z =
        (pose === 'contrapposto' ? -0.045 : 0) + sway * 0.008;
    }
  }

  public applyViewMode(group: THREE.Object3D, mode: ViewMode): void {
    group.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh;
      const orig = this.originalMaterials.get(mesh) || mesh.material;

      if (mode === 'clay') {
        mesh.material = this.clayMat;
      } else if (mode === 'normal') {
        mesh.material = this.normalMat;
      } else if (mode === 'wireframe') {
        mesh.material = orig;
        const mats = Array.isArray(orig) ? orig : [orig];
        mats.forEach((m) => {
          if ('wireframe' in m) {
            if (!this.wireframeBackup.has(m)) {
              this.wireframeBackup.set(m, Boolean((m as THREE.MeshStandardMaterial).wireframe));
            }
            (m as THREE.MeshStandardMaterial).wireframe = true;
          }
        });
      } else {
        mesh.material = orig;
        const mats = Array.isArray(orig) ? orig : [orig];
        mats.forEach((m) => {
          if ('wireframe' in m && this.wireframeBackup.has(m)) {
            (m as THREE.MeshStandardMaterial).wireframe = this.wireframeBackup.get(m)!;
          }
        });
      }
    });
  }

  public disposeGroup(group: THREE.Object3D): void {
    group.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      const mat = this.originalMaterials.get(mesh) || mesh.material;
      const mats = Array.isArray(mat) ? mat : [mat];
      mats.forEach((m) => {
        if (m !== this.clayMat && m !== this.normalMat) {
          m.dispose();
        }
      });
    });
  }

  public dispose(): void {
    this.skinTex.dispose();
    this.fabricBump.dispose();
    this.hairBump.dispose();
    this.hairCardAlpha.dispose();
    this.irisTex?.dispose();
    this.faceAlbedoTex?.dispose();
    this.clayMat.dispose();
    this.normalMat.dispose();
  }
}
