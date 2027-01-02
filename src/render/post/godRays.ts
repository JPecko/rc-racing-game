import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import type { PostContext, PostEffect } from './types';
import { INDOOR } from '../light/hallLight';

/** resolução dos alvos intermédios em relação ao ecrã (1/4: os raios são difusos, não precisam de mais) */
const SCALE = 0.25;
/** amostras da desfocagem radial principal (com jitter, para não haver degraus) */
const SAMPLES = 40;
/** amostras da segunda passagem, que alisa o grão do jitter ao longo do raio */
const SMOOTH_SAMPLES = 8;
/** comprimento máximo do raio no ecrã (em UV): com o sol muito fora do ecrã os passos não explodem */
const MAX_LENGTH = 0.85;
/** fração do caminho até ao sol que cada píxel percorre */
const DENSITY = 0.9;
/** decaimento por amostra (luz que se perde ao longo do raio) */
const DECAY = 0.94;
/** distância máxima (em UV) do sol virtual para lá da borda do ecrã */
const VIRTUAL_OUT = 0.45;
/** fator "virado para o sol" (cosseno entre a frente da câmara e o sol): começa a aparecer / intensidade total */
const FACING_MIN = 0.0;
const FACING_FULL = 0.45;
/** intensidade final: subtil, para a pista continuar legível */
const EXPOSURE = 0.5;
/** metros de ar para a luz dispersa chegar a ~63% (sobre a geometria; o céu leva 40%, para o halo não virar mancha) */
const AIR_DEPTH = 35;
/** teto do brilho do céu no mapa de luz (o disco do sol em HDR saturava tudo) */
const SKY_CLAMP = 3.0;
/** tom quente da luz dispersa (linear) */
const TINT = new THREE.Color(1.0, 0.84, 0.62);

/** ?godrays=debug: mostra só a luz dispersa; ?godrays=mask: só o mapa de luz; ?godrays=zero: calcula tudo mas não soma (comparações) */
const DEBUG = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('godrays');

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * Mapa de luz (1/4 da resolução): só o céu emite (profundidade no plano
 * distante: o Sky.js não escreve profundidade, por isso fica a 1.0), pesado
 * pela proximidade angular ao sol e pelo brilho real do céu (as nuvens dão
 * menos). Tudo o que tem geometria — árvores, bancadas, rede, colinas ao longe
 * com nevoeiro — é oclusor, por isso a neblina do horizonte não vira uma mancha.
 * Lê 4 amostras de profundidade por texel para as folhas darem fração de céu
 * em vez de serrilhado.
 */
