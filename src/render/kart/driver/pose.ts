import * as THREE from 'three';
import type { KartAnchors } from '../rig';
import type { Persona } from './persona';

/**
 * Esqueleto do piloto e a pose de cada frame.
 *
 * Os ossos não estão na cena: a cada frame calcula-se a posição e a rotação de
 * cada um no referencial do kart (+X frente, +Y cima, +Z direita) e a malha
 * deforma-se por `G_atual · G_repouso⁻¹`. A geometria é modelada na pose de
 * repouso (volante ao centro, sem forças), que sai deste mesmo código.
 *
 *  - coluna (bacia → lombar → peito), pescoço e cabeça: rotações (cinemática
 *    direta) a partir das molas do tronco e da cabeça; a cabeça tem orientação
 *    própria no referencial do kart (estabiliza-se) e o pescoço reparte a
 *    diferença entre o peito e a cabeça
 *  - braços: clavícula (avança/sobe o ombro quando a mão se afasta), e
 *    cinemática inversa de dois segmentos até ao pulso; a mão segue a tangente
 *    do aro no ponto onde agarra, e o osso de torção do antebraço reparte a
 *    rotação do pulso
 *  - pernas: dois segmentos até ao tornozelo; o pé roda à volta do calcanhar
 *    para a planta ficar no pedal (os pontos dos pedais são lidos a cada frame)
 */

export const BONE = {
  pelvis: 0,
  spine1: 1,
  spine2: 2,
  neck: 3,
  head: 4,
  clavL: 5,
  upperL: 6,
  foreL: 7,
  twistL: 8,
  handL: 9,
  fingersL: 10,
  clavR: 11,
  upperR: 12,
  foreR: 13,
  twistR: 14,
  handR: 15,
  fingersR: 16,
  thighL: 17,
  shinL: 18,
  footL: 19,
  thighR: 20,
  shinR: 21,
  footR: 22,
} as const;
export const BONE_COUNT = 23;

export interface ArmBones {
  clav: number;
  upper: number;
  fore: number;
  twist: number;
  hand: number;
  fingers: number;
}
export interface LegBones {
  thigh: number;
  shin: number;
  foot: number;
}
/** 0 = esquerda (−Z), 1 = direita (+Z) */
export const ARMS: [ArmBones, ArmBones] = [
  { clav: BONE.clavL, upper: BONE.upperL, fore: BONE.foreL, twist: BONE.twistL, hand: BONE.handL, fingers: BONE.fingersL },
  { clav: BONE.clavR, upper: BONE.upperR, fore: BONE.foreR, twist: BONE.twistR, hand: BONE.handR, fingers: BONE.fingersR },
];
export const LEGS: [LegBones, LegBones] = [
  { thigh: BONE.thighL, shin: BONE.shinL, foot: BONE.footL },
  { thigh: BONE.thighR, shin: BONE.shinR, foot: BONE.footR },
];

/** o que a pose recebe das molas a cada frame (rad, m) */
export interface PoseInput {
  steeringAngle: number;
  /** tronco: + = para a direita (rolamento à volta de X), + = para a frente, + = vira à esquerda */
  torsoRoll: number;
  torsoPitch: number;
  chestYaw: number;
  /** respiração: −1..1 */
  breath: number;
  /** salto da bacia no banco (m) */
  bounce: number;
  /** cabeça no referencial do kart: + esquerda, + para baixo, + inclinada para a direita */
  headYaw: number;
  headPitch: number;
  headRoll: number;
  /** dedos a abrir (rad), esquerda e direita */
  fingerOpen: [number, number];
  /** ombros a subir (m) */
  shrug: [number, number];
}

export const NEUTRAL: PoseInput = {
  steeringAngle: 0,
  torsoRoll: 0,
  torsoPitch: 0,
  chestYaw: 0,
  breath: 0,
  bounce: 0,
  headYaw: 0,
  headPitch: 0,
  headRoll: 0,
  fingerOpen: [0, 0],
  shrug: [0, 0],
};

