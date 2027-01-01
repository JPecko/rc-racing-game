import { emptySoundState } from './soundModel';
import { RC } from '../discipline/rc';
import type { AudioScale } from '../discipline/types';
import { isKartSound, type CarSoundState } from './carSound';
import { emptyKartSoundState } from './kartSoundModel';
import { KartVoice } from './kartVoice';
import { emptyCockpitSoundState, type CockpitSoundState } from './cockpitSoundModel';

/**
 * Som do jogo, todo sintetizado com Web Audio (sem ficheiros): motor elétrico
 * do RC ou 2 tempos do kart (kartVoice.ts, pela voz da disciplina), pneus por
 * piso, corretores, barreiras, sinais da cronometragem e um fundo de vento. O estado do carro chega já em níveis (soundModel.ts); aqui só se
 * seguem esses valores com rampas curtas.
 *
 * Kart na câmara de bordo (cockpitSoundModel.ts): o motor passa para a direita
 * e para perto, juntam-se a corrente, o matraquear do chassis, o arrastar dos
 * pneus da frente, as pancadas dos corretores, as pedras no fundo e o vento no
 * capacete, e tudo o que é do kart passa por um filtro de capacete. Nas outras
 * câmaras estas camadas estão a zero e os caminhos "secos" a 1: a mistura é a
 * de sempre.
 *
 * O AudioContext só nasce no primeiro gesto do utilizador (tecla ou clique),
 * como os navegadores exigem. Com o jogo em pausa, nos menus ou no editor, o
 * som desce a zero e o contexto suspende-se (não gasta CPU).
 */

export type SoundLevel = 'high' | 'mid' | 'low' | 'off';
export const SOUND_LEVEL_LABELS: Record<SoundLevel, string> = { high: 'Alto', mid: 'Médio', low: 'Baixo', off: 'Desligado' };
const LEVEL_VOLUME: Record<SoundLevel, number> = { high: 1, mid: 0.6, low: 0.3, off: 0 };
const LEVEL_KEY = 'rc.sound';

export type Cue = 'count' | 'go' | 'start' | 'lap' | 'best' | 'finish' | 'flip' | 'invalid';

/** distância da câmara de perseguição ao carro (m): aí o som do carro está a 100% */

type Ctx = AudioContext;

function loadLevel(): SoundLevel {
  try {
    const v = localStorage.getItem(LEVEL_KEY);
    return v && v in LEVEL_VOLUME ? (v as SoundLevel) : 'mid';
  } catch {
    return 'mid';
  }
}

export class GameAudio {
  private ctx: BaseAudioContext | null = null;
  private level: SoundLevel = loadLevel();
  /** nível antes de silenciar (tecla N) */
  private unmuteLevel: SoundLevel = this.level === 'off' ? 'mid' : this.level;
  private active = false;
  private idleTime = 0;
  private lastImpact = -1;
  private lastImpactGain = 0;
  private readonly cur = emptySoundState();
  private readonly curKart = emptyKartSoundState();
  /** o último estado foi o do kart */
  private kartActive = false;
  /** a renderizar para um OfflineAudioContext (depuração): sem suspender nem retomar */
  private offline = false;
  private kart: KartVoice | null = null;
  /** medidas da disciplina da pista atual (atenuação com a distância) */
  scale: AudioScale = RC.audio;

