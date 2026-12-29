import * as THREE from 'three';
import type { OnboardCamera } from '../discipline/types';
import type { KartParams } from '../physics/kart';
import type { Vehicle } from '../physics/vehicle';
import { createPartsMaterial, ghostify } from './car/materials';
import { HIP_PIVOT } from './kart/driver';
import { SimpleDriverRig } from './kart/driverRig';
import { KINGPIN_Z, buildKart } from './kart/kartModel';
import type { DriverFrame, DriverRig, KartAnchors } from './kart/rig';
import type { FollowContext } from './vehicleMesh';
import { canvasTexture, makeCanvas } from './textures';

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

/** ?lift=0|1|both força a roda de trás no ar (esquerda, direita) — capturas de ecrã */
const LIFT_DEBUG = ((): number | null => {
  const v = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('lift');
  return v == null ? null : Number(v);
})();

/**
 * Kart 125 cc com piloto (modelo procedimental em src/render/kart/). Mesma
 * interface que `CarMesh`. Eixos locais: +X frente, −Z esquerda, +Y cima; a
 * origem está no chão por baixo do CG.
 *
 * O chassis é rígido: não há suspensão. O que mexe vem da física:
 *  - rodas da frente: viram à volta do pino da manga (`steer`), e o volante e a
 *    cabeça do piloto acompanham a direção
 *  - todas as rodas giram (`wheelSpin`; no fantasma, pela distância percorrida)
 *  - **a roda de trás de dentro levanta** quando a carga dela é 0 (`follow`,
 *    `Kart.wheels[i].load`): o chassis e o eixo rodam à volta do contacto da
 *    roda de fora (a roda da frente de dentro fica no chão: é a torção do
 *    chassis com o "jacking" do caster); a altura cresce com a força lateral
 *  - o tronco do piloto inclina-se com as acelerações (`bodyRoll/Pitch`), a
 *    cabeça para dentro da curva, e os braços seguem o volante (cinemática
 *    inversa)
 *
 * Chamadas de desenho: chassis e mecânica (cor/PBR por vértice), carenagem,
 * placas do número, volante, eixo, 4 pneus + 4 jantes + 2 mangas, e o piloto
 * (pernas, tronco, capacete, viseira, 4 segmentos dos braços).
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
  private readonly frontPivots: THREE.Group[] = [];
  private readonly spinners: THREE.Object3D[] = [];
  private readonly axleSpin: THREE.Mesh;
  private readonly steerRot = new THREE.Group();
  /** o piloto (montado no chassis) e os pontos onde se agarra */
  readonly driver: DriverRig;
  readonly anchors: KartAnchors;
  private readonly frame: DriverFrame = {
    dt: 0, steer: 0, steeringAngle: 0, throttle: 0, brake: 0, speed: 0, accelLong: 0, accelLat: 0, yawRate: 0,
    bodyPitch: 0, bodyRoll: 0, vibration: 0, lookAhead: 0, ghost: false,
  };
  private lastTime = NaN;
  private lastVx = NaN;
  private lastVz = NaN;
  private readonly params: KartParams;
  private readonly spin = [0, 0, 0, 0];
  private readonly lift = [0, 0, 0, 0];
  private readonly lifted = [false, false, false, false];
  private lastX = NaN;
  private lastZ = NaN;

  constructor(p: KartParams, color: string, ghost = false, onboard: OnboardCamera = DEFAULT_EYE, number = '7') {
    this.root.userData.carGhost = ghost;
    this.params = p;
    const eye = new THREE.Vector3(onboard.x, onboard.y, onboard.z);
    const geo = buildKart(p);
    this.geometries.push(geo.parts, geo.paint, geo.decals, geo.wheel, geo.axleSpin, geo.tyreFront, geo.tyreRear, geo.rimFront, geo.rimRear, geo.spindle);
    const r = geo.wheelRadius * 0.98;
    this.anchors = {
      hip: HIP_PIVOT.clone(),
      steeringHub: geo.wheelHub,
      steeringBasis: geo.wheelBasis,
      steeringRadius: geo.wheelRadius,
      // mãos a "9 e 3" no aro (o +Z do volante é a esquerda do piloto)
      grips: [new THREE.Vector3(0, 0.03, r), new THREE.Vector3(0, 0.03, -r)],
      brakePedal: geo.brakePedal,
      throttlePedal: geo.throttlePedal,
      pedalTravel: 0.35,
      helmetCentre: eye.clone().add(EYE_TO_HELMET),
    };
    this.frame.ghost = ghost;

    const keep = <M extends THREE.Material>(m: M, reflective = false, colored = false): M => {
      if (ghost) ghostify(m);
      this.materials.push(m);
      if (reflective && m instanceof THREE.MeshStandardMaterial) this.reflective.push(m);
      if (colored && m instanceof THREE.MeshStandardMaterial) this.colored.push(m);
      return m;
    };
    const parts = keep(createPartsMaterial(), true);
    const paint = keep(
      ghost
        ? new THREE.MeshStandardMaterial({ color, vertexColors: true, roughness: 0.4 })
        : new THREE.MeshPhysicalMaterial({ color, vertexColors: true, roughness: 0.4, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.12 }),
      true,
      true,
    );
    const numberTex = numberTexture(number);
    this.textures.push(numberTex);
    const decal = keep(new THREE.MeshStandardMaterial({ map: numberTex, alphaTest: 0.5, roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));

    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D) => {
      const o = new THREE.Mesh(g, m);
      parent.add(o);
      return o;
    };

    // chassis: matriz escrita à mão (inclinação à volta do contacto da roda de fora)
    this.body.matrixAutoUpdate = false;
    this.root.add(this.body);
    mesh(geo.parts, parts, this.body);
    mesh(geo.paint, paint, this.body);
    mesh(geo.decals, decal, this.body);

    // volante: base (orientação da coluna) e rotação à volta do eixo da coluna
    const steer = new THREE.Group();
    steer.position.copy(geo.wheelHub);
    steer.quaternion.setFromRotationMatrix(geo.wheelBasis);
    steer.add(this.steerRot);
    this.body.add(steer);
    mesh(geo.wheel, parts, this.steerRot);

    // eixo de trás: eixo, disco e coroa giram; as rodas de trás estão presas a ele
    const xf = p.cgToFront;
    const xr = -p.cgToRear;
    const rearAxle = new THREE.Group();
    rearAxle.position.set(xr, p.wheelRadiusRear, 0);
    this.body.add(rearAxle);
    this.axleSpin = mesh(geo.axleSpin, parts, rearAxle);

    // rodas: FL, FR, RL, RR (as da direita são o espelho das da esquerda)
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const right = i % 2 === 1;
      const side = right ? 1 : -1;
      const spinner = new THREE.Group();
      const mirror = new THREE.Group();
      if (right) mirror.scale.set(1, 1, -1);
      spinner.add(mirror);
      mesh(front ? geo.tyreFront : geo.tyreRear, parts, mirror);
      mesh(front ? geo.rimFront : geo.rimRear, parts, mirror);
      if (front) {
        // pivô no pino da manga; a roda fica para fora
        const pivot = new THREE.Group();
        pivot.position.set(xf, p.wheelRadiusFront, side * KINGPIN_Z);
        const sp = new THREE.Group();
        if (right) sp.scale.set(1, 1, -1);
        mesh(geo.spindle, parts, sp);
        pivot.add(sp);
        spinner.position.set(0, 0, side * (p.trackFront / 2 - KINGPIN_Z));
        pivot.add(spinner);
        this.root.add(pivot);
        this.frontPivots.push(pivot);
      } else {
        spinner.position.set(0, 0, side * (p.trackRear / 2));
        rearAxle.add(spinner);
      }
      this.spinners.push(spinner);
    }

    // piloto (src/render/kart/driverRig.ts), montado no chassis
    this.driver = new SimpleDriverRig({
      color,
      ghost,
      anchors: this.anchors,
      variant: hashString(number),
      keep: (m, o) => keep(m, o?.reflective ?? false, o?.colored ?? false),
    });
    this.body.add(this.driver.root);

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = !ghost;
        o.receiveShadow = !ghost;
      }
    });
    this.update(0, 0, 0, 0, [0, 0, 0, 0]);
  }

  setColor(color: string): void {
    for (const m of this.colored) m.color.set(color);
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  /** câmara de bordo: o capacete fica escondido (a câmara está lá dentro) */
  get head(): DriverRig {
    return this.driver;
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

  /** estado do kart que a pose não leva: rodas no ar (carga 0) e o que o piloto sente */
  follow(v: Vehicle, ctx?: FollowContext): void {
    for (let i = 0; i < 4; i++) this.lifted[i] = v.wheels[i].load <= 0;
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
    if (ctx) {
      let rough = 0;
      for (const s of ctx.wheelSurfaces) rough = Math.max(rough, s.id === 'asphalt' || s.id === 'carpet' ? 0 : s.id === 'kerb' ? 1 : 0.6);
      f.vibration = Math.min(1, rough * Math.min(1, v.speed / 15) + v.speed * 0.004);
      f.lookAhead = lookAhead(ctx, v);
    }
  }

  private readonly mA = new THREE.Matrix4();

  update(x: number, z: number, yaw: number, steer: number, wheelSpin: number[] | null, bodyPitch = 0, bodyRoll = 0, _bodyHeave = 0): void {
    const p = this.params;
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
    this.axleSpin.rotation.z = -(this.spin[2] + this.spin[3]) / 2;
    for (let i = 0; i < 2; i++) this.frontPivots[i].rotation.y = steer;
    this.steerRot.rotation.x = steer * STEER_RATIO;

    // roda no ar: altura pela força lateral (a inclinação do chassis é proporcional a ela)
    const h = Math.min(LIFT_MAX, LIFT_MIN + Math.abs(bodyRoll) * LIFT_GAIN);
    for (let i = 0; i < 4; i++) {
      let on = this.lifted[i];
      if (LIFT_DEBUG != null && i >= 2) on = LIFT_DEBUG === i - 2 || LIFT_DEBUG === 2;
      const target = on ? (i < 2 ? LIFT_FRONT : LIFT_DEBUG != null ? LIFT_MAX : h) : 0;
      this.lift[i] += (target - this.lift[i]) * LIFT_RATE;
      if (Math.abs(this.lift[i]) < 1e-4 && target === 0) this.lift[i] = 0;
    }
    for (let i = 0; i < 2; i++) this.frontPivots[i].position.y = p.wheelRadiusFront + this.lift[i];
    // chassis: roda à volta do contacto da roda de trás de fora (+ arfagem, quase nada)
    const dl = (this.lift[2] - this.lift[3]) / p.trackRear;
    const pz = (dl >= 0 ? 1 : -1) * (p.trackRear / 2);
    const B = this.body.matrix;
    B.makeTranslation(0, 0, pz);
    B.multiply(this.mA.makeRotationX(dl));
    B.multiply(this.mA.makeTranslation(0, 0, -pz));
    B.multiply(this.mA.makeRotationZ(-bodyPitch));
    this.body.matrixWorldNeedsUpdate = true;

    // piloto: o estado da condução (no fantasma só a pose)
    const f = this.frame;
    f.steer = steer;
    f.steeringAngle = this.steerRot.rotation.x;
    f.bodyPitch = bodyPitch;
    f.bodyRoll = bodyRoll;
    if (this.frame.ghost) f.dt = 1 / 60;
    this.driver.update(f, this.anchors);
    f.dt = 0;
  }

  dispose(): void {
    this.driver.dispose();
    this.materials.forEach((m) => m.dispose());
    this.geometries.forEach((g) => g.dispose());
    this.textures.forEach((t) => t.dispose());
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

/** placa do número: amarela de cantos redondos, número preto (fundo transparente) */
function numberTexture(number: string): THREE.CanvasTexture {
  const W = 256;
  const H = 192;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);
  const r = 34;
  ctx.beginPath();
  ctx.roundRect(4, 4, W - 8, H - 8, r);
  ctx.fillStyle = '#f3c623';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#141414';
  ctx.stroke();
  ctx.fillStyle = '#111111';
  ctx.font = '800 150px system-ui, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(number, W / 2, H / 2 + 8, W - 40);
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
