import * as THREE from 'three';
import type { DashData } from '../../../game/dashData';
import { tune } from '../tuning';
import { EngineTemp } from './engineTemp';
import { glassTexture } from './glassTexture';
import { SEG_BLANK, SEG_MINUS, int3, seg7, text5, type InkStyles } from './lcdFont';
import { BUTTON_Z, FACE_H, FACE_W } from './spec';

/**
 * Ecrã do registador de dados do volante (marca inventada: LUMETRA LX-5;
 * desenho próprio, inspirado nos registadores de kart a sério). É um objeto
 * físico: um vidro com tratamento antirreflexo por cima de um LCD
 * transflectivo positivo (pontos escuros sobre fundo cinzento-esverdeado, que
 * se lê ao sol pela luz refletida; a luz de fundo é fraca e afinável), com a
 * moldura serigrafada por baixo do vidro (marca e legendas dos botões) e 12
 * LED (10 de rotação + 2 de alarme).
 *
 * - **o LCD** é desenhado numa CanvasTexture de 512×256 (o vidro todo), só
 *   quando um valor mostrado muda e ao ritmo do instrumento (10 Hz por
 *   omissão; a temperatura a 1 Hz): matriz de 228×96 pontos (2 px por ponto)
 *   com algarismos de 7 segmentos (os apagados ficam ténues, como num LCD a
 *   sério) e letra 5×7; o resto da imagem anterior desvanece em vez de se
 *   apagar (tempo de resposta dos cristais)
 * - **o shader** (MeshPhysicalMaterial) faz a grelha dos pontos (some-se com
 *   a distância), o contraste que cai com o ângulo de visão (e puxa para o
 *   violeta), a luz de fundo, os LED (núcleo e halo dentro do vidro, lente
 *   colorida quando apagados) e o vidro: reflexos reais do ambiente e do sol
 *   com F0 baixo (antirreflexo) e rugosidade de vidro fosco, mais dedadas,
 *   pó e micro-riscos (glassTexture.ts)
 * - **os LED** reagem já (uniformes a cada frame): acendem por ordem entre
 *   `início` e `cheio` (rpm), a partir de `limite` piscam todos; o da
 *   esquerda (azul) é o aviso de motor frio, o da direita (vermelho) o
 *   alarme da temperatura
 *
 * Campos: conta-rotações em barras (3000–16 500, afinável), volta atual (1/100 s; ao
 * passar a meta fica 3 s parada com a volta feita e o delta para a melhor),
 * rpm, km/h, última e melhor volta, delta (filtrado), volta n/total,
 * temperatura da água (modelo térmico, engineTemp.ts) e avisos (volta
 * inválida, temperatura). Sem mudanças: o 125 cc é de transmissão direta.
 */

const CW = 512;
const CH = 256;
/** LCD: retângulo no canvas (px) e pontos */
const LCD_X = 28;
const LCD_Y = 34;
const DOTS_X = 228;
const DOTS_Y = 96;
const LCD_W = DOTS_X * 2;
const LCD_H = DOTS_Y * 2;
/** LED: y do centro e raio (px do canvas) */
const LED_Y = 17;
const LED_R = 6.5;
const LED_N = 12;
const RPM_BARS = 38;

