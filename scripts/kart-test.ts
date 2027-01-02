/**
 * Kart 125 (fase 2 do docs/plano-kart.md): números de um kart a sério e a
 * condução ao teclado na pista de teste.
 *
 *   npm run kart-test
 *   npm run kart-test -- '{"tireMu":1.9}'   # com parâmetros alterados (afinação)
 *
 * Verifica:
 *  - velocidade máxima 105–125 km/h; 0–100 km/h em 6–9,5 s;
 *  - travagem a fundo a direito: 0,7–1,1 g e sem desviar o rumo;
 *  - marcha-atrás de jogo: parado + travão recua devagar (também na relva),
 *    a travar a andar nunca engata;
 *  - travar a fundo a meio da curva faz a traseira escorregar (só trava atrás);
 *  - lateral em regime: 1,6–2,2 g num raio de 12 m;
 *  - direção a fundo ao teclado (degraus 30–80 km/h, com e sem gás): nunca pião;
 *  - a roda de dentro levanta nas curvas lentas e sem isso o kart não curva
 *    (o eixo rígido arrasta: pião com gás);
 *  - volta ao teclado na pista de teste e em Palmela: completa, sem bater, e
 *    travar ganha a quem vai sempre a fundo (mediana das voltas).
 */
import { Kart, KART_125, KART_ELECTRIC, KART_RENTAL, type KartParams } from '../src/physics/kart';
import { KART } from '../src/discipline/kart';
import { collideWithBarriers, type BarrierContact } from '../src/physics/collision';
import { applySlope } from '../src/physics/slope';
import { Track, type TrackQuery } from '../src/track/track';
import { KART_TESTE } from '../src/track/defs/kartTeste';
import { KART_PALMELA } from '../src/track/defs/kartPalmela';
import { KART_KIRO } from '../src/track/defs/kartKiro';
import { KART_INDOOR } from '../src/track/defs/kartIndoor';
import { KART_MONTIJO, KART_MONTIJO_INTERIOR } from '../src/track/defs/kartMontijo';
import { kartVariant } from '../src/track/tracks';
import type { TrackDef } from '../src/track/track';
import { LapTimer, type LapEvent, formatTime } from '../src/game/timing';
import { computeRacingLine, speedProfile } from '../src/track/racingLine';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';
import type { VehicleInput } from '../src/physics/vehicle';

const dt = 1 / 360;
const S = KART.surfaces.asphalt;
const P: KartParams = { ...KART_125, ...JSON.parse(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '{}') };
let failed = false;
const check = (ok: boolean, msg: string) => {
  console.log(`  ${ok ? '✓' : '✗'} ${msg}`);
  if (!ok) failed = true;
};
const kmh = (v: number) => (v * 3.6).toFixed(1);
/** ângulo entre o rumo da velocidade e o do kart (rad) */
const slipAngle = (k: Kart) => Math.atan2(-k.vx * Math.sin(k.yaw) - k.vz * Math.cos(k.yaw), k.forwardSpeed);
/** kart a andar a direito a v, embraiagem já engatada */
function rolling(v: number, noLift = false): Kart {
  // sem levantar a roda prova-se o mecanismo do eixo rígido: sem as ajudas de baixa velocidade
  // (traseira mais agarrada e controlo de tração), que escondiam o efeito
  const k = new Kart(noLift ? { ...P, lowSpeedRearGrip: undefined, tractionSlip: undefined } : P);
  k.noLift = noLift;
  k.vx = v;
  k.omega = v / P.wheelRadiusRear;
  k.clutchLocked = true;
  k.rpm = (k.omega * P.gearRatio * 60) / (2 * Math.PI);
  return k;
}

