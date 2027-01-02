import * as THREE from 'three';
import type { OnboardCamera } from '../discipline/types';
import type { KartParams } from '../physics/kart';
import type { Vehicle } from '../physics/vehicle';
import { ghostify } from './car/materials';
import { HIP_PIVOT } from './kart/driver';
import { KartDriverRig } from './kart/driverRig';
import { createDecalAtlas, type KartDecals } from './kart/kartDecals';
import { createBodyworkMaterial, createMechMaterial, createTwistDepthMaterial, createTyreMaterial, newFrontShake, newTwist, type FrontShake, type TwistUniform, type TyreUniforms } from './kart/kartMaterials';
import { CockpitShake } from './kart/dash/cockpitShake';
import { DashDisplay } from './kart/dash/dashDisplay';
import { tune } from './kart/tuning';
import { KINGPIN_Z, RIM_R, TYRE_GROW, buildKart, kingpinAxis, type ChainPath } from './kart/kartModel';
import type { DriverFrame, DriverRig, KartAnchors } from './kart/rig';
import type { FollowContext } from './vehicleMesh';
import type { DashData } from '../game/dashData';
import { FACE_X, FACE_Y } from './kart/dash/spec';

/** o volante roda este múltiplo do ângulo das rodas (≈ 75° a fundo) */
const STEER_RATIO = 3;
/** a roda de trás no ar: altura mínima e ganho pela inclinação do chassis (m, m/rad), e máximo */
const LIFT_MIN = 0.025;
const LIFT_GAIN = 1.1;
const LIFT_MAX = 0.08;
/** roda da frente no ar (raro): altura (m) */
const LIFT_FRONT = 0.02;
/** fração por frame com que a roda sobe/desce (≈ 60 fps) */
const LIFT_RATE = 0.3;
/** s: filtro das acelerações que o piloto sente (derivada da velocidade) */
const ACCEL_TAU = 0.08;
/** s à frente (pela velocidade) e mínimo em m para o olhar antecipado do piloto */
const LOOK_TIME = 0.9;
const LOOK_MIN = 6;
/** olho da câmara de bordo → centro do capacete (m, referencial do kart) */
const EYE_TO_HELMET = new THREE.Vector3(-0.03, -0.02, 0);
/** câmara de bordo por omissão (se a disciplina não a der) */
const DEFAULT_EYE: OnboardCamera = { x: -0.24, y: 0.83, z: 0, ahead: 5, lookY: 0.05, fov: 75, headYaw: 0.5 };
/** pneus: rigidez vertical (N/m), compressão máxima (m), rigidez lateral do piso (N/m), deslocamento máximo (m) */
const TYRE_KZ = 85000;
const TYRE_CMAX = 0.014;
const TYRE_KLAT = 70000;
const TYRE_LAT_MAX = 0.011;
/** inchaço do flanco por metro de compressão */
const TYRE_BULGE = 0.6;
/** vibração do motor: amplitude (m) ao ralenti e a mais às rpm máximas */
const VIB_IDLE = 0.0004;
const VIB_MAX = 0.0011;
const IDLE_RPM = 2500;
const MAX_RPM = 16000;
/** curso dos pedais (rad, a fundo) */
const PEDAL_TRAVEL = 0.35;
/** x onde fica o volante/coluna para a torção (a coluna é rígida) */
const STEER_TWIST_X = 0.45;
/** painel: inclinação no suporte (rad, + = o vidro olha mais para cima) */
const DASH_TILT = tune('painel: montagem', 'inclinação (rad)', 0.06, -0.4, 0.5, 0.005);

/** ?lift=0|1|both força a roda de trás no ar (esquerda, direita) — capturas de ecrã */
const LIFT_DEBUG = ((): number | null => {
  const v = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lift');
  return v == null ? null : Number(v);
})();

/** estado do motor que só o kart tem (lido por "duck typing" do Vehicle) */
interface KartState {
  rpm?: number;
  frontLateralForce?: number;
}
/** N de força lateral da frente que correspondem a binário 1 na direção */
const STEER_TORQUE_FULL = 1800;

/**
 * Kart 125 cc com piloto (modelo procedimental em src/render/kart/, kart v2).
 * Mesma interface que `CarMesh`. Eixos locais: +X frente, −Z esquerda, +Y cima;
 * a origem está no chão por baixo do CG.
 *
 * Não há suspensão; o que mexe vem da física (`follow` + `update`):
 *  - rodas da frente: viram à volta do pino inclinado (avanço e inclinação); a
 *    altura do pivô corrige o "jacking" para o pneu ficar no chão. O volante,
 *    a coluna e o prato de direção rodam 3× o ângulo das rodas e os tirantes
 *    (instanciados) ligam o prato aos braços das mangas a cada frame
 *  - todas as rodas giram (no fantasma, pela distância percorrida); a corrente
 *    (elos instanciados) corre com o eixo, o pinhão e o tambor da embraiagem
 *    giram com ela (× coroa/pinhão) e as maxilas às rpm do motor
 *  - **pneus**: a carga de cada roda (`wheels[i].load`) comprime o pneu no chão
 *    (achata, o flanco incha) e baixa o canto; a força lateral desloca o piso
 *    em relação ao aro (shader de vértices, ver kartMaterials.ts)
 *  - **a roda de trás de dentro levanta** quando a carga dela é 0; o eixo e a
 *    traseira inclinam-se, e **o chassis torce**: a frente fica no chão com
 *    as rodas da frente (torção no shader de todas as peças do chassis, que
 *    cresce de trás para a frente)
 *  - o motor, o escape e a caixa de ar vibram (0,4–1,5 mm, pela rotação),
 *    soltos do chassis
 *  - pedais pelo acelerador e travão; os pontos de apoio dos pés vão para
 *    `anchors` antes de o piloto se atualizar (a perna segue o pedal)
 */
