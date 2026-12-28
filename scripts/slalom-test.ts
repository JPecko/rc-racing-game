/**
 * Teste de mudança rápida de direção (esquerda → direita) a várias velocidades.
 * Mede o ângulo de deriva máximo (β) e se o carro entra em pião.
 *   npm run slalom-test            (parâmetros extra em JSON: npx tsx scripts/slalom-test.ts '{"rearGrip":1.1}')
 *
 * Duas versões do piloto (teclado, tudo ou nada):
 *  - "solta": depois das duas trocas larga a direção
 *  - "apanha": um piloto com 0.15 s de reação que contra-breca a fundo enquanto
 *    vê a deriva a crescer (|β| > 10°) e larga assim que ela começa a diminuir
 * Deriva moderada (10–40°) é desejável: o carro escorrega mas apanha-se.
 * |β| > 60° conta como pião sem recuperação.
 */
import { BUGGY_1_10, Car, type CarParams } from '../src/physics/car';
import { SURFACES, type Surface } from '../src/physics/surfaces';

const dt = 1 / 360;
const SPIN_DEG = 60;

function slipAngle(c: Car): number {
  const cos = Math.cos(c.yaw);
  const sin = Math.sin(c.yaw);
  const u = c.vx * cos - c.vz * sin;
  const v = -c.vx * sin - c.vz * cos;
  return Math.hypot(u, v) > 2 ? Math.atan2(v, Math.abs(u)) : 0;
}

/** devolve a deriva máxima em graus */
export function slalom(
  params: CarParams,
  speedKmh: number,
  switchAfter: number,
  throttleDuring: number,
  catchSlide = false,
  surface: Surface = SURFACES.clay,
): number {
  const c = new Car(params);
  let t = 0;
  // chegar à velocidade em linha reta
  while (c.forwardSpeed < speedKmh / 3.6 && t < 10) {
    c.step(dt, { throttle: 1, brake: 0, steer: 0 }, surface);
    t += dt;
  }
  const delay = Math.round(0.15 / dt);
  const hist: number[] = [];
  let maxBeta = 0;
  for (let s = 0; s < 3; s += dt) {
    let steer = s < switchAfter ? 1 : s < switchAfter * 2 ? -1 : 0;
    const b = slipAngle(c);
    hist.push(b);
    if (catchSlide) {
      const seen = hist.length > delay ? hist[hist.length - 1 - delay] : 0;
      const before = hist.length > delay + 9 ? hist[hist.length - 10 - delay] : 0;
      if (Math.abs(seen) > (10 * Math.PI) / 180 && seen * (seen - before) > 0) steer = Math.sign(seen);
    }
    c.step(dt, { throttle: throttleDuring, brake: 0, steer }, surface);
    maxBeta = Math.max(maxBeta, Math.abs(b));
  }
  return (maxBeta * 180) / Math.PI;
}

/** agilidade: guinada aos 0.15 s e tempo para rodar 90° com direção a fundo e 60% de acelerador */
export function turnIn(params: CarParams, kmh: number) {
  const c = new Car(params);
  while (c.forwardSpeed < kmh / 3.6) c.step(dt, { throttle: 1, brake: 0, steer: 0 }, SURFACES.clay);
  const yaw0 = c.yaw;
  let r15 = 0;
  let t90 = 0;
  for (let s = 0; s < 3 && !t90; s += dt) {
    c.step(dt, { throttle: 0.6, brake: 0, steer: 1 }, SURFACES.clay);
    if (Math.abs(s - 0.15) < dt / 2) r15 = c.yawRate;
    if (c.yaw - yaw0 > Math.PI / 2) t90 = s;
  }
  return { r15, t90 };
}

const SPEEDS = [25, 35, 45, 55];
const SWITCHES = [0.2, 0.3, 0.45, 0.6];
const THROTTLES = [0, 0.5, 1];

export function slalomGrid(params: CarParams, catchSlide: boolean, surface: Surface = SURFACES.clay, print = false) {
  let spins = 0;
  let slides = 0;
  let n = 0;
  for (const v of SPEEDS) {
    const cells: string[] = [];
    for (const sw of SWITCHES) {
      const row = THROTTLES.map((th) => {
        const b = slalom(params, v, sw, th, catchSlide, surface);
        n++;
        if (b > SPIN_DEG) spins++;
        else if (b > 10) slides++;
        return (b > SPIN_DEG ? ' PIÃO' : b.toFixed(0)).padStart(3);
      });
      cells.push(row.join(' '));
    }
    if (print) console.log(`  ${v} km/h  ${cells.map((c, i) => `${SWITCHES[i]}s:${c}`).join(' |')}`);
  }
  return { spins, slides, n };
}

const isMain = process.argv[1]?.includes('slalom-test');
if (isMain) {
  const params: CarParams = { ...BUGGY_1_10, ...JSON.parse(process.argv[2] ?? '{}') };
  console.log(`deriva máx (°) em terra batida — troca de lado após 0.2/0.3/0.45/0.6 s, acelerador 0/0.5/1; pião = |β|>${SPIN_DEG}°`);
  console.log('\n== piloto larga a direção depois das trocas');
  const free = slalomGrid(params, false, SURFACES.clay, true);
  console.log('\n== piloto apanha a traseira (reação 0.15 s, contra-brecagem digital)');
  const caught = slalomGrid(params, true, SURFACES.clay, true);
  console.log(
    `\n  terra batida: piões ${free.spins}/${free.n} a largar, ${caught.spins}/${caught.n} a apanhar; derivas 10–60° (escorrega mas apanha) ${caught.slides}/${caught.n}`,
  );
  let others = 0;
  for (const s of Object.values(SURFACES)) {
    if (s.id === 'clay') continue;
    const g = slalomGrid(params, true, s);
    others += g.spins;
    console.log(`  ${s.name.padEnd(13)} piões a apanhar ${g.spins}/${g.n}  derivas ${g.slides}/${g.n}`);
  }
  const ag = [25, 35, 50].map((v) => turnIn(params, v));
  console.log(
    `\n  agilidade (guinada aos 0.15 s / tempo a 90°) 25 km/h: ${ag[0].r15.toFixed(2)} rad/s ${ag[0].t90.toFixed(2)} s | 35: ${ag[1].r15.toFixed(2)} ${ag[1].t90.toFixed(2)} | 50: ${ag[2].r15.toFixed(2)} ${ag[2].t90.toFixed(2)}`,
  );
  if (caught.spins > 0) {
    console.log('  ✗ há piões que um piloto não consegue apanhar');
    process.exit(1);
  }
  console.log('  ✓ sem piões irrecuperáveis em terra batida' + (others ? ` (outros pisos: ${others})` : ''));
}
