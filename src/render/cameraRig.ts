import * as THREE from 'three';
import type { Vehicle } from '../physics/vehicle';
import type { Track, TrackQuery } from '../track/track';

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
 *  - onboard: no capacete do piloto (só kart): presa ao kart, olha um pouco
 *           para dentro da curva e inclina com a cabeça
 *  - stand: fixa no palanque dos pilotos, como num RC real (só roda e faz zoom)
 *  - top:   vista de cima, norte fixo, segue o carro
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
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

  /** a pista mudou: planos de recorte da disciplina (o resto lê-se de `track.disc` a cada frame) */
  setTrack(track: Track): void {
    this.track = track;
    const c = track.disc.camera;
    if (this.camera.near !== c.near || this.camera.far !== c.far) {
      this.camera.near = c.near;
      this.camera.far = c.far;
      this.camera.updateProjectionMatrix();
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
      // presa ao kart: o olho no capacete, a cabeça olha para dentro da curva
      const ob = this.track.disc.camera.onboard;
      const cos = Math.cos(car.yaw);
      const sin = Math.sin(car.yaw);
      this.pos.set(car.x + ob.x * cos + ob.z * sin, groundY + ob.y, car.z - ob.x * sin + ob.z * cos);
      const yaw = car.yaw + (this.head ? this.head.headYaw : car.steer * ob.headYaw);
      this.look.set(this.pos.x + Math.cos(yaw) * ob.ahead, groundY + ob.lookY, this.pos.z - Math.sin(yaw) * ob.ahead);
      cam.fov = ob.fov;
      // a cabeça inclina para dentro da curva (o mesmo ângulo da malha do piloto)
      const lean = this.head ? this.head.headRoll : headLean(car.bodyRoll);
      this.up.set(Math.sin(yaw) * Math.sin(lean), Math.cos(lean), Math.cos(yaw) * Math.sin(lean));
      this.snap = false;
      cam.up.copy(this.up);
      cam.position.copy(this.pos);
      cam.lookAt(this.look);
      cam.updateProjectionMatrix();
      cam.up.set(0, 1, 0);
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
