import * as THREE from 'three';
import { fbm, mulberry32 } from '../textures';

/**
 * Mapas de altura do relevo do piso (parallax occlusion mapping, `FX.pom`).
 *
 * Um mosaico 512² RGBA que se repete sem costuras em espaço do mundo (XZ); cada
 * canal é a altura (1 = topo, 0 = o mais fundo) de um piso e o shader amostra-o à
 * escala desse piso (repetições por metro em `POM_TILE`):
 *  - R: asfalto — agregado fino (pedrinhas de ~6–10 mm encostadas, betume entre elas)
 *  - G: terra batida — ondulação suave, torrões e, aos bocados, gretas de terra seca
 *  - B: terra solta — pedrinhas de 6–18 mm soltas sobre terra granulada
 *  - A: fissuras do asfalto, a uma escala maior (para não se ver a repetição)
 * A relva usa o ruído de detalhe que já existe (folhas e tufos) e a alcatifa é quase
 * lisa (só as juntas dos rolos, calculadas no shader).
 *
 * Tudo é gerado no arranque (~100 ms), sem ficheiros.
 */
export const POM_SIZE = 512;

/** tamanho do mosaico de cada canal, em metros (R, G, B, A) */
export const POM_TILE = { asphalt: 2, clay: 4, loose: 1.5, cracks: 6 } as const;

let cached: THREE.DataTexture | null = null;

export function pomHeightTexture(): THREE.DataTexture {
  if (cached) return cached;
  const N = POM_SIZE;
  const data = new Uint8Array(N * N * 4);
  const put = (ch: number, h: Float32Array) => {
    for (let i = 0; i < N * N; i++) data[i * 4 + ch] = Math.round(Math.max(0, Math.min(1, h[i])) * 255);
  };
  put(0, asphaltAggregate(N));
  put(1, packedClay(N));
  put(2, looseDirt(N));
  put(3, asphaltCracks(N));
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return (cached = tex);
}

/**
 * Pedras em forma de calote (elipses com rotação) espalhadas numa grelha com
 * desvio aleatório; fica a mais alta em cada píxel. Com volta nas bordas.
 */
function splatStones(
  out: Float32Array,
  N: number,
  cell: number,
  chance: number,
  rMin: number,
  rMax: number,
  hMin: number,
  hMax: number,
  seed: number,
): void {
  const rnd = mulberry32(seed);
  const cells = N / cell;
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      if (rnd() > chance) continue;
      const x0 = (cx + rnd()) * cell;
      const y0 = (cy + rnd()) * cell;
      const r = rMin + (rMax - rMin) * rnd();
      const asp = 0.6 + 0.4 * rnd();
      const ang = rnd() * Math.PI;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const top = hMin + (hMax - hMin) * rnd();
      const R = Math.ceil(r) + 1;
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const px = Math.floor(x0) + dx;
          const py = Math.floor(y0) + dy;
          const ox = px + 0.5 - x0;
          const oy = py + 0.5 - y0;
          const u = (ox * ca + oy * sa) / r;
          const v = (-ox * sa + oy * ca) / (r * asp);
          const q = u * u + v * v;
          if (q >= 1) continue;
          // calote achatada no topo (pedra rolada, não semiesfera)
          const h = top * Math.pow(1 - q, 0.4);
          const p = (((py % N) + N) % N) * N + (((px % N) + N) % N);
          if (h > out[p]) out[p] = h;
        }
      }
    }
  }
}

/**
 * Distância às arestas de um diagrama de Voronoi com volta (F2 − F1, em píxeis),
 * com o domínio deformado por ruído para as linhas não serem retas.
 */
