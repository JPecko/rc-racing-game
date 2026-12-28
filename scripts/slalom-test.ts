/**
 * Teste de mudança rápida de direção (esquerda → direita) a várias velocidades.
 * Mede o ângulo de deriva máximo (β) e se o carro entra em pião.
 *   npm run slalom-test
 */
import { BUGGY_1_10, Car, type CarParams } from '../src/physics/car';
import { SURFACES } from '../src/physics/surfaces';

const dt = 1 / 360;

export function slalom(params: CarParams, speedKmh: number, switchAfter: number, throttleDuring: number) {
  const c = new Car(params);
  let t = 0;
  // chegar à velocidade em linha reta
  while (c.forwardSpeed < speedKmh / 3.6 && t < 10) {
    c.step(dt, { throttle: 1, brake: 0, steer: 0 }, SURFACES.clay);
    t += dt;
  }
  let maxBeta = 0;
  for (let s = 0; s < 2.5; s += dt) {
    const steer = s < switchAfter ? 1 : s < switchAfter * 2 ? -1 : 0;
    c.step(dt, { throttle: throttleDuring, brake: 0, steer }, SURFACES.clay);
    const cos = Math.cos(c.yaw), sin = Math.sin(c.yaw);
    const u = c.vx * cos - c.vz * sin;
    const v = -c.vx * sin - c.vz * cos;
    if (Math.hypot(u, v) > 2) maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(v, Math.abs(u))));
  }
  return (maxBeta * 180) / Math.PI;
}

const isMain = process.argv[1]?.includes('slalom-test');
if (isMain) {
  console.log('deriva máx (°) — >35° ≈ pião');
  for (const v of [25, 35, 45]) {
    const row = [0.25, 0.4, 0.6].map((sw) => [0, 0.5, 1].map((th) => slalom(BUGGY_1_10, v, sw, th).toFixed(0).padStart(3)).join(' '));
    console.log(`${v} km/h  troca 0.25s: ${row[0]} | 0.4s: ${row[1]} | 0.6s: ${row[2]}   (acel 0/0.5/1)`);
  }
}
