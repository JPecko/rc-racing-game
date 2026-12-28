import type { Surface } from './surfaces';

/**
 * Modelo de dinâmica de um carro RC (buggy 1/10 4WD por omissão).
 *
 * Corpo rígido no plano XZ com 3 graus de liberdade (x, z, yaw), quatro pneus
 * independentes com:
 *  - força lateral pela "Magic Formula" de Pacejka simplificada (slip angle)
 *  - força longitudinal do motor/travão repartida pelos eixos (4WD)
 *  - círculo de atrito combinado (acelerar em curva tira aderência lateral)
 *  - transferência de carga longitudinal e lateral, filtrada como suspensão
 *
 * Convenções (iguais ao Three.js visto de cima, Y para cima):
 *  - ψ (yaw) positivo = rodar para a esquerda
 *  - frente do carro  F = ( cos ψ, -sin ψ)
 *  - esquerda do carro L = (-sin ψ, -cos ψ)
 *  - no referencial do carro: x = frente, y = esquerda
 */
export interface CarParams {
  mass: number; // kg
  inertia: number; // kg·m² (yaw)
  cgToFront: number; // m, CG ao eixo dianteiro
  cgToRear: number; // m, CG ao eixo traseiro
  trackWidth: number; // m, distância entre rodas do mesmo eixo
  cgHeight: number; // m
  wheelRadius: number; // m
  halfLength: number; // m, para colisões
  halfWidth: number; // m, para colisões
  maxSteer: number; // rad
  steerRate: number; // rad/s (velocidade do servo)
  /** redução do ângulo máximo com a velocidade (tipo "dual rate" automático) */
  steerSpeedFalloff: number; // m/s
  motorForce: number; // N, força máxima nas rodas a 0 km/h
  topSpeed: number; // m/s, onde a força do motor chega a 0
  brakeForce: number; // N
  reverseForce: number; // N
  reverseTopSpeed: number; // m/s
  frontDrive: number; // fração da tração no eixo dianteiro
  frontBrake: number; // fração da travagem no eixo dianteiro
  /** distribuição da rigidez anti-rolamento à frente (0..1) */
  frontRollStiffness: number;
  suspensionTime: number; // s, constante de tempo da transferência de carga
  tireB: number; // rigidez Pacejka
  tireC: number; // forma Pacejka
  tireMu: number; // atrito pico base (multiplicado pelo piso)
  /** multiplicadores de grip por eixo (setup: mais grip atrás = carro mais estável) */
  frontGrip: number;
  rearGrip: number;
  /**
   * Estabilizador ("gyro" de direção, comum em RC): contra-brecagem automática
   * proporcional à deriva da traseira. 0 = desligado.
   */
  gyroGain: number;
  dragCoef: number; // N/(m/s)²
  throttleRate: number; // 1/s, rampa do acelerador (teclado)
}

export const BUGGY_1_10: CarParams = {
  mass: 1.75,
  inertia: 0.032,
  cgToFront: 0.165,
  cgToRear: 0.115,
  trackWidth: 0.25,
  cgHeight: 0.04,
  wheelRadius: 0.042,
  halfLength: 0.215,
  halfWidth: 0.145,
  maxSteer: 0.5,
  steerRate: 4.0,
  steerSpeedFalloff: 14,
  motorForce: 26,
  topSpeed: 20,
  brakeForce: 20,
  reverseForce: 10,
  reverseTopSpeed: 4,
  frontDrive: 0.4,
  frontBrake: 0.55,
  frontRollStiffness: 0.55,
  suspensionTime: 0.06,
  tireB: 9,
  tireC: 1.5,
  tireMu: 1.0,
  frontGrip: 1.0,
  rearGrip: 1.25, // traseira com mais grip: o carro não se despista nas trocas rápidas de direção
  gyroGain: 0,
  dragCoef: 0.012,
  throttleRate: 6,
};

export interface CarInput {
  throttle: number; // 0..1
  brake: number; // 0..1 (trava e, parado, faz marcha-atrás)
  steer: number; // -1 (direita) .. 1 (esquerda)
}

/** Estado por roda, exposto para efeitos visuais (pó, marcas) */
export interface WheelState {
  load: number; // N
  slip: number; // 0..1+ quanto está a deslizar (>1 = saturado)
  spin: number; // rad (rotação visual acumulada)
}

const G = 9.81;

export class Car {
  readonly params: CarParams;
  x = 0;
  z = 0;
  yaw = 0;
  vx = 0; // velocidade no mundo
  vz = 0;
  yawRate = 0;
  steer = 0; // ângulo atual das rodas (rad)
  throttle = 0; // acelerador filtrado
  brake = 0;
  /** acelerações no referencial do carro, filtradas (suspensão) */
  accLong = 0;
  accLat = 0;
  readonly wheels: WheelState[] = [0, 1, 2, 3].map(() => ({ load: 0, slip: 0, spin: 0 }));

