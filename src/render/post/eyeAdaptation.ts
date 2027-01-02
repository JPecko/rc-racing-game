import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { tune } from '../kart/tuning';

/**
 * Adaptação do olho à luz (exposição automática lenta), toda na GPU, sem ler
 * píxeis para o CPU (não para o pipeline):
 *
 *  1. luminância da cena (HDR, antes do tone mapping) em 64², em logaritmo e
 *     com peso ao centro (o olhar vai para a pista à frente, não para o céu
 *     nas bordas nem para o fundo do cockpit);
 *  2. média por reduções 64 → 16 → 4 → 1;
 *  3. a exposição base é física (EV100 fixo da câmara, light/lightRig.ts: as
 *     unidades da cena já estão em EV100 = 15); a adaptação só a corrige em
 *     parte — fator = (referência / média)^força, com a referência = a
 *     luminância média de uma cena típica ao sol (aí o fator é 1) e força < 1
 *     (o olho e as câmaras não compensam tudo: a sombra continua mais escura) —
 *     limitado a uma janela estreita (≈ −0,4 a +0,6 EV) e seguido devagar: abre
 *     em ~1,8 s ao entrar na sombra das árvores e fecha em ~0,8 s ao sair para
 *     o sol (o olho adapta mais depressa à luz);
 *  4. o OutputPass (tone mapping fílmico + sRGB) multiplica pela exposição de
 *     1×1 antes da curva.
 *
 * Desligada, o OutputPass multiplica por 1 exatamente. `?lightdebug` mostra a
 * luminância em falsa cor (EV acima/abaixo do cinzento médio, já com a
 * exposição): azul ≤ −4, ciano −2, verde 0 (cinzento médio), amarelo +2,
 * vermelho ≥ +3 (perto do branco), magenta = queimado.
 */
const P = {
  key: tune('luz · exposição', 'adaptação: lum. de referência', 0.095, 0.02, 1.5, 0.005),
  strength: tune('luz · exposição', 'adaptação: força (0–1)', 0.6, 0, 1, 0.01),
  minEV: tune('luz · exposição', 'adaptação: mín. (EV)', -0.4, -2, 0, 0.05),
  maxEV: tune('luz · exposição', 'adaptação: máx. (EV)', 0.6, 0, 2, 0.05),
  tauOpen: tune('luz · exposição', 'adaptação: abrir na sombra (s)', 1.8, 0.1, 6, 0.05),
  tauClose: tune('luz · exposição', 'adaptação: fechar ao sol (s)', 0.8, 0.1, 6, 0.05),
};

/**
 * Escala da luminância de referência, posta pela LightRig: a referência é a de uma cena ao
 * sol com a EV100 de dia; com a câmara a outra EV100 (num pavilhão) a referência desce na
 * mesma proporção (2^(EV − EV de dia)).
 */
export const ADAPT_KEY_SCALE = { value: 1 };

/** ?lightdebug: luminância em falsa cor */
export const LIGHT_DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('lightdebug');

/** ?exposure=fixed desliga a adaptação (comparar) */
const FIXED = typeof location !== 'undefined' && new URLSearchParams(location.search).get('exposure') === 'fixed';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

