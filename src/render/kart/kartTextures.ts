import * as THREE from 'three';
import { fbm, makeCanvas, mulberry32 } from '../textures';
import { L } from './kit';
import { linearToSrgb } from '../light/materialPhys';

/**
 * Texturas procedimentais do kart v2, geradas uma vez (cache do módulo) e
 * partilhadas por todos os karts (jogador e fantasma):
 *
 * - **mecânica**: duas texturas em camadas (DataArrayTexture 256² × 17), uma
 *   camada por classe de material (ver `L` em kit.ts):
 *     A = (albedo/1.5, rugosidade [0.5 = a do vértice], metal [0.5 = × 1], máscara de desgaste)
 *     B = (normal x, normal y, altura/cavidade, 1)
 *   A máscara marca riscos, lascas e arestas gastas: no aço pintado e no
 *   anodizado destapa o metal; nos plásticos é o "esbranquiçado" do risco.
 *   A camada GRIME guarda manchas grandes (R), escorridos (G), pontos de
 *   borracha (B) e grão (A), amostrados à parte para a sujidade.
 * - **carenagem**: plástico injetado (polietileno) 512², com riscos longos,
 *   raspões esbranquiçados e grão do molde
 * - **pneus**: faixa 1024×256 (u à volta, v pelo perfil: flanco, piso,
 *   flanco) com letras em relevo, nervuras do talão, granulado do piso e
 *   borracha apanhada nos ombros
 */

const S = 256;
const LAYERS = 17;

interface LayerMaps {
  lum: Float32Array;
  rough: Float32Array;
  metal: Float32Array;
  mask: Float32Array;
  height: Float32Array;
  /** inclinação da normal por unidade de altura e por texel */
  bump: number;
}

let mech: { a: THREE.DataArrayTexture; b: THREE.DataArrayTexture } | null = null;
let plastic: { a: THREE.DataTexture; b: THREE.DataTexture } | null = null;
let tyre: { map: THREE.DataTexture; normal: THREE.DataTexture; rough: THREE.DataTexture } | null = null;
let dummy: THREE.DataTexture | null = null;

/** textura 1×1 (liga o caminho do mapa de normais do three; a amostragem é nossa) */
export function dummyNormal(): THREE.DataTexture {
  if (!dummy) {
    dummy = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    dummy.needsUpdate = true;
  }
  return dummy;
}

export function mechTextures(): { a: THREE.DataArrayTexture; b: THREE.DataArrayTexture } {
  if (mech) return mech;
  const A = new Uint8Array(S * S * 4 * LAYERS);
  const B = new Uint8Array(S * S * 4 * LAYERS);
  const base = baseFields();
  for (let l = 0; l < LAYERS; l++) {
    const m = buildLayer(l, base);
    packLayer(m, A, B, l * S * S * 4);
  }
  const mk = (data: Uint8Array) => {
    const t = new THREE.DataArrayTexture(data, S, S, LAYERS);
    t.format = THREE.RGBAFormat;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  mech = { a: mk(A), b: mk(B) };
  return mech;
}

// ---------------------------------------------------------------------------
// campos de ruído partilhados (com repetição perfeita)

interface Base {
  fine: Float32Array; // 64 células
  f32: Float32Array; // 32 células
  med: Float32Array; // 16 células
  big: Float32Array; // 4 células
  rnd: () => number;
}

function baseFields(): Base {
  return {
    fine: fbm(S, 64, 2, 11, 0.5),
    f32: fbm(S, 32, 3, 12, 0.55),
    med: fbm(S, 16, 3, 13, 0.55),
    big: fbm(S, 4, 3, 14, 0.5),
    rnd: mulberry32(77),
  };
}

/** campo desviado (para decorrelacionar as camadas que usam o mesmo ruído) */
function at(f: Float32Array, x: number, y: number, ox = 0, oy = 0): number {
  return f[(((y + oy) & (S - 1)) * S + ((x + ox) & (S - 1)))];
}

const blank = (v = 0) => new Float32Array(S * S).fill(v);

/** risco: linha antiserrilhada com repetição, somada em `out` (máximo) */
function scratch(out: Float32Array, x0: number, y0: number, ang: number, len: number, w: number, v: number, curve = 0): void {
  const steps = Math.ceil(len * 2);
  let a = ang;
  let x = x0;
  let y = y0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // afina nas pontas
    const vv = v * Math.sin(Math.PI * Math.min(1, t * 1.05)) ** 0.5;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const r = Math.ceil(w);
    for (let dy = -r; dy <= r + 1; dy++) {
      for (let dx = -r; dx <= r + 1; dx++) {
        const d = Math.hypot(ix + dx + 0.5 - x, iy + dy + 0.5 - y);
        const k = Math.max(0, 1 - d / (w + 0.5)) * vv;
        if (k <= 0) continue;
        const j = (((iy + dy) & (S - 1)) * S + ((ix + dx) & (S - 1)));
        if (k > out[j]) out[j] = k;
      }
    }
    a += curve;
    x += Math.cos(a) * 0.5;
    y += Math.sin(a) * 0.5;
  }
}

