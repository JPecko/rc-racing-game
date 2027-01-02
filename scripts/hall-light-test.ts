/**
 * Luz dos pavilhões, sem gráficos (docs/plano-iluminacao-indoor.md):
 *  - as luminárias de cada pavilhão dão a iluminância pedida na pista (HALL.lux ± 15 %)
 *  - uniformidade na pista Emin/Emed ≥ 0,5 (EN 12193, classe II) e sem picos (Emáx/Emed ≤ 1,6)
 *  - a vizinhança que o shader lê (hallShader: ku × kv lâmpadas à volta) apanha ≥ 99,5 %
 *    da luz de todas as lâmpadas com a janela de alcance (não há falhas ao passar de célula)
 *  - na ponte há mais luz (está mais perto das luminárias), até 2,3× a do chão
 *  - a luminância das luminárias é plausível (LED / fluorescente: 5 k–400 k cd/m²)
 *  - GI (hallGI.ts): o túnel quase sem luz indireta, o topo da ponte e a pista aberta com
 *    ela toda, e o fator de forma das caixas confere com raios (Monte Carlo) a ±0,15
 *
 *   npm run hall-light-test
 */
import { Track } from '../src/track/track';
import { trackById } from '../src/track/tracks';
import { hallInside } from '../src/track/hall';
import {
  directPerLuminance,
  fullHallInfo,
  HALL,
  lampArea,
  LAMP_PHOTOMETRY,
  lampLuminanceFor,
  lampRange,
  partialHallInfo,
  rangeWindow,
  type HallInfo,
} from '../src/render/light/hallLight';
import { uploadHallLamps } from '../src/render/light/hallShader';
import { giVisibility, HALL_GI, MAX_OCC, type HallOccluder } from '../src/render/light/hallGI';
import { crossingOccluders } from '../src/render/bridge';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'OK  ' : 'FALHA'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

/** a luz direta no ponto com só as lâmpadas da vizinhança do shader (mesmas contas do GLSL) */
function shaderDirect(info: HallInfo, ku: number, kv: number, x: number, y: number, z: number): number {
  const l = info.lattice;
  const c = Math.cos(l.rot), s = Math.sin(l.rot);
  const rx = x - l.ox, rz = z - l.oz;
  const u = (rx * c - rz * s) / l.su;
  const v = (rx * s + rz * c) / l.sv;
  const ci = Math.floor(u + 0.5), cj = Math.floor(v + 0.5);
  const range = lampRange(info);
  const n = LAMP_PHOTOMETRY[l.kind].n;
  let e = 0;
  for (let di = -ku; di <= ku; di++) {
    for (let dj = -kv; dj <= kv; dj++) {
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= l.nu || j >= l.nv) continue;
      const lx = l.ox + i * l.su * c + j * l.sv * s;
      const lz = l.oz - i * l.su * s + j * l.sv * c;
      const dx = lx - x, dy = l.y - y, dz = lz - z;
      if (dy <= 0) continue;
      const d = Math.hypot(dx, dy, dz);
      const w = rangeWindow(d, range);
      if (w <= 0) continue;
      const cos = dy / d;
      e += (l.su0 * l.sv0 * Math.pow(cos, n) * cos * w) / Math.max(0.25, d * d);
    }
  }
  return e;
}

