import * as THREE from 'three';
import type { KartAnchors } from '../rig';
import { type HandInput, HandSolver, fistCentre, frameXY } from './hand';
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
 *  - braços: clavícula (avança/sobe o ombro quando a mão se afasta, e com a
 *    tensão), e cinemática inversa de dois segmentos até ao pulso com o
 *    ângulo do cotovelo dado pelas camadas; a mão agarra o aro (o centro do
 *    punho no tubo) e roda à volta dele (γ) e de lado (ψ) — as camadas levam-na
 *    para perto do pulso direito (`gammaOpt`, `yawOpt`); o osso de torção do
 *    antebraço reparte a rotação do pulso
 *  - dedos (hand.ts): três falanges por dedo a embrulhar o tubo do aro, com o
 *    aperto e os reajustes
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
/** ossos do corpo (os dos dedos vêm a seguir: `fingerBone`) */
export const BODY_BONES = 23;
/** dedo f (0 polegar, 1 indicador, 2 médio, 3 anelar, 4 mindinho), falange s (0..2), mão k (0 esquerda, 1 direita) */
export const fingerBone = (k: number, f: number, s: number): number => BODY_BONES + k * 15 + f * 3 + s;
export const BONE_COUNT = BODY_BONES + 30;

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

/** o que a pose recebe das camadas de animação a cada frame (rad, m) */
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
  /** deslocamento da cabeça (m, referencial do kart): o pescoço cede às forças */
  headOffset: THREE.Vector3;
  /** ombros a subir e a avançar para o volante (m), esquerda e direita */
  shrug: [number, number];
  protract: [number, number];
  /** cotovelos: ângulo (rad) à volta do eixo ombro → pulso a partir da direção de repouso (+ = para fora e para cima) */
  elbowPhi: [number, number];
  /** rotação absoluta de cada mão à volta do aro (rad); NaN = a de repouso */
  handRoll: [number, number];
  /** a mão "de lado" no aro (rad, à volta das costas da mão: o aro atravessa a palma na diagonal); NaN = repouso */
  handYaw: [number, number];
  /** aperto de cada mão (0..1) */
  grip: [number, number];
  /** dedos a abrir (0..1) por mão: polegar, indicador, médio, anelar, mindinho */
  open: [Float32Array, Float32Array];
  /** compressão dos dedos contra o aro (fração do raio do dedo): em repouso e a mais com o aperto */
  compRest: number;
  compPress: number;
}

export function neutralInput(): PoseInput {
  return {
    steeringAngle: 0,
    torsoRoll: 0,
    torsoPitch: 0,
    chestYaw: 0,
    breath: 0,
    bounce: 0,
    headYaw: 0,
    headPitch: 0,
    headRoll: 0,
    headOffset: new THREE.Vector3(),
    shrug: [0, 0],
    protract: [0, 0],
    elbowPhi: [0, 0],
    handYaw: [NaN, NaN],
    handRoll: [NaN, NaN],
    grip: [0.35, 0.35],
    open: [new Float32Array(5), new Float32Array(5)],
    compRest: 0.12,
    compPress: 0.22,
  };
}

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
  /** centro do "buraco" do punho (centro do tubo do aro) no referencial da mão (X: pulso→dedos, Y: costas da mão) */
  fist: THREE.Vector3;
  /** tornozelo → planta na bola do pé, no referencial do pé (X: calcanhar→dedos, Y: cima) */
  ball: THREE.Vector3;
  /** raio do tubo do aro onde as mãos agarram (m) */
  rimTube: number;
}

