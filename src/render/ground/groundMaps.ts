import * as THREE from 'three';
import { fbm, mulberry32 } from '../textures';
import { textureMean } from '../fx/noTile';

/**
 * Mapas PBR procedimentais do chão de terra e de relva (`FX.groundDetail`).
 *
 * Dois mosaicos 512² que se repetem sem costuras em espaço do mundo (1 mosaico =
 * `GROUND_TILE` m à escala do kart; nas pistas RC o shader lê-os 2,5× mais apertados):
 *
 *  A (RGBA): R altura (1 = topo), G albedo relativo (0,5 = neutro; pedras mais claras
 *    ou mais escuras, torrões húmidos mais escuros), B gretas de terra seca (1 = fundo
 *    da greta), A máscara de pedra (as pedras são mais lisas e acinzentadas)
 *  N (RGBA): RG gradiente da altura sem as gretas (normal em XZ: 0,5 = plano),
 *    BA gradiente só das gretas (o shader só as mostra onde o chão está seco)
 *
 * A altura junta: ondulação do solo (fBm), torrões soltos, gravilha fina e pedrinhas
 * elípticas com facetas. As gretas são as arestas de um Voronoi deformado (polígonos de
 * lama seca de ~12 cm). Gerado no arranque (~60 ms), sem ficheiros.
 */
export const GROUND_TILE = 1.2;
const N = 512;

export interface GroundMaps {
  a: THREE.DataTexture;
  n: THREE.DataTexture;
  meanA: THREE.Vector4;
  meanN: THREE.Vector4;
}

let cached: GroundMaps | null = null;

export function groundMaps(): GroundMaps {
  if (cached) return cached;
  const rnd = mulberry32(77);
  const soil = fbm(N, 6, 5, 91, 0.55);
  const fine = fbm(N, 48, 2, 92, 0.6);
  const h = new Float32Array(N * N);
  const alb = new Float32Array(N * N).fill(0.5);
  const stone = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    h[i] = 0.28 + (soil[i] - 0.5) * 0.3 + (fine[i] - 0.5) * 0.08;
    alb[i] = 0.5 + (fine[i] - 0.5) * 0.12 + (soil[i] - 0.5) * 0.1;
  }
  // torrões (terra solta): calotes baixas e largas, mais escuras (húmidas por baixo) ou claras
  splat(h, alb, stone, rnd, 260, 7, 16, 0.05, 0.12, 0.38, 0.6, 0);
  // gravilha fina
  splat(h, alb, stone, rnd, 1400, 1.2, 3, 0.05, 0.1, 0.25, 0.85, 1);
  // pedrinhas (6–25 mm à escala do kart)
  splat(h, alb, stone, rnd, 420, 3, 9, 0.12, 0.3, 0.15, 0.95, 1);
  // algumas pedras maiores
  splat(h, alb, stone, rnd, 14, 9, 15, 0.25, 0.4, 0.25, 0.8, 1);

  const crack = cracks(rnd);

  const A = new Uint8Array(N * N * 4);
  const Nn = new Uint8Array(N * N * 4);
  const at = (x: number, y: number) => h[((y + N) % N) * N + ((x + N) % N)];
  const ct = (x: number, y: number) => crack[((y + N) % N) * N + ((x + N) % N)];
  // gradiente em "unidades de altura por texel": o shader escala-o para metros
  const K = 6;
  const KC = 2.5;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      A[i * 4] = q(h[i]);
      A[i * 4 + 1] = q(alb[i]);
      A[i * 4 + 2] = q(crack[i]);
      A[i * 4 + 3] = q(stone[i]);
      const gx = (at(x + 1, y) - at(x - 1, y)) * 0.5 * K;
      const gz = (at(x, y + 1) - at(x, y - 1)) * 0.5 * K;
      const cx = (ct(x + 1, y) - ct(x - 1, y)) * 0.5 * KC;
      const cz = (ct(x, y + 1) - ct(x, y - 1)) * 0.5 * KC;
      Nn[i * 4] = q(0.5 - gx);
      Nn[i * 4 + 1] = q(0.5 - gz);
      Nn[i * 4 + 2] = q(0.5 + cx);
      Nn[i * 4 + 3] = q(0.5 + cz);
    }
  }
  const mk = (d: Uint8Array) => {
    const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  const a = mk(A);
  const n = mk(Nn);
  return (cached = { a, n, meanA: textureMean(a), meanN: textureMean(n) });
}