/** medidas do corpo (m), de um adulto de ~1,75 m */
export interface Dims {
  /** bacia → C7 ao longo da coluna */
  spine: number;
  upperArm: number;
  forearm: number;
  thigh: number;
  shin: number;
  /** planta: calcanhar → bola do pé */
  foot: number;
  /** meia distância entre ombros e entre ancas */
  shoulderHalf: number;
  hipHalf: number;
  /** centro do "buraco" do punho no referencial da mão (X: pulso→dedos, Y: costas da mão) */
  fist: THREE.Vector3;
  /** nós dos dedos no referencial da mão (eixo dos dedos) */
  knuckle: THREE.Vector3;
  /** tornozelo → planta na bola do pé, no referencial do pé (X: calcanhar→dedos, Y: cima) */
  ball: THREE.Vector3;
}

/** altura da sola do calcanhar no chão do kart (m) */
const FLOOR_Y = 0.037;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

export class DriverPose {
  readonly dims: Dims;
  readonly pos: THREE.Vector3[] = [];
  readonly rot: THREE.Quaternion[] = [];
  readonly restPos: THREE.Vector3[] = [];
  readonly restRot: THREE.Quaternion[] = [];
  /** pontos úteis da pose de repouso (para modelar): ombros, cotovelos, pulsos, ancas, joelhos, tornozelos, C7, base do crânio */
  readonly joints = {
    c7: new THREE.Vector3(),
    skull: new THREE.Vector3(),
    shoulder: [new THREE.Vector3(), new THREE.Vector3()],
    elbow: [new THREE.Vector3(), new THREE.Vector3()],
    wrist: [new THREE.Vector3(), new THREE.Vector3()],
    hip: [new THREE.Vector3(), new THREE.Vector3()],
    knee: [new THREE.Vector3(), new THREE.Vector3()],
    ankle: [new THREE.Vector3(), new THREE.Vector3()],
  };
  /** rotação de repouso do tronco (Y local = eixo da coluna) */
  readonly R0: THREE.Quaternion;

  private readonly p: Persona;
  private readonly hip: THREE.Vector3;
  private readonly skullRest: THREE.Vector3;
  private readonly elbowPole: THREE.Vector3[] = [];
  private readonly kneePole: THREE.Vector3[] = [];

  constructor(a: KartAnchors, p: Persona) {
    this.p = p;
    const s = p.scale;
    this.dims = {
      spine: 0.54,
      upperArm: 0.3 * s,
      forearm: 0.262 * s,
      thigh: 0.435 * s,
      shin: 0.43 * s,
      foot: 0.19,
      shoulderHalf: 0.2,
      hipHalf: 0.088,
      fist: new THREE.Vector3(0.076, -0.03, 0),
      knuckle: new THREE.Vector3(0.088, 0.004, 0),
      ball: new THREE.Vector3(0.135, -0.077, 0),
    };
    for (let i = 0; i < BONE_COUNT; i++) {
      this.pos.push(new THREE.Vector3());
      this.rot.push(new THREE.Quaternion());
    }
    this.hip = a.hip.clone();
    this.R0 = new THREE.Quaternion().setFromAxisAngle(Z, p.recline);
    // base do crânio (pivô da cabeça): atrás e por baixo do centro do capacete
    this.skullRest = a.helmetCentre.clone().add(new THREE.Vector3(-0.025, -0.075, 0));
    for (const k of [0, 1]) {
      const side = k === 0 ? -1 : 1;
      this.elbowPole.push(new THREE.Vector3(-0.45, -1, side * (0.25 + 0.9 * p.elbowOut)).normalize());
      this.kneePole.push(new THREE.Vector3(0.35, 1, side * (0.4 + 0.6 * p.kneeOut)).normalize());
    }
    this.solve(NEUTRAL, a);
    for (let i = 0; i < BONE_COUNT; i++) {
      this.restPos.push(this.pos[i].clone());
      this.restRot.push(this.rot[i].clone());
    }
    const j = this.joints;
    j.c7.copy(this.c7);
    j.skull.copy(this.skullRest);
    for (const k of [0, 1]) {
      const arm = ARMS[k];
      const leg = LEGS[k];
      j.shoulder[k].copy(this.pos[arm.upper]);
      j.elbow[k].copy(this.pos[arm.fore]);
      j.wrist[k].copy(this.pos[arm.hand]);
      j.hip[k].copy(this.pos[leg.thigh]);
      j.knee[k].copy(this.pos[leg.shin]);
      j.ankle[k].copy(this.pos[leg.foot]);
    }
  }

