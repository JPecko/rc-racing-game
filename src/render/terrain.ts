import * as THREE from 'three';
import type { Track } from '../track/track';
import { FX } from './fx/settings';
import type { EnvPlan } from './layout';
import { makeCanvas } from './textures';

/**
 * Terreno ondulado à volta da pista (kart, efeito `terrain`): o chão deixa de ser um
 * plano perfeito.
 *  - dentro do recinto, montes baixos e largos (até ~1 m, ~30 m de onda), como os
 *    taludes e as lombas de um relvado que nunca foi aplanado
 *  - para lá da vedação, colinas suaves (até ~8 m, ~90 m de onda) que sobem até ao anel de colinas
 *    ao longe (buildHills) e voltam a descer até ao pé delas
 *  - plano onde tem de o ser: o corredor da pista até uns metros por fora das paredes de
 *    pneus (escapatória, postos, placas — a física é plana), paddock, caminhos (dentro da vedação),
 *    edifícios, tendas, bancada, torre, a linha da vedação; com transições de ~10 m
 *
 * O traçado da pista não muda (as pistas que o indicam já têm `elevation`).
 * Uma grelha de alturas de 2 m: `h(x, z)` para o CPU (colocar árvores, pedras, ...) e uma
 * textura para o vertex shader da relva densa.
 */
export interface Terrain {
  /** altura (m) do chão em (x, z); 0 fora da grelha e nas zonas planas */
  h(x: number, z: number): number;
  /** grelha de alturas (R, meia precisão, filtrável) e a sua posição: canto e lado (m) */
  tex: THREE.DataTexture;
  x0: number;
  z0: number;
  size: number;
  /** relevo real (`venue.relief`): o recinto todo assenta no chão (ver `liftToTerrain`) */
  relief: boolean;
}

const cache = new WeakMap<EnvPlan, Terrain | null>();

/** o terreno do recinto (calculado uma vez); null no RC, sem o efeito ou fora do browser */
export function terrainFor(track: Track, plan: EnvPlan): Terrain | null {
  if (cache.has(plan)) return cache.get(plan)!;
  // com relevo real o terreno existe sempre (a pista sobe e desce: o chão tem de a acompanhar)
  const relief = !!track.def.venue?.relief;
  // estádio: relvado plano
  const t = track.disc.id === 'kart' && !plan.stadium && (FX.terrain || relief) && typeof document !== 'undefined' ? buildTerrain(track, plan) : null;
  cache.set(plan, t);
  return t;
}

/** o terreno já calculado para este plano (por quem constrói depois do chão), ou null */
export function cachedTerrain(plan: EnvPlan): Terrain | null {
  return cache.get(plan) ?? null;
}

/** altura do chão, 0 sem terreno (atalho para quem coloca objetos) */
export function groundY(t: Terrain | null, x: number, z: number): number {
  return t ? t.h(x, z) : 0;
}