export class KartMesh {
  readonly root = new THREE.Group();
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly reflective: THREE.MeshStandardMaterial[] = [];
  private envMap: THREE.Texture | null = null;
  /** materiais com a cor do jogador */
  private readonly colored: THREE.MeshStandardMaterial[] = [];

  /** chassis (tudo o que levanta com a roda de trás) */
  private readonly body = new THREE.Group();
  private readonly twist: TwistUniform;
  private readonly frontPivots: THREE.Group[] = [];
  private readonly spinners: THREE.Object3D[] = [];
  private readonly rearAxle = new THREE.Group();
  private readonly axleSpin: THREE.Mesh;
  /** frente do chassis (torcida) onde estão a direção e os pedais */
  private readonly steerFront = new THREE.Group();
  private readonly pedalFront = new THREE.Group();
  private readonly steerRot = new THREE.Group();
  /** vibração do volante (entre a base da coluna e a rotação: as mãos seguem-na pelos anchors) */
  private readonly wheelShake = new THREE.Group();
  /** painel no suporte (vibra em relação ao volante) */
  private readonly dashGroup = new THREE.Group();
  private readonly dashPivot: THREE.Vector3;
  private readonly colPivot: THREE.Vector3;
  readonly dashDisplay: DashDisplay;
  private readonly shake: CockpitShake;
  private readonly frontShake: FrontShake | null;
  private readonly pedalGroups: THREE.Group[] = [];
  private readonly tieRods: THREE.InstancedMesh;
  private readonly engineGroup = new THREE.Group();
  private readonly drive: THREE.Group;
  private readonly clutch: THREE.Group;
  private readonly chainMesh: THREE.InstancedMesh;
  private readonly tyres: TyreUniforms[] = [];
  /** o piloto (montado no chassis) e os pontos onde se agarra */
  readonly driver: DriverRig;
  readonly anchors: KartAnchors;
  /** sinais da física deste frame (só leitura fora daqui: câmara, som, pó) */
  get signals(): Readonly<DriverFrame> {
    return this.frame;
  }

  private readonly frame: DriverFrame = {
    dt: 0, steer: 0, steeringAngle: 0, throttle: 0, brake: 0, speed: 0, accelLong: 0, accelLat: 0, yawRate: 0,
    bodyPitch: 0, bodyRoll: 0, vibration: 0, lookAhead: 0, ghost: false,
    rpm: 0, steeringRate: 0, steeringTorque: 0, frontSlip: 0, rearSlip: 0, surfaceRough: 0, impact: 0, chassisTwist: 0,
  };
  /** telemetria do painel (preenchida pelo HUD) */
  dash: DashData | null = null;
  private lastSteerAngle = NaN;
  private readonly lastRough = [0, 0, 0, 0];
  private lastTime = NaN;
  private lastUpdate = NaN;
  private lastVx = NaN;
  private lastVz = NaN;
  private readonly params: KartParams;
  private readonly spin = [0, 0, 0, 0];
  private readonly lift = [0, 0, 0, 0];
  private readonly lifted = [false, false, false, false];
  private readonly loads = [0, 0, 0, 0];
  private hasLoads = false;
  /** compressão filtrada de cada pneu (m) */
  private readonly comp = [TYRE_GROW, TYRE_GROW, TYRE_GROW, TYRE_GROW];
  private rpm = IDLE_RPM;
  private hasRpm = false;
  private engAngle = 0;
  private lastAxle = NaN;
  private axleOmega = 0;
  private lastX = NaN;
  private lastZ = NaN;

  // geometria de referência para a animação
  private readonly engineOrigin: THREE.Vector3;
  private readonly hubRest: THREE.Vector3;
  private readonly basisRest: THREE.Matrix4;
  private readonly plateHoles: [THREE.Vector3, THREE.Vector3];
  private readonly armTip: THREE.Vector3;
  private readonly tieRodLength: number;
  private readonly decals: KartDecals;
  private readonly pedalPivot: THREE.Vector3[];
  private readonly pedalContact: THREE.Vector3[];
  private readonly chain: ChainPath;
  private readonly chainPath: ChainSampler;
  private readonly driveRatio: number;
  private readonly kpAxes = [kingpinAxis(-1), kingpinAxis(1)];

