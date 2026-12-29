/**
 * Piloto "de teclado": comandos tudo ou nada (como um jogador com setas), para
 * comparar estratégias na pista real. A pergunta: compensa bater nas barreiras?
 *
 *   npm run keyboard-lap
 *   npm run keyboard-lap -- --track=<id>   # outra pista
 *   npm run keyboard-lap -- --track-file=x.rcpista.json  # pista do editor
 *   npm run keyboard-lap -- --lat=5        # perfil mais lento (relva: o piloto de teclado escorrega muito)
 *
 * Estratégias (todas seguem a mesma trajetória ideal, com a direção a 0/100%):
 *  - travar:   perfil de velocidade, trava a fundo antes das curvas
 *  - levantar: nunca trava, só levanta o pé
 *  - rails:    acelerador sempre a fundo; as barreiras é que abrandam e viram o carro
 *
 * Objetivo: travar tem de ser claramente mais rápido do que usar os rails
 * (> 1 s na mediana das voltas; a melhor volta é instável, ver `median`).
 */
import { BUGGY_1_10, Car, type CarInput, type CarParams } from '../src/physics/car';
import { applySlope } from '../src/physics/slope';
import { collideWithBarriers, type BarrierContact } from '../src/physics/collision';
import { Track, type TrackQuery } from '../src/track/track';
import { trackFromArgs } from './trackArg';
import { LapTimer, type LapEvent, formatTime } from '../src/game/timing';
import { computeRacingLine, speedProfile } from '../src/track/racingLine';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';

export type Strategy = 'travar' | 'levantar' | 'rails';

export interface KeyboardLapResult {
  best: number;
  /**
   * mediana das voltas válidas: o critério do teste. A melhor volta é instável
   * (a simulação é caótica: uma diferença de 1e-9 na massa, ou de arredondamento
   * entre máquinas, chega para "levantar" ter uma volta de sorte)
   */
  median: number;
  laps: number;
  hits: number; // impactos > 1 m/s por volta
  hardHits: number; // impactos > 4 m/s por volta
  resets: number; // vezes que ficou preso e teve de recuar
}

const dt = 1 / 360;
const STEER_PERIOD = 0.12;
const LAPS = Number(process.env.LAPS ?? 6);