  private readonly c7 = new THREE.Vector3();
  private readonly qA = new THREE.Quaternion();
  private readonly qB = new THREE.Quaternion();
  private readonly qD = new THREE.Quaternion();
  private readonly qChest = new THREE.Quaternion();
  private readonly qHead = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly mB = new THREE.Matrix4();
  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vC = new THREE.Vector3();
  private readonly vD = new THREE.Vector3();
  private readonly vE = new THREE.Vector3();
  private readonly vF = new THREE.Vector3();
  private readonly vG = new THREE.Vector3();

  /** delta de rotação do tronco (no referencial do kart) para uma fração `k` das inclinações */
  private torsoDelta(inp: PoseInput, k: number, out: THREE.Quaternion): THREE.Quaternion {
    this.e.set(inp.torsoRoll * k, inp.chestYaw * k, -inp.torsoPitch * k);
    return out.setFromEuler(this.e);
  }

  solve(inp: PoseInput, a: KartAnchors): void {
    const { pos, rot, dims } = this;
    // ------------------------------------------------ coluna
    const dP = this.torsoDelta(inp, 0.15, this.qA);
    pos[BONE.pelvis].copy(this.hip).addScaledVector(Y, inp.bounce);
    rot[BONE.pelvis].copy(dP).multiply(this.R0);
    const local = (v: THREE.Vector3, x: number, y: number, z: number) => v.set(x, y, z).applyQuaternion(this.R0);
    // lombar e peito: pivôs atrás do eixo, com a respiração a endireitar o peito
    const d1 = this.torsoDelta(inp, 0.55, this.qB);
    pos[BONE.spine1].copy(pos[BONE.pelvis]).add(local(this.vA, -0.03, 0.11, 0).applyQuaternion(dP));
    rot[BONE.spine1].copy(d1).multiply(this.R0);
    const d2 = this.torsoDelta(inp, 1, this.qChest);
    this.qD.setFromAxisAngle(Z, inp.breath * 0.012);
    d2.multiply(this.qD);
    pos[BONE.spine2].copy(pos[BONE.spine1]).add(local(this.vA, -0.005, 0.17, 0).applyQuaternion(d1));
    rot[BONE.spine2].copy(d2).multiply(this.R0);
    // C7 (base do pescoço)
    this.c7.copy(pos[BONE.spine2]).add(local(this.vA, 0.005, dims.spine - 0.28, 0).applyQuaternion(d2));
    // ------------------------------------------------ cabeça e pescoço
    this.e.set(inp.headRoll, inp.headYaw, -inp.headPitch);
    const qH = this.qHead.setFromEuler(this.e);
    const dN = this.qD.copy(d2).slerp(qH, 0.5);
    pos[BONE.neck].copy(this.c7);
    rot[BONE.neck].copy(dN).multiply(this.R0);
    const neckVec = this.vA.copy(this.skullRest).sub(this.restC7()).applyQuaternion(dN);
    pos[BONE.head].copy(this.c7).add(neckVec);
    rot[BONE.head].copy(qH);

    // ------------------------------------------------ braços
    const wheel = this.mB.makeRotationX(inp.steeringAngle).premultiply(a.steeringBasis);
    const axis = this.vG.setFromMatrixColumn(a.steeringBasis, 0).normalize(); // eixo da coluna, para o piloto
    for (const k of [0, 1]) {
      const arm = ARMS[k];
      const side = k === 0 ? -1 : 1;
      // ponto do aro onde a mão agarra (o +Z do volante é a esquerda do piloto: subir é rodar para +Y)
      const g = this.vB.copy(a.grips[k]);
      const ga = k === 0 ? -this.p.gripAngle : this.p.gripAngle;
      g.applyAxisAngle(X, ga);
      const P = g.applyMatrix4(wheel).add(a.steeringHub);
      const radial = this.vC.copy(P).sub(a.steeringHub);
      radial.addScaledVector(axis, -radial.dot(axis)).normalize();
      // mão: X = pulso → dedos, Y = costas da mão, Z = X × Y (o polegar fica para cima, ao longo do aro)
      const gam = this.p.handRoll;
      const L = this.vD.copy(radial).multiplyScalar(-Math.cos(gam)).addScaledVector(axis, -Math.sin(gam));
      const D = this.vE.copy(radial).multiplyScalar(Math.sin(gam)).addScaledVector(axis, -Math.cos(gam));
      const Zh = this.vF.crossVectors(L, D);
      const mH = new THREE.Matrix4().makeBasis(L, D, Zh);
      const qHand = rot[arm.hand].setFromRotationMatrix(mH);
      // pulso: o centro do punho fica no aro
      const W = pos[arm.hand].copy(P).sub(this.vA.copy(dims.fist).applyQuaternion(qHand));
      // dedos
      this.qD.setFromAxisAngle(Z, inp.fingerOpen[k]);
      rot[arm.fingers].copy(qHand).multiply(this.qD);
      pos[arm.fingers].copy(W).add(this.vA.copy(dims.knuckle).applyQuaternion(qHand));

      // clavícula: segue o peito; o ombro avança e sobe quando a mão se afasta
      const sc = pos[arm.clav].copy(this.c7).add(local(this.vA, 0.1, -0.065, side * 0.025).applyQuaternion(d2));
      const c0 = local(new THREE.Vector3(), -0.065, 0.025, side * (dims.shoulderHalf - 0.025)).applyQuaternion(d2);
      const S0 = new THREE.Vector3().addVectors(sc, c0);
      const reach = dims.upperArm + dims.forearm;
      const dist = S0.distanceTo(W);
      const excess = Math.max(0, dist - reach * 0.9);
      const S = S0.clone().addScaledVector(new THREE.Vector3().subVectors(W, S0).normalize(), Math.min(0.06, excess * 0.9));
      S.y += inp.shrug[k] + inp.breath * 0.003;
      const c1 = S.sub(sc);
      c1.setLength(c0.length());
      this.qD.setFromUnitVectors(this.vA.copy(c0).normalize(), new THREE.Vector3().copy(c1).normalize());
      rot[arm.clav].copy(this.qD).multiply(d2).multiply(this.R0);
      const shoulder = new THREE.Vector3().addVectors(sc, c1);
      // cotovelo: dois segmentos, para baixo e para fora
      const E = twoBone(shoulder, W, dims.upperArm, dims.forearm, this.elbowPole[k], new THREE.Vector3());
      const hinge = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(E, shoulder), new THREE.Vector3().subVectors(W, E)).normalize();
      pos[arm.upper].copy(shoulder);
      frameXZ(new THREE.Vector3().subVectors(E, shoulder), hinge, rot[arm.upper]);
      pos[arm.fore].copy(E);
      const foreDir = new THREE.Vector3().subVectors(W, E);
      frameXZ(foreDir, hinge, rot[arm.fore]);
      // torção: o antebraço roda com as costas da mão
      pos[arm.twist].copy(E);
      const dorsal = new THREE.Vector3(0, 1, 0).applyQuaternion(qHand);
      frameXY(foreDir, dorsal, rot[arm.twist]);
    }