/** mancha redonda (lasca, poro, gota) */
function blob(out: Float32Array, cx: number, cy: number, r: number, v: number, mode: 'max' | 'add' = 'max'): void {
  const R = Math.ceil(r + 1);
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const d = Math.hypot(dx, dy) / r;
      if (d >= 1) continue;
      const k = (1 - d * d) * v;
      const j = (((Math.floor(cy) + dy) & (S - 1)) * S + ((Math.floor(cx) + dx) & (S - 1)));
      if (mode === 'add') out[j] += k;
      else if (k > out[j]) out[j] = k;
    }
  }
}

function buildLayer(l: number, b: Base): LayerMaps {
  const rnd = mulberry32(1000 + l * 17);
  const lum = blank(1);
  const rough = blank(0.5);
  const metal = blank(0.5);
  const mask = blank(0);
  const height = blank(0.5);
  let bump = 1;
  const o = l * 37; // desvio dos campos partilhados
  const each = (f: (i: number, x: number, y: number) => void) => {
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) f(y * S + x, x, y);
  };
  switch (l) {
    case L.PAINT: {
      // casca de laranja + riscos finos (sobretudo ao longo do tubo) + lascas
      const sc = blank();
      for (let k = 0; k < 70; k++) scratch(sc, rnd() * S, rnd() * S, (rnd() - 0.5) * 0.7 + (rnd() < 0.3 ? Math.PI / 2 : 0), 8 + rnd() * 50, 0.35 + rnd() * 0.4, 0.5 + rnd() * 0.5, (rnd() - 0.5) * 0.01);
      for (let k = 0; k < 10; k++) blob(sc, rnd() * S, rnd() * S, 0.8 + rnd() * 2.2, 1);
      each((i, x, y) => {
        const peel = at(b.f32, x, y, o, o) * 0.7 + at(b.fine, x, y, o, 3) * 0.3;
        height[i] = 0.5 + (peel - 0.5) * 0.5 - sc[i] * 0.35;
        rough[i] = 0.5 + (at(b.med, x, y, o, 5) - 0.5) * 0.12;
        lum[i] = 1 + (at(b.big, x, y, o, 1) - 0.5) * 0.08;
        mask[i] = sc[i];
      });
      bump = 1.2;
      break;
    }
    case L.ZINC: {
      each((i, x, y) => {
        const g = at(b.fine, x, y, o, 0);
        const streak = at(b.med, x * 0 + (x >> 3), y, o, 0);
        height[i] = 0.5 + (g - 0.5) * 0.3;
        rough[i] = 0.5 + (streak - 0.5) * 0.18 + (g - 0.5) * 0.1;
        lum[i] = 1 + (streak - 0.5) * 0.15;
      });
      bump = 0.6;
      break;
    }
    case L.CAST: {
      // fundição em areia: grão, poros e manchas mais escuras
      const pits = blank();
      for (let k = 0; k < 260; k++) blob(pits, rnd() * S, rnd() * S, 0.6 + rnd() * 1.4, 0.6 + rnd() * 0.4);
      each((i, x, y) => {
        const g = at(b.fine, x, y, o, 9) * 0.6 + at(b.f32, x, y, o, 2) * 0.4;
        height[i] = 0.5 + (g - 0.5) * 0.9 - pits[i] * 0.4;
        rough[i] = 0.5 + (g - 0.5) * 0.25 + pits[i] * 0.15;
        lum[i] = 0.95 + (at(b.med, x, y, o, 4) - 0.5) * 0.18 - pits[i] * 0.25;
        mask[i] = Math.max(0, at(b.big, x, y, o, 8) - 0.62) * 2;
      });
      bump = 2.2;
      break;
    }
    case L.MACHINED: {
      // marcas do torno: estrias segundo u (com UV polar ficam concêntricas)
      each((i, x, y) => {
        const n = at(b.fine, x, y >> 4, o, 0);
        const groove = Math.sin(x * 2.1 + n * 3) * 0.5 + Math.sin(x * 0.53 + at(b.med, x, 0, o, 0) * 6) * 0.3;
        height[i] = 0.5 + groove * 0.25;
        rough[i] = 0.5 + groove * 0.06 + (at(b.med, x, y, o, 7) - 0.5) * 0.1;
        lum[i] = 1 + groove * 0.05;
      });
      const sc = blank();
      for (let k = 0; k < 18; k++) scratch(sc, rnd() * S, rnd() * S, rnd() * Math.PI, 6 + rnd() * 30, 0.3, 0.7);
      each((i) => {
        height[i] -= sc[i] * 0.3;
        rough[i] += sc[i] * 0.1;
      });
      bump = 0.9;
      break;
    }
    case L.ANOD: {
      const sc = blank();
      for (let k = 0; k < 40; k++) scratch(sc, rnd() * S, rnd() * S, rnd() * Math.PI * 2, 5 + rnd() * 35, 0.35, 0.6 + rnd() * 0.4);
      for (let k = 0; k < 6; k++) blob(sc, rnd() * S, rnd() * S, 1 + rnd() * 2, 1);
      each((i, x, y) => {
        height[i] = 0.5 + (at(b.fine, x, y, o, 1) - 0.5) * 0.25 - sc[i] * 0.3;
        rough[i] = 0.5 + (at(b.med, x, y, o, 2) - 0.5) * 0.1;
        lum[i] = 1 + (at(b.big, x, y, o, 3) - 0.5) * 0.1;
        mask[i] = sc[i];
      });
      bump = 0.8;
      break;
    }
    case L.PLASTIC: {
      // granulado do molde e riscos esbranquiçados
      const sc = blank();
      for (let k = 0; k < 30; k++) scratch(sc, rnd() * S, rnd() * S, rnd() * Math.PI * 2, 6 + rnd() * 40, 0.4, 0.4 + rnd() * 0.5);
      each((i, x, y) => {
        const st = at(b.fine, x, y, o, 4);
        const stipple = st > 0.55 ? (st - 0.55) * 2 : 0;
        height[i] = 0.5 + stipple * 0.5 - sc[i] * 0.2;
        rough[i] = 0.5 + (st - 0.5) * 0.2 + sc[i] * 0.15;
        lum[i] = 1 + (at(b.med, x, y, o, 6) - 0.5) * 0.12;
        mask[i] = sc[i];
      });
      bump = 1.4;
      break;
    }
    case L.RUBBER: {
      each((i, x, y) => {
        const g = at(b.fine, x, y, o, 2);
        const rib = Math.sin(y * 0.8) * 0.15; // nervuras finas ao longo da mangueira
        height[i] = 0.5 + (g - 0.5) * 0.5 + rib;
        rough[i] = 0.5 + (g - 0.5) * 0.1;
        lum[i] = 1 + (at(b.med, x, y, o, 1) - 0.5) * 0.25;
      });
      bump = 0.9;
      break;
    }
    case L.EXHAUST: {
      // aço com as soldaduras dos cones (anéis a cada ~1/3 do ciclo) e grão
      each((i, x, y) => {
        let seam = 0;
        for (const s0 of [20, 105, 190]) {
          const d = Math.abs(((x - s0 + S / 2) & (S - 1)) - S / 2);
          seam = Math.max(seam, Math.max(0, 1 - d / 3.2) * (0.8 + 0.2 * Math.sin(y * 1.3)));
        }
        const g = at(b.f32, x, y, o, 3);
        height[i] = 0.5 + (g - 0.5) * 0.35 + seam * 0.5;
        rough[i] = 0.5 + (at(b.med, x, y, o, 9) - 0.5) * 0.3 + seam * 0.1;
        lum[i] = 1 + (g - 0.5) * 0.2 - seam * 0.2;
        mask[i] = seam;
      });
      bump = 1.6;
      break;
    }
    case L.DISC: {
      // retificado: estrias segundo u (raio) + faixa de desgaste das pastilhas
      each((i, x, y) => {
        const n = at(b.fine, x, y >> 3, o, 0);
        const g = Math.sin(x * 3.1 + n * 4) * 0.35 + Math.sin(x * 0.9) * 0.15;
        height[i] = 0.5 + g * 0.3;
        rough[i] = 0.5 + g * 0.08 + (at(b.med, x, y, o, 3) - 0.5) * 0.12;
        lum[i] = 1 + g * 0.08 + (at(b.big, x, y, o, 5) - 0.5) * 0.15;
      });
      bump = 0.8;
      break;
    }
    case L.GLASS: {
      // tecido de fibra (sarja) por baixo da resina + riscos
      const sc = blank();
      for (let k = 0; k < 35; k++) scratch(sc, rnd() * S, rnd() * S, rnd() * Math.PI * 2, 10 + rnd() * 50, 0.35, 0.5 + rnd() * 0.5);
      each((i, x, y) => {
        const cell = 16;
        const cx = Math.floor(x / cell);
        const cy = Math.floor(y / cell);
        const warp = ((cx + cy) >> 1) % 2 === 0;
        const f = warp ? (x % cell) / cell : (y % cell) / cell;
        const weave = Math.sin(f * Math.PI) * 0.5;
        height[i] = 0.5 + weave * 0.25 - sc[i] * 0.25;
        lum[i] = 0.92 + weave * 0.16 + (at(b.med, x, y, o, 2) - 0.5) * 0.08;
        rough[i] = 0.5 + (at(b.f32, x, y, o, 1) - 0.5) * 0.08 + sc[i] * 0.2;
        mask[i] = sc[i];
      });
      bump = 0.7;
      break;
    }
    case L.RAD: {
      // colmeia: tubos verticais (a cada 16 texels) e alhetas horizontais (a cada 3)
      each((i, x, y) => {
        const tx = Math.abs((x % 16) - 8) / 8; // 0 no centro do tubo
        const tubeH = Math.max(0, 1 - tx * 4);
        const fin = 0.5 + 0.5 * Math.cos((y / 3) * Math.PI * 2);
        const gap = (1 - tubeH) * (1 - fin);
        height[i] = 0.25 + tubeH * 0.6 + fin * 0.2 * (1 - tubeH);
        lum[i] = 1 - gap * 0.65;
        rough[i] = 0.5 + gap * 0.3;
        metal[i] = 0.5 - gap * 0.4;
      });
      bump = 2.5;
      break;
    }
    case L.CHAIN: {
      each((i, x, y) => {
        const oil = at(b.med, x, y, o, 6);
        const g = at(b.fine, x, y, o, 1);
        height[i] = 0.5 + (g - 0.5) * 0.4;
        rough[i] = 0.5 + (g - 0.5) * 0.2 - (oil - 0.5) * 0.5;
        lum[i] = 0.9 + (oil - 0.5) * 0.4;
      });
      bump = 0.8;
      break;
    }
    case L.WELD: {
      // escamas do cordão: meias-luas ao longo de u (~1,3 mm)
      each((i, x, y) => {
        const v = y / S - 0.5;
        const ph = x * ((Math.PI * 2) / 8) + v * v * 14;
        const rip = 0.5 + 0.5 * Math.cos(ph + at(b.fine, x, y, o, 0) * 1.5);
        height[i] = 0.4 + rip * 0.4 + (at(b.f32, x, y, o, 2) - 0.5) * 0.2;
        rough[i] = 0.5 + (rip - 0.5) * 0.1;
        lum[i] = 0.95 + (rip - 0.5) * 0.1;
      });
      bump = 2.5;
      break;
    }
    case L.CRINKLE: {
      // tinta enrugada (ruído em crista) e grão de fundição por baixo
      each((i, x, y) => {
        const r1 = 1 - Math.abs(at(b.f32, x, y, o, 4) - 0.5) * 2;
        const r2 = 1 - Math.abs(at(b.fine, x, y, o, 7) - 0.5) * 2;
        const cr = r1 * r1 * 0.6 + r2 * r2 * 0.4;
        height[i] = 0.3 + cr * 0.5;
        rough[i] = 0.5 + (0.5 - cr) * 0.2;
        lum[i] = 0.95 + cr * 0.1;
        mask[i] = Math.max(0, at(b.big, x, y, o, 3) - 0.6) * 2.2;
      });
      bump = 1.6;
      break;
    }
    case L.BRUSHED: {
      // escovado: riscos muito finos ao longo de u
      each((i, x, y) => {
        const n = at(b.fine, x >> 4, y, o, 0) * 0.7 + at(b.fine, x >> 2, y, o, 9) * 0.3;
        height[i] = 0.5 + (n - 0.5) * 0.35;
        rough[i] = 0.5 + (n - 0.5) * 0.15;
        lum[i] = 1 + (n - 0.5) * 0.12;
      });
      bump = 0.7;
      break;
    }
    case L.SUEDE: {
      // camurça: pelo fino e curto deitado ao longo de u, borbotos, e a costura
      // a meio (v = 0,5: o punho põe-na do lado de dentro do aro) com os furos
      // da agulha dos dois lados; a máscara marca o pelo gasto pela palma
      const holes = blank();
      for (let x = 0; x < S; x += 9) for (const dy of [-7, 7]) blob(holes, x + (dy > 0 ? 4 : 0), S / 2 + dy, 1.3, 1);
      const pill = blank();
      for (let k = 0; k < 220; k++) blob(pill, rnd() * S, rnd() * S, 0.6 + rnd() * 1.2, 0.4 + rnd() * 0.6);
      each((i, x, y) => {
        const fib = at(b.fine, x >> 1, y, o, 0) * 0.6 + at(b.fine, x, y, o + 5, 3) * 0.4;
        const nap = at(b.f32, x >> 2, y, o, 7);
        const dy = Math.abs(y - S / 2);
        const seam = Math.max(0, 1 - dy / 3.5);
        height[i] = 0.5 + (fib - 0.5) * 0.45 + pill[i] * 0.12 - seam * 0.5 - holes[i] * 0.3;
        rough[i] = 0.5 + (nap - 0.5) * 0.12 - pill[i] * 0.04;
        lum[i] = 1 + (fib - 0.5) * 0.22 + (nap - 0.5) * 0.18 - seam * 0.35 - holes[i] * 0.4;
        metal[i] = 0;
        mask[i] = Math.min(1, Math.max(0, at(b.med, x, y, o, 11) - 0.5) * 0.9 + pill[i] * 0.2);
      });
      bump = 1.1;
      break;
    }
    case L.GRIME: {
      // R: manchas grandes; G: escorridos verticais; B: pontos de borracha; A: grão
      const spots = blank();
      for (let k = 0; k < 140; k++) blob(spots, rnd() * S, rnd() * S, 0.8 + rnd() * 3.5, 0.5 + rnd() * 0.5);
      each((i, x, y) => {
        lum[i] = at(b.big, x, y, 0, 0) * 0.6 + at(b.med, x, y, 5, 5) * 0.4; // R (lum/1.5 → reescalado em pack)
        rough[i] = at(b.med, x >> 3, y, 9, 0) * 0.7 + at(b.f32, x, y, 2, 2) * 0.3; // G
        metal[i] = Math.min(1, spots[i] + Math.max(0, at(b.fine, x, y, 3, 3) - 0.7) * 1.5); // B
        mask[i] = at(b.fine, x, y, 7, 1); // A
      });
      bump = 0;
      break;
    }
  }
  return { lum, rough, metal, mask, height, bump };
}

