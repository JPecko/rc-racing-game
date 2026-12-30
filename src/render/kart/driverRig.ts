import * as THREE from 'three';
import { createPartsMaterial } from '../car/materials';
import { buildDriverGeometry } from './driver/body';
import { createGearMaterial, createHelmetMaterial, createSuitMaterial, createVisorMaterial } from './driver/materials';
import { type Persona, makePersona } from './driver/persona';
import { BONE, BONE_COUNT, DriverPose, type PoseInput } from './driver/pose';
import { mulberry32 } from '../textures';
import type { DriverFrame, DriverRig, DriverRigOptions, KartAnchors } from './rig';

const G = 9.81;
/** câmara de bordo: fração da rotação da cabeça que a câmara segue, e máximo (rad) — os olhos já rodam no capacete */
const CAM_YAW = 0.8;
const CAM_YAW_MAX = 0.4;

/** mola-amortecedor de 2.ª ordem (frequência própria ω em rad/s, amortecimento ζ) */
class Spring {
  x = 0;
  v = 0;
  constructor(
    public w: number,
    public z: number,
  ) {}
  step(target: number, dt: number): number {
    if (dt <= 0) return this.x;
    const n = Math.ceil(dt / 0.008);
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = this.w * this.w * (target - this.x) - 2 * this.z * this.w * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/**
 * Piloto v2: corpo com esqueleto (fato contínuo, sem juntas à vista), luvas a
 * agarrar o aro, botas nos pedais e capacete com verniz e viseira, animado por
 * cinemática inversa (braços ao volante, pernas aos pedais) e por molas:
 *
 *  - tronco: inclina-se para fora com a força lateral, para a frente a travar
 *    (e um pouco para trás a acelerar), roda com o volante; respira
 *  - cabeça: inclina-se para dentro da curva contra a força lateral, acena a
 *    travar, e **antecipa a curva** — roda para o vértice pela curvatura da
 *    pista à frente (`lookAhead`, com avanço pela sua derivada) antes de o
 *    volante virar
 *  - vibração (corretores, relva): sacudidelas pequenas e rápidas na malha,
 *    quase nada na câmara de bordo
 *  - tiques de cada piloto (persona.ts): olhadelas por cima do ombro parado ou
 *    em reta, esticar os dedos, cabeça de lado; o fantasma (sem acelerações)
 *    vive da pose: direção e velocidade da direção
 *
 * `headYaw`/`headRoll` (câmara de bordo) são a orientação filtrada da cabeça
 * sem as olhadelas nem a vibração: suaves e com limites curtos.
 */
export class KartDriverRig implements DriverRig {
  readonly root = new THREE.Group();
  headYaw = 0;
  headRoll = 0;
  /** triângulos e chamadas de desenho (para ?stats e testes) */
  readonly stats: { triangles: number; drawCalls: number };

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly persona: Persona;
  private readonly pose: DriverPose;
  private readonly bones: THREE.Bone[] = [];
  private readonly head = new THREE.Group();
  private readonly headRestInv = new THREE.Matrix4();
  private readonly rnd: () => number;

  // molas
  private readonly sTorsoRoll: Spring;
  private readonly sTorsoPitch: Spring;
  private readonly sChestYaw = new Spring(7, 0.85);
  private readonly sHeadYaw: Spring;
  private readonly sHeadRoll = new Spring(6, 0.85);
  private readonly sHeadPitch = new Spring(7.5, 0.55);
  private readonly sGlance = new Spring(5.5, 0.9);
  private readonly sFinger = [new Spring(16, 0.7), new Spring(16, 0.7)];
  private readonly sCamRoll = new Spring(5, 1);
  // estado
  private t = 0;
  private breathPhase = 0;
  private lastLook = 0;
  private dLook = 0;
  private lastSteer = 0;
  private steerRate = 0;
  private glanceTimer: number;
  private glanceHold = 0;
  private glanceTarget = 0;
  private fingerTimer: number;
  private fingerHold = 0;
  private fingerHand = 0;
  private readonly inp: PoseInput = {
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
  private readonly phases: number[];

  constructor(o: DriverRigOptions) {
    const p = (this.persona = makePersona(o.variant, o.color));
    this.rnd = mulberry32(p.seed ^ 0x9e3779b9);
    this.phases = Array.from({ length: 8 }, () => this.rnd() * Math.PI * 2);
    this.glanceTimer = p.glanceEvery * (0.4 + this.rnd());
    this.fingerTimer = p.fingerEvery * (0.4 + this.rnd());
    this.sTorsoRoll = new Spring(p.torsoFreq, p.torsoDamp);
    this.sTorsoPitch = new Spring(p.torsoFreq * 0.9, p.torsoDamp);
    this.sHeadYaw = new Spring(p.headSpeed, 0.95);

    this.pose = new DriverPose(o.anchors, p);
    const geo = buildDriverGeometry(this.pose, p, o.anchors);
    this.geometries.push(geo.suit, geo.gear, geo.shell, geo.visor, geo.trim);

    // esqueleto: os ossos não estão na cena; a matrixWorld de cada um é a pose no referencial do kart
    const inverses: THREE.Matrix4[] = [];
    for (let i = 0; i < BONE_COUNT; i++) {
      const b = new THREE.Bone();
      b.matrixAutoUpdate = false;
      this.bones.push(b);
      inverses.push(this.pose.restMatrix(i).invert());
    }
    const skeleton = new THREE.Skeleton(this.bones, inverses);
    const suit = o.keep(createSuitMaterial(o.color, o.ghost), { colored: true });
    const gear = o.keep(createGearMaterial(), { reflective: true });
    const skinned = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const s = new THREE.SkinnedMesh(g, m);
      s.bindMode = THREE.DetachedBindMode;
      s.bind(skeleton, new THREE.Matrix4());
      s.frustumCulled = false; // ossos fora da cena; o piloto é pequeno
      this.root.add(s);
      return s;
    };
    skinned(geo.suit, suit);
    skinned(geo.gear, gear);

    // capacete: segue o osso da cabeça (matriz escrita à mão)
    this.head.matrixAutoUpdate = false;
    this.headRestInv.copy(inverses[BONE.head]);
    this.root.add(this.head);
    const shell = o.keep(createHelmetMaterial(o.color, o.ghost, p.design), { reflective: true, colored: true });
    const visor = o.keep(createVisorMaterial(p.visor, o.ghost), { reflective: true });
    const trim = o.keep(createPartsMaterial(), { reflective: true });
    this.head.add(new THREE.Mesh(geo.shell, shell), new THREE.Mesh(geo.trim, trim));
    const v = new THREE.Mesh(geo.visor, visor);
    v.renderOrder = 2;
    this.head.add(v);

    const tri = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.attributes.position.count) / 3;
    this.stats = { triangles: this.geometries.reduce((s, g) => s + tri(g), 0), drawCalls: 5 };
    this.update({ dt: 0, steer: 0, steeringAngle: 0, throttle: 0, brake: 0, speed: 0, accelLong: 0, accelLat: 0, yawRate: 0, bodyPitch: 0, bodyRoll: 0, vibration: 0, lookAhead: 0, ghost: o.ghost, rpm: 0, steeringRate: 0, steeringTorque: 0, frontSlip: 0, rearSlip: 0, surfaceRough: 0, impact: 0, chassisTwist: 0 }, o.anchors);
  }

  setOnboard(on: boolean): void {
    this.head.visible = !on;
  }

  /** ruído de banda estreita (soma de senos com fases do piloto), −1..1 */
  private noise(f: number, k: number): number {
    const ph = this.phases;
    return (Math.sin(this.t * f * 6.2832 + ph[k % 8]) * 0.6 + Math.sin(this.t * f * 1.73 * 6.2832 + ph[(k + 3) % 8]) * 0.4);
  }

  update(f: DriverFrame, a: KartAnchors): void {
    const p = this.persona;
    const dt = Math.min(0.1, f.dt);
    this.t += dt;
    const inp = this.inp;

    // ------------------------------------------------ o que o piloto sente
    if (dt > 0) {
      this.steerRate += ((f.steer - this.lastSteer) / dt - this.steerRate) * (1 - Math.exp(-dt / 0.12));
    }
    this.lastSteer = f.steer;
    let lat: number;
    let long: number;
    let look: number;
    const ghost = f.ghost;
    if (ghost) {
      // fantasma: sem física, só a pose (a direção dá a curva e a força lateral)
      lat = clamp(f.steer / 0.2, -1.3, 1.3) * 1.4 * G;
      long = 0;
      look = f.steer * 1.8 + this.steerRate * 0.25;
    } else {
      lat = clamp(f.accelLat, -26, 26);
      long = clamp(f.accelLong, -20, 15);
      if (dt > 0) this.dLook += ((f.lookAhead - this.lastLook) / dt - this.dLook) * (1 - Math.exp(-dt / 0.2));
      this.lastLook = f.lookAhead;
      look = f.lookAhead + clamp(this.dLook, -3, 3) * p.leadTime;
    }
    const speed = f.speed;
    const moving = ghost || speed > 0.5;
    const vib = f.vibration;

    // ------------------------------------------------ tronco
    const torsoRoll = this.sTorsoRoll.step(clamp(0.045 * p.sway * (lat / G), -0.11, 0.11), dt);
    const torsoPitch = this.sTorsoPitch.step(clamp(-0.042 * (long / G), -0.02, 0.085), dt);
    const chestYaw = this.sChestYaw.step(0.075 * f.steeringAngle, dt);

    // ------------------------------------------------ cabeça (para a câmara: sem olhadelas nem vibração)
    const yawTarget = clamp(p.headLead * look + 0.28 * f.steer, -0.62, 0.62);
    const headYaw = this.sHeadYaw.step(yawTarget, dt);
    const rollTarget = clamp(-0.085 * p.headRollGain * (lat / G) + p.headTilt, -0.17, 0.17);
    const headRoll = this.sHeadRoll.step(rollTarget, dt);
    const headPitch = this.sHeadPitch.step(clamp(-0.05 * (long / G), -0.04, 0.09), dt);

    // respiração (mais rápida com o esforço) e micro-movimentos
    const effort = Math.min(1, Math.abs(lat) / G / 2 + speed / 35);
    this.breathPhase += dt * 6.2832 * (0.22 + 0.2 * effort);
    const breath = Math.sin(this.breathPhase);
    const idle = moving ? 0.35 : 1;
    const microYaw = 0.025 * idle * this.noise(0.11, 0) + 0.01 * this.noise(0.37, 1);
    const microRoll = 0.012 * idle * this.noise(0.09, 2);

    // vibração: rápida e pequena; vento a alta velocidade
    const n1 = this.noise(13.1, 3);
    const n2 = this.noise(9.7, 4);
    const n3 = this.noise(16.3, 5);
    const wind = 0.005 * Math.min(1, (speed / 30) ** 2);

    // ------------------------------------------------ tiques: olhadelas e dedos
    const straight = ghost ? Math.abs(f.steer) < 0.03 && Math.abs(this.steerRate) < 0.05 : speed > 8 && Math.abs(look) < 0.06 && Math.abs(f.steer) < 0.04;
    const still = !ghost && speed < 0.5;
    const calm = straight || still;
    this.glanceTimer -= dt;
    if (this.glanceHold > 0) {
      this.glanceHold -= dt;
      if (!calm) this.glanceHold = Math.min(this.glanceHold, 0.05);
      if (this.glanceHold <= 0) this.glanceTarget = 0;
    } else if (this.glanceTimer <= 0) {
      if (calm) {
        const dir = this.rnd() < 0.5 ? -1 : 1;
        this.glanceTarget = dir * (still ? 0.75 + 0.3 * this.rnd() : 0.3 + 0.12 * this.rnd());
        this.glanceHold = still ? 0.9 + 0.7 * this.rnd() : 0.35 + 0.2 * this.rnd();
      }
      this.glanceTimer = p.glanceEvery * (still ? 1 : 2.2) * (0.6 + 0.8 * this.rnd());
    }
    const glance = this.sGlance.step(this.glanceTarget, dt);
    this.fingerTimer -= dt;
    if (this.fingerHold > 0) this.fingerHold -= dt;
    else if (this.fingerTimer <= 0) {
      if (calm) {
        this.fingerHand = this.rnd() < 0.5 ? 0 : 1;
        this.fingerHold = 0.25 + 0.3 * this.rnd();
      }
      this.fingerTimer = p.fingerEvery * (0.6 + 0.8 * this.rnd());
    }
    for (const k of [0, 1]) {
      const open = this.fingerHold > 0 && this.fingerHand === k ? 0.42 : 0;
      // a apertar o volante na curva: os dedos fecham um pouco
      inp.fingerOpen[k] = this.sFinger[k].step(open - 0.04 * Math.min(1, Math.abs(lat) / (2 * G)), dt);
    }

    // ------------------------------------------------ pose
    inp.steeringAngle = f.steeringAngle;
    inp.torsoRoll = torsoRoll + 0.004 * vib * n2;
    inp.torsoPitch = torsoPitch + 0.006 * vib * n1 + breath * 0.004;
    inp.chestYaw = chestYaw;
    inp.breath = breath;
    inp.bounce = 0.0035 * vib * n1;
    inp.headYaw = headYaw + glance + microYaw + wind * this.noise(6.5, 6);
    inp.headRoll = headRoll + microRoll + 0.008 * vib * n3;
    inp.headPitch = headPitch + 0.012 * vib * n2 + 0.006 * breath * idle;
    const shr = 0.003 * (breath + 1) * 0.5;
    inp.shrug[0] = shr;
    inp.shrug[1] = shr;
    this.pose.solve(inp, a);

    // câmara de bordo: suave, sem tiques; a vibração entra quase nada
    this.headYaw = clamp((headYaw + microYaw * 0.3) * CAM_YAW, -CAM_YAW_MAX, CAM_YAW_MAX);
    this.headRoll = clamp(this.sCamRoll.step(headRoll + 0.0015 * vib * n3, dt), -0.14, 0.14);

    // ------------------------------------------------ ossos e capacete
    const { pos, rot } = this.pose;
    const one = this.one;
    for (let i = 0; i < BONE_COUNT; i++) {
      const b = this.bones[i];
      b.matrixWorld.compose(pos[i], rot[i], one);
    }
    this.head.matrix.multiplyMatrices(this.bones[BONE.head].matrixWorld, this.headRestInv);
    this.head.matrixWorldNeedsUpdate = true;
  }

  private readonly one = new THREE.Vector3(1, 1, 1);

  dispose(): void {
    this.geometries.forEach((g) => g.dispose());
  }
}
