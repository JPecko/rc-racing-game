import * as THREE from 'three';

/**
 * Mão do piloto: medidas da mão (com a luva) e a cinemática dos dedos à volta
 * do aro do volante.
 *
 * Referencial da mão (o da mão direita; a esquerda é o espelho em z):
 * X = pulso → dedos, Y = costas da mão, Z = X × Y (ao longo do aro; o polegar
 * fica em −Z). O aro é um tubo de raio `rt` cujo centro, no ponto onde a mão
 * agarra, é o "centro do punho" C; como o aro é um círculo de raio R, o centro
 * do tubo afasta-se da reta à medida que |z| cresce (para o cubo do volante,
 * que no referencial da mão fica em (cos γ, −sin γ) — γ é a rotação da mão à
 * volta do aro).
 *
 * Cada dedo tem três falanges; cada falange é tangente ao círculo de raio
 * ρm = rt + raio do dedo × (1 − compressão), à volta do centro do tubo nesse z:
 * o dedo "embrulha" o aro sem o atravessar, qualquer que seja a espessura do
 * aro. A pressão do aperto diminui ρm (o tecido e a polpa comprimem-se contra o
 * aro); abrir os dedos (reajustes) endireita as articulações a partir daí.
 */

export interface FingerDef {
  /** articulação metacarpofalângica (nó do dedo), referencial da mão direita */
  knuckle: THREE.Vector3;
  /** comprimento das três falanges (m, com a luva) */
  lens: [number, number, number];
  /** raio do dedo com a luva (m) */
  r: number;
}

/** indicador, médio, anelar, mindinho (o indicador do lado do polegar, −Z) */
export const FINGERS: FingerDef[] = [
  { knuckle: new THREE.Vector3(0.088, 0.003, -0.0275), lens: [0.043, 0.026, 0.021], r: 0.0095 },
  { knuckle: new THREE.Vector3(0.092, 0.005, -0.0085), lens: [0.047, 0.03, 0.022], r: 0.0098 },
  { knuckle: new THREE.Vector3(0.089, 0.004, 0.0105), lens: [0.044, 0.028, 0.021], r: 0.0093 },
  { knuckle: new THREE.Vector3(0.081, 0.001, 0.0285), lens: [0.035, 0.022, 0.019], r: 0.0083 },
];

/** polegar: base (trapézio-metacárpica), metacarpo-falângica, interfalângica e ponta, deitado ao longo do aro */
export const THUMB = {
  joints: [new THREE.Vector3(0.014, -0.01, -0.025), new THREE.Vector3(0.047, -0.013, -0.046), new THREE.Vector3(0.063, -0.01, -0.067), new THREE.Vector3(0.068, -0.014, -0.091)],
  r: [0.0135, 0.0115, 0.0098],
};

/** metade da espessura da palma por cima do aro (m): o centro do punho fica a esta distância + rt por baixo das costas */
export const PALM_HALF = 0.0135;
/** x do centro do punho (m, ao longo da mão) */
export const FIST_X = 0.076;

/** centro do punho (o centro do tubo do aro no referencial da mão) para um tubo de raio rt */
export function fistCentre(rt: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(FIST_X, -(PALM_HALF + rt), 0);
}

/**
 * Centro do tubo do aro à altura z da mão (referencial da mão): o tubo passa pelo
 * centro do punho, inclinado de ψ (z → x: −tan ψ), e curva para o cubo do volante
 * (direção (cos γ, −sin γ) no plano da mão) pela flecha do círculo de raio R.
 */
export function rimCentreAt(rt: number, R: number, gamma: number, psi: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  fistCentre(rt, out);
  const s = Math.min(Math.abs(z / Math.cos(psi)), R * 0.95);
  const sag = R - Math.sqrt(R * R - s * s);
  return out.set(out.x - z * Math.tan(psi) + sag * Math.cos(gamma) * Math.cos(psi), out.y - sag * Math.sin(gamma), z);
}

/** distância (m) de um ponto do plano da mão à superfície do tubo (dx, dy a partir do centro do tubo nesse z), com a mão de lado ψ */
export function rimGap(dx: number, dy: number, rt: number, psi: number): number {
  return Math.hypot(dx * Math.cos(psi), dy) - rt;
}

