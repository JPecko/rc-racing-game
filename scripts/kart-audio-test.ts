/**
 * Modelo do som do kart 125 2 tempos (sem Web Audio), com o `Kart` a sério
 * passo a passo: o motor ouve-se pelas rpm do motor (não pela velocidade), a
 * embraiagem patina no arranque, levantar o pé faz o motor falhar e estalar,
 * o corte gagueja, e os slicks soam pelo piso.
 *
 *   npm run kart-audio-test
 */
import { Kart, KART_125 } from '../src/physics/kart';
import { KART } from '../src/discipline/kart';
import { RC } from '../src/discipline/rc';
import type { Surface, SurfaceId } from '../src/physics/surfaces';
import type { VehicleInput } from '../src/physics/vehicle';
import { KartSoundModel, KART_TYRE_PROFILES, type KartSoundState } from '../src/audio/kartSoundModel';
import { createSoundModel, isKartSound } from '../src/audio/carSound';
import { impactGain, SoundModel } from '../src/audio/soundModel';
import { CockpitSoundModel, PINION_TEETH, type CockpitSoundInput, type CockpitSoundState } from '../src/audio/cockpitSoundModel';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'OK  ' : 'FALHA'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const DT = 1 / 360;
const RPM = 60 / (2 * Math.PI);
const P = KART_125;
const axleRpm = (k: Kart) => Math.abs(k.omega * P.gearRatio * RPM);

/** kart num piso só, com o modelo de som a acompanhar cada passo */
class Rig {
  readonly kart = new Kart();
  readonly sound = new KartSoundModel(KART.audio);
  surfaces: Surface[] = [];
  constructor(public surface: SurfaceId = 'asphalt') {
    this.setSurface(surface);
  }
  setSurface(id: SurfaceId): void {
    this.surface = id;
    this.surfaces = [0, 1, 2, 3].map(() => KART.surfaces[id]);
  }
  /** a andar a direito a v (m/s), embraiagem fechada */
  rolling(v: number): this {
    const k = this.kart;
    k.vx = v;
    k.omega = v / P.wheelRadiusRear;
    k.clutchLocked = true;
    k.rpm = k.omega * P.gearRatio * RPM;
    this.sound.state.rpm = k.rpm;
    return this;
  }
  run(seconds: number, input: VehicleInput, each?: (s: KartSoundState, k: Kart, t: number) => void, touching = false): KartSoundState {
    let s = this.sound.state;
    for (let t = 0; t < seconds; t += DT) {
      this.kart.step(DT, input, KART.surfaces[this.surface]);
      s = this.sound.update(DT, this.kart, this.surfaces, touching);
      each?.(s, this.kart, t);
    }
    return s;
  }
}

const idle: VehicleInput = { throttle: 0, brake: 0, steer: 0 };
const full: VehicleInput = { throttle: 1, brake: 0, steer: 0 };

// 0) a voz vem da disciplina: o RC fica com o modelo elétrico de sempre
{
  const rc = createSoundModel(RC.audio);
  const kart = createSoundModel(KART.audio);
  check('RC: modelo elétrico (SoundModel)', rc instanceof SoundModel && !isKartSound(rc.update(DT, new Kart(), [], false)));
  check('kart: modelo 2 tempos (KartSoundModel)', kart instanceof KartSoundModel && isKartSound(kart.update(DT, new Kart(), [], false)));
}

