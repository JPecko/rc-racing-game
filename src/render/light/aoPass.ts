import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import type { Track } from '../../track/track';
import { tune } from '../kart/tuning';
import { LB, installLightBufferHook } from './aoHook';
import { createAoMaterial, createDenoiseMaterial } from './aoShaders';

/**
 * Parâmetros (escala do RC; no kart multiplicam pela escala da disciplina,
 * `fx.shadowHalf / 11` ≈ 2,3, ver {@link LightBuffers.setTrack}).
 */
const AO = {
  strength: tune('luz · AO', 'força', 1, 0, 1.5, 0.01),
  radius: tune('luz · AO', 'raio (m, RC)', 0.22, 0.02, 1, 0.005),
  maxPx: tune('luz · AO', 'raio máx. (px meia res.)', 40, 4, 128, 1),
  specular: tune('luz · AO', 'oclusão especular (0/1)', 1, 0, 1, 1),
};
const CONTACT = {
  strength: tune('luz · contacto', 'força', 0.85, 0, 1, 0.01),
  length: tune('luz · contacto', 'comprimento (m, RC)', 0.05, 0.005, 0.3, 0.005),
  thickness: tune('luz · contacto', 'espessura (m, RC)', 0.025, 0.002, 0.2, 0.001),
  fadeEnd: tune('luz · contacto', 'só até (m, RC)', 5, 0.5, 30, 0.1),
};
const SSR = {
  strength: tune('luz · SSR', 'força', 1, 0, 1, 0.01),
  maxDist: tune('luz · SSR', 'alcance (m, RC)', 3, 0.2, 20, 0.1),
  thickness: tune('luz · SSR', 'espessura (m, RC)', 0.04, 0.005, 0.5, 0.005),
  cutoff: tune('luz · SSR', 'rugosidade de corte', 0.4, 0.05, 1, 0.01),
  lod: tune('luz · SSR', 'mip pela rugosidade', 2, 0, 6, 0.1),
  edge: tune('luz · SSR', 'margem do ecrã', 0.08, 0.005, 0.3, 0.005),
};

/** ?lightbuf=ao|contact|ssr: o termo no ecrã (a branco/cor), pelos materiais */
const DEBUG = (() => {
  const v = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lightbuf');
  return v === 'ao' ? 1 : v === 'contact' ? 2 : v === 'ssr' ? 3 : 0;
})();

export interface LightBufferOptions {
  ao: boolean;
  contact: boolean;
  ssr: boolean;
}

/**
 * Luz no ecrã do nível Alto: oclusão ambiente (GTAO), sombras de contacto e o
 * suporte do SSR, para a cena toda.
 *
 * Por frame, antes do render principal:
 *  1. pré-passagem à meia resolução: a cena com um material de normais (vista)
 *     e profundidade — só o opaco (partículas, transparentes, recortes com
 *     alphaTest e o céu ficam de fora);
 *  2. GTAO + contacto (aoShaders.ts) e desruído 4×4 bilateral → textura RGBA16F
 *     partilhada por todos os materiais (aoHook.ts), que aplicam o AO só à luz
 *     indireta e o contacto só ao sol;
 *  3. o render principal liga o gancho (`beginMain`) e desliga-o no fim
 *     (`endMain`): reflexos, sombras e máscaras não o usam;
 *  4. depois do render principal, a cor HDR desce para meia resolução com
 *     mipmaps (`colorPass`): é a "cena refletida" do SSR do frame seguinte.
 *
 * Custo (GPU): uma passagem de geometria extra sem sombras nem luz (as chamadas
 * de desenho do opaco), GTAO 3 fatias × 4 passos × 2 lados e 12 passos de
 * contacto à meia resolução, desruído de 16 leituras; o SSR só nos píxeis lisos.
 */