/** altura da sola do calcanhar no chão do kart (m) */
const FLOOR_Y = 0.037;
/** espessura (diâmetro) do aro por omissão, se o kart não a disser (m) */
export const DEFAULT_RIM_THICKNESS = 0.03;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const ONE = new THREE.Vector3(1, 1, 1);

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
  /** dedos de cada mão (referencial da mão) */
  readonly hands: [HandSolver, HandSolver] = [new HandSolver(-1), new HandSolver(1)];
  /** rotação de repouso das mãos à volta do aro e na diagonal (a do piloto, meio caminho para o pulso direito) */
  readonly restRoll: [number, number];
  readonly restYaw: [number, number] = [0, 0];

  // ---- saídas para as camadas e a depuração (atualizadas em cada `solve`)
  /** ponto do aro onde cada mão agarra (centro do tubo, referencial do kart) */
  readonly gripPoint = [new THREE.Vector3(), new THREE.Vector3()];
  /** tangente do aro e direção radial nesse ponto */
  readonly rimTangent = [new THREE.Vector3(), new THREE.Vector3()];
  /** rotação da mão à volta do aro com o pulso direito (antebraço alinhado com a mão + extensão natural) */
  readonly gammaOpt = [0, 0];
  /** ângulos do pulso (rad): flexão (+ = costas da mão) e desvio (radial/cubital) */
  readonly wristFlex = [0, 0];
  readonly wristDev = [0, 0];
  /** direção do cotovelo usada (para a depuração) */
  readonly pole = [new THREE.Vector3(), new THREE.Vector3()];
  /** rotação da mão na diagonal do aro que tiraria o desvio do pulso */
  readonly yawOpt = [0, 0];
  /** extensão natural do pulso (rad) */
  wristExt = 0.18;
  /** raio do aro (m, ao centro do tubo) */
  readonly rimRadius: number;

  private readonly p: Persona;
  private readonly hip: THREE.Vector3;
  private readonly skullRest: THREE.Vector3;
  private readonly restC7 = new THREE.Vector3();
  private readonly elbowPole: THREE.Vector3[] = [];
  private readonly kneePole: THREE.Vector3[] = [];
  private readonly handInput: HandInput = { rt: 0.016, R: 0.15, gamma: 0, psi: 0, pressure: 0, open: new Float32Array(5), compRest: 0, compPress: 0 };

  constructor(a: KartAnchors, p: Persona) {
    this.p = p;
    const s = p.scale;
    const rt = (a.steeringRimThickness ?? DEFAULT_RIM_THICKNESS) / 2;
    this.dims = {
      spine: 0.54,
      upperArm: 0.3 * s,
      forearm: 0.262 * s,
      thigh: 0.435 * s,
      shin: 0.43 * s,
      foot: 0.19,
      shoulderHalf: 0.2,
      hipHalf: 0.088,
      fist: fistCentre(rt),
      ball: new THREE.Vector3(0.135, -0.077, 0),
      rimTube: rt,
    };
    this.restRoll = [p.handRoll, p.handRoll];
    this.rimRadius = a.steeringRadius;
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
    const n = neutralInput();
    this.solve(n, a);
    this.restC7.copy(this.c7);
    // repouso: as mãos rodam no aro (e de lado) meio caminho para o pulso direito, dentro de limites
    for (let it = 0; it < 12; it++) {
      this.solve(n, a);
      for (let k = 0; k < 2; k++) {
        this.restRoll[k] = p.handRoll + Math.max(-0.35, Math.min(0.35, 0.5 * (this.gammaOpt[k] - p.handRoll)));
        this.restYaw[k] = Math.max(-0.42, Math.min(0.42, 0.6 * this.yawOpt[k]));
      }
    }
    this.solve(n, a);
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
  private readonly qN = new THREE.Quaternion();
  private readonly qChest = new THREE.Quaternion();
  private readonly qHead = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly mB = new THREE.Matrix4();
  private readonly mH = new THREE.Matrix4();
  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vC = new THREE.Vector3();
  private readonly vD = new THREE.Vector3();
  private readonly vE = new THREE.Vector3();
  private readonly vF = new THREE.Vector3();
  private readonly vG = new THREE.Vector3();
  private readonly vH = new THREE.Vector3();
  private readonly vI = new THREE.Vector3();
  private readonly vJ = new THREE.Vector3();
  private readonly vK = new THREE.Vector3();
  private readonly vL = new THREE.Vector3();

  /** delta de rotação do tronco (no referencial do kart) para uma fração `k` das inclinações */
  private torsoDelta(inp: PoseInput, k: number, out: THREE.Quaternion): THREE.Quaternion {
    this.e.set(inp.torsoRoll * k, inp.chestYaw * k, -inp.torsoPitch * k);
    return out.setFromEuler(this.e);
  }

  private local(v: THREE.Vector3, x: number, y: number, z: number): THREE.Vector3 {
    return v.set(x, y, z).applyQuaternion(this.R0);
  }

  /** base da mão (X pulso → dedos, Y costas, Z = X × Y) para a rotação γ à volta do aro */
  private handBasis(radial: THREE.Vector3, axis: THREE.Vector3, gam: number, out: THREE.Quaternion): THREE.Quaternion {
    const L = this.vD.copy(radial).multiplyScalar(-Math.cos(gam)).addScaledVector(axis, -Math.sin(gam));
    const D = this.vE.copy(radial).multiplyScalar(Math.sin(gam)).addScaledVector(axis, -Math.cos(gam));
    const Zh = this.vF.crossVectors(L, D);
    return out.setFromRotationMatrix(this.mH.makeBasis(L, D, Zh));
  }

  private readonly e1 = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly e2 = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly sU = new THREE.Vector3();
  private readonly qInv = new THREE.Quaternion();
  private readonly qYaw = new THREE.Quaternion();

  /** base do ângulo do cotovelo: e1 = direção de repouso ⟂ ao eixo ombro → pulso, e2 = eixo × e1 */
  private elbowFrame(k: number, S: THREE.Vector3, W: THREE.Vector3): void {
    const u = this.sU.subVectors(W, S).normalize();
    const e1 = this.e1[k].copy(this.elbowPole[k]);
    e1.addScaledVector(u, -e1.dot(u)).normalize();
    const e2 = this.e2[k].crossVectors(u, e1);
    // φ > 0 abre o cotovelo para fora (e para cima)
    if (e2.z * (k === 0 ? -1 : 1) < 0) e2.negate();
  }

  solve(inp: PoseInput, a: KartAnchors): void {
    const { pos, rot, dims } = this;
    // ------------------------------------------------ coluna
    const dP = this.torsoDelta(inp, 0.15, this.qA);
    pos[BONE.pelvis].copy(this.hip).addScaledVector(Y, inp.bounce);
    rot[BONE.pelvis].copy(dP).multiply(this.R0);
    // lombar e peito: pivôs atrás do eixo, com a respiração a endireitar o peito
    const d1 = this.torsoDelta(inp, 0.55, this.qB);
    pos[BONE.spine1].copy(pos[BONE.pelvis]).add(this.local(this.vA, -0.03, 0.11, 0).applyQuaternion(dP));
    rot[BONE.spine1].copy(d1).multiply(this.R0);
    const d2 = this.torsoDelta(inp, 1, this.qChest);
    this.qD.setFromAxisAngle(Z, inp.breath * 0.012);
    d2.multiply(this.qD);
    pos[BONE.spine2].copy(pos[BONE.spine1]).add(this.local(this.vA, -0.005, 0.17, 0).applyQuaternion(d1));
    rot[BONE.spine2].copy(d2).multiply(this.R0);
    // C7 (base do pescoço)
    this.c7.copy(pos[BONE.spine2]).add(this.local(this.vA, 0.005, dims.spine - 0.28, 0).applyQuaternion(d2));
    // ------------------------------------------------ cabeça e pescoço
    this.e.set(inp.headRoll, inp.headYaw, -inp.headPitch);
    const qH = this.qHead.setFromEuler(this.e);
    const dN = this.qN.copy(d2).slerp(qH, 0.5);
    pos[BONE.neck].copy(this.c7);
    rot[BONE.neck].copy(dN).multiply(this.R0);
    const neckVec = this.vA.copy(this.skullRest).sub(this.restC7).applyQuaternion(dN);
    pos[BONE.head].copy(this.c7).add(neckVec).add(inp.headOffset);
    rot[BONE.head].copy(qH);

    // ------------------------------------------------ braços
    const wheel = this.mB.makeRotationX(inp.steeringAngle).premultiply(a.steeringBasis);
    const axis = this.vG.setFromMatrixColumn(a.steeringBasis, 0).normalize(); // eixo da coluna, para o piloto
    const R = a.steeringRadius;
    const h = this.handInput;
    h.rt = dims.rimTube;
    h.R = R;
    h.compRest = inp.compRest;
    h.compPress = inp.compPress;
    for (let k = 0; k < 2; k++) {
      const arm = ARMS[k];
      const side = k === 0 ? -1 : 1;
      // ponto do aro onde a mão agarra: a direção da âncora no plano do volante, ao raio do aro
      // (o +Z do volante é a esquerda do piloto: subir é rodar para +Y)
      const g = this.vB.copy(a.grips[k]);
      g.x = 0;
      g.setLength(R);
      const ga = k === 0 ? -this.p.gripAngle : this.p.gripAngle;
      g.applyAxisAngle(X, ga);
      const P = this.gripPoint[k].copy(g).applyMatrix4(wheel).add(a.steeringHub);
      const radial = this.vC.copy(P).sub(a.steeringHub);
      radial.addScaledVector(axis, -radial.dot(axis)).normalize();
      this.rimTangent[k].crossVectors(axis, radial).normalize();
      const gam = Number.isNaN(inp.handRoll[k]) ? this.restRoll[k] : inp.handRoll[k];
      const psi = Number.isNaN(inp.handYaw[k]) ? this.restYaw[k] : inp.handYaw[k];
      const qRim = this.handBasis(radial, axis, gam, this.qInv);
      const qHand = rot[arm.hand].copy(qRim).multiply(this.qYaw.setFromAxisAngle(Y, psi));
      // pulso: o centro do punho fica no centro do tubo do aro
      const W = pos[arm.hand].copy(P).sub(this.vA.copy(dims.fist).applyQuaternion(qHand));
      // osso "dedos" antigo: segue a mão (fica para peças rígidas)
      rot[arm.fingers].copy(qHand);
      pos[arm.fingers].copy(W);

      // clavícula: segue o peito; o ombro avança e sobe quando a mão se afasta (e com a tensão)
      const sc = pos[arm.clav].copy(this.c7).add(this.local(this.vA, 0.1, -0.065, side * 0.025).applyQuaternion(d2));
      const c0 = this.local(this.vH, -0.065, 0.025, side * (dims.shoulderHalf - 0.025)).applyQuaternion(d2);
      const S = this.vI.addVectors(sc, c0);
      const reach = dims.upperArm + dims.forearm;
      const toW = this.vJ.subVectors(W, S);
      const dist = toW.length();
      const excess = Math.max(0, dist - reach * 0.9);
      toW.divideScalar(dist || 1);
      S.addScaledVector(toW, Math.min(0.06, excess * 0.9) + inp.protract[k]);
      S.y += inp.shrug[k] + inp.breath * 0.003;
      const c1 = S.sub(sc);
      const cLen = c0.length();
      c1.setLength(cLen);
      this.qD.setFromUnitVectors(this.vA.copy(c0).divideScalar(cLen), this.vK.copy(c1).divideScalar(cLen));
      rot[arm.clav].copy(this.qD).multiply(d2).multiply(this.R0);
      const shoulder = pos[arm.upper].copy(sc).add(c1);
      // cotovelo: dois segmentos; a direção do cotovelo roda à volta do eixo ombro → pulso
      // (φ > 0: para fora e para cima), a partir da direção de repouso do piloto
      this.elbowFrame(k, shoulder, W);
      const phi = inp.elbowPhi[k];
      const pole = this.pole[k].copy(this.e1[k]).multiplyScalar(Math.cos(phi)).addScaledVector(this.e2[k], Math.sin(phi));
      const E = twoBone(shoulder, W, dims.upperArm, dims.forearm, pole, pos[arm.fore]);
      const ud = this.vA.subVectors(E, shoulder);
      const fd = this.vK.subVectors(W, E);
      const hinge = this.vL.crossVectors(ud, fd).normalize();
      frameXZ(ud, hinge, rot[arm.upper]);
      fd.normalize();
      frameXZ(this.vA.copy(fd), hinge, rot[arm.fore]);
      // torção: o antebraço roda com as costas da mão
      pos[arm.twist].copy(E);
      const dorsal = this.vA.set(0, 1, 0).applyQuaternion(qHand);
      frameXY(this.vB.copy(fd), dorsal, rot[arm.twist]);
      // pulso: rotação da mão à volta do aro que alinharia a mão com o antebraço (+ extensão natural)
      const fr = fd.dot(radial);
      const fa = fd.dot(axis);
      this.gammaOpt[k] = Math.atan2(-fa, -fr) + this.wristExt;
      // desvio: no referencial do aro (sem a diagonal), a rotação à volta das costas que alinharia a mão
      const lr = this.vB.copy(fd).applyQuaternion(qRim.invert());
      this.yawOpt[k] = -Math.atan2(lr.z, lr.x);
      // ângulos do pulso no referencial da mão
      const lf = this.vB.copy(fd).applyQuaternion(this.qD.copy(qHand).invert());
      this.wristFlex[k] = Math.atan2(-lf.y, lf.x);
      this.wristDev[k] = Math.atan2(lf.z * side, lf.x);

      // dedos
      h.gamma = gam;
      h.psi = psi;
      h.pressure = inp.grip[k];
      h.open = inp.open[k];
      const hs = this.hands[k];
      hs.solve(h);
      for (let i = 0; i < 15; i++) {
        const b = fingerBone(k, (i / 3) | 0, i % 3);
        pos[b].copy(hs.pos[i]).applyQuaternion(qHand).add(W);
        rot[b].copy(qHand).multiply(hs.rot[i]);
      }
    }

    // ------------------------------------------------ pernas
    for (let k = 0; k < 2; k++) {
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
      const qF = rot[leg.foot].setFromRotationMatrix(this.mH.makeBasis(fx, fy, fz));
      const A = pos[leg.foot].copy(B).sub(this.vD.copy(dims.ball).applyQuaternion(qF));
      const H = pos[leg.thigh].copy(pos[BONE.pelvis]).add(this.local(this.vE, 0, 0, side * dims.hipHalf).applyQuaternion(dP));
      const K = twoBone(H, A, dims.thigh, dims.shin, this.kneePole[k], pos[leg.shin]);
      const hinge = this.vF.crossVectors(this.vH.subVectors(K, H), this.vI.subVectors(A, K)).normalize();
      frameXZ(this.vH, hinge, rot[leg.thigh]);
      frameXZ(this.vI, hinge, rot[leg.shin]);
    }
  }

  /** transformação de repouso de um osso (referencial do osso → kart) */
  restMatrix(i: number, out = new THREE.Matrix4()): THREE.Matrix4 {
    return out.compose(this.restPos[i], this.restRot[i], ONE);
  }
}

const _d = new THREE.Vector3();
const _pp = new THREE.Vector3();
/** cinemática inversa de dois segmentos: devolve o joelho/cotovelo em `out` (para o lado do `pole`) */
export function twoBone(S: THREE.Vector3, T: THREE.Vector3, L1: number, L2: number, pole: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const d = _d.subVectors(T, S);
  let len = d.length();
  d.divideScalar(len || 1);
  len = Math.min(Math.max(len, Math.abs(L1 - L2) + 1e-3), L1 + L2 - 1e-4);
  const along = (L1 * L1 - L2 * L2 + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, L1 * L1 - along * along));
  const pp = _pp.copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
  return out.copy(S).addScaledVector(d, along).addScaledVector(pp, h);
}

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
/** rotação com X ao longo de `x` e Z o mais perto possível de `z` */
function frameXZ(x: THREE.Vector3, z: THREE.Vector3, out: THREE.Quaternion): void {
  _x.copy(x).normalize();
  _y.crossVectors(z, _x).normalize();
  _z.crossVectors(_x, _y);
  out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}
