/**
 * Modelo do som do carro (sem Web Audio): com a física a sério, o som tem de
 * seguir o carro como um buggy elétrico — silêncio parado, rotações presas às
 * rodas, patinar a acelerar sobe-as, bloquear a travar corta-as, pneus a
 * deslizar só quando deslizam, com a cor de cada piso.
 *
 *   npm run audio-test
 */
import { BUGGY_1_10, Car, type CarInput } from '../src/physics/car';
import { SURFACES, type Surface, type SurfaceId } from '../src/physics/surfaces';
import { impactGain, SoundModel, TYRE_PROFILES, type SoundState } from '../src/audio/soundModel';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'OK  ' : 'FALHA'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const DT = 1 / 360;

/** carro num piso só, com o modelo de som a acompanhar cada passo */
class Rig {
  readonly car = new Car(BUGGY_1_10);
  readonly sound = new SoundModel();
  readonly surfaces: Surface[];
  constructor(readonly surface: SurfaceId) {
    this.surfaces = [0, 1, 2, 3].map(() => SURFACES[surface]);
    this.car.reset(0, 0, 0);
  }
  run(seconds: number, input: CarInput, each?: (s: SoundState, car: Car) => void): SoundState {
    let s = this.sound.state;
    for (let t = 0; t < seconds; t += DT) {
      this.car.step(DT, input, SURFACES[this.surface]);
      s = this.sound.update(DT, this.car, this.surfaces);
      each?.(s, this.car);
    }
    return s;
  }
}

const idle: CarInput = { throttle: 0, brake: 0, steer: 0 };
const full: CarInput = { throttle: 1, brake: 0, steer: 0 };

// 1) parado sem acelerar: silêncio (o elétrico não tem ralenti)
{
  const r = new Rig('clay');
  const s = r.run(1, idle);
  check('parado: motor calado', s.motorGain === 0 && s.rpm === 0, `ganho ${s.motorGain}`);
  check('parado: pneus calados', s.rollGain === 0 && s.slideGain < 1e-6 && s.crackleGain < 1e-6);
}

// 2) a acelerar a direito: rotações sobem com a velocidade, presas às rodas
{
  const r = new Rig('asphalt');
  let monotonic = true;
  let prev = -1;
  let launch = 0;
  r.run(0.05, full, (s) => (launch = Math.max(launch, s.launch)));
  check('arranque: o variador "canta"', launch > 0.25, launch.toFixed(2));
  const s = r.run(3, full, (st) => {
    if (st.rpm < prev - 1e-3) monotonic = false;
    prev = st.rpm;
  });
  const ratio = Math.abs(r.car.forwardSpeed) / BUGGY_1_10.topSpeed;
  check('aceleração: rotações sempre a subir', monotonic);
  check('aceleração: rotações ≈ velocidade / máxima (no asfalto, sem patinar)', Math.abs(s.rpm - ratio) < 0.08, `rpm ${s.rpm.toFixed(2)} vs ${ratio.toFixed(2)}`);
  check('aceleração: motor com carga, bem audível', s.load > 0.9 && s.motorGain > 0.5, `carga ${s.load.toFixed(2)}, ganho ${s.motorGain.toFixed(2)}`);
  check('aceleração a direito: pneus não deslizam', s.slideGain < 0.05, s.slideGain.toFixed(3));
  check('aceleração: pneus a rolar', s.rollGain > 0.1, s.rollGain.toFixed(2));
  // largar: roda livre, só a transmissão
  const before = s.motorGain;
  const c = r.run(0.3, idle);
  check('roda livre: motor mais baixo mas não calado', c.motorGain < before * 0.6 && c.motorGain > 0.05, `${before.toFixed(2)} → ${c.motorGain.toFixed(2)}`);
}

