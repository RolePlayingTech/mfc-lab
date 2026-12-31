import * as THREE from 'three';
import type { AnodeStructureClass, CathodeChemistryClass } from '../../data/catalogs/materials.ts';
import type { GraphicsQuality } from '../types.ts';

/**
 * Procedural Offline PBR Material & Texture Library for MFC Lab.
 *
 * Generates deterministic, zero-network HTML5 Canvas PBR texture sets
 * (albedo `map`, `bumpMap`, `roughnessMap`, and optional `alphaMap`) across
 * graphics quality tiers (`high: 512`, `balanced: 256`, `eco: 128`).
 *
 * Every texture is owned by a bounded LRU `ProceduralTexturePool` with strict
 * `.dispose()` cleanup on eviction, tier switch, or Canvas unmount (0 GPU leaks).
 */

export type ProceduralMaterialKind =
  | 'cloth'
  | 'felt'
  | 'paper'
  | 'planar'
  | 'stainless-mesh'
  | 'foam-carbon'
  | 'foam-metal'
  | 'granular'
  | 'coated-cnt'
  | 'coated-mxene'
  | 'coated-polymer'
  | 'coated-oxide'
  | 'coated-rgo'
  | 'cathode-catalyst'
  | 'cathode-ptfe'
  | 'cathode-mesh'
  | 'cathode-metal'
  | 'brushed-aluminum'
  | 'threaded-steel'
  | 'epdm-rubber'
  | 'pem-membrane';

export interface ProceduralPbrSet {
  readonly map: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  readonly alphaMap?: THREE.CanvasTexture;
  readonly metalness: number;
  readonly roughness: number;
  readonly bumpScale: number;
  readonly alphaTest?: number;
  readonly transparent?: boolean;
  readonly doubleSided?: boolean;
}

