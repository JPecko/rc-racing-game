import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { FX } from '../fx/settings';
import type { Track } from '../../track/track';
import type { PostContext, PostEffect, PostFrame } from './types';
import { createHeatHaze } from './heatHaze';
import { createGodRays } from './godRays';
import { createMotionBlur } from './motionBlur';
import { createCockpitLight } from './cockpitLight';
import { createAdaptiveOutputPass, EyeAdaptationPass } from './eyeAdaptation';
import { LightBuffers } from '../light/aoPass';

/**
 * Desenha a cena no alvo próprio (HDR, MSAA, profundidade fixa para os
 * efeitos) e copia a cor para o buffer de leitura do composer.
 */
class ScenePass extends Pass {
  private readonly quad: FullScreenQuad;
  private readonly copy: THREE.ShaderMaterial;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly target: THREE.WebGLRenderTarget,
    /** luz no ecrã (AO/contacto/SSR): o gancho dos materiais só fica ligado neste render */
    private readonly lights: LightBuffers | null = null,
  ) {
    super();
    this.needsSwap = false;
    this.copy = new THREE.ShaderMaterial({ ...CopyShader, uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms), depthTest: false, depthWrite: false });
    this.copy.uniforms.tDiffuse.value = target.texture;
    this.quad = new FullScreenQuad(this.copy);
  }

  render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(this.target);
    renderer.clear();
    this.lights?.beginMain();
    renderer.render(this.scene, this.camera);
    this.lights?.endMain();
    renderer.setRenderTarget(read);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.copy.dispose();
    this.quad.dispose();
  }
}

/**
 * Pós-processamento: a cena desenha-se num alvo HDR com MSAA e profundidade,
 * passa pelos efeitos de ecrã ligados (luz do cockpit, só na câmara de bordo →
 * ar quente → raios de sol → desfocagem de movimento), mede a luz para a
 * adaptação do olho (kart) e acaba no OutputPass (tone mapping + sRGB, com a
 * exposição da adaptação). Sem nenhum efeito ligado, desenha-se direto no
 * ecrã, exatamente como antes (sem luz do cockpit nem adaptação).
 */
export class PostPipeline {
  private readonly composer: EffectComposer | null = null;
  private readonly effects: PostEffect[] = [];
  private readonly target: THREE.WebGLRenderTarget | null = null;
  /** adaptação do olho (null sem pipeline) */
  readonly adaptation: EyeAdaptationPass | null = null;
  /** luz no ecrã do nível Alto: AO, contacto e SSR (light/aoPass.ts; null sem eles) */
  private readonly lights: LightBuffers | null = null;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    sunDir: THREE.Vector3,
    playerCar: THREE.Object3D,
  ) {
    // ?post=on: usa o pipeline mesmo sem efeitos (para comparar com o render direto)
    const force = new URLSearchParams(location.search).get('post') === 'on';
    const screenLight = FX.ssao || FX.contactShadows || FX.ssr;
    const wanted = force || FX.heatHaze || FX.godRays || FX.motionBlur || screenLight;
    if (!wanted) return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const depthTexture = new THREE.DepthTexture(size.x, size.y);
    depthTexture.type = THREE.UnsignedIntType;
    this.target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: 4,
      depthTexture,
    });
    const ctx: PostContext = { renderer, scene, camera, depthTexture, sunDir, playerCar };
    const made = [createCockpitLight(ctx), FX.heatHaze ? createHeatHaze(ctx) : null, FX.godRays ? createGodRays(ctx) : null, FX.motionBlur ? createMotionBlur(ctx) : null];
    for (const e of made) if (e) this.effects.push(e);
    // a luz do cockpit sozinha não justifica o pipeline (só se liga com outro efeito)
    if (this.effects.length === 1 && !force && !screenLight) {
      for (const e of this.effects) e.dispose();
      this.effects.length = 0;
      this.target.dispose();
      this.target = null;
      return;
    }
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType }));
    if (screenLight) {
      this.lights = new LightBuffers(renderer, scene, camera, sunDir, { ao: FX.ssao, contact: FX.contactShadows, ssr: FX.ssr });
      this.composer.addPass(this.lights.prePass);
    }
    this.composer.addPass(new ScenePass(scene, camera, this.target, this.lights));
    if (this.lights) this.composer.addPass(this.lights.colorPass);
    for (const e of this.effects) this.composer.addPass(e.pass);
    this.adaptation = new EyeAdaptationPass();
    this.composer.addPass(this.adaptation);
    this.composer.addPass(createAdaptiveOutputPass(this.adaptation.exposure));
  }

  /** há efeitos de ecrã ativos? */
  get active(): boolean {
    return this.composer != null;
  }

  setTrack(track: Track): void {
    this.lights?.setTrack(track);
    for (const e of this.effects) e.setTrack?.(track);
  }

  /** tamanho da janela em px CSS (o pixel ratio vem do renderer) */
  setSize(width: number, height: number): void {
    if (!this.composer) return;
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(width, height);
    const w = Math.round(width * this.renderer.getPixelRatio());
    const h = Math.round(height * this.renderer.getPixelRatio());
    this.target?.setSize(w, h);
    this.lights?.setSize(w, h);
    for (const e of this.effects) e.setSize(w, h);
  }

  render(frame: PostFrame): void {
    if (!this.composer) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    for (const e of this.effects) e.update(frame);
    if (this.adaptation) {
      this.adaptation.active = frame.adapt;
      this.adaptation.dt = frame.dt;
    }
    this.composer.render(frame.dt);
  }
}