// ruído de valor suave (C1) numa grelha de inteiros, com hash
function hash(ix: number, iz: number, seed: number): number {
  let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, seed);
  const b = hash(ix + 1, iz, seed);
  const c = hash(ix, iz + 1, seed);
  const d = hash(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
/** fbm de 3 oitavas, −1…1 */
function fbm(x: number, z: number, seed: number): number {
  return (vnoise(x, z, seed) - 0.5) * 1.2 + (vnoise(x * 2.1, z * 2.1, seed + 1) - 0.5) * 0.55 + (vnoise(x * 4.3, z * 4.3, seed + 2) - 0.5) * 0.25;
}

function buildTerrain(track: Track, plan: EnvPlan): Terrain {
  const CELL = 2;
  // até ao pé do anel de colinas (buildHills começa em radius + 120)
  const reach = plan.radius + 125;
  const N = Math.ceil((2 * reach) / CELL) + 1;
  const size = (N - 1) * CELL;
  const x0 = plan.cx - size / 2;
  const z0 = plan.cz - size / 2;

  // --- máscara das zonas planas (1 m/px no máximo, 2048 px)
  const M = Math.min(2048, Math.ceil(size));
  const k = M / size;
  const sharp = makeCanvas(M, M);
  const sc = sharp.getContext('2d')!;
  sc.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
  sc.fillStyle = sc.strokeStyle = '#fff';
  sc.lineCap = sc.lineJoin = 'round';
  const R2 = 2 * track.disc.track.barrierRadius;
  for (let i = 0; i < track.count; i += 2) {
    const r = Math.max(track.barrierAt(i, 1), track.barrierAt(i, -1)) + R2 + 7;
    sc.beginPath();
    sc.arc(track.px[i], track.pz[i], r, 0, Math.PI * 2);
    sc.fill();
  }
  const poly = (pts: [number, number][]) => {
    sc.beginPath();
    pts.forEach(([x, z], i) => (i ? sc.lineTo(x, z) : sc.moveTo(x, z)));
    sc.closePath();
  };
  const line = (pts: [number, number][], w: number) => {
    sc.lineWidth = w;
    sc.beginPath();
    pts.forEach(([x, z], i) => (i ? sc.lineTo(x, z) : sc.moveTo(x, z)));
    sc.stroke();
  };
  for (const p of [...plan.paved, ...plan.buildings]) {
    poly(p.pts);
    sc.fill();
    sc.lineWidth = 10;
    sc.stroke();
  }
  // vinhas e central solar: terreno aplanado (filas compridas, instanciadas a direito)
  for (const a of plan.areas) {
    if (a.kind !== 'vineyard' && a.kind !== 'orchard' && a.kind !== 'solar') continue;
    poly(a.pts);
    sc.fill();
    sc.lineWidth = 12;
    sc.stroke();
  }
  // faixas e caminhos: planos só dentro da vedação (lá fora as estradas acompanham o terreno)
  const f = plan.fence;
  const fence: [number, number][] = plan.fencePoly ?? [
    [f.minX, f.minZ],
    [f.maxX, f.minZ],
    [f.maxX, f.maxZ],
    [f.minX, f.maxZ],
  ];
  sc.save();
  poly(fence);
  sc.clip();
  for (const l of plan.lanes) line(l.pts, l.width + 8);
  for (const p of plan.paths) line(p.pts, p.width + 4);
  sc.restore();
  for (const p of plan.pads) {
    sc.beginPath();
    sc.arc(p.x, p.z, Math.hypot(p.w, p.d) / 2 + 4, 0, Math.PI * 2);
    sc.fill();
  }
  for (const o of plan.keepOut) {
    sc.beginPath();
    sc.arc(o.x, o.z, o.r + 3, 0, Math.PI * 2);
    sc.fill();
  }
  poly(fence);
  sc.lineWidth = 8;
  sc.stroke();
  // um só desfoque (~8 m): as transições
  const soft = makeCanvas(M, M);
  const so = soft.getContext('2d', { willReadFrequently: true })!;
  so.filter = `blur(${Math.max(1, Math.round(8 * k))}px)`;
  so.drawImage(sharp, 0, 0);
  const flat = so.getImageData(0, 0, M, M).data;
  // dentro da vedação?
  const inside = makeCanvas(M, M);
  const ic = inside.getContext('2d', { willReadFrequently: true })!;
  ic.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
  ic.fillStyle = '#fff';
  ic.beginPath();
  fence.forEach(([x, z], i) => (i ? ic.lineTo(x, z) : ic.moveTo(x, z)));
  ic.closePath();
  ic.fill();
  const inDat = ic.getImageData(0, 0, M, M).data;
  // distância (aprox.) para fora da vedação: pelo retângulo que a envolve
  let fx0 = Infinity, fx1 = -Infinity, fz0 = Infinity, fz1 = -Infinity;
  for (const [x, z] of fence) {
    fx0 = Math.min(fx0, x); fx1 = Math.max(fx1, x); fz0 = Math.min(fz0, z); fz1 = Math.max(fz1, z);
  }

  const R = track.def.venue?.relief;
  const base = R ? reliefBase(track, plan, R, x0, z0, N, CELL, reach) : null;
  const H = new Float32Array(N * N);
  if (base) H.set(base);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = x0 + i * CELL;
      const z = z0 + j * CELL;
      const px = Math.min(M - 1, Math.max(0, Math.floor((x - x0) * k)));
      const pz = Math.min(M - 1, Math.max(0, Math.floor((z - z0) * k)));
      const p = (pz * M + px) * 4;
      // a zona plana é plana a sério; a transição é suave
      const fl = Math.min(1, (flat[p + 3] / 255) * 1.8);
      const free = 1 - fl * fl * (3 - 2 * fl);
      if (free <= 0) continue;
      const inF = inDat[p + 3] / 255;
      const dOut = Math.hypot(Math.max(0, fx0 - x, x - fx1), Math.max(0, fz0 - z, z - fz1));
      const dC = Math.hypot(x - plan.cx, z - plan.cz);
      // dentro: montes baixos (só lombas, sem covas onde se juntaria água)
      const mound = Math.max(0, fbm(x / 30, z / 30, 11) + 0.15) * 1.0;
      // fora: colinas que sobem da vedação e voltam a zero no pé do anel de colinas
      const env = smoothstep(0, 50, dOut) * (1 - smoothstep(reach - 70, reach - 6, dC));
      const hill = (fbm(x / 90, z / 90, 23) * 0.8 + 0.35) * 9 * env;
      // com relevo real só as lombas pequenas (e só com o efeito): as colinas já são as verdadeiras
      if (base) H[j * N + i] += FX.terrain ? free * mound * 0.6 : 0;
      else H[j * N + i] = free * (inF * mound + (1 - inF) * Math.max(mound * (1 - env), hill));
    }
  }

  const half = new Uint16Array(N * N);
  for (let i = 0; i < N * N; i++) half[i] = THREE.DataUtils.toHalfFloat(H[i]);
  const tex = new THREE.DataTexture(half, N, N, THREE.RedFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;

  const h = (x: number, z: number) => {
    const u = (x - x0) / CELL;
    const v = (z - z0) / CELL;
    if (u < 0 || v < 0 || u >= N - 1 || v >= N - 1) return 0;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    const o = j * N + i;
    return (H[o] * (1 - a) + H[o + 1] * a) * (1 - b) + (H[o + N] * (1 - a) + H[o + N + 1] * a) * b;
  };
  return { h, tex, x0, z0, size, relief: !!R };
}

