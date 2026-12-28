import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

/**
 * Direção (unitária) para o sol: tarde de sol, ~48° de elevação, a vir de
 * sudoeste. Partilhada pelo céu, pela luz direcional e pelas sombras pintadas
 * no chão, para tudo bater certo.
 */
export const SUN_DIR = new THREE.Vector3(0.52, 0.74, 0.42).normalize();

/** cor do horizonte (nevoeiro/neblina), afinada para combinar com o céu */
export const HAZE_COLOR = '#c4d3df';

/** ganho aplicado ao céu antes do tone mapping (o modelo de Preetham é muito claro) */
const SKY_GAIN = 0.47;

/**
 * Céu físico (Preetham + nuvens) e mapa de ambiente PMREM gerado a partir dele,
 * para reflexos realistas na carroçaria e luz ambiente coerente.
 */
export class SkySystem {
  readonly sky: Sky;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private envTarget: THREE.WebGLRenderTarget | null = null;

  constructor() {
    this.sky = new Sky();
    this.sky.scale.setScalar(1000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    const mat = this.sky.material as THREE.ShaderMaterial;
    this.uniforms = mat.uniforms;
    const u = this.uniforms;
    u.rayleigh.value = 2.0;
    u.mieCoefficient.value = 0.0025;
    u.mieDirectionalG.value = 0.8;
    u.cloudCoverage.value = 0.32;
    u.cloudDensity.value = 0.35;
    u.cloudElevation.value = 0.55;
    u.cloudScale.value = 0.00018;
    u.sunPosition.value.copy(SUN_DIR);
    // o céu de Preetham é muito brilhante para a exposição da pista: reduz o ganho
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `gl_FragColor = vec4( texColor * ${SKY_GAIN.toFixed(3)}, 1.0 );`,
      );
    };
  }

  /** gera o mapa de ambiente (uma vez) e aplica-o à cena */
  applyEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(1000);
    const src = this.uniforms;
    const u = (envSky.material as THREE.ShaderMaterial).uniforms;
    for (const k of ['rayleigh', 'mieCoefficient', 'mieDirectionalG', 'cloudCoverage', 'cloudDensity', 'cloudElevation', 'cloudScale']) {
      u[k].value = src[k].value;
    }
    u.sunPosition.value.copy(SUN_DIR);
    u.showSunDisc.value = 0; // o sol vem da luz direcional; o disco no PMREM só dava "fireflies"
    (envSky.material as THREE.ShaderMaterial).onBeforeCompile = (this.sky.material as THREE.ShaderMaterial).onBeforeCompile;
    envScene.add(envSky);
    // chão escuro esverdeado no hemisfério de baixo (reflexo da relva)
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(400, 16).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#2c3a22' }),
    );
    floor.position.y = -2;
    envScene.add(floor);
    this.envTarget = pmrem.fromScene(envScene, 0, 0.1, 1000);
    scene.environment = this.envTarget.texture;
    scene.environmentIntensity = 0.75;
    envSky.dispose();
    floor.geometry.dispose();
    (floor.material as THREE.Material).dispose();
    pmrem.dispose();
  }

  update(dt: number, camera: THREE.Camera): void {
    this.uniforms.time.value += dt;
    // o céu acompanha a câmara (é infinito)
    this.sky.position.copy(camera.position);
  }
}
