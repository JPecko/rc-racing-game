/**
 * Testes das colisões com as barreiras, sem gráficos.
 *
 *   npm run collision-test
 *
 *  1. impacto frontal a várias velocidades (ressalto, nunca atravessa)
 *  2. toque de raspão (perde velocidade, não fica colado nem treme)
 *  3. encostado à barreira com a direção para lá (contacto em repouso estável)
 *  4. velocidade absurda (sem túnel)
 *  5. encostado ao interior convexo de uma curva apertada
 *  6. "fuzz": milhares de lançamentos aleatórios por toda a pista, incluindo o
 *     interior das curvas apertadas — o carro nunca pode sair
 */
import { BUGGY_1_10, Car, type CarInput } from '../src/physics/car';
import { collideWithBarriers, type BarrierContact } from '../src/physics/collision';
import { Track, type TrackQuery } from '../src/track/track';
import { SAMPLE_TRACK } from '../src/track/tracks';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';

const dt = 1 / 360;
const track = new Track(SAMPLE_TRACK);
const sampler = new WheelSurfaceSampler(track);
const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
const contact: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };
const corners: number[] = new Array(8).fill(0);
let failed = false;

function check(cond: boolean, msg: string): void {
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) failed = true;
}

/** pior penetração do contorno do chassis (m): cantos e pontos intermédios das arestas */
function worstCorner(car: Car, hint: number): number {
  car.corners(corners);
  let w = 0;
  // ordem dos cantos: FL, FR, RL, RR → contorno FL-FR-RR-RL
  const order = [0, 1, 3, 2];
  for (let e = 0; e < 4; e++) {
    const a = order[e];
    const b = order[(e + 1) % 4];
    for (let s = 0; s < 8; s++) {
      const f = s / 8;
      const x = corners[a * 2] + (corners[b * 2] - corners[a * 2]) * f;
      const z = corners[a * 2 + 1] + (corners[b * 2 + 1] - corners[a * 2 + 1]) * f;
      track.query(x, z, hint, q);
      w = Math.max(w, Math.abs(q.lateral) - track.halfWidth);
    }
  }
  return w;
}

interface RunResult {
  car: Car;
  idx: number;
  maxPen: number;
  maxCenter: number;
  hitSteps: number;
  maxImpact: number;
  escaped: boolean;
}

/**
 * Coloca o carro na amostra `i` com desvio lateral `lat`, rumo relativo à
 * pista `rel` (rad, + = esquerda), velocidade `speed`, e corre `time` s.
 */
function run(i: number, lat: number, rel: number, speed: number, time: number, input: CarInput, onStep?: (car: Car, t: number) => void): RunResult {
  const car = new Car(BUGGY_1_10);
  const x = track.px[i] + track.leftX(i) * lat;
  const z = track.pz[i] + track.leftZ(i) * lat;
  const yaw = track.headingAt(i) + rel;
  car.reset(x, z, yaw);
  car.vx = Math.cos(yaw) * speed;
  car.vz = -Math.sin(yaw) * speed;
  let idx = i;
  const r: RunResult = { car, idx, maxPen: 0, maxCenter: 0, hitSteps: 0, maxImpact: 0, escaped: false };
  for (let t = 0; t < time; t += dt) {
    car.step(dt, input, sampler.update(car, idx));
    const h = collideWithBarriers(car, track, idx, contact);
    if (contact.side !== 0) r.hitSteps++;
    r.maxImpact = Math.max(r.maxImpact, h);
    track.query(car.x, car.z, idx, q);
    idx = q.index;
    r.maxCenter = Math.max(r.maxCenter, Math.abs(q.lateral));
    if (Math.abs(q.lateral) > track.halfWidth - BUGGY_1_10.halfWidth * 0.5) r.escaped = true;
    r.maxPen = Math.max(r.maxPen, worstCorner(car, idx));
    onStep?.(car, t);
  }
  r.idx = idx;
  return r;
}

const coast: CarInput = { throttle: 0, brake: 0, steer: 0 };
const spacing = track.length / track.count;
const iStraight = Math.round(4 / spacing); // reta da meta, depois da linha

console.log('1. Impacto frontal (90°) na barreira esquerda');
for (const v of [3, 8, 15]) {
  let vnAfter = 0;
  let done = false;
  const r = run(iStraight, 0.8, Math.PI / 2, v, 0.6, coast, (car) => {
    if (!done && contact.side === 0 && car.speed > 0 && vnAfter === 0) {
      // velocidade de afastamento logo depois do ressalto
    }
    if (!done && contact.side !== 0) done = true;
    else if (done && vnAfter === 0) {
      const nx = -track.leftX(iStraight);
      const nz = -track.leftZ(iStraight);
      vnAfter = car.vx * nx + car.vz * nz;
    }
  });
  check(!r.escaped && r.maxPen < 0.03, `${v} m/s: ressalto ${vnAfter.toFixed(2)} m/s (${((vnAfter / v) * 100).toFixed(0)}%), penetração máx ${(r.maxPen * 100).toFixed(1)} cm`);
}

