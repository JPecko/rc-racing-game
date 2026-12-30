import type { DriverFrame } from './kart/rig';
import { tune } from './kart/tuning';

/**
 * Cabeça do piloto para a câmara de bordo (kart): o que o olho faz em cima do
 * kart, separado em camadas, todas pequenas e filtradas como um pescoço e um
 * olhar humanos (a referência são as câmaras de capacete do karting e os
 * simuladores, não uma câmara de ação presa ao chassis):
 *
 *  1. **inércia da cabeça** (mola-amortecedor de ~1,8 Hz, quase crítica): vai
 *     para a frente a travar, para trás a acelerar e para fora da curva com a
 *     força lateral — 1 a 2 cm por g, com limites;
 *  2. **aceno**: a cabeça baixa um pouco a travar e sobe a acelerar (≈0,6°/g);
 *  3. **pancadas e piso** (mola de ~6 Hz, mais amortecida): os corretores dão
 *     um solavanco vertical de alguns mm; relva e terra uma trepidação fina;
 *  4. **estabilização do olhar** (reflexo vestíbulo-ocular): a rotação do
 *     chassis quase não chega à vista (o horizonte fica direito) — passa só a
 *     inclinação deliberada da cabeça para dentro da curva e uma fração pequena
 *     da atitude lenta do chassis; o tremor rápido fica no kart e no volante.
 *
 * Saídas no referencial do kart sem inclinação (x frente, y cima, z direita).
 * Só contas (sem three.js): testável em Node.
 */

/** sinais da física que a cabeça lê (os mesmos da animação do piloto) */
export type HeadSignals = Pick<DriverFrame, 'accelLong' | 'accelLat' | 'impact' | 'surfaceRough' | 'vibration' | 'speed' | 'bodyPitch' | 'bodyRoll'> & { readonly chassisTwist?: number };

const G = 9.81;

/** parâmetros afináveis (?tune, grupo "câmara de bordo") */
export const HEAD = {
  longGain: tune('câmara de bordo', 'frente/trás (m/g)', 0.014, 0, 0.05, 0.001),
  latGain: tune('câmara de bordo', 'lateral (m/g)', 0.009, 0, 0.04, 0.001),
  transMax: tune('câmara de bordo', 'desvio máx. (m)', 0.03, 0, 0.08, 0.002),
  neckHz: tune('câmara de bordo', 'pescoço (Hz)', 1.8, 0.6, 5, 0.05),
  neckDamp: tune('câmara de bordo', 'pescoço amortecimento', 0.8, 0.2, 1.5, 0.01),
  nod: tune('câmara de bordo', 'aceno (rad/g)', 0.011, 0, 0.05, 0.001),
  bumpGain: tune('câmara de bordo', 'pancada (m/s)', 0.4, 0, 1.5, 0.01),
  roughGain: tune('câmara de bordo', 'trepidação do piso (m)', 0.003, 0, 0.01, 0.0001),
  bumpHz: tune('câmara de bordo', 'pancada (Hz)', 6, 2, 14, 0.1),
  bumpDamp: tune('câmara de bordo', 'pancada amortecimento', 0.55, 0.1, 1.5, 0.01),
  /** 1 = horizonte sempre direito; 0 = câmara presa ao chassis */
  stabPitch: tune('câmara de bordo', 'estabilização picada', 0.85, 0, 1, 0.01),
  stabRoll: tune('câmara de bordo', 'estabilização rolamento', 0.9, 0, 1, 0.01),
  /** rotação rápida que passa (o resto o olho compensa) */
  shakeRot: tune('câmara de bordo', 'tremor rotação (rad)', 0.0008, 0, 0.01, 0.0001),
  /** olhar mais para baixo do que a pose de repouso (rad): enquadra o volante, o painel e as luvas */
  lookDown: tune('câmara de bordo', 'olhar para baixo extra (rad)', 0.05, -0.1, 0.2, 0.005),
  /** alisamento da guinada/inclinação da cabeça vindas do rig do piloto (s) */
  headSmooth: tune('câmara de bordo', 'alisamento da cabeça (s)', 0.09, 0.005, 0.4, 0.005),
  /**
   * olho do rig do piloto (quando existe): já vem filtrado (3,2 Hz) e com a cabeça a
   * contrariar 60 % da atitude do chassis; aqui só se tira mais uma parte dessa atitude,
   * sem atraso nenhum (o horizonte fica com ~15 % da arfagem e ~10 % do rolamento)
   */
  eyeStabPitch: tune('câmara de bordo', 'olho: estabilização extra picada', 0.25, 0, 0.4, 0.01),
  eyeStabRoll: tune('câmara de bordo', 'olho: estabilização extra rolamento', 0.3, 0, 0.4, 0.01),
  /**
   * a roda de trás no ar levanta e inclina o chassis: o olho, 0,8 m acima do eixo, sobe e
   * anda de lado ~2–3 cm de repente; o tronco e o pescoço absorvem parte (sem atraso)
   */
  eyeLiftAbsorb: tune('câmara de bordo', 'olho: absorve o levantar da roda', 0.5, 0, 1, 0.05),
};

