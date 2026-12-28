/**
 * Toques na barreira: um toque leve deve apenas "abanar" o carro; só impactos
 * fortes (rápidos e com ângulo) devem acabar em pião.
 *
 *   npm run barrier-touch-test
 *
 * O carro segue na reta da meta a meio acelerador, sem tocar na direção, e entra
 * na barreira esquerda com um certo ângulo. Mede-se:
 *  - a "pancada" de guinada: a rotação que a própria colisão dá ao carro (soma das
 *    variações de guinada nos passos de contacto, nos primeiros 0.15 s); num raspão
 *    é sobretudo o carro a endireitar-se ao longo da barreira
 *  - se acaba em pião: rumo a mais de 90° do da pista no segundo e meio seguinte
 */
import { BUGGY_1_10, Car, type CarParams } from '../src/physics/car';
import { collideWithBarriers, type BarrierContact } from '../src/physics/collision';
import { Track, type TrackQuery } from '../src/track/track';
import { SAMPLE_TRACK } from '../src/track/tracks';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';

const dt = 1 / 360;
const DEG = 180 / Math.PI;
const track = new Track(SAMPLE_TRACK);

export interface TouchResult {
  hit: number; // velocidade normal de impacto (m/s)
  kick: number; // rad/s de guinada dada pela colisão
  devMax: number; // ° de desvio máximo do rumo em relação à pista, depois do toque
  vLoss: number; // km/h perdidos
}

export function touch(kmh: number, angleDeg: number, params: CarParams = BUGGY_1_10): TouchResult {
  const car = new Car(params);
  const sampler = new WheelSurfaceSampler(track);
  const contact: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  // reta da meta: amostra ~ -6 m antes da meta, a andar para +x; barreira esquerda = -z
  let idx = track.count - Math.round(8 / (track.length / track.count));
  const a = (angleDeg * Math.PI) / 180;
  const yaw = track.headingAt(idx) + a; // + = rodado para a esquerda (para a barreira)
  // começa a 0.6 m da barreira, para o impacto ser logo
  const lat = track.halfWidth - 0.6;
  const lx = track.leftX(idx);
  const lz = track.leftZ(idx);
  car.reset(track.px[idx] + lx * lat, track.pz[idx] + lz * lat, yaw);
  const v = kmh / 3.6;
  car.vx = Math.cos(yaw) * v;
  car.vz = -Math.sin(yaw) * v;
  car.throttle = 0.5;
  let hit = 0;
  let hitT = -1;
  let kick = 0;
  let devMax = 0;
  let vAfter = v;
  for (let t = 0; t < 3; t += dt) {
    const dev = Math.atan2(Math.sin(car.yaw - track.headingAt(idx)), Math.cos(car.yaw - track.headingAt(idx)));
    const s = sampler.update(car, idx);
    car.step(dt, { throttle: 0.5, brake: 0, steer: 0 }, s);
    const r0 = car.yawRate;
    const h = collideWithBarriers(car, track, idx, contact, dt);
    if (h > 0 && hitT < 0) hitT = t;
    if (hitT >= 0 && t - hitT < 0.15) kick += car.yawRate - r0;
    hit = Math.max(hit, h);
    track.query(car.x, car.z, idx, q);
    idx = q.index;
    if (hitT >= 0 && t - hitT < 1.5) {
      devMax = Math.max(devMax, Math.abs(dev) * DEG);
      vAfter = car.speed;
    }
  }
  return { hit, kick: Math.abs(kick), devMax, vLoss: (v - vAfter) * 3.6 };
}

const isMain = process.argv[1]?.includes('barrier-touch-test');
if (isMain) {
  const params: CarParams = { ...BUGGY_1_10, ...JSON.parse(process.argv[2] ?? '{}') };
  const angles = [5, 10, 20, 35];
  console.log(`pancada de guinada (rad/s) · rumo máx (°) · impacto (m/s); entrada a ${angles.join('/')}°, sem corrigir a direção`);
  const fails: string[] = [];
  for (const kmh of [10, 20, 30, 45]) {
    const cells = angles.map((ang) => {
      const r = touch(kmh, ang, params);
      // toque leve (impacto < 2.5 m/s): o carro endireita-se ao longo da barreira e
      // abana, mas o rumo nunca se afasta mais de 45° do da pista (nada de pião)
      if (r.hit < 2.5 && r.devMax > 45)
        fails.push(`${kmh} km/h a ${ang}°: toque de ${r.hit.toFixed(1)} m/s desviou o rumo ${r.devMax.toFixed(0)}°`);
      return `${r.kick.toFixed(1).padStart(4)} · ${(r.devMax > 90 ? 'PIÃO' : r.devMax.toFixed(0) + '°').padStart(4)} · ${r.hit.toFixed(1)}`;
    });
    console.log(`  ${String(kmh).padStart(2)} km/h  ${cells.join('   ')}`);
  }
  // um embate forte tem de desestabilizar a sério
  const big = touch(45, 35, params);
  if (big.devMax < 60) fails.push(`embate forte (45 km/h a 35°) quase não desestabiliza: rumo ${big.devMax.toFixed(0)}°`);
  if (fails.length) {
    fails.forEach((f) => console.log(`  ✗ ${f}`));
    process.exit(1);
  }
  console.log('  ✓ toques leves só abanam o carro; embates fortes fazem-no rodar');
}