  // nós
  private master!: GainNode;
  /** sinais da cronometragem: só o volume escolhido (não descem com a pausa) */
  private ui!: GainNode;
  private carBus!: GainNode;
  private distFilter!: BiquadFilterNode;
  private motorOsc: OscillatorNode[] = [];
  private motorFilter!: BiquadFilterNode;
  private motorGain!: GainNode;
  private launchOsc!: OscillatorNode;
  private launchGain!: GainNode;
  private hissGain!: GainNode;
  private hissFilter!: BiquadFilterNode;
  private rollFilter!: BiquadFilterNode;
  private rollGain!: GainNode;
  private slideFilter!: BiquadFilterNode;
  private slideGain!: GainNode;
  private crackleGain!: GainNode;
  private rumbleGain!: GainNode;
  private rumbleDepth!: GainNode;
  private rumbleLfo!: OscillatorNode;
  private scrapeGain!: GainNode;
  private ambientGain!: GainNode;
  private noise!: AudioBuffer;
  private grit!: AudioBuffer;
  /** câmara de bordo: estado das camadas e nós */
  private readonly curCockpit = emptyCockpitSoundState();
  private engineIn!: GainNode;
  private engineDry!: GainNode;
  private engineWet!: GainNode;
  private enginePan!: StereoPannerNode;
  private engineNear!: BiquadFilterNode;
  private engineBehind!: BiquadFilterNode;
  private helmetDry!: GainNode;
  private helmetWet!: GainNode;
  private helmetFilter!: BiquadFilterNode;
  private chainOsc!: OscillatorNode;
  private chainFilter!: BiquadFilterNode;
  private chainGain!: GainNode;
  private rattleGain!: GainNode;
  private scrubFilter!: BiquadFilterNode;
  private scrubGain!: GainNode;
  private gritGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private windGain!: GainNode;

  constructor(unlockOnGesture = true) {
    if (typeof window === 'undefined' || !unlockOnGesture) return;
    const unlock = () => {
      this.ensure();
      if (this.ctx) {
        window.removeEventListener('keydown', unlock, true);
        window.removeEventListener('pointerdown', unlock, true);
      }
    };
    window.addEventListener('keydown', unlock, true);
    window.addEventListener('pointerdown', unlock, true);
  }

  get soundLevel(): SoundLevel {
    return this.level;
  }

  setLevel(level: SoundLevel): void {
    this.level = level;
    if (level !== 'off') this.unmuteLevel = level;
    try {
      localStorage.setItem(LEVEL_KEY, level);
    } catch {
      /* sem armazenamento: fica só nesta sessão */
    }
    this.applyMaster();
  }

  /** liga/desliga (tecla N); devolve se ficou ligado */
  toggleMute(): boolean {
    this.setLevel(this.level === 'off' ? this.unmuteLevel : 'off');
    return this.level !== 'off';
  }

  /** para já (editor aberto, jogo suspenso): sem esperar pelo próximo update */
  silence(): void {
    this.active = false;
    this.applyMaster();
    // sem frames (editor aberto) não há update para suspender: suspende daqui a pouco
    setTimeout(() => {
      if (!this.active && !this.offline && this.ctx?.state === 'running') void (this.ctx as Ctx).suspend();
    }, 300);
  }