/* ---------- reta: aceleração, máxima, travagem ---------- */
{
  const k = new Kart(P);
  let t100 = -1;
  let drift = 0;
  for (let t = 0; t < 40; t += dt) {
    k.step(dt, { throttle: 1, brake: 0, steer: 0 }, S);
    if (t100 < 0 && k.speed * 3.6 >= 100) t100 = t;
    drift = Math.max(drift, Math.abs(k.yaw));
  }
  check(k.speed * 3.6 >= 120 && k.speed * 3.6 <= 128, `velocidade máxima ${kmh(k.speed)} km/h (120–128), ${k.rpm.toFixed(0)} rpm`);
  check(t100 >= 6 && t100 <= 9.5, `0–100 km/h em ${t100.toFixed(2)} s (6–9,5 s)`);
  check(drift < 1e-6, `acelera a direito (rumo ${drift.toExponential(1)} rad)`);

  const b = rolling(100 / 3.6);
  const v0 = b.speed;
  let tb = 0;
  let yaw = 0;
  while (b.speed > 0.3 && tb < 10) {
    b.step(dt, { throttle: 0, brake: 1, steer: 0 }, S);
    tb += dt;
    yaw = Math.max(yaw, Math.abs(b.yaw));
  }
  const g = v0 / tb / 9.81;
  check(g >= 0.7 && g <= 1.1, `travagem a fundo 100→0 em ${tb.toFixed(2)} s: ${g.toFixed(2)} g (0,7–1,1)`);
  check(yaw < 1e-6, `trava a direito (rumo ${yaw.toExponential(1)} rad)`);
}

/* ---------- marcha-atrás (ajuda de jogo): parado + travão → recua devagar ---------- */
{
  const run = (surface: typeof S, k = new Kart(P), secs = 3) => {
    for (let t = 0; t < secs; t += dt) k.step(dt, { throttle: 0, brake: 1, steer: 0 }, surface);
    return k;
  };
  const a = run(S);
  check(a.forwardSpeed < -0.8 * P.reverseTopSpeed && a.forwardSpeed > -1.1 * P.reverseTopSpeed && a.reversing, `parado com o travão: recua a ${kmh(-a.forwardSpeed)} km/h no asfalto (máx. ${kmh(P.reverseTopSpeed)})`);
  const g = run(KART.surfaces.grass);
  check(g.forwardSpeed < -0.5, `e sai da relva às arrecuas (${kmh(-g.forwardSpeed)} km/h)`);
  // a travar a andar não engata: só depois de parado e com o travão mantido reverseDelay
  const b = rolling(40 / 3.6);
  let stopped = -1;
  let engaged = -1;
  for (let t = 0; t < 4 && engaged < 0; t += dt) {
    b.step(dt, { throttle: 0, brake: 1, steer: 0 }, S);
    if (stopped < 0 && b.speed < 0.4) stopped = t;
    if (b.reversing) engaged = t;
  }
  check(stopped > 0 && engaged - stopped >= P.reverseDelay * 0.9, `a travar a andar só engata ${(engaged - stopped).toFixed(2)} s depois de parar (≥ ${P.reverseDelay} s)`);
}

/* ---------- travar em curva: só trava atrás, a traseira solta-se ---------- */
{
  const run = (brake: number) => {
    const k = rolling(50 / 3.6);
    for (let t = 0; t < 1.5; t += dt) k.step(dt, { throttle: 0.5, brake: 0, steer: 0.6 }, S);
    let beta = 0;
    for (let t = 0; t < 1.5 && k.speed > 2; t += dt) {
      k.step(dt, { throttle: 0, brake, steer: 0.6 }, S);
      beta = Math.max(beta, Math.abs(slipAngle(k)));
    }
    return (beta * 180) / Math.PI;
  };
  const free = run(0);
  const hard = run(1);
  check(hard > 8 && hard > 4 * free, `travar a fundo a meio da curva solta a traseira: β ${hard.toFixed(0)}° (sem travar ${free.toFixed(0)}°)`);
}

