import * as THREE from 'three';
import type { CarParams } from '../physics/car';
import { BONES_PER_CORNER, buildBuggy, type SuspCorner } from './car/buggy';
import { shellDecals } from './car/decals';
import {
  createCarbonMaterial,
  createGhostPaint,
  createPaintMaterial,
  createPartsMaterial,
  createRubberMaterial,
  ghostify,
} from './car/materials';

/** centro de rolamento / arfagem da carroçaria: por baixo do CG, à altura dos braços (m) */
const PIVOT_Y = 0.02;
/** limites da atitude desenhada (rad, rad, m) */
const MAX_PITCH = 0.12;
const MAX_ROLL = 0.14;
const MAX_HEAVE = 0.012;
/** curso vertical da carroçaria em cada torre: compressão até ao batente e extensão (m) */
const BUMP = 0.016;
const DROOP = 0.014;

/** ?susp=pitch,roll,heave força a atitude do carro do jogador (rad, rad, m) — capturas de ecrã */
const SUSP_DEBUG = ((): number[] | null => {
  const v = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('susp');
  if (!v) return null;
  const n = v.split(',').map(Number);
  return [n[0] || 0, n[1] || 0, n[2] || 0];
})();

const clampAbs = (v: number, m: number) => Math.max(-m, Math.min(m, v));

/**
 * Buggy 1/10 4WD detalhado (modelo procedimental em src/render/car/). Eixos locais:
 * +X frente, -Z esquerda, +Y cima; a origem está no chão por baixo do CG.
 *
 * Chamadas de desenho do carro do jogador (7): pintura (lexan com verniz e flocos
 * metálicos), fibra de carbono, peças suspensas (cor/PBR por vértice), suspensão
 * (malha com esqueleto), pneus, jantes e mangas — as três últimas instanciadas
 * (4 rodas). A carroçaria arfa/rola/sobe (Car.bodyPitch/Roll/Heave) à volta do
 * centro de rolamento por baixo do CG; as rodas ficam no chão e, em cada canto,
 * os braços e tirantes rodam à volta da manga para seguir a carroçaria e os
 * amortecedores encolhem/esticam entre o braço e a torre (ossos escritos à mão,
 * sem alocações por frame). As rodas da frente viram com `steer` e todas giram
 * com `wheelSpin`. O fantasma usa os mesmos modelos com materiais
 * translúcidos simples (sem flocos nem sombras).
 */
export class CarMesh {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly paintMat: THREE.MeshStandardMaterial;
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  /** materiais que recebem o mapa de reflexos dinâmico */
  private readonly reflective: THREE.MeshStandardMaterial[] = [];
  private envMap: THREE.Texture | null = null;

  // rodas instanciadas: FL, FR, RL, RR (esquerda = -Z)
  private readonly tyres: THREE.InstancedMesh;
  private readonly rims: THREE.InstancedMesh;
  private readonly uprights: THREE.InstancedMesh;
  private readonly wheelPos: THREE.Vector3[];
  private readonly wheelScaleZ: number[];
  private readonly steer = [0, 0, 0, 0];
  private readonly spin = [0, 0, 0, 0];
  private readonly ghost: boolean;

  // suspensão: ossos (fora do grafo da cena; a matrixWorld é a matriz no referencial do carro)
  private readonly corners: SuspCorner[];
  private readonly bones: THREE.Bone[] = [];
  private readonly skeleton: THREE.Skeleton;
  /** matriz da carroçaria no referencial do carro (atitude à volta do pivô) */
  private readonly bodyMat = new THREE.Matrix4();
  private readonly bodyOffset: THREE.Matrix4;
  private lastAttitude = [NaN, NaN, NaN];