function testHall(trackId: string): void {
  const track = new Track(trackById(trackId)!);
  const v = track.def.venue!;
  const info = v.indoor ? fullHallInfo(v.indoor.hall, v.indoor.height) : partialHallInfo(v.hall!);
  const lux = HALL.lux.value;
  const L = lampLuminanceFor(info, lux);
  const up = uploadHallLamps(info, L, [1, 1, 1])!;
  const bounce = HALL.ceilFrac.value * info.albedo.floor * info.albedo.ceiling + 0.15 * HALL.wallFrac.value * info.albedo.wallHigh;
  // pontos da pista dentro do pavilhão (na linha do meio e nas bordas)
  const es: number[] = [];
  const bridge: number[] = [];
  let worstMiss = 0;
  for (let i = 0; i < track.count; i += 2) {
    for (const lat of [-0.8, 0, 0.8]) {
      const nx = -track.tz[i], nz = track.tx[i];
      const x = track.px[i] + nx * lat * track.halfWidth;
      const z = track.pz[i] + nz * lat * track.halfWidth;
      if (v.hall && hallInside(v.hall, x, z, 3) < 1) continue;
      const y = track.py[i] + 0.3;
      const full = directPerLuminance(info, x, y, z);
      const near = shaderDirect(info, up.ku, up.kv, x, y, z);
      worstMiss = Math.max(worstMiss, 1 - near / Math.max(1e-9, full));
      // a ponte fica mais perto das luminárias (mais luz, como num pavilhão a sério): à parte
      (track.py[i] > 0.5 ? bridge : es).push((full * L) / (1 - Math.min(0.5, bounce)));
    }
  }
  const mean = es.reduce((a, b) => a + b, 0) / es.length;
  const min = Math.min(...es), max = Math.max(...es);
  const tag = `${trackId} (${info.lamps.length} luminárias ${info.lattice.kind}, vizinhança ${2 * up.ku + 1}×${2 * up.kv + 1})`;
  check(`${tag}: iluminância média na pista`, Math.abs(mean / lux - 1) < 0.15, `${mean.toFixed(0)} lx (alvo ${lux}), ${es.length} pontos`);
  check(`${tag}: uniformidade Emin/Emed ≥ 0,5`, min / mean >= 0.5, `${(min / mean).toFixed(2)} (mín ${min.toFixed(0)} lx)`);
  check(`${tag}: sem picos Emáx/Emed ≤ 1,6`, max / mean <= 1.6, `${(max / mean).toFixed(2)}`);
  check(`${tag}: a vizinhança do shader apanha a luz toda`, worstMiss < 0.005, `falta no pior ponto ${(worstMiss * 100).toFixed(2)} %`);
  if (bridge.length) {
    const bm = bridge.reduce((a, b) => a + b, 0) / bridge.length;
    check(`${tag}: na ponte e nas rampas mais luz (4,6 m mais perto das luminárias), até 2,3×`, bm / mean > 1 && bm / mean < 2.3, `${bm.toFixed(0)} lx (${(bm / mean).toFixed(2)}× o chão)`);
  }
  // fluxo de uma luminária com I(θ) = I0·cos^n θ: 2π·I0/(n+1)
  const flux = (2 * Math.PI * L * lampArea(info.lamps[0])) / (LAMP_PHOTOMETRY[info.lattice.kind].n + 1);
  check(`${tag}: luminância plausível`, L > 5e3 && L < 4e5, `${(L / 1000).toFixed(0)} kcd/m², ~${(flux / 1000).toFixed(1)} klm por luminária`);
}

for (const id of ['kart-indoor', 'kart-montijo', 'kart-montijo-interior']) testHall(id);

