import * as THREE from 'three';
import { fbm, mulberry32 } from '../../textures';

/**
 * Sujidade do vidro do painel (256×128, gerada uma vez e partilhada):
 * R = dedadas (espirais de cristas finas, manchas ovais, mais nos cantos de
 * baixo, onde o piloto carrega nos botões), G = pó (grão fino + acumulação
 * junto ao rebordo), B = micro-riscos (linhas finas, quase todas na
 * horizontal, do pano), A = 1. Cobre o vidro todo (u ao longo, v para cima).
 */
const W = 256;
const H = 128;
let tex: THREE.DataTexture | null = null;

export function glassTexture(): THREE.DataTexture {
  if (tex) return tex;
  const fp = new Float32Array(W * H);
  const dust = new Float32Array(W * H);
  const scr = new Float32Array(W * H);
  const rnd = mulberry32(4242);
  const grain = fbm(256, 64, 2, 91, 0.5);
  const cloud = fbm(256, 8, 3, 92, 0.55);
  const at = (f: Float32Array, x: number, y: number) => f[((y & 255) << 8) | (x & 255)];
  // dedadas: elipses com cristas concêntricas
  const prints: [number, number][] = [
    [0.12, 0.12],
    [0.88, 0.1],
    [0.2, 0.2],
    [0.62, 0.15],
    [0.42, 0.7],
    [0.93, 0.55],
  ];
  for (const [u, v] of prints) {
    const cx = u * W + (rnd() - 0.5) * 10;
    const cy = v * H + (rnd() - 0.5) * 6;
    const rx = 9 + rnd() * 6;
    const ry = 12 + rnd() * 6;
    const ang = rnd() * Math.PI;
    const s = 0.5 + rnd() * 0.5;
    const c = Math.cos(ang);
    const sn = Math.sin(ang);
    for (let y = Math.floor(cy - ry - 2); y <= cy + ry + 2; y++)
      for (let x = Math.floor(cx - ry - 2); x <= cx + ry + 2; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const dx = x - cx;
        const dy = y - cy;
        const ex = (dx * c + dy * sn) / rx;
        const ey = (-dx * sn + dy * c) / ry;
        const d = Math.hypot(ex, ey);
        if (d >= 1) continue;
        const ridges = 0.5 + 0.5 * Math.sin(d * 34 + at(grain, x, y) * 3);
        const k = (1 - d * d) * (0.35 + 0.65 * ridges) * s;
        const i = y * W + x;
        fp[i] = Math.max(fp[i], k);
      }
  }
  // micro-riscos (pano) e um ou outro risco mais fundo
  const line = (x0: number, y0: number, ang: number, len: number, v: number) => {
    for (let t = 0; t < len; t += 0.5) {
      const x = Math.round(x0 + Math.cos(ang) * t);
      const y = Math.round(y0 + Math.sin(ang) * t);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = y * W + x;
      scr[i] = Math.max(scr[i], v * Math.sin((Math.PI * t) / len) ** 0.5);
    }
  };
  for (let k = 0; k < 70; k++) line(rnd() * W, rnd() * H, (rnd() - 0.5) * 0.5 + (rnd() < 0.2 ? Math.PI / 2 : 0), 6 + rnd() * 40, 0.25 + rnd() * 0.5);
  for (let k = 0; k < 4; k++) line(rnd() * W, rnd() * H, (rnd() - 0.5) * 1.2, 30 + rnd() * 60, 0.9);
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const edge = Math.min(x, W - 1 - x, y * 2, (H - 1 - y) * 2) / W;
      const d = Math.max(0, at(grain, x * 3, y * 3) - 0.62) * 2.2 + Math.max(0, at(cloud, x, y) - 0.45) * 0.7 + Math.max(0, 0.06 - edge) * 9;
      dust[i] = Math.min(1, d);
      data[i * 4] = Math.round(Math.min(1, fp[i]) * 255);
      data[i * 4 + 1] = Math.round(dust[i] * 255);
      data[i * 4 + 2] = Math.round(Math.min(1, scr[i]) * 255);
      data[i * 4 + 3] = 255;
    }
  tex = new THREE.DataTexture(data, W, H);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
