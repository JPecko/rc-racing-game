import * as THREE from 'three';
import { PROBE, probeAllowed } from './light/probe';

/**
 * Reflexos dinâmicos do carro: uma câmara cúbica no centro do carro captura o que
 * está à volta (pista, barreiras, árvores, tendas, céu) e o resultado passa pelo
 * PMREMGenerator, que pré-filtra cada nível de mipmap para a rugosidade certa (GGX).
 * Assim o verniz brilhante mostra o mundo nítido e as peças mais baço um reflexo
 * esbatido, coerente com a luz ambiente.
 *
 * Política de atualização: as 6 faces do cubo são repartidas por vários frames
 * (2 por frame na qualidade alta, 1 na baixa), todas capturadas do mesmo ponto
 * (fixado no início de cada ciclo, para não haver costuras entre faces). Só no fim
 * do ciclo se corre o PMREM e o mapa novo substitui o anterior de uma vez — o carro
 * nunca vê um cubo meio atualizado.
 *
 * Durante a captura: o mapa de sombras não é redesenhado (usa o do frame principal),
 * o disco do sol é desligado (o brilho do sol já vem da luz direcional; no PMREM só
 * dava "fireflies") e os objetos na camada {@link NO_REFLECTION_LAYER} ficam de fora
 * (o próprio carro, o fantasma, o pó).
 *
 * Só no nível de gráficos Alto (light/probe.ts): no Médio e no Baixo fica
 * desligada e o veículo usa o ambiente global, como o resto da cena.
 */

export type ReflectionQuality = 'off' | 'low' | 'high';

/**
 * Camada dos objetos que a câmara principal vê mas a câmara dos reflexos não.
 * Usar {@link hideFromReflections}; a câmara principal tem de ter esta camada ativa.
 */
export const NO_REFLECTION_LAYER = 1;

/**
 * Medidas da captura (os valores do RC; cada disciplina dá as suas em `fx`, ver
 * {@link CarReflections.setScale}):
 *  - height: altura do centro da captura acima do chão (m), dentro da carroçaria, que está escondida
 *  - near: o carro é pequeno: plano próximo curto para apanhar o chão logo por baixo
 *  - far: o céu desenha-se sempre no plano distante (Sky.js), por isso 150 m chegam para o recinto
 *  - maxLead: avanço máximo do ponto de captura em relação ao carro (m)
 */
export interface ReflectionScale {
  height: number;
  near: number;
  far: number;
  maxLead: number;
}
const RC_SCALE: ReflectionScale = { height: 0.1, near: 0.05, far: 150, maxLead: 0.6 };

interface QualitySpec {
  /** lado de cada face do cubo capturado (px) */
  size: number;
  /** faces desenhadas por frame (6 = cubo completo em cada frame) */
  facesPerFrame: number;
}

const QUALITY: Record<Exclude<ReflectionQuality, 'off'>, QualitySpec> = {
  high: { size: 256, facesPerFrame: 2 },
  low: { size: 128, facesPerFrame: 1 },
};

/** qualidade pedida por ?reflections=off|low|high (null = automática) */
export function reflectionQualityFromUrl(search = location.search): ReflectionQuality | null {
  const v = new URLSearchParams(search).get('reflections');
  if (v === 'off' || v === '0' || v === 'false') return 'off';
  if (v === 'low' || v === 'high') return v;
  return null;
}

/** qualidade por omissão: desligada fora do nível Alto; baixa em telemóveis/tablets, alta no resto */
export function defaultReflectionQuality(): ReflectionQuality {
  if (!probeAllowed()) return 'off';
  const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  return mobile ? 'low' : 'high';
}

/** põe o objeto (e os descendentes) só na camada sem reflexos */
export function hideFromReflections(obj: THREE.Object3D): void {
  obj.traverse((o) => o.layers.set(NO_REFLECTION_LAYER));
}

