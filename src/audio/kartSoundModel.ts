import type { Vehicle } from '../physics/vehicle';
import type { AudioScale } from '../discipline/types';
import type { Surface, SurfaceId } from '../physics/surfaces';
import { slideAmount, type SoundState, type TyreProfile } from './soundModel';

/**
 * Modelo do som do kart 125 cc 2 tempos (tipo X30/Rotax), só contas (sem Web
 * Audio, para se testar em Node). Como o do RC (soundModel.ts), do estado do
 * veículo saem níveis e frequências que a síntese (kartVoice.ts) segue; aqui o
 * motor ouve-se pelas **rpm reais do motor** (`Kart.rpm`), não pela velocidade:
 *
 *  - um 2 tempos dispara uma vez por volta: a frequência de explosão é rpm/60
 *    (ralenti ~2500 rpm ≈ 42 Hz, corte às 16 000 ≈ 267 Hz), e o timbre vem
 *    das harmónicas do escape;
 *  - **"entrar no escape"**: na banda de potência (~11–15 mil rpm) a panela de
 *    expansão ressoa e o som fica mais forte, áspero e brilhante;
 *  - com carga (acelerar) o som é cheio; a levantar o pé, acima do ralenti, o
 *    motor "quatro-tempeia" (falha explosões alternadas), irregular, com
 *    estalidos no escape logo a seguir a levantar, e o travão-motor;
 *  - a embraiagem centrífuga a patinar no arranque: as rpm sobem à frente das
 *    rodas e caem quando ela agarra. Não se inventa nada: lê-se
 *    `Kart.clutchLocked` e as rpm do motor contra as do eixo;
 *  - o corte de ignição às `maxRpm` gagueja.
 *
 * Pneus slick: os mesmos campos do RC (o mesmo sintetizador de pneus de
 * audio.ts), com perfis do kart por piso e às velocidades do kart.
 */

/** o que o modelo lê do motor do kart (o `Kart` tem isto tudo) */
export interface TwoStrokeEngine {
  rpm: number;
  clutchLocked: boolean;
  /** rad/s do eixo traseiro */
  omega: number;
  params: { idleRpm: number; maxRpm: number; gearRatio: number; clutchEngageRpm: number; wheelRadiusRear: number };
}

/** os campos dos pneus e da barreira, iguais aos do RC (mesma síntese) */
export type TyreSoundState = Pick<
  SoundState,
  'rollGain' | 'rollFreq' | 'rollQ' | 'slideGain' | 'slideFreq' | 'slideQ' | 'crackleGain' | 'rumbleGain' | 'rumbleRate' | 'scrapeGain'
>;

export interface KartSoundState extends TyreSoundState {
  kind: 'twoStroke';
  /** rpm do motor (seguidas com uma inércia curta) */
  rpm: number;
  /** Hz, explosões por segundo (= rpm/60) */
  firing: number;
  /** acelerador, 0..1 */
  throttle: number;
  /** "no escape": ressonância da panela de expansão, 0..1 */
  pipe: number;
  /** pé levantado com rotação (travão-motor), 0..1 */
  overrun: number;
  /** falhas alternadas (quatro-tempear), 0..1 */
  fourStroke: number;
  /** irregularidade de ciclo para ciclo, 0..1 */
  jitter: number;
  /** estalidos do escape por segundo (média; o sintetizador sorteia-os) */
  popRate: number;
  /** corte de ignição, 0..1 */
  limiter: number;
  /** embraiagem a patinar, 0..1 */
  clutchSlip: number;
  /** nível do motor, 0..1 */
  engineGain: number;
  /** Hz, corte do filtro do escape (o brilho) */
  exhaustTone: number;
  /** admissão (caixa de ar), nível e Hz */
  intakeGain: number;
  intakeFreq: number;
}

/** perfis dos slicks por piso (os ids são os do RC; a argila e a alcatifa não existem no kart, mas respondem) */
export const KART_TYRE_PROFILES: Record<SurfaceId, TyreProfile> = {
  asphalt: { roll: 0.16, rollFreq: 1100, rollQ: 0.5, slide: 0.75, slideFreq: 1350, slideQ: 5, crackle: 0, rumble: 0 },
  kerb: { roll: 0.3, rollFreq: 700, rollQ: 0.8, slide: 0.55, slideFreq: 1100, slideQ: 2, crackle: 0, rumble: 1 },
  grass: { roll: 0.3, rollFreq: 320, rollQ: 0.5, slide: 0.35, slideFreq: 520, slideQ: 0.6, crackle: 0.08, rumble: 0 },
  looseDirt: { roll: 0.42, rollFreq: 480, rollQ: 0.6, slide: 0.55, slideFreq: 750, slideQ: 0.7, crackle: 0.9, rumble: 0 },
  clay: { roll: 0.3, rollFreq: 600, rollQ: 0.7, slide: 0.5, slideFreq: 950, slideQ: 0.9, crackle: 0.25, rumble: 0 },
  carpet: { roll: 0.18, rollFreq: 1300, rollQ: 0.6, slide: 0.6, slideFreq: 1600, slideQ: 2, crackle: 0, rumble: 0 },
};