type Relief = NonNullable<NonNullable<Track['def']['venue']>['relief']>;

/** altura do relevo real (bilinear; fora da grelha, a do bordo) */
function reliefAt(R: Relief, x: number, z: number): number {
  const u = Math.min(R.n - 1.001, Math.max(0, (x - R.x0) / R.step));
  const v = Math.min(R.n - 1.001, Math.max(0, (z - R.z0) / R.step));
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, o = j * R.n + i;
  return (R.h[o] * (1 - a) + R.h[o + 1] * a) * (1 - b) + (R.h[o + R.n] * (1 - a) + R.h[o + R.n + 1] * a) * b;
}

/**
 * Chão de uma pista em encosta (`venue.relief`), na grelha do terreno:
 *  - o relevo real, suavizado, em todo o lado
 *  - junto à pista (até uns metros por fora das barreiras) a altura do piso na amostra mais
 *    próxima: escapatória, corretores e paredes de pneus ficam à altura da pista
 *  - edifícios, pavimentos e tendas em plataformas niveladas (a altura média por baixo)
 *  - ao longe volta a 0 no pé do anel de colinas (buildHills)
 */
function reliefBase(track: Track, plan: EnvPlan, R: Relief, x0: number, z0: number, N: number, CELL: number, reach: number): Float32Array {
  const B = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = x0 + i * CELL, z = z0 + j * CELL;
      const fade = 1 - smoothstep(reach - 70, reach - 6, Math.hypot(x - plan.cx, z - plan.cz));
      B[j * N + i] = reliefAt(R, x, z) * fade;
    }
  }
  // amostras da pista numa grelha de 8 m, para a mais próxima
  const G = 8;
  const bins = new Map<number, number[]>();
  const key = (gx: number, gz: number) => gx * 100003 + gz;
  for (let s = 0; s < track.count; s += 2) {
    const k = key(Math.floor(track.px[s] / G), Math.floor(track.pz[s] / G));
    (bins.get(k) ?? bins.set(k, []).get(k)!).push(s);
  }
  const R2 = 2 * track.disc.track.barrierRadius;
  const out = new Float32Array(B);
  // núcleo da faixa da pista (até às barreiras e 4 m por fora): aí só manda a pista
  const core = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = x0 + i * CELL, z = z0 + j * CELL;
      const gx = Math.floor(x / G), gz = Math.floor(z / G);
      let best = Infinity, bs = -1;
      for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
        for (const s of bins.get(key(gx + a, gz + b)) ?? []) {
          const d = (track.px[s] - x) ** 2 + (track.pz[s] - z) ** 2;
          if (d < best) { best = d; bs = s; }
        }
      }
      if (bs < 0) continue;
      const d = Math.sqrt(best);
      const edge = Math.max(track.barrierAt(bs, 1), track.barrierAt(bs, -1)) + R2;
      // à altura do piso até 4 m por fora das barreiras, e transição de ~14 m até ao relevo
      const w = 1 - smoothstep(edge + 4, edge + 18, d);
      core[j * N + i] = 1 - smoothstep(edge, edge + 4, d);
      // uns centímetros abaixo do piso (mais nas rampas): a grelha do chão (4 m) não fura o asfalto onde a pista sobe e curva
      if (w > 0) out[j * N + i] = B[j * N + i] * (1 - w) + (track.py[bs] - 0.04 - 0.6 * Math.abs(track.grade[bs])) * w;
    }
  }
  // plataformas: edifícios, pavimentos, tendas e bancada à altura média do chão por baixo
  const plats: { pts: [number, number][]; m: number }[] = [
    ...plan.buildings.map((b) => ({ pts: b.pts, m: 5 })),
    ...plan.paved.map((p) => ({ pts: p.pts, m: 6 })),
    ...plan.pads.map((p) => {
      const c = Math.cos(p.rot), s = Math.sin(p.rot), hw = p.w / 2 + 1, hd = p.d / 2 + 1;
      const pts: [number, number][] = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [p.x + u * c + v * s, p.z - u * s + v * c]);
      return { pts, m: 4 };
    }),
  ];
  const at = (x: number, z: number) => {
    const i = Math.min(N - 1, Math.max(0, Math.round((x - x0) / CELL)));
    const j = Math.min(N - 1, Math.max(0, Math.round((z - z0) / CELL)));
    return out[j * N + i];
  };
  for (const p of plats) {
    let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity, sum = 0;
    for (const [x, z] of p.pts) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z); sum += at(x, z); }
    const level = (sum + at((bx0 + bx1) / 2, (bz0 + bz1) / 2)) / (p.pts.length + 1);
    const i0 = Math.max(0, Math.floor((bx0 - p.m - x0) / CELL)), i1 = Math.min(N - 1, Math.ceil((bx1 + p.m - x0) / CELL));
    const j0 = Math.max(0, Math.floor((bz0 - p.m - z0) / CELL)), j1 = Math.min(N - 1, Math.ceil((bz1 + p.m - z0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = x0 + i * CELL, z = z0 + j * CELL;
      const d = polyDistance(p.pts, x, z);
      // uma plataforma junto à pista (paddock, boxes) não sobe o chão por cima do asfalto
      const w = (1 - smoothstep(0, p.m, d)) * (1 - core[j * N + i]);
      if (w > 0) out[j * N + i] = out[j * N + i] * (1 - w) + level * w;
    }
  }
  return out;
}

