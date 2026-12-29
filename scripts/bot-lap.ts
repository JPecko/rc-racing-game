/**
 * Piloto automático dá voltas à pista sem gráficos, para validar física,
 * colisões, pisos e cronometragem.
 *
 *   npm run bot-lap                       # trajetória ideal, limites por omissão
 *   npm run bot-lap -- --line=center      # segue o eixo da pista
 *   npm run bot-lap -- --lat=8 --brake=9  # aceleração lateral / travagem (m/s²)
 *   npm run bot-lap -- --no-brake         # nunca trava: só levanta o pé, mais cedo
 *   npm run bot-lap -- --track=<id>       # outra pista (ids em src/track/tracks.ts)
 *   npm run bot-lap -- --track-file=x.rcpista.json  # pista do editor
 *   npm run bot-lap -- --grip             # perfil de velocidade conforme o grip de cada piso
 *
 * A velocidade alvo vem de um perfil (passagens para trás e para a frente
 * sobre a curvatura, com limites de aceleração e travagem), por isso o bot
 * trava a sério antes das curvas — e mede quanto tempo da volta é travagem.
 */
import { BUGGY_1_10, Car, type CarInput } from '../src/physics/car';
import { collideWithBarriers } from '../src/physics/collision';
import { applySlope } from '../src/physics/slope';
import { SURFACES } from '../src/physics/surfaces';
import { Track, type TrackQuery } from '../src/track/track';
import { trackFromArgs } from './trackArg';
import { LapTimer, type LapEvent, formatTime } from '../src/game/timing';
import { computeRacingLine, lineFromOffset, speedProfile } from '../src/track/racingLine';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'] as [string, string];
  }),
);
const latAccel = Number(args.get('lat') ?? 9.5);
const noBrake = args.has('no-brake');
// sem travão só se abranda por resistência ao rolamento e arrasto (~0,8 m/s²)
const brakeDecel = noBrake ? 0.8 : Number(args.get('brake') ?? 8);
const useCenter = args.get('line') === 'center';
const quiet = args.has('quiet');
const gripAware = args.has('grip');

const dt = 1 / 360;
const p = BUGGY_1_10;
const track = new Track(trackFromArgs());
const car = new Car(p);
const timer = new LapTimer(track);
const sampler = new WheelSurfaceSampler(track);
const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
const n = track.count;
const spacing = track.length / n;

const line = useCenter ? lineFromOffset(track, new Float64Array(n)) : computeRacingLine(track, 0.4);
// --grip: menos grip (relva, terra solta) conta como curva mais apertada (referência: terra batida)
const profileLine = gripAware ? { ...line, curvature: line.curvature.map((k, i) => k / Math.min(1.2, track.surfaceAt(i).grip / SURFACES.clay.grip)) } : line;
const profile = speedProfile(profileLine, {
  latAccel,
  brakeDecel,
  // motor (força decrescente com a velocidade) menos arrasto, limitado pelo grip
  accel: (v) => Math.min(9, ((p.motorForce * Math.max(0, 1 - v / p.topSpeed)) - p.dragCoef * v * v) / p.mass),
  topSpeed: p.topSpeed * 0.95,
});

// zonas de travagem previstas pelo perfil (desaceleração > 3 m/s², juntando troços a < 3 m)
if (!noBrake && !quiet) {
  const spans: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const decel = (profile[i] * profile[i] - profile[j] * profile[j]) / (2 * line.ds[i]);
    if (decel <= 3) continue;
    const last = spans[spans.length - 1];
    if (last && track.dist[i] - track.dist[last[1]] < 3) last[1] = j;
    else spans.push([i, j]);
  }
  const zones = spans
    .filter(([a, b]) => track.dist[b] - track.dist[a] >= 2)
    .map(([a, b]) => `${track.dist[a].toFixed(0)} m: ${(profile[a] * 3.6).toFixed(0)}→${(profile[b] * 3.6).toFixed(0)} km/h em ${(track.dist[b] - track.dist[a]).toFixed(1)} m`);
  console.log(`  zonas de travagem previstas: ${zones.join(' · ')}`);
}

const start = n - Math.round(6 / spacing);
car.reset(line.x[start], line.z[start], track.headingAt(start));
let idx = start;
let hits = 0;
let maxHit = 0;
const input: CarInput = { throttle: 0, brake: 0, steer: 0 };

// estatísticas por volta
let brakeTime = 0;
let liftTime = 0;
let lapMax = 0;
let lapMin = Infinity;
const kerbTime = { t: 0 };
const results: { time: number; brake: number; lift: number; vmax: number; vmin: number; kerb: number }[] = [];