// 1) ralenti: parado, o motor trabalha (~2500 rpm ≈ 42 Hz), irregular, sem escape nem estalidos
{
  const r = new Rig();
  const s = r.run(2, idle);
  check('ralenti: rpm do motor', Math.abs(s.rpm - P.idleRpm) < 300, `${s.rpm.toFixed(0)} rpm`);
  check('ralenti: explosões = rpm/60 (2 tempos: uma por volta)', Math.abs(s.firing - r.kart.rpm / 60) < 0.5, `${s.firing.toFixed(1)} Hz`);
  check('ralenti: audível (não é um elétrico)', s.engineGain > 0.25 && s.engineGain < 0.5, s.engineGain.toFixed(2));
  check('ralenti: irregular e a falhar um pouco', s.jitter > 0.4 && s.fourStroke > 0.2, `irreg. ${s.jitter.toFixed(2)}, falhas ${s.fourStroke.toFixed(2)}`);
  check('ralenti: sem escape, sem estalidos, sem corte', s.pipe === 0 && s.popRate === 0 && s.limiter < 1e-6);
  check('ralenti: pneus calados', s.rollGain === 0 && s.slideGain < 1e-6 && s.rumbleGain === 0);
}

// 2) rpm → frequência: a frequência segue as rpm do motor a qualquer velocidade
{
  let worst = 0;
  for (const v of [8, 14, 20, 26, 30]) {
    const r = new Rig().rolling(v);
    const s = r.run(0.3, full);
    worst = Math.max(worst, Math.abs(s.firing - r.kart.rpm / 60) / (r.kart.rpm / 60));
  }
  check('a fundo de 30 a 110 km/h: explosões = rpm/60', worst < 0.01, `erro máx. ${(worst * 100).toFixed(2)} %`);
  // travado e a acelerar: o kart não anda mas a embraiagem patina e o motor sobe (rpm, não velocidade)
  const b = new Rig();
  const s = b.run(1.5, { throttle: 1, brake: 1, steer: 0 });
  check('travão e gás parado: rpm do motor sobem sem velocidade', b.kart.speed < 0.5 && s.rpm > 5000 && s.clutchSlip > 0.5, `${s.rpm.toFixed(0)} rpm a ${b.kart.speed.toFixed(2)} m/s, patinar ${s.clutchSlip.toFixed(2)}`);
}

// 3) arranque: a embraiagem patina (rpm à frente das rodas), depois agarra e o motor segue o eixo
{
  const r = new Rig();
  let flare = 0;
  let slipMax = 0;
  let lockAt = -1;
  let rpmAtLock = 0;
  let peakBeforeLock = 0;
  let afterLockErr = 0;
  r.run(6, full, (s, k, t) => {
    if (!k.clutchLocked) {
      flare = Math.max(flare, k.rpm - axleRpm(k));
      slipMax = Math.max(slipMax, s.clutchSlip);
      peakBeforeLock = Math.max(peakBeforeLock, s.rpm);
    } else if (lockAt < 0) {
      lockAt = t;
      rpmAtLock = k.rpm;
    }
    if (lockAt >= 0 && t > lockAt + 0.2 && k.clutchLocked) afterLockErr = Math.max(afterLockErr, Math.abs(s.firing * 60 - axleRpm(k)) / axleRpm(k));
  });
  const end = r.sound.state;
  check('arranque: rpm sobem à frente das rodas (embraiagem a patinar)', flare > 3000 && slipMax > 0.5, `+${flare.toFixed(0)} rpm, patinar ${slipMax.toFixed(2)}`);
  // (a física de hoje agarra tarde, ~3,6 s a ~50 km/h; o som só lê o estado)
  check('arranque: a embraiagem agarra', lockAt > 0 && lockAt < 5, `aos ${lockAt.toFixed(2)} s, a ${rpmAtLock.toFixed(0)} rpm (pico a patinar ${peakBeforeLock.toFixed(0)})`);
  check('arranque: agarrada, o patinar cala-se', end.clutchSlip === 0);
  check('agarrada: o som segue o eixo', afterLockErr < 0.02, `${(afterLockErr * 100).toFixed(2)} %`);
  check('a fundo ao fim de 6 s: com carga e alto', end.throttle > 0.95 && end.engineGain > 0.75, `rpm ${end.rpm.toFixed(0)}, ganho ${end.engineGain.toFixed(2)}`);
}

