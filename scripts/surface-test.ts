/**
 * Pisos: mede o comportamento do buggy em cada piso e confirma que a ordem e os
 * valores fazem sentido para um 1/10 TT (alcatifa > asfalto > terra batida > terra
 * solta > relva em aderência; a relva escorrega e trava mais, mas não se arrasta).
 *
 *   npm run surface-test
 *
 * Para cada piso, em terreno plano e sem barreiras:
 *  - aceleração lateral máxima numa curva em regime (velocidade mantida por um
 *    controlador, várias velocidades e ângulos de direção; só conta se o carro
 *    não estiver atravessado)
 *  - distância de travagem a fundo a partir de 40 km/h (inclui a rampa do travão)
 *  - velocidade máxima e tempos 0→30 e 0→40 km/h
 *  - slalom com o piloto que apanha a traseira (piões e derivas)
 * No fim confirma, numa pista sintética, que o piso por roda vê as zonas laterais.
 */
import { BUGGY_1_10, Car } from '../src/physics/car';
import { SURFACES, type Surface, type SurfaceId } from '../src/physics/surfaces';
import { Track, type TrackDef } from '../src/track/track';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';
import { slalomGrid } from './slalom-test';

const dt = 1 / 360;
const G = 9.81;
const p = BUGGY_1_10;