  // posição das rodas no referencial do carro: FL, FR, RL, RR
  private readonly wx: number[];
  private readonly wy: number[];

  constructor(params: CarParams) {
    this.params = params;
    const a = params.cgToFront;
    const b = params.cgToRear;
    const t = params.trackWidth / 2;
    this.wx = [a, a, -b, -b];
    this.wy = [t, -t, t, -t];
  }

  /** velocidade longitudinal (m/s, positiva para a frente) */
  get forwardSpeed(): number {
    return this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw);
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  reset(x: number, z: number, yaw: number): void {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = this.vz = this.yawRate = 0;
    this.steer = this.throttle = this.brake = 0;
    this.accLong = this.accLat = 0;
  }

  step(dt: number, input: CarInput, surface: Surface): void {
    const p = this.params;
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    // velocidade no referencial do carro
    const u = this.vx * cos - this.vz * sin;
    const v = -this.vx * sin - this.vz * cos;
    const r = this.yawRate;

    // --- comandos (servo e rampa do acelerador) ---
    const steerMax = p.maxSteer / (1 + Math.max(0, Math.abs(u)) / p.steerSpeedFalloff);
    // deriva do carro (β): ângulo entre a frente e a direção do movimento
    const beta = Math.abs(u) > 1 ? Math.atan2(v, Math.abs(u)) : 0;
    const steerTarget = clamp(input.steer * steerMax + p.gyroGain * beta, -p.maxSteer, p.maxSteer);
    const ds = steerTarget - this.steer;
    const maxDs = p.steerRate * dt;
    this.steer += Math.max(-maxDs, Math.min(maxDs, ds));
    this.throttle = approach(this.throttle, input.throttle, p.throttleRate * dt);
    this.brake = approach(this.brake, input.brake, p.throttleRate * 1.5 * dt);

    // --- força longitudinal pedida ao conjunto ---
    let drive = 0; // N, positivo = para a frente
    let brakeF = 0; // N, magnitude de travagem
    if (this.throttle > 0.001) {
      drive = p.motorForce * this.throttle * Math.max(0, 1 - u / p.topSpeed);
    }
    if (this.brake > 0.001) {
      if (u > 0.6) {
        brakeF = p.brakeForce * this.brake;
      } else {
        // ESC em marcha-atrás
        drive -= p.reverseForce * this.brake * Math.max(0, 1 + u / p.reverseTopSpeed);
      }
    }

    // --- cargas nas rodas (estática + transferência) ---
    const L = p.cgToFront + p.cgToRear;
    const mg = p.mass * G;
    const staticF = (mg * p.cgToRear) / L / 2;
    const staticR = (mg * p.cgToFront) / L / 2;
    const dLong = (p.mass * this.accLong * p.cgHeight) / L; // + = carga passa para trás
    const dLat = (p.mass * this.accLat * p.cgHeight) / p.trackWidth; // + = carga passa para a direita
    const dLatF = dLat * p.frontRollStiffness;
    const dLatR = dLat * (1 - p.frontRollStiffness);
    const loads = [
      staticF - dLong / 2 - dLatF / 2,
      staticF - dLong / 2 + dLatF / 2,
      staticR + dLong / 2 - dLatR / 2,
      staticR + dLong / 2 + dLatR / 2,
    ];

    const mu = p.tireMu * surface.grip;
    const B = p.tireB * surface.stiffness;
    const C = p.tireC;
    const cosD = Math.cos(this.steer);
    const sinD = Math.sin(this.steer);

    let fx = 0; // força total no referencial do carro
    let fy = 0;
    let tq = 0;

    for (let i = 0; i < 4; i++) {
      const fz = Math.max(0, loads[i]);
      const front = i < 2;
      // velocidade do ponto de contacto
      const pvx = u - r * this.wy[i];
      const pvy = v + r * this.wx[i];
      // para o referencial da roda
      let wu = pvx;
      let wv = pvy;
      if (front) {
        wu = cosD * pvx + sinD * pvy;
        wv = -sinD * pvx + cosD * pvy;
      }
      // slip angle, com piso de velocidade para estabilidade a baixa velocidade
      const alpha = Math.atan2(wv, Math.max(Math.abs(wu), 1.2));
      const fyMax = mu * (front ? p.frontGrip : p.rearGrip) * fz;
      let fyw = -fyMax * Math.sin(C * Math.atan(B * alpha));

      // força longitudinal desta roda
      const driveShare = front ? p.frontDrive : 1 - p.frontDrive;
      const brakeShare = front ? p.frontBrake : 1 - p.frontBrake;
      let fxw = (drive * driveShare) / 2;
      if (brakeF > 0) fxw -= ((brakeF * brakeShare) / 2) * Math.tanh(wu / 0.3);
      // resistência ao rolamento
      fxw -= surface.rolling * fz * Math.tanh(wu / 0.3);

      // círculo de atrito: quando saturado, o pneu desliza e perde algum grip
      const demand = Math.hypot(fxw, fyw);
      let slip = fyMax > 0 ? demand / fyMax : 0;
      if (demand > fyMax && demand > 0) {
        const limit = fyMax * (surface.slideRatio + (1 - surface.slideRatio) * Math.exp(-(slip - 1) * 3));
        const k = limit / demand;
        fxw *= k;
        fyw *= k;
        // roda bloqueada a travar: o atrito opõe-se à velocidade de deslize
        if (brakeF > 0 && wu > 0.3) {
          const sv = Math.hypot(wu, wv);
          const blend = Math.min(1, (slip - 1) * 2);
          fxw += (-(wu / sv) * limit - fxw) * blend;
          fyw += (-(wv / sv) * limit - fyw) * blend;
        }
      }
      slip = Math.max(slip, Math.abs(alpha) / 0.25);
      this.wheels[i].load = fz;
      this.wheels[i].slip = slip;
      this.wheels[i].spin += (wu / p.wheelRadius) * dt * (fxw > 0 && slip > 1 ? 1.6 : 1);

      // de volta ao referencial do carro
      let bx = fxw;
      let by = fyw;
      if (front) {
        bx = cosD * fxw - sinD * fyw;
        by = sinD * fxw + cosD * fyw;
      }
      fx += bx;
      fy += by;
      tq += this.wx[i] * by - this.wy[i] * bx;
    }

    // arrasto aerodinâmico
    const sp = Math.hypot(u, v);
    fx -= p.dragCoef * u * sp;
    fy -= p.dragCoef * v * sp;

    // --- integração (Euler semi-implícito, no mundo) ---
    const ax = fx / p.mass;
    const ay = fy / p.mass;
    // aceleração para o mundo: a = ax*F + ay*L
    this.vx += (ax * cos - ay * sin) * dt;
    this.vz += (-ax * sin - ay * cos) * dt;
    this.yawRate += (tq / p.inertia) * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.yaw += this.yawRate * dt;

    // aceleração sentida no carro (inclui a centrípeta), filtrada pela suspensão
    const k = 1 - Math.exp(-dt / p.suspensionTime);
    this.accLong += (ax - this.accLong) * k;
    // ay > 0 = aceleração para a esquerda → carga para a direita
    this.accLat += (ay - this.accLat) * k;
  }