  constructor(p: KartParams, color: string, ghost = false, onboard: OnboardCamera = DEFAULT_EYE, number = '7') {
    this.root.userData.carGhost = ghost;
    this.params = p;
    const eye = new THREE.Vector3(onboard.x, onboard.y, onboard.z);
    const geo = buildKart(p);
    this.geometries.push(geo.chassis, geo.bodywork, geo.fastener, geo.engine, geo.drive, geo.clutch, geo.chainLink, geo.axleSpin, geo.steering, geo.dash, geo.tieRod, geo.spindle, geo.tyreFront, geo.tyreRear, geo.rimFront, geo.rimRear);
    for (const pd of geo.pedals) this.geometries.push(pd.geo);
    this.engineOrigin = geo.engineOrigin.clone();
    this.hubRest = geo.wheelHub.clone();
    this.basisRest = geo.wheelBasis.clone();
    this.plateHoles = geo.plateHoles;
    this.armTip = geo.armTip;
    this.tieRodLength = geo.tieRodLength;
    this.pedalPivot = geo.pedals.map((d) => d.pivot);
    this.pedalContact = geo.pedals.map((d) => d.contact);
    this.chain = geo.chain;
    this.chainPath = new ChainSampler(geo.chain);
    this.driveRatio = geo.chain.r2 / geo.chain.r1;
    this.dashPivot = geo.dashPivot.clone();
    this.colPivot = new THREE.Vector3(-geo.columnLength, 0, 0);
    this.anchors = {
      hip: HIP_PIVOT.clone(),
      steeringHub: geo.wheelHub.clone(),
      steeringBasis: geo.wheelBasis.clone(),
      steeringRadius: geo.wheelRadius,
      steeringRimThickness: geo.wheelThickness,
      // mãos a "9 e 3" nos punhos, ao centro do tubo (o +Z do volante é a esquerda do piloto)
      grips: [geo.wheelGrips[0].clone(), geo.wheelGrips[1].clone()],
      brakePedal: geo.pedals[0].contact.clone(),
      throttlePedal: geo.pedals[1].contact.clone(),
      pedalTravel: PEDAL_TRAVEL,
      helmetCentre: eye.clone().add(EYE_TO_HELMET),
    };
    this.frame.ghost = ghost;

    const keep = <M extends THREE.Material>(m: M, reflective = false, colored = false): M => {
      if (ghost) ghostify(m);
      this.materials.push(m);
      if (reflective && m instanceof THREE.MeshStandardMaterial) {
        this.reflective.push(m);
        // a sonda própria é captada do veículo: sem a projeção na caixa do pavilhão
        // (light/hallShader.ts). Logo na criação: mudar o define depois recompilava os
        // materiais todos quando a sonda ficava pronta (o jogo parava uns segundos)
        m.defines = { ...m.defines, HL_OWN_ENV: '' };
      }
      if (colored && m instanceof THREE.MeshStandardMaterial) this.colored.push(m);
      return m;
    };
    this.twist = newTwist();
    this.frontShake = ghost ? null : newFrontShake();
    const mechBody = keep(createMechMaterial(this.twist, this.frontShake), true);
    const mech = keep(createMechMaterial(null), true);
    const decals = createDecalAtlas(number);
    this.decals = decals;
    this.textures.push(decals.texture);
    const bodywork = keep(createBodyworkMaterial(color, this.twist, decals, this.frontShake), true, true);
    const depth = ghost ? null : createTwistDepthMaterial(this.twist);
    if (depth) this.materials.push(depth);

    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, twisted = false) => {
      const o = new THREE.Mesh(g, m);
      if (twisted && depth) o.customDepthMaterial = depth;
      parent.add(o);
      return o;
    };

    // chassis: matriz escrita à mão (inclinação do eixo de trás, compressão dos pneus)
    this.body.matrixAutoUpdate = false;
    this.root.add(this.body);
    mesh(geo.chassis, mechBody, this.body, true);
    mesh(geo.bodywork, bodywork, this.body, true);
    const bolts = new THREE.InstancedMesh(geo.fastener, mechBody, geo.fasteners.length);
    geo.fasteners.forEach((m, i) => bolts.setMatrixAt(i, m));
    bolts.frustumCulled = false;
    if (depth) bolts.customDepthMaterial = depth;
    this.body.add(bolts);

    // motor, escape e caixa de ar: vibram soltos do chassis
    this.engineGroup.position.copy(this.engineOrigin);
    this.body.add(this.engineGroup);
    mesh(geo.engine, mech, this.engineGroup);
    this.drive = new THREE.Group();
    this.drive.position.copy(geo.driveCentre);
    this.engineGroup.add(this.drive);
    mesh(geo.drive, mech, this.drive);
    this.clutch = new THREE.Group();
    this.clutch.position.copy(geo.driveCentre);
    this.engineGroup.add(this.clutch);
    mesh(geo.clutch, mech, this.clutch);

    // corrente: elos instanciados ao longo do percurso (as placas de dentro levam escala em z)
    this.chainMesh = new THREE.InstancedMesh(geo.chainLink, mechBody, this.chainPath.links);
    this.chainMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.chainMesh.frustumCulled = false;
    this.body.add(this.chainMesh);

