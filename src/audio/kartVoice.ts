import type { KartSoundState } from './kartSoundModel';

/**
 * Síntese do motor 2 tempos do kart (Web Audio, sem ficheiros nem JS por
 * amostra). Segue o `KartSoundState` (kartSoundModel.ts) com rampas curtas.
 *
 *  - **explosões**: um oscilador com uma onda periódica de impulso (as
 *    harmónicas de um impulso de pressão no escape) à frequência de explosão
 *    rpm/60. Um ruído grave na afinação (`detune`) faz a irregularidade de
 *    ciclo para ciclo; uma onda quadrada a metade da frequência abre e fecha o
 *    sinal e faz falhar explosões alternadas (o "quatro-tempear");
 *  - **corpo**: passa-baixo do escape (o brilho sobe com a carga e as rpm) e
 *    uma ressonância grave da panela/silenciador (~420 Hz);
 *  - **escape a cantar**: o mesmo sinal saturado (waveshaper), passa-alto e
 *    uma ressonância a ~2,4 kHz, com nível pelo `pipe` (banda de potência);
 *  - **ruído do escape e da admissão**: ruído filtrado modulado pelas
 *    explosões (o "rasgar" e o "ronco" da caixa de ar);
 *  - **corte de ignição**: o motor todo modulado por uma quadrada de ~22 Hz;
 *  - **embraiagem**: um chiar de atrito leve enquanto patina;
 *  - **estalidos** ao levantar o pé: rajadas curtas sorteadas a `popRate`.
 */
export class KartVoice {
  private readonly fire: OscillatorNode;
  private readonly sub: OscillatorNode;
  private readonly fireAmp: GainNode;
  private readonly subDepth: GainNode;
  private readonly jitterDepth: GainNode;
  private readonly bodyFilter: BiquadFilterNode;
  private readonly bodyGain: GainNode;
  private readonly pipeGain: GainNode;
  private readonly pipeDrive: GainNode;
  private readonly bus: GainNode;
  private readonly limAmp: GainNode;
  private readonly limLfo: OscillatorNode;
  private readonly limDepth: GainNode;
  private readonly exNoiseGain: GainNode;
  private readonly exNoiseFilter: BiquadFilterNode;
  private readonly intakeFilter: BiquadFilterNode;
  private readonly intakeGain: GainNode;
  private readonly clutchGain: GainNode;
  private readonly popBus: GainNode;
  private silent = true;

