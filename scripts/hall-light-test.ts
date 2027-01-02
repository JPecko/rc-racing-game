/**
 * Luz dos pavilhões, sem gráficos (docs/plano-iluminacao-indoor.md):
 *  - as luminárias de cada pavilhão dão a iluminância pedida na pista (HALL.lux ± 15 %)
 *  - uniformidade na pista Emin/Emed ≥ 0,5 (EN 12193, classe II) e sem picos (Emáx/Emed ≤ 1,6)
 *  - a vizinhança que o shader lê (hallShader: ku × kv lâmpadas à volta) apanha ≥ 99,5 %
 *    da luz de todas as lâmpadas com a janela de alcance (não há falhas ao passar de célula)
 *  - na ponte há mais luz (está mais perto das luminárias), até 2,3× a do chão
 *  - a luminância das luminárias é plausível (LED / fluorescente: 5 k–400 k cd/m²)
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

if (failures) {
  console.log(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log('\ntudo OK');
