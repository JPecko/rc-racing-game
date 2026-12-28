/**
 * Testes de travagem: npx tsx scripts/brake-test.ts  ('{"brakeForce":18}' para experimentar parâmetros)
 *
 * 1. Chegada a uma curva a 50 km/h (gancho de 180° e curva de 90°): compara
 *    "travar antes e curvar" com "só levantar o pé" e "nem levantar", em tempo
 *    até à saída e em quanto o carro se afasta da trajetória (pista de 3.2 m).
 * 2. Entrada em curva com travagem leve ("trail braking"): resposta em guinada
 *    a travar ligeiramente vs. em roda livre vs. a acelerar.
 */
import { BUGGY_1_10, Car, type CarInput, type CarParams } from '../src/physics/car';
import { SURFACES } from '../src/physics/surfaces';

const dt = 1 / 360;
const HALF_WIDTH = 1.6;

interface Path {
  x: number[];
  z: number[];
  /** distância ao longo do traçado onde começa a curva */
  entry: number;
  /** onde acaba a curva */
  exit: number;
  length: number;
  step: number;
}

/** reta de entrada, curva à esquerda de raio R e ângulo θ, reta de saída */
export function buildPath(lIn: number, R: number, theta: number, lOut: number, step = 0.05): Path {
  const x: number[] = [];
  const z: number[] = [];
  const total = lIn + R * theta + lOut;
  for (let s = 0; s <= total; s += step) {
    let px: number, pz: number;
    if (s < lIn) {
      px = s - lIn;
      pz = 0;
    } else if (s < lIn + R * theta) {
      const a = (s - lIn) / R;
      // centro em (0, -R); yaw positivo = esquerda; frente = (cos ψ, -sin ψ)
      px = R * Math.sin(a);
      pz = -R + R * Math.cos(a);
    } else {
      const d = s - lIn - R * theta;
      px = R * Math.sin(theta) + d * Math.cos(theta);
      pz = -R + R * Math.cos(theta) - d * Math.sin(theta);
    }
    x.push(px);
    z.push(pz);
  }
  return { x, z, entry: lIn, exit: lIn + R * theta, length: total, step };
}

interface Strategy {
  name: string;
  /** velocidade alvo em curva (m/s) */
  vCorner: number;
  /** usa o travão (senão só levanta o acelerador) */
  brake: boolean;
  /** desaceleração assumida para calcular o ponto de travagem (m/s²) */
  decel: number;
  /** nunca abranda (acelerador sempre a fundo) */
  flatOut?: boolean;
}

interface Result {
  time: number;
  maxErr: number;
  off: boolean;
  spun: boolean;
  minSpeed: number;
  exitSpeed: number;
}