  /**
   * Um frame: `state` do modelo do carro, `camDist` = distância da câmara ao
   * carro (m), `active` = o jogo está a correr (não em pausa nem nos menus).
   */
  update(dt: number, state: CarSoundState, camDist: number, active: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (active !== this.active) {
      this.active = active;
      this.applyMaster();
    }
    if (!active || this.level === 'off') {
      // depois de o som descer, suspende o contexto
      this.idleTime += dt;
      if (this.idleTime > 0.5 && !this.offline && ctx.state === 'running') void (ctx as Ctx).suspend();
      return;
    }
    this.idleTime = 0;
    if (!this.offline && ctx.state === 'suspended') void (ctx as Ctx).resume();

    const t = ctx.currentTime;
    const k = 0.025;
    this.kartActive = isKartSound(state);
    if (isKartSound(state)) {
      // kart: o 2 tempos no lugar do elétrico; os pneus e a distância são os mesmos
      Object.assign(this.curKart, state);
      if (!this.kart) this.kart = new KartVoice(ctx, this.engineIn, this.noise);
      this.kart.update(dt, state);
      this.motorGain.gain.setTargetAtTime(0, t, k);
      this.launchGain.gain.setTargetAtTime(0, t, k);
      this.hissGain.gain.setTargetAtTime(0, t, k);
      this.tyres(state, t, k, camDist);
      return;
    }
    this.kart?.silence();
    if (this.curCockpit.onboard > 0) this.cockpit(emptyCockpitSoundState());
    const s = state;
    Object.assign(this.cur, s);

    // motor: fundamental (frequência elétrica) e harmónicos da transmissão
    const f = (90 + 1250 * s.rpm) * (this.scale.motorPitch ?? 1);
    this.motorOsc[0].frequency.setTargetAtTime(f, t, k);
    this.motorOsc[1].frequency.setTargetAtTime(f * 2.01, t, k);
    this.motorOsc[2].frequency.setTargetAtTime(f * 3.47, t, k);
    this.motorFilter.frequency.setTargetAtTime(700 + 4200 * s.load + 2500 * s.rpm, t, k);
    this.motorGain.gain.setTargetAtTime(0.42 * s.motorGain, t, k);
    this.launchOsc.frequency.setTargetAtTime(620 + 2600 * s.rpm, t, k);
    this.launchGain.gain.setTargetAtTime(0.05 * s.launch, t, k);
    this.hissFilter.frequency.setTargetAtTime(5200 + 2500 * s.rpm, t, k);
    this.hissGain.gain.setTargetAtTime(0.03 * s.load * Math.min(1, s.rpm * 3), t, k);
    this.tyres(s, t, k, camDist);
  }

  /** pneus, corretores, barreira e distância à câmara (iguais nas duas vozes) */
  private tyres(s: CarSoundState, t: number, k: number, camDist: number): void {
    // pneus
    this.rollFilter.frequency.setTargetAtTime(s.rollFreq, t, k);
    this.rollFilter.Q.setTargetAtTime(s.rollQ, t, k);
    this.rollGain.gain.setTargetAtTime(0.8 * s.rollGain, t, k);
    this.slideFilter.frequency.setTargetAtTime(s.slideFreq, t, k);
    this.slideFilter.Q.setTargetAtTime(s.slideQ, t, k);
    this.slideGain.gain.setTargetAtTime(0.9 * s.slideGain, t, k);
    this.crackleGain.gain.setTargetAtTime(0.8 * s.crackleGain, t, k);
    const rum = 0.35 * s.rumbleGain;
    this.rumbleGain.gain.setTargetAtTime(rum * 0.5, t, k);
    this.rumbleDepth.gain.setTargetAtTime(rum * 0.5, t, k);
    this.rumbleLfo.frequency.setTargetAtTime(Math.max(1, s.rumbleRate), t, k);
    this.scrapeGain.gain.setTargetAtTime(0.35 * s.scrapeGain, t, 0.04);

    // distância à câmara (palanque, vista de cima): mais baixo e mais abafado
    const { near, distFalloff } = this.scale;
    const d = Math.max(near, camDist);
    this.carBus.gain.setTargetAtTime(Math.pow(near / d, 0.6), t, 0.1);
    this.distFilter.frequency.setTargetAtTime(18000 / (1 + (d - near) / distFalloff), t, 0.1);
  }