// 3) arranque na terra solta: patina, as rotações vão à frente da velocidade, ouve-se a gravilha
{
  const r = new Rig('looseDirt');
  let ahead = 0;
  let crackle = 0;
  r.run(0.5, full, (s, car) => {
    ahead = Math.max(ahead, s.rpm - Math.abs(car.forwardSpeed) / BUGGY_1_10.topSpeed);
    crackle = Math.max(crackle, s.crackleGain);
  });
  const a = new Rig('asphalt');
  let aheadA = 0;
  a.run(0.5, full, (s, car) => (aheadA = Math.max(aheadA, s.rpm - Math.abs(car.forwardSpeed) / BUGGY_1_10.topSpeed)));
  check('terra solta: patina no arranque (rotações à frente da velocidade)', ahead > aheadA + 0.03 && ahead > 0.05, `terra +${ahead.toFixed(3)} vs asfalto +${aheadA.toFixed(3)}`);
  check('terra solta: gravilha a estalar', crackle > 0.1, crackle.toFixed(2));
}

// 4) curva a fundo: os pneus deslizam e o som é o do piso
for (const id of ['asphalt', 'clay', 'carpet'] as SurfaceId[]) {
  const r = new Rig(id);
  r.run(2.5, full);
  let slide = 0;
  let freq = 0;
  r.run(1.2, { throttle: 1, brake: 0, steer: 1 }, (s) => {
    if (s.slideGain > slide) {
      slide = s.slideGain;
      freq = s.slideFreq;
    }
  });
  check(`curva a fundo (${SURFACES[id].name}): pneus a deslizar`, slide > 0.15, `ganho ${slide.toFixed(2)}`);
  check(`curva a fundo (${SURFACES[id].name}): tom do piso`, Math.abs(freq - TYRE_PROFILES[id].slideFreq) < 1, `${freq.toFixed(0)} Hz`);
}

// 5) travar a fundo a curvar: as rodas bloqueiam e o motor corta (rotações abaixo da velocidade)
{
  const r = new Rig('clay');
  r.run(2.5, full);
  let below = 0;
  let slide = 0;
  r.run(0.4, { throttle: 0, brake: 1, steer: 1 }, (s, car) => {
    below = Math.max(below, Math.abs(car.forwardSpeed) / BUGGY_1_10.topSpeed - s.rpm);
    slide = Math.max(slide, s.slideGain);
  });
  check('travar a curvar: motor abaixo da velocidade (rodas presas)', below > 0.05, `−${below.toFixed(3)}`);
  check('travar a curvar: pneus a deslizar', slide > 0.1, slide.toFixed(2));
}

// 6) marcha-atrás: motor com carga
{
  const r = new Rig('clay');
  const s = r.run(1.5, { throttle: 0, brake: 1, steer: 0 });
  check('marcha-atrás: motor a trabalhar', r.car.forwardSpeed < -1 && s.motorGain > 0.15 && s.load > 0.9, `u ${r.car.forwardSpeed.toFixed(2)} m/s, ganho ${s.motorGain.toFixed(2)}`);
}

// 7) corretores: trepidam ao ritmo das faixas
{
  const r = new Rig('kerb');
  const s = r.run(1.5, full);
  check('corretores: trepidação', s.rumbleGain > 0.2 && Math.abs(s.rumbleRate - r.car.speed / 0.5) < 1e-6, `${s.rumbleGain.toFixed(2)} a ${s.rumbleRate.toFixed(0)} Hz`);
  const c = new Rig('clay').run(1.5, full);
  check('sem corretores: sem trepidação', c.rumbleGain === 0);
}

// 8) barreira: toques leves quase calados, impactos fortes cheios; raspar só encostado
{
  check('impacto: toque de nada calado', impactGain(0.2) === 0);
  check('impacto: cresce com a velocidade', impactGain(1) < impactGain(2) && impactGain(2) < impactGain(3));
  check('impacto: forte satura em 1', impactGain(5) === 1);
  const r = new Rig('clay');
  r.run(1.5, full);
  const away = r.sound.update(DT, r.car, r.surfaces, false).scrapeGain;
  const on = r.sound.update(DT, r.car, r.surfaces, true).scrapeGain;
  check('raspar: só encostado à barreira', away === 0 && on > 0.3, on.toFixed(2));
}

if (failures) {
  console.log(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log('\nTudo OK');