/** distância (m) de um ponto a um polígono; 0 dentro */
function polyDistance(P: [number, number][], x: number, z: number): number {
  let inside = false, best = Infinity;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [ax, az] = P[j], [bx, bz] = P[i];
    if (bz > z !== az > z && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) inside = !inside;
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / L2));
    best = Math.min(best, Math.hypot(ax + t * dx - x, az + t * dz - z));
  }
  return inside ? 0 : best;
}

/**
 * Pousa no terreno um grupo construído em chão plano (y = 0): malhas em grelha do mundo
 * vértice a vértice, malhas pequenas e instâncias pela posição. Só para pistas com relevo.
 */
export function liftToTerrain(root: THREE.Object3D, t: Terrain | null): void {
  if (!t?.relief) return;
  root.updateMatrixWorld(true);
  const seen = new Set<THREE.BufferGeometry>();
  const v = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const I = new THREE.Matrix4();
  const visit = (o: THREE.Object3D, top: boolean) => {
    if (!top && !o.matrix.equals(I)) {
      // peça com transformação própria (torre, mastro...): sobe inteira pela posição
      v.setFromMatrixPosition(o.matrixWorld);
      o.position.y += t.h(v.x, v.z);
      o.updateMatrixWorld(true);
      return;
    }
    if (o instanceof THREE.InstancedMesh) {
      for (let k = 0; k < o.count; k++) {
        o.getMatrixAt(k, m4);
        v.setFromMatrixPosition(m4).applyMatrix4(o.matrixWorld);
        m4.elements[13] += t.h(v.x, v.z);
        o.setMatrixAt(k, m4);
      }
      o.instanceMatrix.needsUpdate = true;
      o.computeBoundingSphere();
    } else if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.LineSegments) {
      const g = o.geometry as THREE.BufferGeometry;
      if (seen.has(g)) {
        v.setFromMatrixPosition(o.matrixWorld);
        o.position.y += t.h(v.x, v.z);
        o.updateMatrixWorld(true);
        return;
      }
      seen.add(g);
      // malha em coordenadas do mundo (lotes juntos): vértice a vértice
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      for (let k = 0; k < pos.count; k++) {
        v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld);
        pos.setY(k, pos.getY(k) + t.h(v.x, v.z));
      }
      pos.needsUpdate = true;
      g.computeBoundingBox();
      g.computeBoundingSphere();
    }
    for (const c of [...o.children]) visit(c, false);
  };
  visit(root, true);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