const P = {
  hz: tune('painel: LCD', 'refresco (Hz)', 10, 2, 30, 1),
  backlight: tune('painel: LCD', 'luz de fundo', 0.06, 0, 0.6, 0.005),
  contrast: tune('painel: LCD', 'contraste', 0.94, 0.3, 1),
  angle0: tune('painel: LCD', 'ângulo: contraste nulo (cos)', 0.12, 0, 0.8),
  angle1: tune('painel: LCD', 'ângulo: contraste total (cos)', 0.78, 0.2, 1),
  response: tune('painel: LCD', 'resto da imagem anterior', 0.3, 0, 0.8),
  grid: tune('painel: LCD', 'grelha dos pontos', 0.55, 0, 1),
  rpmTau: tune('painel: LCD', 'filtro das rpm (s)', 0.06, 0, 0.5),
  deltaTau: tune('painel: LCD', 'filtro do delta (s)', 0.35, 0, 2),
  freeze: tune('painel: LCD', 'volta parada na meta (s)', 3, 0, 8, 0.5),
  barMin: tune('painel: LCD', 'barras: início (rpm)', 3000, 0, 12000, 100),
  barMax: tune('painel: LCD', 'barras: fim (rpm)', 16500, 8000, 18000, 100),
  glassRough: tune('painel: vidro', 'rugosidade (antirreflexo)', 0.16, 0.02, 0.6),
  glassSpec: tune('painel: vidro', 'reflexo F0 (× 0,04)', 0.35, 0, 1),
  smudge: tune('painel: vidro', 'dedadas', 0.7, 0, 1.5),
  dust: tune('painel: vidro', 'pó', 0.6, 0, 1.5),
  scratches: tune('painel: vidro', 'riscos', 0.7, 0, 1.5),
  ledStart: tune('painel: LEDs', 'início (rpm)', 12600, 6000, 16000, 50),
  ledFull: tune('painel: LEDs', 'cheio (rpm)', 15000, 8000, 16500, 50),
  ledLimit: tune('painel: LEDs', 'limite: piscam (rpm)', 15500, 8000, 17000, 50),
  ledFlash: tune('painel: LEDs', 'pisca (Hz)', 8, 1, 20, 0.5),
  ledGain: tune('painel: LEDs', 'intensidade', 6, 0, 30, 0.1),
  ledHalo: tune('painel: LEDs', 'halo', 0.22, 0, 1),
};

/** cores dos LED (lineares): alarme frio, 4 verdes, 3 âmbar, 3 vermelhos, alarme */
const LED_COLORS = [
  [0.05, 0.3, 1],
  [0.1, 1, 0.12],
  [0.1, 1, 0.12],
  [0.1, 1, 0.12],
  [0.1, 1, 0.12],
  [1, 0.55, 0.02],
  [1, 0.55, 0.02],
  [1, 0.55, 0.02],
  [1, 0.05, 0.03],
  [1, 0.05, 0.03],
  [1, 0.05, 0.03],
  [1, 0.05, 0.03],
];
/** x dos LED (px do canvas) */
const LED_X = [38, 118, 149, 180, 211, 242, 273, 304, 335, 366, 397, 474];

const INK: InkStyles = { on: '#000', ghost: '#e9e9e9' };
const INK_INV: InkStyles = { on: '#fff', ghost: '#222' };