/** GI (hallGI.ts): o túnel e o pé das rampas perdem luz indireta; a pista aberta e o topo da ponte não */
function testGI(trackId: string): void {
  const def = trackById(trackId)!;
  const track = new Track(def);
  const occ = crossingOccluders(track, track.disc.track.barrierRadius, 13);
  const UP: [number, number, number] = [0, 1, 0];
  const tag = `${trackId} GI (${occ.length} caixas)`;
  check(`${tag}: há caixas (túnel e rampas) dentro do limite`, occ.length > 3 && occ.length <= MAX_OCC);
  const c = track.crossings[0];
  const at = (i: number, lat: number, y: number): [number, number, number] => [track.px[i] - track.tz[i] * lat, y, track.pz[i] + track.tx[i] * lat];
  const tunnel = giVisibility(occ, at(c.lower, 0, c.lowerY), UP);
  check(`${tag}: no chão do túnel quase não há luz indireta`, tunnel < 0.3, tunnel.toFixed(2));
  const deck = giVisibility(occ, at(c.upper, 0, c.upperY), UP);
  check(`${tag}: no topo da ponte fica toda`, deck > 0.95, deck.toFixed(2));
  // o ponto da pista mais longe de todas as caixas: fica como estava
  let far = 1, best = -1;
  for (let i = 0; i < track.count; i += 3) {
    if (track.py[i] > 0.05) continue;
    let dmin = Infinity;
    for (const o of occ) dmin = Math.min(dmin, Math.hypot(track.px[i] - o.x, track.pz[i] - o.z) - Math.max(o.hx, o.hz));
    if (dmin > best) {
      best = dmin;
      far = giVisibility(occ, at(i, 0, track.py[i]), UP);
    }
  }
  check(`${tag}: na pista aberta fica quase toda`, far > 0.9, `${far.toFixed(2)} a ${best.toFixed(0)} m das caixas`);
  // confere com raios (Monte Carlo, ponderados pelo cosseno) contra as mesmas caixas
  const ramp = occ.filter((o) => o.hx < 0).sort((a, b) => Math.hypot(b.x - c.x, b.z - c.z) - Math.hypot(a.x - c.x, a.z - c.z))[0];
  const rs = Math.sin(ramp.rot), rc = Math.cos(ramp.rot);
  const cases: [string, [number, number, number], [number, number, number]][] = [
    ['túnel, chão a 2 m do emboque', at((c.tunnelTo - 3 + track.count) % track.count, 0, c.lowerY), UP],
    ['túnel, face de lado', at(c.lower, 1, c.lowerY + 0.4), [-track.tz[c.lower], 0, track.tx[c.lower]]],
  ];
  for (const dd of [0.3, 1, 3, 6]) {
    const lz = ramp.hz + dd;
    const q: [number, number, number] = [ramp.x + rs * lz, 0, ramp.z + rc * lz];
    cases.push([`chão a ${dd} m da rampa`, q, UP]);
    cases.push([`face virada para a rampa a ${dd} m`, [q[0], 0.5, q[2]], [-rs, 0, -rc]]);
  }
  let worst = 0, worstName = '';
  for (const [name, p, n] of cases) {
    const e = Math.abs(giVisibility(occ, p, n) - raysVisibility(occ, p, n));
    if (e > worst) [worst, worstName] = [e, name];
  }
  check(`${tag}: confere com os raios (${cases.length} pontos) a ±0,15`, worst <= 0.15, `pior ${worst.toFixed(2)} (${worstName})`);
}

/** visibilidade por raios ponderados pelo cosseno (o chão não conta como tapado: devolve luz) */
function raysVisibility(occ: HallOccluder[], p: number[], n: number[]): number {
  const t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const cr = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const b1 = cr(n, t);
  const l1 = Math.hypot(b1[0], b1[1], b1[2]);
  for (let k = 0; k < 3; k++) b1[k] /= l1;
  const b2 = cr(n, b1);
  const q = [0, 1, 2].map((k) => p[k] + n[k] * HALL_GI.offset.value);
  const N = 3000;
  let vis = 0;
  for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / N, ph = i * 2.39996;
    const r = Math.sqrt(u), z = Math.sqrt(1 - u);
    const d = [0, 1, 2].map((k) => b1[k] * r * Math.cos(ph) + b2[k] * r * Math.sin(ph) + n[k] * z);
    if (!occ.some((o) => rayHitsBox(o, q, d))) vis++;
  }
  return vis / N;
}

function rayHitsBox(o: HallOccluder, p: number[], d: number[]): boolean {
  const c = Math.cos(o.rot), s = Math.sin(o.rot);
  const r = [p[0] - o.x, p[1] - o.y, p[2] - o.z];
  const lp = [r[0] * c - r[2] * s, r[1], r[0] * s + r[2] * c];
  const ld = [d[0] * c - d[2] * s, d[1], d[0] * s + d[2] * c];
  const h = [Math.abs(o.hx), o.hy, o.hz];
  let t0 = 0, t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(ld[k]) < 1e-9) {
      if (Math.abs(lp[k]) > h[k]) return false;
      continue;
    }
    let a = (-h[k] - lp[k]) / ld[k], b = (h[k] - lp[k]) / ld[k];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}
testGI('kart-indoor');

if (failures) {
  console.log(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log('\ntudo OK');