export function keyboardLap(strategy: Strategy, params: CarParams = BUGGY_1_10, latAccel = 8): KeyboardLapResult {
  const track = new Track(trackFromArgs());
  const car = new Car(params);
  const timer = new LapTimer(track);
  const sampler = new WheelSurfaceSampler(track);
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const contact: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };
  const n = track.count;
  const spacing = track.length / n;
  const line = computeRacingLine(track, 0.4);
  const p = params;
  const profile = speedProfile(line, {
    latAccel,
    brakeDecel: 8,
    accel: (v) => Math.min(9, (p.motorForce * Math.max(0, 1 - v / p.topSpeed) - p.dragCoef * v * v) / p.mass),
    topSpeed: p.topSpeed * 0.95,
  });
  const start = n - Math.round(6 / spacing);
  car.reset(line.x[start], line.z[start], track.headingAt(start));
  let idx = start;
  const input: CarInput = { throttle: 0, brake: 0, steer: 0 };
  let steerKey = 0;
  let laps = 0;
  let best = Infinity;
  const times: number[] = [];
  let hits = 0;
  let hardHits = 0;
  let resets = 0;
  let stuck = 0;
  let recover = 0;
  let recoverSteer = 0;
  let lastHit = -1;

  for (let t = 0; t < 300 && laps < LAPS; t += dt) {
    const u = car.forwardSpeed;
    // direção: pure pursuit → tecla esquerda/direita com histerese (tudo ou nada)
    const look = Math.round((0.9 + Math.max(0, u) * 0.12) / spacing);
    const li = (idx + look) % n;
    const dx = line.x[li] - car.x;
    const dz = line.z[li] - car.z;
    const fwd = dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw);
    const left = -dx * Math.sin(car.yaw) - dz * Math.cos(car.yaw);
    const kappa = (2 * left) / Math.max(fwd * fwd + left * left, 0.25);
    const want = Math.atan(kappa * (p.cgToFront + p.cgToRear)) / car.steerLimit(u, sampler.blended);
    // toques na tecla: a fração do tempo com a tecla premida segue a direção pretendida
    // (ciclos de 0.12 s, como um jogador a "picar" a direção)
    const phase = (t % STEER_PERIOD) / STEER_PERIOD;
    if (phase < dt / STEER_PERIOD) steerKey = Math.abs(want) > 0.12 ? Math.sign(want) : 0;
    input.steer = steerKey !== 0 && phase < Math.min(1, Math.abs(want)) ? steerKey : 0;

    // pedais: tudo ou nada
    const ahead = (idx + Math.round((0.25 + Math.max(0, u) * 0.12) / spacing)) % n;
    const target = profile[ahead];
    if (strategy === 'rails') {
      input.throttle = 1;
      input.brake = 0;
    } else if (u < target - 0.2) {
      input.throttle = 1;
      input.brake = 0;
    } else if (strategy === 'travar' && u > target + 0.6) {
      input.throttle = 0;
      input.brake = 1;
    } else {
      input.throttle = 0;
      input.brake = 0;
    }
    // preso contra a barreira: marcha-atrás uns instantes a virar para o lado
    // contrário, como um jogador faria (sem repor o carro, que anularia a volta)
    if (recover > 0) {
      recover -= dt;
      input.throttle = 0;
      input.brake = 1;
      input.steer = -recoverSteer;
    } else {
      if (car.speed < 0.4 && timer.running) stuck += dt;
      else stuck = 0;
      if (stuck > 0.5) {
        recover = 0.6;
        recoverSteer = steerKey || 1;
        resets++;
        stuck = 0;
      }
    }
    const surface = sampler.update(car, idx);
    car.step(dt, input, surface);
    // rampas (pistas com ponte): nada numa pista plana
    applySlope(car, track, idx, dt);
    const h = collideWithBarriers(car, track, idx, contact);
    if (timer.running && h > 1 && t - lastHit > 0.3) {
      hits++;
      if (h > 4) hardHits++;
      lastHit = t;
    }
    track.query(car.x, car.z, idx, q);
    idx = q.index;
    const ev: LapEvent[] = [];
    timer.update(dt, idx, ev);
    for (const e of ev) {
      if (e.type === 'lap') {
        laps++;
        if (e.valid) {
          best = Math.min(best, e.time);
          times.push(e.time);
        }
      }
    }
  }
  const per = Math.max(1, laps);
  times.sort((a, b) => a - b);
  const m = times.length;
  const median = m === 0 ? Infinity : m % 2 ? times[(m - 1) / 2] : (times[m / 2 - 1] + times[m / 2]) / 2;
  return { best, median, laps, hits: hits / per, hardHits: hardHits / per, resets };
}

const isMain = process.argv[1]?.includes('keyboard-lap');
if (isMain) {
  const params: CarParams = { ...BUGGY_1_10, ...JSON.parse(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '{}') };
  // --lat=<m/s²>: aceleração lateral do perfil (pistas de pouco grip, como a relva)
  const lat = Number(process.argv.find((a) => a.startsWith('--lat='))?.slice('--lat='.length) ?? 8);
  const res = (['travar', 'levantar', 'rails'] as const).map((s) => {
    const r = keyboardLap(s, params, lat);
    console.log(
      `  ${s.padEnd(9)} mediana ${formatTime(r.median)}  melhor ${formatTime(r.best)}  (${r.laps} voltas, ${r.hits.toFixed(1)} toques/volta, ${r.hardHits.toFixed(1)} fortes, ${r.resets} vezes preso)`,
    );
    return r;
  });
  const [brake, lift, rails] = res;
  const gainRails = rails.median - brake.median;
  const gainLift = lift.median - brake.median;
  console.log(
    `  travar ganha ${isFinite(gainLift) ? gainLift.toFixed(2) + ' s' : 'muito'} a quem nunca trava e ${isFinite(gainRails) ? gainRails.toFixed(2) + ' s' : 'muito'} a quem usa os rails`,
  );
  if (!(gainLift > 1.0) || !(gainRails > 1.0)) {
    console.log('  ✗ bater nas barreiras compensa (ou quase): travar tem de ganhar por > 1 s (mediana das voltas)');
    process.exit(1);
  }
  console.log('  ✓ bater nas barreiras não compensa');
}
