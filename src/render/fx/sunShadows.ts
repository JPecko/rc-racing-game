import * as THREE from 'three';
import type { Track } from '../../track/track';
import { SUN_DIR } from '../sky';
import { FX } from './settings';

/** meia largura da zona com sombras em tempo real, à volta do carro (m) */
const SHADOW_HALF = 11;
/** base ortonormada do espaço da luz (direita, cima), para alinhar a sombra aos texels */
const SUN_RIGHT = new THREE.Vector3().crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize();
const SUN_UP = new THREE.Vector3().crossVectors(SUN_RIGHT, SUN_DIR).normalize();

/**
 * Luz do sol e as suas sombras em tempo real.
 *
 * Atual: um só mapa de sombras de 2048² sobre 22 m, centrado no carro (~1 cm
 * por texel); mais longe as sombras estão pintadas no chão (ground.ts).
 *
 * `FX.csm` (por fazer): sombras em cascata (perto e longe) a partir da câmara.
 */
export class SunShadows {
  /** a luz direcional do sol (fica na cena) */
  readonly sun: THREE.DirectionalLight;
  private readonly center = new THREE.Vector3();

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
  ) {
    void this.renderer;
    void FX;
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
    this.scene.add(this.sun, this.sun.target);
  }

  /** nova cena de pista (materiais novos, que podem precisar de preparação) */
  onTrackScene(_root: THREE.Object3D, _track: Track): void {}

  /**
   * Em cada frame, antes do render: `focus` é o carro do jogador (no chão).
   * A luz segue-o, com o centro "agarrado" à grelha de texels da sombra no
   * espaço da luz (evita que as sombras tremam quando o carro anda).
   */
  update(_camera: THREE.PerspectiveCamera, focus: THREE.Vector3): void {
    const texel = (SHADOW_HALF * 2) / this.sun.shadow.mapSize.x;
    const c = this.center.copy(focus);
    const r = Math.round(c.dot(SUN_RIGHT) / texel) * texel;
    const u = Math.round(c.dot(SUN_UP) / texel) * texel;
    const d = c.dot(SUN_DIR);
    c.copy(SUN_RIGHT).multiplyScalar(r).addScaledVector(SUN_UP, u).addScaledVector(SUN_DIR, d);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(SUN_DIR, 25);
  }
}