  /**
   * Câmara de bordo do kart (cockpitSoundModel.ts), depois de `update` em cada
   * frame: motor ao lado, camadas do cockpit, filtro do capacete e as pancadas.
   */
  cockpit(c: CockpitSoundState): void {
    const ctx = this.ctx;
    if (!ctx || !this.active) return;
    const t = ctx.currentTime;
    const k = 0.03;
    Object.assign(this.curCockpit, c);
    const o = Math.max(0, Math.min(1, c.onboard));
    // motor: seco (como sempre) ↔ ao lado (estéreo, perto, atrás); √2 = mesma potência do mono
    this.engineDry.gain.setTargetAtTime(1 - o, t, k);
    this.engineWet.gain.setTargetAtTime(o * Math.SQRT2, t, k);
    this.enginePan.pan.setTargetAtTime(c.enginePan, t, k);
    this.engineNear.gain.setTargetAtTime(c.engineNear, t, k);
    this.engineBehind.gain.setTargetAtTime(c.engineBehind, t, k);
    // capacete
    this.helmetDry.gain.setTargetAtTime(1 - o, t, k);
    this.helmetWet.gain.setTargetAtTime(o, t, k);
    this.helmetFilter.frequency.setTargetAtTime(Math.max(1000, c.helmetCut), t, k);
    // camadas do cockpit
    this.chainOsc.frequency.setTargetAtTime(c.chainFreq, t, 0.01);
    this.chainFilter.frequency.setTargetAtTime(c.chainFreq * 1.5, t, 0.01);
    this.chainGain.gain.setTargetAtTime(0.03 * c.chainGain, t, k);
    this.rattleGain.gain.setTargetAtTime(0.1 * c.rattleGain, t, k);
    this.scrubFilter.frequency.setTargetAtTime(c.scrubFreq, t, k);
    this.scrubGain.gain.setTargetAtTime(0.3 * c.scrubGain, t, k);
    this.gritGain.gain.setTargetAtTime(0.35 * c.gritGain, t, k);
    this.windFilter.frequency.setTargetAtTime(c.windFreq, t, 0.1);
    this.windGain.gain.setTargetAtTime(0.14 * c.windGain, t, 0.1);
    if (c.kerbHit > 0) this.kerbThump(ctx, t, c.kerbHit);
  }