export function qualityToTextureSize(quality: GraphicsQuality, compactDevice = false): number {
  if (quality === 'eco') return 128;
  if (quality === 'balanced' || compactDevice) return 256;
  return 512;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  if (!Number.isFinite(n)) return { r: 64, g: 64, b: 68 };
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function rgbStr(c: Rgb, mult = 1, add = 0): string {
  return `rgb(${clampByte(c.r * mult + add)},${clampByte(c.g * mult + add)},${clampByte(c.b * mult + add)})`;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable for procedural PBR generation');
  }
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
  anisotropy: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Resolves any catalog AnodeMaterialRecord into its visually distinct procedural PBR class.
 */
export function resolveAnodeVisualKind(
  materialId: string,
  structureClass: AnodeStructureClass
): ProceduralMaterialKind {
  if (materialId === 'stainless-mesh') return 'stainless-mesh';
  if (materialId === 'nickel-foam' || materialId === 'nickel-silicide-nanowire') return 'foam-metal';
  if (materialId === 'cnt-mat') return 'coated-cnt';
  if (materialId === 'mxene-tic') return 'coated-mxene';
  if (materialId === 'pedot-pss') return 'coated-polymer';
  if (materialId === 'iron-oxide') return 'coated-oxide';
  if (materialId === 'graphene-oxide') return 'coated-rgo';

  switch (structureClass) {
    case 'cloth':
      return 'cloth';
    case 'felt':
      return 'felt';
    case 'paper':
      return 'paper';
    case 'foam':
      return 'foam-carbon';
    case 'granular':
      return 'granular';
    case 'coated':
      return 'coated-rgo';
    case 'planar':
    case 'brush':
    default:
      return 'planar';
  }
}

/**
 * Resolves any built-in or custom cathode record into its authentic procedural PBR class (#61).
 * Bare carbon felt, paper, graphite plate, carbon/nickel foam, biochar, cloth, and stainless mesh
 * render with their actual substrate texture — never inventing a fake catalyst coating layer.
 */
export function resolveCathodeVisualKind(
  materialId: string,
  chemistryClass: CathodeChemistryClass,
  bareSupportMaterial?: string
): ProceduralMaterialKind {
  const id = materialId.toLowerCase();
  if (id === 'stainless-cathode' || id.includes('stainless') || id.includes('ss-mesh')) {
    return 'stainless-mesh';
  }
  if (id.includes('nickel-foam') || id.includes('ni-foam')) {
    return 'foam-metal';
  }
  if (id.includes('felt')) {
    return 'felt';
  }
  if (id.includes('paper')) {
    return 'paper';
  }
  if (id.includes('graphite-plate') || id.includes('planar')) {
    return 'planar';
  }
  if (id.includes('carbon-foam') || id.includes('foam')) {
    return 'foam-carbon';
  }
  if (id.includes('biochar') || id.includes('granular')) {
    return 'granular';
  }
  if (
    id === 'plain-carbon' ||
    (id.includes('cloth') && (id.includes('bare') || chemistryClass === 'carbon'))
  ) {
    return 'cloth';
  }
  // Bare/uncoated custom cathodes carry substrate identity in `supportMaterial` (e.g. "carbon felt")
  if (bareSupportMaterial) {
    const sup = bareSupportMaterial.toLowerCase();
    if (sup.includes('stainless') || sup.includes('mesh') || sup.includes('siatka')) {
      return 'stainless-mesh';
    }
    if (sup.includes('nickel foam') || sup.includes('ni foam')) return 'foam-metal';
    if (sup.includes('felt') || sup.includes('filc')) return 'felt';
    if (sup.includes('paper') || sup.includes('papier')) return 'paper';
    if (sup.includes('graphite plate') || sup.includes('płyta')) return 'planar';
    if (sup.includes('foam') || sup.includes('piana')) return 'foam-carbon';
    if (sup.includes('biochar') || sup.includes('granular')) return 'granular';
    if (sup.includes('cloth') || sup.includes('tkanina')) return 'cloth';
  }
  if (chemistryClass === 'bare_metal') {
    return 'cathode-metal';
  }
  return 'cathode-catalyst';
}

/**
 * Distinguishes uncoated/bare monolithic or fibrous cathodes (no deposited catalyst layer)
 * from catalyst-coated cathodes so 3D and 2D never fabricate a fake catalyst film (#61).
 */
export function isBareCathodeMaterial(
  cathodeMat: {
    readonly id: string;
    readonly chemistryClass: CathodeChemistryClass;
    readonly referenceLoadingMgPerCm2?: { readonly value: number | null } | null;
  },
  catalystLoadingMgPerCm2?: number | null
): boolean {
  if (
    catalystLoadingMgPerCm2 !== undefined &&
    (catalystLoadingMgPerCm2 === null || catalystLoadingMgPerCm2 <= 0)
  ) {
    return true;
  }
  if (cathodeMat.referenceLoadingMgPerCm2 && cathodeMat.referenceLoadingMgPerCm2.value === null) {
    return true;
  }
  const id = cathodeMat.id.toLowerCase();
  return (
    id === 'plain-carbon' ||
    id === 'stainless-cathode' ||
    id.startsWith('bare-') ||
    cathodeMat.chemistryClass === 'bare_metal'
  );
}

function drawClothTwill(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  // Crisp 2x2 carbon-fiber twill weave with anisotropic yarn sheen
  const cells = 16;
  const cellPx = size / cells;

  cCol.fillStyle = rgbStr(base, 0.55, 6);
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(42,42,42)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(215,215,215)';
  cRough.fillRect(0, 0, size, size);

  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      const phase = (row + col) % 4;
      const isWarp = phase < 2; // 2x2 twill pattern
      const x = col * cellPx;
      const y = row * cellPx;
      const pad = cellPx * 0.08;

      // Directional highlight gradient across yarn bundle
      const grad = isWarp
        ? cCol.createLinearGradient(x, y, x, y + cellPx)
        : cCol.createLinearGradient(x, y, x + cellPx, y);

      // Lift charcoal carbon so weave clearly reads in both light & dark themes
      const darkTone = rgbStr(base, 0.72, 14);
      const midTone = rgbStr(base, 1.15, 28);
      const sheenTone = isWarp ? rgbStr(base, 1.55, 52) : rgbStr(base, 1.32, 38);

      grad.addColorStop(0, darkTone);
      grad.addColorStop(0.28, midTone);
      grad.addColorStop(0.5, sheenTone);
      grad.addColorStop(0.75, midTone);
      grad.addColorStop(1, darkTone);

      cCol.fillStyle = grad;
      cCol.fillRect(x + pad, y + pad, cellPx - pad * 2, cellPx - pad * 2);

      // Fine parallel filament striations inside each tow
      const filaments = Math.max(3, Math.floor(cellPx / 4));
      for (let f = 0; f < filaments; f++) {
        const frac = (f + 0.5) / filaments;
        const alpha = 0.08 + rng() * 0.1;
        cCol.strokeStyle = f % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha * 1.4})`;
        cCol.lineWidth = Math.max(1, cellPx * 0.05);
        cCol.beginPath();
        if (isWarp) {
          const fy = y + pad + frac * (cellPx - pad * 2);
          cCol.moveTo(x + pad, fy);
          cCol.lineTo(x + cellPx - pad, fy);
        } else {
          const fx = x + pad + frac * (cellPx - pad * 2);
          cCol.moveTo(fx, y + pad);
          cCol.lineTo(fx, y + cellPx - pad);
        }
        cCol.stroke();
      }

      // Bump crown on raised yarn tow
      const bGrad = isWarp
        ? cBump.createLinearGradient(x, y, x, y + cellPx)
        : cBump.createLinearGradient(x, y, x + cellPx, y);
      bGrad.addColorStop(0, 'rgb(70,70,70)');
      bGrad.addColorStop(0.5, isWarp ? 'rgb(245,245,245)' : 'rgb(215,215,215)');
      bGrad.addColorStop(1, 'rgb(70,70,70)');
      cBump.fillStyle = bGrad;
      cBump.fillRect(x + pad, y + pad, cellPx - pad * 2, cellPx - pad * 2);

      // Roughness: yarn crests slightly glossier than interstitial gaps
      cRough.fillStyle = isWarp ? 'rgb(112,112,112)' : 'rgb(142,142,142)';
      cRough.fillRect(x + pad, y + pad, cellPx - pad * 2, cellPx - pad * 2);
    }
  }
}

function drawCarbonFelt(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  // Non-woven tangled matte carbon-fiber mat with porous voids and multi-depth strands
  cCol.fillStyle = rgbStr(base, 0.72, 12);
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(60,60,60)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(232,232,232)';
  cRough.fillRect(0, 0, size, size);

  // Deep macropore shadow mottling
  const blotches = Math.round(size * 0.45);
  for (let i = 0; i < blotches; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = (0.018 + rng() * 0.05) * size;
    const dark = rng() > 0.45;
    cCol.fillStyle = dark ? 'rgba(10,10,12,0.28)' : 'rgba(120,115,108,0.14)';
    cCol.beginPath();
    cCol.arc(x, y, r, 0, Math.PI * 2);
    cCol.fill();

    cBump.fillStyle = dark ? 'rgba(18,18,18,0.35)' : 'rgba(140,140,140,0.22)';
    cBump.beginPath();
    cBump.arc(x, y, r, 0, Math.PI * 2);
    cBump.fill();
  }

  // Layered intersecting tangled PAN carbon fibers (tile-wrapped cleanly)
  const fiberCount = Math.round(size * 2.4);
  for (let i = 0; i < fiberCount; i++) {
    const x0 = rng() * size;
    const y0 = rng() * size;
    const angle = rng() * Math.PI * 2;
    const len = (0.06 + rng() * 0.18) * size;
    const bend = (rng() - 0.5) * len * 0.45;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    const cx = (x0 + x1) * 0.5 - Math.sin(angle) * bend;
    const cy = (y0 + y1) * 0.5 + Math.cos(angle) * bend;

    const layer = i / fiberCount; // 0 = deep, 1 = surface
    const lumBoost = 0.7 + layer * 0.85;
    const addBoost = Math.round(14 + layer * 42);
    const width = Math.max(0.8, (0.0028 + rng() * 0.0042) * size);
    const bumpVal = clampByte(75 + layer * 170);
    const roughVal = clampByte(240 - layer * 50);

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const dx = ox * size;
        const dy = oy * size;
        if (
          Math.max(x0, x1, cx) + dx < -4 ||
          Math.min(x0, x1, cx) + dx > size + 4 ||
          Math.max(y0, y1, cy) + dy < -4 ||
          Math.min(y0, y1, cy) + dy > size + 4
        ) {
          continue;
        }
        cCol.strokeStyle = rgbStr(base, lumBoost, addBoost);
        cCol.lineWidth = width;
        cCol.lineCap = 'round';
        cCol.beginPath();
        cCol.moveTo(x0 + dx, y0 + dy);
        cCol.quadraticCurveTo(cx + dx, cy + dy, x1 + dx, y1 + dy);
        cCol.stroke();

        cBump.strokeStyle = `rgb(${bumpVal},${bumpVal},${bumpVal})`;
        cBump.lineWidth = width * 1.15;
        cBump.beginPath();
        cBump.moveTo(x0 + dx, y0 + dy);
        cBump.quadraticCurveTo(cx + dx, cy + dy, x1 + dx, y1 + dy);
        cBump.stroke();

        cRough.strokeStyle = `rgb(${roughVal},${roughVal},${roughVal})`;
        cRough.lineWidth = width;
        cRough.beginPath();
        cRough.moveTo(x0 + dx, y0 + dy);
        cRough.quadraticCurveTo(cx + dx, cy + dy, x1 + dx, y1 + dy);
        cRough.stroke();
      }
    }
  }
}

function drawCarbonPaper(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  // Crisp micro-fibrous Toray carbon paper sheet: straight short pressed fibers + binder sheen
  cCol.fillStyle = rgbStr(base, 0.95, 22);
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(122,122,122)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(185,185,185)';
  cRough.fillRect(0, 0, size, size);

  const fibers = Math.round(size * 3.0);
  for (let i = 0; i < fibers; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const ang = rng() * Math.PI;
    const len = (0.04 + rng() * 0.14) * size;
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    const bright = rng() > 0.45;
    const w = Math.max(0.75, size * 0.0024);

    cCol.strokeStyle = bright ? rgbStr(base, 1.35, 38) : rgbStr(base, 0.68, 8);
    cCol.lineWidth = w;
    cCol.beginPath();
    cCol.moveTo(x, y);
    cCol.lineTo(x + dx, y + dy);
    cCol.stroke();

    const bv = bright ? 185 : 78;
    cBump.strokeStyle = `rgb(${bv},${bv},${bv})`;
    cBump.lineWidth = w;
    cBump.beginPath();
    cBump.moveTo(x, y);
    cBump.lineTo(x + dx, y + dy);
    cBump.stroke();

    const rv = bright ? 148 : 206;
    cRough.strokeStyle = `rgb(${rv},${rv},${rv})`;
    cRough.lineWidth = w;
    cRough.beginPath();
    cRough.moveTo(x, y);
    cRough.lineTo(x + dx, y + dy);
    cRough.stroke();
  }
}

function drawMachinedGraphitePlate(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  // Satin machined isotropic graphite with subtle fine milling/lapping grain
  cCol.fillStyle = rgbStr(base, 1.0, 14);
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(128,128,128)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(112,112,112)';
  cRough.fillRect(0, 0, size, size);

  // Subtle anisotropic brushed milling streaks
  const lines = size;
  for (let y = 0; y < lines; y++) {
    const jitter = (rng() - 0.5) * 18;
    cCol.fillStyle = rgbStr(base, 1.0, 14 + jitter);
    cCol.fillRect(0, y, size, 1);

    const b = clampByte(128 + jitter * 1.4);
    cBump.fillStyle = `rgb(${b},${b},${b})`;
    cBump.fillRect(0, y, size, 1);

    const r = clampByte(108 - jitter * 0.9);
    cRough.fillStyle = `rgb(${r},${r},${r})`;
    cRough.fillRect(0, y, size, 1);
  }

  // Subtle crystalline graphite micro-speckle
  const specks = Math.round(size * 1.4);
  for (let i = 0; i < specks; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const s = 1 + rng() * 1.6;
    cCol.fillStyle = rng() > 0.5 ? 'rgba(220,228,236,0.12)' : 'rgba(0,0,0,0.16)';
    cCol.fillRect(x, y, s, s);
  }
}

function drawStainlessWovenMesh(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  cAlpha: CanvasRenderingContext2D,
  cells: number
) {
  // Bright woven metallic wire screen with actual open-aperture alpha perforation!
  cCol.fillStyle = 'rgb(30,34,40)';
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(0,0,0)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(200,200,200)';
  cRough.fillRect(0, 0, size, size);
  cAlpha.fillStyle = 'rgb(0,0,0)';
  cAlpha.fillRect(0, 0, size, size);

  const pitch = size / cells;
  const wireW = Math.max(2, pitch * 0.36);

  const drawWireSegment = (horizontal: boolean, idx: number, seg: number, over: boolean) => {
    const center = (idx + 0.5) * pitch;
    const start = seg * pitch;
    const brightness = over ? 1.18 : 0.78;
    const add = over ? 36 : 8;

    const grad = horizontal
      ? cCol.createLinearGradient(0, center - wireW * 0.5, 0, center + wireW * 0.5)
      : cCol.createLinearGradient(center - wireW * 0.5, 0, center + wireW * 0.5, 0);
    grad.addColorStop(0, rgbStr(base, brightness * 0.55, 4));
    grad.addColorStop(0.32, rgbStr(base, brightness * 1.05, add));
    grad.addColorStop(0.5, rgbStr(base, brightness * 1.32, add + 26));
    grad.addColorStop(0.7, rgbStr(base, brightness * 0.95, add));
    grad.addColorStop(1, rgbStr(base, brightness * 0.45, 0));

    const bGrad = horizontal
      ? cBump.createLinearGradient(0, center - wireW * 0.5, 0, center + wireW * 0.5)
      : cBump.createLinearGradient(center - wireW * 0.5, 0, center + wireW * 0.5, 0);
    const peak = over ? 255 : 155;
    bGrad.addColorStop(0, 'rgb(40,40,40)');
    bGrad.addColorStop(0.5, `rgb(${peak},${peak},${peak})`);
    bGrad.addColorStop(1, 'rgb(40,40,40)');

    if (horizontal) {
      cCol.fillStyle = grad;
      cCol.fillRect(start, center - wireW * 0.5, pitch + 0.5, wireW);
      cBump.fillStyle = bGrad;
      cBump.fillRect(start, center - wireW * 0.5, pitch + 0.5, wireW);
      cRough.fillStyle = over ? 'rgb(54,54,54)' : 'rgb(88,88,88)';
      cRough.fillRect(start, center - wireW * 0.5, pitch + 0.5, wireW);
      cAlpha.fillStyle = 'rgb(255,255,255)';
      cAlpha.fillRect(start, center - wireW * 0.5, pitch + 0.5, wireW);
    } else {
      cCol.fillStyle = grad;
      cCol.fillRect(center - wireW * 0.5, start, wireW, pitch + 0.5);
      cBump.fillStyle = bGrad;
      cBump.fillRect(center - wireW * 0.5, start, wireW, pitch + 0.5);
      cRough.fillStyle = over ? 'rgb(54,54,54)' : 'rgb(88,88,88)';
      cRough.fillRect(center - wireW * 0.5, start, wireW, pitch + 0.5);
      cAlpha.fillStyle = 'rgb(255,255,255)';
      cAlpha.fillRect(center - wireW * 0.5, start, wireW, pitch + 0.5);
    }
  };

  // Draw under-pass first, then over-pass for true plain-weave metal screen crossings
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const hOver = (i + j) % 2 === 0;
      if (hOver) {
        drawWireSegment(false, j, i, false);
        drawWireSegment(true, i, j, true);
      } else {
        drawWireSegment(true, i, j, false);
        drawWireSegment(false, j, i, true);
      }
    }
  }
}

function drawVoronoiFoam(
  size: number,
  base: Rgb,
  isMetal: boolean,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  // Open-cell Voronoi reticulated porous foam (periodic tiling)
  const grid = 8;
  const pts: Array<{ x: number; y: number }> = [];
  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      pts.push({
        x: (gx + 0.18 + rng() * 0.64) / grid,
        y: (gy + 0.18 + rng() * 0.64) / grid,
      });
    }
  }

  const colImg = cCol.createImageData(size, size);
  const bumpImg = cBump.createImageData(size, size);
  const roughImg = cRough.createImageData(size, size);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    const gy0 = Math.floor(v * grid);
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const gx0 = Math.floor(u * grid);

      let d1 = 1e9;
      let d2 = 1e9;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = (gy0 + oy + grid) % grid;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (gx0 + ox + grid) % grid;
          const p = pts[ny * grid + nx];
          let dx = p.x - u;
          let dy = p.y - v;
          if (dx > 0.5) dx -= 1;
          else if (dx < -0.5) dx += 1;
          if (dy > 0.5) dy -= 1;
          else if (dy < -0.5) dy += 1;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
          } else if (dist < d2) {
            d2 = dist;
          }
        }
      }

      // Strut ridge is where d2 - d1 is small (Voronoi cell walls)
      const edgeDist = (d2 - d1) * grid;
      const strut = Math.max(0, Math.min(1, 1 - edgeDist / 0.28));
      const strutPow = Math.pow(strut, 0.72);
      const poreDepth = Math.max(0, 1 - strutPow);

      const idx = (py * size + px) * 4;
      const shade = isMetal ? 0.24 + strutPow * 1.15 : 0.28 + strutPow * 1.1;
      const add = isMetal ? strutPow * 48 : strutPow * 34;

      colImg.data[idx] = clampByte(base.r * shade + add);
      colImg.data[idx + 1] = clampByte(base.g * shade + add);
      colImg.data[idx + 2] = clampByte(base.b * shade + add);
      colImg.data[idx + 3] = 255;

      const bVal = clampByte(24 + strutPow * 231);
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte((isMetal ? 68 : 138) + poreDepth * 115);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cCol.putImageData(colImg, 0, 0);
  cBump.putImageData(bumpImg, 0, 0);
  cRough.putImageData(roughImg, 0, 0);
}

function drawGranularPackedBed(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  // Packed GAC / biochar granular carbon bed with faceted irregular carbon chips
  const grid = 10;
  const cells: Array<{ x: number; y: number; shade: number; tilt: number }> = [];
  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      cells.push({
        x: (gx + 0.14 + rng() * 0.72) / grid,
        y: (gy + 0.14 + rng() * 0.72) / grid,
        shade: 0.65 + rng() * 0.75,
        tilt: (rng() - 0.5) * 0.6,
      });
    }
  }

  const colImg = cCol.createImageData(size, size);
  const bumpImg = cBump.createImageData(size, size);
  const roughImg = cRough.createImageData(size, size);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    const gy0 = Math.floor(v * grid);
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const gx0 = Math.floor(u * grid);

      let d1 = 1e9;
      let d2 = 1e9;
      let bestCell = cells[0];
      let bestDx = 0;
      let bestDy = 0;

      for (let oy = -1; oy <= 1; oy++) {
        const ny = (gy0 + oy + grid) % grid;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (gx0 + ox + grid) % grid;
          const c = cells[ny * grid + nx];
          let dx = c.x - u;
          let dy = c.y - v;
          if (dx > 0.5) dx -= 1;
          else if (dx < -0.5) dx += 1;
          if (dy > 0.5) dy -= 1;
          else if (dy < -0.5) dy += 1;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
            bestCell = c;
            bestDx = dx;
            bestDy = dy;
          } else if (dist < d2) {
            d2 = dist;
          }
        }
      }

      // Crevices between granules are dark, facets are bright & domed
      const gap = Math.min(1, ((d2 - d1) * grid) / 0.18);
      const dome = Math.max(0, 1 - d1 * grid * 1.15);
      const facetLight = 1 + (bestDx * 0.7 + bestDy * 0.7) * grid * bestCell.tilt;
      const tone = gap * (0.55 + dome * 0.65) * bestCell.shade * facetLight;

      const idx = (py * size + px) * 4;
      const add = gap * (18 + dome * 28);
      colImg.data[idx] = clampByte(base.r * tone + add);
      colImg.data[idx + 1] = clampByte(base.g * tone + add);
      colImg.data[idx + 2] = clampByte(base.b * tone + add);
      colImg.data[idx + 3] = 255;

      const bVal = clampByte(gap * (90 + dome * 165));
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte(240 - gap * dome * 75);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cCol.putImageData(colImg, 0, 0);
  cBump.putImageData(bumpImg, 0, 0);
  cRough.putImageData(roughImg, 0, 0);
}

function drawCoatedSurface(
  size: number,
  base: Rgb,
  kind: 'coated-cnt' | 'coated-mxene' | 'coated-polymer' | 'coated-oxide' | 'coated-rgo',
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  // Start with subtle underlying cloth/carbon substrate
  drawClothTwill(size, base, cCol, cBump, cRough, rng);

  // Coat with material-specific functional micro-layer
  if (kind === 'coated-cnt') {
    // Velvety ultra-dark matte nanotube carpet over weave
    cCol.fillStyle = 'rgba(12,13,16,0.68)';
    cCol.fillRect(0, 0, size, size);
    cRough.fillStyle = 'rgba(235,235,235,0.72)';
    cRough.fillRect(0, 0, size, size);
    for (let i = 0; i < size * 2; i++) {
      const x = rng() * size;
      const y = rng() * size;
      cCol.fillStyle = rng() > 0.5 ? 'rgba(54,58,66,0.28)' : 'rgba(2,2,4,0.45)';
      cCol.fillRect(x, y, 2, 2);
    }
  } else if (kind === 'coated-mxene') {
    // 2D metallic blue-slate layered Ti3C2Tx flakes
    cCol.fillStyle = 'rgba(26,44,72,0.42)';
    cCol.fillRect(0, 0, size, size);
    for (let i = 0; i < Math.round(size * 0.7); i++) {
      const x = rng() * size;
      const y = rng() * size;
      const r = (0.014 + rng() * 0.032) * size;
      cCol.fillStyle = rng() > 0.45 ? 'rgba(125,165,212,0.28)' : 'rgba(22,38,62,0.34)';
      cCol.beginPath();
      cCol.ellipse(x, y, r, r * 0.65, rng() * Math.PI, 0, Math.PI * 2);
      cCol.fill();
      cRough.fillStyle = 'rgba(72,72,72,0.45)';
      cRough.beginPath();
      cRough.arc(x, y, r * 0.8, 0, Math.PI * 2);
      cRough.fill();
    }
  } else if (kind === 'coated-polymer') {
    // Smooth glossy deep-indigo PEDOT:PSS conductive polymer glaze
    cCol.fillStyle = 'rgba(14,32,64,0.5)';
    cCol.fillRect(0, 0, size, size);
    cRough.fillStyle = 'rgba(92,92,92,0.65)';
    cRough.fillRect(0, 0, size, size);
  } else if (kind === 'coated-oxide') {
    // Magnetite / iron-oxide granular nanoparticle speckles on carbon
    for (let i = 0; i < Math.round(size * 2.2); i++) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 1 + rng() * (size * 0.011);
      cCol.fillStyle = rng() > 0.35 ? 'rgba(122,74,52,0.52)' : 'rgba(64,38,28,0.48)';
      cCol.beginPath();
      cCol.arc(x, y, r, 0, Math.PI * 2);
      cCol.fill();
      cBump.fillStyle = 'rgba(220,220,220,0.4)';
      cBump.beginPath();
      cBump.arc(x, y, r, 0, Math.PI * 2);
      cBump.fill();
    }
  } else {
    // Wrinkled rGO nanosheet sheen
    for (let i = 0; i < Math.round(size * 0.9); i++) {
      const x = rng() * size;
      const y = rng() * size;
      const len = (0.05 + rng() * 0.14) * size;
      const ang = rng() * Math.PI * 2;
      cCol.strokeStyle = rng() > 0.5 ? 'rgba(155,165,178,0.22)' : 'rgba(10,12,16,0.34)';
      cCol.lineWidth = Math.max(1, size * 0.005);
      cCol.beginPath();
      cCol.moveTo(x, y);
      cCol.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      cCol.stroke();
      cBump.strokeStyle = 'rgba(230,230,230,0.3)';
      cBump.beginPath();
      cBump.moveTo(x, y);
      cBump.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      cBump.stroke();
    }
  }
}

function drawCathodeCatalyst(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  // Fine spray-coated / rolled porous catalyst ink layer (Pt/C, MnO2, AC, Fe-N-C)
  cCol.fillStyle = rgbStr(base, 0.92, 16);
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(118,118,118)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(176,176,176)';
  cRough.fillRect(0, 0, size, size);

  const dots = Math.round(size * 4.5);
  for (let i = 0; i < dots; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 0.8 + rng() * (size * 0.01);
    const bright = rng() > 0.45;
    cCol.fillStyle = bright ? rgbStr(base, 1.28, 32) : rgbStr(base, 0.65, 6);
    cCol.beginPath();
    cCol.arc(x, y, r, 0, Math.PI * 2);
    cCol.fill();

    const bv = bright ? 190 : 72;
    cBump.fillStyle = `rgb(${bv},${bv},${bv})`;
    cBump.beginPath();
    cBump.arc(x, y, r, 0, Math.PI * 2);
    cBump.fill();

    const rv = bright ? 132 : 210;
    cRough.fillStyle = `rgb(${rv},${rv},${rv})`;
    cRough.beginPath();
    cRough.arc(x, y, r, 0, Math.PI * 2);
    cRough.fill();
  }
}

function drawPtfeGdl(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  // Hydrophobic microporous sintered PTFE diffusion sheet
  cCol.fillStyle = rgbStr(base, 1.0, 0);
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(128,128,128)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(172,172,172)';
  cRough.fillRect(0, 0, size, size);

  // Subtle woven carbon-cloth impression beneath PTFE diffusion layers
  const step = size / 24;
  cCol.strokeStyle = 'rgba(100,116,139,0.11)';
  cCol.lineWidth = Math.max(1, step * 0.25);
  for (let i = 0; i < 24; i++) {
    const pos = i * step;
    cCol.beginPath();
    cCol.moveTo(pos, 0);
    cCol.lineTo(pos, size);
    cCol.stroke();
    cCol.beginPath();
    cCol.moveTo(0, pos);
    cCol.lineTo(size, pos);
    cCol.stroke();
  }

  // Fine matte PTFE powder grain
  const specks = Math.round(size * 2.5);
  for (let i = 0; i < specks; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const s = 1 + rng() * 2;
    const v = rng() > 0.5 ? 255 : 190;
    cCol.fillStyle = `rgba(${v},${v},${v},0.16)`;
    cCol.fillRect(x, y, s, s);
    const bv = clampByte(115 + (rng() - 0.5) * 60);
    cBump.fillStyle = `rgb(${bv},${bv},${bv})`;
    cBump.fillRect(x, y, s, s);
  }
}

function drawBrushedMetal(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  cCol.fillStyle = rgbStr(base, 1, 0);
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(128,128,128)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(88,88,88)';
  cRough.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const d = (rng() - 0.5) * 20;
    cCol.fillStyle = rgbStr(base, 1, d);
    cCol.fillRect(0, y, size, 1);
    const b = clampByte(128 + d * 1.5);
    cBump.fillStyle = `rgb(${b},${b},${b})`;
    cBump.fillRect(0, y, size, 1);
    const r = clampByte(82 - d * 1.1);
    cRough.fillStyle = `rgb(${r},${r},${r})`;
    cRough.fillRect(0, y, size, 1);
  }
}

function drawThreadedSteel(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D
) {
  // Fine helical machine screw thread bands along cylinder height (V axis)
  const bands = 28;
  const bandH = size / bands;
  for (let i = 0; i < bands; i++) {
    const y = i * bandH;
    const g = cCol.createLinearGradient(0, y, 0, y + bandH);
    g.addColorStop(0, rgbStr(base, 0.55, 0));
    g.addColorStop(0.45, rgbStr(base, 1.18, 22));
    g.addColorStop(0.7, rgbStr(base, 0.92, 8));
    g.addColorStop(1, rgbStr(base, 0.55, 0));
    cCol.fillStyle = g;
    cCol.fillRect(0, y, size, bandH + 0.5);

    const bg = cBump.createLinearGradient(0, y, 0, y + bandH);
    bg.addColorStop(0, 'rgb(30,30,30)');
    bg.addColorStop(0.5, 'rgb(245,245,245)');
    bg.addColorStop(1, 'rgb(30,30,30)');
    cBump.fillStyle = bg;
    cBump.fillRect(0, y, size, bandH + 0.5);

    const rg = cRough.createLinearGradient(0, y, 0, y + bandH);
    rg.addColorStop(0, 'rgb(140,140,140)');
    rg.addColorStop(0.5, 'rgb(52,52,52)');
    rg.addColorStop(1, 'rgb(140,140,140)');
    cRough.fillStyle = rg;
    cRough.fillRect(0, y, size, bandH + 0.5);
  }
}

function drawEpdmRubber(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  cCol.fillStyle = rgbStr(base, 1, 0);
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(128,128,128)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(225,225,225)';
  cRough.fillRect(0, 0, size, size);
  for (let i = 0; i < size * 2; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const d = (rng() - 0.5) * 14;
    cCol.fillStyle = rgbStr(base, 1, d);
    cCol.fillRect(x, y, 2, 2);
    const bv = clampByte(128 + d * 2.5);
    cBump.fillStyle = `rgb(${bv},${bv},${bv})`;
    cBump.fillRect(x, y, 2, 2);
  }
}

function drawPemMembrane(
  size: number,
  base: Rgb,
  cCol: CanvasRenderingContext2D,
  cBump: CanvasRenderingContext2D,
  cRough: CanvasRenderingContext2D,
  rng: () => number
) {
  cCol.fillStyle = rgbStr(base, 1, 10);
  cCol.fillRect(0, 0, size, size);
  cBump.fillStyle = 'rgb(128,128,128)';
  cBump.fillRect(0, 0, size, size);
  cRough.fillStyle = 'rgb(96,96,96)';
  cRough.fillRect(0, 0, size, size);

  // Subtle polymer ionomer reinforcement grid
  const step = size / 16;
  cCol.strokeStyle = 'rgba(255,255,255,0.12)';
  cCol.lineWidth = Math.max(1, step * 0.14);
  for (let i = 0; i < 16; i++) {
    cCol.beginPath();
    cCol.moveTo(i * step, 0);
    cCol.lineTo(i * step, size);
    cCol.stroke();
    cCol.beginPath();
    cCol.moveTo(0, i * step);
    cCol.lineTo(size, i * step);
    cCol.stroke();
  }
  for (let i = 0; i < size; i++) {
    const x = rng() * size;
    const y = rng() * size;
    cBump.fillStyle = rng() > 0.5 ? 'rgba(150,150,150,0.35)' : 'rgba(106,106,106,0.35)';
    cBump.fillRect(x, y, 2, 2);
  }
}

interface CachedCanvasBundle {
  readonly colCanvas: HTMLCanvasElement;
  readonly bumpCanvas: HTMLCanvasElement;
  readonly roughCanvas: HTMLCanvasElement;
  readonly alphaCanvas?: HTMLCanvasElement;
  readonly repeatX: number;
  readonly repeatY: number;
  readonly metalness: number;
  readonly roughness: number;
  readonly bumpScale: number;
  readonly alphaTest?: number;
  readonly transparent?: boolean;
  readonly doubleSided?: boolean;
}

/**
 * Bounded module-level LRU cache of deterministic CPU-rendered 2D HTMLCanvasElement PBR maps.
 * Persists across 2D <-> 3D / Canvas remounts so expensive procedural draws (e.g. Voronoi foam,
 * granular packed beds, tangled felt fibers) never stall the main thread twice, while every
 * WebGL CanvasTexture wrapper remains strictly owned and disposed by its active Canvas's
 * ProceduralTexturePool (0 cross-context WebGL leaks).
 */
const MAX_SHARED_CANVAS_CACHE = 32;
const sharedCanvasCache = new Map<string, CachedCanvasBundle>();

function getOrGenerateCanvasBundle(
  kind: ProceduralMaterialKind,
  baseHex: string,
  size: number
): CachedCanvasBundle {
  const cacheKey = `${size}|${kind}|${baseHex.toLowerCase()}`;
  const cached = sharedCanvasCache.get(cacheKey);
  if (cached) {
    sharedCanvasCache.delete(cacheKey);
    sharedCanvasCache.set(cacheKey, cached);
    return cached;
  }

  const rng = createMulberry32(hashString(`${kind}|${baseHex}`));
  const base = hexToRgb(baseHex);

  const [colCanvas, cCol] = makeCanvas(size);
  const [bumpCanvas, cBump] = makeCanvas(size);
  const [roughCanvas, cRough] = makeCanvas(size);
  let alphaCanvas: HTMLCanvasElement | undefined;

  let repeatX = 2.5;
  let repeatY = 2.5;
  let metalness = 0.14;
  let roughness = 0.78;
  let bumpScale = 0.018;
  let alphaTest: number | undefined;
  let transparent: boolean | undefined;
  let doubleSided: boolean | undefined;

  switch (kind) {
    case 'cloth':
      drawClothTwill(size, base, cCol, cBump, cRough, rng);
      repeatX = 3;
      repeatY = 3;
      metalness = 0.26;
      roughness = 0.6;
      bumpScale = 0.022;
      break;
    case 'felt':
      drawCarbonFelt(size, base, cCol, cBump, cRough, rng);
      repeatX = 2.2;
      repeatY = 2.2;
      metalness = 0.06;
      roughness = 0.94;
      bumpScale = 0.032;
      break;
    case 'paper':
      drawCarbonPaper(size, base, cCol, cBump, cRough, rng);
      repeatX = 2.8;
      repeatY = 2.8;
      metalness = 0.18;
      roughness = 0.72;
      bumpScale = 0.014;
      break;
    case 'planar':
      drawMachinedGraphitePlate(size, base, cCol, cBump, cRough, rng);
      repeatX = 2;
      repeatY = 2;
      metalness = 0.42;
      roughness = 0.38;
      bumpScale = 0.008;
      break;
    case 'stainless-mesh': {
      const [aCanvas, cAlpha] = makeCanvas(size);
      alphaCanvas = aCanvas;
      drawStainlessWovenMesh(size, hexToRgb('#cfd8e3'), cCol, cBump, cRough, cAlpha, 12);
      repeatX = 3.2;
      repeatY = 3.2;
      metalness = 0.88;
      roughness = 0.25;
      bumpScale = 0.024;
      alphaTest = 0.45;
      doubleSided = true;
      break;
    }
    case 'cathode-mesh': {
      const [aCanvas, cAlpha] = makeCanvas(size);
      alphaCanvas = aCanvas;
      drawStainlessWovenMesh(size, hexToRgb('#d8e2ee'), cCol, cBump, cRough, cAlpha, 16);
      repeatX = 3.5;
      repeatY = 3.5;
      metalness = 0.86;
      roughness = 0.24;
      bumpScale = 0.016;
      alphaTest = 0.42;
      transparent = false;
      doubleSided = true;
      break;
    }
    case 'foam-carbon':
      drawVoronoiFoam(Math.min(size, 256), base, false, cCol, cBump, cRough, rng);
      repeatX = 2.6;
      repeatY = 2.6;
      metalness = 0.18;
      roughness = 0.82;
      bumpScale = 0.036;
      break;
    case 'foam-metal':
      drawVoronoiFoam(Math.min(size, 256), hexToRgb('#bcc3cc'), true, cCol, cBump, cRough, rng);
      repeatX = 2.8;
      repeatY = 2.8;
      metalness = 0.84;
      roughness = 0.34;
      bumpScale = 0.036;
      break;
    case 'granular':
      drawGranularPackedBed(Math.min(size, 256), base, cCol, cBump, cRough, rng);
      repeatX = 2.4;
      repeatY = 2.4;
      metalness = 0.12;
      roughness = 0.9;
      bumpScale = 0.04;
      break;
    case 'coated-cnt':
      drawCoatedSurface(size, base, 'coated-cnt', cCol, cBump, cRough, rng);
      repeatX = 2.6;
      repeatY = 2.6;
      metalness = 0.08;
      roughness = 0.92;
      bumpScale = 0.02;
      break;
    case 'coated-mxene':
      drawCoatedSurface(size, base, 'coated-mxene', cCol, cBump, cRough, rng);
      repeatX = 2.6;
      repeatY = 2.6;
      metalness = 0.56;
      roughness = 0.36;
      bumpScale = 0.016;
      break;
    case 'coated-polymer':
      drawCoatedSurface(size, base, 'coated-polymer', cCol, cBump, cRough, rng);
      repeatX = 2.6;
      repeatY = 2.6;
      metalness = 0.22;
      roughness = 0.42;
      bumpScale = 0.014;
      break;
    case 'coated-oxide':
      drawCoatedSurface(size, base, 'coated-oxide', cCol, cBump, cRough, rng);
      repeatX = 2.6;
      repeatY = 2.6;
      metalness = 0.28;
      roughness = 0.68;
      bumpScale = 0.024;
      break;
    case 'coated-rgo':
      drawCoatedSurface(size, base, 'coated-rgo', cCol, cBump, cRough, rng);
      repeatX = 2.6;
      repeatY = 2.6;
      metalness = 0.32;
      roughness = 0.54;
      bumpScale = 0.022;
      break;
    case 'cathode-catalyst':
      drawCathodeCatalyst(size, base, cCol, cBump, cRough, rng);
      repeatX = 2.8;
      repeatY = 2.8;
      metalness = 0.28;
      roughness = 0.66;
      bumpScale = 0.018;
      break;
    case 'cathode-ptfe':
      drawPtfeGdl(size, base, cCol, cBump, cRough, rng);
      repeatX = 2.0;
      repeatY = 2.0;
      metalness = 0.05;
      roughness = 0.64;
      bumpScale = 0.012;
      break;
    case 'cathode-metal':
      drawBrushedMetal(size, base, cCol, cBump, cRough, rng);
      repeatX = 2.0;
      repeatY = 2.0;
      metalness = 0.88;
      roughness = 0.28;
      bumpScale = 0.01;
      break;
    case 'brushed-aluminum':
      drawBrushedMetal(size, base, cCol, cBump, cRough, rng);
      repeatX = 2.0;
      repeatY = 1.0;
      metalness = 0.78;
      roughness = 0.32;
      bumpScale = 0.008;
      break;
    case 'threaded-steel':
      drawThreadedSteel(size, base, cCol, cBump, cRough);
      repeatX = 1.0;
      repeatY = 4.0;
      metalness = 0.88;
      roughness = 0.24;
      bumpScale = 0.022;
      break;
    case 'epdm-rubber':
      drawEpdmRubber(size, base, cCol, cBump, cRough, rng);
      repeatX = 2.0;
      repeatY = 2.0;
      metalness = 0.04;
      roughness = 0.88;
      bumpScale = 0.01;
      break;
    case 'pem-membrane':
      drawPemMembrane(size, base, cCol, cBump, cRough, rng);
      repeatX = 2.0;
      repeatY = 2.0;
      metalness = 0.06;
      roughness = 0.34;
      bumpScale = 0.008;
      break;
  }

  const bundle: CachedCanvasBundle = {
    colCanvas,
    bumpCanvas,
    roughCanvas,
    ...(alphaCanvas ? { alphaCanvas } : {}),
    repeatX,
    repeatY,
    metalness,
    roughness,
    bumpScale,
    ...(alphaTest !== undefined ? { alphaTest } : {}),
    ...(transparent !== undefined ? { transparent } : {}),
    ...(doubleSided !== undefined ? { doubleSided } : {}),
  };

  sharedCanvasCache.set(cacheKey, bundle);
  while (sharedCanvasCache.size > MAX_SHARED_CANVAS_CACHE) {
    const oldest = sharedCanvasCache.keys().next().value;
    if (oldest === undefined) break;
    sharedCanvasCache.delete(oldest);
  }
  return bundle;
}

function generatePbrSet(
  kind: ProceduralMaterialKind,
  baseHex: string,
  quality: GraphicsQuality,
  compactDevice = false
): ProceduralPbrSet {
  const isPixelLoopKind = kind === 'foam-carbon' || kind === 'foam-metal' || kind === 'granular';
  const baseSize = qualityToTextureSize(quality, compactDevice);
  const size = isPixelLoopKind ? Math.min(256, baseSize) : baseSize;
  const anisotropy = quality === 'high' && !compactDevice ? 8 : quality === 'balanced' ? 4 : 1;
  const bundle = getOrGenerateCanvasBundle(kind, baseHex, size);

  return {
    map: finalizeTexture(bundle.colCanvas, bundle.repeatX, bundle.repeatY, true, anisotropy),
    bumpMap: finalizeTexture(bundle.bumpCanvas, bundle.repeatX, bundle.repeatY, false, anisotropy),
    roughnessMap: finalizeTexture(
      bundle.roughCanvas,
      bundle.repeatX,
      bundle.repeatY,
      false,
      anisotropy
    ),
    ...(bundle.alphaCanvas
      ? {
          alphaMap: finalizeTexture(
            bundle.alphaCanvas,
            bundle.repeatX,
            bundle.repeatY,
            false,
            anisotropy
          ),
        }
      : {}),
    metalness: bundle.metalness,
    roughness: bundle.roughness,
    bumpScale: bundle.bumpScale,
    ...(bundle.alphaTest !== undefined ? { alphaTest: bundle.alphaTest } : {}),
    ...(bundle.transparent !== undefined ? { transparent: bundle.transparent } : {}),
    ...(bundle.doubleSided !== undefined ? { doubleSided: bundle.doubleSided } : {}),
  };
}

function disposePbrSet(set: ProceduralPbrSet): void {
  set.map.dispose();
  set.bumpMap.dispose();
  set.roughnessMap.dispose();
  set.alphaMap?.dispose();
}

/**
 * Bounded LRU PBR texture pool scoped to a WebGL `<Canvas>` lifecycle.
 * - Reuses texture sets across Air-Cathode <-> H-Cell topology switches (0 ms + 0 leaks).
 * - Immediately disposes evicted entries and disposes ALL textures on quality-tier change
 *   or Canvas unmount.
 */
export class ProceduralTexturePool {
  private readonly cache = new Map<string, ProceduralPbrSet>();
  private readonly maxEntries: number;
  private currentQuality: GraphicsQuality;
  private compactDevice: boolean;

  constructor(quality: GraphicsQuality = 'high', maxEntries = 24, compactDevice = false) {
    this.currentQuality = quality;
    this.maxEntries = maxEntries;
    this.compactDevice = compactDevice;
  }

  public setQuality(quality: GraphicsQuality): void {
    if (this.currentQuality === quality) return;
    this.disposeAll();
    this.currentQuality = quality;
  }

  public getQuality(): GraphicsQuality {
    return this.currentQuality;
  }

  public get(kind: ProceduralMaterialKind, baseHex: string): ProceduralPbrSet {
    const key = `${this.currentQuality}|${this.compactDevice ? 'c' : 'd'}|${kind}|${baseHex.toLowerCase()}`;
    const existing = this.cache.get(key);
    if (existing) {
      // Refresh LRU recency
      this.cache.delete(key);
      this.cache.set(key, existing);
      return existing;
    }

    const created = generatePbrSet(kind, baseHex, this.currentQuality, this.compactDevice);
    this.cache.set(key, created);

    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (oldest) disposePbrSet(oldest);
    }

    return created;
  }

  public disposeAll(): void {
    for (const set of this.cache.values()) {
      disposePbrSet(set);
    }
    this.cache.clear();
  }
}