// 4) banda de potência: o escape "entra" às 11–15 mil, não às 8 mil
{
  const at = (rpm: number) => {
    const r = new Rig().rolling((rpm / RPM / P.gearRatio) * P.wheelRadiusRear);
    r.kart.throttle = 1; // já a fundo
    r.sound.state.throttle = 1;
    return r.run(0.05, full);
  };
  const low = at(8000);
  const mid = at(13000);
  check('escape: calado às 8 mil', low.pipe < 0.02, low.pipe.toFixed(3));
  check('escape: a cantar às 13 mil', mid.pipe > 0.7, mid.pipe.toFixed(2));
  check('escape: mais brilho e mais nível na banda', mid.exhaustTone > low.exhaustTone + 1500 && mid.engineGain > low.engineGain, `${low.exhaustTone.toFixed(0)} → ${mid.exhaustTone.toFixed(0)} Hz`);
  check('nada estridente às 16 mil (filtro do escape < 5 kHz)', at(15900).exhaustTone < 5000, at(15900).exhaustTone.toFixed(0));
}

// 5) levantar o pé a 13 mil: falha explosões, estala logo a seguir, trava com o motor
{
  const r = new Rig().rolling((13000 / RPM / P.gearRatio) * P.wheelRadiusRear);
  const on = { ...r.run(0.5, full) };
  const v0 = r.kart.speed;
  let popFirst = 0;
  r.run(0.3, idle, (s) => (popFirst = Math.max(popFirst, s.popRate)));
  const lift = { ...r.sound.state };
  const decel = (v0 - r.kart.speed) / 0.3;
  const late = r.run(2.7, idle);
  check('levantar: falhas alternadas e irregular', lift.overrun > 0.8 && lift.fourStroke > 0.6 && lift.jitter > on.jitter + 0.3, `falhas ${lift.fourStroke.toFixed(2)}, irreg. ${on.jitter.toFixed(2)} → ${lift.jitter.toFixed(2)}`);
  check('levantar: mais baixo e mais escuro', lift.engineGain < on.engineGain * 0.75 && lift.exhaustTone < on.exhaustTone - 1000 && lift.pipe < 0.3, `ganho ${on.engineGain.toFixed(2)} → ${lift.engineGain.toFixed(2)}, ${on.exhaustTone.toFixed(0)} → ${lift.exhaustTone.toFixed(0)} Hz`);
  check('levantar: estalidos logo a seguir, depois espaçados', popFirst > 8 && late.popRate < popFirst * 0.4, `${popFirst.toFixed(1)}/s → ${late.popRate.toFixed(1)}/s`);
  check('levantar: travão-motor (as rpm caem com o kart)', decel > 0.5 && late.rpm < on.rpm - 1000, `${decel.toFixed(2)} m/s², ${on.rpm.toFixed(0)} → ${late.rpm.toFixed(0)} rpm`);
  check('levantar: sem admissão nem corte', late.intakeGain < 0.02 && late.limiter < 0.01);
}

// 6) corte de ignição: a fundo acima das maxRpm (a descer, por exemplo) gagueja; sem gás, não
{
  const vMax = (P.maxRpm / RPM / P.gearRatio) * P.wheelRadiusRear;
  const r = new Rig().rolling(vMax + 1);
  let lim = 0;
  r.run(0.15, full, (s) => (lim = Math.max(lim, s.limiter)));
  const off = new Rig().rolling(vMax + 1).run(0.15, idle);
  const normal = new Rig().rolling(25).run(0.3, full);
  check('corte: a fundo nas maxRpm', lim > 0.9, lim.toFixed(2));
  check('corte: só com gás e só no corte', off.limiter < 0.01 && normal.limiter < 0.01);
}