/* ---------- curva lenta: abrandar demais e voltar ao gás com a direção virada ---------- */
{
  // a 70 km/h, trava a direito até à velocidade da curva e entra com gás a fundo e a direção virada
  // (o que se faz ao teclado). Um kart real afoga e foge de frente; não dá pião.
  const spins: string[] = [];
  for (const v of [15, 20, 25, 30, 35, 40])
    for (const steer of [0.6, 1]) {
      const k = new Kart(P);
      for (let t = 0; t < 15 && k.speed < 70 / 3.6; t += dt) k.step(dt, { throttle: 1, brake: 0, steer: 0 }, S);
      for (let t = 0; t < 10 && k.speed > v / 3.6; t += dt) k.step(dt, { throttle: 0, brake: 1, steer: 0 }, S);
      for (let t = 0; t < 2.5; t += dt) {
        k.step(dt, { throttle: 1, brake: 0, steer }, S);
        if (Math.abs(slipAngle(k)) > 1 && k.speed > 1.5) {
          spins.push(`${v} km/h dir. ${steer}`);
          break;
        }
      }
    }
  // (com a brecagem toda a chegar devagar depois dos 30° de volante, o kart não perde tanta velocidade e
  // gás a fundo com o volante todo virado pode dar pião, como num kart real: aceite pelo utilizador até 3 de 12)
  check(spins.length <= 3, `curva lenta com gás a fundo e direção virada (15–40 km/h): ${spins.length ? 'pião em ' + spins.join(', ') : 'nunca pião'} (≤ 3 de 12)`);
}

/* ---------- lateral em regime (círculo de 12 m, velocidade a subir devagar) ---------- */
{
  const R = 12;
  const k = new Kart(P);
  k.reset(0, 0, 0);
  let target = 6;
  k.vx = target;
  k.omega = target / P.wheelRadiusRear;
  let best = 0;
  let lifted = false;
  let iSteer = 0;
  for (let t = 0; t < 120; t += dt) {
    target += dt * 0.15;
    const dx = k.x;
    const dz = k.z + R;
    const dist = Math.hypot(dx, dz);
    const err = dist - R;
    if (Math.abs(err) > 3) break;
    const yd = Math.atan2(dx / dist, dz / dist) + Math.max(-0.3, Math.min(0.3, err * 0.08));
    const e = Math.atan2(Math.sin(yd - k.yaw), Math.cos(yd - k.yaw));
    iSteer = Math.max(-2, Math.min(2, iSteer + e * dt * 3));
    k.step(dt, { throttle: Math.max(0, Math.min(1, (target - k.speed) * 1.5 + 0.3)), brake: 0, steer: Math.max(-1, Math.min(1, e * 6 + iSteer)) }, S);
    if (t > 3 && Math.abs(err) < 1) {
      const ay = (k.speed * k.speed) / dist;
      if (ay > best) best = ay;
      if (k.lifted) lifted = true;
    }
  }
  const g = best / 9.81;
  check(g >= 1.6 && g <= 2.2, `lateral máxima no raio de ${R} m: ${g.toFixed(2)} g (1,6–2,2) a ${kmh(Math.sqrt(best * R))} km/h${lifted ? ', roda no ar' : ''}`);
}

/* ---------- direção a fundo ao teclado; levantar a roda de dentro ---------- */
{
  const spins: string[] = [];
  const noLiftSpins: string[] = [];
  let liftedSlow = 0;
  for (const v of [30, 45, 60, 80])
    for (const thr of [0, 0.6]) {
      const run = (noLift: boolean, throttle = thr) => {
        const k = rolling(v / 3.6, noLift);
        let spun = false;
        let air = 0;
        let n = 0;
        for (let t = 0; t < 2; t += dt) {
          k.step(dt, { throttle, brake: 0, steer: 1 }, S);
          if (Math.abs(slipAngle(k)) > 1 && k.speed > 2) spun = true;
          n++;
          if (k.lifted) air++;
        }
        return { spun, air: air / n };
      };
      const a = run(false);
      if (a.spun) spins.push(`${v} km/h gás ${thr}`);
      if (v <= 45) liftedSlow = Math.max(liftedSlow, a.air);
      // (com a mudança comprida dos 125 km/h o meio gás já não chega: prova-se também a fundo)
      if (run(true).spun) noLiftSpins.push(`${v}/${thr}`);
      else if (thr > 0 && run(true, 1).spun) noLiftSpins.push(`${v}/1`);
    }
  check(spins.length === 0, `direção a fundo de 30 a 80 km/h, com e sem gás: ${spins.length ? 'pião em ' + spins.join(', ') : 'nunca pião'}`);
  check(liftedSlow > 0.5, `curva lenta a fundo: a traseira de dentro levanta (${(liftedSlow * 100).toFixed(0)}% do tempo)`);
  check(noLiftSpins.length > 0, `sem levantar a roda, o eixo rígido não deixa curvar (pião em ${noLiftSpins.join(', ') || 'nenhum'})`);
}

