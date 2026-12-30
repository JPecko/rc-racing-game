import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { SKY_H, SKY_W, type SkyTable } from './light/atmosphere';
import { sunFromUrl } from './light/solar';

/**
 * Direção (unitária) para o sol: tarde de sol, ~48° de elevação, a vir de
 * sudoeste (≈ 15h40, hora solar, no fim de julho em Palmela — light/solar.ts).
 * Partilhada pelo céu, pela luz direcional e pelas sombras pintadas no chão,
 * para tudo bater certo. `?sun=HH:MM` muda-a no arranque (antes de qualquer
 * outro módulo a ler).
 */
export const SUN_DIR = new THREE.Vector3(0.52, 0.74, 0.42).normalize();
{
  const s = typeof location === 'undefined' ? null : sunFromUrl(location.search);
  if (s) SUN_DIR.set(s.x, s.y, s.z).normalize();
}

/** cor do horizonte de antes (só para o nevoeiro clássico, `?fog=classic`) */
export const HAZE_COLOR = '#c4d3df';

/** uniforms próprios do céu físico (partilhados pelo céu visível e pelo do mapa de ambiente) */
interface SkyUniforms {
  tSkyR: THREE.IUniform<THREE.DataTexture>;
  tSkyM: THREE.IUniform<THREE.DataTexture>;
  uMieG: THREE.IUniform<number>;
  uSunDiscL: THREE.IUniform<THREE.Vector3>;
  uCloudSun: THREE.IUniform<THREE.Vector3>;
  uCloudAmb: THREE.IUniform<THREE.Vector3>;
}

const SKY_PARS = /* glsl */ `
uniform sampler2D tSkyR;
uniform sampler2D tSkyM;
uniform float uMieG;
uniform vec3 uSunDiscL;
uniform vec3 uCloudSun;
uniform vec3 uCloudAmb;
// tabela do céu (light/atmosphere.ts): u = azimute relativo ao sol (0..π), v = elevação (mais fina no horizonte)
vec2 pfSkyUv( vec3 d, vec3 s ) {
	float el = asin( clamp( d.y, -1.0, 1.0 ) );
	float v = 0.5 + 0.5 * sign( el ) * sqrt( abs( el ) / 1.5707963 );
	vec2 a = d.xz;
	vec2 b = s.xz;
	float la = length( a );
	float lb = length( b );
	float c = ( la > 1e-5 && lb > 1e-5 ) ? dot( a / la, b / lb ) : 1.0;
	float u = acos( clamp( c, -1.0, 1.0 ) ) / 3.14159265;
	u = ( u * ${(SKY_W - 1).toFixed(1)} + 0.5 ) / ${SKY_W.toFixed(1)};
	return vec2( u, v );
}
float pfPhaseMie( float mu ) {
	float g2 = uMieG * uMieG;
	return 0.1193662 * ( 1.0 - g2 ) / ( 2.0 + g2 ) * ( 1.0 + mu * mu ) / pow( max( 1e-4, 1.0 + g2 - 2.0 * uMieG * mu ), 1.5 );
}
vec3 pfSky( vec3 d, vec3 s ) {
	vec2 uv = pfSkyUv( d, s );
	return texture2D( tSkyR, uv ).rgb + texture2D( tSkyM, uv ).rgb * pfPhaseMie( dot( d, s ) );
}
`;

/** trocas no shader do Sky.js (three r188): [original, novo] */
const SKY_PATCHES: [string, string][] = [
  // radiância do céu: a tabela física em vez do Preetham (que tinha uma curva de gama própria, Lin^1,5)
  ['vec3 skyInscatter = Lin * 0.04 + vec3( 0.0, 0.0003, 0.00075 );', 'vec3 skyInscatter = pfSky( direction, vSunDirection );'],
  // disco do sol com a radiância física (limitada, para caber em meia precisão)
  ['vec3 texColor = skyInscatter + L0 * 0.04 + sundiscColor;', 'vec3 texColor = skyInscatter + sundisc * uSunDiscL;'],
  // luz das nuvens: o mesmo sol e o mesmo céu
  ['vec3 sunColor = vSunE * vSunFex * mix( 0.011, 0.028, smoothstep( 0.0, 0.5, vSunDirection.y ) );', 'vec3 sunColor = uCloudSun;'],
  ['vec3 skyAmbientTop = ambientBase * sqrt( ambientBase ) * 0.04 + vec3( 0.0, 0.0003, 0.00075 );', 'vec3 skyAmbientTop = uCloudAmb;'],
];

function halfTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint16Array(SKY_W * SKY_H * 4), SKY_W, SKY_H, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.NoColorSpace; // radiância linear (unidades da cena), não é uma imagem sRGB
  t.generateMipmaps = false;
  return t;
}

function fillHalf(t: THREE.DataTexture, src: Float32Array): void {
  const d = t.image.data as Uint16Array;
  const toHalf = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < SKY_W * SKY_H; i++) {
    d[i * 4] = toHalf(Math.min(60000, src[i * 3]));
    d[i * 4 + 1] = toHalf(Math.min(60000, src[i * 3 + 1]));
    d[i * 4 + 2] = toHalf(Math.min(60000, src[i * 3 + 2]));
    d[i * 4 + 3] = toHalf(1);
  }
  t.needsUpdate = true;
}