/** limites das articulações dos dedos (rad, relativos à falange anterior; flexão < 0) */
export const FINGER_LIMITS: [number, number][] = [
  [-1.65, 0.25],
  [-1.9, 0.02],
  [-1.35, 0.02],
];
/** rotação máxima da pontaria do polegar (rad) */
const THUMB_AIM_MAX = 1.1;

/** o que a mão recebe a cada frame */
export interface HandInput {
  /** raio do tubo do aro (m) e raio do aro (m, ao centro do tubo) */
  rt: number;
  R: number;
  /** rotação da mão à volta do aro (rad) e na diagonal (rad, à volta de Y: o aro atravessa a palma de lado) */
  gamma: number;
  psi: number;
  /** 0..1, aperto (comprime e fecha os dedos) */
  pressure: number;
  /** 0..1 por dedo (polegar, indicador, médio, anelar, mindinho): a abrir para um reajuste */
  open: ArrayLike<number>;
  /** compressão do dedo contra o aro em repouso e a mais com o aperto (fração do raio do dedo) */
  compRest: number;
  compPress: number;
}

const _d = new THREE.Vector2();
const _a = new THREE.Vector2();
const _t = new THREE.Vector2();
const _c = new THREE.Vector2();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _ax = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qf = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);

const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Cinemática dos dedos de uma mão, no referencial da mão: 15 ossos (polegar,
 * indicador, médio, anelar, mindinho × 3 falanges). `mirror` = −1 na mão
 * esquerda (z trocado). Sem alocações por frame.
 */
export class HandSolver {
  /** posição (início da falange) e rotação de cada osso, referencial da mão */
  readonly pos: THREE.Vector3[] = [];
  readonly rot: THREE.Quaternion[] = [];
  /** ponta de cada dedo (para a depuração) */
  readonly tips: THREE.Vector3[] = [];
  /** ângulos relativos das articulações dos 4 dedos (para a depuração dos limites) */
  readonly rel = new Float32Array(12);
  /** quanto cada articulação está no limite (0..1) */
  readonly atLimit = new Float32Array(15);
  private readonly thumbRest: THREE.Vector3[];
  private readonly thumbRestRot: THREE.Quaternion[] = [];
  private readonly thumbAxis = new THREE.Vector3();
  private readonly C = new THREE.Vector3();
  private readonly flex = new Float32Array(3);

  constructor(private readonly mirror: number) {
    for (let i = 0; i < 15; i++) {
      this.pos.push(new THREE.Vector3());
      this.rot.push(new THREE.Quaternion());
    }
    for (let i = 0; i < 5; i++) this.tips.push(new THREE.Vector3());
    this.thumbRest = THUMB.joints.map((p) => p.clone().setZ(p.z * mirror));
    for (let s = 0; s < 3; s++) {
      const dir = _v.subVectors(this.thumbRest[s + 1], this.thumbRest[s]).normalize();
      this.thumbRestRot.push(frameXY(dir, Y, new THREE.Quaternion()));
    }
    // eixo de flexão do polegar: dobra a ponta para −Y (contra o aro), nos dois lados
    _v.subVectors(this.thumbRest[1], this.thumbRest[0]).normalize();
    this.thumbAxis.crossVectors(_v, Y).normalize();
  }

  /** centro do tubo do aro em z (referencial da mão) */
  rimCentre(h: HandInput, z: number, out: THREE.Vector3): THREE.Vector3 {
    return rimCentreAt(h.rt, h.R, h.gamma, h.psi, z, out);
  }