    // direção: frente do chassis (torcida) → base (orientação da coluna) → vibração → rotação à volta da coluna
    this.steerFront.matrixAutoUpdate = false;
    this.body.add(this.steerFront);
    const steer = new THREE.Group();
    steer.position.copy(geo.wheelHub);
    steer.quaternion.setFromRotationMatrix(geo.wheelBasis);
    this.wheelShake.matrixAutoUpdate = false;
    steer.add(this.wheelShake);
    this.wheelShake.add(this.steerRot);
    this.steerFront.add(steer);
    mesh(geo.steering, mech, this.steerRot);
    // painel (registador de dados) no suporte do volante: caixa + vidro/ecrã (dash/)
    this.dashGroup.matrixAutoUpdate = false;
    this.steerRot.add(this.dashGroup);
    mesh(geo.dash, mech, this.dashGroup);
    this.dashDisplay = new DashDisplay(ghost, p.maxRpm);
    keep(this.dashDisplay.material, true);
    this.dashDisplay.mesh.position.x = FACE_X;
    this.dashDisplay.mesh.position.y = FACE_Y;
    this.dashGroup.add(this.dashDisplay.mesh);
    this.shake = new CockpitShake(hashString(number + 'shake'));
    this.tieRods = new THREE.InstancedMesh(geo.tieRod, mech, 2);
    this.tieRods.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tieRods.frustumCulled = false;
    this.root.add(this.tieRods);

    // pedais
    this.pedalFront.matrixAutoUpdate = false;
    this.body.add(this.pedalFront);
    for (const pd of geo.pedals) {
      const g = new THREE.Group();
      g.position.copy(pd.pivot);
      this.pedalFront.add(g);
      mesh(pd.geo, mech, g);
      this.pedalGroups.push(g);
    }

    // eixo de trás: eixo, disco, coroa e cubos giram; as rodas de trás estão presas a ele
    const xf = p.cgToFront;
    const xr = -p.cgToRear;
    this.rearAxle.position.set(xr, p.wheelRadiusRear, 0);
    this.body.add(this.rearAxle);
    this.axleSpin = mesh(geo.axleSpin, mech, this.rearAxle);

