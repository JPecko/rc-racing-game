import { type TuneParam, tune } from '../tuning';

/**
 * Camadas de animação do piloto: cada uma é uma mola-amortecedor de 2.ª ordem
 * (massa m, rigidez k, amortecimento c: m·x″ + c·x′ + k·x = F), afinada pelos
 * três números que se veem e sentem melhor:
 *  - `freq` (Hz) = √(k/m) / 2π — quão depressa a camada responde/oscila
 *  - `amort` (ζ) = c / (2√(k·m)) — < 1 balança, 1 sem ultrapassar
 *  - `ganho` = 1/k — amplitude por unidade de força (rad ou m por g, por 1 de binário…)
 * As camadas são independentes (cada uma com o seu estado) mas ligadas: as
 * forças vêm da física (`DriverFrame`) e o resultado de umas entra nas outras
 * (a tensão muscular, por exemplo, mexe no aperto, nos ombros e nos cotovelos).
 * Todos os parâmetros ficam no painel `?tune`.
 */

/** mola-amortecedor de 2.ª ordem (integração semi-implícita em sub-passos de ≤ 8 ms) */
export class Spring {
  x = 0;
  v = 0;
  step(target: number, dt: number, freqHz: number, zeta: number): number {
    if (dt <= 0) return this.x;
    const w = freqHz * 6.2832;
    const n = Math.ceil(dt / 0.008);
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = w * w * (target - this.x) - 2 * zeta * w * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  /** pancada: soma velocidade (m/s ou rad/s) sem mexer na posição */
  kick(dv: number): void {
    this.v += dv;
  }
  reset(x = 0): void {
    this.x = x;
    this.v = 0;
  }
}

/** uma camada: freq/amort/ganho no painel e `n` canais com estado próprio */
export class Layer {
  readonly freq: TuneParam;
  readonly damp: TuneParam;
  readonly gain: TuneParam;
  private readonly ch: Spring[] = [];
  constructor(
    readonly group: string,
    def: { freq: number; damp: number; gain: number; gainMax?: number; freqMax?: number },
    n = 1,
  ) {
    this.freq = tune(group, 'freq (Hz)', def.freq, 0.2, def.freqMax ?? 20);
    this.damp = tune(group, 'amort ζ', def.damp, 0.05, 2);
    this.gain = tune(group, 'ganho', def.gain, 0, def.gainMax ?? Math.max(1, def.gain * 4));
    for (let i = 0; i < n; i++) this.ch.push(new Spring());
  }
  /** canal i: segue `force × ganho` (freqMul ajusta a frequência por piloto) */
  step(i: number, force: number, dt: number, freqMul = 1): number {
    return this.ch[i].step(force * this.gain.value, dt, this.freq.value * freqMul, this.damp.value);
  }
  /** canal i: segue um alvo já com unidades (sem o ganho) */
  follow(i: number, target: number, dt: number, freqMul = 1): number {
    return this.ch[i].step(target, dt, this.freq.value * freqMul, this.damp.value);
  }
  kick(i: number, dv: number): void {
    this.ch[i].kick(dv * this.gain.value);
  }
  value(i: number): number {
    return this.ch[i].x;
  }
  reset(i: number, x = 0): void {
    this.ch[i].reset(x);
  }
}

/** ruído de banda estreita (soma de dois senos com fases próprias), −1..1, sem alocações */
export class Noise {
  private readonly ph: Float32Array;
  constructor(rnd: () => number, n = 12) {
    this.ph = new Float32Array(n);
    for (let i = 0; i < n; i++) this.ph[i] = rnd() * Math.PI * 2;
  }
  at(t: number, f: number, k: number): number {
    const ph = this.ph;
    const n = ph.length;
    return Math.sin(t * f * 6.2832 + ph[k % n]) * 0.6 + Math.sin(t * f * 1.73 * 6.2832 + ph[(k + 5) % n]) * 0.4;
  }
}