function pathAngle(c: Car): number {
  return Math.atan2(-c.vz, c.vx);
}
function beta(c: Car): number {
  const cos = Math.cos(c.yaw);
  const sin = Math.sin(c.yaw);
  const u = c.vx * cos - c.vz * sin;
  const v = -c.vx * sin - c.vz * cos;
  return Math.hypot(u, v) > 1.5 ? Math.atan2(v, Math.abs(u)) : 0;
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** acelera a direito até `kmh` no piso dado */
function launch(s: Surface, kmh: number): Car {
  const c = new Car(p);
  for (let t = 0; c.forwardSpeed < kmh / 3.6 && t < 15; t += dt) c.step(dt, { throttle: 1, brake: 0, steer: 0 }, s);
  return c;
}

/** curva em regime: devolve a aceleração lateral média (m/s²) ou -1 se não estabilizou */
function steadyCorner(s: Surface, kmh: number, steer: number): number {
  const c = launch(s, kmh);
  const V = kmh / 3.6;
  const T = 4;
  let prev = pathAngle(c);
  let sum = 0;
  let n = 0;
  let ok = true;
  for (let t = 0; t < T; t += dt) {
    const err = V - c.speed;
    const throttle = Math.max(0, Math.min(1, 0.25 + err * 0.8));
    const brake = err < -0.6 ? Math.min(1, (-err - 0.6) * 0.5) : 0;
    c.step(dt, { throttle, brake, steer }, s);
    const a = pathAngle(c);
    const da = wrap(a - prev);
    prev = a;
    if (t > T - 1.5) {
      sum += (da / dt) * c.speed;
      n++;
      if (Math.abs(c.speed - V) > V * 0.08 || Math.abs(beta(c)) > (25 * Math.PI) / 180) ok = false;
    }
  }
  return ok ? Math.abs(sum / n) : -1;
}

function maxLateral(s: Surface): { g: number; kmh: number; steer: number } {
  let best = { g: 0, kmh: 0, steer: 0 };
  for (const kmh of [15, 20, 25, 30, 35, 40]) {
    for (let st = 0.1; st <= 1.001; st += 0.05) {
      const a = steadyCorner(s, kmh, st);
      if (a / G > best.g) best = { g: a / G, kmh, steer: st };
    }
  }
  return best;
}

/** distância (m) a travar a fundo desde 40 km/h até parar */
function brakeDistance(s: Surface): number {
  const c = launch(s, 40);
  const x0 = c.x;
  const z0 = c.z;
  for (let t = 0; c.speed > 0.3 && t < 10; t += dt) c.step(dt, { throttle: 0, brake: 1, steer: 0 }, s);
  return Math.hypot(c.x - x0, c.z - z0);
}

function acceleration(s: Surface): { top: number; t30: number; t40: number } {
  const c = new Car(p);
  let top = 0;
  let t30 = -1;
  let t40 = -1;
  for (let t = 0; t < 15; t += dt) {
    c.step(dt, { throttle: 1, brake: 0, steer: 0 }, s);
    const kmh = c.speed * 3.6;
    top = Math.max(top, kmh);
    if (t30 < 0 && kmh >= 30) t30 = t;
    if (t40 < 0 && kmh >= 40) t40 = t;
  }
  return { top, t30, t40 };
}

interface Row {
  id: SurfaceId;
  lat: { g: number; kmh: number; steer: number };
  brake: number;
  acc: { top: number; t30: number; t40: number };
  spins: number;
  slides: number;
  n: number;
}

const ids: SurfaceId[] = ['carpet', 'asphalt', 'clay', 'looseDirt', 'grass', 'kerb'];
const rows: Row[] = ids.map((id) => {
  const s = SURFACES[id];
  const g = slalomGrid(p, true, s);
  return { id, lat: maxLateral(s), brake: brakeDistance(s), acc: acceleration(s), spins: g.spins, slides: g.slides, n: g.n };
});

console.log('piso            lateral máx      travagem 40→0   vel. máx   0→30     0→40     slalom (piões / derivas)');
for (const r of rows) {
  console.log(
    `  ${SURFACES[r.id].name.padEnd(13)} ${r.lat.g.toFixed(2)} g (${String(r.lat.kmh).padStart(2)} km/h)   ${r.brake.toFixed(2).padStart(5)} m        ` +
      `${r.acc.top.toFixed(1).padStart(5)} km/h  ${r.acc.t30.toFixed(2)} s   ${r.acc.t40.toFixed(2)} s   ${r.spins}/${r.n} / ${r.slides}/${r.n}`,
  );
}

const fails: string[] = [];
const by = (id: SurfaceId) => rows.find((r) => r.id === id)!;
const order: SurfaceId[] = ['carpet', 'asphalt', 'clay', 'looseDirt', 'grass'];
for (let i = 0; i + 1 < order.length; i++) {
  const a = by(order[i]);
  const b = by(order[i + 1]);
  if (!(a.lat.g > b.lat.g)) fails.push(`lateral: ${SURFACES[a.id].name} (${a.lat.g.toFixed(2)} g) devia agarrar mais do que ${SURFACES[b.id].name} (${b.lat.g.toFixed(2)} g)`);
  if (!(a.brake < b.brake)) fails.push(`travagem: ${SURFACES[a.id].name} (${a.brake.toFixed(2)} m) devia travar em menos espaço do que ${SURFACES[b.id].name} (${b.brake.toFixed(2)} m)`);
}
const range = (label: string, v: number, lo: number, hi: number) => {
  if (v < lo || v > hi) fails.push(`${label}: ${v.toFixed(2)} fora de ${lo}–${hi}`);
};
range('alcatifa, lateral (g)', by('carpet').lat.g, 1.35, 2.0);
range('asfalto, lateral (g)', by('asphalt').lat.g, 1.1, 1.7);
range('relva, lateral (g)', by('grass').lat.g, 0.45, 0.8);
range('alcatifa, travagem 40→0 (m)', by('carpet').brake, 3, 7.5);
range('relva, travagem 40→0 (m)', by('grass').brake, 7, 16);
// a relva tem muita resistência ao rolamento, mas tem de continuar a ser uma corrida
range('relva, velocidade máxima / terra batida', by('grass').acc.top / by('clay').acc.top, 0.8, 0.97);
range('relva, 0→30 km/h (s)', by('grass').acc.t30, 0.8, 2.2);
// alcatifa e asfalto aceleram pelo menos como a terra batida (mais tração, pouco rolamento)
if (by('carpet').acc.t30 > by('clay').acc.t30 || by('asphalt').acc.t30 > by('clay').acc.t30) fails.push('alcatifa/asfalto deviam acelerar pelo menos como a terra batida');
if (by('asphalt').acc.top < by('clay').acc.top) fails.push('o asfalto devia ser o piso mais rápido em reta (ou igual)');
// pisos de muita aderência: sem piões no slalom; relva: escorrega muito mas apanha-se quase sempre
for (const id of ['carpet', 'asphalt', 'clay'] as SurfaceId[]) if (by(id).spins > 0) fails.push(`${SURFACES[id].name}: ${by(id).spins} piões no slalom`);
if (by('grass').spins > 6) fails.push(`relva: ${by('grass').spins} piões no slalom (máx. 6)`);
if (by('grass').slides < by('carpet').slides) fails.push('a relva devia escorregar mais do que a alcatifa');

// --- pista sintética: o piso por roda vê zonas ao longo da volta e laterais ---
{
  const pts: [number, number][] = [];
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    pts.push([Math.cos(a) * 30, Math.sin(a) * 30]);
  }
  const def: TrackDef = {
    id: 'teste-pisos',
    name: 'Teste de pisos',
    width: 4,
    defaultSurface: 'clay',
    points: pts,
    zones: [
      { from: 0.2, to: 0.4, surface: 'asphalt' },
      { from: 0.4, to: 0.6, surface: 'carpet' },
      { from: 0.6, to: 0.8, surface: 'grass' },
      { from: 0.8, to: 0.9, surface: 'looseDirt', latMin: 0.5 },
    ],
  };
  const track = new Track(def);
  const sampler = new WheelSurfaceSampler(track);
  const car = new Car(p);
  const at = (f: number, lat: number): SurfaceId => {
    const i = Math.floor(f * track.count);
    car.reset(track.px[i] + track.leftX(i) * lat, track.pz[i] + track.leftZ(i) * lat, track.headingAt(i));
    sampler.update(car, i);
    return sampler.dominant().id;
  };
  const expect: [number, number, SurfaceId][] = [
    [0.1, 0, 'clay'],
    [0.3, 0, 'asphalt'],
    [0.5, 0, 'carpet'],
    [0.7, 0, 'grass'],
    [0.85, 1.2, 'looseDirt'],
    [0.85, -1.2, 'clay'],
  ];
  for (const [f, lat, id] of expect) {
    const got = at(f, lat);
    if (got !== id) fails.push(`pista sintética a ${f} da volta, lateral ${lat} m: esperava ${id}, deu ${got}`);
  }
}

if (fails.length) {
  fails.forEach((f) => console.log(`  ✗ ${f}`));
  process.exit(1);
}
console.log('  ✓ pisos na ordem certa e dentro dos valores esperados');
