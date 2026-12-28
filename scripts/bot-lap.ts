/**
 * Um piloto automático simples dá voltas à pista sem gráficos, para validar
 * física, colisões e cronometragem.  npm run bot-lap
 */
import { BUGGY_1_10, Car, type CarInput } from '../src/physics/car';
import { collideWithBarriers } from '../src/physics/collision';
import { Track, type TrackQuery } from '../src/track/track';
import { SAMPLE_TRACK } from '../src/track/tracks';
import { LapTimer, type LapEvent, formatTime } from '../src/game/timing';

const dt = 1 / 360;
const track = new Track(SAMPLE_TRACK);
const car = new Car(BUGGY_1_10);
const timer = new LapTimer(track);
const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
const n = track.count;
const spacing = track.length / n;

const start = n - Math.round(6 / spacing);
car.reset(track.px[start], track.pz[start], track.headingAt(start));
let idx = start;
let hits = 0;
let maxHit = 0;
const input: CarInput = { throttle: 0, brake: 0, steer: 0 };
const latAccel = Number(process.argv[2] ?? 7);

function curvatureAhead(i: number, from: number, to: number): number {
  let maxK = 0;
  for (let d = from; d < to; d += 1) {
    const a = (i + Math.round(d / spacing)) % n;
    const b = (a + 5) % n;
    const ang = Math.abs(Math.atan2(track.tx[a] * track.tz[b] - track.tz[a] * track.tx[b], track.tx[a] * track.tx[b] + track.tz[a] * track.tz[b]));
    maxK = Math.max(maxK, ang / (5 * spacing));
  }
  return maxK;
}

let laps = 0;
for (let t = 0; t < 120 && laps < 4; t += dt) {
  // condução: pure pursuit + velocidade alvo pela curvatura
  const u = car.forwardSpeed;
  const look = Math.round((1.2 + u * 0.18) / spacing);
  const li = (idx + look) % n;
  const dx = track.px[li] - car.x;
  const dz = track.pz[li] - car.z;
  const fwd = dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw);
  const left = -dx * Math.sin(car.yaw) - dz * Math.cos(car.yaw);
  const ang = Math.atan2(left, fwd);
  input.steer = Math.max(-1, Math.min(1, ang * 3));
  const k = curvatureAhead(idx, 0, 3 + u * 0.6);
  const target = Math.min(20, Math.sqrt(latAccel / Math.max(k, 1e-3)));
  input.throttle = u < target ? 1 : 0;
  input.brake = u > target + 1.5 ? 1 : 0;

  car.step(dt, input, track.surfaceAt(idx));
  const h = collideWithBarriers(car, track, idx);
  if (h > 0.2) {
    hits++;
    maxHit = Math.max(maxHit, h);
  }
  track.query(car.x, car.z, idx, q);
  if (Math.abs(q.lateral) > track.halfWidth + 1) {
    console.log(`  ✗ carro fora da pista em t=${t.toFixed(2)}`);
    process.exit(1);
  }
  idx = q.index;
  const ev: LapEvent[] = [];
  timer.update(dt, idx, ev);
  for (const e of ev) {
    if (e.type === 'lap') {
      laps++;
      console.log(`  volta ${laps}: ${formatTime(e.time)} ${e.valid ? '' : '(inválida)'} setores ${e.sectors.map((s) => s.toFixed(2)).join(' / ')}`);
    } else if (e.type === 'start') console.log(`  cronómetro arrancou em t=${t.toFixed(2)}`);
  }
}
console.log(`  toques na barreira: ${hits} passos, impacto máx ${maxHit.toFixed(2)} m/s`);
if (laps < 3) {
  console.log('  ✗ não completou voltas');
  process.exit(1);
}
