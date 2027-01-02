import * as THREE from 'three';
import type { Track } from '../../track/track';
import { type CameraCascade, cameraCascades, enableFarCasters, setCascadeRanges, SHADOW_DIR, SHADOW_FRAME, SHADOW_RIGHT, SHADOW_TUNE, SHADOW_UP, shadowLift, shadowMapSizes, writeCsmInfo } from './csmCascades';
import { CSM_SUN, installCsmShaderChunks } from './csmShader';
import { FX, loadGraphicsLevel } from './settings';
import { tune } from '../kart/tuning';

/**
 * Penumbra física (só com cascatas e `FX.softShadows`): diâmetro angular do sol
 * (0,53° visto da Terra) e até que distância do recetor se procuram obstáculos.
 */
const SOFT = {
  on: tune('luz · sombras', 'penumbra física (0/1)', 1, 0, 1, 1),
  sunDeg: tune('luz · sombras', 'diâmetro do sol (°)', 0.53, 0, 3, 0.01),
  searchM: tune('luz · sombras', 'obstáculo mais longe (m)', 20, 2, 60, 0.5),
};

/** sombras das luminárias de um pavilhão (light/hallLight.ts): a luz vem de uma grelha de fontes por cima */
const HALL_SHADOW = {
  spreadDeg: tune('luz · pavilhão', 'sombras: tamanho aparente das luminárias (°)', 24, 2, 60, 0.5),
  searchM: tune('luz · pavilhão', 'sombras: obstáculo mais longe (m)', 5, 1, 20, 0.25),
};

/** ?lightbuf=shadow|cascades: só a visibilidade do sol / as cascatas a cores (csmShader.ts) */
const LIGHTBUF = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lightbuf');

/**
 * Câmara de bordo: meia largura (m) do mapa do carro apertado à volta do
 * cockpit (2048² sobre 10 m ≈ 5 mm por texel: os braços e as mãos fazem
 * sombras nítidas nas luvas, no volante e no painel). O chão mais longe fica com
 * a cascata perto da câmara. Só com as sombras em cascata (sem elas o mapa do
 * carro é a única sombra em tempo real e não pode encolher).
 */
/** ?cockpitshadow=<m> muda a meia largura; =0 desliga (comparar) */
const COCKPIT_URL = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('cockpitshadow');
const COCKPIT_HALF = tune('luz do cockpit', 'sombra: meia largura (m)', COCKPIT_URL ? Number(COCKPIT_URL) || 0 : 5, 0, 10, 0.1);
const COCKPIT_BIAS = tune('luz do cockpit', 'sombra: desvio (texels)', 2.2, 0.5, 6, 0.1);
const COCKPIT_NORMAL_BIAS = tune('luz do cockpit', 'sombra: desvio normal (texels)', 1.2, 0, 4, 0.1);
const COCKPIT_RADIUS = tune('luz do cockpit', 'sombra: suavidade PCF', 2, 0.5, 5, 0.1);

/** meia largura da zona com sombras em tempo real, à volta do carro (m; a do RC — a disciplina dá a sua em `fx.shadowHalf`) */
const SHADOW_HALF = 11;

/**
 * Luz do sol e as suas sombras em tempo real.
 *
 * Sem `FX.csm`: um só mapa de sombras de 2048² sobre 22 m, centrado no carro
 * (~1 cm por texel); mais longe as sombras estão pintadas no chão (ground.ts).
 *
 * Com `FX.csm` (sombras em cascata): o mesmo mapa do carro passa a ser a cascata 0
 * (fica tão nítida como antes) e juntam-se duas cascatas que seguem o campo de
 * visão da câmara — perto até ~33 m e longe até 180 m (csmCascades.ts). O shader
 * escolhe em cada ponto a cascata mais fina que o cobre (csmShader.ts). As árvores,
 * o palanque, as boxes e o contentor passam a projetar sombra e o chão deixa de ter
 * essas sombras pintadas (ficam só as de contacto).
 */
