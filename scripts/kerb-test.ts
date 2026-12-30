/**
 * Corretores: o salto do chassis e o que custam (physics/kerbRide.ts).
 *
 * O kart anda "em carris" por cima de cada corretor da pista (as rodas de dentro em
 * cima dele, a velocidade constante), com as alturas lidas como no jogo
 * (WheelSurfaceSampler + kerbProfile). Verifica que:
 *  - o chassis sobe uns milímetros a ~1–2 cm (um salto pequeno, não um voo)
 *  - nada fica NaN e a atitude volta a zero depois do corretor
 *  - cada passagem custa pouca velocidade (< 1%: os pilotos usam-nos a cada volta)
 *  - a aderência das rodas não cai abaixo de 60%
 *
 *   npx tsx scripts/kerb-test.ts [--track=<id>]
 */
import { KART_KERB_RIDE, KerbRide, RC_KERB_RIDE } from '../src/physics/kerbRide';
import { Track } from '../src/track/track';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';
import { trackById } from '../src/track/tracks';

const arg = process.argv.find((a) => a.startsWith('--track='));
const ids = arg ? [arg.slice(8)] : ['kart-palmela', 'quinta-do-pó-2'];
const DT = 1 / 360;
let ok = true;
const fail = (m: string) => {
  ok = false;
  console.log('  ✗ ' + m);
};

for (const id of ids) {
  const def = trackById(id);
  if (!def) {
    fail(`pista ${id} não existe`);
    continue;
  }
  const track = new Track(def);
  const kart = track.disc.id === 'kart';
  const car = track.disc.createVehicle();
  const sampler = new WheelSurfaceSampler(track);
  const ride = new KerbRide(kart ? KART_KERB_RIDE : RC_KERB_RIDE);
  const v0 = kart ? 18 : 9;
  const n = track.count;
  const ds = track.length / n;
  // as rodas de dentro ficam a meio do corretor
  const w = track.disc.track.kerbWidth;
  const halfTrack = Math.abs(car.wheelY[2]);
  let maxHeave = 0;
  let worstLoss = 0;
  let minGrip = 1;
  let passes = 0;
  for (const k of track.kerbs) {
    const len = (((k.to - k.from) % n) + n) % n;
    if (len * ds < 2) continue;
    passes++;
    const lat = k.side * (track.halfWidth - w * 0.5 - halfTrack);
    ride.reset();
    car.reset(0, 0, 0);
    let loss = 1;
    // a seguir pode vir logo outro corretor (chicane): aí não se espera que a atitude assente
    let kerbAfter = false;
    // de 3 m antes a 3 m depois do corretor
    const s0 = k.from * ds - 3;
    const s1 = s0 + len * ds + 6;
    for (let s = s0; s < s1; s += v0 * DT) {
      const u = (((s / ds) % n) + n) % n;
      // interpolado entre amostras: sem saltos de rumo de amostra para amostra
      const i = Math.floor(u);
      const j = (i + 1) % n;
      const f = u - i;
      const mix = (a: number, b: number) => a + (b - a) * f;
      const tx = mix(track.tx[i], track.tx[j]);
      const tz = mix(track.tz[i], track.tz[j]);
      const tl = Math.hypot(tx, tz);
      car.x = mix(track.px[i], track.px[j]) + mix(track.leftX(i), track.leftX(j)) * lat;
      car.z = mix(track.pz[i], track.pz[j]) + mix(track.leftZ(i), track.leftZ(j)) * lat;
      car.yaw = Math.atan2(-tz, tx);
      car.vx = (tx / tl) * v0;
      car.vz = (tz / tl) * v0;
      sampler.update(car, i, ride.gripScale);
      ride.step(DT, car, sampler.heights);
      loss *= Math.hypot(car.vx, car.vz) / v0;
      if (s > s1 - 3 && sampler.heights.some((h) => h > 0)) kerbAfter = true;
      maxHeave = Math.max(maxHeave, ride.heave);
      minGrip = Math.min(minGrip, ...ride.gripScale);
      if (!Number.isFinite(ride.heave + ride.roll + ride.pitch)) {
        fail(`${id}: atitude NaN no corretor ${k.from}`);
        break;
      }
    }
    worstLoss = Math.max(worstLoss, 1 - loss);
    if (!kerbAfter && (Math.abs(ride.heave) > 1e-3 || Math.abs(ride.roll) > 2e-3)) fail(`${id}: a atitude não voltou a zero depois do corretor ${k.from} (${(ride.heave * 1000).toFixed(1)} mm, ${(ride.roll * 57.3).toFixed(2)}°)`);
  }
  const H = track.disc.track.kerbHeight;
  console.log(`${id}: ${passes} corretores · salto máx. ${(maxHeave * 1000).toFixed(1)} mm (corretor ${(H * 1000).toFixed(0)} mm) · maior perda ${(worstLoss * 100).toFixed(2)}% · aderência mín. ${(minGrip * 100).toFixed(0)}%`);
  if (passes === 0) continue;
  if (maxHeave < H * 0.15 || maxHeave > H * 1.2) fail(`${id}: salto fora do esperado`);
  if (worstLoss > 0.01) fail(`${id}: passar no corretor custa demasiado`);
  if (minGrip < 0.6 - 1e-6) fail(`${id}: aderência cai demasiado`);
}
console.log(ok ? '✓ corretores OK' : '✗ corretores com problemas');
if (!ok) process.exit(1);