    // ------------------------------------------------ pernas
    for (const k of [0, 1]) {
      const leg = LEGS[k];
      const side = k === 0 ? -1 : 1;
      const B = k === 0 ? a.brakePedal : a.throttlePedal;
      // pé: a bola no pedal e o calcanhar no chão do kart (o mais inclinado que o chão deixa, até 55°)
      const sa = Math.min(Math.sin(0.96), Math.max(0.2, (B.y - FLOOR_Y) / dims.foot));
      const fx = this.vA.set(Math.sqrt(1 - sa * sa), sa, 0);
      fx.applyAxisAngle(Y, -side * this.p.toeOut).normalize();
      const fy = this.vB.copy(Y).addScaledVector(fx, -fx.y).normalize();
      fy.applyAxisAngle(fx, side * 0.12);
      const fz = this.vC.crossVectors(fx, fy);
      const qF = rot[leg.foot].setFromRotationMatrix(new THREE.Matrix4().makeBasis(fx, fy, fz));
      const A = pos[leg.foot].copy(B).sub(this.vD.copy(dims.ball).applyQuaternion(qF));
      const H = pos[leg.thigh].copy(pos[BONE.pelvis]).add(local(this.vE, 0, 0, side * dims.hipHalf).applyQuaternion(dP));
      const K = twoBone(H, A, dims.thigh, dims.shin, this.kneePole[k], pos[leg.shin]);
      const hinge = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(K, H), new THREE.Vector3().subVectors(A, K)).normalize();
      frameXZ(new THREE.Vector3().subVectors(K, H), hinge, rot[leg.thigh]);
      frameXZ(new THREE.Vector3().subVectors(A, K), hinge, rot[leg.shin]);
    }
  }

  private restC7v: THREE.Vector3 | null = null;
  /** C7 em repouso (o primeiro `solve` é o de repouso) */
  private restC7(): THREE.Vector3 {
    if (!this.restC7v) this.restC7v = this.c7.clone();
    return this.restC7v;
  }

  /** transformação de repouso de um osso (referencial do osso → kart) */
  restMatrix(i: number, out = new THREE.Matrix4()): THREE.Matrix4 {
    return out.compose(this.restPos[i], this.restRot[i], new THREE.Vector3(1, 1, 1));
  }
}

