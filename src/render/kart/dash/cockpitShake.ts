import * as THREE from 'three';
import type { DriverFrame } from '../rig';
import { cockpitDebug, tune, type TuneParam } from '../tuning';

/**
 * Vibração das peças do cockpit que a câmara de bordo vê: volante (e coluna),
 * painel no seu suporte, tubos da frente do chassis, nariz e painel frontal.
 * Cada peça tem as suas camadas, independentes (nunca vibram todas igual):
 *
 * - **motor (alta frequência)**: o monocilíndrico de 2 tempos dispara uma vez
 *   por volta, f = rpm/60 (40–270 Hz). Cada peça tem a sua frequência própria
 *   e amortecimento; a amplitude segue a curva de ressonância
 *   |H(f)| = 1/√((1−r²)² + (2ζr)²), r = f/fn (normalizada ao pico), × carga
 *   (acelerador; o ralenti do 2T é áspero). Como estas frequências estão muito
 *   acima da do ecrã, desenha-se a amplitude com um ruído novo a cada frame
 *   (lê-se como "zumbido", sem o falso movimento lento do aliasing)
 * - **chassis (baixa frequência)**: osciladores de 2.ª ordem (mola-amortecedor,
 *   com subpassos) excitados pela rugosidade do piso × velocidade, pancadas
 *   (corretores, saídas de pista), torção do chassis e acelerações
 * - **volante**: binário de autoalinhamento torce a coluna (desvio estático) e
 *   as variações dão "coices"; a frente a escorregar (deslize > 1) faz tremer
 *   o volante; o piso também passa em alta frequência (relva, corretores)
 *
 * Saídas: ângulos do volante (à volta da coluna e flexão à volta da
 * chumaceira de baixo), rotação/translação do painel em relação ao volante e
 * deslocamentos (m, referencial do kart) da frente do chassis, do nariz e do
 * painel frontal. `?cockpitdebug` mostra os sinais num gráfico.
 */

const G = 'vibração';
const t = (sub: string, name: string, def: number, min: number, max: number, step?: number) => tune(`${G}: ${sub}`, name, def, min, max, step);

/** uma peça: frequência própria do motor (Hz), amortecimento, amplitude no pico */
interface Hf {
  fn: TuneParam;
  zeta: TuneParam;
  amp: TuneParam;
}
const hf = (sub: string, fn: number, zeta: number, amp: number, ampMax: number): Hf => ({
  fn: t(sub, 'motor: f própria (Hz)', fn, 20, 300, 1),
  zeta: t(sub, 'motor: amortecimento', zeta, 0.05, 1),
  amp: t(sub, 'motor: amplitude no pico', amp, 0, ampMax, ampMax / 400),
});

