import type { Surface } from './surfaces';
import type { Vehicle, VehicleBody, VehicleInput, WheelState } from './vehicle';

export type { WheelState } from './vehicle';

/**
 * Modelo de dinâmica de um carro RC (buggy 1/10 4WD por omissão).
 *
 * Corpo rígido no plano XZ com 3 graus de liberdade (x, z, yaw), quatro pneus
 * independentes com:
 *  - força lateral pela "Magic Formula" de Pacejka simplificada (slip angle)
 *  - força longitudinal do motor/travão repartida pelos eixos (4WD)
 *  - círculo de atrito combinado (acelerar em curva tira aderência lateral)
 *  - transferência de carga longitudinal e lateral pela suspensão: massa suspensa
 *    com mola e amortecedor (2.ª ordem, ligeiramente subamortecida) em arfagem e
 *    rolamento — a carga chega depressa ao travar, passa um pouco e devolve ao largar
 *  - travão do variador com repartição por eixo, que só bloqueia as rodas se se
 *    pedir bem mais do que o pneu tem livre (travar a curvar ainda deixa virar)
 *  - ESC "Fwd/Brk/Rev": não engata a marcha-atrás enquanto se trava a andar
 *  - estabilizador de deriva (dβ/dt) que torna as derivas apanháveis no teclado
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
  /**
   * Limite de direção pela física (para o teclado, que é tudo ou nada). A fundo, as
   * rodas da frente viram o ângulo que, em regime, faz a curva mais apertada que o
   * grip permite a esta velocidade: L·μg/u² + (deriva de pico à frente − atrás),
   * vezes esta margem (>1 deixa provocar a derrapagem). 0 = desligado (usa só
   * steerSpeedFalloff).
   */
  steerLimitMargin: number;
  /**
   * "Velocidade de direção" do rádio (ST speed): rapidez com que o comando vai de 0
   * a 100% (1/s) parado; a velocidade, mais devagar (÷ 1 + u/steerInputFalloff).
   * Um degrau instantâneo de direção a alta velocidade faz a guinada disparar antes
   * de a traseira ganhar aderência.
   */
  steerInputRate: number;
  steerInputFalloff: number; // m/s
  /**
   * 1/s, rampa do comando quando volta ao centro (largar a tecla): mais rápida do
   * que a de virar — o carro endireita logo, como o volante de mola do rádio.
   */
  steerReturnRate: number;
  /** rad/s, servo a voltar ao centro (as rodas endireitam mais depressa do que viram) */
  steerReturnServo: number;
  /**
   * s: a direção só conta como "largada" (retorno rápido + gyro) depois de a tecla
   * estar solta este tempo — os toques curtos de quem dosa a curva ao teclado não
   * tiram brecagem.
   */
  steerReleaseDelay: number;
  motorForce: number; // N, força máxima nas rodas a 0 km/h
  topSpeed: number; // m/s, onde a força do motor chega a 0
  brakeForce: number; // N
  reverseForce: number; // N
  reverseTopSpeed: number; // m/s
  /** s com o travão premido e o carro parado até engatar a marcha-atrás */
  reverseDelay: number;
  /** N, travão-motor do variador quando o acelerador está solto */
  dragBrake: number;
  frontDrive: number; // fração da tração no eixo dianteiro
  frontBrake: number; // fração da travagem no eixo dianteiro
  /**
   * Quanto o travão pode pedir além do grip livre do pneu (fração do grip), com o
   * pneu a dar toda a força lateral. Escala com a parte do grip gasta de lado: a
   * direito o travão do variador fica no limite sem bloquear (a força cai quando a
   * roda abranda); a curvar pede mais do que sobra e o pneu desliza. 0 = nunca
   * bloqueia (tipo ABS); 1 = bloqueia como um travão de disco.
   */
  brakeLock: number;
  /**
   * Idem para o eixo traseiro. Mais alto do que à frente deixa o travão "pedir" à
   * traseira mais do que ela tem livre em curva: a traseira solta-se um pouco e o
   * carro roda para dentro ao travar a curvar (trail braking).
   */
  rearBrakeLock: number;
  /** distribuição da rigidez anti-rolamento à frente (0..1) */
  frontRollStiffness: number;
  /** Hz, frequência natural da massa suspensa em arfagem (mergulho ao travar) */
  pitchFreq: number;
  /** Hz, idem em rolamento */
  rollFreq: number;
  /** fator de amortecimento ζ dos amortecedores (< 1: passa um pouco e volta) */
  suspensionDamping: number;
  /**
   * Fração da transferência de carga que passa logo aos pneus, sem passar pelas
   * molas (massa não suspensa, geometria anti-afundamento dos braços).
   */
  suspensionDirect: number;
  tireB: number; // rigidez Pacejka
  tireC: number; // forma Pacejka
  tireMu: number; // atrito pico base (multiplicado pelo piso)
  /**
   * Sensibilidade à carga: o coeficiente de atrito desce com a carga
   * (μ = μ0·(1 − k·(Fz/Fz_estática − 1))). Torna a transferência de peso real:
   * o eixo que carrega mais em curva perde grip relativo e a traseira aliviada
   * na travagem não fica sem aderência de repente.
   */
  loadSensitivity: number;
  /** multiplicadores de grip por eixo (setup: mais grip atrás = carro mais estável) */
  frontGrip: number;
  rearGrip: number;
  /**
   * Quanto da queda pós-pico da curva de Pacejka se mantém, por eixo (1 = Pacejka
   * puro, 0 = o pneu mantém o grip máximo depois do pico, >1 = cai mais).
   * Pneus traseiros largos de pinos em terra perdem pouco ao deslizar: o carro
   * escorrega de traseira mas apanha-se; os dianteiros estreitos "arrastam" mais.
   */
  frontFalloff: number;
  rearFalloff: number;
  /** multiplicador da rigidez de deriva (B) por eixo */
  frontStiffness: number;
  rearStiffness: number;
  /**
   * Estabilizador ("gyro" de direção, comum em RC): contra-brecagem automática
   * proporcional à deriva da traseira. 0 = desligado.
   */
  gyroGain: number;
  /**
   * Gyro de guinada do recetor (rad de direção por rad/s de guinada), como os
   * AVC/TSM dos rádios RC: o ganho é máximo com o stick ao centro e cai a zero com
   * o stick a fundo — nunca luta contra o piloto, mas quando ele larga a direção o
   * carro deixa de rodar e endireita.
   */
  yawGyroGain: number;
  /**
   * Amortecimento da deriva, como os estabilizadores dos recetores RC (AVC/TSM):
   * contra-brecagem proporcional a dβ/dt (rad por rad/s). Não mexe na deriva
   * constante (o carro continua a escorregar), só trava a rotação brusca que a
   * troca rápida de direção no teclado provoca.
   */
  stabilityGain: number;
  dragCoef: number; // N/(m/s)²
  throttleRate: number; // 1/s, rampa do acelerador (teclado)
  /** 1/s, rampa do travão (o travão do variador morde quase logo) */
  brakeRate: number;
  /** 1/s, rampa a largar o travão */
  brakeReleaseRate: number;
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
  steerRate: 6.0,
  steerSpeedFalloff: 14,
  steerLimitMargin: 1.8,
  steerInputRate: 20,
  steerInputFalloff: 14,
  steerReturnRate: 25,
  steerReturnServo: 10,
  steerReleaseDelay: 0.07,
  motorForce: 26,
  topSpeed: 20,
  brakeForce: 30, // muito acima do grip: a travagem fica limitada pelos pneus (~1.2 g em terra)
  reverseForce: 10,
  reverseTopSpeed: 4,
  reverseDelay: 0.3,
  dragBrake: 0,
  frontDrive: 0.4,
  frontBrake: 0.55,
  brakeLock: 0.15,
  rearBrakeLock: 0.3, // a traseira solta-se um pouco ao travar a curvar
  frontRollStiffness: 0.7,
  pitchFreq: 4,
  rollFreq: 4.5,
  suspensionDamping: 0.5,
  suspensionDirect: 0.25,
  tireB: 9,
  tireC: 1.5,
  tireMu: 1.0,
  loadSensitivity: 0.35,
  frontGrip: 1.0,
  rearGrip: 1.0,
  frontFalloff: 1.25,
  rearFalloff: 0,
  frontStiffness: 1,
  rearStiffness: 1.3, // pneus traseiros mais largos: respondem mais depressa e seguram a traseira
  gyroGain: 0,
  yawGyroGain: 0.3,
  stabilityGain: 0, // desligado: lutava contra o piloto ao travar e virar
  dragCoef: 0.012,
  throttleRate: 6,
  brakeRate: 30, // ~35 ms até travar a fundo: o travão do variador é direto
  brakeReleaseRate: 25,
};