    // rodas: FL, FR, RL, RR (as da direita são o espelho das da esquerda)
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const right = i % 2 === 1;
      const side = right ? 1 : -1;
      const spinner = new THREE.Group();
      const mirror = new THREE.Group();
      if (right) mirror.scale.set(1, 1, -1);
      spinner.add(mirror);
      const tyre = createTyreMaterial();
      keep(tyre.material);
      tyre.uniforms.uTyre.value.set(0, right ? -1 : 1, front ? p.wheelRadiusFront : p.wheelRadiusRear, (front ? p.wheelRadiusFront : p.wheelRadiusRear) + TYRE_GROW);
      tyre.uniforms.uTyreShape.value.set(RIM_R, TYRE_BULGE, i * 0.37);
      this.tyres.push(tyre.uniforms);
      mesh(front ? geo.tyreFront : geo.tyreRear, tyre.material, mirror);
      mesh(front ? geo.rimFront : geo.rimRear, mech, mirror);
      if (front) {
        // pivô no pino da manga; a roda fica para fora
        const pivot = new THREE.Group();
        pivot.position.set(xf, p.wheelRadiusFront, side * KINGPIN_Z);
        const sp = new THREE.Group();
        if (right) sp.scale.set(1, 1, -1);
        mesh(geo.spindle, mech, sp);
        pivot.add(sp);
        spinner.position.set(0, 0, side * (p.trackFront / 2 - KINGPIN_Z));
        pivot.add(spinner);
        this.root.add(pivot);
        this.frontPivots.push(pivot);
      } else {
        spinner.position.set(0, 0, side * (p.trackRear / 2));
        this.rearAxle.add(spinner);
      }
      this.spinners.push(spinner);
    }

    // piloto (src/render/kart/driverRig.ts), montado no chassis
    this.driver = new KartDriverRig({
      color,
      ghost,
      anchors: this.anchors,
      variant: hashString(number),
      keep: (m, o) => keep(m, o?.reflective ?? false, o?.colored ?? false),
    });
    this.body.add(this.driver.root);

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = !ghost && o !== this.dashDisplay.mesh;
        o.receiveShadow = !ghost;
      }
    });
    this.update(0, 0, 0, 0, [0, 0, 0, 0]);
  }

  setColor(color: string): void {
    for (const m of this.colored) m.color.set(color);
  }

  setName(name: string): void {
    this.decals.setName(name);
  }

  setLivery(colors: readonly string[]): void {
    this.decals.setLivery(colors);
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  /** câmara de bordo: o capacete fica escondido (a câmara está lá dentro) */
  get head(): DriverRig {
    return this.driver;
  }

  setDash(d: DashData): void {
    this.dash = d;
  }

  /** olho do piloto no mundo (câmara de bordo): pose do rig no chassis × chassis × kart */
  eyeWorld(out: THREE.Matrix4): boolean {
    if (!this.driver.eyePose?.(out)) return false;
    this.root.updateMatrixWorld();
    out.premultiply(this.body.matrixWorld);
    return true;
  }

  setOnboard(on: boolean): void {
    this.driver.setOnboard(on);
  }

  setEnvMap(texture: THREE.Texture | null, intensity = 1): void {
    const toggled = (texture === null) !== (this.envMap === null);
    this.envMap = texture;
    for (const m of this.reflective) {
      if (m.envMap !== texture) m.envMap = texture;
      m.envMapIntensity = intensity;
      if (toggled) m.needsUpdate = true;
    }
  }

  /** estado do kart que a pose não leva: cargas das rodas (rodas no ar, pneus), rpm e o que o piloto sente */
  follow(v: Vehicle, ctx?: FollowContext): void {
    for (let i = 0; i < 4; i++) {
      this.loads[i] = v.wheels[i].load;
      this.lifted[i] = v.wheels[i].load <= 0;
    }
    this.hasLoads = true;
    const ks = v as Vehicle & KartState;
    if (typeof ks.rpm === 'number') {
      this.rpm = ks.rpm;
      this.hasRpm = true;
    }
    const f = this.frame;
    const now = performance.now() / 1000;
    const dt = Number.isFinite(this.lastTime) ? Math.min(0.1, now - this.lastTime) : 0;
    this.lastTime = now;
    if (dt > 0 && Number.isFinite(this.lastVx)) {
      // aceleração no referencial do kart (frente = (cos ψ, −sin ψ), esquerda = (−sin ψ, −cos ψ))
      const ax = (v.vx - this.lastVx) / dt;
      const az = (v.vz - this.lastVz) / dt;
      const c = Math.cos(v.yaw);
      const s = Math.sin(v.yaw);
      const k = 1 - Math.exp(-dt / ACCEL_TAU);
      f.accelLong += (ax * c - az * s - f.accelLong) * k;
      f.accelLat += (-ax * s - az * c - f.accelLat) * k;
    }
    this.lastVx = v.vx;
    this.lastVz = v.vz;
    f.dt = dt;
    f.throttle = v.throttle;
    f.brake = v.brake;
    f.speed = v.speed;
    f.yawRate = v.yawRate;
    f.vibration = 0;
    f.lookAhead = 0;
    // elétrico: sem as pancadas do monocilíndrico no piloto e na câmara
    f.rpm = this.params.electric ? 0 : this.rpm;
    f.frontSlip = (v.wheels[0].slip + v.wheels[1].slip) / 2;
    f.rearSlip = (v.wheels[2].slip + v.wheels[3].slip) / 2;
    f.steeringTorque = typeof ks.frontLateralForce === 'number' ? Math.max(-1, Math.min(1, ks.frontLateralForce / STEER_TORQUE_FULL)) : 0;
    // a pancada decai (~0,15 s) e sobe quando uma roda passa para um piso mais rugoso
    f.impact *= dt > 0 ? Math.exp(-dt / 0.15) : 1;
    f.surfaceRough = 0;
    if (ctx) {
      let rough = 0;
      for (let i = 0; i < ctx.wheelSurfaces.length && i < 4; i++) {
        const id = ctx.wheelSurfaces[i].id;
        const r = id === 'asphalt' || id === 'carpet' ? 0 : id === 'kerb' ? 1 : 0.6;
        if (r > this.lastRough[i] && !this.lifted[i]) f.impact = Math.max(f.impact, Math.min(1, (r - this.lastRough[i]) * v.speed / 15));
        this.lastRough[i] = r;
        rough = Math.max(rough, r);
      }
      f.surfaceRough = rough;
      f.vibration = Math.min(1, rough * Math.min(1, v.speed / 15) + v.speed * 0.004);
      f.lookAhead = lookAhead(ctx, v);
    }
  }

  private readonly mA = new THREE.Matrix4();
  private readonly mB = new THREE.Matrix4();
  private readonly mC = new THREE.Matrix4();
  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vC = new THREE.Vector3();
  private readonly qA = new THREE.Quaternion();
  private readonly qB = new THREE.Quaternion();
  private readonly sA = new THREE.Vector3();
  private readonly UP = new THREE.Vector3(0, 1, 0);
  private readonly DOWN = new THREE.Vector3(0, -1, 0);

  update(x: number, z: number, yaw: number, steer: number, wheelSpin: number[] | null, bodyPitch = 0, bodyRoll = 0, _bodyHeave = 0): void {
    const p = this.params;
    const now = performance.now() / 1000;
    const dt = this.frame.ghost ? 1 / 60 : Number.isFinite(this.lastUpdate) ? Math.min(0.1, now - this.lastUpdate) : 0;
    this.lastUpdate = now;
    this.root.position.set(x, 0, z);
    this.root.rotation.y = yaw;
    // rodas: rotação da física ou, no fantasma, pela distância percorrida (sempre para a frente)
    if (wheelSpin) {
      for (let i = 0; i < 4; i++) this.spin[i] = wheelSpin[i];
    } else if (Number.isFinite(this.lastX)) {
      const d = Math.hypot(x - this.lastX, z - this.lastZ);
      if (d < 3) for (let i = 0; i < 4; i++) this.spin[i] += d / (i < 2 ? p.wheelRadiusFront : p.wheelRadiusRear);
    }
    this.lastX = x;
    this.lastZ = z;
    for (let i = 0; i < 4; i++) this.spinners[i].rotation.z = -this.spin[i];
    const axle = (this.spin[2] + this.spin[3]) / 2;
    this.axleSpin.rotation.z = -axle;
    if (dt > 0 && Number.isFinite(this.lastAxle)) this.axleOmega += ((axle - this.lastAxle) / dt - this.axleOmega) * 0.3;
    this.lastAxle = axle;
    this.steerRot.rotation.x = steer * STEER_RATIO;

    // ---------------------------------------------------------------- transmissão e motor
    this.chainPath.place(this.chainMesh, -axle * this.chain.r2, this.chain.z);
    this.drive.rotation.z = -axle * this.driveRatio;
    // rpm: as da física (jogador) ou pela velocidade do eixo (fantasma)
    const rpm = this.hasRpm ? this.rpm : Math.max(this.params.electric ? 0 : IDLE_RPM, ((Math.abs(this.axleOmega) * this.driveRatio * 60) / (2 * Math.PI)) | 0);
    this.engAngle = (this.engAngle + (rpm / 60) * 2 * Math.PI * dt) % (Math.PI * 2000);
    this.clutch.rotation.z = -this.engAngle;
    // vibração do monocilíndrico: sobretudo segundo o cilindro, à frequência da cambota
    // (o elétrico não vibra)
    const amp = this.params.electric ? 0 : VIB_IDLE + VIB_MAX * Math.min(1, rpm / MAX_RPM);
    const ph = this.engAngle;
    this.engineGroup.position.set(this.engineOrigin.x + amp * 0.35 * Math.sin(ph + 1.3), this.engineOrigin.y + amp * Math.sin(ph), this.engineOrigin.z + amp * 0.3 * Math.sin(2.13 * ph + 0.7));
    this.engineGroup.rotation.set(amp * 1.2 * Math.sin(1.7 * ph), 0, amp * 2.5 * Math.sin(ph + 0.4));

    // ---------------------------------------------------------------- rodas no ar e compressão dos pneus
    const h = Math.min(LIFT_MAX, LIFT_MIN + Math.abs(bodyRoll) * LIFT_GAIN);
    for (let i = 0; i < 4; i++) {
      let on = this.lifted[i];
      if (LIFT_DEBUG != null && i >= 2) on = LIFT_DEBUG === i - 2 || LIFT_DEBUG === 2;
      const target = on ? (i < 2 ? LIFT_FRONT : LIFT_DEBUG != null ? LIFT_MAX : h) : 0;
      this.lift[i] += (target - this.lift[i]) * LIFT_RATE;
      if (Math.abs(this.lift[i]) < 1e-4 && target === 0) this.lift[i] = 0;
      // compressão pela carga (fantasma: a estática)
      const c = on ? 0 : this.hasLoads ? Math.min(TYRE_CMAX, Math.max(0, this.loads[i]) / TYRE_KZ) : TYRE_GROW;
      this.comp[i] += (c - this.comp[i]) * 0.35;
    }
    // eixo de trás: alturas das pontas (roda no ar sobe; pneu mais carregado baixa)
    const yL = this.lift[2] - (this.comp[2] - TYRE_GROW);
    const yR = this.lift[3] - (this.comp[3] - TYRE_GROW);
    const heave = (yL + yR) / 2;
    const roll = (yL - yR) / p.trackRear;
    const B = this.body.matrix;
    B.makeTranslation(0, heave, 0);
    B.multiply(this.mA.makeRotationX(roll));
    B.multiply(this.mA.makeRotationZ(-bodyPitch));
    this.body.matrixWorldNeedsUpdate = true;
    // torção: a frente do chassis desfaz a inclinação da roda no ar (fica no chão com as rodas da frente)
    const tw = this.twist.value;
    tw.x = -(this.lift[2] - this.lift[3]) / p.trackRear;
    tw.y = -(this.lift[2] + this.lift[3]) / 2;
    twistMatrix(this.steerFront.matrix, tw, STEER_TWIST_X);
    twistMatrix(this.pedalFront.matrix, tw, 1);
    this.steerFront.matrixWorldNeedsUpdate = true;
    this.pedalFront.matrixWorldNeedsUpdate = true;

    // rodas da frente: pino inclinado; a altura do pivô corrige o "jacking" (pneu no chão)
    const xf = p.cgToFront;
    const lat = this.frame.accelLat / 9.81;
    for (let i = 0; i < 2; i++) {
      const side = i === 1 ? 1 : -1;
      const pv = this.frontPivots[i];
      pv.quaternion.setFromAxisAngle(this.kpAxes[i], steer);
      const off = this.vA.copy(this.spinners[i].position).applyQuaternion(pv.quaternion);
      const hc = p.wheelRadiusFront + this.lift[i] - (this.comp[i] - TYRE_GROW);
      pv.position.set(xf, hc - off.y, side * KINGPIN_Z);
      const u = this.tyres[i];
      u.uTyre.value.x = this.spinners[i].rotation.z;
      u.uTyre.value.z = hc;
      const dn = this.vB.copy(this.DOWN).applyQuaternion(this.qA.copy(pv.quaternion).invert());
      u.uTyreDown.value.set(dn.x, dn.y, dn.z, this.latShift(i, lat));
    }
    // rodas de trás: no eixo (que inclina com o chassis)
    this.qB.setFromRotationMatrix(B);
    const dnR = this.vB.copy(this.DOWN).applyQuaternion(this.qA.copy(this.qB).invert());
    for (let i = 2; i < 4; i++) {
      const c = this.vC.set(this.rearAxle.position.x, this.rearAxle.position.y, this.spinners[i].position.z).applyMatrix4(B);
      const u = this.tyres[i];
      u.uTyre.value.x = this.spinners[i].rotation.z;
      u.uTyre.value.z = c.y;
      u.uTyreDown.value.set(dnR.x, dnR.y, dnR.z, this.latShift(i, lat));
    }

    // ---------------------------------------------------------------- tirantes: prato de direção → braço da manga
    // prato (no referencial do kart): corpo × frente torcida × base do volante × rotação da coluna
    const Ms = this.mB.copy(B).multiply(this.steerFront.matrix).multiply(this.mC.compose(this.hubRest, this.qA.setFromRotationMatrix(this.basisRest), this.sA.set(1, 1, 1))).multiply(this.mA.makeRotationX(this.steerRot.rotation.x));
    for (let i = 0; i < 2; i++) {
      const a = this.vA.copy(this.plateHoles[i]).applyMatrix4(Ms);
      const pv = this.frontPivots[i];
      const b = this.vB.set(this.armTip.x, this.armTip.y, i === 1 ? -this.armTip.z : this.armTip.z).applyQuaternion(pv.quaternion).add(pv.position);
      const d = this.vC.subVectors(b, a);
      const len = d.length();
      this.qB.setFromUnitVectors(this.UP, d.divideScalar(len));
      this.mA.compose(a, this.qB, this.sA.set(1, len / this.tieRodLength, 1));
      this.tieRods.setMatrixAt(i, this.mA);
    }
    this.tieRods.instanceMatrix.needsUpdate = true;

    // ---------------------------------------------------------------- pedais e apoio dos pés (antes do piloto)
    const inputs = [this.frame.ghost ? 0 : this.frame.brake, this.frame.ghost ? 0 : this.frame.throttle];
    for (let k = 0; k < 2; k++) {
      const ang = -PEDAL_TRAVEL * Math.min(1, Math.max(0, inputs[k]));
      this.pedalGroups[k].rotation.z = ang;
      const out = k === 0 ? this.anchors.brakePedal : this.anchors.throttlePedal;
      out.copy(this.pedalContact[k]).sub(this.pedalPivot[k]).applyAxisAngle(AXIS_Z, ang).add(this.pedalPivot[k]).applyMatrix4(this.pedalFront.matrix);
    }
    // ---------------------------------------------------------------- estado da condução (no fantasma só a pose)
    const f = this.frame;
    f.steer = steer;
    f.steeringAngle = this.steerRot.rotation.x;
    f.steeringRate = dt > 0 && Number.isFinite(this.lastSteerAngle) ? (f.steeringAngle - this.lastSteerAngle) / dt : 0;
    this.lastSteerAngle = f.steeringAngle;
    f.chassisTwist = tw.x;
    f.bodyPitch = bodyPitch;
    f.bodyRoll = bodyRoll;

    // ---------------------------------------------------------------- cockpit: vibrações, painel
    if (!f.ghost && dt > 0) {
      this.shake.update(f, dt, this.dash != null);
      this.dashDisplay.update(dt, rpm, f.throttle, f.speed, this.dash);
    }
    const sh = this.shake;
    // volante: flexão à volta da chumaceira de baixo da coluna, depois rotação à volta da coluna
    const S = this.wheelShake.matrix;
    const pv = this.colPivot;
    S.makeTranslation(pv.x, pv.y, pv.z)
      .multiply(this.mA.makeRotationZ(sh.wheelRz))
      .multiply(this.mA.makeRotationY(sh.wheelRy))
      .multiply(this.mA.makeTranslation(-pv.x, -pv.y, -pv.z))
      .multiply(this.mA.makeRotationX(sh.wheelRx));
    this.wheelShake.matrixWorldNeedsUpdate = true;
    const D = this.dashGroup.matrix;
    D.makeTranslation(this.dashPivot.x, this.dashPivot.y + sh.dashTy, this.dashPivot.z)
      .multiply(this.mA.makeRotationZ(DASH_TILT.value + sh.dashRz))
      .multiply(this.mA.makeRotationX(sh.dashRx));
    this.dashGroup.matrixWorldNeedsUpdate = true;
    if (this.frontShake) {
      this.frontShake.uShakeFrame.value.copy(sh.frame);
      this.frontShake.uShakeNose.value.copy(sh.nose);
      this.frontShake.uShakePanel.value.copy(sh.panel);
    }
    // volante na frente torcida, com a vibração (as mãos agarram-no onde ele está)
    const Mh = this.mB.compose(this.hubRest, this.qA.setFromRotationMatrix(this.basisRest), this.sA.set(1, 1, 1)).multiply(S).premultiply(this.steerFront.matrix);
    this.anchors.steeringHub.setFromMatrixPosition(Mh);
    this.anchors.steeringBasis.extractRotation(Mh);

    if (this.frame.ghost) f.dt = 1 / 60;
    this.driver.update(f, this.anchors);
    f.dt = 0;
  }

  /** deslocamento lateral do piso (m, +z) pela força lateral da roda (aceleração lateral × carga) */
  private latShift(i: number, lat: number): number {
    if (!this.hasLoads || this.lifted[i]) return 0;
    const fy = lat * Math.max(0, this.loads[i]);
    return Math.max(-TYRE_LAT_MAX, Math.min(TYRE_LAT_MAX, -fy / TYRE_KLAT));
  }

  dispose(): void {
    this.driver.dispose();
    this.dashDisplay.dispose();
    this.shake.dispose();
    this.materials.forEach((m) => m.dispose());
    this.geometries.forEach((g) => g.dispose());
    this.textures.forEach((t) => t.dispose());
    this.chainMesh.dispose();
    this.tieRods.dispose();
  }
}

