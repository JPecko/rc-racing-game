import * as THREE from 'three';
import { createPartsMaterial } from '../car/materials';
import { buildDriverGeometry } from './driver/body';
import { DebugLines, heat } from './driver/debug';
import { type GloveUniforms, createGloveMaterial } from './driver/gloveMaterial';
import { Layer, Noise, Spring } from './driver/layers';
import { createGearMaterial, createHelmetMaterial, createSuitMaterial, createVisorMaterial } from './driver/materials';
import { type Persona, makePersona } from './driver/persona';
import { ARMS, BONE, BONE_COUNT, DriverPose, type PoseInput, fingerBone, neutralInput } from './driver/pose';
import { mulberry32 } from '../textures';
import type { DriverFrame, DriverRig, DriverRigOptions, KartAnchors } from './rig';
import { cockpitDebug, tune } from './tuning';

const G = 9.81;
/** olho → centro do capacete (o mesmo que a câmara de bordo usa para pôr o capacete à volta do olho) */
const EYE_FROM_HELMET = new THREE.Vector3(0.03, 0.02, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** depuração: cores das barras dos sinais (vibração, pancada, rugosidade, deslize frente/trás, aperto E/D, contrabrecagem, tensão) */
const SIG_COLORS = [0xffffff, 0xff4040, 0xc08040, 0x40c0ff, 0x4060ff, 0x50ff90, 0x50ff90, 0xff40ff, 0xff5a3c];

// ---------------------------------------------------------------- parâmetros (painel ?tune)
// partilhados por todos os pilotos; cada piloto ainda varia pela persona
const T = {
  // tensão muscular: o que faz o piloto "apertar" (0..1)
  tLat: tune('piloto · tensão', 'por g lateral', 0.55, 0, 2),
  tLat0: tune('piloto · tensão', 'g lateral sem tensão', 0.35, 0, 2),
  tBrake: tune('piloto · tensão', 'travão', 0.55, 0, 2),
  tCounter: tune('piloto · tensão', 'contrabrecagem', 0.8, 0, 2),
  tTorque: tune('piloto · tensão', 'binário da direção', 0.45, 0, 2),
  tSlip: tune('piloto · tensão', 'deslize da frente', 0.35, 0, 2),
  tAsym: tune('piloto · tensão', 'assimetria (braço de dentro)', 0.35, 0, 1),
  // cabeça
  headIntensity: tune('piloto · cabeça', 'intensidade do movimento', 1, 0, 2),
  headLead: tune('piloto · cabeça', 'antecipação (× persona)', 1, 0, 2),
  headSteer: tune('piloto · cabeça', 'segue o volante (rad/rad)', 0.28, 0, 1),
  headYawMax: tune('piloto · cabeça', 'rotação máx. (rad)', 0.62, 0.1, 1.2),
  headSpeed: tune('piloto · cabeça', 'rapidez da rotação (× persona)', 1, 0.3, 3),
  headRollGain: tune('piloto · cabeça', 'inclinação por g (rad)', 0.085, 0, 0.3),
  headPitchGain: tune('piloto · cabeça', 'aceno por g (rad)', 0.05, 0, 0.2),
  // olhar (câmara de bordo)
  stab: tune('piloto · olhar', 'estabilização do chassis', 0.6, 0, 1),
  vor: tune('piloto · olhar', 'vibração que chega ao olho', 0.12, 0, 1),
  eyeYaw: tune('piloto · olhar', 'olho segue a cabeça (yaw)', 0.8, 0, 1.2),
  eyeYawMax: tune('piloto · olhar', 'yaw máx. (rad)', 0.4, 0, 1),
  eyeRollMax: tune('piloto · olhar', 'inclinação máx. (rad)', 0.14, 0, 0.4),
  eyePitch: tune('piloto · olhar', 'olhar para baixo em repouso (rad)', 0.155, -0.2, 0.5),
  eyeTrans: tune('piloto · olhar', 'olho segue o corpo (posição)', 0.6, 0, 1.5),
  eyeFreq: tune('piloto · olhar', 'filtro do olho (Hz)', 3.2, 0.5, 15),
  // ombros, cotovelos, pulsos
  shProt: tune('piloto · ombros', 'avanço com a tensão (m)', 0.018, 0, 0.06),
  shShrug: tune('piloto · ombros', 'encolher com a tensão (m)', 0.007, 0, 0.03),
  shLat: tune('piloto · ombros', 'assimetria por g (m)', 0.01, 0, 0.04),
  elSteer: tune('piloto · cotovelos', 'sobe/abre com o volante (rad/rad)', 0.55, 0, 1.5),
  elTension: tune('piloto · cotovelos', 'abre com a tensão (rad)', 0.3, 0, 1.2),
  wrCompliance: tune('piloto · pulsos', 'mão roda no aro (0..1)', 0.55, 0, 1),
  wrRange: tune('piloto · pulsos', 'rotação máx. no aro (rad)', 0.6, 0, 1.2),
  wrYawRange: tune('piloto · pulsos', 'diagonal máx. no aro (rad)', 0.2, 0, 0.8),
  wrExt: tune('piloto · pulsos', 'extensão natural (rad)', 0.18, -0.3, 0.6),
  wrTorque: tune('piloto · pulsos', 'flexão pelo binário (rad)', 0.07, 0, 0.3),
  // aperto e dedos
  gripRest: tune('piloto · aperto', 'em repouso', 0.3, 0, 1),
  gripTension: tune('piloto · aperto', 'pela tensão', 0.55, 0, 1.5),
  compRest: tune('piloto · aperto', 'compressão em repouso', 0.12, 0, 0.5),
  compPress: tune('piloto · aperto', 'compressão a apertar', 0.22, 0, 0.6),
  wrinkle: tune('piloto · aperto', 'rugas da luva', 1, 0, 2.5),
  regripEvery: tune('piloto · dedos', 'reajuste a cada (s)', 5, 0.5, 30),
  regripOpen: tune('piloto · dedos', 'abertura no reajuste', 0.38, 0, 1),
  regripHold: tune('piloto · dedos', 'duração do reajuste (s)', 0.28, 0.05, 1.5),
  regripCascade: tune('piloto · dedos', 'atraso entre dedos (s)', 0.045, 0, 0.2),
  fingerMicro: tune('piloto · dedos', 'micro-movimento', 0.035, 0, 0.2),
  // binário e piso
  fbJerk: tune('piloto · binário', 'reação à variação do binário', 0.05, 0, 0.3),
  fbScrub: tune('piloto · binário', 'tremor do deslize (rad)', 0.012, 0, 0.06),
  fbScrubHz: tune('piloto · binário', 'tremor do deslize (Hz)', 14, 4, 30),
  vibBody: tune('piloto · impactos', 'vibração do piso no corpo (m)', 0.0035, 0, 0.015),
  vibHead: tune('piloto · impactos', 'vibração do piso na cabeça (rad)', 0.012, 0, 0.05),
  engine: tune('piloto · impactos', 'motor no banco (m)', 0.0003, 0, 0.002),
  impactRegrip: tune('piloto · impactos', 'pancada → reajuste (limiar)', 0.55, 0, 1),
};

// camadas (mola-amortecedor por camada)
const L = {
  tension: new Layer('piloto · tensão', { freq: 1.6, damp: 1, gain: 1 }, 3),
  torso: new Layer('piloto · tronco', { freq: 1.4, damp: 0.55, gain: 0.045, gainMax: 0.2 }, 2),
  torsoPitchGain: tune('piloto · tronco', 'para a frente por g (rad)', 0.042, 0, 0.15),
  torsoYawGain: tune('piloto · tronco', 'roda com o volante (rad/rad)', 0.075, 0, 0.3),
  chest: new Layer('piloto · peito', { freq: 1.1, damp: 0.85, gain: 1 }, 1),
  headYaw: new Layer('piloto · cabeça (rotação)', { freq: 0.85, damp: 0.95, gain: 1 }, 1),
  headRoll: new Layer('piloto · cabeça (inclinação)', { freq: 0.95, damp: 0.85, gain: 1 }, 1),
  headPitch: new Layer('piloto · cabeça (aceno)', { freq: 1.2, damp: 0.55, gain: 1 }, 1),
  headTrans: new Layer('piloto · cabeça (posição)', { freq: 2.2, damp: 0.5, gain: 0.012, gainMax: 0.05 }, 3),
  headTransLong: tune('piloto · cabeça (posição)', 'para a frente por g (m)', 0.014, 0, 0.05),
  headTransKerb: tune('piloto · cabeça (posição)', 'vertical por pancada (m)', 0.006, 0, 0.03),
  eye: new Layer('piloto · olhar (filtro)', { freq: 3.2, damp: 0.9, gain: 1 }, 6),
  shoulders: new Layer('piloto · ombros', { freq: 2.5, damp: 0.7, gain: 1 }, 4),
  elbows: new Layer('piloto · cotovelos', { freq: 3, damp: 0.75, gain: 1 }, 2),
  wrists: new Layer('piloto · pulsos', { freq: 4, damp: 0.8, gain: 1 }, 4),
  grip: new Layer('piloto · aperto', { freq: 5, damp: 0.8, gain: 1 }, 2),
  fingers: new Layer('piloto · dedos', { freq: 9, damp: 0.65, gain: 1 }, 10),
  feedback: new Layer('piloto · binário', { freq: 7, damp: 0.35, gain: 1 }, 2),
  bounce: new Layer('piloto · impactos', { freq: 6, damp: 0.35, gain: 0.012, gainMax: 0.05 }, 1),
  glance: new Spring(),
};

/**
 * Piloto v3 (cockpit): corpo com esqueleto (fato contínuo), luvas de
 * competição com dedos de três falanges a embrulhar o aro, botas nos pedais e
 * capacete; animado por cinemática inversa e por **camadas de molas** ligadas
 * à física (driver/layers.ts; todos os parâmetros no painel `?tune`):
 *
 *  - **tensão muscular** (0..1): força lateral, travão, contrabrecagem, binário
 *    da direção e deslize da frente; o braço de dentro da curva aperta mais
 *  - **tronco**: inclina-se para fora com a força lateral, para a frente a
 *    travar; o peito roda com o volante; respira
 *  - **ombros**: avançam e encolhem com a tensão (braços "fincados"), com
 *    assimetria pela força lateral; a clavícula leva o ombro quando a mão se afasta
 *  - **cotovelos**: a direção do cotovelo sobe e abre do lado da mão que sobe
 *    com o volante e abre com a tensão; o resto é IK de dois segmentos
 *  - **pulsos**: a mão roda à volta do tubo do aro (sem escorregar nem se
 *    soltar: o centro do punho fica no aro) para o pulso ficar perto da
 *    extensão natural, dentro de um limite; o binário da direção flete-o
 *  - **aperto** e **dedos**: o aperto comprime e fecha os dedos à volta do aro
 *    (driver/hand.ts); reajustes em cascata (do mindinho ao indicador) em reta,
 *    parado ou depois de uma pancada grande; micro-movimentos de cada dedo
 *  - **binário**: a variação do binário de autoalinhamento empurra os
 *    cotovelos; o deslize da frente faz tremer as mãos/antebraços
 *  - **impactos**: corretores e saídas de pista dão um salto à bacia e à
 *    cabeça; a vibração do piso e do motor chega ao corpo
 *  - **cabeça**: inclina-se para dentro da curva, acena a travar, desloca-se com
 *    as forças (o pescoço cede), **antecipa a curva** (roda para o vértice pela
 *    curvatura da pista à frente) e **estabiliza o olhar**: contraria a atitude
 *    do chassis e quase não deixa passar a vibração para o olho (`eyePose`)
 *
 * `headYaw`/`headRoll` (câmara de bordo antiga) são a orientação filtrada do
 * olho, sem as olhadelas nem a vibração, com limites curtos.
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
  private readonly noise: Noise;
  private readonly glove: GloveUniforms;

  private readonly debug: DebugLines | null = null;

  // estado
  private t = 0;
  private breathPhase = 0;
  private enginePhase = 0;
  private lastLook = 0;
  private dLook = 0;
  private lastSteer = 0;
  private steerRate = 0;
  private lastTorque = 0;
  private glanceTimer: number;
  private glanceHold = 0;
  private glanceTarget = 0;
  private regripTimer: number;
  private regripT = -1;
  private regripHand = 0;
  private tension = 0;
  private readonly armTension = [0, 0];
  private latG = 0;
  private longG = 0;
  private readonly inp: PoseInput = neutralInput();
  // olho (referencial do chassis)
  private readonly eyeRest = new THREE.Vector3();
  private readonly skullToEye = new THREE.Vector3();
  private readonly eyePos = new THREE.Vector3();
  private readonly eyeQuat = new THREE.Quaternion();
  private readonly eyeEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vC = new THREE.Vector3();
  private readonly qA = new THREE.Quaternion();
  // histórico dos sinais (depuração)
  private readonly hist = new Float32Array(64 * 3);
  private histI = 0;
  private readonly sig = new Float32Array(9);

  constructor(o: DriverRigOptions) {
    const p = (this.persona = makePersona(o.variant, o.color));

    this.rnd = mulberry32(p.seed ^ 0x9e3779b9);
    this.noise = new Noise(this.rnd, 16);
    this.glanceTimer = p.glanceEvery * (0.4 + this.rnd());
    this.regripTimer = p.fingerEvery * (0.4 + this.rnd());

    this.pose = new DriverPose(o.anchors, p);
    const geo = buildDriverGeometry(this.pose, p, o.anchors);
    this.geometries.push(geo.suit, geo.gear, geo.glove, geo.shell, geo.visor, geo.trim);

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
    const gm = createGloveMaterial(o.ghost);
    const glove = o.keep(gm.material, { reflective: true });
    this.glove = gm.uniforms;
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
    skinned(geo.glove, glove);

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

    // olho: no capacete; o vetor da base do crânio até ele roda com a cabeça
    this.eyeRest.copy(o.anchors.helmetCentre).add(EYE_FROM_HELMET);
    this.skullToEye.copy(this.eyeRest).sub(this.pose.restPos[BONE.head]);
    this.eyePos.copy(this.eyeRest);

    if (cockpitDebug && !o.ghost) {
      this.debug = new DebugLines();
      this.root.add(this.debug.object);
    }

    const tri = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.attributes.position.count) / 3;
    this.stats = { triangles: this.geometries.reduce((s, g) => s + tri(g), 0), drawCalls: 6 };
    this.update({ dt: 0, steer: 0, steeringAngle: 0, throttle: 0, brake: 0, speed: 0, accelLong: 0, accelLat: 0, yawRate: 0, bodyPitch: 0, bodyRoll: 0, vibration: 0, lookAhead: 0, ghost: o.ghost, rpm: 0, steeringRate: 0, steeringTorque: 0, frontSlip: 0, rearSlip: 0, surfaceRough: 0, impact: 0, chassisTwist: 0 }, o.anchors);
  }

  setOnboard(on: boolean): void {
    this.head.visible = !on;
  }

  eyePose(out: THREE.Matrix4): boolean {
    out.compose(this.eyePos, this.eyeQuat, ONE);
    return true;
  }

  update(f: DriverFrame, a: KartAnchors): void {
    const p = this.persona;
    const dt = Math.min(0.1, f.dt);
    this.t += dt;
    const inp = this.inp;
    const nz = this.noise;
    const t = this.t;

    // ------------------------------------------------ o que o piloto sente
    if (dt > 0) this.steerRate += ((f.steer - this.lastSteer) / dt - this.steerRate) * (1 - Math.exp(-dt / 0.12));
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
    this.latG = lat / G;
    this.longG = long / G;
    const speed = f.speed;
    const moving = ghost || speed > 0.5;
    const vib = f.vibration;
    const torque = ghost ? 0 : f.steeringTorque;
    const dTorque = dt > 0 ? (torque - this.lastTorque) / dt : 0;
    this.lastTorque = torque;

    // ------------------------------------------------ tensão muscular
    const latG = Math.abs(this.latG);
    let counter = 0;
    if (!ghost && f.rearSlip > 1 && Math.abs(f.steer) > 0.02 && Math.sign(f.steer) !== Math.sign(f.yawRate)) counter = clamp((f.rearSlip - 1) * 2, 0, 1);
    const tRaw = clamp(T.tLat.value * Math.max(0, latG - T.tLat0.value) + T.tBrake.value * (ghost ? 0 : f.brake) + T.tCounter.value * counter + T.tTorque.value * Math.abs(torque) + T.tSlip.value * Math.max(0, f.frontSlip - 1), 0, 1);
    this.tension = clamp(L.tension.step(0, tRaw, dt), 0, 1.2);
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? -1 : 1;
      // o braço de dentro da curva (lat > 0: curva à esquerda → braço esquerdo) aperta mais
      const asym = 1 + T.tAsym.value * -side * Math.sign(this.latG) * Math.min(1, latG);
      this.armTension[k] = clamp(L.tension.step(1 + k, this.tension * asym, dt), 0, 1.3);
    }
    const tension = this.tension;

    // ------------------------------------------------ tronco
    const fm = p.torsoFreq / 8.75;
    const torsoRoll = clamp(L.torso.step(0, p.sway * this.latG, dt, fm), -0.11, 0.11);
    const torsoPitch = clamp(L.torso.follow(1, clamp(-L.torsoPitchGain.value * this.longG, -0.02, 0.085), dt, fm * 0.9), -0.03, 0.1);
    const chestYaw = L.chest.step(0, L.torsoYawGain.value * f.steeringAngle, dt);

    // ------------------------------------------------ cabeça (sem olhadelas nem vibração)
    const I = T.headIntensity.value;
    const yawTarget = clamp(I * (T.headLead.value * p.headLead * look + T.headSteer.value * f.steer), -T.headYawMax.value, T.headYawMax.value);
    const headYaw = L.headYaw.follow(0, yawTarget, dt, (p.headSpeed / 5.2) * T.headSpeed.value);
    const headRoll = L.headRoll.follow(0, clamp(I * (-T.headRollGain.value * p.headRollGain * this.latG + p.headTilt), -0.17, 0.17), dt);
    const headPitch = L.headPitch.follow(0, clamp(I * -T.headPitchGain.value * this.longG, -0.04, 0.09), dt);
    // o pescoço cede: a cabeça vai para fora na curva, para a frente a travar; salta nos corretores
    const hx = L.headTrans.follow(0, I * clamp(-L.headTransLong.value * this.longG, -0.02, 0.025), dt);
    const hy = L.headTrans.follow(1, ghost ? 0 : -L.headTransKerb.value * f.impact, dt);
    const hz = L.headTrans.step(2, I * clamp(this.latG, -2.5, 2.5), dt);
    // estabilização: a cabeça contraria a atitude do chassis (arfagem da física e rolamento da roda no ar)
    const stab = T.stab.value;
    const stabPitch = ghost ? 0 : -stab * f.bodyPitch;
    const stabRoll = ghost ? 0 : stab * f.chassisTwist;

    // respiração (mais rápida com o esforço) e micro-movimentos
    const effort = Math.min(1, latG / 2 + speed / 35 + tension * 0.5);
    this.breathPhase += dt * 6.2832 * (0.22 + 0.2 * effort);
    const breath = Math.sin(this.breathPhase);
    const idle = moving ? 0.35 : 1;
    const microYaw = 0.025 * idle * nz.at(t, 0.11, 0) + 0.01 * nz.at(t, 0.37, 1);
    const microRoll = 0.012 * idle * nz.at(t, 0.09, 2);

    // vibração do piso (rápida e pequena), motor no banco, vento a alta velocidade
    const n1 = nz.at(t, 13.1, 3);
    const n2 = nz.at(t, 9.7, 4);
    const n3 = nz.at(t, 16.3, 5);
    const wind = 0.005 * Math.min(1, (speed / 30) ** 2);
    this.enginePhase = (this.enginePhase + dt * 6.2832 * (f.rpm / 60)) % 6.2832;
    const engine = moving ? T.engine.value * Math.min(1, f.rpm / 8000) * Math.sin(this.enginePhase) : 0;
    // pancadas: a bacia salta no banco
    const bounce = L.bounce.step(0, ghost ? 0 : f.impact, dt);

    // ------------------------------------------------ olhadelas (tiques)
    const straight = ghost ? Math.abs(f.steer) < 0.03 && Math.abs(this.steerRate) < 0.05 : speed > 8 && Math.abs(look) < 0.06 && Math.abs(f.steer) < 0.04;
    const still = !ghost && speed < 0.5;
    const calm = (straight || still) && tension < 0.15;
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
    const glance = L.glance.step(this.glanceTarget, dt, 0.88, 0.9);

    // ------------------------------------------------ ombros, cotovelos, pulsos, aperto, dedos
    // reajustes do aperto: em calma, de vez em quando; e depois de uma pancada forte (a mão "assenta")
    this.regripTimer -= dt;
    if (this.regripT < 0) {
      const bump = !ghost && f.impact > T.impactRegrip.value;
      if ((this.regripTimer <= 0 && calm) || bump) {
        this.regripT = 0;
        this.regripHand = bump ? (this.rnd() < 0.5 ? 0 : 1) : this.rnd() < 0.5 ? 0 : 1;
        this.regripTimer = T.regripEvery.value * (0.6 + 0.8 * this.rnd()) * (p.fingerEvery / 5.5);
      } else if (this.regripTimer <= 0) this.regripTimer = 0.5;
    } else {
      this.regripT += dt;
      if (this.regripT > T.regripHold.value + 5 * T.regripCascade.value + 0.1) this.regripT = -1;
    }
    const fbScrub = T.fbScrub.value * clamp(f.frontSlip - 0.85, 0, 1) * Math.min(1, speed / 10);
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? -1 : 1;
      const at = this.armTension[k];
      // ombros: fincados com a tensão; o de fora da curva vai um pouco mais à frente
      const prot = L.shoulders.follow(k, T.shProt.value * at + T.shLat.value * side * clamp(this.latG, -2, 2) * 0.5, dt);
      const shrug = L.shoulders.follow(2 + k, T.shShrug.value * at, dt);
      inp.protract[k] = prot;
      inp.shrug[k] = shrug + 0.003 * (breath + 1) * 0.5;
      // binário: a variação empurra os cotovelos; o deslize da frente faz tremer
      const fb = L.feedback.follow(k, clamp(dTorque * T.fbJerk.value * side, -0.25, 0.25) + fbScrub * nz.at(t, T.fbScrubHz.value, 6 + k) * 6, dt);
      // cotovelos: sobe e abre o do lado da mão que sobe com o volante, desce e encosta o
      // outro; abrem com a tensão (braços fincados) e com a variação do binário
      const phiT = clamp(T.elSteer.value * side * f.steeringAngle, -0.7, 0.9) + T.elTension.value * at + fb;
      inp.elbowPhi[k] = L.elbows.follow(k, phiT, dt);
      // pulso: a mão roda à volta do aro para o pulso ficar perto da extensão natural
      this.pose.wristExt = T.wrExt.value;
      const rest = this.pose.restRoll[k];
      const want = clamp(wrapPi(this.pose.gammaOpt[k] - rest) * T.wrCompliance.value, -T.wrRange.value, T.wrRange.value);
      const roll = rest + want + T.wrTorque.value * torque * side + fbScrub * nz.at(t, T.fbScrubHz.value * 1.3, 8 + k);
      inp.handRoll[k] = Number.isNaN(inp.handRoll[k]) || dt <= 0 ? roll : L.wrists.follow(k, roll, dt);
      if (dt <= 0) L.wrists.reset(k, roll);
      // e de lado (o aro atravessa a palma na diagonal) para tirar o desvio do pulso
      const restY = this.pose.restYaw[k];
      const yaw = restY + clamp(wrapPi(this.pose.yawOpt[k] - restY) * T.wrCompliance.value, -T.wrYawRange.value, T.wrYawRange.value);
      inp.handYaw[k] = Number.isNaN(inp.handYaw[k]) || dt <= 0 ? yaw : L.wrists.follow(2 + k, yaw, dt);
      if (dt <= 0) L.wrists.reset(2 + k, yaw);
      // aperto
      const g = L.grip.follow(k, clamp(T.gripRest.value + T.gripTension.value * at, 0, 1), dt);
      inp.grip[k] = clamp(g, 0, 1);
      // dedos: reajuste em cascata (mindinho → indicador → polegar) e micro-movimentos de cada um
      const open = inp.open[k];
      let openSum = 0;
      for (let fi = 0; fi < 5; fi++) {
        let target = 0;
        if (this.regripT >= 0 && this.regripHand === k) {
          const order = 4 - fi; // o mindinho primeiro
          const tt = this.regripT - order * T.regripCascade.value;
          if (tt > 0 && tt < T.regripHold.value) target = T.regripOpen.value * (fi === 0 ? 0.5 : 1) * Math.sin((tt / T.regripHold.value) * Math.PI);
        }
        target += T.fingerMicro.value * (0.5 + 0.5 * nz.at(t, 0.23 + fi * 0.07, fi + k * 5)) * (calm ? 1 : 0.3) * (1 - inp.grip[k]);
        const ch = fi < 5 ? (k * 5 + fi) % 10 : 0;
        open[fi] = clamp(L.fingers.follow(ch, target, dt), 0, 0.9);
        openSum += open[fi];
      }
      // rugas da luva: mais com a mão fechada e apertada
      const curl = clamp(0.35 + 0.9 * (inp.grip[k] - 0.3) - 1.4 * (openSum / 5), 0, 1);
      if (k === 0) this.glove.uCurl.value.x = curl;
      else this.glove.uCurl.value.y = curl;
    }
    this.glove.uWrinkle.value = T.wrinkle.value;
    inp.compRest = T.compRest.value;
    inp.compPress = T.compPress.value;

    // ------------------------------------------------ pose
    const vb = T.vibBody.value * vib;
    const vh = T.vibHead.value * vib;
    inp.steeringAngle = f.steeringAngle;
    inp.torsoRoll = torsoRoll + (vb / 0.0035) * 0.004 * n2;
    inp.torsoPitch = torsoPitch + (vb / 0.0035) * 0.006 * n1 + breath * 0.004;
    inp.chestYaw = chestYaw;
    inp.breath = breath;
    inp.bounce = vb * n1 + bounce + engine;
    inp.headYaw = headYaw + glance + microYaw + wind * nz.at(t, 6.5, 7);
    inp.headRoll = headRoll + microRoll + vh * 0.65 * n3 + stabRoll;
    inp.headPitch = headPitch + vh * n2 + 0.006 * breath * idle + stabPitch;
    inp.headOffset.set(hx, hy, hz);
    this.pose.solve(inp, a);

    // ------------------------------------------------ olho (câmara de bordo): suave, sem tiques; a vibração quase não passa
    const vor = T.vor.value;
    const eyeF = T.eyeFreq.value / 3.2;
    const yawE = clamp((headYaw + microYaw * 0.3) * T.eyeYaw.value, -T.eyeYawMax.value, T.eyeYawMax.value);
    const rollHead = headRoll + vor * vh * 0.65 * n3;
    const pitchHead = headPitch + vor * vh * n2;
    const eyeRoll = L.eye.follow(0, rollHead + stabRoll, dt, eyeF);
    const eyePitch = L.eye.follow(1, pitchHead + stabPitch, dt, eyeF);
    this.headYaw = yawE;
    // a câmara antiga vive no referencial do chão: sem a estabilização do chassis
    this.headRoll = clamp(eyeRoll - stabRoll, -T.eyeRollMax.value, T.eyeRollMax.value);
    this.eyeEuler.set(clamp(eyeRoll, -T.eyeRollMax.value - 0.05, T.eyeRollMax.value + 0.05), yawE, -(T.eyePitch.value + eyePitch));
    this.eyeQuat.setFromEuler(this.eyeEuler);
    // posição: a do olho na cabeça (sem a vibração: o filtro tira-a), escalada pela intensidade
    const pos = this.pose.pos;
    this.qA.setFromEuler(this.eyeEuler.set(rollHead, headYaw, -pitchHead));
    const eyeNow = this.vA.copy(this.skullToEye).applyQuaternion(this.qA).add(pos[BONE.head]);
    eyeNow.y -= (1 - vor) * (vb * n1 + engine);
    const k = T.eyeTrans.value;
    const ex = L.eye.follow(2, eyeNow.x - this.eyeRest.x, dt, eyeF);
    const ey = L.eye.follow(3, eyeNow.y - this.eyeRest.y, dt, eyeF);
    const ez = L.eye.follow(4, eyeNow.z - this.eyeRest.z, dt, eyeF);
    if (dt <= 0) {
      L.eye.reset(2, eyeNow.x - this.eyeRest.x);
      L.eye.reset(3, eyeNow.y - this.eyeRest.y);
      L.eye.reset(4, eyeNow.z - this.eyeRest.z);
    }
    this.eyePos.set(this.eyeRest.x + ex * k, this.eyeRest.y + ey * k, this.eyeRest.z + ez * k);

    // ------------------------------------------------ ossos e capacete
    const rot = this.pose.rot;
    for (let i = 0; i < BONE_COUNT; i++) this.bones[i].matrixWorld.compose(pos[i], rot[i], ONE);
    this.head.matrix.multiplyMatrices(this.bones[BONE.head].matrixWorld, this.headRestInv);
    this.head.matrixWorldNeedsUpdate = true;

    if (this.debug) this.drawDebug(f, a, counter);
  }

  /** alvos do IK, limites das articulações, acelerações, binário da direção, sinais de vibração */
  private drawDebug(f: DriverFrame, a: KartAnchors, counter: number): void {
    const d = this.debug!;
    const pose = this.pose;
    const pos = pose.pos;
    const v = this.vB;
    const w = this.vC;
    d.begin();
    for (let k = 0; k < 2; k++) {
      const arm = ARMS[k];
      // alvos: ponto do aro (amarelo), pulso (ciano), cotovelo (branco), ombro (laranja) e a cadeia
      d.cross(pose.gripPoint[k], 0.012, 0xffd21f);
      d.cross(pos[arm.hand], 0.008, 0x35d6ff);
      d.cross(pos[arm.fore], 0.01, 0xffffff);
      d.cross(pos[arm.upper], 0.01, 0xff9a2e);
      d.seg(pos[arm.upper], pos[arm.fore], 0x9aa0a8);
      d.seg(pos[arm.fore], pos[arm.hand], 0x9aa0a8);
      d.seg(pos[arm.hand], pose.gripPoint[k], 0x35d6ff);
      // direção do cotovelo (magenta)
      d.ray(pos[arm.fore], v.copy(pose.pole[k]).multiplyScalar(0.07), 0xff3df0);
      // pulso: flexão e desvio contra os limites (verde → vermelho)
      const lim = T.wrRange.value + 0.35;
      const t = Math.max(Math.abs(pose.wristFlex[k]), Math.abs(pose.wristDev[k])) / lim;
      w.set(1, 0, 0).applyQuaternion(pose.rot[arm.hand]).multiplyScalar(0.06);
      d.ray(pos[arm.hand], w, heat(t));
      // dedos: articulações coloridas pela proximidade do limite
      const hs = pose.hands[k];
      for (let i = 0; i < 15; i++) {
        const b = fingerBone(k, (i / 3) | 0, i % 3);
        const next = i % 3 === 2 ? null : fingerBone(k, (i / 3) | 0, (i % 3) + 1);
        if (next !== null) d.seg(pos[b], pos[next], 0x6f7680);
        d.cross(pos[b], 0.0025, heat(hs.atLimit[i]));
      }
      // tensão do braço: barra vertical sobre o ombro
      v.copy(pos[arm.upper]);
      w.set(0, 0.12 * this.armTension[k], 0);
      d.ray(v, w, 0xff5a3c);
    }
    // acelerações (laranja): longitudinal + lateral (+ esquerda = −Z), 0,08 m por g, a partir da bacia
    v.copy(pos[BONE.pelvis]).y += 0.05;
    w.set(this.longG * 0.08, 0, -this.latG * 0.08);
    d.ray(v, w, 0xff8c1a);
    // binário da direção: arco no plano do volante (vermelho a puxar para a esquerda, azul para a direita)
    const axis = v.setFromMatrixColumn(a.steeringBasis, 0).normalize();
    const up = w.setFromMatrixColumn(a.steeringBasis, 1).normalize();
    const tq = this.lastTorque;
    d.arc(a.steeringHub, axis, up, a.steeringRadius + 0.03, 0, tq * 1.2, tq >= 0 ? 0xff4040 : 0x4080ff, 20);
    // velocidade do volante (verde): arco mais pequeno
    d.arc(a.steeringHub, axis, up, a.steeringRadius - 0.03, 0, clamp(f.steeringRate * 0.12, -1.5, 1.5), 0x4dff7a, 14);
    // sinais: barras por cima do volante (vibração, pancada, rugosidade, deslize frente/trás, aperto E/D, contrabrecagem)
    const sig = this.sig;
    sig[0] = f.vibration;
    sig[1] = f.impact;
    sig[2] = f.surfaceRough;
    sig[3] = f.frontSlip / 2;
    sig[4] = f.rearSlip / 2;
    sig[5] = this.inp.grip[0];
    sig[6] = this.inp.grip[1];
    sig[7] = counter;
    sig[8] = this.tension;
    const colors = SIG_COLORS;
    const base = this.vA.copy(a.steeringHub).addScaledVector(up, a.steeringRadius + 0.07);
    for (let i = 0; i < sig.length; i++) {
      const z = (i - (sig.length - 1) / 2) * 0.022;
      d.line(base.x, base.y, base.z + z, base.x, base.y + 0.1 * clamp(sig[i], 0, 1.5), base.z + z, colors[i]);
    }
    // histórico (osciloscópio) da vibração, da pancada e da tensão
    const h = this.hist;
    const n = 64;
    this.histI = (this.histI + 1) % n;
    h[this.histI * 3] = f.vibration;
    h[this.histI * 3 + 1] = f.impact;
    h[this.histI * 3 + 2] = this.tension;
    const oy = base.y + 0.13;
    for (let c = 0; c < 3; c++) {
      for (let j = 1; j < n; j++) {
        const i0 = (this.histI + j) % n;
        const i1 = (this.histI + j + 1) % n;
        const z0 = -0.1 + ((j - 1) / n) * 0.2;
        const z1 = -0.1 + (j / n) * 0.2;
        d.line(base.x, oy + h[i0 * 3 + c] * 0.05 + c * 0.06, base.z + z0, base.x, oy + h[i1 * 3 + c] * 0.05 + c * 0.06, base.z + z1, colors[c === 2 ? 8 : c]);
      }
    }
    // olho estabilizado: eixos (frente vermelho, cima verde)
    w.set(0.08, 0, 0).applyQuaternion(this.eyeQuat);
    d.ray(this.eyePos, w, 0xff3030);
    w.set(0, 0.05, 0).applyQuaternion(this.eyeQuat);
    d.ray(this.eyePos, w, 0x30ff30);
    d.end();
  }

  dispose(): void {
    this.geometries.forEach((g) => g.dispose());
    this.debug?.dispose();
  }
}