console.log('2. Raspão (15°) a 14 m/s');
{
  const r = run(iStraight, 0.2, 0.26, 14, 0.5, coast);
  const sp = r.car.speed;
  check(!r.escaped && sp < 13.6 && sp > 7, `sai a ${sp.toFixed(1)} m/s (perdeu ${(14 - sp).toFixed(1)}), ${r.hitSteps} passos em contacto, yaw rate ${r.car.yawRate.toFixed(2)} rad/s`);
}

console.log('3. Encostado à barreira, a acelerar com a direção para lá (2 s)');
{
  let samples = 0;
  let sumLat = 0;
  let sumLat2 = 0;
  let flips = 0;
  let lastSide = 0;
  const r = run(iStraight, 1.3, 0.15, 4, 2, { throttle: 0.6, brake: 0, steer: 1 }, (car, t) => {
    if (t < 0.5) return;
    track.query(car.x, car.z, -1, q);
    samples++;
    sumLat += q.lateral;
    sumLat2 += q.lateral * q.lateral;
    if (contact.side !== lastSide) flips++;
    lastSide = contact.side;
  });
  const mean = sumLat / samples;
  const sd = Math.sqrt(Math.max(0, sumLat2 / samples - mean * mean));
  check(!r.escaped && sd < 0.05, `lateral média ${mean.toFixed(3)} m (desvio ${(sd * 1000).toFixed(1)} mm), ${flips} mudanças contacto/sem contacto, velocidade ${r.car.speed.toFixed(1)} m/s`);
}

console.log('3b. Encostado à barreira e depois virar para fora: tem de se soltar');
{
  // 2 s a empurrar contra a barreira, depois direção para fora com acelerador
  const input: CarInput = { throttle: 0.6, brake: 0, steer: 1 };
  let freeAt = -1;
  const r = run(iStraight, 1.3, 0.15, 4, 4, input, (car, t) => {
    if (t >= 2) input.steer = -1;
    if (t >= 2 && freeAt < 0 && contact.side === 0 && car.speed > 1.5) freeAt = t - 2;
  });
  check(!r.escaped && freeAt >= 0 && freeAt < 1.2, `soltou-se ${freeAt >= 0 ? `${freeAt.toFixed(2)} s depois de virar` : 'nunca'}, velocidade final ${r.car.speed.toFixed(1)} m/s`);
}

console.log('4. Velocidade absurda (60 m/s a 45°), sem túnel');
{
  const r = run(iStraight, 0, 0.8, 60, 0.3, coast);
  check(!r.escaped && r.maxPen < 0.25, `penetração máx ${(r.maxPen * 100).toFixed(1)} cm, centro a ${r.maxCenter.toFixed(2)} m do eixo`);
}

console.log('5. Colado ao interior do gancho (barreira convexa), a acelerar para dentro');
{
  // ápice do gancho = amostra de maior curvatura nos primeiros 25% da volta
  let apex = 0;
  for (let i = 0; i < track.count / 4; i++) if (Math.abs(track.curvature[i]) > Math.abs(track.curvature[apex])) apex = i;
  const side = Math.sign(track.curvature[apex]);
  const r = run(apex - Math.round(2 / spacing), side * (track.halfWidth - 0.16), 0, 3, 1.5, { throttle: 0.5, brake: 0, steer: side });
  check(!r.escaped && r.maxPen < 0.02, `raio interior ${(1 / Math.abs(track.curvature[apex]) - track.halfWidth).toFixed(2)} m: penetração máx do contorno ${(r.maxPen * 100).toFixed(1)} cm`);
}

console.log('6. Fuzz: 3000 lançamentos aleatórios por toda a pista');
{
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let escapes = 0;
  let worstPen = 0;
  let worstAt = 0;
  for (let k = 0; k < 3000; k++) {
    const i = Math.floor(rnd() * track.count);
    const lat = (rnd() * 2 - 1) * (track.halfWidth - 0.3);
    const rel = (rnd() * 2 - 1) * Math.PI;
    const v = rnd() * 22;
    const input: CarInput = { throttle: rnd() < 0.7 ? 1 : 0, brake: rnd() < 0.2 ? 1 : 0, steer: rnd() * 2 - 1 };
    const r = run(i, lat, rel, v, 1.2, input);
    if (r.escaped) escapes++;
    if (r.maxPen > worstPen) {
      worstPen = r.maxPen;
      worstAt = track.dist[i];
    }
  }
  check(escapes === 0, `${escapes} fugas`);
  check(worstPen < 0.05, `pior penetração do contorno ${(worstPen * 100).toFixed(1)} cm (perto de ${worstAt.toFixed(0)} m)`);
}

console.log(failed ? '✗ falhou' : '✓ colisões OK');
process.exit(failed ? 1 : 0);