/** oscilador amortecido de 2.ª ordem (passos internos curtos: estável a qualquer dt) */
export class Spring {
  x = 0;
  v = 0;
  step(target: number, dt: number, hz: number, zeta: number): number {
    const w = 2 * Math.PI * hz;
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      // semi-implícito (simplético): estável para w·h < 2
      this.v += (w * w * (target - this.x) - 2 * zeta * w * this.v) * h;
      this.x += this.v * h;
    }
    if (!Number.isFinite(this.x) || !Number.isFinite(this.v)) this.x = this.v = 0;
    return this.x;
  }
  reset(x = 0): void {
    this.x = x;
    this.v = 0;
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export class OnboardHead {
  /** m, deslocamento do olho (kart sem inclinação: x frente, y cima, z direita) */
  dx = 0;
  dy = 0;
  dz = 0;
  /** rad, picada (+ = olha para cima) e rolamento (+ = cabeça para a direita) a somar à vista */
  pitch = 0;
  roll = 0;
  private readonly sx = new Spring();
  private readonly sz = new Spring();
  private readonly sy = new Spring();
  private readonly sNod = new Spring();
  private lastImpact = 0;
  private time = 0;
  /** atitude lenta do chassis (a parte que o olho deixa passar) */
  private slowPitch = 0;
  private slowRoll = 0;

  reset(): void {
    for (const s of [this.sx, this.sz, this.sy, this.sNod]) s.reset();
    this.dx = this.dy = this.dz = this.pitch = this.roll = 0;
    this.lastImpact = 0;
    this.slowPitch = this.slowRoll = 0;
  }

  /**
   * `intensity`: 0..1,5 (definição do jogador). Com `ghost`/sem física os
   * sinais vêm a zero e a cabeça fica quieta.
   */
  update(dt: number, s: HeadSignals, intensity: number): void {
    if (dt <= 0) return;
    this.time += dt;
    const k = Math.max(0, intensity);
    const max = HEAD.transMax.value;
    // 1. inércia: a travar (accelLong < 0) a cabeça vai para a frente; curva à esquerda (accelLat > 0) → para a direita
    const tx = clamp((-s.accelLong / G) * HEAD.longGain.value, -max, max);
    const tz = clamp((s.accelLat / G) * HEAD.latGain.value, -max, max);
    const hz = HEAD.neckHz.value;
    const z = HEAD.neckDamp.value;
    this.dx = this.sx.step(tx, dt, hz, z) * k;
    this.dz = this.sz.step(tz, dt, hz, z) * k;
    // 2. aceno: a travar baixa, a acelerar sobe
    this.pitch = this.sNod.step(clamp((s.accelLong / G) * HEAD.nod.value, -0.03, 0.03), dt, hz * 1.2, z) * k;

    // 3. pancadas (subida da pancada → impulso de velocidade) e trepidação do piso
    const di = s.impact - this.lastImpact;
    this.lastImpact = s.impact;
    if (di > 0.02) this.sy.v += HEAD.bumpGain.value * Math.min(1, di);
    const sf = Math.min(1, s.speed / 15);
    const t = this.time;
    // ruído de banda larga (somas de senos incomensuráveis, 7–19 Hz) — a mola filtra o resto
    const n = 0.5 * Math.sin(t * 46.1) + 0.3 * Math.sin(t * 74.9 + 1.7) + 0.2 * Math.sin(t * 119.3 + 4.1);
    const rough = HEAD.roughGain.value * s.surfaceRough * sf * n;
    this.dy = clamp(this.sy.step(rough, dt, HEAD.bumpHz.value, HEAD.bumpDamp.value), -0.015, 0.015) * k;

    // 4. o olho estabiliza: só a atitude lenta do chassis passa, e só uma fração
    const ks = 1 - Math.exp(-dt / 0.35);
    this.slowPitch += (s.bodyPitch - this.slowPitch) * ks;
    this.slowRoll += (s.bodyRoll - this.slowRoll) * ks;
    // tremor rápido de rotação que sobra (proporcional à vibração), muito pequeno
    const shake = HEAD.shakeRot.value * s.vibration * k;
    const n2 = Math.sin(t * 57.3 + 0.4) * 0.6 + Math.sin(t * 91.7 + 2.2) * 0.4;
    const n3 = Math.sin(t * 63.1 + 1.1) * 0.6 + Math.sin(t * 83.9 + 3.3) * 0.4;
    // bodyPitch > 0 = nariz para baixo (a malha roda −bodyPitch em Z): a vista baixa
    this.pitch += -this.slowPitch * (1 - HEAD.stabPitch.value) + shake * n2;
    this.roll = this.slowRoll * (1 - HEAD.stabRoll.value) + shake * n3;
  }
}

/**
 * Sinais da física do kart (o `DriverFrame` que a malha do kart monta para o
 * piloto), só leitura. A malha guarda-os num campo privado (`frame`): lê-se por
 * aqui com verificação, para a câmara, o som e o pó usarem exatamente os mesmos
 * eventos da animação. Sem kart (RC) devolve null.
 */
export function driverSignals(mesh: unknown): Readonly<DriverFrame> | null {
  const f = (mesh as { frame?: Partial<DriverFrame> } | null)?.frame;
  if (!f || typeof f.impact !== 'number' || typeof f.accelLong !== 'number' || typeof f.surfaceRough !== 'number') return null;
  return f as DriverFrame;
}