const P = {
  master: t('geral', 'global', 1, 0, 3),
  idleRough: t('geral', 'ralenti áspero (× abaixo das 3500)', 1.2, 0, 4),
  loadMin: t('geral', 'carga mínima (acelerador fechado)', 0.35, 0, 1),
  asphalt: t('geral', 'rugosidade do asfalto', 0.1, 0, 0.5),
  roadSpeed: t('geral', 'velocidade da rugosidade total (m/s)', 14, 3, 40, 0.5),
  roadHf: t('geral', 'piso em alta frequência', 0.5, 0, 2),
  // volante
  wheelHf: hf('volante', 112, 0.25, 0.0032, 0.02),
  wheelBendHf: t('volante', 'motor: flexão (× rotação)', 0.5, 0, 2),
  wheelFn: t('volante', 'rotação: f própria (Hz)', 7, 1, 30, 0.5),
  wheelZeta: t('volante', 'rotação: amortecimento (mãos)', 0.45, 0.05, 1.5),
  bendFn: t('volante', 'flexão da coluna: f própria (Hz)', 15, 2, 40, 0.5),
  bendZeta: t('volante', 'flexão: amortecimento', 0.18, 0.02, 1),
  wheelRoad: t('volante', 'piso → rotação (rad)', 0.0045, 0, 0.03, 0.0001),
  bendRoad: t('volante', 'piso → flexão (rad)', 0.0018, 0, 0.02, 0.0001),
  wheelKick: t('volante', 'pancada → rotação (rad)', 0.012, 0, 0.06, 0.0005),
  torqueTwist: t('volante', 'binário → torção da coluna (rad)', 0.01, 0, 0.05, 0.0005),
  torqueKick: t('volante', 'variação do binário → coice', 0.002, 0, 0.02, 0.0001),
  judder: t('volante', 'frente a escorregar → tremer (rad)', 0.004, 0, 0.03, 0.0001),
  brakeBend: t('volante', 'travagem → flexão (rad por g)', 0.002, 0, 0.02, 0.0001),
  // painel no suporte
  dashHf: hf('painel', 172, 0.2, 0.009, 0.04),
  dashFn: t('painel', 'suporte: f própria (Hz)', 21, 3, 40, 0.5),
  dashZeta: t('painel', 'suporte: amortecimento', 0.12, 0.02, 1),
  dashRoad: t('painel', 'piso (rad)', 0.003, 0, 0.03, 0.0001),
  dashKick: t('painel', 'pancada (rad)', 0.01, 0, 0.06, 0.0005),
  dashBrake: t('painel', 'travagem → aceno (rad por g)', 0.003, 0, 0.03, 0.0001),
  // frente do chassis
  frameHf: hf('chassis', 44, 0.3, 0.0004, 0.004),
  frameFn: t('chassis', 'tubos: f própria (Hz)', 17, 3, 40, 0.5),
  frameZeta: t('chassis', 'tubos: amortecimento', 0.1, 0.02, 1),
  frameRoad: t('chassis', 'piso (m)', 0.0012, 0, 0.01, 0.0001),
  frameKick: t('chassis', 'pancada (m)', 0.004, 0, 0.02, 0.0001),
  twistKick: t('chassis', 'torção → pancada (m por rad/s)', 0.01, 0, 0.1, 0.001),
  noseHf: hf('nariz', 58, 0.3, 0.0009, 0.006),
  noseFn: t('nariz', 'f própria (Hz)', 10, 2, 30, 0.5),
  noseZeta: t('nariz', 'amortecimento', 0.2, 0.02, 1),
  noseRoad: t('nariz', 'piso (m)', 0.0028, 0, 0.02, 0.0001),
  noseKick: t('nariz', 'pancada (m)', 0.007, 0, 0.03, 0.0001),
  panelHf: hf('painel frontal', 78, 0.25, 0.0013, 0.008),
  panelFn: t('painel frontal', 'f própria (Hz)', 13, 2, 30, 0.5),
  panelZeta: t('painel frontal', 'amortecimento', 0.15, 0.02, 1),
  panelRoad: t('painel frontal', 'piso (m)', 0.0025, 0, 0.02, 0.0001),
  panelKick: t('painel frontal', 'pancada (m)', 0.006, 0, 0.03, 0.0001),
};

/** oscilador de 2.ª ordem com excitação pela base: x'' = ω²(u − x) − 2ζωx' */
class Osc {
  x = 0;
  v = 0;
  step(dt: number, fn: number, zeta: number, u: number): void {
    const w = 2 * Math.PI * fn;
    const n = Math.max(1, Math.ceil(dt * fn * 12));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (w * w * (u - this.x) - 2 * zeta * w * this.v) * h;
      this.x += this.v * h;
    }
  }
  kick(dv: number, fn: number): void {
    this.v += dv * 2 * Math.PI * fn;
  }
}

/** ganho de ressonância normalizado ao pico (1 em f = fn) */
function resonance(f: number, fn: number, zeta: number): number {
  const r = f / fn;
  const h = 1 / Math.sqrt((1 - r * r) ** 2 + (2 * zeta * r) ** 2);
  return h * 2 * zeta * Math.sqrt(1 - zeta * zeta);
}

const HIST = 240;
const TRACES = [
  ['f motor / 300 Hz', '#ffd21f'],
  ['volante: zumbido', '#ff7a45'],
  ['volante: rotação', '#ff4d4f'],
  ['painel: zumbido', '#40a9ff'],
  ['painel: aceno', '#1d39c4'],
  ['nariz (y)', '#73d13d'],
  ['painel frontal (x)', '#36cfc9'],
  ['piso', '#bfbfbf'],
  ['pancada', '#ffffff'],
] as const;

export class CockpitShake {
  /** volante: rad à volta da coluna (X), flexão à volta de Y e Z (pivô na chumaceira de baixo) */
  wheelRx = 0;
  wheelRy = 0;
  wheelRz = 0;
  /** painel no suporte: rad (aceno à volta de Z, torção à volta de X) e m (y) */
  dashRz = 0;
  dashRx = 0;
  dashTy = 0;
  /** deslocamentos (m, referencial do kart) */
  readonly frame = new THREE.Vector3();
  readonly nose = new THREE.Vector3();
  readonly panel = new THREE.Vector3();

