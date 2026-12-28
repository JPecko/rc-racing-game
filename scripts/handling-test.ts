/**
 * Qualidade de condução: métricas objetivas para afinar o carro ao teclado.
 *
 *   npm run handling-test                 (parâmetros extra: npx tsx scripts/handling-test.ts '{"brakeForce":16}')
 *
 * 1. Travar a curvar (direção e travão a fundo, 0.6 s): a traseira deve soltar-se
 *    de forma progressiva (o carro roda para dentro da curva), mas o carro tem de
 *    continuar a curvar — nunca atravessar-se e seguir em frente.
 * 2. Curvas a várias velocidades (direção a fundo, meio acelerador): guinada
 *    inicial (agilidade), aceleração lateral sustentada (aproveitar o grip) e
 *    deriva (lento = preciso, rápido = escorrega um pouco mas com controlo).
 * 3. Travagem a direito: desaceleração média de 45 → 15 km/h.
 * 4. Slalom com piloto que apanha a traseira: nenhum pião.
 */
import { BUGGY_1_10, Car, type CarInput, type CarParams } from '../src/physics/car';
import { SURFACES, type Surface } from '../src/physics/surfaces';
import { slalomGrid } from './slalom-test';

const dt = 1 / 360;
const DEG = 180 / Math.PI;

function beta(c: Car): number {
  const cos = Math.cos(c.yaw);
  const sin = Math.sin(c.yaw);
  const u = c.vx * cos - c.vz * sin;
  const v = -c.vx * sin - c.vz * cos;
  return Math.hypot(u, v) > 1.5 ? Math.atan2(v, Math.abs(u)) : 0;
}

