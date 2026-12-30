import * as THREE from 'three';
import { type RacingLine, computeRacingLine, speedProfile } from '../track/racingLine';
import type { Track } from '../track/track';
import { mulberry32 } from './textures';

/**
 * Desgaste de uma pista muito usada, calculado a partir do traçado (serve a
 * qualquer pista, também às do editor):
 *
 *  - `wearProfile`: para cada amostra da volta, quanto se trava ali, quanto se usa
 *    de aderência lateral (curva) e se os pilotos saem largos para a berma (saídas de
 *    curva com a trajetória encostada à borda). Vem do perfil de velocidade da
 *    trajetória ideal (o mesmo do bot de validação). O mapa do piso (trackMesh.ts) usa
 *    isto para pintar mais borracha nas travagens e nas curvas, e terra arrastada para
 *    o asfalto onde as rodas saem.
 *  - `buildHistoricMarks`: marcas de pneus de corridas anteriores, fixas — riscos de
 *    bloqueio nas travagens (rodas de trás, como no kart, que só trava atrás) e
 *    arcos de deslize nas curvas, em volta da trajetória e com variação de piloto para
 *    piloto. São geometria (nítidas a qualquer distância), por cima do piso e por baixo
 *    das marcas do jogador; só no asfalto (e nos corretores).
 */

export interface WearProfile {
  /** travagem (0–1) */
  brake: Float32Array;
  /** uso da aderência lateral (0–1) */
  corner: Float32Array;
  /** saída larga (0–1) e lado (+1 = esquerda, -1 = direita) */
  exit: Float32Array;
  exitSide: Int8Array;
}

/** semi-via de trás (m) e escala do veículo */
function vehicleScale(track: Track): { halfTrack: number; ws: number; tyre: number } {
  const kart = track.disc.track.curvatureWindow > 1;
  return kart ? { halfTrack: 0.69, ws: 2.5, tyre: track.disc.feel.skidWidth } : { halfTrack: 0.12, ws: 1, tyre: track.disc.feel.skidWidth };
}

function blurLoop(a: Float32Array, r: number): Float32Array {
  const n = a.length;
  if (r < 1) return a;
  const out = new Float32Array(n);
  let s = 0;
  for (let k = -r; k <= r; k++) s += a[(k + n) % n];
  for (let i = 0; i < n; i++) {
    out[i] = s / (2 * r + 1);
    s += a[(i + r + 1) % n] - a[(i - r + n) % n];
  }
  return out;
}

const profiles = new WeakMap<Track, WearProfile>();

/**
 * Perfil de desgaste ao longo da volta. `bakeLine`: a trajetória pintada no piso
 * (racingLine em trackMesh.ts, desvio lateral por amostra), para as saídas largas
 * baterem certo com a borracha pintada.
 */
const speeds = new WeakMap<Track, { line: RacingLine; v: Float64Array }>();

/** trajetória de corrida e velocidade (m/s) em cada amostra, uma vez por pista (desgaste, tela, placas) */
export function raceSpeed(track: Track): { line: RacingLine; v: Float64Array } {
  let r = speeds.get(track);
  if (!r) {
    const line = computeRacingLine(track, 0.4, 300);
    r = { line, v: speedProfile(line, track.disc.rules.speedLimits()) };
    speeds.set(track, r);
  }
  return r;
}