  /** pancada de um corretor sentida no banco: baque grave curto e um estalo seco do chassis */
  private kerbThump(ctx: BaseAudioContext, t: number, gain: number): void {
    const g = Math.max(0, Math.min(1, gain));
    const out = this.carIn();
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(78, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.12);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.45 * g, t + 0.004);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.18);
    const n = ctx.createBufferSource();
    n.buffer = this.grit;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 650 + 500 * g;
    bp.Q.value = 1.6;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(0.5 * g, t + 0.002);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    n.connect(bp).connect(ng).connect(out);
    n.start(t, Math.random() * 1.5);
    n.stop(t + 0.08);
  }

  /** toque na barreira (`gain` 0..1, de soundModel.impactGain) */
  impact(gain: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.active || gain <= 0.02) return;
    const t = ctx.currentTime;
    // vários passos de contacto do mesmo toque: só um som, a não ser que o novo seja bem mais forte
    if (t - this.lastImpact < 0.12 && gain < this.lastImpactGain * 1.5) return;
    this.lastImpact = t;
    this.lastImpactGain = gain;
    const out = this.carIn();
    if (this.scale.tyreWall) {
      this.tyreWall(ctx, out, t, gain);
      return;
    }
    // baque do chassis
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.15);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.5 * gain, t + 0.003);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.22);
    // tubo de PVC: estalo com uma ressonância oca
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420 + 300 * gain;
    bp.Q.value = 4;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(0.9 * gain, t + 0.002);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    n.connect(bp).connect(ng).connect(out);
    n.start(t, Math.random() * 1.5);
    n.stop(t + 0.14);
  }

  /** parede de pneus do kart: baque grave e abafado de borracha, sem estalo */
  private tyreWall(ctx: BaseAudioContext, out: AudioNode, t: number, gain: number): void {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(95, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.2);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.6 * gain, t + 0.006);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.3);
    const n = ctx.createBufferSource();
    n.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 220 + 140 * gain;
    bp.Q.value = 1.3;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, t);
    ng.gain.linearRampToValueAtTime(0.8 * gain, t + 0.004);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    n.connect(bp).connect(ng).connect(out);
    n.start(t, Math.random() * 1.5);
    n.stop(t + 0.18);
  }

  /** sinais da cronometragem (contagem, volta, melhor volta, meta, inversão…) */
  cue(kind: Cue): void {
    const ctx = this.ctx;
    if (!ctx || this.level === 'off') return;
    if (!this.offline && ctx.state === 'suspended') void (ctx as Ctx).resume();
    const t = ctx.currentTime + 0.01;
    const tone = (freq: number, at: number, dur: number, vol = 0.16, type: OscillatorType = 'triangle') => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + at);
      g.gain.linearRampToValueAtTime(vol, t + at + 0.005);
      g.gain.setValueAtTime(vol, t + at + dur - 0.03);
      g.gain.linearRampToValueAtTime(0, t + at + dur);
      o.connect(g).connect(this.ui);
      o.start(t + at);
      o.stop(t + at + dur + 0.02);
    };
    switch (kind) {
      case 'count':
        tone(880, 0, 0.16);
        break;
      case 'go':
        tone(1320, 0, 0.55, 0.18);
        break;
      case 'start':
        tone(1046, 0, 0.08, 0.1);
        break;
      case 'lap':
        tone(1046, 0, 0.09, 0.12);
        tone(1318, 0.1, 0.14, 0.12);
        break;
      case 'best':
        tone(1046, 0, 0.09, 0.13);
        tone(1318, 0.1, 0.09, 0.13);
        tone(1568, 0.2, 0.22, 0.13);
        break;
      case 'finish':
        [784, 1046, 1318, 1568].forEach((f, i) => tone(f, i * 0.11, i === 3 ? 0.5 : 0.12, 0.13));
        break;
      case 'flip':
        tone(1318, 0, 0.12, 0.14, 'square');
        tone(880, 0.14, 0.12, 0.14, 'square');
        tone(1318, 0.3, 0.12, 0.14, 'square');
        tone(880, 0.44, 0.16, 0.14, 'square');
        break;
      case 'invalid':
        tone(220, 0, 0.25, 0.12, 'square');
        break;
    }
  }

  /** estado do som (para depuração e testes no browser) */
  get debug(): { ready: boolean; state: string; level: SoundLevel; active: boolean; car: CarSoundState; cockpit: CockpitSoundState } {
    const car = this.kartActive ? { ...this.curKart } : { ...this.cur };
    return { ready: this.ctx != null, state: this.ctx?.state ?? 'none', level: this.level, active: this.active, car, cockpit: { ...this.curCockpit } };
  }

  /** nó de saída (antes do compressor), para medir o som com um AnalyserNode (`?audiodebug`) */
  get masterNode(): GainNode | null {
    return this.ctx ? this.master : null;
  }

  /**
   * Depuração (`?audiodebug`): renderiza uma sequência de estados (um por `dt`)
   * num OfflineAudioContext com a mesma síntese, ao nível escolhido, e devolve
   * as amostras (mono). Os toques na barreira vêm em `impacts` (ganho por frame).
   */
  async renderOffline(
    frames: readonly CarSoundState[],
    dt: number,
    scale: AudioScale,
    opts: { sampleRate?: number; camDist?: number; impacts?: readonly number[]; cockpit?: readonly CockpitSoundState[] } = {},
  ): Promise<Float32Array> {
    const sr = opts.sampleRate ?? 44100;
    const ctx = new OfflineAudioContext(1, Math.ceil(frames.length * dt * sr) + sr / 4, sr);
    const g = new GameAudio(false);
    g.offline = true;
    g.level = this.level === 'off' ? 'mid' : this.level;
    g.scale = scale;
    g.ctx = ctx;
    g.build(ctx);
    g.active = true;
    g.applyMaster();
    for (let i = 0; i < frames.length; i++) {
      void ctx.suspend(i * dt).then(() => {
        g.update(dt, frames[i], opts.camDist ?? scale.near, true);
        const ck = opts.cockpit?.[i];
        if (ck) g.cockpit(ck);
        const imp = opts.impacts?.[i] ?? 0;
        if (imp > 0) g.impact(imp);
        void ctx.resume();
      });
    }
    const buf = await ctx.startRendering();
    return buf.getChannelData(0);
  }

  // ---------- montagem ----------

  private carIn(): AudioNode {
    return this.distFilter;
  }

  private applyMaster(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const v = LEVEL_VOLUME[this.level] * 0.8;
    this.master.gain.setTargetAtTime(this.active ? v : 0, ctx.currentTime, 0.05);
    this.ui.gain.setTargetAtTime(v, ctx.currentTime, 0.02);
  }

  private ensure(): void {
    if (this.ctx) return;
    const AC: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    let ctx: Ctx;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    this.ctx = ctx;
    this.build(ctx);
    this.applyMaster();
  }

  private build(ctx: BaseAudioContext): void {
    const sr = ctx.sampleRate;
    // ruído branco (2 s) e estalidos de gravilha (impulsos soltos que decaem depressa)
    this.noise = ctx.createBuffer(1, sr * 2, sr);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const grit = (this.grit = ctx.createBuffer(1, sr * 2, sr));
    const gd = grit.getChannelData(0);
    for (let i = 0; i < gd.length; i++) {
      if (Math.random() < 260 / sr) {
        const a = (Math.random() * 0.7 + 0.3) * (Math.random() < 0.5 ? -1 : 1);
        const len = Math.round(sr * (0.0006 + Math.random() * 0.0015));
        for (let j = 0; j < len && i + j < gd.length; j++) gd[i + j] += a * Math.exp(-j / (len / 4)) * (Math.random() * 0.6 + 0.4);
      }
    }

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.ui = ctx.createGain();
    this.ui.gain.value = 0;
    this.ui.connect(comp);

    this.distFilter = ctx.createBiquadFilter();
    this.distFilter.type = 'lowpass';
    this.distFilter.frequency.value = 18000;
    this.carBus = ctx.createGain();
    this.distFilter.connect(this.carBus);
    // capacete (só na câmara de bordo): seco = como sempre; molhado = agudos abafados
    this.helmetDry = ctx.createGain();
    this.helmetDry.gain.value = 1;
    this.helmetWet = ctx.createGain();
    this.helmetWet.gain.value = 0;
    this.helmetFilter = ctx.createBiquadFilter();
    this.helmetFilter.type = 'lowpass';
    this.helmetFilter.frequency.value = 20000;
    this.helmetFilter.Q.value = 0.6;
    this.carBus.connect(this.helmetDry).connect(this.master);
    this.carBus.connect(this.helmetFilter).connect(this.helmetWet).connect(this.master);
    const carIn = this.distFilter;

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
    const loop = (buf: AudioBuffer) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.start(0, Math.random() * 1.9);
      return src;
    };

    // motor
    this.motorFilter = filter('lowpass', 1200, 2.5);
    this.motorGain = gain();
    this.motorFilter.connect(this.motorGain).connect(carIn);
    const mix: [OscillatorType, number][] = [
      ['sawtooth', 0.5],
      ['triangle', 0.35],
      ['sine', 0.22],
    ];
    this.motorOsc = mix.map(([type, v]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 90;
      o.connect(gain(v)).connect(this.motorFilter);
      o.start();
      return o;
    });
    this.launchOsc = ctx.createOscillator();
    this.launchOsc.type = 'sine';
    this.launchGain = gain();
    this.launchOsc.connect(this.launchGain).connect(carIn);
    this.launchOsc.start();
    this.hissFilter = filter('bandpass', 6000, 3);
    this.hissGain = gain();
    loop(this.noise).connect(this.hissFilter).connect(this.hissGain).connect(carIn);

    // pneus
    this.rollFilter = filter('bandpass', 700, 0.7);
    this.rollGain = gain();
    loop(this.noise).connect(this.rollFilter).connect(this.rollGain).connect(carIn);
    this.slideFilter = filter('bandpass', 1100, 1);
    this.slideGain = gain();
    loop(this.noise).connect(this.slideFilter).connect(this.slideGain).connect(carIn);
    this.crackleGain = gain();
    loop(grit).connect(filter('highpass', 900, 0.7)).connect(this.crackleGain).connect(carIn);

    // corretores: ruído grave modulado ao ritmo das faixas
    this.rumbleGain = gain();
    loop(this.noise).connect(filter('lowpass', 260, 1)).connect(this.rumbleGain).connect(carIn);
    this.rumbleLfo = ctx.createOscillator();
    this.rumbleLfo.type = 'square';
    this.rumbleLfo.frequency.value = 10;
    this.rumbleDepth = gain();
    this.rumbleLfo.connect(this.rumbleDepth).connect(this.rumbleGain.gain);
    this.rumbleLfo.start();

    // raspar no tubo
    this.scrapeGain = gain();
    loop(this.noise).connect(filter('bandpass', 1700, 1.6)).connect(this.scrapeGain).connect(carIn);

    // ---- kart: motor (seco ou ao lado, na câmara de bordo) e camadas do cockpit
    this.engineIn = gain(1);
    this.engineDry = gain(1);
    this.engineWet = gain(0);
    this.enginePan = ctx.createStereoPanner();
    this.engineNear = filter('lowshelf', 180, 0.7);
    this.engineBehind = filter('highshelf', 3200, 0.7);
    this.engineIn.connect(this.engineDry).connect(carIn);
    this.engineIn.connect(this.enginePan).connect(this.engineNear).connect(this.engineBehind).connect(this.engineWet).connect(carIn);
    // corrente: dente de serra ao ritmo do engrenar, num passa-banda que o segue
    this.chainOsc = ctx.createOscillator();
    this.chainOsc.type = 'sawtooth';
    this.chainOsc.frequency.value = 400;
    this.chainFilter = filter('bandpass', 600, 4);
    this.chainGain = gain();
    this.chainOsc.connect(this.chainFilter).connect(this.chainGain).connect(carIn);
    this.chainOsc.start();
    // chassis e direção: estalidos metálicos (gravilha filtrada) e um zumbido grave do tubo
    this.rattleGain = gain();
    loop(grit).connect(filter('bandpass', 1900, 1.5)).connect(this.rattleGain).connect(carIn);
    loop(this.noise).connect(filter('bandpass', 140, 2)).connect(gain(0.8)).connect(this.rattleGain);
    // pneus da frente a arrastar
    this.scrubFilter = filter('bandpass', 420, 1.2);
    this.scrubGain = gain();
    loop(this.noise).connect(this.scrubFilter).connect(filter('lowpass', 1300, 0.7)).connect(this.scrubGain).connect(carIn);
    // pedras e relva no fundo
    this.gritGain = gain();
    loop(grit).connect(filter('highpass', 2200, 0.7)).connect(filter('peaking', 3500, 1.5, 5)).connect(this.gritGain).connect(carIn);
    // vento no capacete, com rajadas lentas
    this.windFilter = filter('bandpass', 300, 0.6);
    this.windGain = gain();
    const gust = gain(1);
    loop(this.noise).connect(this.windFilter).connect(gust).connect(this.windGain).connect(carIn);
    const gustLfo = ctx.createOscillator();
    gustLfo.frequency.value = 0.31;
    gustLfo.connect(gain(0.25)).connect(gust.gain);
    gustLfo.start();

    // vento de fundo (não depende da câmara)
    this.ambientGain = gain(0.05);
    loop(this.noise).connect(filter('lowpass', 320, 0.5)).connect(this.ambientGain).connect(this.master);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    lfo.connect(gain(0.025)).connect(this.ambientGain.gain);
    lfo.start();
  }
}

/** o som do jogo (um só para tudo) */
export const audio = new GameAudio();