  solve(h: HandInput): void {
    const m = this.mirror;
    // ------------------------------------------------ quatro dedos
    for (let f = 0; f < 4; f++) {
      const fd = FINGERS[f];
      const z = fd.knuckle.z * m;
      this.rimCentre(h, z, this.C);
      _c.set(this.C.x, this.C.y);
      const comp = h.compRest + h.compPress * h.pressure;
      const rho = h.rt + fd.r * (1 - comp);
      // com a mão de lado (ψ), o tubo corta o plano do dedo numa elipse mais comprida em x:
      // a tangente calcula-se no espaço em que essa elipse é um círculo (x × sx)
      const sx = rho / (h.rt / Math.cos(h.psi) + fd.r * (1 - comp));
      const open = h.open[f + 1];
      _a.set(fd.knuckle.x, fd.knuckle.y);
      let prev = 0;
      let cum = 0;
      for (let s = 0; s < 3; s++) {
        // direção tangente (no sentido dos ponteiros) ao círculo de raio rho a partir do ponto atual
        _d.subVectors(_a, _c);
        _d.x *= sx;
        const dA = _d.length();
        let ang: number;
        if (dA <= rho + 1e-4) ang = Math.atan2(-_d.x / sx, _d.y);
        else {
          const phiT = Math.atan2(_d.y, _d.x) - Math.acos(rho / dA);
          _t.set(_c.x + (rho * Math.cos(phiT)) / sx, _c.y + rho * Math.sin(phiT)).sub(_a);
          ang = Math.atan2(_t.y, _t.x);
        }
        const lim = FINGER_LIMITS[s];
        let rel = wrapPi(ang - prev);
        const clamped = Math.min(lim[1], Math.max(lim[0], rel));
        // perto do limite de flexão (para a depuração): 1 no limite
        this.atLimit[3 + f * 3 + s] = rel !== clamped ? 1 : Math.max(0, 1 - (clamped - lim[0]) / (lim[1] - lim[0]) / 0.08);
        rel = clamped * (1 - open) + (s === 0 ? 0.12 : 0) * open;
        this.rel[f * 3 + s] = rel;
        cum += rel;
        ang = cum;
        const i = 3 + f * 3 + s;
        this.pos[i].set(_a.x, _a.y, z);
        this.rot[i].setFromAxisAngle(_ax.set(0, 0, 1), ang);
        _a.x += fd.lens[s] * Math.cos(ang);
        _a.y += fd.lens[s] * Math.sin(ang);
        // a falange seguinte começa no fim desta (cinemática direta: os comprimentos não mudam)
        prev = ang;
      }
      this.tips[f + 1].set(_a.x, _a.y, z);
    }

    // ------------------------------------------------ polegar: deitado ao longo do aro; a ponta segue a curva do aro
    const T = this.thumbRest;
    const tip = T[3];
    this.rimCentre(h, tip.z, this.C);
    // alvo da ponta: à superfície do aro, do lado em que o polegar está
    _v.subVectors(tip, this.C).setZ(0).normalize();
    const rTip = THUMB.r[2] * (1 - h.compRest - h.compPress * h.pressure);
    _w.copy(this.C).addScaledVector(_v, h.rt + rTip);
    // pontaria em T1: a rotação mais curta que leva a ponta ao alvo (o aro curva para o cubo,
    // no plano do volante), limitada; a pressão dobra depois a ponta contra o aro
    _v.subVectors(tip, T[1]).normalize();
    _w.sub(T[1]).normalize();
    _q.setFromUnitVectors(_v, _w);
    const ang = 2 * Math.acos(Math.min(1, Math.abs(_q.w)));
    if (ang > THUMB_AIM_MAX) _q.slerp(_qi, 1 - THUMB_AIM_MAX / ang);
    const open = h.open[0];
    // a abrir: a pontaria desfaz-se e o polegar levanta (à volta do eixo de flexão)
    if (open > 0) _q.slerp(_qi, Math.min(1, open * 1.5));
    const ax = this.thumbAxis;
    const flex = this.flex;
    flex[0] = 0.02 * h.pressure * (1 - open);
    flex[1] = -0.05 * h.pressure * (1 - open) + 0.3 * open;
    flex[2] = -0.12 * h.pressure * (1 - open) + 0.25 * open;
    this.pos[0].copy(T[0]);
    let cumT = 0;
    for (let s = 0; s < 3; s++) {
      cumT += flex[s];
      _qf.setFromAxisAngle(ax, cumT);
      if (s > 0) _qf.premultiply(_q);
      this.rot[s].copy(_qf).multiply(this.thumbRestRot[s]);
      const next = s < 2 ? this.pos[s + 1] : this.tips[0];
      next.subVectors(T[s + 1], T[s]).applyQuaternion(_qf).add(this.pos[s]);
    }
  }
}

const _t3 = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _mm = new THREE.Matrix4();
/** rotação com X ao longo de `x` e Y o mais perto possível de `y` */
export function frameXY(x: THREE.Vector3, y: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  _z.crossVectors(x, y).normalize();
  _y.crossVectors(_z, x).normalize();
  return out.setFromRotationMatrix(_mm.makeBasis(_t3.copy(x).normalize(), _y, _z));
}
