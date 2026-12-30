/**
 * Som de quem vai sentado no kart (câmara de bordo), só contas (sem Web Audio,
 * para se testar em Node). Lê os mesmos sinais da física que animam o piloto e
 * a câmara (`DriverFrame`: pancadas, rugosidade do piso, deslize da frente e de
 * trás, binário da direção, rpm), para o som e a imagem baterem certo:
 *
 *  - **motor ao lado**: o 125 está à direita do banco, à altura da anca, e o
 *    escape sai atrás à direita — na câmara de bordo o motor ouve-se perto, à
 *    direita e ligeiramente atrás (`enginePan`, `engineNear`);
 *  - **corrente**: o zumbido do engrenar da corrente no carreto do motor
 *    (dentes × rotação), mais forte com carga;
 *  - **chassis e direção**: o matraquear dos tirantes, do banco e do painel com
 *    a trepidação do piso (corretores, relva) e as rotações baixas;
 *  - **pneus da frente a arrastar** em curva (perto do pico de aderência e para
 *    lá dele), grave e áspero — não é o chiar da traseira;
 *  - **pancadas** nos corretores (baque no chassis, uma por subida da pancada);
 *  - **gravilha e relva** a bater no fundo e nos pontões;
 *  - **vento** no capacete, a crescer com o quadrado da velocidade, com rajadas;
 *  - **capacete**: um filtro leve (agudos abafados) sobre tudo o que é do kart.
 *
 * Fora da câmara de bordo `onboard` desce a 0 em ~0,3 s: as camadas daqui
 * calam-se e a mistura da perseguição fica exatamente a de sempre.
 */

/** os sinais que o som de bordo lê (os do `DriverFrame` mais o estado do jogo) */
export interface CockpitSoundInput {
  /** a câmara de bordo está ligada */
  onboard: boolean;
  /** m/s */
  speed: number;
  /** rpm do motor */
  rpm: number;
  /** 0..1 */
  throttle: number;
  /** 0..1, pancada deste frame (decai sozinha) */
  impact: number;
  /** 0..1, rugosidade do piso (asfalto 0, relva/terra 0,6, corretor 1) */
  surfaceRough: number;
  /** 0..1, vibração (piso × velocidade) */
  vibration: number;
  /** deslize normalizado dos pneus (1 = no pico) */
  frontSlip: number;
  rearSlip: number;
  /** −1..1, binário de autoalinhamento na direção */
  steeringTorque: number;
  /** a roda (média das quatro) está em relva ou terra (0..1): pedras e relva a bater no fundo */
  offTrack: number;
}

export interface CockpitSoundState {
  /** 0..1, quanto da mistura de bordo está ligada (segue `onboard` devagar) */
  onboard: number;
  /** −1..1, posição do motor no estéreo (+ = direita) */
  enginePan: number;
  /** dB, reforço dos graves do motor por estar perto (corpo transmitido pelo chassis) */
  engineNear: number;
  /** dB, agudos do motor cortados pelo capacete e por estar atrás */
  engineBehind: number;
  /** Hz e nível do engrenar da corrente */
  chainFreq: number;
  chainGain: number;
  /** nível do matraquear do chassis e da direção */
  rattleGain: number;
  /** Hz e nível do arrastar dos pneus da frente */
  scrubFreq: number;
  scrubGain: number;
  /** nível das pedras/relva a bater no chassis */
  gritGain: number;
  /** nível e Hz do vento no capacete */
  windGain: number;
  windFreq: number;
  /** Hz, corte de agudos do capacete (20 000 = sem capacete) */
  helmetCut: number;
  /** pancada a tocar neste frame (0 = nenhuma; senão o ganho 0..1) */
  kerbHit: number;
}

/** dentes do carreto do motor (corrente 219 de um 125 de embraiagem: 10–11) */
export const PINION_TEETH = 11;
/** m/s a que o vento chega ao nível máximo */
const WIND_REF = 30;