function pathAngle(c: Car): number {
  return Math.atan2(-c.vz, c.vx);
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** acelera a direito até `kmh` e devolve o carro pronto */
function launch(params: CarParams, kmh: number, surface: Surface): Car {
  const c = new Car(params);
  let t = 0;
  while (c.forwardSpeed < kmh / 3.6 && t < 10) {
    c.step(dt, { throttle: 1, brake: 0, steer: 0 }, surface);
    t += dt;
  }
  // meio segundo a velocidade constante para a suspensão assentar
  for (let s = 0; s < 0.5; s += dt) {
    const u = c.forwardSpeed;
    c.step(dt, { throttle: u < kmh / 3.6 ? 0.7 : 0.2, brake: 0, steer: 0 }, surface);
  }
  return c;
}

export interface Manoeuvre {
  path: number; // ° de mudança da trajetória (direção da velocidade)
  heading: number; // ° rodados pelo carro
  betaMax: number; // ° de deriva máxima
  vEnd: number; // km/h no fim
  latAcc: number; // m/s² médios perpendiculares à trajetória
}

/** direção a fundo com o comando dado durante T segundos */
export function manoeuvre(params: CarParams, kmh: number, input: Omit<CarInput, 'steer'>, T = 0.6, surface: Surface = SURFACES.clay): Manoeuvre {
  const c = launch(params, kmh, surface);
  const yaw0 = c.yaw;
  let path0 = pathAngle(c);
  let path = 0;
  let bMax = 0;
  let latSum = 0;
  let n = 0;
  for (let s = 0; s < T; s += dt) {
    c.step(dt, { ...input, steer: 1 }, surface);
    const p = pathAngle(c);
    if (c.speed > 1.5) {
      const dp = wrap(p - path0);
      path += dp;
      latSum += (dp / dt) * c.speed;
      n++;
    }
    path0 = p;
    bMax = Math.max(bMax, Math.abs(beta(c)));
  }
  return { path: path * DEG, heading: (c.yaw - yaw0) * DEG, betaMax: bMax * DEG, vEnd: c.speed * 3.6, latAcc: n ? latSum / n : 0 };
}

/** desaceleração média a travar a direito de 45 a 15 km/h */
export function straightBrake(params: CarParams, surface: Surface = SURFACES.clay): number {
  const c = launch(params, 45, surface);
  let t = 0;
  while (c.forwardSpeed > 15 / 3.6 && t < 5) {
    c.step(dt, { throttle: 0, brake: 1, steer: 0 }, surface);
    t += dt;
  }
  return (45 - 15) / 3.6 / t;
}

/** guinada aos 0.15 s depois de virar a fundo (resposta inicial) */
export function yawResponse(params: CarParams, kmh: number): number {
  const c = launch(params, kmh, SURFACES.clay);
  let r = 0;
  for (let s = 0; s < 0.15; s += dt) {
    c.step(dt, { throttle: 0.5, brake: 0, steer: 1 }, SURFACES.clay);
    r = c.yawRate;
  }
  return r;
}

/**
 * Largar a direção sem acelerador: vira a fundo 0.5 s, larga e mede quanto o rumo
 * ainda muda até o carro deixar de rodar (|guinada| < 0.15 rad/s). Graus.
 */
export function releaseOvershoot(params: CarParams, kmh: number): number {
  const c = launch(params, kmh, SURFACES.clay);
  for (let s = 0; s < 0.5; s += dt) c.step(dt, { throttle: 0, brake: 0, steer: 1 }, SURFACES.clay);
  const y0 = c.yaw;
  for (let s = 0; s < 1.5 && Math.abs(c.yawRate) >= 0.15; s += dt) c.step(dt, { throttle: 0, brake: 0, steer: 0 }, SURFACES.clay);
  return Math.abs(c.yaw - y0) * DEG;
}

export interface HandlingReport {
  brakeTurnRatio: number; // pior razão trajetória(travar)/trajetória(levantar)
  brakeTurnBeta: number; // pior deriva a travar e virar
  brakeTurnBetaMin: number; // menor deriva (deve haver alguma rotação)
  coastBeta: number; // pior deriva a levantar o pé e virar
  decel: number;
  spins: number;
  slides: number;
  agility: number[];
  latAcc: number[];
  release: number[]; // rumo extra (°) depois de largar a direção a 10/20/30 km/h
}

export function handlingReport(params: CarParams, print = false): HandlingReport {
  const speeds = [20, 30, 40, 50];
  let ratio = Infinity;
  let bMax = 0;
  let bMin = Infinity;
  let coastBeta = 0;
  if (print) console.log('== travar a curvar vs levantar o pé (direção a fundo 0.6 s)');
  for (const v of speeds) {
    const coast = manoeuvre(params, v, { throttle: 0, brake: 0 });
    const brake = manoeuvre(params, v, { throttle: 0, brake: 1 });
    const r = brake.path / Math.max(1, coast.path);
    ratio = Math.min(ratio, r);
    bMax = Math.max(bMax, brake.betaMax);
    bMin = Math.min(bMin, brake.betaMax);
    coastBeta = Math.max(coastBeta, coast.betaMax);
    if (print)
      console.log(
        `  ${v} km/h  levantar: traj ${coast.path.toFixed(0).padStart(3)}° rumo ${coast.heading.toFixed(0).padStart(3)}° β ${coast.betaMax.toFixed(0).padStart(2)}°` +
          `  |  travar: traj ${brake.path.toFixed(0).padStart(3)}° rumo ${brake.heading.toFixed(0).padStart(3)}° β ${brake.betaMax.toFixed(0).padStart(2)}° → ${brake.vEnd.toFixed(0)} km/h` +
          `  (curva ${(r * 100).toFixed(0)}%)`,
      );
  }
  if (print) console.log('== curva com meio acelerador (direção a fundo 0.8 s)');
  const latAcc: number[] = [];
  for (const v of speeds) {
    const m = manoeuvre(params, v, { throttle: 0.5, brake: 0 }, 0.8);
    latAcc.push(m.latAcc);
    if (print)
      console.log(
        `  ${v} km/h  traj ${m.path.toFixed(0).padStart(3)}° rumo ${m.heading.toFixed(0).padStart(3)}° β ${m.betaMax.toFixed(0).padStart(2)}°  lateral ${m.latAcc.toFixed(1)} m/s²`,
      );
  }
  const agility = [20, 35, 50].map((v) => yawResponse(params, v));
  const decel = straightBrake(params);
  const release = [10, 20, 30].map((v) => releaseOvershoot(params, v));
  const g = slalomGrid(params, true, SURFACES.clay);
  if (print) {
    console.log(`== guinada aos 0.15 s: ${agility.map((a, i) => `${[20, 35, 50][i]} km/h ${a.toFixed(2)}`).join(' | ')} rad/s`);
    console.log(`== travagem a direito 45→15 km/h: ${decel.toFixed(1)} m/s²`);
    console.log(`== largar a direção (sem acelerador): ainda roda ${release.map((d, i) => `${[10, 20, 30][i]} km/h ${d.toFixed(0)}°`).join(' | ')}`);
    console.log(`== slalom (apanhar a traseira): piões ${g.spins}/${g.n}, derivas 10–60° ${g.slides}/${g.n}`);
  }
  return { brakeTurnRatio: ratio, brakeTurnBeta: bMax, brakeTurnBetaMin: bMin, coastBeta, decel, spins: g.spins, slides: g.slides, agility, latAcc, release };
}

const isMain = process.argv[1]?.includes('handling-test');
if (isMain) {
  const params: CarParams = { ...BUGGY_1_10, ...JSON.parse(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '{}') };
  const r = handlingReport(params, true);
  const fails: string[] = [];
  // a travar a curvar a traseira deve soltar-se (pedido do dono do jogo), mas o carro
  // tem de continuar a curvar e não se pode atravessar
  if (r.brakeTurnRatio < 0.6) fails.push(`a travar, a trajetória curva só ${(r.brakeTurnRatio * 100).toFixed(0)}% do que a levantar (mín. 60%)`);
  if (r.brakeTurnBeta > 35) fails.push(`a travar e virar o carro atravessa-se (β ${r.brakeTurnBeta.toFixed(0)}° > 35°)`);
  if (r.brakeTurnBeta < 15) fails.push(`a travar e virar a traseira quase não se solta (β máx ${r.brakeTurnBeta.toFixed(0)}° < 15°)`);
  if (r.coastBeta > 30) fails.push(`a levantar o pé em curva o carro atravessa-se (β ${r.coastBeta.toFixed(0)}° > 30°)`);
  if (r.decel < 8) fails.push(`travagem fraca (${r.decel.toFixed(1)} m/s² < 8)`);
  if (r.spins > 0) fails.push(`${r.spins} piões no slalom`);
  // ao largar a direção o carro tem de endireitar logo (pedido do dono do jogo); o
  // limite tem folga porque a direção só conta como largada ao fim de ~70 ms, para os
  // toques curtos ao teclado não tirarem brecagem a meio da curva
  const worstRelease = Math.max(...r.release);
  if (worstRelease > 13) fails.push(`ao largar a direção o carro continua a rodar ${worstRelease.toFixed(0)}° (máx. 13°)`);
  if (fails.length) {
    fails.forEach((f) => console.log(`  ✗ ${f}`));
    process.exit(1);
  }
  console.log('  ✓ condução dentro dos objetivos');
}
