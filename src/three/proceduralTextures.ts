import * as THREE from 'three';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SkinTextureSet {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose: () => void;
}

export function createSkinTextures(maxAnisotropy: number): SkinTextureSet {
  const size = 256;
  const rng = mulberry32(1337);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const cellX = Math.sin((x / size) * Math.PI * 38) * Math.cos((y / size) * Math.PI * 38);
      const cellY = Math.sin(((x + y) / size) * Math.PI * 24);
      const micro = Math.sin((x / size) * Math.PI * 76 + (y / size) * Math.PI * 44) * 0.08;
      const pore = rng() * 0.5;
      const height = Math.max(
        0,
        Math.min(1, 0.5 + cellX * 0.13 + cellY * 0.08 + micro + (pore - 0.25) * 0.36)
      );
      const bVal = Math.round(height * 255);
      bImg.data[idx] = bVal;
      bImg.data[idx + 1] = bVal;
      bImg.data[idx + 2] = bVal;
      bImg.data[idx + 3] = 255;

      // Subtle micro-roughness variation so skin has soft sheen rather than plastic glaze
      const rVal = Math.round((0.72 + (1 - height) * 0.26) * 255);
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }

  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(5, 5);
  bumpMap.anisotropy = Math.min(8, maxAnisotropy);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(5, 5);
  roughnessMap.anisotropy = Math.min(8, maxAnisotropy);

  return {
    bumpMap,
    roughnessMap,
    dispose: () => {
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Generates an equirectangular facial color-zone albedo map aligned to Three.js
 * SphereGeometry when rotated -PI/2 around Y (so UV center u=0.5, v=0.5 faces +Z front).
 * Adds natural subsurface warmth on cheeks, nose bridge/tip, brow/socket shadow,
 * philtrum, subtle under-eye tone, and soft jaw shading.
 */
export function createFaceAlbedoTexture(
  skinHex: string,
  warmth: number,
  ageFeel: number,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const width = 512;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const base = new THREE.Color(skinHex);
  if (warmth !== 0) {
    base.offsetHSL(warmth * -0.015, warmth * 0.08, 0);
  }
  const baseCss = `#${base.getHexString()}`;
  ctx.fillStyle = baseCss;
  ctx.fillRect(0, 0, width, height);

  // Subtle vertical anatomical temperature variation (slightly warmer forehead/midface, cooler jaw)
  const foreGrad = ctx.createRadialGradient(width * 0.5, height * 0.28, 6, width * 0.5, height * 0.28, width * 0.16);
  const foreTint = base.clone().offsetHSL(0.012, 0.02, 0.03);
  foreGrad.addColorStop(0, `rgba(${Math.round(foreTint.r * 255)},${Math.round(foreTint.g * 255)},${Math.round(foreTint.b * 255)},0.35)`);
  foreGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = foreGrad;
  ctx.fillRect(0, 0, width, height);

  const jawShadow = ctx.createLinearGradient(0, height * 0.62, 0, height * 0.96);
  jawShadow.addColorStop(0, 'rgba(30,22,20,0)');
  jawShadow.addColorStop(0.65, `rgba(28,18,18,${(0.11 + ageFeel * 0.08).toFixed(3)})`);
  jawShadow.addColorStop(1, `rgba(24,14,14,${(0.22 + ageFeel * 0.08).toFixed(3)})`);
  ctx.fillStyle = jawShadow;
  ctx.fillRect(0, 0, width, height);

  const drawSoftEllipse = (
    ux: number,
    vy: number,
    rx: number,
    ry: number,
    colorRgba: string
  ) => {
    ctx.save();
    ctx.translate(ux * width, vy * height);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, colorRgba);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // Note: equirectangular UVs stretch 2:1 horizontally; face occupies roughly u in [0.34, 0.66]
  // Soft warm rosy blush across cheeks & nose tip
  drawSoftEllipse(0.425, 0.565, 22, 24, 'rgba(195,86,78,0.22)');
  drawSoftEllipse(0.575, 0.565, 22, 24, 'rgba(195,86,78,0.22)');
  drawSoftEllipse(0.5, 0.535, 11, 14, 'rgba(188,88,78,0.18)');

  // Gentle temple & side-of-nose contour shading
  drawSoftEllipse(0.365, 0.45, 20, 34, 'rgba(42,24,22,0.14)');
  drawSoftEllipse(0.635, 0.45, 20, 34, 'rgba(42,24,22,0.14)');
  drawSoftEllipse(0.478, 0.495, 7, 22, 'rgba(48,26,22,0.12)');
  drawSoftEllipse(0.522, 0.495, 7, 22, 'rgba(48,26,22,0.12)');

  // Subtle eye socket & under-eye shading
  drawSoftEllipse(0.451, 0.458, 17, 16, `rgba(46,28,28,${(0.18 + ageFeel * 0.1).toFixed(3)})`);
  drawSoftEllipse(0.549, 0.458, 17, 16, `rgba(46,28,28,${(0.18 + ageFeel * 0.1).toFixed(3)})`);

  // Nose bridge highlight
  drawSoftEllipse(0.5, 0.49, 5, 22, 'rgba(255,238,225,0.16)');
  // Cheekbone subtle sheen tint
  drawSoftEllipse(0.432, 0.525, 14, 10, 'rgba(255,235,222,0.11)');
  drawSoftEllipse(0.568, 0.525, 14, 10, 'rgba(255,235,222,0.11)');
  // Forehead soft specular lift
  drawSoftEllipse(0.5, 0.36, 26, 16, 'rgba(255,240,228,0.10)');

  // Subtle philtrum shadow & nasolabial maturity lines
  drawSoftEllipse(0.5, 0.615, 5, 10, 'rgba(48,26,24,0.14)');
  if (ageFeel > 0.15) {
    const a = Math.min(0.24, ageFeel * 0.24);
    drawSoftEllipse(0.468, 0.61, 5, 20, `rgba(48,26,22,${a.toFixed(3)})`);
    drawSoftEllipse(0.532, 0.61, 5, 20, `rgba(48,26,22,${a.toFixed(3)})`);
  }

  // Subtle mouth corner warmth / chin crease
  drawSoftEllipse(0.5, 0.695, 14, 8, 'rgba(48,24,22,0.16)');
  drawSoftEllipse(0.5, 0.725, 11, 10, 'rgba(255,232,218,0.10)');

  // Soft delicate organic freckles/micro-mottling across nose and cheeks
  const rng = mulberry32(2026);
  for (let i = 0; i < 65; i++) {
    const fx = width * (0.40 + rng() * 0.20);
    const fy = height * (0.49 + rng() * 0.12);
    const r = 0.6 + rng() * 1.1;
    ctx.fillStyle = `rgba(92,50,34,${(0.03 + rng() * 0.06).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(fx, fy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, maxAnisotropy);
  return texture;
}

export function createIrisTexture(hexColor: string, maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  // Sclera base with subtle warm perimeter tint
  ctx.fillStyle = '#ece9e4';
  ctx.fillRect(0, 0, size, size);

  const scleraGrad = ctx.createRadialGradient(cx, cy, size * 0.22, cx, cy, size * 0.5);
  scleraGrad.addColorStop(0, '#f4f2ee');
  scleraGrad.addColorStop(0.72, '#e6dad3');
  scleraGrad.addColorStop(1, '#c9aba0');
  ctx.fillStyle = scleraGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.5, 0, Math.PI * 2);
  ctx.fill();

  const irisColor = new THREE.Color(hexColor);
  const darkIris = irisColor.clone().multiplyScalar(0.42);
  const brightIris = irisColor.clone().offsetHSL(0, 0.08, 0.18);
  const innerRing = irisColor.clone().offsetHSL(-0.04, 0.12, 0.05);

  const irisRadius = size * 0.21;

  // Compensate SphereGeometry equirectangular 2:1 horizontal UV stretch
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(0.5, 1.0);

  // Outer limbal ring
  ctx.fillStyle = '#111419';
  ctx.beginPath();
  ctx.arc(0, 0, irisRadius + 4.0, 0, Math.PI * 2);
  ctx.fill();

  // Main iris gradient
  const grad = ctx.createRadialGradient(0, 0, irisRadius * 0.24, 0, 0, irisRadius);
  grad.addColorStop(0, `#${innerRing.getHexString()}`);
  grad.addColorStop(0.32, `#${brightIris.getHexString()}`);
  grad.addColorStop(0.72, `#${irisColor.getHexString()}`);
  grad.addColorStop(1, `#${darkIris.getHexString()}`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, irisRadius, 0, Math.PI * 2);
  ctx.fill();

  // Radial iris stroma fibers
  const rng = mulberry32(4207);
  for (let i = 0; i < 110; i++) {
    const angle = (i / 110) * Math.PI * 2 + (rng() - 0.5) * 0.03;
    ctx.strokeStyle =
      rng() > 0.42 ? 'rgba(255,255,255,0.24)' : 'rgba(8,10,16,0.32)';
    ctx.lineWidth = 0.8 + rng() * 1.4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * irisRadius * 0.30, Math.sin(angle) * irisRadius * 0.30);
    ctx.lineTo(Math.cos(angle) * irisRadius * 0.96, Math.sin(angle) * irisRadius * 0.96);
    ctx.stroke();
  }

  // Pupil
  ctx.fillStyle = '#07080b';
  ctx.beginPath();
  ctx.arc(0, 0, irisRadius * 0.40, 0, Math.PI * 2);
  ctx.fill();

  // Soft studio catchlight
  ctx.fillStyle = 'rgba(255,255,255,0.68)';
  ctx.beginPath();
  ctx.arc(-irisRadius * 0.26, -irisRadius * 0.28, irisRadius * 0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.30)';
  ctx.beginPath();
  ctx.arc(irisRadius * 0.22, irisRadius * 0.24, irisRadius * 0.07, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, maxAnisotropy);
  return texture;
}

export function createFabricBumpTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#787878';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const checker = ((x + y) / 4) % 2 === 0;
      ctx.fillStyle = checker ? '#969696' : '#5c5c5c';
      ctx.fillRect(x, y, 2, 3);
      ctx.fillStyle = checker ? '#626262' : '#9a9a9a';
      ctx.fillRect(x + 2, y + 1, 2, 3);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(9, 9);
  texture.anisotropy = Math.min(8, maxAnisotropy);
  return texture;
}

export function createHairStrandTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(9911);

  ctx.fillStyle = '#7f7f7f';
  ctx.fillRect(0, 0, size, size);

  for (let x = 0; x < size; x += 2) {
    const brightness = 75 + Math.round(rng() * 140);
    ctx.strokeStyle = `rgb(${brightness},${brightness},${brightness})`;
    ctx.lineWidth = 0.8 + rng() * 1.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(
      x + (rng() - 0.5) * 6,
      size * 0.35,
      x + (rng() - 0.5) * 6,
      size * 0.65,
      x + (rng() - 0.5) * 3,
      size
    );
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 2);
  texture.anisotropy = Math.min(8, maxAnisotropy);
  return texture;
}