/* ---------- depois de travar, gás a fundo volta sempre a acelerar ---------- */
{
  // (a embraiagem centrífuga abria e fechava no mesmo subpasso, ou trocava o sentido do binário a
  // cada subpasso, e o kart ficava preso a 30–58 km/h com o gás a fundo até se levantar o pé)
  const stuck: string[] = [];
  let worst = Infinity;
  for (const surf of [S, KART.surfaces.grass])
    for (let target = 25; target <= 65; target += 2.5)
      for (const coast of [false, true]) {
        const k = rolling(90 / 3.6);
        while (k.speed * 3.6 > target) k.step(dt, { throttle: 0, brake: coast ? 0 : 1, steer: 0 }, surf);
        const v0 = k.speed;
        for (let t = 0; t < 1; t += dt) k.step(dt, { throttle: 1, brake: 0, steer: 0 }, surf);
        const gain = (k.speed - v0) * 3.6;
        worst = Math.min(worst, gain);
        if (gain < 3) stuck.push(`${target} km/h${surf === S ? '' : ' relva'}${coast ? ' (a rolar)' : ''}: +${gain.toFixed(1)}`);
      }
  check(stuck.length === 0, `depois de travar (25–65 km/h), gás a fundo acelera sempre: ${stuck.length ? 'preso em ' + stuck.join(', ') : `pior +${worst.toFixed(1)} km/h em 1 s`}`);
}

/* ---------- kart elétrico (pistas cobertas): 100 km/h, arranque mais forte ---------- */
{
  console.log('kart elétrico');
  const launch = (p: KartParams) => {
    const k = new Kart(p);
    let t50 = Infinity;
    for (let t = 0; t < 30; t += dt) {
      k.step(dt, { throttle: 1, brake: 0, steer: 0 }, S);
      if (t50 === Infinity && k.forwardSpeed * 3.6 >= 50) t50 = t;
    }
    return { t50, vmax: k.forwardSpeed * 3.6 };
  };
  const c = launch(KART_125);
  const e = launch(KART_ELECTRIC);
  check(e.vmax > 96 && e.vmax <= 100.5, `velocidade máxima do elétrico ${e.vmax.toFixed(1)} km/h (~100)`);
  check(e.t50 < c.t50 * 0.75, `0–50 km/h: elétrico ${e.t50.toFixed(2)} s, 125 ${c.t50.toFixed(2)} s (mais forte e direto)`);

  // fácil de conduzir (utilizador: no indoor o elétrico deve ser uma vantagem, não dar pião):
  // gás a fundo com o volante virado (parado, a sair de curvas lentas, a rolar) e travar a fundo em curva
  spinScenarios(KART_ELECTRIC, 'elétrico');
}

/** cenários de pião de um kart elétrico: gás a fundo virado, curvas lentas, travar em curva */
function spinScenarios(E: KartParams, label: string) {
  const spun = (k: Kart, secs: number, input: { throttle: number; brake: number; steer: number }) => {
    for (let t = 0; t < secs && k.speed > 0.5; t += dt) {
      k.step(dt, input, S);
      if (Math.abs(slipAngle(k)) > 1 && k.speed > 1.5) return true;
    }
    return false;
  };
  const rollingE = (v: number) => {
    const k = new Kart(E);
    k.vx = v;
    k.omega = v / E.wheelRadiusRear;
    k.rpm = (k.omega * E.gearRatio * 60) / (2 * Math.PI);
    return k;
  };
  const spins: string[] = [];
  for (const v of [15, 20, 25, 30, 35, 40])
    for (const steer of [0.6, 1]) {
      const k = new Kart(E);
      for (let t = 0; t < 15 && k.speed < 70 / 3.6; t += dt) k.step(dt, { throttle: 1, brake: 0, steer: 0 }, S);
      for (let t = 0; t < 10 && k.speed > v / 3.6; t += dt) k.step(dt, { throttle: 0, brake: 1, steer: 0 }, S);
      if (spun(k, 2.5, { throttle: 1, brake: 0, steer })) spins.push(`curva lenta ${v}/${steer}`);
    }
  for (const steer of [0.5, 1]) {
    const k = new Kart(E);
    k.step(dt, { throttle: 1, brake: 0, steer }, S);
    if (spun(k, 4, { throttle: 1, brake: 0, steer })) spins.push(`arranque virado ${steer}`);
  }
  for (const v of [20, 30, 45, 60, 75]) for (const thr of [0, 0.6, 1]) if (spun(rollingE(v / 3.6), 2, { throttle: thr, brake: 0, steer: 1 })) spins.push(`virado ${v}/${thr}`);
  for (const v of [40, 55, 70])
    for (const steer of [0.4, 0.7]) {
      const k = rollingE(v / 3.6);
      for (let t = 0; t < 1; t += dt) k.step(dt, { throttle: 0.5, brake: 0, steer }, S);
      if (spun(k, 2, { throttle: 0, brake: 1, steer })) spins.push(`travar em curva ${v}/${steer}`);
    }
  check(spins.length === 0, `${label} sem pião (gás a fundo virado, curvas lentas, travar em curva): ${spins.length ? spins.join(', ') : 'nunca'}`);
}