  constructor(
    private readonly ctx: BaseAudioContext,
    out: AudioNode,
    private readonly noise: AudioBuffer,
  ) {
    const gain = (v = 0) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };
    const filter = (type: BiquadFilterType, freq: number, q = 1, g = 0) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      f.gain.value = g;
      return f;
    };
    const loop = () => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      src.start(0, Math.random() * 1.9);
      return src;
    };

    // saída: corte de ignição → bus do kart
    this.limAmp = gain(1);
    this.limAmp.connect(out);
    this.limLfo = ctx.createOscillator();
    this.limLfo.type = 'square';
    this.limLfo.frequency.value = 22;
    this.limDepth = gain(0);
    this.limLfo.connect(this.limDepth).connect(this.limAmp.gain);
    this.limLfo.start();
    this.bus = gain(0);
    this.bus.connect(this.limAmp);

    // explosões: impulso de pressão (harmónicas a cair devagar, todas em fase)
    const N = 64;
    const real = new Float32Array(N + 1);
    const imag = new Float32Array(N + 1);
    for (let n = 1; n <= N; n++) {
      const a = Math.pow(n, -0.55) * Math.exp(-n / 28);
      // um pouco de assimetria (o impulso não é simétrico): parte em seno
      real[n] = a * 0.85;
      imag[n] = a * 0.35 * (n % 3 === 0 ? -1 : 1);
    }
    const pulse = ctx.createPeriodicWave(real, imag);
    this.fire = ctx.createOscillator();
    this.fire.setPeriodicWave(pulse);
    this.fire.frequency.value = 42;
    this.sub = ctx.createOscillator();
    this.sub.type = 'square';
    this.sub.frequency.value = 21;
    // falhas alternadas: ganho entre 1 − d e 1, ao ritmo de metade das explosões
    this.fireAmp = gain(1);
    this.subDepth = gain(0);
    this.sub.connect(this.subDepth).connect(this.fireAmp.gain);
    this.fire.connect(this.fireAmp);

    // irregularidade de ciclo: ruído abaixo de ~70 Hz na afinação (cêntimos), igual nos dois
    this.jitterDepth = gain(0);
    loop().connect(filter('lowpass', 70, 0.7)).connect(this.jitterDepth);
    this.jitterDepth.connect(this.fire.detune);
    this.jitterDepth.connect(this.sub.detune);

    // corpo do escape
    this.bodyFilter = filter('lowpass', 600, 0.9);
    this.bodyGain = gain(0.9);
    this.fireAmp
      .connect(this.bodyFilter)
      .connect(filter('peaking', 420, 1.2, 6))
      .connect(filter('highpass', 35, 0.7))
      .connect(this.bodyGain)
      .connect(this.bus);

    // escape a cantar: saturado, passa-alto, ressonância da panela, sem estridência em cima
    this.pipeDrive = gain(2.5);
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(2.2 * x) / Math.tanh(2.2);
    }
    shaper.curve = curve;
    this.pipeGain = gain(0);
    this.fireAmp
      .connect(this.pipeDrive)
      .connect(shaper)
      .connect(filter('highpass', 650, 0.7))
      .connect(filter('peaking', 2400, 2.5, 7))
      .connect(filter('lowpass', 5200, 0.7))
      .connect(this.pipeGain)
      .connect(this.bus);

    // ruído do escape modulado pelas explosões
    this.exNoiseFilter = filter('bandpass', 1500, 0.9);
    const exAm = gain(0.35);
    this.fireAmp.connect(gain(0.65)).connect(exAm.gain);
    this.exNoiseGain = gain(0);
    loop().connect(this.exNoiseFilter).connect(exAm).connect(this.exNoiseGain).connect(this.bus);

    // admissão: ruído ressonante, pulsado pelas explosões
    this.intakeFilter = filter('bandpass', 400, 3);
    const inAm = gain(0.4);
    this.fireAmp.connect(gain(0.6)).connect(inAm.gain);
    this.intakeGain = gain(0);
    loop().connect(this.intakeFilter).connect(inAm).connect(this.intakeGain).connect(this.bus);

    // embraiagem a patinar: atrito agudo leve (fora do corte de ignição)
    this.clutchGain = gain(0);
    loop().connect(filter('bandpass', 3100, 5)).connect(this.clutchGain).connect(out);

    this.popBus = gain(1);
    this.popBus.connect(out);

    this.fire.start();
    this.sub.start();
  }

  update(dt: number, s: KartSoundState): void {
    const t = this.ctx.currentTime;
    const k = 0.025;
    const kf = 0.008;
    this.silent = false;
    const f = Math.max(10, s.firing);
    this.fire.frequency.setTargetAtTime(f, t, kf);
    this.sub.frequency.setTargetAtTime(f / 2, t, kf);
    // falhas: o ganho oscila entre 1 − d e 1
    const d = 0.9 * s.fourStroke;
    this.fireAmp.gain.setTargetAtTime(1 - d / 2, t, k);
    this.subDepth.gain.setTargetAtTime(d / 2, t, k);
    // ~±35 cêntimos a fundo de irregularidade (o ruído filtrado tem ~0,03 de amplitude)
    this.jitterDepth.gain.setTargetAtTime(1300 * s.jitter, t, k);

    this.bodyFilter.frequency.setTargetAtTime(s.exhaustTone, t, k);
    this.pipeGain.gain.setTargetAtTime(0.08 + 0.26 * s.pipe, t, k);
    this.pipeDrive.gain.setTargetAtTime(1.5 + 3 * s.pipe + 1.5 * s.throttle, t, k);
    this.exNoiseFilter.frequency.setTargetAtTime(900 + 6 * f, t, k);
    this.exNoiseGain.gain.setTargetAtTime(0.05 + 0.08 * s.pipe + 0.06 * s.overrun, t, k);
    this.intakeFilter.frequency.setTargetAtTime(s.intakeFreq, t, k);
    this.intakeGain.gain.setTargetAtTime(0.1 * s.intakeGain, t, k);
    this.bus.gain.setTargetAtTime(0.5 * s.engineGain, t, k);
    // corte: o ganho oscila entre 1 − l e 1
    const l = 0.85 * s.limiter;
    this.limAmp.gain.setTargetAtTime(1 - l / 2, t, 0.01);
    this.limDepth.gain.setTargetAtTime(l / 2, t, 0.01);
    this.limLfo.frequency.setTargetAtTime(19 + Math.random() * 7, t, 0.02);
    this.clutchGain.gain.setTargetAtTime(0.03 * s.clutchSlip, t, k);

    // estalidos do escape (sorteio por frame)
    if (s.popRate > 0 && Math.random() < 1 - Math.exp(-s.popRate * dt)) this.pop(s);
  }

  /** cala o kart (a pista passou a ser de RC) */
  silence(): void {
    if (this.silent) return;
    this.silent = true;
    const t = this.ctx.currentTime;
    this.bus.gain.setTargetAtTime(0, t, 0.03);
    this.intakeGain.gain.setTargetAtTime(0, t, 0.03);
    this.clutchGain.gain.setTargetAtTime(0, t, 0.03);
  }

  /** um estalido do escape: baque curto e rajada de ruído */
  private pop(s: KartSoundState): void {
    const ctx = this.ctx;
    const t = ctx.currentTime + Math.random() * 0.012;
    const v = (0.5 + Math.random() * 0.5) * (0.4 + 0.6 * s.overrun);
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900 + Math.random() * 1600;
    bp.Q.value = 1.4;
    const ng = ctx.createGain();
    const dur = 0.018 + Math.random() * 0.03;
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(0.32 * v, t + 0.0015);
    ng.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(bp).connect(ng).connect(this.popBus);
    n.start(t, Math.random() * 1.8);
    n.stop(t + dur + 0.01);
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(140 + Math.random() * 60, t);
    o.frequency.exponentialRampToValueAtTime(60, t + 0.05);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.25 * v, t + 0.002);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(og).connect(this.popBus);
    o.start(t);
    o.stop(t + 0.07);
  }
}