function packLayer(m: LayerMaps, A: Uint8Array, B: Uint8Array, off: number): void {
  const grime = m.bump === 0;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const j = off + i * 4;
      A[j] = c8(grime ? m.lum[i] : m.lum[i] / 1.5);
      A[j + 1] = c8(m.rough[i]);
      A[j + 2] = c8(m.metal[i]);
      A[j + 3] = c8(m.mask[i]);
      const h = m.height;
      const dx = h[y * S + ((x + 1) & (S - 1))] - h[y * S + ((x - 1) & (S - 1))];
      const dy = h[((y + 1) & (S - 1)) * S + x] - h[((y - 1) & (S - 1)) * S + x];
      let nx = -dx * m.bump;
      let ny = -dy * m.bump;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      B[j] = c8(nx * 0.5 + 0.5);
      B[j + 1] = c8(ny * 0.5 + 0.5);
      B[j + 2] = c8(h[i]);
      B[j + 3] = 255;
    }
  }
}

const c8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

// ---------------------------------------------------------------------------
// carenagem: plástico injetado

const PS = 512;

/** A = (albedo, rugosidade, raspões, riscos); B = (normal x, normal y, altura, 1). Ciclo de 0,3 m. */
export function plasticTextures(): { a: THREE.DataTexture; b: THREE.DataTexture } {
  if (plastic) return plastic;
  const n = PS * PS;
  const grain = fbm(PS, 128, 2, 21, 0.5);
  const med = fbm(PS, 16, 3, 22, 0.55);
  const big = fbm(PS, 4, 3, 23, 0.5);
  const rnd = mulberry32(24);
  const scr = new Float32Array(n);
  const scuff = new Float32Array(n);
  const line = (x0: number, y0: number, ang: number, len: number, w: number, v: number) => {
    const steps = Math.ceil(len * 2);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = x0 + Math.cos(ang) * len * t;
      const y = y0 + Math.sin(ang) * len * t;
      const vv = v * Math.sin(Math.PI * t) ** 0.4;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const d = Math.hypot(Math.floor(x) + dx + 0.5 - x, Math.floor(y) + dy + 0.5 - y);
          const k = Math.max(0, 1 - d / (w + 0.5)) * vv;
          const j = ((Math.floor(y) + dy) & (PS - 1)) * PS + ((Math.floor(x) + dx) & (PS - 1));
          if (k > scr[j]) scr[j] = k;
        }
      }
    }
  };
  // riscos: maioria quase horizontal (toques de lado, ao longo do kart)
  for (let k = 0; k < 160; k++) {
    const ang = rnd() < 0.75 ? (rnd() - 0.5) * 0.35 : rnd() * Math.PI;
    line(rnd() * PS, rnd() * PS, ang, 10 + rnd() * 120, 0.4 + rnd() * 0.6, 0.35 + rnd() * 0.65);
  }
  // raspões: zonas de abrasão (grupos de riscos curtos e paralelos)
  for (let k = 0; k < 14; k++) {
    const cx = rnd() * PS;
    const cy = rnd() * PS;
    const ang = (rnd() - 0.5) * 0.5;
    for (let j = 0; j < 22; j++) {
      const x = cx + (rnd() - 0.5) * 40;
      const y = cy + (rnd() - 0.5) * 16;
      const len = 6 + rnd() * 26;
      const steps = Math.ceil(len);
      for (let s = 0; s <= steps; s++) {
        const px = Math.floor(x + Math.cos(ang) * s) & (PS - 1);
        const py = Math.floor(y + Math.sin(ang) * s) & (PS - 1);
        scuff[py * PS + px] = Math.min(1, scuff[py * PS + px] + 0.35 + rnd() * 0.3);
      }
    }
  }
  const A = new Uint8Array(n * 4);
  const B = new Uint8Array(n * 4);
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const g = grain[i];
    h[i] = 0.5 + (g - 0.5) * 0.35 + (med[i] - 0.5) * 0.15 - scr[i] * 0.3 - scuff[i] * 0.12;
  }
  for (let y = 0; y < PS; y++) {
    for (let x = 0; x < PS; x++) {
      const i = y * PS + x;
      A[i * 4] = c8(0.94 + (big[i] - 0.5) * 0.12 + (g8(grain[i]) - 0.5) * 0.04);
      A[i * 4 + 1] = c8(0.5 + (med[i] - 0.5) * 0.25 + (grain[i] - 0.5) * 0.1);
      A[i * 4 + 2] = c8(scuff[i]);
      A[i * 4 + 3] = c8(scr[i]);
      const dx = h[y * PS + ((x + 1) & (PS - 1))] - h[y * PS + ((x - 1) & (PS - 1))];
      const dy = h[((y + 1) & (PS - 1)) * PS + x] - h[((y - 1) & (PS - 1)) * PS + x];
      const k = 1.3;
      const len = Math.hypot(dx * k, dy * k, 1);
      B[i * 4] = c8((-dx * k) / len / 2 + 0.5);
      B[i * 4 + 1] = c8((-dy * k) / len / 2 + 0.5);
      B[i * 4 + 2] = c8(h[i]);
      B[i * 4 + 3] = 255;
    }
  }
  const mk = (d: Uint8Array) => {
    const t = new THREE.DataTexture(d, PS, PS, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  plastic = { a: mk(A), b: mk(B) };
  return plastic;
}

const g8 = (v: number) => v;

// ---------------------------------------------------------------------------
// pneus

const TW = 1024;
const TH = 256;
/** limites (em v) do flanco de fora, do piso e do flanco de dentro no perfil do pneu */
export const TYRE_V = { treadStart: 6 / 20, treadEnd: 14 / 20 };

/**
 * Pneu slick: u (0..1) = meia volta (a textura repete 2× à volta), v = perfil
 * (0 = talão de fora, 1 = talão de dentro). Letras em relevo nos flancos (nomes
 * genéricos), nervuras do talão, piso com granulado e marcas de desgaste, e
 * bolinhas de borracha apanhadas ("pickup") nos ombros.
 */
export function tyreTextures(): { map: THREE.DataTexture; normal: THREE.DataTexture; rough: THREE.DataTexture } {
  if (tyre) return tyre;
  const n = TW * TH;
  // letras: desenhadas num canvas (alfa = relevo). Um texel de u ≈ 0,4 mm, de v ≈ 1 mm:
  // as letras são esticadas em x para ficarem com as proporções certas no pneu.
  const c = makeCanvas(TW, TH);
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, TW, TH);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  const text = (s: string, x: number, v: number, px: number, weight = 800, sx = 2.4) => {
    ctx.save();
    ctx.translate(x, v * TH);
    ctx.scale(sx, 1);
    ctx.font = `${weight} ${px}px system-ui, "Segoe UI", sans-serif`;
    ctx.fillText(s, 0, 0);
    ctx.restore();
  };
  for (const flip of [false, true]) {
    ctx.save();
    if (flip) {
      // flanco de dentro: o mesmo texto, espelhado em v
      ctx.translate(0, TH);
      ctx.scale(1, -1);
    }
    text('VELOX', 30, 0.15, 22, 900, 2.6);
    text('RACING SLICK', 330, 0.15, 13, 700, 2.4);
    text('KT-2 MEDIUM', 690, 0.11, 10, 700, 2.4);
    text('TUBELESS', 690, 0.19, 9, 600, 2.4);
    ctx.restore();
  }
  const letters = ctx.getImageData(0, 0, TW, TH).data;
  const grain = fbm(TW, 256, 2, 31, 0.5);
  const med = fbm(TW, 32, 3, 32, 0.55);
  const rnd = mulberry32(33);
  const pick = new Float32Array(n);
  // pickup: bolinhas de borracha nos ombros e um pouco no piso
  for (let k = 0; k < 900; k++) {
    const shoulder = rnd() < 0.8;
    const v = shoulder ? (rnd() < 0.5 ? TYRE_V.treadStart - 0.02 + rnd() * 0.06 : TYRE_V.treadEnd - 0.04 + rnd() * 0.06) : TYRE_V.treadStart + rnd() * (TYRE_V.treadEnd - TYRE_V.treadStart);
    const cx = rnd() * TW;
    const cy = v * TH;
    const r = 1 + rnd() * 2.5;
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -8; dx <= 8; dx++) {
        const d = Math.hypot(dx / 2.4, dy) / r;
        if (d >= 1) continue;
        const j = (Math.floor(cy) + dy) * TW + ((Math.floor(cx) + dx + TW) % TW);
        if (j >= 0 && j < n) pick[j] = Math.max(pick[j], 1 - d * d);
      }
    }
  }
  const h = new Float32Array(n);
  const map = new Uint8Array(n * 4);
  const rough = new Uint8Array(n * 4);
  for (let y = 0; y < TH; y++) {
    const v = y / (TH - 1);
    const tread = v > TYRE_V.treadStart && v < TYRE_V.treadEnd;
    const tv = tread ? (v - TYRE_V.treadStart) / (TYRE_V.treadEnd - TYRE_V.treadStart) : 0;
    for (let x = 0; x < TW; x++) {
      const i = y * TW + x;
      const L8 = letters[i * 4 + 3] / 255;
      let hh = 0.5;
      // albedo LINEAR da borracha (negro de fumo: 0,03–0,05); escreve-se em sRGB no fim
      let alb = 0.04;
      let r = 0.8;
      if (tread) {
        // granulado: riscos curtos através do piso (deslize lateral) + desgaste
        const gr = grain[(y * 3 % TH) * TW + ((x * 1) % TW)];
        const graining = Math.max(0, Math.sin(x * 0.9 + med[i] * 9) * 0.5 + (gr - 0.5)) * (0.4 + 0.6 * Math.sin(tv * Math.PI));
        hh = 0.5 + (gr - 0.5) * 0.2 - graining * 0.25;
        alb = 0.033 + (med[i] - 0.5) * 0.008 + graining * 0.006;
        // piso gasto: mais liso (acetinado) ao centro, mais áspero nos ombros
        r = 0.6 + (1 - Math.sin(tv * Math.PI)) * 0.15 + graining * 0.1;
      } else {
        // flanco: nervuras do talão perto da jante, texto em relevo, borracha mate
        const bead = v < 0.05 || v > 0.95 ? 0.5 + 0.5 * Math.sin(v * 320) : 0;
        hh = 0.5 + (grain[i] - 0.5) * 0.12 + bead * 0.2 + L8 * 0.35;
        alb = 0.04 + (med[i] - 0.5) * 0.006 + L8 * 0.012;
        r = 0.82 - L8 * 0.12;
      }
      // pickup de borracha: bolinhas mais escuras e ásperas
      const p = pick[i];
      hh += p * 0.45;
      alb = alb * (1 - p * 0.35);
      r = Math.min(1, r + p * 0.12);
      h[i] = hh;
      const a8 = c8(linearToSrgb(alb));
      map[i * 4] = a8;
      map[i * 4 + 1] = a8;
      map[i * 4 + 2] = c8(linearToSrgb(alb * 1.03));
      map[i * 4 + 3] = 255;
      rough[i * 4] = 255;
      rough[i * 4 + 1] = c8(r);
      rough[i * 4 + 2] = 0;
      rough[i * 4 + 3] = 255;
    }
  }
  const nrm = new Uint8Array(n * 4);
  for (let y = 0; y < TH; y++) {
    for (let x = 0; x < TW; x++) {
      const i = y * TW + x;
      const dx = h[y * TW + ((x + 1) % TW)] - h[y * TW + ((x - 1 + TW) % TW)];
      const dy = h[Math.min(TH - 1, y + 1) * TW + x] - h[Math.max(0, y - 1) * TW + x];
      const k = 1.6;
      const len = Math.hypot(dx * k, dy * k, 1);
      nrm[i * 4] = c8((-dx * k) / len / 2 + 0.5);
      nrm[i * 4 + 1] = c8((-dy * k) / len / 2 + 0.5);
      nrm[i * 4 + 2] = c8(1 / len / 2 + 0.5);
      nrm[i * 4 + 3] = 255;
    }
  }
  const mk = (d: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(d, TW, TH, THREE.RGBAFormat);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    // a faixa cobre meia volta: repete 2× à volta do pneu
    t.repeat.set(2, 1);
    t.needsUpdate = true;
    return t;
  };
  tyre = { map: mk(map, true), normal: mk(nrm, false), rough: mk(rough, false) };
  return tyre;
}

/** memória das texturas partilhadas (bytes, com mipmaps) */
export function sharedTextureBytes(): number {
  const mip = 4 / 3;
  return (S * S * 4 * LAYERS * 2 + PS * PS * 4 * 2 + TW * TH * 4 * 3) * mip;
}