/* ---------- kart de aluguer (Montijo): ~62 km/h, arranque mais manso, sem pião ---------- */
{
  console.log('kart de aluguer');
  const k = new Kart(KART_RENTAL);
  let t50 = Infinity;
  for (let t = 0; t < 30; t += dt) {
    k.step(dt, { throttle: 1, brake: 0, steer: 0 }, S);
    if (t50 === Infinity && k.forwardSpeed * 3.6 >= 50) t50 = t;
  }
  const vmax = k.forwardSpeed * 3.6;
  check(vmax >= 60 && vmax <= 65, `velocidade máxima do aluguer ${vmax.toFixed(1)} km/h (60–65)`);
  check(t50 >= 3.3 && t50 <= 4.2, `0–50 km/h do aluguer em ${t50.toFixed(2)} s (3,3–4,2)`);
  spinScenarios(KART_RENTAL, 'aluguer');
}

/* ---------- volta ao teclado na pista de teste ---------- */
type Strategy = 'travar' | 'rails';
function keyboardLap(def: TrackDef, strategy: Strategy) {
  const track = new Track(def);
  // o kart da pista (as pistas cobertas correm com o elétrico)
  const car = new Kart(def.kart === 'electric' || def.kart === 'rental' ? { ...(def.kart === 'rental' ? KART_RENTAL : KART_ELECTRIC), ...JSON.parse(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '{}') } : P);
  const timer = new LapTimer(track);
  const sampler = new WheelSurfaceSampler(track);
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const contact: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };
  const n = track.count;
  const spacing = track.length / n;
  const line = computeRacingLine(track, 0.4);
  const profile = speedProfile(line, track.disc.rules.speedLimits());
  const L = car.params.cgToFront + car.params.cgToRear;
  const start = n - Math.round(20 / spacing);
  car.reset(line.x[start], line.z[start], track.headingAt(start));
  let idx = start;
  const input: VehicleInput = { throttle: 0, brake: 0, steer: 0 };
  const STEER_PERIOD = 0.05;
  let steerKey = 0;
  let steerAt = -1;
  const times: number[] = [];
  let hits = 0;
  let offTrack = 0;
  let lastHit = -1;
  let laps = 0;
  for (let t = 0; t < 600 && laps < 5; t += dt) {
    const u = car.forwardSpeed;
    const look = Math.round((3 + Math.max(0, u) * 0.25) / spacing);
    const li = (idx + look) % n;
    const dx = line.x[li] - car.x;
    const dz = line.z[li] - car.z;
    const fwd = dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw);
    const left = -dx * Math.sin(car.yaw) - dz * Math.cos(car.yaw);
    const kappa = (2 * left) / Math.max(fwd * fwd + left * left, 1);
    const lim = car.steerLimit(u, sampler.blended);
    const want = Math.max(-1, Math.min(1, Math.atan(kappa * L) / lim));
    // tecla premida enquanto as rodas viram menos do que o pretendido (como quem
    // olha para o kart); decide-se a cada STEER_PERIOD, como um dedo a sério
    if (t - steerAt >= STEER_PERIOD) {
      steerAt = t;
      const now = car.steer / lim;
      steerKey = Math.abs(want) < 0.08 ? 0 : Math.abs(want) > Math.abs(now) * Math.sign(want) * Math.sign(now || want) + 0.05 ? Math.sign(want) : 0;
    }
    input.steer = steerKey;
    const ahead = (idx + Math.round((1 + Math.max(0, u) * 0.3) / spacing)) % n;
    const target = profile[ahead];
    if (strategy === 'rails' || u < target - 0.3) {
      input.throttle = 1;
      input.brake = 0;
    } else if (u > target + 1) {
      input.throttle = 0;
      input.brake = 1;
    } else {
      input.throttle = 0;
      input.brake = 0;
    }
    const surface = sampler.update(car, idx);
    car.step(dt, input, surface);
    applySlope(car, track, idx, dt);
    const h = collideWithBarriers(car, track, idx, contact);
    if (timer.running && h > 1 && t - lastHit > 0.3) {
      hits++;
      if (process.env.KT_DEBUG) console.log("toque", strategy, (idx * spacing).toFixed(1), "m", h.toFixed(1), "u", u.toFixed(1), "lat", q.lateral.toFixed(2), "side", contact.side);
      lastHit = t;
    }
    track.query(car.x, car.z, idx, q);
    idx = q.index;
    if (timer.running && Math.abs(q.lateral) > track.halfWidth) offTrack += dt;
    const ev: LapEvent[] = [];
    timer.update(dt, idx, ev);
    for (const e of ev) if (e.type === 'lap') {
      laps++;
      times.push(e.time);
    }
  }
  times.sort((a, b) => a - b);
  const m = times.length;
  const median = m === 0 ? Infinity : m % 2 ? times[(m - 1) / 2] : (times[m / 2 - 1] + times[m / 2]) / 2;
  return { laps, median, best: times[0] ?? Infinity, hits: hits / Math.max(1, laps), offTrack: offTrack / Math.max(1, laps) };
}
// [pista, tempo de volta mínimo e máximo aceitável (s)]
const KEYBOARD_TRACKS: [TrackDef, number, number][] = [
  [KART_TESTE, 40, 60],
  // 1259 m sinuosos (25 curvas, ganchos de ~9,5 m de raio no eixo)
  [KART_PALMELA, 55, 90],
  // 1099 m com relevo real (10 m de desnível, rampas até ~10 %)
  [KART_KIRO, 52, 85],
  // 618 m cobertos em dois pisos (rampa de ~11 %, ponte por cima do túnel, ganchos de ~9 m)
  [KART_INDOOR, 35, 60],
  // ~860 m, metade coberta: troços paralelos a ~10 m, ganchos de ~5,3 m, duas retas de ~85 m fora
  [KART_MONTIJO, 68, 82],
  // só o interior (~650 m): ganchos de ~5 m, troços a ~10 m
  [KART_MONTIJO_INTERIOR, 45, 75],
  // o elétrico ao ar livre (o kart escolhe-se em qualquer pista): 100 km/h de máxima
  [kartVariant(KART_PALMELA, 'electric'), 60, 100],
];
for (const [def, tMin, tMax] of KEYBOARD_TRACKS.filter(([d]) => !process.env.KT_ONLY || d.id === process.env.KT_ONLY)) {
  const brake = keyboardLap(def, 'travar');
  const rails = keyboardLap(def, 'rails');
  console.log(`    ${def.name}:`);
  console.log(`    travar: ${brake.laps} voltas, mediana ${formatTime(brake.median)}, melhor ${formatTime(brake.best)}, ${brake.hits.toFixed(1)} toques/volta, ${brake.offTrack.toFixed(1)} s/volta fora do asfalto`);
  console.log(`    sempre a fundo: ${rails.laps} voltas, mediana ${formatTime(rails.median)}, ${rails.hits.toFixed(1)} toques/volta, ${rails.offTrack.toFixed(1)} s/volta fora do asfalto`);
  check(brake.laps >= 4, `volta ao teclado (${def.id}): ${brake.laps} voltas`);
  check(brake.hits === 0, `a travar não toca nas barreiras (${brake.hits.toFixed(1)} toques/volta)`);
  check(brake.median >= tMin && brake.median <= tMax, `tempo de volta ${formatTime(brake.median)} (${tMin}–${tMax} s para ${Math.round(new Track(def).length)} m)`);
  // não acabar as voltas (atolado na relva ou preso na parede de pneus) também é perder
  const gain = rails.laps < brake.laps ? Infinity : rails.median - brake.median;
  check(gain > 1, `travar ganha ${isFinite(gain) ? gain.toFixed(2) + ' s' : 'muito'} a quem vai sempre a fundo (> 1 s)`);
}