  private seed: number;
  private readonly oWheel = new Osc();
  private readonly oBendY = new Osc();
  private readonly oBendZ = new Osc();
  private readonly oDash = new Osc();
  private readonly oDashX = new Osc();
  private readonly oFrame = new Osc();
  private readonly oNose = new Osc();
  private readonly oPanel = new Osc();
  private lastImpact = 0;
  private lastTorque = 0;
  private lastTwist = 0;
  private readonly hist = new Float32Array(HIST * TRACES.length);
  private histAt = 0;
  private dbg: CanvasRenderingContext2D | null = null;

  constructor(seed: number) {
    this.seed = (Math.floor(seed * 0x7fffffff) | 1) >>> 0;
  }

  /** ruído em [−1, 1] (triangular), sem alocar */
  private n(): number {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s >>> 0;
    const a = (this.seed & 0xffff) / 65535;
    const b = (this.seed >>> 16) / 65535;
    return a + b - 1;
  }

  /** `debug`: desenha os sinais (só o kart do jogador, com ?cockpitdebug) */
  update(f: DriverFrame, dt: number, debug = false): void {
    if (dt <= 0) return;
    const M = P.master.value;
    const rpm = Math.max(0, f.rpm);
    const fe = rpm / 60;
    const load = (P.loadMin.value + (1 - P.loadMin.value) * Math.min(1, Math.max(0, f.throttle))) * (1 + P.idleRough.value * Math.max(0, Math.min(1, (3500 - rpm) / 1000)));
    const eng = (h: Hf) => h.amp.value * resonance(fe, h.fn.value, h.zeta.value) * load * M;
    // piso: rugosidade × velocidade
    const sp = Math.min(1.4, Math.abs(f.speed) / P.roadSpeed.value);
    const rough = (Math.max(0, f.surfaceRough) + P.asphalt.value) * sp;
    const roadHf = rough * P.roadHf.value * M;
    // pancadas: no flanco de subida
    const kick = Math.max(0, f.impact - this.lastImpact) * M;
    this.lastImpact = f.impact;
    const dTorque = (f.steeringTorque - this.lastTorque) / dt;
    this.lastTorque = f.steeringTorque;
    const twistRate = (f.chassisTwist - this.lastTwist) / dt;
    this.lastTwist = f.chassisTwist;
    const brakeG = Math.max(-2, Math.min(2, -f.accelLong / 9.81));

    // ---------------------------------------------------------------- volante
    const ww = P.wheelFn.value;
    if (kick > 0) {
      this.oWheel.kick(this.n() * P.wheelKick.value * kick, ww);
      this.oBendY.kick(-P.bendRoad.value * 2 * kick, P.bendFn.value);
      this.oBendZ.kick(this.n() * P.bendRoad.value * 2 * kick, P.bendFn.value);
    }
    if (Math.abs(dTorque) > 0.5) this.oWheel.kick(Math.sign(dTorque) * Math.min(1, Math.abs(dTorque) / 20) * P.torqueKick.value * M, ww);
    const slip = Math.max(0, Math.min(1.5, f.frontSlip - 1.02)) * Math.min(1, Math.abs(f.speed) / 6);
    this.oWheel.step(dt, ww, P.wheelZeta.value, -f.steeringTorque * P.torqueTwist.value * M + this.n() * P.wheelRoad.value * rough * M + this.n() * P.judder.value * slip * M);
    this.oBendY.step(dt, P.bendFn.value, P.bendZeta.value, this.n() * P.bendRoad.value * rough * M + brakeG * P.brakeBend.value * M);
    this.oBendZ.step(dt, P.bendFn.value, P.bendZeta.value, this.n() * P.bendRoad.value * rough * M);
    const wHf = eng(P.wheelHf) + roadHf * P.wheelRoad.value * 0.5 + slip * P.judder.value * 0.4 * M;
    this.wheelRx = this.oWheel.x + this.n() * wHf;
    const bHf = wHf * P.wheelBendHf.value;
    this.wheelRy = this.oBendY.x + this.n() * bHf;
    this.wheelRz = this.oBendZ.x + this.n() * bHf;

    // ---------------------------------------------------------------- painel no suporte
    const dw = P.dashFn.value;
    if (kick > 0) {
      this.oDash.kick(-P.dashKick.value * kick, dw);
      this.oDashX.kick(this.n() * P.dashKick.value * 0.5 * kick, dw * 1.3);
    }
    this.oDash.step(dt, dw, P.dashZeta.value, this.n() * P.dashRoad.value * rough * M + brakeG * P.dashBrake.value * M);
    this.oDashX.step(dt, dw * 1.3, P.dashZeta.value, this.n() * P.dashRoad.value * 0.5 * rough * M);
    const dHf = eng(P.dashHf) + roadHf * P.dashRoad.value * 0.6;
    this.dashRz = this.oDash.x + this.n() * dHf;
    this.dashRx = this.oDashX.x + this.n() * dHf * 0.6;
    this.dashTy = this.n() * dHf * 0.06;

    // ---------------------------------------------------------------- frente do chassis, nariz, painel frontal
    const tk = Math.min(1, Math.abs(twistRate) * P.twistKick.value / 0.004);
    if (kick > 0 || tk > 0.05) {
      const k = kick + tk * 0.5;
      this.oFrame.kick(this.n() * P.frameKick.value * k, P.frameFn.value);
      this.oNose.kick(P.noseKick.value * k * (0.5 + 0.5 * this.n()), P.noseFn.value);
      this.oPanel.kick(this.n() * P.panelKick.value * k, P.panelFn.value);
    }
    this.oFrame.step(dt, P.frameFn.value, P.frameZeta.value, this.n() * P.frameRoad.value * rough * M);
    this.oNose.step(dt, P.noseFn.value, P.noseZeta.value, this.n() * P.noseRoad.value * rough * M);
    this.oPanel.step(dt, P.panelFn.value, P.panelZeta.value, this.n() * P.panelRoad.value * rough * M + brakeG * P.panelRoad.value * 0.3 * M);
    const fHf = eng(P.frameHf) + roadHf * P.frameRoad.value * 0.5;
    const nHf = eng(P.noseHf) + roadHf * P.noseRoad.value * 0.5;
    const pHf = eng(P.panelHf) + roadHf * P.panelRoad.value * 0.5;
    this.frame.set(this.n() * fHf * 0.3, this.oFrame.x + this.n() * fHf, this.n() * fHf * 0.4);
    this.nose.set(this.n() * nHf * 0.3, this.oNose.x + this.n() * nHf, this.n() * nHf * 0.5);
    // o painel frontal (inclinado, preso por dois varões finos) flete sobretudo segundo a sua normal
    const pn = this.oPanel.x + this.n() * pHf;
    this.panel.set(pn * 0.9, pn * 0.42 + this.n() * pHf * 0.2, this.n() * pHf * 0.3);

    if (debug && cockpitDebug) this.debug(fe, wHf, dHf, rough, kick);
  }

