import * as THREE from 'three';

/**
 * Texturas procedimentais (sem ficheiros de imagem): tudo é gerado em canvas
 * no arranque, para o jogo não depender de downloads.
 */

/** Textura de ruído colorida (grão simples), com repetição perfeita. */
export function noiseTexture(base: string, variation: number, size = 256, speckles = 0.0): THREE.CanvasTexture {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  const coarse = randomGrid(16, Math.random);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const n = (Math.random() - 0.5) * variation + sampleGrid(coarse, 16, (x / size) * 16, (y / size) * 16) * variation * 1.4;
      const sp = Math.random() < speckles ? -40 : 0;
      d[i] = clamp255(d[i] + n + sp);
      d[i + 1] = clamp255(d[i + 1] + n + sp);
      d[i + 2] = clamp255(d[i + 2] + n * 0.8 + sp);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvasTexture(c, true);
}

/**
 * Ruído fractal (fBm) com repetição perfeita, valores ~0..1.
 * `octaves` escalas, a primeira com `cells` células por lado.
 */
export function fbm(size: number, cells: number, octaves: number, seed: number, gain = 0.5): Float32Array {
  const rnd = mulberry32(seed);
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const n = cells << o;
    const g = randomGrid(n, rnd);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        out[y * size + x] += sampleGrid(g, n, (x / size) * n, (y / size) * n) * amp;
      }
    }
    total += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] = out[i] / total + 0.5;
  return out;
}

/**
 * Textura de detalhe em tons de cinzento (média ~0.5): R = ruído fino, G = ruído médio,
 * B = manchas grandes. Os shaders combinam os canais à escala que quiserem.
 */
export function detailTexture(size = 256, seed = 1): THREE.DataTexture {
  const a = fbm(size, 32, 3, seed, 0.6);
  const b = fbm(size, 8, 3, seed + 1, 0.55);
  const c = fbm(size, 2, 3, seed + 2, 0.5);
  const rnd = mulberry32(seed + 3);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    // grão fino com algumas pedrinhas (pontos claros/escuros)
    const r = rnd();
    const stone = r < 0.006 ? 0.35 : r > 0.994 ? -0.3 : 0;
    data[i * 4] = clamp255((stretch(a[i], 1.8) + stone) * 255);
    data[i * 4 + 1] = clamp255(stretch(b[i], 1.8) * 255);
    data[i * 4 + 2] = clamp255(stretch(c[i], 2.0) * 255);
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function canvasTexture(c: HTMLCanvasElement, repeat = false, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Faixa/painel de texto (faixas publicitárias, pórtico, torre) */
export function bannerTexture(text: string, bg = '#d8342c', fg = '#fff', w = 512, h = 64, sub?: string): THREE.CanvasTexture {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(h * (sub ? 0.5 : 0.68))}px system-ui, sans-serif`;
  ctx.fillText(text, w / 2, h * (sub ? 0.38 : 0.53), w * 0.94);
  if (sub) {
    ctx.font = `${Math.round(h * 0.26)}px system-ui, sans-serif`;
    ctx.fillText(sub, w / 2, h * 0.78, w * 0.94);
  }
  return canvasTexture(c);
}

export function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomGrid(n: number, rnd: () => number): Float32Array {
  const g = new Float32Array(n * n);
  for (let i = 0; i < g.length; i++) g[i] = rnd() - 0.5;
  return g;
}

function sampleGrid(g: ArrayLike<number>, n: number, x: number, y: number): number {
  const x0 = Math.floor(x) % n;
  const y0 = Math.floor(y) % n;
  const x1 = (x0 + 1) % n;
  const y1 = (y0 + 1) % n;
  const fx = smooth(x - Math.floor(x));
  const fy = smooth(y - Math.floor(y));
  const a = g[y0 * n + x0] + (g[y0 * n + x1] - g[y0 * n + x0]) * fx;
  const b = g[y1 * n + x0] + (g[y1 * n + x1] - g[y1 * n + x0]) * fx;
  return a + (b - a) * fy;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const stretch = (v: number, k: number) => Math.max(0, Math.min(1, (v - 0.5) * k + 0.5));
export const clamp255 = (v: number) => Math.max(0, Math.min(255, v));