/* ---------- parede de pneus: toques leves abanam, embates fortes acabam com a volta ---------- */
function touch(kmh: number, angleDeg: number) {
  const track = new Track(KART_TESTE);
  const car = new Kart(P);
  const sampler = new WheelSurfaceSampler(track);
  const contact: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  // reta da meta, 30 m antes; barreira do lado esquerdo, para lá da escapatória
  let idx = track.count - Math.round(30 / (track.length / track.count));
  const a = (angleDeg * Math.PI) / 180;
  const yaw = track.headingAt(idx) + a;
  const lat = track.barrierHalf - 1.2;
  car.reset(track.px[idx] + track.leftX(idx) * lat, track.pz[idx] + track.leftZ(idx) * lat, yaw);
  const v = kmh / 3.6;
  car.vx = Math.cos(yaw) * v;
  car.vz = -Math.sin(yaw) * v;
  car.omega = v / P.wheelRadiusRear;
  car.clutchLocked = true;
  car.rpm = (car.omega * P.gearRatio * 60) / (2 * Math.PI);
  let hit = 0;
  let hitT = -1;
  let devMax = 0;
  let vAfter = v;
  for (let t = 0; t < 3; t += dt) {
    const dev = Math.atan2(Math.sin(car.yaw - track.headingAt(idx)), Math.cos(car.yaw - track.headingAt(idx)));
    car.step(dt, { throttle: 1, brake: 0, steer: 0 }, sampler.update(car, idx));
    const h = collideWithBarriers(car, track, idx, contact, dt);
    if (h > 0 && hitT < 0) hitT = t;
    hit = Math.max(hit, h);
    track.query(car.x, car.z, idx, q);
    idx = q.index;
    if (hitT >= 0 && t - hitT < 1.5) {
      devMax = Math.max(devMax, (Math.abs(dev) * 180) / Math.PI);
      vAfter = car.speed;
    }
  }
  return { hit, devMax, vLoss: 1 - vAfter / v };
}
{
  const fails: string[] = [];
  const rows: string[] = [];
  for (const v of [30, 60, 90]) {
    const cells = [5, 10, 20, 35].map((ang) => {
      const r = touch(v, ang);
      if (r.hit < 3 && r.devMax > 45) fails.push(`${v} km/h a ${ang}°: toque de ${r.hit.toFixed(1)} m/s desviou ${r.devMax.toFixed(0)}°`);
      return `${(r.devMax > 90 ? 'PIÃO' : r.devMax.toFixed(0) + '°').padStart(4)} −${(r.vLoss * 100).toFixed(0)}% ${r.hit.toFixed(1)}`;
    });
    rows.push(`    ${String(v).padStart(2)} km/h  ${cells.join('   ')}`);
  }
  console.log('    parede de pneus (rumo máx, velocidade perdida, impacto m/s) a 5/10/20/35°:');
  rows.forEach((r) => console.log(r));
  check(fails.length === 0, fails.length ? fails.join('; ') : 'toques leves na parede de pneus não fazem pião');
  const big = touch(90, 35);
  check(big.vLoss > 0.2, `embate forte (90 km/h a 35°) tira ${(big.vLoss * 100).toFixed(0)}% da velocidade (> 20%: a parede absorve a componente normal)`);
}