  // ---------------------------------------------------------------- depuração (?cockpitdebug)
  private debug(fe: number, wHf: number, dHf: number, rough: number, kick: number): void {
    const i = this.histAt;
    const v = [fe / 300, wHf / 0.004, this.wheelRx / 0.01, dHf / 0.008, this.dashRz / 0.01, this.nose.y / 0.004, this.panel.x / 0.004, rough, kick];
    for (let k = 0; k < TRACES.length; k++) this.hist[k * HIST + i] = v[k];
    this.histAt = (i + 1) % HIST;
    if (!this.dbg) {
      if (typeof document === 'undefined') return;
      const c = document.createElement('canvas');
      c.width = HIST * 2;
      c.height = 300;
      c.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:49;background:rgba(10,12,16,.82);border-radius:6px;pointer-events:none';
      document.body.appendChild(c);
      this.dbg = c.getContext('2d');
      if (!this.dbg) return;
    }
    const g = this.dbg;
    const W = HIST * 2;
    const rowH = 300 / TRACES.length;
    g.clearRect(0, 0, W, 300);
    g.font = '10px system-ui, sans-serif';
    for (let k = 0; k < TRACES.length; k++) {
      const y0 = rowH * k + rowH / 2;
      g.strokeStyle = 'rgba(255,255,255,.12)';
      g.beginPath();
      g.moveTo(0, y0);
      g.lineTo(W, y0);
      g.stroke();
      g.strokeStyle = TRACES[k][1];
      g.beginPath();
      for (let s = 0; s < HIST; s++) {
        const val = this.hist[k * HIST + ((this.histAt + s) % HIST)];
        const y = y0 - Math.max(-1.2, Math.min(1.2, val)) * rowH * 0.42;
        if (s === 0) g.moveTo(s * 2, y);
        else g.lineTo(s * 2, y);
      }
      g.stroke();
      g.fillStyle = TRACES[k][1];
      g.fillText(TRACES[k][0], 4, rowH * k + 11);
    }
  }

  dispose(): void {
    this.dbg?.canvas.remove();
  }
}