export function wearProfile(track: Track, bakeLine: Float32Array): WearProfile {
  const cached = profiles.get(track);
  if (cached) return cached;
  const n = track.count;
  const ds = track.length / n;
  const { ws } = vehicleScale(track);
  const lim = track.disc.rules.speedLimits();
  const { line, v } = raceSpeed(track);
  const brake = new Float32Array(n);
  const corner = new Float32Array(n);
  const acc = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dv = (v[j] * v[j] - v[i] * v[i]) / (2 * Math.max(line.ds[i], 1e-3));
    brake[i] = Math.min(1, Math.max(0, -dv / lim.brakeDecel - 0.15) / 0.7);
    acc[i] = dv > 0.2 ? 1 : 0;
    corner[i] = Math.min(1, (v[i] * v[i] * Math.abs(line.curvature[i])) / lim.latAccel);
  }
  // as marcas e a borracha espalham-se um pouco à volta (pilotos diferentes travam em sítios diferentes)
  const r = Math.max(1, Math.round((1.5 * ws) / ds));
  const b = blurLoop(brake, r);
  const c = blurLoop(corner, r);
  // saída larga: a acelerar, com a trajetória encostada a um lado (as rodas de fora saem da pista)
  // nos extremos da trajetória pintada (racingLine em trackMesh.ts, que é prudente) a
  // pista real é usada até à borda
  let A = 1e-3;
  for (let i = 0; i < n; i++) A = Math.max(A, Math.abs(bakeLine[i]));
  const exitRaw = new Float32Array(n);
  const sideRaw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const near = Math.min(1, Math.max(0, (Math.abs(bakeLine[i]) - 0.6 * A) / (0.3 * A)));
    exitRaw[i] = acc[i] * near * Math.max(c[i], 0.3);
    sideRaw[i] = Math.sign(bakeLine[i]);
  }
  const e = blurLoop(exitRaw, Math.max(1, Math.round((3 * ws) / ds)));
  const exitSide = new Int8Array(n);
  for (let i = 0; i < n; i++) exitSide[i] = sideRaw[i] >= 0 ? 1 : -1;
  // o desfoque dilui as saídas curtas: realça (uma saída franca chega a 1)
  for (let i = 0; i < n; i++) e[i] = Math.min(1, e[i] * 4);
  const p: WearProfile = { brake: b, corner: c, exit: e, exitSide };
  profiles.set(track, p);
  return p;
}

// ---------------------------------------------------------------------------
// marcas históricas

/** altura acima do piso: por baixo das marcas do jogador (5 mm) e por cima do relevo */
const MARK_Y = 0.0042;