const MASK_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 texel;
uniform mat4 invProj;
uniform vec3 sunView;
uniform vec2 sunUv;
uniform float aspect;
varying vec2 vUv;
float sky(vec2 uv) { return step(0.999999, texture2D(tDepth, uv).x); }
void main() {
  vec2 o = texel * 0.25;
  float s = 0.25 * (sky(vUv + vec2(-o.x, -o.y)) + sky(vUv + vec2(o.x, -o.y)) + sky(vUv + vec2(-o.x, o.y)) + sky(vUv + vec2(o.x, o.y)));
  if (s <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec4 v = invProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 dir = normalize(v.xyz / v.w);
  float c = max(dot(dir, sunView), 0.0);
  // termo largo (o céu ainda dispersa luz a 40° do sol), concentrado no ecrã à
  // volta do sol (virtual) para os raios terem uma origem, + núcleo à volta do
  // próprio sol quando está à vista; longe do sol o céu não emite
  vec2 d = (vUv - sunUv) * vec2(aspect, 1.0);
  float w = 0.7 * pow(c, 3.0) * exp(-2.0 * dot(d, d)) + 0.3 * pow(c, 64.0);
  vec3 col = min(texture2D(tColor, vUv).rgb, vec3(${SKY_CLAMP.toFixed(2)}));
  gl_FragColor = vec4(col * (s * w), 1.0);
}`;

/**
 * Dispersão radial (GPU Gems 3, "Volumetric Light Scattering as a Post-Process"):
 * cada píxel caminha em direção ao sol no ecrã e soma a luz que encontra,
 * com decaimento. Fora do ecrã a textura prende-se à borda (clamp): assume-se que para lá
 * dela continua o que lá está (normalmente céu, acima do topo), e assim os
 * raios entram pela borda quando o sol está fora do ecrã, sem faixa escura.
 */
const BLUR_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 sunUv;
uniform float length_;
uniform float decay;
uniform float jitter;
uniform float samples;
varying vec2 vUv;
#define N ${'{N}'}
void main() {
  vec2 toSun = sunUv - vUv;
  float d = length(toSun);
  vec2 stepv = d > 1e-5 ? toSun / d * min(d * ${DENSITY.toFixed(3)}, length_) / samples : vec2(0.0);
  // ruído por píxel (interleaved gradient noise) para desfazer os degraus entre amostras
  float n = jitter > 0.5 ? fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) : 0.5;
  vec2 uv = vUv + stepv * n;
  vec3 sum = vec3(0.0);
  float illum = 1.0;
  float wsum = 0.0;
  for (int i = 0; i < N; i++) {
    sum += texture2D(tInput, uv).rgb * illum;
    wsum += illum;
    illum *= decay;
    uv += stepv;
  }
  gl_FragColor = vec4(sum / wsum, 1.0);
}`;

/** soma a luz dispersa (já em resolução total, bilinear) por cima da imagem HDR */
const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tRays;
uniform sampler2D tDepth;
uniform vec3 tint;
uniform float strength;
uniform float debug;
uniform float cameraNear;
uniform float cameraFar;
varying vec2 vUv;
void main() {
  vec4 base = texture2D(tDiffuse, vUv);
  vec3 rays = texture2D(tRays, vUv).rgb;
  float z = texture2D(tDepth, vUv).x;
  float isSky = step(0.999999, z);
  // a luz dispersa cresce com a quantidade de ar entre a câmara e o que se vê:
  // o carro, a pista perto e os objetos próximos ficam nítidos; árvores e
  // bancadas ao longe recebem os raios por cima
  float dist = cameraNear * cameraFar / (cameraFar - z * (cameraFar - cameraNear));
  float air = isSky > 0.5 ? 0.4 : 1.0 - exp(-dist / ${AIR_DEPTH.toFixed(1)});
  gl_FragColor = vec4(base.rgb + rays * tint * (strength * air), base.a);
  if (debug > 0.5) gl_FragColor = vec4(rays * 4.0, 1.0);
}`;

function blurMaterial(n: number, jitter: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: null },
      sunUv: { value: new THREE.Vector2() },
      length_: { value: MAX_LENGTH },
      decay: { value: DECAY },
      jitter: { value: jitter ? 1 : 0 },
      samples: { value: n },
    },
    vertexShader: VERT,
    fragmentShader: BLUR_FRAG.replace('{N}', String(n)),
    depthTest: false,
    depthWrite: false,
  });
}

/**
 * Passe dos raios de sol: mapa de luz → dispersão radial (2 passagens) →
 * composição. Tudo a 1/4 da resolução exceto a composição (1 leitura de cor,
 * 1 de raios, 1 de profundidade por píxel). Custo a 1080p: ~130 k texels × ~53
 * leituras ≈ 7 M leituras de textura por frame, bem abaixo de um render da
 * cena; de costas para o sol só fica a composição (uma cópia).
 */
class GodRaysPass extends Pass {
  private readonly maskRT: THREE.WebGLRenderTarget;
  private readonly blurRT: THREE.WebGLRenderTarget;
  private readonly maskMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly smoothMat: THREE.ShaderMaterial;
  private readonly compMat: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private readonly sunV = new THREE.Vector3();
  private readonly clip = new THREE.Vector4();
  /** intensidade atual (suavizada), para os raios não piscarem ao virar a câmara */
  private fade = 0;
  /** dt do último frame (vem do update) */
  dt = 1 / 60;

  constructor(private readonly ctx: PostContext) {
    super();
    this.needsSwap = true;
    const opts = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
    this.maskRT = new THREE.WebGLRenderTarget(1, 1, opts);
    this.blurRT = new THREE.WebGLRenderTarget(1, 1, opts);
    this.maskMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: null },
        tDepth: { value: ctx.depthTexture },
        texel: { value: new THREE.Vector2() },
        invProj: { value: new THREE.Matrix4() },
        sunView: { value: new THREE.Vector3() },
        sunUv: { value: new THREE.Vector2() },
        aspect: { value: 1 },
      },
      vertexShader: VERT,
      fragmentShader: MASK_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.blurMat = blurMaterial(SAMPLES, true);
    this.smoothMat = blurMaterial(SMOOTH_SAMPLES, false);
    this.smoothMat.uniforms.decay.value = 1;
    this.compMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tRays: { value: this.maskRT.texture },
        tDepth: { value: ctx.depthTexture },
        tint: { value: TINT },
        strength: { value: 0 },
        cameraNear: { value: ctx.camera.near },
        cameraFar: { value: ctx.camera.far },
        debug: { value: DEBUG === 'debug' || DEBUG === 'mask' ? 1 : 0 },
      },
      vertexShader: VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
    });
  }

  setSize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width * SCALE));
    const h = Math.max(1, Math.round(height * SCALE));
    this.maskRT.setSize(w, h);
    this.blurRT.setSize(w, h);
    this.maskMat.uniforms.texel.value.set(1 / w, 1 / h);
    this.maskMat.uniforms.aspect.value = width / Math.max(1, height);
  }

  /**
   * Posição do sol no ecrã e fator de visibilidade. Com a câmara de
   * perseguição (inclinada para baixo) e o sol a ~48° de elevação, o sol fica
   * quase sempre muito acima do topo do ecrã: usa-se então um "sol virtual"
   * na mesma direção mas preso a pouca distância da borda (`VIRTUAL_OUT`),
   * para os raios entrarem de cima por entre as copas. A intensidade depende
   * de quanto a câmara está virada para o sol (0 de costas para ele).
   */
  private sunTarget(): number {
    const cam = this.ctx.camera;
    const v = this.sunV.copy(this.ctx.sunDir).transformDirection(cam.matrixWorldInverse);
    this.maskMat.uniforms.sunView.value.copy(v);
    const forward = -v.z;
    // de lado ou de costas a projeção não serve (e o fator já é 0): guarda a última posição para o desvanecer
    if (forward <= 0.02) return 0;
    const c = this.clip.set(v.x, v.y, v.z, 0).applyMatrix4(cam.projectionMatrix);
    let nx = c.x / c.w;
    let ny = c.y / c.w;
    const lim = 1 + 2 * VIRTUAL_OUT;
    const m = Math.max(Math.abs(nx), Math.abs(ny));
    if (m > lim) {
      nx *= lim / m;
      ny *= lim / m;
    }
    const sunUv = this.blurMat.uniforms.sunUv.value as THREE.Vector2;
    sunUv.set(nx * 0.5 + 0.5, ny * 0.5 + 0.5);
    this.smoothMat.uniforms.sunUv.value.copy(sunUv);
    this.maskMat.uniforms.sunUv.value.copy(sunUv);
    return THREE.MathUtils.smoothstep(forward, FACING_MIN, FACING_FULL);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const cam = this.ctx.camera;
    this.maskMat.uniforms.invProj.value.copy(cam.projectionMatrixInverse);
    // dentro de um pavilhão não há sol no ar (a cobertura tapa-o)
    const target = this.sunTarget() * (1 - INDOOR.mix);
    this.fade += (target - this.fade) * Math.min(1, this.dt * 6);
    const visible = this.fade > 0.003;

    if (visible) {
      // 1) mapa de luz
      this.maskMat.uniforms.tColor.value = readBuffer.texture;
      this.quad.material = this.maskMat;
      renderer.setRenderTarget(this.maskRT);
      this.quad.render(renderer);
    }
    // (com ?godrays=mask fica só o mapa de luz em maskRT)
    if (visible && DEBUG !== 'mask') {
      // 2) dispersão radial longa (com jitter)
      this.blurMat.uniforms.tInput.value = this.maskRT.texture;
      this.quad.material = this.blurMat;
      renderer.setRenderTarget(this.blurRT);
      this.quad.render(renderer);
      // 3) passagem curta (um passo da anterior) que alisa o grão
      this.smoothMat.uniforms.tInput.value = this.blurRT.texture;
      this.smoothMat.uniforms.length_.value = (MAX_LENGTH / SAMPLES) * SMOOTH_SAMPLES * 0.5;
      this.quad.material = this.smoothMat;
      renderer.setRenderTarget(this.maskRT);
      this.quad.render(renderer);
    }

    // 4) composição (sem raios, é uma cópia simples)
    this.compMat.uniforms.tDiffuse.value = readBuffer.texture;
    this.compMat.uniforms.cameraNear.value = cam.near;
    this.compMat.uniforms.cameraFar.value = cam.far;
    this.compMat.uniforms.strength.value = visible && DEBUG !== 'zero' ? EXPOSURE * this.fade : 0;
    this.quad.material = this.compMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.quad.render(renderer);
  }

  dispose(): void {
    this.maskRT.dispose();
    this.blurRT.dispose();
    this.maskMat.dispose();
    this.blurMat.dispose();
    this.smoothMat.dispose();
    this.compMat.dispose();
    this.quad.dispose();
  }
}

/**
 * Raios de sol visíveis no ar (dispersão em ecrã a partir da posição do sol,
 * com oclusão pela profundidade). Notam-se sobretudo a olhar para o sol por
 * entre as copas das árvores, as bancadas e a rede.
 */
export function createGodRays(ctx: PostContext): PostEffect | null {
  const pass = new GodRaysPass(ctx);
  return {
    pass,
    update(frame) {
      pass.dt = frame.dt;
    },
    setSize(w, h) {
      pass.setSize(w, h);
    },
    dispose() {
      pass.dispose();
    },
  };
}