/** cena → log(luminância) com peso ao centro: R = Σ w·log L, G = Σ w (médias de 4 amostras) */
const LUM_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  varying vec2 vUv;
  float lumAt(vec2 uv) {
    vec3 c = texture2D(tDiffuse, uv).rgb;
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
  }
  void main() {
    vec2 o = vec2(0.25 / 64.0);
    float l = 0.25 * (log(lumAt(vUv + vec2(-o.x, -o.y)) + 1e-3) + log(lumAt(vUv + vec2(o.x, -o.y)) + 1e-3)
                    + log(lumAt(vUv + vec2(-o.x, o.y)) + 1e-3) + log(lumAt(vUv + vec2(o.x, o.y)) + 1e-3));
    vec2 c = (vUv - vec2(0.5, 0.55)) * vec2(1.6, 2.0);
    float w = exp(-2.2 * dot(c, c));
    gl_FragColor = vec4(l * w, w, 0.0, 1.0);
  }`;

/** média de 4×4 texels da fonte (tamanho `srcSize`) */
const REDUCE_FRAG = /* glsl */ `
  uniform sampler2D tSrc;
  uniform float srcSize;
  varying vec2 vUv;
  void main() {
    vec2 sum = vec2(0.0);
    vec2 base = (floor(vUv * srcSize / 4.0) * 4.0 + 0.5) / srcSize;
    for (int y = 0; y < 4; y++)
      for (int x = 0; x < 4; x++)
        sum += texture2D(tSrc, base + vec2(float(x), float(y)) / srcSize).rg;
    gl_FragColor = vec4(sum / 16.0, 0.0, 1.0);
  }`;

/** exposição seguida devagar (1×1, entre dois alvos) */
const ADAPT_FRAG = /* glsl */ `
  uniform sampler2D tAvg;
  uniform sampler2D tPrev;
  uniform float key;
  uniform float strength;
  uniform float minE;
  uniform float maxE;
  uniform float kOpen;
  uniform float kClose;
  uniform float reset;
  varying vec2 vUv;
  void main() {
    vec2 a = texture2D(tAvg, vec2(0.5)).rg;
    float avg = exp(a.r / max(a.g, 1e-4));
    float target = clamp(pow(key / max(avg, 1e-4), strength), minE, maxE);
    float prev = texture2D(tPrev, vec2(0.5)).r;
    if (reset > 0.5 || !(prev > 0.0) || prev > 100.0) prev = target;
    float k = target > prev ? kOpen : kClose;
    gl_FragColor = vec4(prev + (target - prev) * k, avg, target, 1.0);
  }`;

export class EyeAdaptationPass extends Pass {
  /** ligada (kart); desligada a exposição fica em 1 */
  active = false;
  /** s do frame (para a constante de tempo) */
  dt = 1 / 60;
  private reset = true;
  private readonly lumRT: THREE.WebGLRenderTarget;
  private readonly reduceRT: THREE.WebGLRenderTarget[];
  private readonly adaptRT: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private cur = 0;
  private readonly lumMat: THREE.ShaderMaterial;
  private readonly reduceMat: THREE.ShaderMaterial;
  private readonly adaptMat: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private readonly white: THREE.DataTexture;
  /** uniforms partilhados com o OutputPass */
  readonly exposure: { value: THREE.Texture };

  constructor() {
    super();
    this.needsSwap = false;
    const rt = (n: number) =>
      new THREE.WebGLRenderTarget(n, n, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.lumRT = new THREE.WebGLRenderTarget(64, 64, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.reduceRT = [rt(16), rt(4), rt(1)];
    this.adaptRT = [rt(1), rt(1)];
    this.lumMat = new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null } }, vertexShader: VERT, fragmentShader: LUM_FRAG, depthTest: false, depthWrite: false });
    this.reduceMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null }, srcSize: { value: 64 } }, vertexShader: VERT, fragmentShader: REDUCE_FRAG, depthTest: false, depthWrite: false });
    this.adaptMat = new THREE.ShaderMaterial({
      uniforms: { tAvg: { value: null }, tPrev: { value: null }, key: { value: 0.3 }, strength: { value: 1 }, minE: { value: 1 }, maxE: { value: 1 }, kOpen: { value: 0 }, kClose: { value: 0 }, reset: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: ADAPT_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this.white.needsUpdate = true;
    this.exposure = { value: this.white };
  }

  render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    if (!this.active || FIXED) {
      this.exposure.value = this.white;
      this.reset = true;
      return;
    }
    const prevTarget = renderer.getRenderTarget();
    // 1. luminância
    this.lumMat.uniforms.tDiffuse.value = read.texture;
    this.quad.material = this.lumMat;
    renderer.setRenderTarget(this.lumRT);
    this.quad.render(renderer);
    // 2. reduções
    let src: THREE.WebGLRenderTarget = this.lumRT;
    let size = 64;
    this.quad.material = this.reduceMat;
    for (const dst of this.reduceRT) {
      this.reduceMat.uniforms.tSrc.value = src.texture;
      this.reduceMat.uniforms.srcSize.value = size;
      renderer.setRenderTarget(dst);
      this.quad.render(renderer);
      src = dst;
      size /= 4;
    }
    // 3. adaptação
    const a = this.adaptMat.uniforms;
    const dt = Math.max(0, Math.min(0.25, this.dt));
    a.tAvg.value = src.texture;
    a.tPrev.value = this.adaptRT[this.cur].texture;
    a.key.value = P.key.value * ADAPT_KEY_SCALE.value;
    a.strength.value = P.strength.value;
    a.minE.value = Math.pow(2, P.minEV.value);
    a.maxE.value = Math.pow(2, P.maxEV.value);
    a.kOpen.value = 1 - Math.exp(-dt / P.tauOpen.value);
    a.kClose.value = 1 - Math.exp(-dt / P.tauClose.value);
    a.reset.value = this.reset ? 1 : 0;
    this.reset = false;
    this.cur = 1 - this.cur;
    this.quad.material = this.adaptMat;
    renderer.setRenderTarget(this.adaptRT[this.cur]);
    this.quad.render(renderer);
    renderer.setRenderTarget(prevTarget);
    this.exposure.value = this.adaptRT[this.cur].texture;
  }

  /** só para depuração/testes: lê a exposição atual, a luminância média e o alvo (para o CPU; força a GPU a acabar) */
  readDebug(renderer: THREE.WebGLRenderer): { exposure: number; avgLum: number; target: number } | null {
    if (!this.active || FIXED) return null;
    const buf = new Uint16Array(4);
    renderer.readRenderTargetPixels(this.adaptRT[this.cur], 0, 0, 1, 1, buf);
    const h = THREE.DataUtils.fromHalfFloat;
    return { exposure: h(buf[0]), avgLum: h(buf[1]), target: h(buf[2]) };
  }

  /** a próxima medida começa do alvo (troca de pista ou de câmara) */
  cut(): void {
    this.reset = true;
  }

  dispose(): void {
    this.lumRT.dispose();
    for (const r of this.reduceRT) r.dispose();
    for (const r of this.adaptRT) r.dispose();
    this.lumMat.dispose();
    this.reduceMat.dispose();
    this.adaptMat.dispose();
    this.quad.dispose();
    this.white.dispose();
  }
}

/**
 * OutputPass (tone mapping + sRGB) que multiplica a cor pela exposição da
 * adaptação (textura 1×1) antes da curva. Com a textura branca é exatamente o
 * OutputPass de sempre. Com `?lightdebug` desenha a luminância em falsa cor.
 */
export function createAdaptiveOutputPass(exposure: { value: THREE.Texture }): OutputPass {
  const pass = new OutputPass();
  const mat = (pass as unknown as { material: THREE.RawShaderMaterial }).material;
  mat.uniforms.tExposure = exposure;
  const before = mat.fragmentShader;
  mat.fragmentShader = before
    .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse;\n\t\tuniform sampler2D tExposure;')
    .replace(/gl_FragColor = texture2D\( tDiffuse, vUv \);/, 'gl_FragColor = texture2D( tDiffuse, vUv );\n\t\t\tgl_FragColor.rgb *= texture2D( tExposure, vec2( 0.5 ) ).r;');
  if (mat.fragmentShader === before || !mat.fragmentShader.includes('texture2D( tExposure')) {
    console.warn('[exposição] OutputPass do three inesperado: adaptação desligada');
    mat.fragmentShader = before;
  } else if (LIGHT_DEBUG) {
    mat.fragmentShader = mat.fragmentShader
      .replace('uniform sampler2D tExposure;', `uniform sampler2D tExposure;\n${FALSE_COLOUR}`)
      .replace('#ifdef SRGB_TRANSFER', 'gl_FragColor.rgb = pfFalseColour( dbgLum );\n\t\t\t#ifdef SRGB_TRANSFER')
      .replace('gl_FragColor.rgb *= texture2D( tExposure, vec2( 0.5 ) ).r;', 'gl_FragColor.rgb *= texture2D( tExposure, vec2( 0.5 ) ).r;\n\t\t\tfloat dbgLum = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) * toneMappingExposure;');
  }
  mat.needsUpdate = true;
  return pass;
}

/** falsa cor por EV relativo ao cinzento médio (0,18), já com a exposição */
const FALSE_COLOUR = /* glsl */ `
		vec3 pfFalseColour( float lum ) {
			float ev = log2( max( lum, 1e-6 ) / 0.18 );
			if ( ev > 4.5 ) return vec3( 1.0, 0.0, 1.0 );
			vec3 c = ev < -4.0 ? vec3( 0.0, 0.0, 0.25 )
				: ev < -2.0 ? mix( vec3( 0.0, 0.0, 1.0 ), vec3( 0.0, 1.0, 1.0 ), ( ev + 4.0 ) / 2.0 )
				: ev < 0.0 ? mix( vec3( 0.0, 1.0, 1.0 ), vec3( 0.0, 0.8, 0.0 ), ( ev + 2.0 ) / 2.0 )
				: ev < 2.0 ? mix( vec3( 0.0, 0.8, 0.0 ), vec3( 1.0, 1.0, 0.0 ), ev / 2.0 )
				: mix( vec3( 1.0, 1.0, 0.0 ), vec3( 1.0, 0.0, 0.0 ), clamp( ev - 2.0, 0.0, 1.0 ) );
			// riscas finas em cada EV inteiro (ler os degraus)
			float edge = abs( fract( ev ) - 0.5 );
			return c * ( edge > 0.46 ? 0.55 : 1.0 );
		}`;