const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** matriz da torção do chassis (como no shader) para um ponto em x, ou com fração s (s > 0.999 = frente toda) */
function twistMatrix(out: THREE.Matrix4, tw: THREE.Vector4, xOrS: number): void {
  let s: number;
  if (xOrS === 1) s = 1;
  else {
    const t = Math.min(1, Math.max(0, (xOrS - tw.z) / (tw.w - tw.z)));
    s = t * t * (3 - 2 * t);
  }
  out.makeRotationX(tw.x * s);
  out.elements[13] = tw.y * s;
}

/**
 * Percurso da corrente (dois arcos e duas tangentes exteriores, no sentido
 * direto visto de +Z) e a colocação dos elos instanciados.
 */
class ChainSampler {
  readonly links: number;
  private readonly pitch: number;
  private readonly length: number;
  /** troços: [tipo 0 = arco / 1 = reta, comprimento, ...parâmetros] */
  private readonly segs: { arc: boolean; len: number; cx: number; cy: number; r: number; a0: number; x0: number; y0: number; dx: number; dy: number }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly pos = new THREE.Vector3();
  private readonly scl = new THREE.Vector3();
  private readonly ax = new THREE.Vector3(0, 0, 1);

  constructor(c: ChainPath) {
    const dx = c.c2.x - c.c1.x;
    const dy = c.c2.y - c.c1.y;
    const L = Math.hypot(dx, dy);
    const phi = Math.atan2(dy, dx);
    const beta = Math.acos((c.r1 - c.r2) / L);
    const pt = (cx: number, cy: number, r: number, a: number) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => this.segs.push({ arc: true, len: r * (a1 - a0), cx, cy, r, a0, x0: 0, y0: 0, dx: 0, dy: 0 });
    const line = (a: number[], b: number[]) => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      this.segs.push({ arc: false, len: l, cx: 0, cy: 0, r: 0, a0: 0, x0: a[0], y0: a[1], dx: (b[0] - a[0]) / l, dy: (b[1] - a[1]) / l });
    };
    // coroa (lado de fora), tangente de cima até ao pinhão, pinhão, tangente de baixo
    arc(c.c2.x, c.c2.y, c.r2, phi - beta, phi + beta);
    line(pt(c.c2.x, c.c2.y, c.r2, phi + beta), pt(c.c1.x, c.c1.y, c.r1, phi + beta));
    arc(c.c1.x, c.c1.y, c.r1, phi + beta, phi - beta + Math.PI * 2);
    line(pt(c.c1.x, c.c1.y, c.r1, phi - beta), pt(c.c2.x, c.c2.y, c.r2, phi - beta));
    const total = this.segs.reduce((s, g) => s + g.len, 0);
    // número par de elos (placas de fora e de dentro alternadas); o passo ajusta-se ao percurso
    this.links = Math.max(2, Math.round(total / 0.00777 / 2) * 2);
    this.pitch = total / this.links;
    this.length = total;
  }

  /** põe os elos com a corrente deslocada `travel` metros ao longo do percurso */
  place(mesh: THREE.InstancedMesh, travel: number, z: number): void {
    const L = this.length;
    for (let i = 0; i < this.links; i++) {
      let s = (i * this.pitch + travel) % L;
      if (s < 0) s += L;
      // centro do elo a meio passo; direção pela tangente nesse ponto
      let k = 0;
      while (k < this.segs.length - 1 && s > this.segs[k].len) {
        s -= this.segs[k].len;
        k++;
      }
      const g = this.segs[k];
      let x: number;
      let y: number;
      let tx: number;
      let ty: number;
      if (g.arc) {
        const a = g.a0 + s / g.r;
        x = g.cx + Math.cos(a) * g.r;
        y = g.cy + Math.sin(a) * g.r;
        tx = -Math.sin(a);
        ty = Math.cos(a);
      } else {
        x = g.x0 + g.dx * s;
        y = g.y0 + g.dy * s;
        tx = g.dx;
        ty = g.dy;
      }
      this.q.setFromAxisAngle(this.ax, Math.atan2(ty, tx));
      this.pos.set(x, y, z);
      this.scl.set(1, 1, i % 2 ? 0.72 : 1);
      this.m.compose(this.pos, this.q, this.scl);
      mesh.setMatrixAt(i, this.m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
}

/** quanto a pista vira (rad, + esquerda) entre o kart e um ponto à frente, no sentido em que ele anda */
function lookAhead(ctx: FollowContext, v: Vehicle): number {
  const t = ctx.track;
  if (ctx.index < 0) return 0;
  const step = t.length / t.count;
  const dirSign = Math.cos(t.headingAt(ctx.index) - v.yaw) >= 0 ? 1 : -1;
  const k = Math.round(Math.max(LOOK_MIN, v.speed * LOOK_TIME) / step);
  const j = (((ctx.index + dirSign * k) % t.count) + t.count) % t.count;
  const ahead = t.headingAt(j) + (dirSign < 0 ? Math.PI : 0);
  return Math.atan2(Math.sin(ahead - v.yaw), Math.cos(ahead - v.yaw));
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}