export type CarInput = VehicleInput;

const G = 9.81;

export class Car implements Vehicle {
  readonly params: CarParams;
  x = 0;
  z = 0;
  yaw = 0;
  vx = 0; // velocidade no mundo
  vz = 0;
  yawRate = 0;
  steer = 0; // ângulo atual das rodas (rad)
  /** comando de direção do rádio, -1..1, depois da "velocidade de direção" */
  steerCmd = 0;
  /** s com a tecla de direção solta */
  private handsOff = 0;
  throttle = 0; // acelerador filtrado
  brake = 0;
  /**
   * acelerações no referencial do carro tal como chegam às cargas dos pneus
   * (através da suspensão)
   */
  accLong = 0;
  accLat = 0;
  /**
   * estado da suspensão: deflexão das molas em arfagem/rolamento, em unidades de
   * aceleração (a deflexão que, em regime, equilibra essa aceleração), e a sua derivada
   */
  private suspLong = 0;
  private suspLongV = 0;
  private suspLat = 0;
  private suspLatV = 0;
  /**
   * Atitude da carroçaria sobre a suspensão (rad), para o desenho do carro:
   * bodyPitch > 0 = frente baixa (mergulho ao travar), bodyRoll > 0 = inclina para a
   * direita (curva à esquerda); bodyHeave (m) > 0 = carroçaria sobe.
   */
  bodyPitch = 0;
  bodyRoll = 0;
  bodyHeave = 0;
  /** estado do variador (ESC): modo marcha-atrás e tempo parado com o travão premido */
  private escReverse = false;
  private brakeWasHeld = false;
  private stoppedTime = 0;
  /** aceleração lateral do último passo, sem filtro */
  private ayRaw = 0;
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