export function cornerRun(params: CarParams, path: Path, st: Strategy, v0 = 50 / 3.6): Result {
  const c = new Car(params);
  c.reset(path.x[0], path.z[0], 0);
  c.vx = v0;
  const input: CarInput = { throttle: 0, brake: 0, steer: 0 };
  const n = path.x.length;
  let idx = 0;
  let maxErr = 0;
  let spun = false;
  let minSpeed = 99;
  let t = 0;
  for (; t < 15; t += dt) {
    // ponto mais próximo (procura local)
    let best = idx;
    let bestD = Infinity;
    for (let k = Math.max(0, idx - 20); k < Math.min(n, idx + 60); k++) {
      const d = (path.x[k] - c.x) ** 2 + (path.z[k] - c.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    idx = best;
    const s = idx * path.step;
    if (s >= path.length - 1) break;
    maxErr = Math.max(maxErr, Math.sqrt(bestD));
    const u = c.forwardSpeed;
    minSpeed = Math.min(minSpeed, c.speed);
    const cos = Math.cos(c.yaw);
    const sin = Math.sin(c.yaw);
    const vLat = -c.vx * sin - c.vz * cos;
    if (c.speed > 2 && Math.abs(Math.atan2(vLat, Math.abs(u))) > (60 * Math.PI) / 180) spun = true;

    // direção: pure pursuit
    const look = Math.min(n - 1, idx + Math.round((0.8 + Math.max(0, u) * 0.15) / path.step));
    const dx = path.x[look] - c.x;
    const dz = path.z[look] - c.z;
    const fwd = dx * cos - dz * sin;
    const left = -dx * sin - dz * cos;
    input.steer = Math.max(-1, Math.min(1, Math.atan2(left, fwd) * 3));

    // velocidade: curva de travagem ideal até à entrada, vCorner em curva
    let allowed = 99;
    if (!st.flatOut) {
      if (s < path.entry) allowed = Math.sqrt(st.vCorner ** 2 + 2 * st.decel * (path.entry - s));
      else {
        // em curva mantém vCorner e só abre o acelerador aos poucos a partir de 3/4 da curva
        const sOpen = path.entry + (path.exit - path.entry) * 0.75;
        allowed = st.vCorner + Math.max(0, s - sOpen) * 2;
      }
    }
    input.throttle = u < allowed ? 1 : 0;
    input.brake = st.brake && u > allowed + 0.3 ? 1 : 0;
    c.step(dt, input, SURFACES.clay);
  }
  return { time: t, maxErr, off: maxErr > HALF_WIDTH, spun, minSpeed, exitSpeed: c.speed };
}

/** guinada ao virar a fundo a partir de v0 com um dado acelerador/travão */
export function turnInResponse(params: CarParams, kmh: number, throttle: number, brake: number) {
  const c = new Car(params);
  c.vx = kmh / 3.6;
  let r20 = 0;
  let heading = 0;
  let speed = 0;
  let maxBeta = 0;
  for (let s = 0; s < 0.8; s += dt) {
    c.step(dt, { throttle, brake, steer: 1 }, SURFACES.clay);
    if (Math.abs(s - 0.2) < dt / 2) r20 = c.yawRate;
    if (Math.abs(s - 0.4) < dt / 2) {
      heading = (c.yaw * 180) / Math.PI;
      speed = c.speed * 3.6;
    }
    const u = c.forwardSpeed;
    const v = -c.vx * Math.sin(c.yaw) - c.vz * Math.cos(c.yaw);
    if (c.speed > 1.5) maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(v, Math.abs(u))));
  }
  return { r20, heading, speed, beta: (maxBeta * 180) / Math.PI };
}

/**
 * Inversão de marcha "à piloto de teclado": vem a v0, trava a fundo durante tBrake,
 * começa a virar a fundo `overlap` segundos antes de largar o travão, depois segue
 * com acelerador a 40% e direção a fundo até rodar 180°.
 */
export function uTurn(params: CarParams, kmh: number, tBrake: number, overlap: number) {
  const c = new Car(params);
  c.vx = kmh / 3.6;
  let maxBeta = 0;
  let minZ = 0;
  let t = 0;
  for (; t < 4; t += dt) {
    const braking = t < tBrake;
    const steering = t >= tBrake - overlap;
    c.step(dt, { throttle: braking ? 0 : 0.4, brake: braking ? 1 : 0, steer: steering ? 1 : 0 }, SURFACES.clay);
    const u = c.forwardSpeed;
    const v = -c.vx * Math.sin(c.yaw) - c.vz * Math.cos(c.yaw);
    if (c.speed > 1.5) maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(v, Math.abs(u))));
    minZ = Math.min(minZ, c.z);
    if (c.yaw > Math.PI) break;
  }
  return { time: t, width: -minZ, beta: (maxBeta * 180) / Math.PI };
}

function fmt(r: Result): string {
  const flags = `${r.off ? ' FORA' : ''}${r.spun ? ' PIÃO' : ''}`;
  return `${r.time.toFixed(2)}s  desvio ${r.maxErr.toFixed(2)}m  vmin ${(r.minSpeed * 3.6).toFixed(0)}  vsaída ${(r.exitSpeed * 3.6).toFixed(0)}km/h${flags}`;
}