  /**
   * Aplica um impulso no ponto (px, pz) do mundo, na direção da normal (nx, nz).
   * Usado nas colisões com as barreiras.
   */
  collide(px: number, pz: number, nx: number, nz: number, penetration: number, restitution: number, friction: number): void {
    const rx = px - this.x;
    const rz = pz - this.z;
    // velocidade do ponto: v + ω × r  (ω segundo +Y)
    const pvx = this.vx + this.yawRate * rz;
    const pvz = this.vz - this.yawRate * rx;
    const vn = pvx * nx + pvz * nz;
    // correção de posição
    this.x += nx * penetration;
    this.z += nz * penetration;
    if (vn >= 0) return;
    const m = this.params.mass;
    const I = this.params.inertia;
    const rn = rz * nx - rx * nz; // (r × n)·Y
    const jn = (-(1 + restitution) * vn) / (1 / m + (rn * rn) / I);
    // tangente
    const tx = -nz;
    const tz = nx;
    const vt = pvx * tx + pvz * tz;
    const rt = rz * tx - rx * tz;
    let jt = -vt / (1 / m + (rt * rt) / I);
    const maxJt = friction * jn;
    jt = Math.max(-maxJt, Math.min(maxJt, jt));
    const jx = nx * jn + tx * jt;
    const jz = nz * jn + tz * jt;
    this.vx += jx / m;
    this.vz += jz / m;
    this.yawRate += (rz * jx - rx * jz) / I;
  }

  /** cantos do chassis no mundo (para colisões) */
  corners(out: number[]): number[] {
    const p = this.params;
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    let k = 0;
    for (const lx of [p.halfLength, -p.halfLength]) {
      for (const ly of [p.halfWidth, -p.halfWidth]) {
        // mundo = lx*F + ly*L
        out[k++] = this.x + lx * cos - ly * sin;
        out[k++] = this.z - lx * sin - ly * cos;
      }
    }
    return out;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function approach(cur: number, target: number, maxDelta: number): number {
  if (cur < target) return Math.min(target, cur + maxDelta);
  return Math.max(target, cur - maxDelta);
}
