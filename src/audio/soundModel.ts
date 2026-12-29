import type { Vehicle } from '../physics/vehicle';
import { RC } from '../discipline/rc';
import type { AudioScale } from '../discipline/types';
import type { Surface, SurfaceId } from '../physics/surfaces';

/**
 * Modelo do som do carro, só contas (sem Web Audio, para se testar em Node):
 * do estado do carro saem os níveis e as frequências que o motor de áudio
 * (audio.ts) segue.
 *
 * Buggy 1/10 elétrico (motor brushless):
 *  - parado e sem acelerar não faz barulho nenhum (não há ralenti);
 *  - o zumbido do motor e da transmissão sobe com as rotações, que andam
 *    presas às rodas: patinar a acelerar sobe-as, bloquear a travar corta-as;
 *  - com carga (acelerar ou o travão do variador) o som fica mais cheio e
 *    brilhante; em roda livre fica só o "cantar" da transmissão;
 *  - no arranque o variador "canta" um tom próprio antes de o motor ganhar rotação.
 *
 * Pneus: um ruído de rolar que cresce com a velocidade e outro de deslizar
 * que cresce com o patinar de cada roda, ambos com a cor do piso de cada roda
 * (gravilha que estala na terra solta, chiar no asfalto, roçar na alcatifa,
 * abafado na relva, trepidar nos corretores).
 */

export interface TyreProfile {
  /** nível do rolar (à velocidade de referência) */
  roll: number;
  rollFreq: number;
  rollQ: number;
  /** nível do deslizar (pneu saturado) */
  slide: number;
  slideFreq: number;
  slideQ: number;
  /** estalidos de gravilha (0..1) */
  crackle: number;
  /** trepidação dos corretores (0..1) */
  rumble: number;
}

export const TYRE_PROFILES: Record<SurfaceId, TyreProfile> = {
  clay: { roll: 0.35, rollFreq: 700, rollQ: 0.7, slide: 0.55, slideFreq: 1100, slideQ: 0.9, crackle: 0.25, rumble: 0 },
  looseDirt: { roll: 0.4, rollFreq: 550, rollQ: 0.6, slide: 0.6, slideFreq: 850, slideQ: 0.7, crackle: 0.8, rumble: 0 },
  carpet: { roll: 0.18, rollFreq: 1500, rollQ: 0.6, slide: 0.6, slideFreq: 1900, slideQ: 2, crackle: 0, rumble: 0 },
  asphalt: { roll: 0.22, rollFreq: 2600, rollQ: 0.5, slide: 0.7, slideFreq: 2300, slideQ: 4, crackle: 0.05, rumble: 0 },
  grass: { roll: 0.25, rollFreq: 420, rollQ: 0.5, slide: 0.3, slideFreq: 650, slideQ: 0.6, crackle: 0.05, rumble: 0 },
  kerb: { roll: 0.3, rollFreq: 900, rollQ: 0.8, slide: 0.5, slideFreq: 1400, slideQ: 1.5, crackle: 0, rumble: 1 },
};

/** comprimento de cada faixa dos corretores (m): a trepidação bate a velocidade / isto */
export const KERB_STRIPE = RC.audio.kerbStripe;

export interface SoundState {
  /** rotações do motor, 0..~1.2 (1 = velocidade máxima) */
  rpm: number;
  /** carga do motor, 0..1 (acelerar, travão do variador, marcha-atrás) */
  load: number;
  /** nível do motor */
  motorGain: number;
  /** "canto" do variador no arranque, 0..1 */
  launch: number;
  rollGain: number;
  rollFreq: number;
  rollQ: number;
  slideGain: number;
  slideFreq: number;
  slideQ: number;
  crackleGain: number;
  rumbleGain: number;
  /** Hz */
  rumbleRate: number;
  /** raspar na barreira */
  scrapeGain: number;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

export function emptySoundState(): SoundState {
  return {
    rpm: 0,
    load: 0,
    motorGain: 0,
    launch: 0,
    rollGain: 0,
    rollFreq: 700,
    rollQ: 0.7,
    slideGain: 0,
    slideFreq: 1100,
    slideQ: 1,
    crackleGain: 0,
    rumbleGain: 0,
    rumbleRate: 0,
    scrapeGain: 0,
  };
}

/** quanto uma roda está a deslizar para o som (0 = agarrada, 1 = saturada) */
export function slideAmount(slip: number): number {
  return clamp((slip - 0.85) / 0.5);
}

/** nível do toque na barreira pela velocidade de impacto (m/s) */
export function impactGain(speed: number, scale: AudioScale = RC.audio): number {
  return clamp((speed - scale.impactFrom) / scale.impactRange);
}

export class SoundModel {
  readonly state = emptySoundState();