export function buildHistoricMarks(track: Track, bakeLine: Float32Array, prof: WearProfile, seed = 1): THREE.Mesh | null {
  const n = track.count;
  const ds = track.length / n;
  const { halfTrack, ws, tyre } = vehicleScale(track);
  const rnd = mulberry32(seed * 977 + n);
  const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const hwTrack = track.halfWidth;
  const marked = (i: number, lat: number) => {
    const id = track.surfaceAtLateral(i, lat).id;
    return (id === 'asphalt' || id === 'kerb') && Math.abs(lat) < hwTrack - tyre * 0.3;
  };
  // ponto da pista a `s` metros, `lat` do eixo (interpolado entre amostras)
  const at = (s: number, lat: number): [number, number, number, number, number, number] => {
    const u = (((s / ds) % n) + n) % n;
    const i = Math.floor(u);
    const j = (i + 1) % n;
    const f = u - i;
    const lx = track.leftX(i) * (1 - f) + track.leftX(j) * f;
    const lz = track.leftZ(i) * (1 - f) + track.leftZ(j) * f;
    const x = track.px[i] * (1 - f) + track.px[j] * f + lx * lat;
    const z = track.pz[i] * (1 - f) + track.pz[j] * f + lz * lat;
    const y = track.py[i] * (1 - f) + track.py[j] * f;
    return [x, y, z, lx, lz, i];
  };
  const lineAt = (s: number) => {
    const u = (((s / ds) % n) + n) % n;
    const i = Math.floor(u);
    const f = u - i;
    return bakeLine[i] * (1 - f) + bakeLine[(i + 1) % n] * f;
  };

  /** uma tira: do metro s0, comprimento len, desvio lateral a(t) (t 0–1), largura e opacidade */
  const strip = (s0: number, len: number, lat: (t: number) => number, width: number, alpha: number, shade: number) => {
    const step = Math.max(0.05, Math.min(0.25, len / 24));
    const m = Math.max(2, Math.ceil(len / step) + 1);
    let base = -1;
    let flick = 0.8 + rnd() * 0.2;
    for (let k = 0; k < m; k++) {
      const t = k / (m - 1);
      const s = s0 + t * len;
      const l = lat(t);
      const [x, y, z, lx, lz, i] = at(s, l);
      const ok = marked(i, l);
      // esbate nas pontas (o bloqueio começa e acaba aos poucos) e tremula ao longo
      flick += ((0.65 + rnd() * 0.35) - flick) * 0.25;
      const a = ok ? alpha * flick * Math.min(1, t / 0.12) * Math.min(1, (1 - t) / 0.3) : 0;
      if (!ok) {
        base = -1;
        continue;
      }
      const hw = width / 2;
      const v = pos.length / 3;
      pos.push(x + lx * hw, y + MARK_Y, z + lz * hw, x - lx * hw, y + MARK_Y, z - lz * hw);
      col.push(shade, shade, shade, a, shade, shade, shade, a);
      if (base >= 0) idx.push(base, base + 1, v, base + 1, v + 1, v);
      base = v;
    }
  };

  // zonas de travagem: riscos de bloqueio das rodas de trás, na trajetória e à volta dela
  const zones = (arr: Float32Array, thr: number): [number, number, number][] => {
    const out: [number, number, number][] = [];
    let start = -1;
    let peak = 0;
    for (let k = 0; k <= n; k++) {
      const i = k % n;
      const on = k < n && arr[i] > thr;
      if (on) {
        if (start < 0) start = k;
        peak = Math.max(peak, arr[i]);
      } else if (start >= 0) {
        out.push([start, k, peak]);
        start = -1;
        peak = 0;
      }
    }
    return out;
  };
  const kart = ws > 1;
  for (const [a, b, peak] of zones(prof.brake, 0.25)) {
    const sA = a * ds;
    const sB = b * ds;
    const count = Math.round((kart ? 10 : 6) + peak * (kart ? 22 : 10));
    for (let q = 0; q < count; q++) {
      // os bloqueios são mais frequentes no fim da travagem (mais lento, mais peso à frente)
      const s0 = sA + (sB - sA) * Math.sqrt(rnd()) - (kart ? 3 : 0.6) * rnd();
      const len = kart ? 2 + rnd() * rnd() * 10 : 0.4 + rnd() * 1.6;
      const off = gauss() * 0.28 * ws;
      const drift = gauss() * 0.12 * ws;
      const alpha = 0.22 + rnd() * 0.45;
      const shade = 0.012 + rnd() * 0.02;
      const lat0 = (t: number) => lineAt(s0 + t * len) + off + drift * t * t;
      // às vezes só uma roda (a de dentro descarregada não bloqueia)
      const single = rnd() < 0.3 ? (rnd() < 0.5 ? 1 : -1) : 0;
      for (const side of [1, -1]) {
        if (single !== 0 && side !== single) continue;
        strip(s0, len, (t) => lat0(t) + side * halfTrack, tyre * (0.85 + rnd() * 0.3), alpha, shade);
      }
    }
  }
  // curvas: arcos de deslize (a traseira a escorregar para fora), mais largos e mais claros
  for (const [a, b, peak] of zones(prof.corner, 0.7)) {
    const sA = a * ds;
    const sB = b * ds;
    const count = Math.round((kart ? 4 : 3) + peak * (kart ? 8 : 5));
    for (let q = 0; q < count; q++) {
      const s0 = sA + (sB - sA) * rnd() - (kart ? 1.5 : 0.3);
      const len = kart ? 3 + rnd() * 8 : 0.6 + rnd() * 1.8;
      // para fora da curva = contra o desvio da trajetória no vértice
      const out = -Math.sign(lineAt(s0 + len * 0.5)) || 1;
      const off = gauss() * 0.22 * ws;
      const slide = (0.15 + rnd() * 0.25) * ws * out;
      const alpha = 0.12 + rnd() * 0.22;
      const shade = 0.02 + rnd() * 0.02;
      for (const side of [1, -1]) {
        strip(s0, len, (t) => lineAt(s0 + t * len) + off + slide * Math.sin(t * Math.PI) + side * halfTrack, tyre * (1.2 + rnd() * 0.5), alpha, shade);
      }
    }
  }
  if (idx.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  // borracha depositada: escura e baça (a mesma receita das marcas do jogador)
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    roughness: 0.8,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'historic-marks';
  mesh.receiveShadow = true;
  mesh.renderOrder = 1;
  return mesh;
}
