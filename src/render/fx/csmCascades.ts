import * as THREE from 'three';
import { SUN_DIR } from '../sky';
import { tune } from '../kart/tuning';
import { CSM_INFO } from './csmShader';

/**
 * Desvios das sombras, em texels do mapa de cada cascata. Com a penumbra física
 * cada amostra compara-se ao plano do recetor (csmShader.ts), por isso chegam
 * desvios pequenos: o carro e o kart assentam na própria sombra (antes, ~1,5 cm
 * de desvio na normal deixavam o chão por baixo do chassis às claras).
 */
export const SHADOW_TUNE = {
  bias: tune('luz · sombras', 'desvio (texels)', 1.0, 0, 4, 0.05),
  normalBias: tune('luz · sombras', 'desvio na normal (texels)', 0.9, 0, 3, 0.05),
  minRadius: tune('luz · sombras', 'raio mínimo do filtro (texels)', 1.1, 0.3, 4, 0.05),
};

/** base ortonormada do espaço da luz (direita, cima), para alinhar a sombra aos texels */
export const SUN_RIGHT = new THREE.Vector3().crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize();
export const SUN_UP = new THREE.Vector3().crossVectors(SUN_RIGHT, SUN_DIR).normalize();

/**
 * Direção das sombras em tempo real (mapa do carro e cascatas) e a base do espaço da luz.
 * Ao ar livre é o sol. Dentro de um pavilhão (light/hallLight.ts) passa a vertical — as
 * luminárias estão por cima — e a câmara da sombra fica logo abaixo delas (`ceiling`): o
 * teto, as asnas e as próprias luminárias não tapam nada, mas a ponte tapa o túnel.
 */
export const SHADOW_DIR = SUN_DIR.clone();
export const SHADOW_RIGHT = SUN_RIGHT.clone();
export const SHADOW_UP = SUN_UP.clone();
export const SHADOW_FRAME = {
  /** altura máxima da câmara da sombra (m); Infinity ao ar livre */
  ceiling: Infinity,
  /** vetor "cima" da câmara da sombra (a do three, (0,1,0), não serve com a luz na vertical) */
  camUp: new THREE.Vector3(0, 1, 0),
};

/** sombras do sol (null) ou das luminárias de um pavilhão, com a câmara da sombra abaixo de `ceiling` */
export function setShadowOverhead(ceiling: number | null): void {
  if (ceiling == null) {
    SHADOW_DIR.copy(SUN_DIR);
    SHADOW_RIGHT.copy(SUN_RIGHT);
    SHADOW_UP.copy(SUN_UP);
    SHADOW_FRAME.ceiling = Infinity;
    SHADOW_FRAME.camUp.set(0, 1, 0);
    return;
  }
  // a base tem de ser a da câmara da sombra (lookAt com up = (0, 0, −1)): x = (1,0,0), y = (0,0,−1)
  SHADOW_DIR.set(0, 1, 0);
  SHADOW_RIGHT.set(1, 0, 0);
  SHADOW_UP.set(0, 0, -1);
  SHADOW_FRAME.ceiling = ceiling;
  SHADOW_FRAME.camUp.set(0, 0, -1);
}

/** distância da câmara da sombra ao centro, limitada pelo teto (pavilhão) */
export function shadowLift(center: THREE.Vector3, want: number): number {
  if (!Number.isFinite(SHADOW_FRAME.ceiling)) return want;
  return Math.max(0.5, Math.min(want, SHADOW_FRAME.ceiling - center.y));
}

/** até onde há sombras em tempo real (m a partir da câmara); o nevoeiro começa aos 70 m */
export const CSM_FAR = 180;
/**
 * Divisão "prática" (mistura de uniforme e logarítmica) entre as duas cascatas da
 * câmara, calculada a partir de 4 m (antes disso manda a cascata do carro) com peso
 * 0,9 na logarítmica: ≈33 m. Assim a cascata perto fica com ~3,5 cm/texel e a
 * longe com ~20 cm/texel, que ao longe e com o nevoeiro chega bem.
 */