let laps = 0;
for (let t = 0; t < 160 * Math.max(1, track.length / 191) && laps < 4; t += dt) {
  const u = car.forwardSpeed;

  // direção: "pure pursuit" sobre a trajetória
  const look = Math.round((0.9 + u * 0.12) / spacing);
  const li = (idx + look) % n;
  const dx = line.x[li] - car.x;
  const dz = line.z[li] - car.z;
  const fwd = dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw);
  const left = -dx * Math.sin(car.yaw) - dz * Math.cos(car.yaw);
  const ld2 = fwd * fwd + left * left;
  const kappa = (2 * left) / Math.max(ld2, 0.25);
  const delta = Math.atan(kappa * (p.cgToFront + p.cgToRear)) * 1.4;
  const steerMax = car.steerLimit(u, sampler.blended);
  input.steer = Math.max(-1, Math.min(1, delta / steerMax));

  // velocidade: alvo um pouco à frente (compensa o atraso do acelerador/travão)
  const ahead = (idx + Math.round((0.25 + u * 0.12) / spacing)) % n;
  const target = profile[ahead];
  const err = target - u;
  if (err >= 0) {
    input.throttle = Math.min(1, err * 1.5 + 0.35);
    input.brake = 0;
  } else if (!noBrake && err < -0.4) {
    input.throttle = 0;
    input.brake = Math.min(1, -err * 0.8);
  } else {
    input.throttle = 0;
    input.brake = 0;
  }

  const surface = sampler.update(car, idx);
  car.step(dt, input, surface);
  // rampas (pistas com ponte): nada numa pista plana
  applySlope(car, track, idx, dt);
  const h = collideWithBarriers(car, track, idx);
  if (h > 0.2) {
    hits++;
    maxHit = Math.max(maxHit, h);
  }
  track.query(car.x, car.z, idx, q);
  if (Math.abs(q.lateral) > track.halfWidth) {
    console.log(`  ✗ carro fora da pista em t=${t.toFixed(2)}`);
    process.exit(1);
  }
  idx = q.index;

  if (timer.running) {
    if (car.brake > 0.05 && u > 0.6) brakeTime += dt;
    else if (car.throttle < 0.05) liftTime += dt;
    lapMax = Math.max(lapMax, u);
    lapMin = Math.min(lapMin, u);
    if (sampler.wheels.some((s) => s.id === 'kerb')) kerbTime.t += dt;
  }

  const ev: LapEvent[] = [];
  timer.update(dt, idx, ev);
  for (const e of ev) {
    if (e.type === 'lap') {
      laps++;
      results.push({ time: e.time, brake: brakeTime, lift: liftTime, vmax: lapMax, vmin: lapMin, kerb: kerbTime.t });
      if (!quiet) {
        console.log(
          `  volta ${laps}: ${formatTime(e.time)} ${e.valid ? '' : '(inválida)'} setores ${e.sectors.map((s) => s.toFixed(2)).join(' / ')}` +
            ` | travar ${((brakeTime / e.time) * 100).toFixed(0)}%, sem gás ${((liftTime / e.time) * 100).toFixed(0)}%` +
            ` | ${(lapMin * 3.6).toFixed(0)}–${(lapMax * 3.6).toFixed(0)} km/h | corretor ${kerbTime.t.toFixed(1)} s`,
        );
      }
    }
    if (e.type === 'lap' || e.type === 'start') {
      brakeTime = liftTime = kerbTime.t = 0;
      lapMax = 0;
      lapMin = Infinity;
      if (e.type === 'start' && !quiet) console.log(`  cronómetro arrancou em t=${t.toFixed(2)}`);
    }
  }
}

console.log(`  trajetória: ${useCenter ? 'eixo' : 'ideal'} (${line.length.toFixed(1)} m), lat ${latAccel} m/s², travagem ${noBrake ? 'desligada (só levantar)' : brakeDecel + ' m/s²'}`);
if (results.length) {
  const best = results.reduce((a, b) => (b.time < a.time ? b : a));
  console.log(`  melhor volta ${formatTime(best.time)}, a travar ${((best.brake / best.time) * 100).toFixed(1)}% do tempo`);
}
console.log(`  toques na barreira: ${hits} passos, impacto máx ${maxHit.toFixed(2)} m/s`);
if (laps < 3) {
  console.log('  ✗ não completou voltas');
  process.exit(1);
}
