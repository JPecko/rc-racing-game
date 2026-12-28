/** Testes de física sem gráficos: npm run sim-test */
import { BUGGY_1_10, Car } from '../src/physics/car';
import { SURFACES } from '../src/physics/surfaces';

const dt = 1 / 360;
const clay = SURFACES.clay;

function run(label: string, seconds: number, input: (t: number, c: Car) => { throttle: number; brake: number; steer: number }, every = 0.5) {
  const c = new Car(BUGGY_1_10);
  console.log(`\n== ${label}`);
  let nextLog = 0;
  for (let t = 0; t <= seconds; t += dt) {
    c.step(dt, input(t, c), clay);
    if (!isFinite(c.x + c.vx + c.yawRate)) {
      console.log('  NaN!');
      return c;
    }
    if (t >= nextLog) {
      const u = c.forwardSpeed;
      const slip = c.wheels.map((w) => w.slip.toFixed(2)).join(' ');
      console.log(
        `  t=${t.toFixed(2)} v=${(c.speed * 3.6).toFixed(1)}km/h u=${u.toFixed(2)} yawRate=${c.yawRate.toFixed(2)} aLong=${c.accLong.toFixed(1)} aLat=${c.accLat.toFixed(1)} slip=[${slip}]`,
      );
      nextLog += every;
    }
  }
  return c;
}

run('aceleração a fundo', 4, () => ({ throttle: 1, brake: 0, steer: 0 }));
run('travagem a partir de ~50 km/h', 3.5, (t) => (t < 2 ? { throttle: 1, brake: 0, steer: 0 } : { throttle: 0, brake: 1, steer: 0 }), 0.25);
run('curva em regime: meio acelerador + esquerda', 6, (t) => ({ throttle: t < 1.5 ? 1 : 0.45, brake: 0, steer: t > 1.5 ? 1 : 0 }));
run('power oversteer: acelerar a fundo em curva', 4, (t) => ({ throttle: 1, brake: 0, steer: t > 1.2 ? 1 : 0 }), 0.25);
run('travar a meio da curva (deve rodar a traseira)', 3, (t) => ({ throttle: t < 1.5 ? 1 : 0, brake: t > 1.8 ? 1 : 0, steer: t > 1.5 ? 1 : 0 }), 0.25);
const idle = run('parado sem comandos (não deve mexer)', 2, () => ({ throttle: 0, brake: 0, steer: 0 }), 1);
console.log(`  posição final x=${idle.x.toExponential(2)} z=${idle.z.toExponential(2)}`);

// --- variador (ESC): travão vs marcha-atrás ---
let fails = 0;
function check(label: string, ok: boolean, detail: string) {
  console.log(`  ${ok ? '✓' : '✗'} ${label}: ${detail}`);
  if (!ok) fails++;
}
console.log('\n== variador: travão / marcha-atrás');
{
  // travar a fundo desde 30 km/h e manter: para, espera e só depois recua
  const c = new Car(BUGGY_1_10);
  c.vx = 30 / 3.6;
  let stopT = -1;
  let revT = -1;
  for (let t = 0; t < 3; t += dt) {
    c.step(dt, { throttle: 0, brake: 1, steer: 0 }, clay);
    if (stopT < 0 && c.speed < 0.2) stopT = t;
    if (revT < 0 && c.forwardSpeed < -0.3) revT = t;
  }
  check('manter o travão até parar', stopT > 0 && revT - stopT > 0.25, `parou aos ${stopT.toFixed(2)} s, recua aos ${revT.toFixed(2)} s`);
}
{
  // pião com o travão premido: o carro anda de lado (u ≈ 0), mas o ESC não engata a marcha-atrás
  const c = new Car(BUGGY_1_10);
  c.vx = 0.3;
  c.vz = -7;
  c.yawRate = 3;
  let revWhileMoving = false;
  let stopT = -1;
  for (let t = 0; t < 1.5; t += dt) {
    c.step(dt, { throttle: 0, brake: 1, steer: 1 }, clay);
    if (stopT < 0 && c.reversing) revWhileMoving = true;
    if (stopT < 0 && c.speed < 0.2) stopT = t;
  }
  check('travar a meio de um pião não faz marcha-atrás', !revWhileMoving && stopT > 0, `parou aos ${stopT.toFixed(2)} s sem engatar a marcha-atrás em andamento`);
}
{
  // parado: nova pressão no travão = marcha-atrás logo
  const c = new Car(BUGGY_1_10);
  for (let t = 0; t < 0.5; t += dt) c.step(dt, { throttle: 0, brake: 1, steer: 0 }, clay);
  check('parado, carregar no travão faz marcha-atrás', c.forwardSpeed < -0.5, `u=${c.forwardSpeed.toFixed(2)} m/s após 0.5 s`);
}
if (fails) process.exit(1);