const SPLIT_FROM = 4;
const SPLIT_LAMBDA = 0.9;
/** divisão entre as duas cascatas para outra escala (kart: a partir de 8 m, até 300 m) */
export function csmSplit(from: number, far: number): number {
  return SPLIT_LAMBDA * Math.sqrt(from * far) + (1 - SPLIT_LAMBDA) * (from + (far - from) / 2);
}
export const CSM_SPLIT = csmSplit(SPLIT_FROM, CSM_FAR);
/** sobreposição das fatias (a cascata longe começa um pouco antes do fim da perto), para a mistura */
const OVERLAP = 0.8;
/** espaço acima da fatia, na direção do sol, para apanhar a sombra de copas altas fora dela (m) */
const CASTER_MARGIN = 50;

/**
 * Uma cascata da câmara: luz direcional sem intensidade (não ilumina, só guarda o
 * mapa de sombras; o shader escolhe a cascata, ver csmShader.ts), com o
 * enquadramento ajustado à esfera que envolve uma fatia do campo de visão.
 *
 * A esfera não muda de tamanho quando a câmara roda, e o centro fica "agarrado" à
 * grelha de texels no espaço da luz — as sombras não tremem com a câmara a mexer.
 * O raio só muda em degraus (~9%) quando muda o campo de visão (zoom da câmara do
 * palanque).
 */
export class CameraCascade {
  readonly light: THREE.DirectionalLight;
  private readonly center = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private radius = 0;

  constructor(
    private near: number,
    private far: number,
    size: number,
    /** desfocagem PCF, em texels */
    private readonly pcfRadius: number,
    /** renova o mapa só de `every` em `every` frames (a cascata longe pode esperar) */
    private readonly every: number,
    /** índice da luz no shader (1 = perto, 2 = longe): onde escreve em CSM_INFO */
    private readonly slot: number,
  ) {
    this.light = new THREE.DirectionalLight('#ffffff', 0);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(size, size);
    this.light.shadow.autoUpdate = false;
    this.light.name = `csm-${near.toFixed(0)}-${far.toFixed(0)}`;
  }

  /**
   * Reenquadra a cascata e pede um mapa novo (só nos frames em que renova: nos
   * outros, mapa e matriz ficam os do frame anterior, coerentes entre si).
   */
  update(camera: THREE.PerspectiveCamera, frame: number): void {
    if (frame % this.every !== 0) return;
    const n = Math.max(camera.near, this.near);
    const f = Math.min(camera.far, this.far);
    // esfera mínima com centro no eixo da câmara que contém a fatia [n, f]
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / camera.zoom;
    const k2 = t * t * (1 + camera.aspect * camera.aspect);
    const zc = Math.min(f, ((f + n) * (1 + k2)) / 2);
    let r = Math.sqrt(f * f * k2 + (f - zc) * (f - zc));
    // degraus de 2^(1/8) (≈9%): o raio, e com ele o tamanho do texel, quase nunca muda
    r = Math.pow(2, Math.ceil(Math.log2(r) * 8) / 8);
    if (this.every > 1) r *= 1.06; // a câmara anda entre renovações: folga
    this.radius = r;

    camera.updateMatrixWorld();
    this.fwd.setFromMatrixColumn(camera.matrixWorld, 2).negate();
    const c = this.center.setFromMatrixPosition(camera.matrixWorld).addScaledVector(this.fwd, zc);

    const shadow = this.light.shadow;
    const texel = (2 * r) / shadow.mapSize.x;
    const sr = Math.round(c.dot(SHADOW_RIGHT) / texel) * texel;
    const su = Math.round(c.dot(SHADOW_UP) / texel) * texel;
    const sd = Math.round(c.dot(SHADOW_DIR) * 2) / 2;
    c.copy(SHADOW_RIGHT).multiplyScalar(sr).addScaledVector(SHADOW_UP, su).addScaledVector(SHADOW_DIR, sd);
    const lift = shadowLift(c, r + CASTER_MARGIN);
    this.light.target.position.copy(c);
    this.light.position.copy(c).addScaledVector(SHADOW_DIR, lift);
    this.light.target.updateMatrixWorld();
    this.light.updateMatrixWorld();

    const sc = shadow.camera;
    sc.up.copy(SHADOW_FRAME.camUp);
    sc.left = sc.bottom = -r;
    sc.right = sc.top = r;
    // num pavilhão a câmara fica logo abaixo das luminárias: o plano próximo encostado a ela
    sc.near = Number.isFinite(SHADOW_FRAME.ceiling) ? 0.05 : 1;
    sc.far = lift + r + 10;
    sc.updateProjectionMatrix();
    // desvios proporcionais ao texel (ver SHADOW_TUNE)
    shadow.normalBias = SHADOW_TUNE.normalBias.value * texel;
    shadow.bias = (-SHADOW_TUNE.bias.value * texel) / (sc.far - sc.near);
    shadow.radius = this.pcfRadius;
    shadow.needsUpdate = true;
    writeCsmInfo(this.slot, texel, sc.far - sc.near, SHADOW_TUNE.minRadius.value);
  }