  /** massa e medidas para as colisões, o som e os efeitos (os próprios parâmetros) */
  get body(): VehicleBody {
    return this.params;
  }

  get wheelX(): readonly number[] {
    return this.wx;
  }

  get wheelY(): readonly number[] {
    return this.wy;
  }

  /** velocidade longitudinal (m/s, positiva para a frente) */
  get forwardSpeed(): number {
    return this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw);
  }

  /** o variador está em marcha-atrás (útil para luzes/HUD) */
  get reversing(): boolean {
    return this.escReverse && this.brake > 0.001;
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  /** ângulo máximo das rodas da frente (rad) com a direção a fundo, à velocidade u */
  steerLimit(u: number, surface: Surface): number {
    const p = this.params;
    let steerMax = p.maxSteer / (1 + Math.abs(u) / p.steerSpeedFalloff);
    if (p.steerLimitMargin > 0 && Math.abs(u) > 1) {
      const mu0 = p.tireMu * surface.grip * Math.min(p.frontGrip, p.rearGrip);
      const xP = Math.tan(Math.PI / (2 * p.tireC)) / (p.tireB * surface.stiffness);
      const slipDiff = Math.max(0, xP / p.frontStiffness - xP / p.rearStiffness);
      const L = p.cgToFront + p.cgToRear;
      steerMax = Math.min(p.maxSteer, p.steerLimitMargin * ((L * mu0 * G) / (u * u) + slipDiff));
    }
    return steerMax;
  }

  reset(x: number, z: number, yaw: number): void {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = this.vz = this.yawRate = 0;
    this.steer = this.steerCmd = this.throttle = this.brake = 0;
    this.handsOff = 0;
    this.accLong = this.accLat = this.ayRaw = 0;
    this.suspLong = this.suspLongV = this.suspLat = this.suspLatV = 0;
    this.bodyPitch = this.bodyRoll = this.bodyHeave = 0;
    this.escReverse = this.brakeWasHeld = false;
    this.stoppedTime = 0;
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
    const steerMax = this.steerLimit(u, surface);
    // comando do rádio com "velocidade de direção" (mais lenta a alta velocidade)
    // a voltar ao centro (a largar, ou a meio de inverter) usa a rampa de retorno
    this.handsOff = Math.abs(input.steer) < 0.05 ? this.handsOff + dt : 0;
    // 0 → 1 a partir do momento em que a tecla conta como largada
    const released = clamp((this.handsOff - p.steerReleaseDelay) / 0.05, 0, 1);
    const returning = Math.abs(input.steer) < Math.abs(this.steerCmd) || input.steer * this.steerCmd < 0;
    const baseRate = returning ? p.steerInputRate + (p.steerReturnRate - p.steerInputRate) * released : p.steerInputRate;
    const inRate = baseRate / (1 + Math.abs(u) / p.steerInputFalloff);
    this.steerCmd = approach(this.steerCmd, input.steer, inRate * dt);
    // deriva do carro (β): ângulo entre a frente e a direção do movimento
    const beta = Math.abs(u) > 1 ? Math.atan2(v, Math.abs(u)) : 0;
    // dβ/dt = a_y/u − r (a_y medida no carro): > 0 quando a traseira foge para a direita.
    // Só atua a andar para a frente e ganha força entre 2 e 8 m/s (a baixa velocidade
    // o carro não se despista e a correção só atrapalhava nos ganchos).
    const stabFade = clamp((u - 2) / 6, 0, 1);
    const betaRate = stabFade > 0 ? (this.ayRaw / u - r) * stabFade : 0;
    // gyro de guinada: ganho total com o stick ao centro, nenhum com o stick a fundo
    // (conta a posição pedida pelo piloto, não a rampa: ao virar não atrasa a entrada)
    const hands = released;
    const yawGyro = u > 2 ? -p.yawGyroGain * r * hands * hands * Math.min(1, (u - 2) / 4) : 0;
    const steerTarget = clamp(
      this.steerCmd * steerMax + p.gyroGain * beta + p.stabilityGain * betaRate + yawGyro,
      -p.maxSteer,
      p.maxSteer,
    );
    const ds = steerTarget - this.steer;
    // servo: mais rápido quando as rodas vão para o centro
    const toCentre = ds * this.steer < 0;
    const maxDs = (toCentre ? p.steerRate + (p.steerReturnServo - p.steerRate) * released : p.steerRate) * dt;
    this.steer += Math.max(-maxDs, Math.min(maxDs, ds));
    this.throttle = approach(this.throttle, input.throttle, p.throttleRate * dt);
    // o travão sobe com a rampa e solta-se depressa
    this.brake = approach(this.brake, input.brake, (input.brake > this.brake ? p.brakeRate : p.brakeReleaseRate) * dt);

    // --- força longitudinal pedida ao conjunto ---
    let drive = 0; // N, positivo = para a frente
    let brakeF = 0; // N, magnitude de travagem
    if (this.throttle > 0.001) {
      drive = p.motorForce * this.throttle * Math.max(0, 1 - u / p.topSpeed);
    }
    // ESC tipo "Fwd/Brk/Rev": quem trava a andar fica em modo travão até largar a tecla
    // (nunca entra em marcha-atrás a meio de uma curva ou de um pião). A marcha-atrás
    // engata numa nova pressão com o carro parado, ou ao manter o travão depois de parar.
    const brakeHeld = input.brake > 0.05;
    if (!brakeHeld) {
      this.escReverse = false;
      this.stoppedTime = 0;
    } else if (!this.brakeWasHeld) {
      this.escReverse = this.speed < 0.5 && u < 0.6;
      this.stoppedTime = 0;
    } else if (!this.escReverse) {
      this.stoppedTime = this.speed < 0.4 ? this.stoppedTime + dt : 0;
      if (this.stoppedTime > p.reverseDelay) this.escReverse = true;
    }
    this.brakeWasHeld = brakeHeld;
    if (this.brake > 0.001) {
      if (this.escReverse) {
        drive -= p.reverseForce * this.brake * Math.max(0, 1 + u / p.reverseTopSpeed);
      } else {
        brakeF = p.brakeForce * this.brake;
      }
    } else if (this.throttle < 0.05 && !this.escReverse) {
      // travão-motor ("drag brake") do variador ao largar o acelerador
      brakeF = p.dragBrake * (1 - this.throttle / 0.05);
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
    const xPeak = Math.tan(Math.PI / (2 * C)); // B·α no pico da curva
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
      const fzRef = front ? staticF : staticR;
      const muLoad = Math.max(0.5, 1 - p.loadSensitivity * (fz / fzRef - 1));
      const fyMax = mu * muLoad * (front ? p.frontGrip : p.rearGrip) * fz;
      const sx = B * (front ? p.frontStiffness : p.rearStiffness) * Math.abs(alpha);
      let g = Math.sin(C * Math.atan(sx));
      if (sx > xPeak) g = 1 - (1 - g) * (front ? p.frontFalloff : p.rearFalloff);
      let fyw = -fyMax * g * Math.sign(alpha);

      // força longitudinal desta roda
      const driveShare = front ? p.frontDrive : 1 - p.frontDrive;
      const brakeShare = front ? p.frontBrake : 1 - p.frontBrake;
      let fxw = (drive * driveShare) / 2;
      let brakeW = 0;
      if (brakeF > 0) {
        // travão do motor (ESC): a força cai quando a roda abranda, por isso só bloqueia
        // a roda se o pedido passar bem do que o pneu ainda tem livre depois da força lateral
        // A margem para bloquear cresce com o grip gasto de lado: a direito o travão
        // fica no limite do pneu (o carro trava a direito sem a traseira fugir); a curvar
        // pede mais do que sobra e o pneu desliza (a traseira solta-se: trail braking).
        const free = Math.sqrt(Math.max(0, fyMax * fyMax - fyw * fyw));
        const latUse = fyMax > 0 ? Math.sqrt(Math.min(1, Math.abs(fyw) / fyMax)) : 0;
        brakeW = Math.min((brakeF * brakeShare) / 2, free + (front ? p.brakeLock : p.rearBrakeLock) * fyMax * latUse);
        fxw -= brakeW * Math.tanh(wu / 0.3);
      }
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
        if (brakeW > 0 && Math.abs(wu) > 0.3) {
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
    this.ayRaw = ay;
    // aceleração para o mundo: a = ax*F + ay*L
    this.vx += (ax * cos - ay * sin) * dt;
    this.vz += (-ax * sin - ay * cos) * dt;
    this.yawRate += (tq / p.inertia) * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.yaw += this.yawRate * dt;

    // --- suspensão: massa suspensa sobre molas e amortecedores ---
    // A aceleração sentida no carro (inclui a centrípeta) faz um momento m·h·a na
    // carroçaria; as molas (k) e os amortecedores (c) respondem. Em unidades de
    // aceleração (q = k·θ/(m·h)): q'' = ω²(a − q) − 2ζω·q'. Os pneus recebem a força
    // das molas mais a dos amortecedores, k·θ + c·θ' ∝ q + (2ζ/ω)·q' — em regime dá a
    // transferência estática m·a·h/L; num degrau de travagem chega depressa, passa um
    // pouco (ζ < 1) e ao largar a frente sobe e volta.
    const z = p.suspensionDamping;
    const wP = 2 * Math.PI * p.pitchFreq;
    const wR = 2 * Math.PI * p.rollFreq;
    // Euler semi-implícito (estável com ω·dt ≪ 2; a 1/360 s, ω·dt ≈ 0.08)
    this.suspLongV += (wP * wP * (ax - this.suspLong) - 2 * z * wP * this.suspLongV) * dt;
    this.suspLong += this.suspLongV * dt;
    // ay > 0 = aceleração para a esquerda → carga para a direita
    this.suspLatV += (wR * wR * (ay - this.suspLat) - 2 * z * wR * this.suspLatV) * dt;
    this.suspLat += this.suspLatV * dt;
    const d = p.suspensionDirect;
    this.accLong = d * ax + (1 - d) * (this.suspLong + ((2 * z) / wP) * this.suspLongV);
    this.accLat = d * ay + (1 - d) * (this.suspLat + ((2 * z) / wR) * this.suspLatV);
    // atitude da carroçaria = deflexão das molas (exagerada para se notar no ecrã)
    this.bodyPitch = clamp(-this.suspLong * 0.006, -0.11, 0.11);
    this.bodyRoll = clamp(this.suspLat * 0.007, -0.11, 0.11);
    // a carroçaria afunda um pouco quando carrega nas molas (travar, curvar)
    this.bodyHeave = -0.03 * Math.abs(this.bodyPitch) - 0.02 * Math.abs(this.bodyRoll);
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