const VERTEX_PARS = /* glsl */ `
varying vec2 vFaceUv;
varying float vNdv;
`;
const VERTEX_MAIN = /* glsl */ `
vFaceUv = uv;
{
  vec3 n = normalize( normalMatrix * objectNormal );
  vec4 mv = modelViewMatrix * vec4( transformed, 1.0 );
  vNdv = dot( n, normalize( -mv.xyz ) );
}
`;

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uFace;
uniform sampler2D uGlass;
uniform vec4 uLcd;      // retângulo do LCD (uv: x, y, largura, altura)
uniform vec2 uDots;
uniform vec4 uLcdP;     // contraste, luz de fundo, grelha, -
uniform vec2 uAngle;    // cos do ângulo: contraste nulo, total
uniform vec4 uGlassP;   // rugosidade, dedadas, pó, riscos
uniform float uLed[ ${LED_N} ];
uniform vec3 uLedCol[ ${LED_N} ];
uniform vec2 uLedPos[ ${LED_N} ];
uniform vec2 uLedP;     // raio (uv em y), halo
varying vec2 vFaceUv;
varying float vNdv;
float fRough;
vec3 fEmit;
`;

const FRAGMENT_COLOR = /* glsl */ `
{
  vec2 uv = vFaceUv;
  vec3 face = texture2D( uFace, uv ).rgb;
  vec4 gl = texture2D( uGlass, uv );
  vec2 l = ( uv - uLcd.xy ) / uLcd.zw;
  float inLcd = step( 0.0, l.x ) * step( l.x, 1.0 ) * step( 0.0, l.y ) * step( l.y, 1.0 );
  // LCD: tinta = escuro no canvas
  float ink = clamp( 1.0 - face.r, 0.0, 1.0 );
  vec2 d = l * uDots;
  vec2 g = fract( d );
  vec2 fw = fwidth( d );
  float vis = ( 1.0 - smoothstep( 0.22, 0.55, max( fw.x, fw.y ) ) ) * uLcdP.z;
  float gap = 1.0 - smoothstep( 0.0, 0.14, g.x ) * smoothstep( 1.0, 0.86, g.x ) * smoothstep( 0.0, 0.14, g.y ) * smoothstep( 1.0, 0.86, g.y );
  ink *= 1.0 - gap * vis * 0.85;
  float c = smoothstep( uAngle.x, uAngle.y, vNdv );
  // transflectivo ao sol: fundo cinzento-esverdeado claro (contraste alto com a tinta quase preta)
  vec3 bg = vec3( 0.34, 0.385, 0.33 ) * ( 1.0 - gap * vis * 0.12 );
  vec3 inkCol = mix( vec3( 0.16, 0.13, 0.2 ), vec3( 0.012, 0.014, 0.016 ), c );
  float k = ink * uLcdP.x * mix( 0.3, 1.0, c );
  vec3 lcd = mix( bg, inkCol, k );
  // moldura serigrafada: preto brilhante com as letras brancas
  vec3 alb = mix( face * 0.9, lcd, inLcd );
  fEmit = vec3( 0.75, 0.86, 0.78 ) * uLcdP.y * ( 1.0 - k * 0.97 ) * inLcd;
  // LED: núcleo (lente) e halo no vidro
  for ( int i = 0; i < ${LED_N}; i++ ) {
    vec2 q = ( uv - uLedPos[ i ] ) * vec2( 2.0, 1.0 );
    float r = length( q ) / uLedP.x;
    float core = 1.0 - smoothstep( 0.8, 1.0, r );
    float dome = core * ( 1.25 - 0.5 * r * r );
    float halo = exp( -r * r * 0.9 ) * ( 1.0 - core * 0.6 );
    alb = mix( alb, uLedCol[ i ] * 0.09 + 0.015, core );
    fEmit += uLedCol[ i ] * uLed[ i ] * ( dome + halo * uLedP.y );
  }
  // vidro: o pó espalha a luz (véu claro) e esconde um pouco o que está por baixo
  float dust = gl.g * uGlassP.z;
  alb = mix( alb, vec3( 0.32, 0.31, 0.29 ), clamp( dust * 0.22, 0.0, 0.5 ) );
  fEmit *= 1.0 - clamp( dust * 0.2, 0.0, 0.4 );
  fRough = clamp( uGlassP.x + gl.r * uGlassP.y * 0.32 + dust * 0.5 + gl.b * uGlassP.w * 0.35, 0.03, 1.0 );
  diffuseColor.rgb = alb;
}
`;

/** desenha a moldura (fixa) no canvas: preto do vidro, letras serigrafadas, aros dos LED */
function drawBezel(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#0b0c0d';
  ctx.fillRect(0, 0, CW, CH);
  // aros à volta dos LED e da janela do LCD
  ctx.strokeStyle = '#3a3c40';
  ctx.lineWidth = 1.5;
  for (const x of LED_X) {
    ctx.beginPath();
    ctx.arc(x, LED_Y, LED_R + 2.5, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = '#55585e';
  ctx.lineWidth = 2;
  ctx.strokeRect(LCD_X - 3, LCD_Y - 3, LCD_W + 6, LCD_H + 6);
  // legendas dos botões (por cima de cada um) e a marca
  ctx.fillStyle = '#d9dade';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 13px system-ui, sans-serif';
  const labels = ['MODE', '\u25B2', '\u25BC', 'OK'];
  BUTTON_Z.forEach((z, i) => ctx.fillText(labels[i], (0.5 - z / FACE_W) * CW, CH - 12));
  ctx.font = 'italic 900 13px system-ui, sans-serif';
  ctx.fillStyle = '#e8e9ec';
  ctx.fillText('LUMETRA', CW / 2, CH - 17);
  ctx.font = 'bold 7px system-ui, sans-serif';
  ctx.fillStyle = '#9a9ca2';
  ctx.fillText('LX-5  KART DATA', CW / 2, CH - 6);
  // legendas dos LED de alarme
  ctx.font = 'bold 9px system-ui, sans-serif';
  ctx.fillStyle = '#b8bac0';
  ctx.fillText('H2O', LED_X[0] + 28, LED_Y);
  ctx.fillText('ALM', LED_X[LED_N - 1] - 28, LED_Y);
}

let bezelCanvas: HTMLCanvasElement | null = null;
/** a moldura é igual em todos os karts: desenha-se uma vez */
function sharedBezel(): HTMLCanvasElement {
  if (!bezelCanvas) {
    bezelCanvas = document.createElement('canvas');
    bezelCanvas.width = CW;
    bezelCanvas.height = CH;
    drawBezel(bezelCanvas.getContext('2d')!);
  }
  return bezelCanvas;
}

/** estado mostrado (só se redesenha quando algum destes muda) */
interface Shown {
  lap: number;
  big: number;
  frozen: boolean;
  rpm: number;
  speed: number;
  last: number;
  best: number;
  delta: number;
  lapN: number;
  laps: number;
  temp: number;
  bars: number;
  flags: number;
}

export class DashDisplay {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshPhysicalMaterial;
  private readonly canvas: HTMLCanvasElement | null;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly lcd: HTMLCanvasElement | null;
  private readonly lctx: CanvasRenderingContext2D | null;
  private readonly texture: THREE.CanvasTexture | null;
  private readonly bezel: HTMLCanvasElement | null;
  private readonly led = new Float32Array(LED_N);
  private readonly uniforms: Record<string, THREE.IUniform>;
  readonly temp = new EngineTemp();
  private clock = 0;
  private since = 1e9;
  private tempSince = 1e9;
  private tempShown = 0;
  private rpmF = 0;
  private deltaF = 0;
  private hasDelta = false;
  private lastSeenLast: number | null = null;
  private freezeLeft = 0;
  private frozenLap = 0;
  private frozenN = 0;
  private frozenDelta: number | null = null;
  private prevBest: number | null = null;
  private settle = 0;
  private readonly shown: Shown = { lap: -1, big: -1, frozen: false, rpm: -1, speed: -1, last: -1, best: -1, delta: 1e9, lapN: -1, laps: -1, temp: -1, bars: -1, flags: -1 };
  private readonly next: Shown = { lap: 0, big: 0, frozen: false, rpm: 0, speed: 0, last: 0, best: 0, delta: 0, lapN: 0, laps: 0, temp: 0, bars: 0, flags: 0 };

  constructor(
    private readonly ghost: boolean,
    private readonly rpmMax: number,
  ) {
    const geo = new THREE.PlaneGeometry(FACE_W, FACE_H).rotateY(Math.PI / 2);
    const doc = typeof document !== 'undefined';
    this.canvas = doc ? document.createElement('canvas') : null;
    this.lcd = doc ? document.createElement('canvas') : null;
    this.bezel = doc ? sharedBezel() : null;
    if (this.canvas && this.lcd) {
      this.canvas.width = CW;
      this.canvas.height = CH;
      this.lcd.width = DOTS_X;
      this.lcd.height = DOTS_Y;
    }
    this.ctx = this.canvas?.getContext('2d') ?? null;
    this.lctx = this.lcd?.getContext('2d') ?? null;
    if (this.lctx) this.lctx.imageSmoothingEnabled = false;
    if (this.ctx) this.ctx.imageSmoothingEnabled = false;
    this.texture = this.canvas ? new THREE.CanvasTexture(this.canvas) : null;
    if (this.texture) {
      this.texture.colorSpace = THREE.SRGBColorSpace;
      this.texture.anisotropy = 8;
      this.texture.minFilter = THREE.LinearMipmapLinearFilter;
      this.texture.magFilter = THREE.LinearFilter;
    }
    const ledPos = LED_X.map((x) => new THREE.Vector2(x / CW, 1 - LED_Y / CH));
    this.uniforms = {
      uFace: { value: this.texture },
      uGlass: { value: doc ? glassTexture() : null },
      uLcd: { value: new THREE.Vector4(LCD_X / CW, 1 - (LCD_Y + LCD_H) / CH, LCD_W / CW, LCD_H / CH) },
      uDots: { value: new THREE.Vector2(DOTS_X, DOTS_Y) },
      uLcdP: { value: new THREE.Vector4() },
      uAngle: { value: new THREE.Vector2() },
      uGlassP: { value: new THREE.Vector4() },
      uLed: { value: this.led },
      uLedCol: { value: LED_COLORS.map((c) => new THREE.Vector3(c[0], c[1], c[2])) },
      uLedPos: { value: ledPos },
      uLedP: { value: new THREE.Vector2(LED_R / CH, 0.2) },
    };
    this.material = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.16, metalness: 0, specularIntensity: 0.35 });
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_MAIN}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_COLOR}`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = fRough;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = fEmit;');
    };
    this.material.customProgramCacheKey = () => 'kart-dash-face';
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.castShadow = false;
    this.applyParams();
    this.redraw(true);
  }

  private applyParams(): void {
    const u = this.uniforms;
    (u.uLcdP.value as THREE.Vector4).set(P.contrast.value, this.ghost ? 0 : P.backlight.value, P.grid.value, 0);
    (u.uAngle.value as THREE.Vector2).set(P.angle0.value, P.angle1.value);
    (u.uGlassP.value as THREE.Vector4).set(P.glassRough.value, P.smudge.value, P.dust.value, P.scratches.value);
    (u.uLedP.value as THREE.Vector2).y = P.ledHalo.value;
    this.material.specularIntensity = P.glassSpec.value;
  }

  /**
   * A cada frame: LED já (pelas rpm sem filtro); o LCD ao ritmo do instrumento.
   * `dash` null = sem telemetria (karts dos outros): só os LED e o motor.
   */
  update(dt: number, rpm: number, throttle: number, speed: number, dash: DashData | null): void {
    if (this.ghost) return;
    this.clock += dt;
    this.applyParams();
    this.temp.update(dt, rpm, this.rpmMax, throttle, speed);
    // ---------------------------------------------------------------- LED
    // os limiares afinados são os do 125 (16 000 rpm): escalam com o regime do motor (elétrico: 7000)
    const k = this.rpmMax / 16000;
    const start = P.ledStart.value * k;
    const full = Math.max(start + 50, P.ledFull.value * k);
    const n = Math.max(0, Math.min(10, Math.floor(((rpm - start) / (full - start)) * 10 + 1)));
    const limit = rpm >= P.ledLimit.value * k;
    const blink = Math.sin(this.clock * Math.PI * 2 * P.ledFlash.value) > -0.2;
    const gain = P.ledGain.value;
    for (let i = 0; i < 10; i++) this.led[i + 1] = (limit ? blink : rpm >= start && i < n) ? gain : 0;
    const slowBlink = Math.sin(this.clock * Math.PI * 2 * 2) > 0;
    this.led[0] = this.temp.cold ? gain * 0.5 : 0;
    this.led[LED_N - 1] = this.temp.hot && slowBlink ? gain : 0;
    // ---------------------------------------------------------------- filtros e estado da volta
    this.rpmF += (rpm - this.rpmF) * (P.rpmTau.value > 0 ? 1 - Math.exp(-dt / P.rpmTau.value) : 1);
    if (dash) {
      if (dash.delta != null) {
        if (!this.hasDelta) this.deltaF = dash.delta;
        this.deltaF += (dash.delta - this.deltaF) * (P.deltaTau.value > 0 ? 1 - Math.exp(-dt / P.deltaTau.value) : 1);
        this.hasDelta = true;
      } else this.hasDelta = false;
      if (dash.lastLap != null && dash.lastLap !== this.lastSeenLast) {
        // passou a meta: a volta feita fica parada no ecrã, com o delta para a melhor de antes
        this.freezeLeft = P.freeze.value;
        this.frozenLap = dash.lastLap;
        this.frozenN = Math.max(0, dash.lap - 1);
        this.frozenDelta = this.prevBest != null ? dash.lastLap - this.prevBest : null;
      }
      this.lastSeenLast = dash.lastLap;
      this.prevBest = dash.bestLap;
    }
    this.freezeLeft = Math.max(0, this.freezeLeft - dt);
    this.tempSince += dt;
    if (this.tempSince >= 1) {
      this.tempSince = 0;
      this.tempShown = Math.round(this.temp.value);
    }
    this.since += dt;
    if (this.since < 1 / P.hz.value || !dash) {
      return;
    }
    this.since = 0;
    this.sample(dash, speed);
    this.redraw(false);
  }

  /** o que o LCD vai mostrar (inteiros, para comparar com o que já está) */
  private sample(dash: DashData, speed: number): void {
    const s = this.next;
    s.frozen = this.freezeLeft > 0;
    s.big = Math.min(59999, Math.round((s.frozen ? this.frozenLap : dash.running ? dash.lapTime : 0) * 100));
    s.lap = s.frozen ? this.frozenN : dash.lap;
    s.rpm = Math.round(this.rpmF / 10) * 10;
    s.speed = Math.round((dash.speed || speed) * 3.6);
    s.last = dash.lastLap != null ? Math.min(59999, Math.round(dash.lastLap * 100)) : -1;
    s.best = dash.bestLap != null ? Math.min(59999, Math.round(dash.bestLap * 100)) : -1;
    const dl = s.frozen ? this.frozenDelta : this.hasDelta ? this.deltaF : null;
    s.delta = dl == null ? 1e9 : Math.max(-999, Math.min(999, Math.round(dl * 100)));
    s.lapN = dash.lap;
    s.laps = dash.laps;
    s.temp = this.tempShown;
    const b0 = P.barMin.value * (this.rpmMax / 16000);
    const b1 = Math.max(b0 + 500, P.barMax.value * (this.rpmMax / 16000));
    s.bars = Math.max(0, Math.min(RPM_BARS, Math.round(((this.rpmF - b0) / (b1 - b0)) * RPM_BARS)));
    s.flags = (dash.valid ? 0 : 1) | (this.temp.hot ? 2 : 0) | (this.temp.cold ? 4 : 0) | (this.temp.hot && Math.floor(this.clock * 2) % 2 ? 8 : 0);
  }

  private redraw(force: boolean): void {
    const ctx = this.ctx;
    const l = this.lctx;
    if (!ctx || !l || !this.lcd || !this.bezel || !this.texture) return;
    const s = this.next;
    const o = this.shown;
    const same = s.big === o.big && s.frozen === o.frozen && s.lap === o.lap && s.rpm === o.rpm && s.speed === o.speed && s.last === o.last && s.best === o.best && s.delta === o.delta && s.lapN === o.lapN && s.laps === o.laps && s.temp === o.temp && s.bars === o.bars && s.flags === o.flags;
    // o resto da imagem anterior apaga-se nos refrescos seguintes, mesmo sem mudanças
    if (!force && same && this.settle <= 0) return;
    this.settle = same ? this.settle - 1 : 3;
    const fromIdle = o.lap === -2;
    Object.assign(o, s);
    if (force) o.lap = -2;
    // resposta dos cristais: o que estava não desaparece de uma vez
    l.globalAlpha = force || fromIdle ? 1 : 1 - P.response.value;
    l.fillStyle = '#fff';
    l.fillRect(0, 0, DOTS_X, DOTS_Y);
    l.globalAlpha = 1;
    if (!this.ghost && !force) this.drawLcd(l, s);
    else if (!this.ghost) this.drawIdle(l);
    ctx.drawImage(this.bezel, 0, 0);
    ctx.drawImage(this.lcd, LCD_X, LCD_Y, LCD_W, LCD_H);
    this.texture.needsUpdate = true;
  }

  /** ecrã de arranque (sem telemetria): marca e versão */
  private drawIdle(l: CanvasRenderingContext2D): void {
    l.fillStyle = '#000';
    text5(l, 'LUMETRA', 93, 34);
    text5(l, 'LX-5', 103, 50);
  }

  private drawLcd(l: CanvasRenderingContext2D, s: Shown): void {
    // ---------------------------------------------------------------- conta-rotações (barras a subir)
    for (let i = 0; i < RPM_BARS; i++) {
      const h = 4 + Math.round((i / (RPM_BARS - 1)) * 8);
      l.fillStyle = i < s.bars ? '#000' : INK.ghost;
      l.fillRect(i * 6, 12 - h, 5, h);
    }
    l.fillStyle = '#000';
    const b0 = P.barMin.value * (this.rpmMax / 16000);
    const b1 = Math.max(b0 + 500, P.barMax.value * (this.rpmMax / 16000));
    const step = this.rpmMax > 10000 ? 2 : 1;
    for (let k = step; k <= Math.floor(b1 / 1000); k += step) {
      const x = ((k * 1000 - b0) / (b1 - b0)) * RPM_BARS * 6 - 0.5;
      if (x >= 3 && x <= DOTS_X - 4) int3(l, k, x, 14);
    }
    // ---------------------------------------------------------------- tempo grande (volta atual, ou a feita, parada)
    const bigY = 26;
    if (s.frozen) {
      l.fillRect(0, bigY - 4, 42, 9);
      l.fillStyle = '#fff';
      const x = text5(l, 'LAP', 1, bigY - 3);
      text5(l, String(s.lap), x + 2, bigY - 3);
      l.fillStyle = '#000';
    } else if (s.flags & 1) {
      l.fillRect(0, bigY - 4, 22, 9);
      l.fillStyle = '#fff';
      text5(l, 'INV', 2, bigY - 3);
      l.fillStyle = '#000';
    }
    timeSeg(l, s.big, 4, bigY + 7, 18, 28, 4, true);
    // ---------------------------------------------------------------- rpm e velocidade
    const rx = 146;
    numSeg(l, s.rpm, 5, rx, 22, 9, 15, 2);
    l.fillStyle = '#000';
    text5(l, 'RPM', 207, 30);
    numSeg(l, s.speed, 3, rx + 22, 42, 9, 15, 2);
    l.fillStyle = '#000';
    text5(l, 'KMH', 207, 50);
    // separadores
    l.fillStyle = '#000';
    l.fillRect(0, 63, DOTS_X, 1);
    l.fillRect(78, 66, 1, 30);
    l.fillRect(152, 66, 1, 30);
    // ---------------------------------------------------------------- última e melhor
    text5(l, 'LAST', 1, 67);
    timeSeg(l, s.last, 27, 66, 7, 11, 1, false);
    l.fillStyle = '#000';
    text5(l, 'BEST', 1, 84);
    timeSeg(l, s.best, 27, 83, 7, 11, 1, false);
    // ---------------------------------------------------------------- delta
    l.fillStyle = '#000';
    text5(l, 'DELTA', 80, 67);
    if (s.delta !== 1e9) {
      const neg = s.delta < 0;
      const a = Math.abs(s.delta);
      // sinal: − ou + (barra vertical a mais)
      l.fillRect(81, 85, 7, 2);
      if (!neg) l.fillRect(83.5, 82, 2, 8);
      seg7(l, Math.floor(a / 100) % 10, 91, 77, 11, 18, 2, INK);
      l.fillStyle = '#000';
      l.fillRect(104, 93, 2, 2);
      seg7(l, Math.floor(a / 10) % 10, 108, 77, 11, 18, 2, INK);
      seg7(l, a % 10, 121, 77, 11, 18, 2, INK);
    } else {
      for (const x of [91, 108, 121]) seg7(l, SEG_MINUS, x, 77, 11, 18, 2, INK);
    }
    // ---------------------------------------------------------------- volta n/total e água
    l.fillStyle = '#000';
    let x = text5(l, 'LAP', 156, 67);
    x = text5(l, String(s.lapN), x + 3, 67);
    if (s.laps > 0) text5(l, '/' + String(s.laps), x, 67);
    const hotOn = (s.flags & 8) !== 0;
    if (hotOn) {
      l.fillRect(155, 80, 73, 15);
      l.fillStyle = '#fff';
    }
    text5(l, 'H2O', 157, 84);
    const ink = hotOn ? INK_INV : INK;
    numSeg(l, s.temp, 2, 182, 81, 7, 11, 1, ink);
    l.fillStyle = hotOn ? '#fff' : '#000';
    text5(l, '°C', 201, 81);
    if (s.flags & 4) text5(l, 'LO', 214, 88);
  }

  dispose(): void {
    this.texture?.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

/** inteiro em 7 segmentos com `digits` algarismos (zeros à esquerda apagados) */
function numSeg(l: CanvasRenderingContext2D, v: number, digits: number, x: number, y: number, w: number, h: number, t: number, ink: InkStyles = INK): void {
  let div = 1;
  for (let i = 1; i < digits; i++) div *= 10;
  let started = false;
  for (let i = 0; i < digits; i++) {
    const d = Math.floor(v / div) % 10;
    started = started || d > 0 || i === digits - 1;
    seg7(l, started ? d : SEG_BLANK, x + i * (w + 2), y, w, h, t, ink);
    div /= 10;
  }
}

/** tempo m:ss.cc em 7 segmentos (centésimos; −1 = sem tempo: traços) */
function timeSeg(l: CanvasRenderingContext2D, cs: number, x: number, y: number, w: number, h: number, t: number, big: boolean): void {
  const none = cs < 0;
  const m = none ? 0 : Math.floor(cs / 6000);
  const sec = none ? 0 : Math.floor(cs / 100) % 60;
  const c = none ? 0 : cs % 100;
  const g = big ? 4 : 2;
  const dg = (d: number) => (none ? SEG_MINUS : d);
  seg7(l, dg(m), x, y, w, h, t, INK);
  x += w + g;
  // dois pontos
  l.fillStyle = '#000';
  l.fillRect(x, y + Math.round(h * 0.28), t, t);
  l.fillRect(x, y + Math.round(h * 0.68), t, t);
  x += t + g;
  seg7(l, dg(Math.floor(sec / 10)), x, y, w, h, t, INK);
  x += w + g;
  seg7(l, dg(sec % 10), x, y, w, h, t, INK);
  x += w + g;
  l.fillStyle = '#000';
  l.fillRect(x, y + h - t, t, t);
  x += t + g;
  seg7(l, dg(Math.floor(c / 10)), x, y, w, h, t, INK);
  x += w + g;
  seg7(l, dg(c % 10), x, y, w, h, t, INK);
}