export class SunShadows {
  /** a luz direcional do sol (fica na cena) */
  readonly sun: THREE.DirectionalLight;
  private readonly center = new THREE.Vector3();
  /** cascatas da câmara (vazio sem `FX.csm`) */
  private readonly cascades: CameraCascade[] = [];
  private frame = 0;
  /** distância da cascata do carro ao sol: com árvores a projetar é preciso mais altura */
  private readonly lift: number;
  /** meia largura do mapa do carro (m), da disciplina da pista */
  private half = SHADOW_HALF;
  /** meia largura em uso (a da disciplina ou a do cockpit, na câmara de bordo) */
  private usedHalf = SHADOW_HALF;
  /** desvios de série (a câmara de bordo muda-os e repõe-nos) */
  private baseBias = 0;
  private baseNormalBias = 0;
  private baseRadius = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
  ) {
    void this.renderer;
    const level = loadGraphicsLevel();
    this.sun = new THREE.DirectionalLight('#fff1dc', 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW_HALF;
    sc.right = sc.top = SHADOW_HALF;
    sc.near = 1;
    sc.far = 60;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.015;
    this.sun.shadow.radius = 2.5;
    this.lift = 25;
    // o sol tem de ficar antes das cascatas na lista de luzes (índice 0 no shader)
    this.scene.add(this.sun, this.sun.target);

    if (FX.csm && installCsmShaderChunks(level === 'high' ? { search: 8, filter: 12 } : { search: 6, filter: 8 })) {
      // mapa do carro maior no Alto (shadowMapSizes)
      const carSize = shadowMapSizes(level)[0];
      this.sun.shadow.mapSize.set(carSize, carSize);
      // copas até ~20 m dentro dos 22 m à volta do carro: o mapa sobe até 50 m na
      // direção do sol; o desvio em profundidade mantém os mesmos ~2,4 cm de antes
      this.lift = 50;
      sc.far = 85;
      this.sun.shadow.bias = (-0.0004 * 59) / (sc.far - sc.near);
      sc.updateProjectionMatrix();
      // um mapa novo por frame mesmo que haja vários renders (pós-processamento)
      this.sun.shadow.autoUpdate = false;
      this.cascades.push(...cameraCascades(level));
      for (const c of this.cascades) this.scene.add(c.light, c.light.target);
    }
    this.baseBias = this.sun.shadow.bias;
    this.baseNormalBias = this.sun.shadow.normalBias;
    this.baseRadius = this.sun.shadow.radius;
  }

  /** nova cena de pista (materiais novos, que podem precisar de preparação) */
  onTrackScene(root: THREE.Object3D, track: Track): void {
    if (this.cascades.length) enableFarCasters(root);
    // escala da disciplina: mapa do carro e cascatas
    const fx = track.disc.fx;
    this.half = fx.shadowHalf;
    setCascadeRanges(this.cascades, fx.csmSplitFrom, fx.csmFar);
  }

  /**
   * Em cada frame, antes do render: `focus` é o carro do jogador (no chão).
   * A luz segue-o, com o centro "agarrado" à grelha de texels da sombra no
   * espaço da luz (evita que as sombras tremam quando o carro anda).
   *
   * `cockpit` (câmara de bordo, só com cascatas): o mapa do carro aperta-se à
   * volta desse ponto (o cockpit), com desvios à medida do texel fino.
   */
  update(camera: THREE.PerspectiveCamera, focus: THREE.Vector3, cockpit: THREE.Vector3 | null = null): void {
    const tight = cockpit != null && this.cascades.length > 0 && COCKPIT_HALF.value > 0.5;
    const half = tight ? COCKPIT_HALF.value : this.half;
    const shadow = this.sun.shadow;
    const sc = shadow.camera;
    if (half !== this.usedHalf) {
      this.usedHalf = half;
      sc.left = sc.bottom = -half;
      sc.right = sc.top = half;
      sc.updateProjectionMatrix();
    }
    const texel = (half * 2) / shadow.mapSize.x;
    if (tight) {
      shadow.bias = (-COCKPIT_BIAS.value * texel) / (sc.far - sc.near);
      shadow.normalBias = COCKPIT_NORMAL_BIAS.value * texel;
      shadow.radius = COCKPIT_RADIUS.value;
    } else if (this.cascades.length) {
      // cascatas: desvios proporcionais ao texel, como nas cascatas da câmara
      shadow.bias = (-SHADOW_TUNE.bias.value * texel) / (sc.far - sc.near);
      shadow.normalBias = SHADOW_TUNE.normalBias.value * texel;
      shadow.radius = this.baseRadius;
    } else {
      shadow.bias = this.baseBias;
      shadow.normalBias = this.baseNormalBias;
      shadow.radius = this.baseRadius;
    }
    const c = this.center.copy(tight ? cockpit : focus);
    const r = Math.round(c.dot(SHADOW_RIGHT) / texel) * texel;
    const u = Math.round(c.dot(SHADOW_UP) / texel) * texel;
    const d = c.dot(SHADOW_DIR);
    c.copy(SHADOW_RIGHT).multiplyScalar(r).addScaledVector(SHADOW_UP, u).addScaledVector(SHADOW_DIR, d);
    const hall = Number.isFinite(SHADOW_FRAME.ceiling);
    const lift = shadowLift(c, this.lift);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(SHADOW_DIR, lift);
    sc.up.copy(SHADOW_FRAME.camUp);
    const near = hall ? 0.05 : 1;
    if (sc.near !== near) {
      sc.near = near;
      sc.updateProjectionMatrix();
    }
    if (this.cascades.length) {
      writeCsmInfo(0, texel, sc.far - sc.near, tight ? COCKPIT_RADIUS.value * 0.6 : SHADOW_TUNE.minRadius.value);
      // num pavilhão a "fonte" é o conjunto das luminárias por cima: penumbra muito mais larga
      CSM_SUN[0] = THREE.MathUtils.degToRad(hall ? HALL_SHADOW.spreadDeg.value : SOFT.sunDeg.value);
      CSM_SUN[1] = hall ? HALL_SHADOW.searchM.value : SOFT.searchM.value;
      CSM_SUN[2] = FX.softShadows && SOFT.on.value > 0.5 ? 1 : 0;
      CSM_SUN[3] = LIGHTBUF === 'shadow' ? 1 : LIGHTBUF === 'cascades' ? 2 : 0;
      this.sun.shadow.needsUpdate = true;
      for (const cc of this.cascades) cc.update(camera, this.frame);
      this.frame++;
    }
  }
}