// 7) pneus por piso: rolar com a cor do piso, corretores ao ritmo das riscas, gravilha a estalar
for (const id of ['asphalt', 'grass', 'looseDirt', 'kerb'] as SurfaceId[]) {
  const r = new Rig(id).rolling(18);
  const s = r.run(0.5, { throttle: 0.4, brake: 0, steer: 0 });
  check(`${KART.surfaces[id].name}: rolar com o tom do piso`, Math.abs(s.rollFreq - KART_TYRE_PROFILES[id].rollFreq) < 1 && s.rollGain > 0.05, `${s.rollFreq.toFixed(0)} Hz, ${s.rollGain.toFixed(2)}`);
  if (id === 'kerb')
    check('corretor: trepida a velocidade / risca', s.rumbleGain > 0.5 && Math.abs(s.rumbleRate - r.kart.speed / KART.audio.kerbStripe) < 1e-6, `${s.rumbleGain.toFixed(2)} a ${s.rumbleRate.toFixed(1)} Hz`);
  else check(`${KART.surfaces[id].name}: sem trepidação`, s.rumbleGain === 0);
  if (id === 'looseDirt') check('gravilha: estala', s.crackleGain > 0.2, s.crackleGain.toFixed(2));
  if (id === 'asphalt') check('asfalto a direito: os slicks não chiam', s.slideGain < 0.05 && s.crackleGain === 0, s.slideGain.toFixed(3));
}
// asfalto: travar a fundo a curvar solta a traseira e os slicks chiam com o tom do asfalto
{
  const r = new Rig('asphalt').rolling(20);
  r.run(0.3, { throttle: 0.6, brake: 0, steer: 1 });
  let slide = 0;
  let freq = 0;
  r.run(0.8, { throttle: 0, brake: 1, steer: 1 }, (s) => {
    if (s.slideGain > slide) {
      slide = s.slideGain;
      freq = s.slideFreq;
    }
  });
  check('asfalto a travar em curva: slicks a chiar', slide > 0.15, slide.toFixed(2));
  check('asfalto a travar em curva: tom do asfalto', Math.abs(freq - KART_TYRE_PROFILES.asphalt.slideFreq) < 1, `${freq.toFixed(0)} Hz`);
}

// 8) parede de pneus: escala do kart; raspar só encostado
{
  check('impacto kart: toque de nada calado', impactGain(0.4, KART.audio) === 0);
  check('impacto kart: metade a ~3,5 m/s, cheio aos 6,5', Math.abs(impactGain(3.5, KART.audio) - 0.5) < 1e-9 && impactGain(6.5, KART.audio) === 1);
  const r = new Rig().rolling(15);
  r.run(0.2, full);
  const away = r.sound.update(DT, r.kart, r.surfaces, false).scrapeGain;
  const on = r.sound.update(DT, r.kart, r.surfaces, true).scrapeGain;
  check('raspar: só encostado', away === 0 && on > 0.8, on.toFixed(2));
}

// 9) condução ao calhas (comandos e pisos aleatórios): tudo finito e dentro dos limites
{
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const r = new Rig();
  const ids: SurfaceId[] = ['asphalt', 'kerb', 'grass', 'looseDirt'];
  let bad = '';
  const input: VehicleInput = { throttle: 0, brake: 0, steer: 0 };
  let nextChange = 0;
  r.run(40, input, (s, _k, t) => {
    if (t >= nextChange) {
      nextChange = t + 0.2 + rnd() * 1.5;
      input.throttle = rnd() < 0.6 ? 1 : rnd() * 0.5;
      input.brake = rnd() < 0.2 ? rnd() : 0;
      input.steer = rnd() < 0.5 ? 0 : (rnd() * 2 - 1);
      for (let i = 0; i < 4; i++) r.surfaces[i] = KART.surfaces[ids[Math.floor(rnd() * ids.length)]];
    }
    if (bad) return;
    for (const [key, v] of Object.entries(s)) {
      if (typeof v !== 'number') continue;
      if (!Number.isFinite(v)) bad = `${key} = ${v} aos ${t.toFixed(2)} s`;
    }
    const unit = [s.throttle, s.pipe, s.overrun, s.fourStroke, s.jitter, s.limiter, s.clutchSlip, s.engineGain, s.intakeGain];
    if (unit.some((v) => v < 0 || v > 1)) bad = `nível fora de 0..1 aos ${t.toFixed(2)} s`;
    if (s.firing < 10 || s.firing > 300) bad = `explosões ${s.firing.toFixed(1)} Hz aos ${t.toFixed(2)} s`;
    if (s.exhaustTone < 200 || s.exhaustTone > 5000 || s.popRate < 0 || s.popRate > 20) bad = `tom/estalidos fora aos ${t.toFixed(2)} s`;
    if (s.rollGain > 1 || s.slideGain > 1 || s.crackleGain > 1.5 || s.rumbleGain > 1 || s.scrapeGain > 1) bad = `pneus fora aos ${t.toFixed(2)} s`;
  });
  check('40 s ao calhas: sem NaN e níveis dentro dos limites', bad === '', bad);
  r.sound.reset();
  check('reset: volta ao ralenti calado', r.sound.state.engineGain === 0 && r.sound.state.rpm === 2500);
}