  /** muda a fatia do campo de visão (outra disciplina) */
  setRange(near: number, far: number): void {
    this.near = near;
    this.far = far;
  }

  get halfSize(): number {
    return this.radius;
  }
}

/** dados da cascata para a penumbra física (csmShader.ts: CSM_INFO) */
export function writeCsmInfo(slot: number, texel: number, depthRange: number, minRadius: number): void {
  CSM_INFO[slot * 4] = texel;
  CSM_INFO[slot * 4 + 1] = depthRange;
  CSM_INFO[slot * 4 + 2] = minRadius;
}

/**
 * Lado (px) dos mapas de sombras por nível: [carro, perto, longe]. Alto: o mapa
 * do carro passa a 4096² (kart: ~1,2 cm por texel em 50 m; RC: ~5 mm).
 */
export function shadowMapSizes(level: 'high' | 'medium' | 'low'): [number, number, number] {
  return level === 'high' ? [4096, 2048, 2048] : level === 'medium' ? [2048, 2048, 1024] : [2048, 1536, 1024];
}

/** as duas cascatas da câmara: perto [0, CSM_SPLIT] e longe [CSM_SPLIT·0,8, CSM_FAR] */
export function cameraCascades(level: 'high' | 'medium' | 'low'): CameraCascade[] {
  const [, near, far] = shadowMapSizes(level);
  return [new CameraCascade(0, CSM_SPLIT, near, 1.6, 1, 1), new CameraCascade(CSM_SPLIT * OVERLAP, CSM_FAR, far, 1.2, 2, 2)];
}

/** reenquadra as duas cascatas de {@link cameraCascades} para outra escala (m) */
export function setCascadeRanges(cascades: CameraCascade[], splitFrom: number, far: number): void {
  if (cascades.length < 2) return;
  const split = csmSplit(splitFrom, far);
  cascades[0].setRange(0, split);
  cascades[1].setRange(split * OVERLAP, far);
}

/**
 * Põe a projetar sombras, numa cena de pista nova, os objetos que até aqui só
 * tinham a sombra pintada no chão (ground.ts): as árvores (digitalizadas ou
 * procedimentais), o palanque, as tendas das boxes e o contentor. As pedras e a
 * relva continuam sem projetar (ficam as sombras de contacto pintadas), e os
 * montes ao longe também (estão para lá das cascatas).
 */
export function enableFarCasters(root: THREE.Object3D): void {
  const box = new THREE.Box3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || mesh.castShadow) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (Array.isArray(mat) || !mat.isMeshStandardMaterial || mat.transparent) return;
    if (inside(mesh, 'scanned-rocks')) return;
    if (inside(mesh, 'scanned-trees')) {
      mesh.castShadow = true;
      return;
    }
    const geo = mesh.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    box.copy(geo.boundingBox!);
    const height = box.max.y - box.min.y;
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
      // copas das árvores procedimentais (os tufos de relva e as pedras têm ≤ 1 m)
      if (height > 1.5) mesh.castShadow = true;
      return;
    }
    // palanque/boxes (geometria fundida com cor por vértice) e o contentor; os
    // montes não recebem sombras e ficam de fora
    if (!mesh.receiveShadow || height < 0.5 || isSheet(geo)) return;
    if (mat.vertexColors || geo.type === 'BoxGeometry') mesh.castShadow = true;
  });
}

/**
 * Folha deitada (piso, corretores — que nas rampas têm altura): quase todas as
 * normais para cima. Projetar sombra sobre si própria só daria acne.
 */
function isSheet(geo: THREE.BufferGeometry): boolean {
  const nrm = geo.getAttribute('normal');
  if (!nrm) return false;
  let side = 0;
  const step = Math.max(1, Math.floor(nrm.count / 2000));
  let seen = 0;
  for (let i = 0; i < nrm.count; i += step, seen++) if (Math.abs(nrm.getY(i)) < 0.5) side++;
  return side < seen * 0.05;
}

function inside(o: THREE.Object3D, name: string): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.name === name) return true;
  return false;
}