/** m/s de referência do rolar, do deslizar e da trepidação (velocidades de kart) */
const ROLL_REF = 25;
const SLIDE_REF = 8;
const RUMBLE_REF = 8;
const RPM = 60 / (2 * Math.PI);

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function emptyKartSoundState(idleRpm = 2500): KartSoundState {
  return {
    kind: 'twoStroke',
    rpm: idleRpm,
    firing: idleRpm / 60,
    throttle: 0,
    pipe: 0,
    overrun: 0,
    fourStroke: 0,
    jitter: 0,
    popRate: 0,
    limiter: 0,
    clutchSlip: 0,
    engineGain: 0,
    exhaustTone: 500,
    intakeGain: 0,
    intakeFreq: 300,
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

/** valores por omissão de um 125 (se o veículo não tiver motor, fica ao ralenti) */
const DEFAULT_ENGINE: TwoStrokeEngine['params'] = { idleRpm: 2500, maxRpm: 16000, gearRatio: 7.2, clutchEngageRpm: 4500, wheelRadiusRear: 0.14 };

export class KartSoundModel {
  readonly state = emptyKartSoundState();
  /** tempo desde que se levantou o pé (estalidos logo a seguir) */
  private sinceLift = 10;
  private wasOn = false;

  constructor(private readonly scale: AudioScale) {}

  update(dt: number, car: Vehicle, surfaces: readonly Surface[], touching = false): KartSoundState {
    const s = this.state;
    const eng = car as Vehicle & Partial<TwoStrokeEngine>;
    const p = eng.params && 'idleRpm' in eng.params ? eng.params : DEFAULT_ENGINE;
    const rawRpm = eng.rpm ?? p.idleRpm;
    const speed = car.speed;
    const w = car.wheels;

    // --- motor ---
    // inércia curta (a física já tem a da cambota): só tira o serrilhado do passo
    s.rpm += (rawRpm - s.rpm) * (1 - Math.exp(-dt / 0.006));
    if (!Number.isFinite(s.rpm)) s.rpm = p.idleRpm;
    const rpm = s.rpm;
    s.firing = rpm / 60;
    s.throttle += (clamp(car.throttle) - s.throttle) * (1 - Math.exp(-dt / 0.02));
    const thr = s.throttle;
    const frac = clamp(rpm / p.maxRpm);

    // levantar o pé: os estalidos vêm logo a seguir e vão-se espaçando
    const on = thr > 0.5;
    if (this.wasOn && thr < 0.25) {
      this.wasOn = false;
      this.sinceLift = 0;
    } else if (on) this.wasOn = true;
    this.sinceLift += dt;
    const fresh = Math.exp(-this.sinceLift / 0.9);

    // na banda de potência a panela de expansão "acorda"; perto do corte perde um pouco
    s.pipe = smoothstep(10500, 12800, rpm) * (1 - 0.5 * smoothstep(15000, 16000, rpm)) * (0.25 + 0.75 * thr);
    // pé levantado com o motor acima do ralenti: travão-motor e explosões falhadas
    s.overrun = (1 - thr) * smoothstep(3500, 6500, rpm);
    const idleness = (1 - thr) * (1 - smoothstep(p.idleRpm + 300, p.idleRpm + 2500, rpm));
    s.fourStroke = clamp(0.8 * s.overrun + 0.35 * idleness);
    s.jitter = clamp(0.2 + 0.5 * s.overrun + 0.4 * idleness - 0.15 * s.pipe);
    s.popRate = s.overrun * smoothstep(6000, 11000, rpm) * (1.5 + 12 * fresh);

    // corte de ignição: a fundo e encostado às maxRpm
    const limTarget = rawRpm >= p.maxRpm - 150 && thr > 0.5 ? 1 : 0;
    s.limiter += (limTarget - s.limiter) * (1 - Math.exp(-dt / (limTarget > s.limiter ? 0.02 : 0.08)));

    // embraiagem a patinar: o motor vai à frente do eixo
    const axleRpm = Math.abs((eng.omega ?? 0) * p.gearRatio * RPM);
    s.clutchSlip =
      eng.clutchLocked === false && rawRpm > axleRpm
        ? clamp((rawRpm - axleRpm) / Math.max(rawRpm, 1)) * smoothstep(p.clutchEngageRpm - 800, p.clutchEngageRpm + 400, rawRpm) * (0.3 + 0.7 * thr)
        : 0;

    s.engineGain = clamp((0.32 + 0.25 * frac + 0.33 * thr * (0.5 + 0.5 * frac) + 0.12 * s.pipe) * (1 - 0.3 * s.overrun));
    s.exhaustTone = 450 + 300 * frac + 1500 * thr * frac + 1800 * s.pipe - 150 * s.overrun;
    s.intakeGain = thr * (0.15 + 0.85 * frac);
    s.intakeFreq = 260 + 6 * s.firing;

    // --- pneus ---
    const sf = clamp(speed / ROLL_REF, 0, 1.2);
    // a patinar parado também se ouve (o eixo roda)
    const rearSpeed = Math.abs((eng.omega ?? 0) * p.wheelRadiusRear);
    const slideSpeed = clamp(Math.max(speed, rearSpeed) / SLIDE_REF);
    let roll = 0;
    let rollF = 0;
    let rollQ = 0;
    let slide = 0;
    let slideW = 0;
    let slideF = 0;
    let slideQ = 0;
    let crackle = 0;
    let rumble = 0;
    for (let i = 0; i < 4; i++) {
      const prof = KART_TYRE_PROFILES[surfaces[i]?.id ?? 'asphalt'];
      roll += prof.roll * sf;
      rollF += prof.rollFreq;
      rollQ += prof.rollQ;
      // a roda no ar não chia
      const a = (w[i].load > 0 ? slideAmount(w[i].slip) : 0) * slideSpeed;
      slide += prof.slide * a;
      slideW += a;
      slideF += prof.slideFreq * (a + 1e-3);
      slideQ += prof.slideQ * (a + 1e-3);
      crackle += prof.crackle * Math.max(sf, a) * (0.6 + a);
      rumble += prof.rumble * clamp(speed / RUMBLE_REF);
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
    s.scrapeGain = touching ? clamp(speed / 12) : 0;
    return s;
  }

  reset(): void {
    Object.assign(this.state, emptyKartSoundState());
    this.sinceLift = 10;
    this.wasOn = false;
  }
}