// 10) som de bordo (câmara de bordo): camadas do cockpit pelos sinais da física
{
  const base: CockpitSoundInput = { onboard: true, speed: 0, rpm: 2500, throttle: 0, impact: 0, surfaceRough: 0, vibration: 0, frontSlip: 0, rearSlip: 0, steeringTorque: 0, offTrack: 0 };
  const run = (m: CockpitSoundModel, input: Partial<CockpitSoundInput>, seconds = 1, each?: (s: CockpitSoundState, t: number) => void) => {
    let s = m.state;
    for (let t = 0; t < seconds; t += 1 / 60) {
      s = m.update(1 / 60, { ...base, ...input });
      each?.(s, t);
    }
    return { ...s };
  };
  // fora da câmara de bordo: tudo calado e o motor no sítio de sempre (a mistura da perseguição não muda)
  const chase = run(new CockpitSoundModel(), { onboard: false, speed: 30, rpm: 14000, throttle: 1, surfaceRough: 1, vibration: 1, frontSlip: 1.5, offTrack: 1, impact: 1 });
  check('bordo: na perseguição as camadas de bordo calam-se', chase.onboard === 0 && chase.chainGain === 0 && chase.windGain === 0 && chase.rattleGain === 0 && chase.scrubGain === 0 && chase.gritGain === 0 && chase.kerbHit === 0);
  check('bordo: na perseguição motor ao centro e sem capacete', chase.enginePan === 0 && chase.engineNear === 0 && chase.helmetCut === 20000);
  // troca de câmara: entra em ~0,3 s, sem saltos
  let jump = 0;
  let prev = 0;
  const m = new CockpitSoundModel();
  run(m, { speed: 20 }, 0.5, (s) => {
    jump = Math.max(jump, s.onboard - prev);
    prev = s.onboard;
  });
  check('bordo: entra suave (sem estalos)', jump < 0.2 && m.state.onboard > 0.95, `degrau máx. ${jump.toFixed(3)}`);
  const on = run(new CockpitSoundModel(), { speed: 20, rpm: 12000, throttle: 1 });
  check('bordo: motor à direita, perto e atrás', on.enginePan > 0.2 && on.enginePan < 0.6 && on.engineNear > 0 && on.engineBehind < 0, `pan ${on.enginePan.toFixed(2)}`);
  check('bordo: capacete abafa os agudos', on.helmetCut < 9000 && on.helmetCut > 4000, `${on.helmetCut.toFixed(0)} Hz`);
  check('corrente: dentes × rotação do motor', Math.abs(on.chainFreq - (12000 / 60) * PINION_TEETH) < 1 && on.chainGain > 0.5, `${on.chainFreq.toFixed(0)} Hz, ${on.chainGain.toFixed(2)}`);
  // vento ∝ v²
  const w10 = run(new CockpitSoundModel(), { speed: 10 }).windGain;
  const w20 = run(new CockpitSoundModel(), { speed: 20 }).windGain;
  const w0 = run(new CockpitSoundModel(), { speed: 0 }).windGain;
  check('vento: parado calado, cresce com o quadrado da velocidade', w0 === 0 && Math.abs(w20 / w10 - 4) < 0.05, `${w10.toFixed(3)} → ${w20.toFixed(3)}`);
  // pneus da frente: só perto do pico e com velocidade
  const grip = run(new CockpitSoundModel(), { speed: 20, frontSlip: 0.5 }).scrubGain;
  const scrub = run(new CockpitSoundModel(), { speed: 20, frontSlip: 1.3 }).scrubGain;
  check('arrastar da frente: só perto do pico', grip === 0 && scrub > 0.8, `${grip.toFixed(2)} → ${scrub.toFixed(2)}`);
  // matraquear: asfalto liso a direito pouco; corretor muito
  const smooth = run(new CockpitSoundModel(), { speed: 25, rpm: 13000, throttle: 1 }).rattleGain;
  const kerb = run(new CockpitSoundModel(), { speed: 25, rpm: 13000, throttle: 1, surfaceRough: 1, vibration: 1 }).rattleGain;
  check('chassis: matraqueia no corretor, quase nada no liso', smooth < 0.1 && kerb > 0.7, `${smooth.toFixed(2)} → ${kerb.toFixed(2)}`);
  // pedras/relva no fundo: só fora de pista
  const grass = run(new CockpitSoundModel(), { speed: 18, offTrack: 1, surfaceRough: 0.6 }).gritGain;
  check('pedras e relva no fundo: só fora de pista', run(new CockpitSoundModel(), { speed: 18 }).gritGain === 0 && grass > 0.4, grass.toFixed(2));
  // pancadas: uma por subida, não repete a mesma
  const mk = new CockpitSoundModel();
  let hits = 0;
  let maxHit = 0;
  let impact = 0;
  for (let i = 0; i < 120; i++) {
    impact = i === 10 || i === 70 ? 0.9 : impact * 0.8;
    const s = mk.update(1 / 60, { ...base, speed: 20, impact });
    if (s.kerbHit > 0) {
      hits++;
      maxHit = Math.max(maxHit, s.kerbHit);
    }
  }
  check('pancadas: uma por corretor', hits === 2 && maxHit <= 1, `${hits} pancadas, máx. ${maxHit.toFixed(2)}`);
  // ao calhas: finito e dentro dos limites
  let seed = 11;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const mr = new CockpitSoundModel();
  let bad = '';
  for (let i = 0; i < 6000 && !bad; i++) {
    const s = mr.update(rnd() < 0.02 ? 0.3 : 1 / 60, {
      onboard: rnd() < 0.9,
      speed: rnd() * 45,
      rpm: rnd() < 0.01 ? NaN : rnd() * 17000,
      throttle: rnd(),
      impact: rnd() < 0.05 ? rnd() : 0,
      surfaceRough: rnd() < 0.5 ? 0 : rnd(),
      vibration: rnd(),
      frontSlip: rnd() * 3,
      rearSlip: rnd() * 3,
      steeringTorque: rnd() * 2 - 1,
      offTrack: rnd() < 0.7 ? 0 : rnd(),
    });
    for (const [key, v] of Object.entries(s)) if (!Number.isFinite(v)) bad = `${key} = ${v}`;
    const unit = [s.onboard, s.chainGain, s.rattleGain, s.scrubGain, s.gritGain, s.windGain, s.kerbHit];
    if (unit.some((v) => v < 0 || v > 1)) bad = `nível fora de 0..1 (${unit.map((v) => v.toFixed(2)).join(' ')})`;
    if (Math.abs(s.enginePan) > 1 || s.chainFreq < 80 || s.chainFreq > 4000 || s.helmetCut < 1000 || s.helmetCut > 20000 || s.windFreq > 2000) bad = 'frequências/estéreo fora dos limites';
  }
  check('bordo, 100 s ao calhas (com NaN à entrada): finito e dentro dos limites', bad === '', bad);
}

if (failures) {
  console.log(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log('\nTudo OK');
