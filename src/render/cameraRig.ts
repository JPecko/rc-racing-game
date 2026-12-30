import * as THREE from 'three';
import type { Vehicle } from '../physics/vehicle';
import type { Track, TrackQuery } from '../track/track';
import type { OnboardCamera } from '../discipline/types';
import { onboardSettings } from '../game/settings';
import { HEAD, OnboardHead, type HeadSignals } from './onboardHead';
import { cameraDebugSample, type OnboardDebug } from './cameraDebug';

export type CameraMode = 'chase' | 'onboard' | 'stand' | 'top';
export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Perseguição',
  onboard: 'Bordo',
  stand: 'Palanque',
  top: 'Vista de cima',
};
/** ordem da tecla C (a de bordo só nas disciplinas que a têm, ex.: kart) */
const ORDER: CameraMode[] = ['chase', 'onboard', 'stand', 'top'];
const KART_ORDER: CameraMode[] = ['chase', 'onboard'];

/**
 * Câmaras:
 *  - chase: atrás e acima do carro, suavizada; num túnel desce e aproxima-se
 *           do carro (não atravessa o teto nem as paredes)
 *  - onboard: no capacete do piloto (só kart): os olhos do piloto (a pose do
 *           rig do piloto quando a há, senão a posição de série no kart),
 *           com a cabeça a olhar para o vértice, a inércia da cabeça, as
 *           pancadas do piso e o olhar estabilizado (onboardHead.ts); campo
 *           de visão, posição no banco e intensidade do movimento da cabeça
 *           vêm das definições do jogador (game/settings.ts)
 *  - stand: fixa no palanque dos pilotos, como num RC real (só roda e faz zoom)
 *  - top:   vista de cima, norte fixo, segue o carro
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  /** pista atual (muda com Game.loadTrack) */
  track: Track;
  private snap = true;
  private camYaw = 0;
  private chaseSpeed = 0;
  /** 0..1: quanto a câmara de perseguição está em "modo túnel" (baixa e perto do carro) */
  private tunnel = 0;
  private readonly cq: TrackQuery = { index: 0, lateral: 0, distance: 0 };

  constructor(track: Track, aspect: number) {
    this.track = track;
    const c = track.disc.camera;
    this.camera = new THREE.PerspectiveCamera(55, aspect, c.near, c.far);
    this.mode = this.defaultMode();
    this.discId = track.disc.id;
  }

  /** disciplina da pista anterior: ao mudar de disciplina a câmara volta à de origem desta */
  private discId: string;

  /** câmara inicial: no kart a de bordo (é assim que se vê um kart), no RC a de perseguição */
  private defaultMode(): CameraMode {
    return this.track.disc.camera.onboard ? 'onboard' : 'chase';
  }

  cycle(): CameraMode {
    const modes = this.modes;
    this.mode = modes[(modes.indexOf(this.mode) + 1) % modes.length];
    this.snap = true;
    return this.mode;
  }

  /** câmaras disponíveis na disciplina da pista atual (kart: só a de perseguição e a de bordo; ?cam= continua a dar as outras, para depuração) */
  get modes(): CameraMode[] {
    return this.track.disc.camera.onboard ? KART_ORDER : ORDER.filter((m) => m !== 'onboard');
  }

  cut(): void {
    this.snap = true;
  }

  /** cabeça do piloto (kart): a câmara de bordo segue a orientação dela; null = pela direção */
  head: { readonly headYaw: number; readonly headRoll: number } | null = null;
  /** olho do piloto no mundo (kart v3): a câmara de bordo pode usá-lo em vez da posição fixa */
  eyeSource: { eyeWorld?(out: THREE.Matrix4): boolean } | null = null;
  /** sinais da física do kart (os da animação do piloto); null = sem eles (a cabeça fica quieta) */
  signals: HeadSignals | null = null;
  /** estado da câmara de bordo do último frame (depuração, testes por CDP) */
  readonly onboardDebug: OnboardDebug = {
    t: 0, source: 'kart', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, horizonRoll: 0, horizonPitch: 0, basePitch: 0,
    dx: 0, dy: 0, dz: 0, impact: 0, rough: 0, chassisPitch: 0, chassisRoll: 0, fov: 0,
  };
  private readonly headModel = new OnboardHead();
  private readonly eyeM = new THREE.Matrix4();
  private readonly eyeP = new THREE.Vector3();
  private readonly eyeF = new THREE.Vector3();
  private readonly eyeU = new THREE.Vector3();
  private readonly eyeR = new THREE.Vector3();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  /** filtros da pose do olho do rig do piloto: x, y, z (locais), guinada, picada, rolamento */
  private readonly eyeBands = [0, 1, 2, 3, 4, 5].map(() => new Band());
  private onboardTime = 0;
  private headYawS = 0;
  private headRollS = 0;

  /** a pista mudou: planos de recorte da disciplina (o resto lê-se de `track.disc` a cada frame) */
  setTrack(track: Track): void {
    this.track = track;
    const c = track.disc.camera;
    if (this.camera.near !== c.near || this.camera.far !== c.far) {
      this.camera.near = c.near;
      this.camera.far = c.far;
      this.camera.updateProjectionMatrix();
    }
    // outra disciplina: a câmara inicial desta (kart a bordo); dentro da mesma fica a escolhida com C
    if (track.disc.id !== this.discId) {
      this.discId = track.disc.id;
      this.mode = this.defaultMode();
    }
    // a câmara de bordo não existe nesta disciplina: volta à de perseguição
    if (!this.modes.includes(this.mode)) this.mode = 'chase';
    this.snap = true;
  }

  /**
   * `groundY`: altura do chão debaixo do carro (ponte e rampas; 0 numa pista
   * plana); `index`: índice do carro na pista (para saber se vai no túnel).
   */
  update(dt: number, car: Vehicle, groundY = 0, index = -1): void {
    const cam = this.camera;
    const k = this.snap ? 1 : 1 - Math.exp(-dt * 6);

    if (this.mode === 'chase') {
      // A câmara roda suavemente atrás do carro, mas a distância e a altura
      // nunca mudam bruscamente: num pião não faz zoom nem passa para cima.
      const sp = car.speed;
      let target = car.yaw;
      if (sp > 2) {
        // olha um pouco para onde o carro vai, só quando anda para a frente
        const velYaw = Math.atan2(-car.vz, car.vx);
        const diff = wrapAngle(velYaw - car.yaw);
        if (Math.abs(diff) < 0.6) target = car.yaw + diff * 0.4;
      }
      if (this.snap) this.camYaw = target;
      // rodar mais devagar quando o carro gira depressa (pião): a vista mantém-se estável
      const rate = 5 / (1 + Math.abs(car.yawRate) * 0.6);
      this.camYaw += wrapAngle(target - this.camYaw) * (1 - Math.exp(-dt * rate));
      const dx = Math.cos(this.camYaw);
      const dz = -Math.sin(this.camYaw);
      this.chaseSpeed += (sp - this.chaseSpeed) * (this.snap ? 1 : 1 - Math.exp(-dt * 2));
      // túnel: desce para debaixo do teto e chega-se ao carro (sem saltos: segue a posição)
      const c = this.tunnelFactor(dt, car, index);
      const ch = this.track.disc.camera.chase;
      const dist = lerp(ch.dist + this.chaseSpeed * ch.distPerSpeed, 1.2, c);
      const ahead = lerp(ch.ahead, 2.5, c);
      this.pos.set(car.x - dx * dist, groundY + lerp(ch.height + this.chaseSpeed * ch.heightPerSpeed, 0.33, c), car.z - dz * dist);
      if (c > 0) this.keepInsideTunnel(index, c);
      this.look.set(car.x + dx * ahead, groundY + lerp(ch.lookY, 0.13, c), car.z + dz * ahead);
      cam.fov = ch.fov;
    } else if (this.mode === 'onboard' && this.track.disc.camera.onboard) {
      this.updateOnboard(dt, car, groundY, this.track.disc.camera.onboard);
      this.snap = false;
      return;
    } else if (this.mode === 'stand') {
      const st = this.track.disc.camera.stand;
      const [sx, sz] = this.track.def.driverStand ?? [0, -10];
      this.pos.set(sx, st.height, sz);
      this.tmp.set(car.x, groundY + st.lookY, car.z);
      this.look.lerp(this.tmp, 1 - Math.exp(-dt * 12) || 1);
      if (this.snap) this.look.copy(this.tmp);
      // zoom em função da distância, como quem segue o carro com os olhos
      const d = this.pos.distanceTo(this.look);
      cam.fov = THREE.MathUtils.clamp(st.zoomGain / (d + st.zoomOffset), st.fovMin, st.fovMax);
    } else {
      const sc = this.track.disc.camera;
      this.tmp.set(car.x + car.vx * 0.25, sc.topHeight, car.z + car.vz * 0.25 + sc.topBack);
      this.pos.lerp(this.tmp, k);
      this.tmp.set(car.x + car.vx * 0.25, 0, car.z + car.vz * 0.25);
      this.look.lerp(this.tmp, k);
      cam.fov = 50;
    }
    this.snap = false;
    cam.position.copy(this.pos);
    cam.lookAt(this.look);
    cam.updateProjectionMatrix();
  }

  /**
   * Câmara de bordo. A base é o olho do rig do piloto (`eyeSource.eyeWorld`,
   * já com o movimento da cabeça e o olhar estabilizado pelo próprio rig) ou,
   * sem ele, a posição de série no kart mais o modelo de cabeça daqui
   * (onboardHead.ts). Por cima, nos dois casos: a posição no banco e o campo de
   * visão do jogador e a intensidade do movimento da cabeça (0 = quieta). No
   * olho do rig (já filtrado a 3,2 Hz e com 12 % da vibração) não se junta
   * nenhum filtro: só se tira mais uma parte da atitude do chassis ao horizonte;
   * o kart e o volante tremem mais do que o horizonte. Sem zoom com a
   * velocidade nem inclinações artificiais.
   */
  private updateOnboard(dt: number, car: Vehicle, groundY: number, ob: OnboardCamera): void {
    const cam = this.camera;
    const set = onboardSettings;
    const k = Math.max(0, set.headMotion / 100);
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    const fwd = set.eyeForward / 100;
    const up = set.eyeHeight / 100;
    if (this.snap) {
      this.headModel.reset();
      this.onboardTime = 0;
    }
    this.onboardTime += dt;
    // picada de série: olhar para o ponto `ahead` à altura `lookY` (vê o volante e o nariz)
    const basePitch = Math.atan2(ob.lookY - ob.y, ob.ahead);

    let lx: number, ly: number, lz: number, yaw: number, pitch: number, roll: number;
    let source: OnboardDebug['source'] = 'kart';
    const sig = this.signals;
    if (sig) this.headModel.update(dt, sig, k);
    const eye = this.eyeSource?.eyeWorld?.(this.eyeM) ? this.readEye(car, groundY) : null;
    if (eye) {
      // olho do rig: já filtrado e estabilizado pelo próprio rig — sem mais atraso aqui.
      // A intensidade escala o movimento à volta da pose média (1 = o do rig, 0 = quieto)
      // e tira-se mais uma parte da atitude do chassis ao horizonte (instantâneo).
      source = 'piloto';
      const b = this.eyeBands;
      const ePitch = eye[4] + HEAD.eyeStabPitch.value * car.bodyPitch;
      const eRoll = eye[5] + HEAD.eyeStabRoll.value * (sig?.chassisTwist ?? 0);

      // roda no ar: o olho sobe ~0,55 m/rad e anda de lado ~0,7 m/rad da torção do chassis
      const tw = sig?.chassisTwist ?? 0;
      const absorb = HEAD.eyeLiftAbsorb.value;
      lx = b[0].step(eye[0], dt, k, this.snap);
      ly = b[1].step(eye[1] - absorb * 0.55 * Math.abs(tw), dt, k, this.snap);
      lz = b[2].step(eye[2] + absorb * 0.7 * tw, dt, k, this.snap);
      yaw = b[3].step(eye[3], dt, k, this.snap);
      pitch = b[4].step(ePitch, dt, k, this.snap);
      roll = b[5].step(eRoll, dt, k, this.snap);
    } else {
      // posição de série no kart + cabeça (inércia, pancadas, estabilização)
      const h = this.headModel;
      lx = ob.x + h.dx;
      ly = ob.y + h.dy;
      lz = ob.z + h.dz;
      // guinada e inclinação da cabeça (as do rig do piloto) com um alisamento curto: o
      // pescoço não segue os solavancos da força lateral nos corretores
      const ks = this.snap ? 1 : 1 - Math.exp(-dt / HEAD.headSmooth.value);
      this.headYawS += ((this.head ? this.head.headYaw : car.steer * ob.headYaw) - this.headYawS) * ks;
      this.headRollS += ((this.head ? this.head.headRoll : headLean(car.bodyRoll)) - this.headRollS) * ks;
      yaw = this.headYawS * k;
      pitch = basePitch + h.pitch;
      // a cabeça inclina para dentro da curva (o mesmo ângulo da malha do piloto)
      roll = this.headRollS * k + h.roll;
    }
    pitch -= HEAD.lookDown.value;
    lx += fwd;
    ly += up;
    this.pos.set(car.x + lx * cos + lz * sin, groundY + ly, car.z - lx * sin + lz * cos);
    cam.position.copy(this.pos);
    // guinada do mundo: o kart olha para (cos ψ, −sin ψ); a câmara olha para −Z → ψ − π/2
    this.euler.set(pitch, car.yaw + yaw - Math.PI / 2, -roll, 'YXZ');
    cam.quaternion.setFromEuler(this.euler);
    cam.fov = set.fov;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    const d = this.onboardDebug;
    d.t = this.onboardTime;
    d.source = source;
    d.x = this.pos.x;
    d.y = this.pos.y;
    d.z = this.pos.z;
    d.yaw = yaw;
    d.pitch = pitch;
    d.roll = roll;
    // horizonte medido na câmara final (o que se vê): rolamento e picada no mundo
    this.eyeF.set(0, 0, -1).applyQuaternion(cam.quaternion);
    this.eyeU.set(0, 1, 0).applyQuaternion(cam.quaternion);
    this.eyeR.crossVectors(this.eyeF, THREE.Object3D.DEFAULT_UP).normalize();
    d.horizonRoll = Math.asin(THREE.MathUtils.clamp(this.eyeU.dot(this.eyeR), -1, 1));
    d.horizonPitch = Math.asin(THREE.MathUtils.clamp(this.eyeF.y, -1, 1));
    d.basePitch = basePitch;
    d.dx = lx - ob.x - fwd;
    d.dy = ly - ob.y - up;
    d.dz = lz - ob.z;
    d.impact = sig?.impact ?? 0;
    d.rough = sig?.surfaceRough ?? 0;
    d.chassisPitch = car.bodyPitch;
    d.chassisRoll = car.bodyRoll;
    d.fov = set.fov;
    cameraDebugSample(d);
  }

  /**
   * Lê a matriz do olho do rig (mundo) e devolve-a no referencial do kart sem
   * inclinação: [x, y, z, guinada, picada, rolamento]. A convenção dos eixos da
   * matriz (câmara: −Z para a frente; ou kart: +X para a frente; +Y para cima
   * nas duas) descobre-se pelo eixo que aponta mais para a frente do kart.
   * null se a pose não fizer sentido (a câmara usa a posição de série).
   */
  private readEye(car: Vehicle, groundY: number): number[] | null {
    const m = this.eyeM;
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    this.eyeP.setFromMatrixPosition(m);
    const ox = this.eyeP.x - car.x;
    const oz = this.eyeP.z - car.z;
    const lx = ox * cos - oz * sin;
    const lz = ox * sin + oz * cos;
    const ly = this.eyeP.y - groundY;
    if (!Number.isFinite(lx + ly + lz) || Math.abs(lx) > 2 || ly < 0.2 || ly > 2 || Math.abs(lz) > 1) return null;
    const camF = this.eyeR.setFromMatrixColumn(m, 2).normalize().negate();
    const kartF = this.eyeF.setFromMatrixColumn(m, 0).normalize();
    const along = (v: THREE.Vector3) => v.x * cos - v.z * sin;
    const f = along(camF) >= along(kartF) ? camF : kartF;
    if (along(f) < 0.3) return null;
    const u = this.eyeU.setFromMatrixColumn(m, 1).normalize();
    if (u.y < 0.5) return null;
    const flx = along(f);
    const flz = f.x * sin + f.z * cos;
    const yaw = Math.atan2(-flz, flx);
    const pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1));
    // rolamento: quanto o "cima" do olho pende para a direita horizontal do olhar
    const r = this.eyeP.crossVectors(f, THREE.Object3D.DEFAULT_UP).normalize();
    const roll = Math.asin(THREE.MathUtils.clamp(u.dot(r), -1, 1));
    return [lx, ly, lz, yaw, pitch, roll];
  }

  /**
   * Quanto a câmara de perseguição tem de estar em modo túnel (0..1): pela
   * distância do carro ao túnel ao longo do troço de baixo (começa antes da
   * entrada, mais cedo a alta velocidade) e pela da própria câmara, que vem
   * atrás e ainda está lá dentro quando o carro sai. Baixa logo; volta a subir
   * devagar.
   */
  private tunnelFactor(dt: number, car: Vehicle, index: number): number {
    const tr = this.track;
    let target = 0;
    if (index >= 0) {
      const half = tr.disc.track.tunnelLength / 2;
      const lead = 2.5 + car.speed * 0.25;
      for (const x of tr.crossings) {
        const s = Math.abs(tr.signedAlong(index, x.lower));
        if (s > half + lead + 30) continue;
        target = Math.max(target, 1 - smoothstep(half, half + lead, s));
        // a câmara (posição do frame anterior), procurada a partir do carro; num corte
        // (reposição, troca de câmara) a posição anterior não conta
        if (this.snap) continue;
        tr.query(this.pos.x, this.pos.z, index, this.cq);
        const sc = Math.abs(tr.signedAlong(this.cq.index, x.lower));
        target = Math.max(target, 1 - smoothstep(half + 0.3, half + 1.5, sc));
      }
    }
    if (this.snap || target >= this.tunnel) this.tunnel = target;
    else this.tunnel = Math.max(target, this.tunnel - dt * 1.2);
    return this.tunnel;
  }

  /** no túnel, a câmara não sai para lá das paredes (fica dentro da largura do troço de baixo) */
  private keepInsideTunnel(index: number, c: number): void {
    const tr = this.track;
    tr.query(this.pos.x, this.pos.z, index, this.cq);
    const lim = tr.halfWidth - 0.15;
    const lat = this.cq.lateral;
    if (Math.abs(lat) <= lim) return;
    const d = (Math.abs(lat) - lim) * Math.sign(lat) * c;
    this.pos.x -= tr.leftX(this.cq.index) * d;
    this.pos.z -= tr.leftZ(this.cq.index) * d;
  }
}

/**
 * Inclinação da cabeça do piloto (rad, + = para a direita) pela atitude do
 * chassis: contra a força lateral, para dentro da curva. A malha do kart usa a
 * mesma função, para a câmara de bordo ficar dentro do capacete.
 */
export function headLean(bodyRoll: number): number {
  return -bodyRoll * 2.4;
}

/**
 * Filtro de um sinal da pose do olho: banda lenta (passa) + banda rápida
 * (atenuada e limitada: o tremor que o olhar compensa), e a intensidade do
 * movimento da cabeça aplicada à volta de uma média muito lenta (a posição de
 * repouso do olho).
 */
/** intensidade do movimento à volta da média lenta (3 s): com 1 devolve a entrada tal e qual (sem atraso) */
class Band {
  private mean = 0;
  step(x: number, dt: number, intensity: number, snap: boolean): number {
    if (snap || !Number.isFinite(this.mean)) this.mean = x;
    this.mean += (x - this.mean) * (1 - Math.exp(-dt / 3));
    return intensity === 1 ? x : this.mean + (x - this.mean) * intensity;
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
