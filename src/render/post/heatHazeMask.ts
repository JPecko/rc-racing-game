import * as THREE from 'three';
import type { SurfaceId } from '../../physics/surfaces';
import type { Track } from '../../track/track';

/**
 * Quanto cada piso aquece ao sol (0..1) e quanto "espelha" o céu ao longe
 * (miragem, só em pisos escuros e lisos). O asfalto escuro é o que mais
 * aquece; a terra aquece menos e a relva quase nada (a evaporação arrefece-a).
 * A alcatifa está dentro do pavilhão, à sombra: zero.
 */
const HEAT: Record<SurfaceId, number> = {
  asphalt: 1,
  kerb: 0.85,
  clay: 0.5,
  looseDirt: 0.45,
  carpet: 0,
  grass: 0.07,
};
const MIRAGE: Record<SurfaceId, number> = {
  asphalt: 1,
  kerb: 0.5,
  clay: 0,
  looseDirt: 0,
  carpet: 0,
  grass: 0,
};
/** chão fora da pista (relva): aquece muito pouco */
const BG_HEAT = HEAT.grass;
/** metros por texel do mapa de calor */
const CELL = 0.5;
const MAX_SIZE = 256;

/** mapa de calor visto de cima e onde fica no mundo */
export interface HeatMask {
  texture: THREE.DataTexture;
  /** x0, z0, 1/largura, 1/profundidade (m) */
  rect: THREE.Vector4;
  /** altura máxima do piso da pista (m): as pontes sobem a camada de ar quente */
  maxHeight: number;
}

/**
 * Pinta, uma vez por pista, um mapa de calor pequeno visto de cima (≤256², ~0,5 m
 * por texel): R = calor do piso, G = miragem (asfalto), B = altura do piso. O
 * shader lê-o ao longo do raio de cada píxel para saber quanto ar quente
 * atravessou. Fora do mapa a textura repete a borda, que é relva.
 */
export function buildHeatMask(track: Track): HeatMask {
  const margin = track.halfWidth + 4;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let maxH = 0;
  for (let i = 0; i < track.count; i++) {
    minX = Math.min(minX, track.px[i]);
    maxX = Math.max(maxX, track.px[i]);
    minZ = Math.min(minZ, track.pz[i]);
    maxZ = Math.max(maxZ, track.pz[i]);
    maxH = Math.max(maxH, track.py[i]);
  }
  minX -= margin;
  maxX += margin;
  minZ -= margin;
  maxZ += margin;
  const cell = Math.max(CELL, Math.max(maxX - minX, maxZ - minZ) / MAX_SIZE);
  const w = Math.min(MAX_SIZE, Math.ceil((maxX - minX) / cell));
  const h = Math.min(MAX_SIZE, Math.ceil((maxZ - minZ) / cell));
  const sx = w * cell;
  const sz = h * cell;

  const heat = new Float32Array(w * h).fill(BG_HEAT);
  const mir = new Float32Array(w * h);
  const hgt = new Float32Array(w * h);
  // percorre a pista em faixas laterais e guarda o piso mais quente de cada texel
  const latStep = cell * 0.4;
  for (let i = 0; i < track.count; i++) {
    const lx = track.leftX(i);
    const lz = track.leftZ(i);
    for (let lat = -track.halfWidth; lat <= track.halfWidth + 1e-6; lat += latStep) {
      const x = track.px[i] + lx * lat;
      const z = track.pz[i] + lz * lat;
      const cx = Math.floor((x - minX) / cell);
      const cz = Math.floor((z - minZ) / cell);
      if (cx < 0 || cz < 0 || cx >= w || cz >= h) continue;
      const k = cz * w + cx;
      const id = track.surfaceAtLateral(i, lat).id;
      // pela pista o piso substitui a relva; entre pisos fica o mais quente
      if (hgt[k] === 0 && heat[k] === BG_HEAT) heat[k] = HEAT[id];
      else heat[k] = Math.max(heat[k], HEAT[id]);
      mir[k] = Math.max(mir[k], MIRAGE[id]);
      hgt[k] = Math.max(hgt[k], track.py[i] + 1e-4);
    }
  }

  // desfoque 3×3 (três vezes): transições suaves entre pisos, sem "degraus" no ecrã
  const blur = (a: Float32Array): Float32Array => {
    let src = a;
    for (let pass = 0; pass < 3; pass++) {
      const out = new Float32Array(w * h);
      for (let z = 0; z < h; z++) {
        for (let x = 0; x < w; x++) {
          let s = 0, n = 0;
          for (let dz = -1; dz <= 1; dz++) {
            const zz = z + dz;
            if (zz < 0 || zz >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              s += src[zz * w + xx];
              n++;
            }
          }
          out[z * w + x] = s / n;
        }
      }
      src = out;
    }
    return src;
  };
  const bh = blur(heat);
  const bm = blur(mir);
  const data = new Uint16Array(w * h * 4);
  for (let k = 0; k < w * h; k++) {
    data[k * 4] = THREE.DataUtils.toHalfFloat(bh[k]);
    data[k * 4 + 1] = THREE.DataUtils.toHalfFloat(bm[k]);
    // altura sem desfoque: a camada quente acompanha a ponte sem descer nas bordas
    data[k * 4 + 2] = THREE.DataUtils.toHalfFloat(hgt[k]);
    data[k * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  // borda = relva, para o "clamp" da textura dar relva fora do mapa
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      if (x !== 0 && z !== 0 && x !== w - 1 && z !== h - 1) continue;
      const k = (z * w + x) * 4;
      data[k] = THREE.DataUtils.toHalfFloat(BG_HEAT);
      data[k + 1] = 0;
      data[k + 2] = 0;
    }
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return { texture, rect: new THREE.Vector4(minX, minZ, 1 / sx, 1 / sz), maxHeight: maxH };
}

/**
 * Ruído de valor suave e repetível (128², dois canais independentes, um por
 * eixo do desvio). Numa textura fica mais barato do que ruído calculado no
 * shader em cada píxel.
 */
export function buildNoiseTexture(): THREE.DataTexture {
  const N = 128;
  const G = 16; // células da grelha (repete-se sem costura)
  let seed = 0x9e3779b9;
  const rnd = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const lattice = [new Float32Array(G * G), new Float32Array(G * G)];
  for (const l of lattice) for (let i = 0; i < l.length; i++) l[i] = rnd();
  const data = new Uint8Array(N * N * 4);
  const fade = (t: number): number => t * t * (3 - 2 * t);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const gx = (x / N) * G;
      const gy = (y / N) * G;
      const x0 = Math.floor(gx), y0 = Math.floor(gy);
      const fx = fade(gx - x0), fy = fade(gy - y0);
      const x1 = (x0 + 1) % G, y1 = (y0 + 1) % G;
      const k = (y * N + x) * 4;
      for (let c = 0; c < 2; c++) {
        const l = lattice[c];
        const a = l[y0 * G + x0] + (l[y0 * G + x1] - l[y0 * G + x0]) * fx;
        const b = l[y1 * G + x0] + (l[y1 * G + x1] - l[y1 * G + x0]) * fx;
        data[k + c] = Math.round((a + (b - a) * fy) * 255);
      }
      data[k + 2] = 128;
      data[k + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
