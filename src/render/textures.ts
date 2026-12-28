import * as THREE from 'three';

/** Textura de ruído procedimental (sem ficheiros de imagem). */
export function noiseTexture(base: string, variation: number, size = 256, speckles = 0.0): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  // ruído em duas escalas, com repetição perfeita
  const coarse = randomGrid(16);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const n = (Math.random() - 0.5) * variation + sampleGrid(coarse, 16, (x / size) * 16, (y / size) * 16) * variation * 1.4;
      const sp = Math.random() < speckles ? -40 : 0;
      d[i] = clamp(d[i] + n + sp);
      d[i + 1] = clamp(d[i + 1] + n + sp);
      d[i + 2] = clamp(d[i + 2] + n * 0.8 + sp);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function randomGrid(n: number): number[] {
  return Array.from({ length: n * n }, () => Math.random() - 0.5);
}

function sampleGrid(g: number[], n: number, x: number, y: number): number {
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
const clamp = (v: number) => Math.max(0, Math.min(255, v));