/* ---------- margem de asfalto (Montijo): piso igual ao da pista e barreira no sítio certo ---------- */
{
  const track = new Track(KART_MONTIJO);
  const hw = track.halfWidth;
  const step = track.length / track.count;
  const at = (m: number) => Math.round(m / step) % track.count;
  // reta de fora (junto à fachada, ~255 m) e reta da meta (dentro, 10 m depois da meta)
  const out = at(255);
  const inn = at(10);
  const same = track.surfaceAtLateral(out, hw + 0.6) === track.surfaceAtLateral(out, 0) && track.surfaceAtLateral(inn, -(hw + 0.4)) === track.surfaceAtLateral(inn, 0);
  check(same, 'a margem é do mesmo asfalto que a pista (dentro e fora)');
  const bOut = Math.max(track.barrierAt(out, 1), track.barrierAt(out, -1)) - hw;
  const bIn = Math.min(track.barrierAt(inn, 1), track.barrierAt(inn, -1)) - hw;
  check(bOut > 2.0 && bOut < 2.25, `margem de fora com ${bOut.toFixed(2)} m até à barreira (2,2 m pedidos)`);
  check(bIn > 0.5 && bIn < 1.25, `margem de dentro com ${bIn.toFixed(2)} m até à barreira (1,2 m pedidos, menos entre troços)`);
  check(track.marginPaintAt(inn, 1) === 'cyan' && track.marginPaintAt(out, 1) === 'apron', 'pintura: ciano dentro, corretor pintado fora');

  // roda na margem não abranda: a 60 km/h, 2 s a direito com as rodas de um lado na margem
  const coast = (lat: number) => {
    const car = new Kart(P);
    const sampler = new WheelSurfaceSampler(track);
    const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
    let idx = out;
    const yaw = track.headingAt(idx);
    car.reset(track.px[idx] + track.leftX(idx) * lat, track.pz[idx] + track.leftZ(idx) * lat, yaw);
    const v = 60 / 3.6;
    car.vx = Math.cos(yaw) * v;
    car.vz = -Math.sin(yaw) * v;
    car.omega = v / P.wheelRadiusRear;
    car.clutchLocked = true;
    car.rpm = (car.omega * P.gearRatio * 60) / (2 * Math.PI);
    for (let t = 0; t < 2; t += dt) {
      car.step(dt, { throttle: 1, brake: 0, steer: 0 }, sampler.update(car, idx));
      track.query(car.x, car.z, idx, q);
      idx = q.index;
    }
    return car.speed;
  };
  const vMid = coast(0);
  const vMargin = coast(hw + 0.2);
  check(Math.abs(vMargin - vMid) / vMid < 0.01, `roda na margem não abranda (${kmh(vMargin)} vs ${kmh(vMid)} km/h no meio)`);

  // a barreira bate onde está: a 40 km/h, 15° para fora, o toque dá-se na barreira e não antes
  {
    const car = new Kart(P);
    const sampler = new WheelSurfaceSampler(track);
    const contact: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };
    const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
    let idx = out;
    const side = track.barrierAt(out, 1) > track.barrierAt(out, -1) ? 1 : -1;
    const yaw = track.headingAt(idx) + side * (15 * Math.PI) / 180;
    car.reset(track.px[idx], track.pz[idx], yaw);
    const v = 40 / 3.6;
    car.vx = Math.cos(yaw) * v;
    car.vz = -Math.sin(yaw) * v;
    car.omega = v / P.wheelRadiusRear;
    let latHit = NaN;
    for (let t = 0; t < 3 && isNaN(latHit); t += dt) {
      car.step(dt, { throttle: 0.5, brake: 0, steer: 0 }, sampler.update(car, idx));
      const h = collideWithBarriers(car, track, idx, contact, dt);
      track.query(car.x, car.z, idx, q);
      idx = q.index;
      if (h > 0) latHit = Math.abs(q.lateral);
    }
    const b = track.barrierAt(idx, side);
    check(latHit > b - 1.0 && latHit < b + 0.2, `a barreira bate para lá da margem (toque a ${latHit.toFixed(2)} m do eixo, barreira a ${b.toFixed(2)} m)`);
  }
}

if (failed) {
  console.log('✗ kart com problemas');
  process.exit(1);
}
console.log('✓ kart OK');