/** cinemática inversa de dois segmentos: devolve o joelho/cotovelo em `out` (para o lado do `pole`) */
export function twoBone(S: THREE.Vector3, T: THREE.Vector3, L1: number, L2: number, pole: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const d = new THREE.Vector3().subVectors(T, S);
  let len = d.length();
  d.divideScalar(len || 1);
  len = Math.min(Math.max(len, Math.abs(L1 - L2) + 1e-3), L1 + L2 - 1e-4);
  const along = (L1 * L1 - L2 * L2 + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, L1 * L1 - along * along));
  const pp = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return out.copy(S).addScaledVector(d, along).addScaledVector(pp, h);
}

const _m = new THREE.Matrix4();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
/** rotação com X ao longo de `x` e Z o mais perto possível de `z` */
function frameXZ(x: THREE.Vector3, z: THREE.Vector3, out: THREE.Quaternion): void {
  x.normalize();
  _y.crossVectors(z, x).normalize();
  _z.crossVectors(x, _y);
  out.setFromRotationMatrix(_m.makeBasis(x, _y, _z));
}
/** rotação com X ao longo de `x` e Y o mais perto possível de `y` */
function frameXY(x: THREE.Vector3, y: THREE.Vector3, out: THREE.Quaternion): void {
  x.normalize();
  _z.crossVectors(x, y).normalize();
  _y.crossVectors(_z, x);
  out.setFromRotationMatrix(_m.makeBasis(x, _y, _z));
}