  constructor(params: CarParams, color: string, ghost = false, number = '7') {
    // marca para os efeitos de ecrã (desfocagem: os fantasmas têm movimento próprio)
    this.root.userData.carGhost = ghost;
    this.ghost = ghost;
    const geo = buildBuggy(params);
    this.geometries.push(geo.paint, geo.carbon, geo.sprung, geo.suspension, geo.tyre, geo.rim, geo.upright);

    const keep = <M extends THREE.Material>(m: M, reflective = false): M => {
      if (ghost) ghostify(m);
      this.materials.push(m);
      if (reflective && m instanceof THREE.MeshStandardMaterial) {
        this.reflective.push(m);
        // a sonda própria é captada do veículo: sem a projeção na caixa do pavilhão
        // (light/hallShader.ts). Logo na criação: mudar o define depois recompilava os
        // materiais todos quando a sonda ficava pronta (o jogo parava uns segundos)
        m.defines = { ...m.defines, HL_OWN_ENV: '' };
      }
      return m;
    };
    this.paintMat = keep(ghost ? createGhostPaint(color) : createPaintMaterial({ color, decals: shellDecals(number) }), true);
    const carbon = keep(ghost ? new THREE.MeshStandardMaterial({ color: '#2a2c30', roughness: 0.4 }) : createCarbonMaterial(), true);
    const parts = keep(createPartsMaterial(), true);
    const rubber = keep(createRubberMaterial());

    this.bodyOffset = new THREE.Matrix4().makeTranslation(0, geo.bodyY, 0);
    this.body.matrixAutoUpdate = false;
    this.body.matrix.copy(this.bodyOffset);
    this.root.add(this.body);
    this.body.add(new THREE.Mesh(geo.paint, this.paintMat), new THREE.Mesh(geo.carbon, carbon), new THREE.Mesh(geo.sprung, parts));

    // suspensão com esqueleto: ligação "detached" com matrizes de ligação identidade,
    // por isso cada osso é diretamente a transformação da peça no referencial do carro
    this.corners = geo.corners;
    const nBones = 4 * BONES_PER_CORNER;
    const inverses: THREE.Matrix4[] = [];
    for (let i = 0; i < nBones; i++) {
      this.bones.push(new THREE.Bone());
      inverses.push(new THREE.Matrix4());
    }
    this.skeleton = new THREE.Skeleton(this.bones, inverses);
    const susp = new THREE.SkinnedMesh(geo.suspension, parts);
    susp.bindMode = THREE.DetachedBindMode;
    susp.bind(this.skeleton, new THREE.Matrix4());
    susp.frustumCulled = false; // ossos fora da cena; o carro é pequeno
    this.root.add(susp);

    const a = params.cgToFront;
    const b = params.cgToRear;
    const t = params.trackWidth / 2;
    const R = params.wheelRadius;
    this.wheelPos = [
      new THREE.Vector3(a, R, -t),
      new THREE.Vector3(a, R, t),
      new THREE.Vector3(-b, R, -t),
      new THREE.Vector3(-b, R, t),
    ];
    // pneus da frente mais estreitos (36 mm) que os de trás (44 mm)
    this.wheelScaleZ = [0.036, 0.036, 0.044, 0.044].map((w) => w / geo.tyreWidth);
    const inst = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const im = new THREE.InstancedMesh(g, m, 4);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false; // as instâncias mexem-se; o carro é pequeno
      this.root.add(im);
      return im;
    };
    this.tyres = inst(geo.tyre, rubber);
    this.rims = inst(geo.rim, parts);
    this.uprights = inst(geo.upright, parts);
    this.updateWheels();
    this.updateSuspension(0, 0, 0);

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = !ghost;
        o.receiveShadow = !ghost;
      }
    });
  }

  setColor(color: string): void {
    this.paintMat.color.set(color);
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  /**
   * Mapa de reflexos para a pintura, carbono, metais e jantes (ex.: cube camera
   * que acompanha o carro). `null` volta ao `scene.environment` (com a
   * `scene.environmentIntensity`). Barato: só troca a referência e a intensidade;
   * `needsUpdate` apenas quando passa de nulo para textura ou vice-versa.
   */
  setEnvMap(texture: THREE.Texture | null, intensity = 1): void {
    const toggled = (texture === null) !== (this.envMap === null);
    this.envMap = texture;
    for (const m of this.reflective) {
      if (m.envMap !== texture) m.envMap = texture;
      m.envMapIntensity = intensity;
      if (toggled) m.needsUpdate = true;
    }
  }

  update(x: number, z: number, yaw: number, steer: number, wheelSpin: number[] | null, bodyPitch = 0, bodyRoll = 0, bodyHeave = 0): void {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = yaw;
    this.steer[0] = this.steer[1] = steer;
    if (wheelSpin) for (let i = 0; i < 4; i++) this.spin[i] = wheelSpin[i];
    this.updateWheels();
    // atitude da carroçaria sobre a suspensão (vem da física: Car.bodyPitch/Roll/Heave)
    if (SUSP_DEBUG && !this.ghost) [bodyPitch, bodyRoll, bodyHeave] = SUSP_DEBUG;
    this.updateSuspension(bodyPitch, bodyRoll, bodyHeave);
  }

  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vC = new THREE.Vector3();
  private readonly vD = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();

  /**
   * Carroçaria e suspensão para uma atitude (pitch > 0 = frente baixa, roll > 0 =
   * inclina para a direita, heave > 0 = sobe). A atitude é limitada para que
   * nenhuma torre passe do batente (compressão) nem da extensão máxima.
   */
  private updateSuspension(pitch: number, roll: number, heave: number): void {
    pitch = clampAbs(pitch, MAX_PITCH);
    roll = clampAbs(roll, MAX_ROLL);
    heave = clampAbs(heave, MAX_HEAVE);
    // batentes: deslocamento vertical (linearizado) no topo de cada amortecedor
    let k = 1;
    for (const c of this.corners) {
      const dy = heave - pitch * c.shockUp.x - roll * c.shockUp.z;
      if (dy < -BUMP) k = Math.min(k, -BUMP / dy);
      else if (dy > DROOP) k = Math.min(k, DROOP / dy);
    }
    pitch *= k;
    roll *= k;
    heave *= k;
    const last = this.lastAttitude;
    if (last[0] === pitch && last[1] === roll && last[2] === heave) return;
    last[0] = pitch;
    last[1] = roll;
    last[2] = heave;

    // carroçaria: T(0, pivô + heave) · R · T(0, -pivô)
    const B = this.bodyMat.makeRotationFromEuler(this.euler.set(roll, 0, -pitch));
    const e = B.elements;
    B.setPosition(-e[4] * PIVOT_Y, PIVOT_Y + heave - e[5] * PIVOT_Y, -e[6] * PIVOT_Y);
    this.body.matrix.multiplyMatrices(B, this.bodyOffset);
    this.body.matrixWorldNeedsUpdate = true;

    const bones = this.bones;
    for (const c of this.corners) {
      // braços, tirantes e semieixos: rodam à volta da ponta na manga até a ponta de dentro seguir a carroçaria
      for (const l of c.links) this.pivotTo(bones[l.bone].matrixWorld, l.outer, l.inner, this.vA.copy(l.inner).applyMatrix4(B), l.stretch);
      // amortecedor: ponta de baixo no braço, de cima na torre; mesma rotação, cada parte presa à sua ponta
      const lo = this.vA.copy(c.shockLow).applyMatrix4(bones[c.arm.bone].matrixWorld);
      const up = this.vB.copy(c.shockUp).applyMatrix4(B);
      const d0 = this.vC.subVectors(c.shockUp, c.shockLow).normalize();
      const d1 = this.vD.subVectors(up, lo).normalize();
      this.q.setFromUnitVectors(d0, d1);
      const mLo = bones[c.shockLowBone].matrixWorld.makeRotationFromQuaternion(this.q);
      bones[c.shockUpBone].matrixWorld.copy(mLo);
      setAnchor(mLo, c.shockLow, lo);
      setAnchor(bones[c.shockUpBone].matrixWorld, c.shockUp, up);
    }
  }

  /**
   * m = T(o) · R · S · T(-o): roda a peça à volta de `o` de modo que `inner` aponte
   * para `target`; com `stretch`, estica-a ao longo do eixo para lá chegar.
   */
  private pivotTo(m: THREE.Matrix4, o: THREE.Vector3, inner: THREE.Vector3, target: THREE.Vector3, stretch: boolean): void {
    const u0 = this.vC.subVectors(inner, o);
    const l0 = u0.length();
    u0.divideScalar(l0);
    const u1 = this.vD.subVectors(target, o);
    const l1 = u1.length();
    u1.divideScalar(l1);
    this.q.setFromUnitVectors(u0, u1);
    m.makeRotationFromQuaternion(this.q);
    if (stretch) {
      // R · (I + (s-1) u0 u0ᵀ) = R + (s-1) (R u0) u0ᵀ, com R u0 = u1
      const f = l1 / l0 - 1;
      const me = m.elements;
      for (let col = 0; col < 3; col++) {
        const uc = f * (col === 0 ? u0.x : col === 1 ? u0.y : u0.z);
        me[col * 4] += u1.x * uc;
        me[col * 4 + 1] += u1.y * uc;
        me[col * 4 + 2] += u1.z * uc;
      }
    }
    setAnchor(m, o, o);
  }

  private readonly mA = new THREE.Matrix4();
  private readonly mB = new THREE.Matrix4();
  private readonly mFlip = new THREE.Matrix4().makeRotationY(Math.PI);

  /** matrizes das rodas: posição · direção · rotação (só pneu/jante) · lado · largura */
  private updateWheels(): void {
    for (let i = 0; i < 4; i++) {
      const p = this.wheelPos[i];
      const right = p.z > 0;
      // manga: posição · direção · lado
      this.mA.makeRotationY(this.steer[i]).setPosition(p);
      if (right) this.mA.multiply(this.mFlip);
      this.uprights.setMatrixAt(i, this.mA);
      // pneu e jante: posição · direção · rotação no eixo · lado · largura
      this.mA.makeRotationY(this.steer[i]).setPosition(p);
      this.mA.multiply(this.mB.makeRotationZ(-this.spin[i]));
      if (right) this.mA.multiply(this.mFlip);
      this.mA.multiply(this.mB.makeScale(1, 1, this.wheelScaleZ[i]));
      this.tyres.setMatrixAt(i, this.mA);
      this.rims.setMatrixAt(i, this.mA);
    }
    this.uprights.instanceMatrix.needsUpdate = true;
    this.tyres.instanceMatrix.needsUpdate = true;
    this.rims.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.materials.forEach((m) => {
      if (m instanceof THREE.MeshStandardMaterial) m.map?.dispose();
      m.dispose();
    });
    this.geometries.forEach((g) => g.dispose());
    this.tyres.dispose();
    this.rims.dispose();
    this.uprights.dispose();
    this.skeleton.dispose();
  }
}

/** acerta a translação de m (só rotação/escala) para que o ponto `from` vá parar a `to` */
function setAnchor(m: THREE.Matrix4, from: THREE.Vector3, to: THREE.Vector3): void {
  const e = m.elements;
  e[12] = to.x - (e[0] * from.x + e[4] * from.y + e[8] * from.z);
  e[13] = to.y - (e[1] * from.x + e[5] * from.y + e[9] * from.z);
  e[14] = to.z - (e[2] * from.x + e[6] * from.y + e[10] * from.z);
}