export function brakeReport(params: CarParams): { bestBrake: number; bestLift: number; flat: number; liftClean: boolean } {
  const corners: [string, Path][] = [
    ['gancho 180° R=3 m', buildPath(25, 3, Math.PI, 12)],
    ['curva 90° R=6 m', buildPath(25, 6, Math.PI / 2, 12)],
  ];
  let summary = { bestBrake: 0, bestLift: 0, flat: 0, liftClean: false };
  for (const [label, path] of corners) {
    console.log(`\n== ${label} (a 50 km/h, pista ±${HALF_WIDTH} m)`);
    let bestBrake: [number, string] = [99, ''];
    let bestLift: [number, string] = [99, ''];
    let liftClean = false;
    for (const vc of [4, 5, 6, 7, 8, 9, 10, 12]) {
      const b = cornerRun(params, path, { name: 'travar', vCorner: vc, brake: true, decel: 8 });
      const l = cornerRun(params, path, { name: 'levantar', vCorner: vc, brake: false, decel: 8 });
      console.log(`  vcurva ${(vc * 3.6).toFixed(0).padStart(2)} km/h  travar: ${fmt(b)}\n                 levantar: ${fmt(l)}`);
      const penalty = (r: Result) => r.time + (r.off ? 5 : 0) + (r.spun ? 5 : 0);
      if (penalty(b) < bestBrake[0]) bestBrake = [penalty(b), `${(vc * 3.6).toFixed(0)} km/h`];
      if (!l.off && !l.spun) liftClean = true;
      if (penalty(l) < bestLift[0]) bestLift = [penalty(l), `${(vc * 3.6).toFixed(0)} km/h`];
    }
    const f = cornerRun(params, path, { name: 'a fundo', vCorner: 99, brake: false, decel: 8, flatOut: true });
    console.log(`  sempre a fundo: ${fmt(f)}`);
    console.log(`  → melhor a travar: ${bestBrake[0].toFixed(2)}s (${bestBrake[1]})  melhor só a levantar: ${bestLift[0].toFixed(2)}s (${bestLift[1]})`);
    if (label.startsWith('gancho')) summary = { bestBrake: bestBrake[0], bestLift: bestLift[0], flat: f.time + (f.off ? 5 : 0) + (f.spun ? 5 : 0), liftClean };
  }

  console.log('\n== entrada em curva a 35 km/h, direção a fundo (guinada aos 0.2 s, rumo e velocidade aos 0.4 s)');
  for (const [label, th, br] of [
    ['a acelerar 50%', 0.5, 0],
    ['roda livre', 0, 0],
    ['travão leve 25%', 0, 0.25],
    ['travão 50%', 0, 0.5],
    ['travão a fundo', 0, 1],
  ] as [string, number, number][]) {
    const r = turnInResponse(params, 35, th, br);
    console.log(`  ${label.padEnd(16)} r=${r.r20.toFixed(2)} rad/s  rumo ${r.heading.toFixed(0)}°  v=${r.speed.toFixed(0)} km/h  β máx (0.8 s) ${r.beta.toFixed(0)}°`);
  }

  console.log('\n== inversão de marcha a 45 km/h: travar a fundo e virar (tempo até 180°, largura, β máx)');
  for (const [label, tb, ov] of [
    ['sem travar', 0, 0],
    ['travar 0.3 s, depois virar', 0.3, 0],
    ['travar 0.5 s, depois virar', 0.5, 0],
    ['travar 0.5 s, sobrepor 0.15 s', 0.5, 0.15],
    ['travar 0.5 s, sobrepor 0.3 s', 0.5, 0.3],
    ['travar 0.7 s, sobrepor 0.3 s', 0.7, 0.3],
  ] as [string, number, number][]) {
    const r = uTurn(params, 45, tb, ov);
    console.log(`  ${label.padEnd(30)} ${r.time.toFixed(2)} s  largura ${r.width.toFixed(1)} m  β máx ${r.beta.toFixed(0)}°`);
  }
  return summary;
}

const isMain = process.argv[1]?.includes('brake-test');
if (isMain) {
  const over = JSON.parse(process.argv[2] ?? '{}');
  const s = brakeReport({ ...BUGGY_1_10, ...over });
  if (s.bestBrake >= s.bestLift) {
    console.log('\n  ✗ travar não compensa no gancho');
    process.exit(1);
  }
  const liftClean = s.liftClean;
  console.log(
    liftClean
      ? `\n  ✓ travar compensa no gancho: ${(s.bestLift - s.bestBrake).toFixed(2)} s mais rápido`
      : `\n  ✓ travar compensa no gancho: ${s.bestBrake.toFixed(2)} s limpo; só a levantar o pé sai sempre da pista`,
  );
}