const clamp = (v: number, lo = 0, hi = 1) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo);
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function emptyCockpitSoundState(): CockpitSoundState {
  return {
    onboard: 0,
    enginePan: 0,
    engineNear: 0,
    engineBehind: 0,
    chainFreq: 400,
    chainGain: 0,
    rattleGain: 0,
    scrubFreq: 420,
    scrubGain: 0,
    gritGain: 0,
    windGain: 0,
    windFreq: 300,
    helmetCut: 20000,
    kerbHit: 0,
  };
}

export class CockpitSoundModel {
  readonly state = emptyCockpitSoundState();
  private lastImpact = 0;
  /** tempo desde a última pancada a soar (não repetir a mesma) */
  private sinceHit = 10;

  update(dt: number, i: CockpitSoundInput): CockpitSoundState {
    const s = this.state;
    const step = Math.max(0, Math.min(0.25, Number.isFinite(dt) ? dt : 0));
    // a mistura de bordo entra e sai em ~0,3 s (troca de câmara sem estalos)
    s.onboard += ((i.onboard ? 1 : 0) - s.onboard) * (1 - Math.exp(-step / 0.12));
    if (s.onboard < 1e-3 && !i.onboard) s.onboard = 0;
    const o = s.onboard;
    const speed = clamp(i.speed, 0, 60);
    const rpm = clamp(i.rpm, 0, 20000);
    const thr = clamp(i.throttle);
    const sf = clamp(speed / 15);

    // motor perto, à direita e um pouco atrás
    s.enginePan = 0.38 * o;
    s.engineNear = 3 * o;
    s.engineBehind = -4 * o;

    // corrente: dentes do carreto × rotação do motor
    s.chainFreq = clamp((rpm / 60) * PINION_TEETH, 80, 4000);
    s.chainGain = o * clamp(rpm / 14000) * (0.35 + 0.65 * thr) * smoothstep(0.5, 3, speed + thr * 3);

    // chassis e direção: trepidação do piso + vibração do monocilíndrico ao ralenti e em baixo
    const lowRev = 1 - smoothstep(4000, 9000, rpm);
    s.rattleGain = o * clamp(0.55 * clamp(i.vibration) + 0.35 * clamp(i.surfaceRough) * sf + 0.12 * lowRev + 0.25 * clamp(Math.abs(i.steeringTorque)) * clamp(i.surfaceRough + 0.2));

    // pneus da frente a arrastar: a partir de ~80 % do pico, com a velocidade
    const fs = clamp(i.frontSlip, 0, 3);
    s.scrubGain = o * smoothstep(0.75, 1.3, fs) * clamp(speed / 12) * (1 - 0.5 * clamp(i.surfaceRough));
    s.scrubFreq = 320 + 200 * clamp(fs - 0.75, 0, 1) + 6 * speed;

    // pedras e relva no fundo
    s.gritGain = o * clamp(i.offTrack) * clamp(speed / 18) * (0.5 + 0.5 * clamp(i.rearSlip, 0, 2) / 2);

    // vento no capacete (∝ v²), mais agudo com a velocidade
    const w = clamp(speed / WIND_REF, 0, 1.3);
    s.windGain = o * clamp(w * w, 0, 1.3) / 1.3;
    s.windFreq = 180 + 900 * w;

    // capacete: os agudos de tudo o que é do kart ficam abafados
    s.helmetCut = 20000 - (20000 - 5500) * o;

    // pancadas: só na subida da pancada, com um intervalo mínimo
    this.sinceHit += step;
    const di = clamp(i.impact) - this.lastImpact;
    this.lastImpact = clamp(i.impact);
    s.kerbHit = 0;
    if (o > 0.05 && di > 0.08 && this.sinceHit > 0.06) {
      s.kerbHit = clamp(di * 1.4) * o;
      this.sinceHit = 0;
    }
    return s;
  }

  reset(): void {
    Object.assign(this.state, emptyCockpitSoundState());
    this.lastImpact = 0;
    this.sinceHit = 10;
  }
}