/**
 * Tira da captura o "miúdo" que não se nota num reflexo esbatido mas custa em todas
 * as faces: objetos marcados com `userData.noReflection = true` e vegetação rasteira
 * instanciada (InstancedMesh com milhares de instâncias e alphaTest, ex.: tufos de relva —
 * ~40k triângulos por face).
 */
export function excludeClutterFromReflections(root: THREE.Object3D): void {
  root.traverse((o) => {
    const inst = o as THREE.InstancedMesh;
    const alpha = inst.isInstancedMesh && ((inst.material as THREE.Material).alphaTest ?? 0) > 0;
    if (o.userData.noReflection === true || (alpha && inst.count >= 1000)) hideFromReflections(o);
  });
}

/** custo medido de um ciclo completo (para ?stats) */
export interface ReflectionStats {
  quality: ReflectionQuality;
  /** chamadas de desenho por ciclo completo (6 faces + PMREM) */
  callsPerCycle: number;
  /** tempo de CPU (ms) gasto no último ciclo, somando os frames */
  cpuMsPerCycle: number;
  /** frames por ciclo */
  framesPerCycle: number;
}

export class CarReflections {
  private quality: ReflectionQuality = 'off';
  private spec: QualitySpec = QUALITY.high;
  private cubeTarget: THREE.WebGLCubeRenderTarget | null = null;
  private cubeCamera: THREE.CubeCamera | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private pmremTarget: THREE.WebGLCubeRenderTarget | null = null;
  /** próxima face a capturar (0 = início de ciclo) */
  private face = 0;
  /** mapa pronto a usar (o PMREM do último ciclo completo) */
  private ready = false;
  private readonly center = new THREE.Vector3();
  private readonly halfFloat: boolean;
  private scale: ReflectionScale = RC_SCALE;
  private cycleCalls = 0;
  /** frames de pausa que faltam antes do próximo ciclo (PROBE.idleFrames) */
  private idle = 0;
  private cycleMs = 0;
  readonly stats: ReflectionStats = { quality: 'off', callsPerCycle: 0, cpuMsPerCycle: 0, framesPerCycle: 0 };

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    quality: ReflectionQuality,
    /** céu (Sky.js) cujo disco do sol se desliga durante a captura */
    private readonly sky: THREE.Mesh | null = null,
  ) {
    const ext = renderer.extensions;
    this.halfFloat = ext.has('EXT_color_buffer_half_float') || ext.has('EXT_color_buffer_float');
    this.setQuality(quality);
  }

  get currentQuality(): ReflectionQuality {
    return this.quality;
  }

  /**
   * Mapa de ambiente para os materiais do carro, ou null se ainda não há (ou os
   * reflexos estão desligados) — nesse caso usa-se o scene.environment.
   */
  get texture(): THREE.Texture | null {
    return this.ready && this.pmremTarget ? this.pmremTarget.texture : null;
  }

  setQuality(quality: ReflectionQuality): void {
    if (quality === this.quality) return;
    this.disposeTargets();
    this.quality = quality;
    this.stats.quality = quality;
    if (quality === 'off') return;
    this.spec = QUALITY[quality];
    // HDR linear (sem tone mapping nos render targets): o céu e o chão ao sol passam de 1
    this.cubeTarget = new THREE.WebGLCubeRenderTarget(this.spec.size, {
      type: this.halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      colorSpace: THREE.LinearSRGBColorSpace,
      generateMipmaps: false, // o PMREM faz a sua própria cadeia de mipmaps
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    this.cubeCamera = new THREE.CubeCamera(this.scale.near, this.scale.far, this.cubeTarget);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.face = 0;
    this.ready = false;
  }

  /**
   * Avança a captura (chamar uma vez por frame, depois do render principal, para
   * reaproveitar o mapa de sombras desse frame). Devolve true quando há um mapa novo.
   * A velocidade (m/s) e o dt do frame servem para capturar um pouco à frente: o
   * mapa só fica pronto no fim do ciclo e é usado durante o ciclo seguinte.
   */
  update(carX: number, carZ: number, vx = 0, vz = 0, dt = 0): boolean {
    const cam = this.cubeCamera;
    if (!cam || !this.cubeTarget || !this.pmrem) return false;
    if (this.face === 0 && this.ready && this.idle > 0) {
      this.idle--;
      return false;
    }
    const facesPerFrame = PROBE.facesPerFrame.value > 0 ? Math.round(PROBE.facesPerFrame.value) : this.spec.facesPerFrame;
    const t0 = performance.now();
    const r = this.renderer;
    const calls0 = r.info.render.calls;

    if (this.face === 0) {
      // ~1,5 ciclos de avanço, limitado a 0,6 m (não capturar do outro lado de uma barreira)
      const speed = Math.hypot(vx, vz);
      let lead = 1.5 * Math.ceil(6 / facesPerFrame) * Math.min(dt, 1 / 20);
      const { maxLead, height } = this.scale;
      if (speed * lead > maxLead) lead = maxLead / speed;
      this.center.set(carX + vx * lead, height, carZ + vz * lead);
      cam.position.copy(this.center);
      cam.updateMatrixWorld();
      this.cycleCalls = 0;
      this.cycleMs = 0;
    }

    const prevTarget = r.getRenderTarget();
    const prevFace = r.getActiveCubeFace();
    const prevLevel = r.getActiveMipmapLevel();
    const prevShadow = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    const sunDisc = (this.sky?.material as THREE.ShaderMaterial | undefined)?.uniforms?.showSunDisc;
    const prevDisc = sunDisc?.value;
    if (sunDisc) sunDisc.value = 0;

    if (!this.ready && this.face === 0) {
      // primeira vez: cubo completo de uma só vez (também prepara a orientação das faces)
      cam.update(r, this.scene);
      this.face = 6;
    } else {
      const cams = cam.children as THREE.PerspectiveCamera[];
      const end = Math.min(6, this.face + facesPerFrame);
      for (; this.face < end; this.face++) {
        r.setRenderTarget(this.cubeTarget, this.face);
        r.render(this.scene, cams[this.face]);
      }
    }

    r.setRenderTarget(prevTarget, prevFace, prevLevel);
    r.shadowMap.autoUpdate = prevShadow;
    if (sunDisc) sunDisc.value = prevDisc;

    const cycleDone = this.face >= 6;
    let fresh = false;
    if (cycleDone) {
      // pré-filtragem por rugosidade; reutiliza o mesmo alvo (o tamanho não muda)
      this.pmremTarget = this.pmrem.fromCubemap(this.cubeTarget.texture, this.pmremTarget);
      this.face = 0;
      fresh = !this.ready;
      this.ready = true;
      this.idle = Math.round(PROBE.idleFrames.value);
    }

    this.cycleCalls += r.info.render.calls - calls0;
    this.cycleMs += performance.now() - t0;
    if (cycleDone) {
      this.stats.callsPerCycle = this.cycleCalls;
      this.stats.cpuMsPerCycle = this.cycleMs;
      this.stats.framesPerCycle = Math.ceil(6 / facesPerFrame) + Math.round(PROBE.idleFrames.value);
    }
    return fresh;
  }

  /** medidas da disciplina da pista (o kart é maior: captura mais alta e mais longe) */
  setScale(s: ReflectionScale): void {
    if (s.height === this.scale.height && s.near === this.scale.near && s.far === this.scale.far && s.maxLead === this.scale.maxLead) return;
    this.scale = { ...s };
    if (!this.cubeCamera) return;
    for (const c of this.cubeCamera.children as THREE.PerspectiveCamera[]) {
      c.near = s.near;
      c.far = s.far;
      c.updateProjectionMatrix();
    }
  }

  private disposeTargets(): void {
    this.cubeTarget?.dispose();
    this.pmremTarget?.dispose();
    this.pmrem?.dispose();
    this.cubeTarget = null;
    this.pmremTarget = null;
    this.pmrem = null;
    this.cubeCamera = null;
    this.ready = false;
    this.face = 0;
  }

  dispose(): void {
    this.disposeTargets();
  }
}