function voronoiEdges(N: number, cells: number, seed: number, warp: number): Float32Array {
  const rnd = mulberry32(seed);
  const pts = new Float32Array(cells * cells * 2);
  for (let i = 0; i < cells * cells; i++) {
    pts[i * 2] = rnd();
    pts[i * 2 + 1] = rnd();
  }
  const wx = fbm(N, 8, 3, seed + 1, 0.55);
  const wy = fbm(N, 8, 3, seed + 2, 0.55);
  const cs = N / cells;
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const fx = (x + 0.5 + (wx[i] - 0.5) * warp) / cs;
      const fy = (y + 0.5 + (wy[i] - 0.5) * warp) / cs;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      let f1 = 1e9;
      let f2 = 1e9;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const gx = ix + ox;
          const gy = iy + oy;
          const k = (((gy % cells) + cells) % cells) * cells + (((gx % cells) + cells) % cells);
          const dx = gx + pts[k * 2] - fx;
          const dy = gy + pts[k * 2 + 1] - fy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < f1) {
            f2 = f1;
            f1 = d;
          } else if (d < f2) f2 = d;
        }
      }
      out[i] = (f2 - f1) * cs;
    }
  }
  return out;
}

const sstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** asfalto: agregado denso (mosaico de 2 m → ~4 mm por píxel) */
function asphaltAggregate(N: number): Float32Array {
  const fine = fbm(N, 128, 2, 101, 0.6);
  const h = new Float32Array(N * N);
  for (let i = 0; i < h.length; i++) h[i] = 0.3 + (fine[i] - 0.5) * 0.25;
  // brita: pedrinhas de 1,2–2,4 px de raio em células de 4 px, quase todas presentes
  splatStones(h, N, 4, 0.85, 1.2, 2.4, 0.6, 1.0, 102);
  return h;
}

/** fissuras do asfalto: rede irregular, só em algumas zonas (mosaico de 6 m) */
function asphaltCracks(N: number): Float32Array {
  const big = voronoiEdges(N, 5, 201, 26);
  const small = voronoiEdges(N, 14, 211, 10);
  const mask = fbm(N, 4, 3, 221, 0.5);
  const h = new Float32Array(N * N);
  for (let i = 0; i < h.length; i++) {
    const m = sstep(0.5, 0.62, mask[i]);
    // fissuras grandes onde a máscara deixa; as ramificações, só no centro dessas zonas
    const c1 = 1 - sstep(0.3, 1.3, big[i]);
    const c2 = (1 - sstep(0.2, 0.9, small[i])) * sstep(0.6, 0.7, mask[i]) * 0.7;
    h[i] = 1 - Math.max(c1, c2) * m;
  }
  return h;
}

/** terra batida: compacta, com ondulação, torrões e gretas de terra seca (mosaico de 4 m) */
function packedClay(N: number): Float32Array {
  const swell = fbm(N, 4, 3, 301, 0.5);
  const clods = fbm(N, 48, 2, 302, 0.55);
  const grain = fbm(N, 160, 1, 303, 0.5);
  const dry = voronoiEdges(N, 20, 304, 5);
  const dryMask = fbm(N, 3, 3, 305, 0.5);
  const h = new Float32Array(N * N);
  for (let i = 0; i < h.length; i++) {
    let v = 0.62 + (swell[i] - 0.5) * 0.45 + (clods[i] - 0.5) * 0.35 + (grain[i] - 0.5) * 0.1;
    const crack = (1 - sstep(0.15, 0.9, dry[i])) * sstep(0.55, 0.65, dryMask[i]);
    v -= crack * 0.4;
    h[i] = v;
  }
  // alguns torrões soltos por cima
  splatStones(h, N, 16, 0.25, 1.5, 3.5, 0.75, 0.95, 306);
  return h;
}

/** terra solta: pedrinhas de vários tamanhos sobre terra granulada (mosaico de 1,5 m → ~3 mm por píxel) */
function looseDirt(N: number): Float32Array {
  const soil = fbm(N, 64, 3, 401, 0.6);
  const lumps = fbm(N, 12, 2, 402, 0.5);
  const h = new Float32Array(N * N);
  for (let i = 0; i < h.length; i++) h[i] = 0.32 + (soil[i] - 0.5) * 0.3 + (lumps[i] - 0.5) * 0.25;
  splatStones(h, N, 8, 0.6, 2, 5.5, 0.6, 1.0, 403);
  splatStones(h, N, 4, 0.35, 0.8, 1.6, 0.45, 0.7, 404);
  return h;
}