const q = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);

/**
 * Calotes elípticas com rotação (pedras ou torrões), com volta nas bordas; fica a mais
 * alta em cada texel. `rMin..rMax` em texels, `hMin..hMax` altura do topo, `albLo..albHi`
 * o albedo relativo da pedra e `isStone` a máscara.
 */
function splat(
  h: Float32Array, alb: Float32Array, stone: Float32Array, rnd: () => number,
  count: number, rMin: number, rMax: number, hMin: number, hMax: number,
  albLo: number, albHi: number, isStone: number,
): void {
  for (let s = 0; s < count; s++) {
    const cx = rnd() * N;
    const cy = rnd() * N;
    const r = rMin + (rMax - rMin) * rnd() * rnd();
    const ax = r * (0.7 + rnd() * 0.6);
    const ay = r * (0.5 + rnd() * 0.4);
    const rot = rnd() * Math.PI;
    const c = Math.cos(rot), sn = Math.sin(rot);
    const top = hMin + (hMax - hMin) * rnd();
    // as pedras assentam meio enterradas: a base fica abaixo do solo à volta
    const base = isStone ? 0.18 + rnd() * 0.1 : 0.22;
    const a = albLo + (albHi - albLo) * rnd();
    // facetas: duas inclinações aleatórias por cima da calote
    const fx = (rnd() - 0.5) * 0.5, fy = (rnd() - 0.5) * 0.5;
    const R = Math.ceil(Math.max(ax, ay)) + 1;
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const px = dx + (cx - Math.floor(cx));
        const py = dy + (cy - Math.floor(cy));
        const u = (px * c + py * sn) / ax;
        const v = (-px * sn + py * c) / ay;
        const d2 = u * u + v * v;
        if (d2 >= 1) continue;
        const dome = Math.pow(1 - d2, isStone ? 0.45 : 0.8);
        const z = base + (top - base + (u * fx + v * fy) * top * 0.6) * dome + (top * 0.15) * (1 - dome);
        const i = (((Math.floor(cy) + dy) % N + N) % N) * N + (((Math.floor(cx) + dx) % N + N) % N);
        if (z > h[i]) {
          // orla suave da pedra (o bilinear não faz escadas)
          const edge = Math.min(1, (1 - d2) * 6);
          h[i] = h[i] + (z - h[i]) * edge;
          alb[i] = alb[i] + (a - alb[i]) * edge;
          if (isStone) stone[i] = Math.max(stone[i], edge);
        }
      }
    }
  }
}

/** gretas de lama seca: arestas de um Voronoi deformado, com largura variável (1 = greta) */
function cracks(rnd: () => number): Float32Array {
  const C = 14; // células por mosaico (~9 cm à escala do kart)
  const px = new Float32Array(C * C);
  const py = new Float32Array(C * C);
  for (let i = 0; i < C * C; i++) {
    px[i] = rnd();
    py[i] = rnd();
  }
  const wx = fbm(N, 8, 3, 93, 0.5);
  const wy = fbm(N, 8, 3, 94, 0.5);
  const wid = fbm(N, 4, 2, 95, 0.5);
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const fxp = ((x + (wx[i] - 0.5) * 22) / N) * C;
      const fyp = ((y + (wy[i] - 0.5) * 22) / N) * C;
      const ix = Math.floor(fxp), iy = Math.floor(fyp);
      let d1 = 9, d2 = 9;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const cx = ix + ox, cy = iy + oy;
          const k = (((cy % C) + C) % C) * C + (((cx % C) + C) % C);
          const dx = cx + px[k] - fxp, dy = cy + py[k] - fyp;
          const d = Math.hypot(dx, dy);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
      }
      const w = 0.018 + 0.035 * wid[i];
      const e = (d2 - d1) / w;
      out[i] = e < 1 ? (1 - e) * (1 - e) * (0.6 + 0.4 * wid[i]) : 0;
    }
  }
  return out;
}