/**
 * Céu físico: a radiância vem da tabela de dispersão simples + múltipla
 * (light/atmosphere.ts, Rayleigh + Mie + ozono), as nuvens do Sky.js do three
 * iluminadas pelo mesmo sol e o mesmo céu, e o mapa de ambiente PMREM (HDR,
 * meia precisão) gerado a partir dele — reflexos e luz ambiente (IBL),
 * incluindo o ressalto do chão no hemisfério de baixo. Só se refaz quando o
 * sol ou o céu mudam (lightRig.ts).
 */
export class SkySystem {
  readonly sky: Sky;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly extra: SkyUniforms;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private readonly patch: (shader: THREE.WebGLProgramParametersWithUniforms) => void;
  private patched = true;

  constructor() {
    this.sky = new Sky();
    this.sky.scale.setScalar(1000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    const mat = this.sky.material as THREE.ShaderMaterial;
    this.uniforms = mat.uniforms;
    const u = this.uniforms;
    // (os coeficientes do Preetham já não contam para a cor do céu; ficam para a espessura das nuvens)
    u.rayleigh.value = 2.0;
    u.mieCoefficient.value = 0.0025;
    u.mieDirectionalG.value = 0.8;
    u.cloudCoverage.value = 0.32;
    u.cloudDensity.value = 0.35;
    u.cloudElevation.value = 0.55;
    u.cloudScale.value = 0.00018;
    u.sunPosition.value.copy(SUN_DIR);
    this.extra = {
      tSkyR: { value: halfTexture() },
      tSkyM: { value: halfTexture() },
      uMieG: { value: 0.8 },
      uSunDiscL: { value: new THREE.Vector3() },
      uCloudSun: { value: new THREE.Vector3() },
      uCloudAmb: { value: new THREE.Vector3() },
    };
    const extra = this.extra;
    this.patch = (shader) => {
      let fs = shader.fragmentShader.replace('void main() {', `${SKY_PARS}\nvoid main() {`);
      for (const [from, to] of SKY_PATCHES) {
        const next = fs.replace(from, to);
        if (next === fs) {
          console.warn('[céu] Sky.js do three inesperado: fica o céu de Preetham', from);
          this.patched = false;
          return;
        }
        fs = next;
      }
      shader.fragmentShader = fs;
      Object.assign(shader.uniforms, extra);
    };
    mat.onBeforeCompile = this.patch;
  }

  /** o céu físico entrou no shader? (false = three diferente; fica o Preetham) */
  get physical(): boolean {
    return this.patched;
  }

  /**
   * Novo estado do céu (unidades da cena, já com o balanço de brancos):
   * tabela, disco do sol (radiância RGB) e luz das nuvens.
   */
  setTable(table: SkyTable, mieG: number, sunDisc: THREE.Vector3, cloudSun: THREE.Vector3): void {
    fillHalf(this.extra.tSkyR.value, table.rayleigh);
    fillHalf(this.extra.tSkyM.value, table.mie);
    this.extra.uMieG.value = mieG;
    this.extra.uSunDiscL.value.copy(sunDisc);
    this.extra.uCloudSun.value.copy(cloudSun);
    this.extra.uCloudAmb.value.set(table.zenith[0], table.zenith[1], table.zenith[2]);
    this.uniforms.mieDirectionalG.value = mieG;
  }

  /** (re)gera o mapa de ambiente a partir do céu atual e aplica-o à cena */
  applyEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene, intensity = 1): void {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(1000);
    const src = this.uniforms;
    const u = (envSky.material as THREE.ShaderMaterial).uniforms;
    for (const k of ['rayleigh', 'mieCoefficient', 'mieDirectionalG', 'cloudCoverage', 'cloudDensity', 'cloudElevation', 'cloudScale', 'time']) {
      u[k].value = src[k].value;
    }
    u.sunPosition.value.copy(SUN_DIR);
    u.showSunDisc.value = 0; // o sol vem da luz direcional; o disco no PMREM só dava "fireflies"
    (envSky.material as THREE.ShaderMaterial).onBeforeCompile = this.patch;
    envScene.add(envSky);
    // o hemisfério de baixo é o chão da tabela do céu (albedo médio × sol e céu, com a
    // perspetiva aérea): o ressalto de luz do chão nas faces viradas para baixo
    const old = this.envTarget;
    this.envTarget = pmrem.fromScene(envScene, 0, 0.1, 1000);
    scene.environment = this.envTarget.texture;
    scene.environmentIntensity = intensity;
    envSky.dispose();
    pmrem.dispose();
    old?.dispose();
  }

  update(dt: number, camera: THREE.Camera): void {
    this.uniforms.time.value += dt;
    // o céu acompanha a câmara (é infinito)
    this.sky.position.copy(camera.position);
  }
}