export class LightBuffers {
  readonly prePass: Pass;
  readonly colorPass: Pass;
  private readonly normalTarget: THREE.WebGLRenderTarget;
  private readonly rawTarget: THREE.WebGLRenderTarget;
  private readonly aoTarget: THREE.WebGLRenderTarget;
  private readonly colorTarget: THREE.WebGLRenderTarget | null;
  private readonly normalMaterial = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
  private readonly aoMaterial = createAoMaterial();
  private readonly denoiseMaterial = createDenoiseMaterial();
  private readonly copyMaterial: THREE.ShaderMaterial;
  private readonly aoQuad: FullScreenQuad;
  private readonly denoiseQuad: FullScreenQuad;
  private readonly copyQuad: FullScreenQuad;
  /** objetos que não entram na pré-passagem (renovado de tempos a tempos) */
  private hide: THREE.Object3D[] = [];
  private readonly hidden: THREE.Object3D[] = [];
  private frame = 0;
  private scale = 1;
  private readonly prevViewProj = new THREE.Matrix4();
  private readonly tmp = new THREE.Matrix4();
  private hasPrevColor = false;
  private readonly clear = new THREE.Color();
  readonly ok: boolean;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly sunDir: THREE.Vector3,
    private readonly opts: LightBufferOptions,
  ) {
    this.ok = installLightBufferHook(opts.ssr);
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const hw = Math.max(1, Math.ceil(size.x / 2));
    const hh = Math.max(1, Math.ceil(size.y / 2));
    const depth = new THREE.DepthTexture(hw, hh);
    depth.type = THREE.UnsignedIntType;
    this.normalTarget = new THREE.WebGLRenderTarget(hw, hh, { depthTexture: depth, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const rt = { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false } as const;
    this.rawTarget = new THREE.WebGLRenderTarget(hw, hh, rt);
    this.aoTarget = new THREE.WebGLRenderTarget(hw, hh, rt);
    this.colorTarget = opts.ssr
      ? new THREE.WebGLRenderTarget(hw, hh, {
          type: THREE.HalfFloatType,
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: true,
          depthBuffer: false,
        })
      : null;

    const au = this.aoMaterial.uniforms;
    au.tDepth.value = depth;
    au.tNormal.value = this.normalTarget.texture;
    au.proj.value = camera.projectionMatrix;
    au.projInv.value = camera.projectionMatrixInverse;
    this.denoiseMaterial.uniforms.tAo.value = this.rawTarget.texture;
    this.copyMaterial = new THREE.ShaderMaterial({ ...CopyShader, uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms), depthTest: false, depthWrite: false });
    this.aoQuad = new FullScreenQuad(this.aoMaterial);
    this.denoiseQuad = new FullScreenQuad(this.denoiseMaterial);
    this.copyQuad = new FullScreenQuad(this.copyMaterial);
    this.setSize(size.x, size.y);

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.prePass = new (class extends Pass {
      constructor() {
        super();
        this.needsSwap = false;
      }
      render(): void {
        self.renderBuffers();
      }
    })();
    this.colorPass = new (class extends Pass {
      constructor() {
        super();
        this.needsSwap = false;
        this.enabled = opts.ssr;
      }
      render(_r: THREE.WebGLRenderer, _w: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
        self.copyColor(read);
      }
    })();
  }

  /** escala da disciplina (o kart é ~2,3× o RC) */
  setTrack(track: Track): void {
    this.scale = track.disc.fx.shadowHalf / 11;
    this.hasPrevColor = false;
    this.frame = 0;
  }

  setSize(w: number, h: number): void {
    const hw = Math.max(1, Math.ceil(w / 2));
    const hh = Math.max(1, Math.ceil(h / 2));
    this.normalTarget.setSize(hw, hh);
    this.rawTarget.setSize(hw, hh);
    this.aoTarget.setSize(hw, hh);
    this.colorTarget?.setSize(hw, hh);
    this.aoMaterial.uniforms.res.value.set(hw, hh);
    this.denoiseMaterial.uniforms.size.value.set(hw, hh);
    LB.ao.bind(this.renderer, this.aoTarget);
    LB.ssrColor.bind(this.renderer, this.colorTarget);
    LB.info[2] = 1 / w;
    LB.info[3] = 1 / h;
    LB.info[14] = hw;
    LB.info[15] = hh;
    this.hasPrevColor = false;
  }

  /** objetos fora da pré-passagem: não opacos, recortes (alphaTest), shaders próprios, partículas e linhas */
  private collectHidden(): void {
    const out: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (o === this.scene) return;
      const any = o as THREE.Mesh & THREE.Points & THREE.Line & THREE.Sprite;
      if (any.isPoints || any.isLine || any.isSprite) {
        out.push(o);
        return;
      }
      if (!any.isMesh) return;
      const mats = Array.isArray(any.material) ? any.material : [any.material];
      for (const m of mats) {
        const sm = m as THREE.ShaderMaterial;
        if (!m || m.transparent || m.alphaTest > 0 || m.alphaHash || !m.depthWrite || !m.colorWrite || sm.isShaderMaterial) {
          out.push(o);
          return;
        }
      }
    });
    this.hide = out;
  }

  /** pré-passagem + GTAO/contacto + desruído (antes do render principal) */
  private renderBuffers(): void {
    const r = this.renderer;
    const cam = this.camera;
    if (this.frame++ % 60 === 0) this.collectHidden();
    cam.updateMatrixWorld();
    const s = this.scale;

    // 1) normais + profundidade
    const prevTarget = r.getRenderTarget();
    const prevOverride = this.scene.overrideMaterial;
    const prevBackground = this.scene.background;
    r.getClearColor(this.clear);
    const prevAlpha = r.getClearAlpha();
    this.hidden.length = 0;
    for (const o of this.hide) {
      if (o.visible) {
        o.visible = false;
        this.hidden.push(o);
      }
    }
    this.scene.overrideMaterial = this.normalMaterial;
    this.scene.background = null;
    r.setRenderTarget(this.normalTarget);
    r.setClearColor(0x8080ff, 1);
    r.clear(true, true, false);
    r.render(this.scene, cam);
    this.scene.overrideMaterial = prevOverride;
    this.scene.background = prevBackground;
    for (const o of this.hidden) o.visible = true;
    r.setClearColor(this.clear, prevAlpha);

    // 2) GTAO + contacto
    const u = this.aoMaterial.uniforms;
    u.aoOn.value = this.opts.ao && AO.strength.value > 0 ? 1 : 0;
    u.radius.value = AO.radius.value * s;
    u.maxPx.value = AO.maxPx.value;
    u.csOn.value = this.opts.contact && CONTACT.strength.value > 0 ? 1 : 0;
    u.sunView.value.copy(this.sunDir).transformDirection(cam.matrixWorldInverse);
    u.csStrength.value = CONTACT.strength.value;
    u.csLength.value = CONTACT.length.value * s;
    u.csThickness.value = CONTACT.thickness.value * s;
    u.csFade.value.set(CONTACT.fadeEnd.value * s * 0.6, CONTACT.fadeEnd.value * s);
    r.setRenderTarget(this.rawTarget);
    this.aoQuad.render(r);
    r.setRenderTarget(this.aoTarget);
    this.denoiseQuad.render(r);
    r.setRenderTarget(prevTarget);

    // 3) uniforms dos materiais para o render principal
    const info = LB.info;
    info[1] = this.opts.ao ? AO.strength.value : 0;
    info[4] = AO.specular.value > 0.5 ? 1 : 0;
    info[5] = this.opts.contact ? 1 : 0;
    info[6] = DEBUG;
    info[7] = this.opts.ssr && this.hasPrevColor && SSR.strength.value > 0 ? 1 : 0;
    info[8] = SSR.maxDist.value * s;
    info[9] = SSR.thickness.value * s;
    info[10] = SSR.cutoff.value;
    info[11] = SSR.strength.value;
    info[12] = SSR.lod.value;
    info[13] = SSR.edge.value;
    LB.proj.set(cam.projectionMatrix.elements);
    this.tmp.multiplyMatrices(this.prevViewProj, cam.matrixWorld);
    LB.reproj.set(this.tmp.elements);
  }

  /** liga o gancho dos materiais (só durante o render principal) */
  beginMain(): void {
    LB.info[0] = this.ok ? 1 : 0;
  }

  endMain(): void {
    LB.info[0] = 0;
  }

  /** cor HDR do frame → meia resolução com mipmaps (SSR do frame seguinte) */
  private copyColor(read: THREE.WebGLRenderTarget): void {
    if (!this.colorTarget) return;
    const r = this.renderer;
    const prev = r.getRenderTarget();
    this.copyMaterial.uniforms.tDiffuse.value = read.texture;
    r.setRenderTarget(this.colorTarget);
    this.copyQuad.render(r);
    r.setRenderTarget(prev);
    this.prevViewProj.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.hasPrevColor = true;
  }

  dispose(): void {
    this.normalTarget.dispose();
    this.rawTarget.dispose();
    this.aoTarget.dispose();
    this.colorTarget?.dispose();
    this.normalMaterial.dispose();
    this.aoMaterial.dispose();
    this.denoiseMaterial.dispose();
    this.copyMaterial.dispose();
    this.aoQuad.dispose();
    this.denoiseQuad.dispose();
    this.copyQuad.dispose();
    LB.ao.bind(this.renderer, null);
    LB.ssrColor.bind(this.renderer, null);
  }
}