  /** `scale`: medidas da disciplina (riscas do corretor) */
  constructor(private readonly scale: AudioScale = RC.audio) {}

  /**
   * `dt`: tempo desde a última chamada (s); `surfaces`: piso de cada roda (FL,
   * FR, RL, RR); `touching`: o carro está encostado a uma barreira.
   */
  update(dt: number, car: Vehicle, surfaces: readonly Surface[], touching = false): SoundState {
    const s = this.state;
    const p = car.body;
    const u = Math.abs(car.forwardSpeed);
    const speed = car.speed;
    const w = car.wheels;
    const avgSlip = (w[0].slip + w[1].slip + w[2].slip + w[3].slip) / 4;

    // --- motor: rotações presas às rodas ---
    const base = u / p.topSpeed;
    // patinar a acelerar (4×4: todas as rodas)
    const spin = car.throttle > 0.05 ? clamp(avgSlip - 1) * car.throttle : 0;
    // bloquear a travar: as rodas param e o motor com elas
    const lock = car.brake > 0.3 && !car.reversing ? clamp(avgSlip - 1) * car.brake : 0;
    const target = clamp((base * (1 + 0.6 * spin) + 0.25 * spin) * (1 - 0.85 * lock), 0, 1.2);
    // inércia do motor: sobe um pouco mais depressa do que desce
    const tc = target > s.rpm ? 0.035 : 0.06;
    s.rpm += (target - s.rpm) * (1 - Math.exp(-dt / tc));
    if (s.rpm < 1e-4) s.rpm = 0;

    const braking = car.brake > 0.01 && !car.reversing ? car.brake * 0.6 : 0;
    const reverse = car.reversing ? car.brake : 0;
    const loadTarget = Math.max(car.throttle, braking, reverse);
    s.load += (loadTarget - s.load) * (1 - Math.exp(-dt / 0.03));
    // parado e sem rodar, silêncio; com rotação, a transmissão canta mesmo sem carga
    s.motorGain = Math.pow(clamp(s.rpm / 1.0), 0.6) * (0.3 + 0.7 * s.load);
    s.launch = clamp(loadTarget) * clamp(1 - s.rpm / 0.12);

    // --- pneus ---
    const sf = clamp(speed / 10, 0, 1.2);
    let roll = 0;
    let rollF = 0;
    let rollQ = 0;
    let slide = 0;
    let slideW = 0;
    let slideF = 0;
    let slideQ = 0;
    let crackle = 0;
    let rumble = 0;
    // a patinar parado também se ouve (as rodas rodam)
    const slideSpeed = clamp(Math.max(speed, s.rpm * p.topSpeed) / 2.5);
    for (let i = 0; i < 4; i++) {
      const prof = TYRE_PROFILES[surfaces[i]?.id ?? 'clay'];
      roll += prof.roll * sf;
      rollF += prof.rollFreq;
      rollQ += prof.rollQ;
      const a = slideAmount(w[i].slip) * slideSpeed;
      slide += prof.slide * a;
      slideW += a;
      slideF += prof.slideFreq * (a + 1e-3);
      slideQ += prof.slideQ * (a + 1e-3);
      crackle += prof.crackle * Math.max(sf, a) * (0.6 + a);
      rumble += prof.rumble * clamp(speed / 3);
    }
    s.rollGain = roll / 4;
    s.rollFreq = rollF / 4;
    s.rollQ = rollQ / 4;
    s.slideGain = slide / 4;
    s.slideFreq = slideF / (slideW + 4e-3);
    s.slideQ = slideQ / (slideW + 4e-3);
    s.crackleGain = crackle / 4;
    s.rumbleGain = rumble / 4;
    s.rumbleRate = speed / this.scale.kerbStripe;
    s.scrapeGain = touching ? clamp(speed / 6) : 0;
    return s;
  }

  reset(): void {
    Object.assign(this.state, emptySoundState());
  }
}