/**
 * Generates a feathery tapered hair-card alpha map so layered strips
 * read like natural locks of hair instead of thick solid tubes.
 */
export function createHairCardAlphaTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const width = 128;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(7731);

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  const strandCount = 62;
  for (let i = 0; i < strandCount; i++) {
    const u = i / (strandCount - 1);
    const xStart = width * (0.14 + u * 0.72) + (rng() - 0.5) * 4;
    const xEnd = width * (0.28 + u * 0.44) + (rng() - 0.5) * 8;
    const maxLen = height * (0.68 + rng() * 0.30);
    const lum = 185 + Math.round(rng() * 70);

    const grad = ctx.createLinearGradient(0, 0, 0, maxLen);
    grad.addColorStop(0, `rgb(${lum},${lum},${lum})`);
    grad.addColorStop(0.68, `rgb(${Math.round(lum * 0.92)},${Math.round(lum * 0.92)},${Math.round(lum * 0.92)})`);
    grad.addColorStop(1, 'rgb(0,0,0)');

    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.6 + rng() * 2.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(xStart, 0);
    ctx.bezierCurveTo(
      xStart + (rng() - 0.5) * 14,
      maxLen * 0.35,
      xEnd + (rng() - 0.5) * 16,
      maxLen * 0.72,
      xEnd,
      maxLen
    );
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = Math.min(8, maxAnisotropy);
  return texture;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;

  const grad = ctx.createRadialGradient(half, half, 4, half, half, half);
  grad.addColorStop(0.0, 'rgba(0,0,0,0.68)');
  grad.addColorStop(0.32, 'rgba(0,0,0,0.34)');
  grad.addColorStop(0.68, 'rgba(0,0,0,0.10)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  return texture;
}
