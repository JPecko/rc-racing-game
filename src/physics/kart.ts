import type { Surface } from './surfaces';
import type { Vehicle, VehicleBody, VehicleInput, WheelState } from './vehicle';

/**
 * Kart de competição 125 cc 2 tempos de transmissão direta (tipo X30/Rotax).
 *
 * Corpo rígido no plano XZ (x, z, yaw) com quatro pneus slick e:
 *  - **eixo traseiro rígido**: as duas rodas de trás rodam juntas (estado ω).
 *    Numa curva a roda de fora anda mais do que a de dentro, por isso o eixo
 *    "arrasta" — as forças longitudinais das duas opõem-se e travam a rotação
 *    do kart (subviragem típica)
 *  - **levantar a roda traseira de dentro**: chassis rígido, transferência de
 *    carga lateral quase direta (CG alto, com o piloto) mais o "jacking" do
 *    caster (virar a direção põe carga na diagonal exterior). Quando a carga da
 *    roda de dentro chega a 0 ela deixa de arrastar e o kart vira. Não é um
 *    truque: sai das cargas
 *  - **pneus**: Pacejka simplificada com escorregamento combinado (κ e α numa
 *    só "norma"): uma roda bloqueada ou a patinar perde aderência lateral
 *  - **motor**: curva de binário por rpm, embraiagem centrífuga (patina abaixo
 *    de clutchLockRpm), relação fixa, sem caixa nem marcha-atrás; travão-motor
 *    ao levantar o pé
 *  - **marcha-atrás de jogo** (um kart real não tem): parado e com o travão
 *    carregado, ao fim de reverseDelay o eixo recua devagar (como o variador do
 *    RC). Só serve para sair de um pião contra a parede ou da relva
 *  - **travão só atrás**, no eixo: bloquear a curvar faz rodar a traseira
 *
 * A equação do eixo é rígida (pneu muito rígido, inércia pequena): integra-se
 * com subpassos e um passo implícito linearizado (estável a qualquer passo).
 *
 * Convenções iguais às do `Car` (ver vehicle.ts).
 */
export interface KartParams {
  mass: number; // kg, com o piloto
  inertia: number; // kg·m² (guinada)
  cgToFront: number; // m
  cgToRear: number; // m
  trackFront: number; // m, entre centros dos pneus da frente
  trackRear: number; // m
  cgHeight: number; // m
  wheelRadiusFront: number; // m
  wheelRadiusRear: number; // m
  halfLength: number; // m, colisões
  halfWidth: number; // m
  /**
   * Kart elétrico (pistas cobertas): motor elétrico ligado ao eixo por corrente, sem
   * embraiagem (sempre engrenado, binário desde 0 rpm) nem ralenti. `torqueCurve` passa
   * a ser a do motor (binário constante e depois potência constante até ao limitador).
   */
  electric?: boolean;
  /**
   * Kart elétrico de aluguer (Montijo, à imagem dos Sodi): o modelo leva banco de costas
   * altas, arco de segurança e para-choques de aluguer (render/kart/electric.ts).
   */
  rental?: boolean;
  /**
   * Controlo de tração do controlador do motor elétrico: corta o binário quando as rodas
   * de trás patinam mais do que esta razão de escorregamento, ou quando a traseira escorrega
   * de lado mais do que `tractionAngle` (rad). Em falta = sem controlo (o 125).
   */
  tractionSlip?: number;
  tractionAngle?: number;
  /** km/h: o controlo de tração está inteiro até [0] e desaparece até [1] (em falta = sempre) */
  tractionSpeed?: [number, number];
  /**
   * Traseira mais agarrada devagar (manobrar e sair das curvas lentas sem pião): o grip de
   * trás é `lowSpeedRearGrip` até `lowSpeedBlend[0]` km/h e volta a `rearGrip` até [1].
   */
  lowSpeedRearGrip?: number;
  lowSpeedBlend?: [number, number];

  // --- direção (teclado: mesma lógica de filtros do RC, sem gyro) ---
  maxSteer: number; // rad, roda da frente
  steerRate: number; // rad/s, braços do piloto
  steerSpeedFalloff: number; // m/s
  /** limite pela física, como no RC (0 = desligado) */
  steerLimitMargin: number;
  /** fração do ângulo de deriva de pico da frente somada ao limite (o RC usa a diferença frente/trás) */
  steerSlipShare: number;
  steerInputRate: number; // 1/s
  steerInputFalloff: number; // m/s
  steerReturnRate: number; // 1/s
  steerReturnServo: number; // rad/s (teto da velocidade do volante a voltar ao centro, largado)
  /**
   * Regresso ao centro largado: o volante volta como uma mola criticamente
   * amortecida com esta frequência (rad/s): arranca com suavidade, acelera e
   * chega ao centro a abrandar, sem passar nem parar seco
   */
  steerReturnOmega: number;
  steerReleaseDelay: number; // s
  /**
   * Direção pesada devagar: o pneu parado no asfalto resiste ao volante. A mão chega ao
   * ângulo pedido mais devagar (fator steerHeavyFactor com steerLowTable a 1); com
   * velocidade o volante fica mais leve. steerHeavySpeed já não entra (ficou para os ajustes
   * guardados por JSON nos testes)
   */
  steerHeavyFactor: number;
  steerHeavySpeed: number; // m/s
  /**
   * Suavização do volante devagar (s): o ângulo pedido passa por um filtro com
   * esta constante de tempo (× steerLowTable); com a
   * rampa do comando dá um movimento em "S" (arranca e chega com suavidade) em
   * vez de uma rampa seca. Só ao virar: o regresso ao centro fica rápido.
   */
  steerLowSmooth: number;
  /**
   * Quanto do peso (steerHeavyFactor) e da suavização (steerLowSmooth) se aplica a cada
   * velocidade: pares [km/h, fração], interpolados em linha reta (0 = volante solto, como a
   * alta velocidade; 1 = os valores de cima inteiros). Afinado por faixas de tempo até ao
   * batente (ver o comentário em KART_125)
   */
  steerLowTable: [number, number][];
  /**
   * Devagar, a brecagem toda só com tempo: até steerKnee (rad nas rodas; 0,175 ≈ 30°
   * no volante) a mão vira como sempre; daí até ao batente vai a steerSlowRate
   * (rad/s), por isso o máximo só chega a quem fica a virar para esse lado.
   * Inteiro até steerSlowSpeedLo, desaparece até steerSlowSpeedHi (m/s)
   */
  steerKnee: number;
  steerSlowRate: number;
  steerSlowSpeedLo: number;
  steerSlowSpeedHi: number;

  // --- motor e transmissão ---
  /** binário na cambota (N·m) por rpm, por ordem crescente de rpm */
  torqueCurve: [number, number][];
  idleRpm: number;
  /** corte de ignição (rpm) */
  maxRpm: number;
  /** rpm da cambota / rpm do eixo (coroa/pinhão) */
  gearRatio: number;
  driveEfficiency: number;
  /** kg·m², cambota + embraiagem */
  engineInertia: number;
  /** kg·m², eixo + rodas + coroa + disco */
  axleInertia: number;
  /** N·m na cambota de travão-motor com o acelerador fechado, ao corte */
  engineBrake: number;
  /** rpm a que a embraiagem começa a agarrar e a que agarra por completo */
  clutchEngageRpm: number;
  clutchLockRpm: number;
  /** N·m que a embraiagem transmite fechada (acima do binário máximo) */
  clutchTorque: number;
  throttleRate: number; // 1/s

  // --- travão (só atrás, no eixo) ---
  brakeTorque: number; // N·m no eixo, a fundo
  /**
   * Fração do binário que o eixo aguenta antes de bloquear (pelo grip das rodas de
   * trás a direito) até onde vai o travão a fundo: o piloto doseia o pedal, o que
   * o teclado não faz. A direito fica no limite sem bloquear; em curva o pneu já
   * gasta grip de lado, o mesmo binário bloqueia e a traseira solta-se.
   * Sem isto, travar a fundo bloqueava o eixo, a embraiagem abria e o motor caía
   * ao ralenti; de volta ao gás na curva, agarrava como num arranque (pião).
   * 0 = sem limite.
   */
  brakeLockMargin: number;
  /** a margem cresce com a força lateral (√ do uso do grip de lado): em curva o eixo volta a bloquear e a traseira solta-se (trail braking) */
  brakeLockLateral: number;
  brakeRate: number; // 1/s
  brakeReleaseRate: number; // 1/s

  // --- marcha-atrás (ajuda de jogo, não existe num kart real) ---
  /** N·m no eixo com o travão a fundo em marcha-atrás */
  reverseTorque: number;
  reverseTopSpeed: number; // m/s
  /** s parado com o travão carregado até engatar */
  reverseDelay: number;

  // --- pneus ---
  tireMu: number;
  tireB: number; // rigidez lateral
  tireC: number; // forma
  /** rigidez longitudinal (B em κ) */
  tireBx: number;
  loadSensitivity: number;
  frontGrip: number;
  rearGrip: number;
  /** queda pós-pico (como no RC: 1 = Pacejka puro, 0 = mantém o pico) */
  falloff: number;
  dragCoef: number; // N/(m/s)²

  // --- chassis ---
  /** fração da transferência lateral que vai para o eixo da frente */
  frontRollShare: number;
  /** "jacking" do caster: torção diagonal do chassis, N por roda por rad de direção, ÷ (m·g/2) */
  jackGain: number;
  /** s, atraso das cargas (flexão do chassis, pneus) */
  loadLag: number;
}

export const KART_125: KartParams = {
  mass: 165,
  inertia: 55,
  cgToFront: 0.6,
  cgToRear: 0.44, // ~42 % à frente, 58 % atrás
  trackFront: 1.12,
  trackRear: 1.38,
  cgHeight: 0.28,
  wheelRadiusFront: 0.128,
  wheelRadiusRear: 0.14,
  halfLength: 0.93,
  halfWidth: 0.7,

  maxSteer: 0.45,
  steerRate: 3,
  steerSpeedFalloff: 25,
  steerLimitMargin: 1.4,
  steerSlipShare: 0.25,
  steerInputRate: 5,
  steerInputFalloff: 25,
  steerReturnRate: 10,
  // a voltar ao centro: mola amortecida (ω 15 rad/s; teto 3 rad/s na mão, 4 largado): do batente a 90 % em ~0,35 s, curva em "S"
  steerReturnServo: 4,
  steerReturnOmega: 15,
  steerReleaseDelay: 0.07,
  // devagar o volante é mais pesado e suave. Tempo até 90 % do batente (sem o joelho de baixo), por faixas
  // (pedido do utilizador): parado até 20 km/h ~1,0 s; 20–30 km/h ~0,84 s; 31–50 km/h ~0,5 s; acima de
  // 50 km/h igual a antes (~0,3 s). Entre faixas, 2 km/h de transição
  steerHeavyFactor: 0.4,
  steerHeavySpeed: 10,
  steerLowSmooth: 0.32,
  steerLowTable: [
    [0, 0.98], [6, 0.97], [10, 0.959], [14, 0.947], [19, 0.933],
    [21, 0.782], [24, 0.774], [29, 0.761],
    [31, 0.393], [35, 0.383], [40, 0.371], [45, 0.359], [49, 0.349],
    [51, 0],
  ],
  // devagar, dos ~30° de volante (10° nas rodas) ao batente leva ~1,5 s; até 40 km/h, some-se até aos 50
  steerKnee: 0.175,
  steerSlowRate: 0.18,
  steerSlowSpeedLo: 40 / 3.6,
  steerSlowSpeedHi: 50 / 3.6,

  // ×1,14 com a mudança comprida dos 125 km/h: a mesma aceleração a sair das curvas
  // (o gás a fundo com a direção toda virada, devagar, fica com o controlo de tração)
  torqueCurve: [
    [2000, 8],
    [4000, 13.15],
    [6000, 17.37],
    [8000, 20.35],
    [10000, 22.06],
    [11500, 22.29],
    [12500, 21.72],
    [13500, 20],
    [14500, 17.15],
    [15500, 11.43],
    [16000, 0],
  ],
  idleRpm: 2500,
  maxRpm: 16000,
  // mudança mais comprida: máxima ~125 km/h (pedido do utilizador; era ~112)
  gearRatio: 6.3,
  driveEfficiency: 0.92,
  engineInertia: 0.0035,
  axleInertia: 0.12,
  engineBrake: 3,
  clutchEngageRpm: 4500,
  clutchLockRpm: 8500,
  clutchTorque: 26,
  throttleRate: 8,

  brakeTorque: 240,
  brakeLockMargin: 0.95,
  brakeLockLateral: 0.2,
  brakeRate: 8,
  brakeReleaseRate: 15,

  reverseTorque: 80,
  reverseTopSpeed: 3,
  reverseDelay: 0.3,

  tireMu: 2,
  tireB: 14,
  tireC: 1.45,
  tireBx: 10,
  loadSensitivity: 0.15,
  frontGrip: 0.9,
  rearGrip: 1.4,
  // até aos 50 km/h a traseira agarra tanto como a do elétrico (utilizador: "o 125 é muito
  // nervoso"): o peso e os pneus largos atrás, a manobrar e a sair das curvas lentas; volta ao
  // grip de sempre até aos 60 km/h (escorrega nas curvas rápidas). Sem controlo de tração (um
  // 125 não tem; experimentado e retirado a pedido). Travar a fundo em curva solta a traseira
  lowSpeedRearGrip: 1.8,
  lowSpeedBlend: [50, 60],
  falloff: 0.6,
  dragCoef: 0.44,

  frontRollShare: 0.7,
  jackGain: 2.5,
  loadLag: 0.04,
};

const G = 9.81;
/** rpm de patinar da embraiagem até passar a capacidade toda (zona de transição, ver o eixo) */
const CLUTCH_SLIP_BAND = 150;
const RPM = 60 / (2 * Math.PI); // rad/s → rpm
/** subpassos da física do kart por passo do jogo */
const SUBSTEPS = 4;
/** m/s: piso de velocidade nos ângulos e escorregamentos (estabilidade parado) */
const V_FLOOR = 1.5;

export class Kart implements Vehicle {
  readonly params: KartParams;
  readonly body: VehicleBody;
  readonly wheelX: number[];
  readonly wheelY: number[];
  readonly wheels: WheelState[] = [0, 1, 2, 3].map(() => ({ load: 0, slip: 0, spin: 0 }));
  x = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vz = 0;
  yawRate = 0;
  steer = 0;
  steerCmd = 0;
  /** ângulo pedido depois da suavização de baixa velocidade (rad) */
  private steerTarget = 0;
  /** velocidade do volante (rad/s), para o regresso ao centro em mola */
  private steerVel = 0;
  throttle = 0;
  brake = 0;
  bodyPitch = 0;
  bodyRoll = 0;
  bodyHeave = 0;
  /** rad/s do eixo traseiro */
  omega = 0;
  /** rpm do motor */
  rpm = 0;
  /** a embraiagem está fechada (motor e eixo juntos) */
  clutchLocked = false;
  /** acelerações (referencial do kart) tal como chegam às cargas */
  accLong = 0;
  accLat = 0;
  /** rad/s² do eixo no último subpasso (binário que atravessa a embraiagem) */
  private axleAccel = 0;
  /** desliga o levantar da roda (testes: prova que o mecanismo conta) */
  noLift = false;
  /** 1 = eixo rígido (real); 0 = sem arrasto entre as rodas de trás, como um diferencial (testes) */
  axleScrub = 1;
  private handsOff = 0;
  /** marcha-atrás engatada (lógica do variador do RC: nunca a meio de uma travagem) */
  private escReverse = false;
  private brakeWasHeld = false;
  private stoppedTime = 0;
  /** grip de trás deste subpasso (mais alto devagar, se `lowSpeedRearGrip`) */
  private rearGripNow = 1;
  private readonly loads = new Float64Array(4);
  private readonly fxw = new Float64Array(4);
  private readonly fyw = new Float64Array(4);

  constructor(params: KartParams = KART_125) {
    this.params = params;
    const p = params;
    this.rearGripNow = p.rearGrip;
    this.body = {
      mass: p.mass,
      inertia: p.inertia,
      halfLength: p.halfLength,
      halfWidth: p.halfWidth,
      wheelRadius: p.wheelRadiusRear,
      topSpeed: ((p.maxRpm / p.gearRatio) / RPM) * p.wheelRadiusRear,
    };
    const tf = p.trackFront / 2;
    const tr = p.trackRear / 2;
    this.wheelX = [p.cgToFront, p.cgToFront, -p.cgToRear, -p.cgToRear];
    this.wheelY = [tf, -tf, tr, -tr];
    this.reset(0, 0, 0);
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  get forwardSpeed(): number {
    return this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw);
  }

  get reversing(): boolean {
    return this.escReverse && this.brake > 0.001;
  }

  /** a roda traseira de dentro (ou outra qualquer) está no ar */
  /** N, soma das forças laterais dos pneus da frente (só leitura: binário na direção, malha) */
  get frontLateralForce(): number {
    return this.fyw[0] + this.fyw[1];
  }

  get lifted(): boolean[] {
    return this.wheels.map((w) => w.load <= 0);
  }

  reset(x: number, z: number, yaw: number): void {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = this.vz = this.yawRate = 0;
    this.steer = this.steerCmd = this.steerTarget = this.steerVel = this.throttle = this.brake = 0;
    this.handsOff = 0;
    this.escReverse = this.brakeWasHeld = false;
    this.stoppedTime = 0;
    this.omega = 0;
    this.axleAccel = 0;
    this.rpm = this.params.idleRpm;
    this.clutchLocked = false;
    this.accLong = this.accLat = 0;
    this.bodyPitch = this.bodyRoll = this.bodyHeave = 0;
    this.computeLoads();
    for (let i = 0; i < 4; i++) this.wheels[i].load = this.loads[i];
  }

  /** binário do motor na cambota (N·m) a estas rpm, a fundo */
  engineTorque(rpm: number): number {
    const c = this.params.torqueCurve;
    if (rpm <= c[0][0]) return c[0][1];
    for (let i = 1; i < c.length; i++) {
      if (rpm <= c[i][0]) {
        const [r0, t0] = c[i - 1];
        const [r1, t1] = c[i];
        return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
      }
    }
    return 0;
  }

  /** ângulo máximo das rodas com a direção a fundo, à velocidade u (como no RC) */
  steerLimit(u: number, surface: Surface): number {
    const p = this.params;
    let steerMax = p.maxSteer / (1 + Math.abs(u) / p.steerSpeedFalloff);
    if (p.steerLimitMargin > 0 && Math.abs(u) > 1) {
      const mu0 = p.tireMu * surface.grip * Math.min(p.frontGrip, p.rearGrip);
      const L = p.cgToFront + p.cgToRear;
      // ângulo de deriva do pico do pneu da frente: parte dele entra (o kart pede deriva à frente para curvar)
      const alphaPeak = Math.atan(Math.tan(Math.PI / (2 * p.tireC)) / (p.tireB * surface.stiffness));
      steerMax = Math.min(p.maxSteer, p.steerLimitMargin * ((L * mu0 * G) / (u * u)) + p.steerSlipShare * alphaPeak);
    }
    return steerMax;
  }

  step(dt: number, input: VehicleInput, surface: Surface): void {
    const p = this.params;
    const u0 = this.forwardSpeed;
    // --- comandos (uma vez por passo) ---
    const steerMax = this.steerLimit(u0, surface);
    this.handsOff = Math.abs(input.steer) < 0.05 ? this.handsOff + dt : 0;
    const released = clamp((this.handsOff - p.steerReleaseDelay) / 0.05, 0, 1);
    const returning = Math.abs(input.steer) < Math.abs(this.steerCmd) || input.steer * this.steerCmd < 0;
    const baseRate = returning ? p.steerInputRate + (p.steerReturnRate - p.steerInputRate) * released : p.steerInputRate;
    const low = lookup(p.steerLowTable, Math.abs(u0) * 3.6);
    const heavy = 1 - (1 - p.steerHeavyFactor) * low;
    const inRate = (baseRate * (returning ? 1 : heavy)) / (1 + Math.abs(u0) / p.steerInputFalloff);
    this.steerCmd = approach(this.steerCmd, input.steer, inRate * dt);
    const raw = clamp(this.steerCmd * steerMax, -p.maxSteer, p.maxSteer);
    // devagar, ao virar: filtro de 1.ª ordem por cima da rampa (movimento em "S"); a voltar ao centro, direto
    const tau = p.steerLowSmooth * low;
    const away = Math.abs(raw) > Math.abs(this.steerTarget) && raw * this.steerTarget >= 0;
    this.steerTarget = away && tau > 1e-4 ? this.steerTarget + (raw - this.steerTarget) * (1 - Math.exp(-dt / tau)) : raw;
    const target = this.steerTarget;
    const ds = target - this.steer;
    // mola só quando é o piloto a desvirar ou a largar (fica presa até chegar ao alvo);
    // quando é o limite de aderência a encolher com a velocidade, a mão segue-o direto
    const unwinding = (returning || released > 0) && Math.abs(target) <= Math.abs(this.steer) + 1e-6 && target * this.steer >= 0;
    if (unwinding) {
      // a voltar para o centro: mola criticamente amortecida para o alvo (arranque e chegada suaves);
      // teto da mão (steerRate) e, largado, o do auto-alinhamento (steerReturnServo)
      // com velocidade o auto-alinhamento é mais forte: a mola fica mais rápida
      const w = p.steerReturnOmega * (1 + Math.abs(u0) / 25);
      const cap = p.steerRate + (p.steerReturnServo - p.steerRate) * released;
      this.steerVel += (w * w * ds - 2 * w * this.steerVel) * dt;
      this.steerVel = clamp(this.steerVel, -cap, cap);
      const prev = this.steer;
      this.steer += this.steerVel * dt;
      // não passa para o outro lado do alvo
      if ((this.steer - target) * (prev - target) < 0 || Math.abs(this.steer) < Math.abs(target)) {
        this.steer = target;
        this.steerVel = 0;
      }
    } else {
      // a afastar-se do centro, devagar e para lá do joelho: muito mais lento (a brecagem toda pede tempo)
      const away = ds * this.steer > 0 || this.steer === 0;
      const slow = away ? (1 - smoothstep(p.steerSlowSpeedLo, p.steerSlowSpeedHi, Math.abs(u0))) * smoothstep(p.steerKnee - 0.015, p.steerKnee + 0.025, Math.abs(this.steer)) : 0;
      const maxDs = (p.steerRate + (p.steerSlowRate - p.steerRate) * slow) * dt;
      const prev = this.steer;
      this.steer += clamp(ds, -maxDs, maxDs);
      this.steerVel = (this.steer - prev) / dt;
    }
    this.throttle = approach(this.throttle, input.throttle, p.throttleRate * dt);
    this.brake = approach(this.brake, input.brake, (input.brake > this.brake ? p.brakeRate : p.brakeReleaseRate) * dt);
    // marcha-atrás: quem trava a andar fica a travar até largar; engata numa nova
    // pressão com o kart parado, ou ao manter o travão depois de parar (sem gás)
    const brakeHeld = input.brake > 0.05 && input.throttle < 0.05;
    if (!brakeHeld) {
      this.escReverse = false;
      this.stoppedTime = 0;
    } else if (!this.brakeWasHeld) {
      this.escReverse = this.speed < 0.5 && u0 < 0.6;
      this.stoppedTime = 0;
    } else if (!this.escReverse) {
      this.stoppedTime = this.speed < 0.4 ? this.stoppedTime + dt : 0;
      if (this.stoppedTime > p.reverseDelay) this.escReverse = true;
    }
    this.brakeWasHeld = brakeHeld;

    const h = dt / SUBSTEPS;
    for (let k = 0; k < SUBSTEPS; k++) this.substep(h, surface);

    // atitude visual: o chassis quase não mexe; o piloto inclina-se um pouco
    this.bodyPitch = clamp(-this.accLong * 0.002, -0.03, 0.03);
    this.bodyRoll = clamp(this.accLat * 0.0025, -0.05, 0.05);
    this.bodyHeave = 0;
  }

  /**
   * Cargas nas rodas (N) a partir das acelerações filtradas e da direção:
   *  - transferência longitudinal m·a·h/L
   *  - transferência lateral m·a·h repartida pelos eixos (frontRollShare): a roda
   *    de fora de cada eixo ganha M_eixo/t e a de dentro perde o mesmo
   *  - "jacking" do caster: virar a direção torce o chassis na diagonal — a roda
   *    da frente de dentro desce e carrega, a de trás de dentro alivia (e a de
   *    fora de trás carrega); com a transferência lateral, a traseira de dentro
   *    chega a 0 e levanta
   *  - roda no ar: o kart fica em três rodas — a de fora de trás leva o eixo
   *    todo e o resto do momento lateral passa para a frente
   */
  private computeLoads(): void {
    const p = this.params;
    const L = p.cgToFront + p.cgToRear;
    const mg = p.mass * G;
    const dLong = (p.mass * this.accLong * p.cgHeight) / L; // + = para trás
    const axleF = (mg * p.cgToRear) / L - dLong;
    const axleR = (mg * p.cgToFront) / L + dLong;
    // momento lateral (N·m, + = carga para a direita, que é a de fora numa curva à esquerda)
    const M = p.mass * this.accLat * p.cgHeight;
    const dF = (2 * M * p.frontRollShare) / p.trackFront; // diferença direita − esquerda à frente
    const dR = (2 * M * (1 - p.frontRollShare)) / p.trackRear;
    // torção do caster (w > 0 a virar à esquerda: FL e RR carregam, FR e RL aliviam)
    const w = p.jackGain * mg * Math.sin(this.steer) * 0.5;
    const l = this.loads;
    l[0] = axleF / 2 - dF / 2 + w;
    l[1] = axleF / 2 + dF / 2 - w;
    l[2] = axleR / 2 - dR / 2 - w;
    l[3] = axleR / 2 + dR / 2 + w;
    const lowRear = l[2] < l[3] ? 2 : 3;
    if (l[lowRear] < 0 && !this.noLift) {
      // três rodas: a traseira de dentro no ar
      const out = lowRear === 2 ? 3 : 2;
      l[lowRear] = 0;
      l[out] = Math.max(0, axleR);
      // momento que falta, pela frente: dF' = (2M − R·tR·sinal) / tF
      const side = out === 3 ? 1 : -1; // a de fora é a da direita?
      const dF3 = (2 * M - side * l[out] * p.trackRear) / p.trackFront;
      l[0] = axleF / 2 - dF3 / 2;
      l[1] = axleF / 2 + dF3 / 2;
    } else if (l[lowRear] < 1 && this.noLift) {
      // (testes) sem levantar: as duas rodas de trás ficam sempre no chão
      const d = 1 - l[lowRear];
      l[lowRear] += d;
      l[lowRear === 2 ? 3 : 2] -= d;
    }
    for (let i = 0; i < 4; i++) if (l[i] < 0) l[i] = 0;
  }

  /**
   * Força de um pneu no referencial da roda (escorregamento combinado): κ
   * longitudinal, α lateral. Devolve em fxw/fyw[i] e o "slip" normalizado.
   */
  private tire(i: number, fz: number, kappa: number, alpha: number, surface: Surface): number {
    const p = this.params;
    const front = i < 2;
    if (fz <= 0) {
      this.fxw[i] = 0;
      this.fyw[i] = 0;
      return 0;
    }
    const staticLoad = (p.mass * G * (front ? p.cgToRear : p.cgToFront)) / (p.cgToFront + p.cgToRear) / 2;
    const muLoad = Math.max(0.5, 1 - p.loadSensitivity * (fz / staticLoad - 1));
    const D = p.tireMu * surface.grip * muLoad * (front ? p.frontGrip : this.rearGripNow) * fz;
    const sx = p.tireBx * surface.stiffness * kappa;
    const sy = p.tireB * surface.stiffness * Math.tan(alpha);
    const s = Math.hypot(sx, sy);
    if (s < 1e-9) {
      this.fxw[i] = 0;
      this.fyw[i] = 0;
      return 0;
    }
    const C = p.tireC;
    const xPeak = Math.tan(Math.PI / (2 * C));
    let g = Math.sin(C * Math.atan(s));
    if (s > xPeak) g = Math.max(surface.slideRatio, 1 - (1 - g) * p.falloff);
    const F = D * g;
    this.fxw[i] = (F * sx) / s;
    this.fyw[i] = (-F * sy) / s;
    return s / xPeak;
  }

  private substep(dt: number, surface: Surface): void {
    const p = this.params;
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    const u = this.vx * cos - this.vz * sin;
    const v = -this.vx * sin - this.vz * cos;
    const r = this.yawRate;
    this.computeLoads();
    const l = this.loads;
    const cosD = Math.cos(this.steer);
    const sinD = Math.sin(this.steer);
    const rr = p.wheelRadiusRear;
    // devagar: traseira mais agarrada e controlo de tração (as duas coisas somem com a velocidade)
    const kmhNow = Math.abs(u) * 3.6;
    const fade = (b: [number, number] | undefined) => (b ? 1 - smoothstep(b[0], b[1], kmhNow) : 1);
    this.rearGripNow = p.lowSpeedRearGrip ? p.rearGrip + (p.lowSpeedRearGrip - p.rearGrip) * fade(p.lowSpeedBlend) : p.rearGrip;
    let tcScale = 1;
    if (p.tractionSlip && u > 0.5) {
      // patinar: rodas de trás mais rápidas do que o chão
      const kappa = (this.omega * rr - u) / Math.max(u, 1);
      const cutSlip = Math.min(1, Math.max(0, (kappa - p.tractionSlip) / p.tractionSlip));
      // escorregar de lado: ângulo da traseira (velocidade lateral no eixo de trás)
      const rearAngle = Math.abs(Math.atan2(v - r * p.cgToRear, u));
      const a0 = p.tractionAngle ?? Infinity;
      const cutAngle = Math.min(1, Math.max(0, (rearAngle - a0) / a0));
      tcScale = 1 - 0.85 * Math.max(cutSlip, cutAngle) * fade(p.tractionSpeed);
    }

    // --- rodas da frente: rolam livres (sem travão), só força lateral e rolamento ---
    let fx = 0;
    let fy = 0;
    let tq = 0;
    for (let i = 0; i < 2; i++) {
      const pvx = u - r * this.wheelY[i];
      const pvy = v + r * this.wheelX[i];
      const wu = cosD * pvx + sinD * pvy;
      const wv = -sinD * pvx + cosD * pvy;
      const alpha = Math.atan2(wv, Math.max(Math.abs(wu), V_FLOOR));
      const slip = this.tire(i, l[i], 0, alpha, surface);
      const fxw = this.fxw[i] - surface.rolling * l[i] * Math.tanh(wu / 0.5);
      const fyw = this.fyw[i];
      this.wheels[i].slip = slip;
      this.wheels[i].spin += (wu / p.wheelRadiusFront) * dt;
      const bx = cosD * fxw - sinD * fyw;
      const by = sinD * fxw + cosD * fyw;
      fx += bx;
      fy += by;
      tq += this.wheelX[i] * by - this.wheelY[i] * bx;
    }

    // --- eixo traseiro: motor, embraiagem, travão e as duas rodas presas ---
    const ratio = p.gearRatio;
    // rotações do motor que correspondem às do eixo (com sinal: o kart pode recuar)
    const axleRpm = this.omega * ratio * RPM;
    const thr = this.throttle;
    // binário do motor (cambota): a fundo pela curva; fechado, travão-motor; corte acima de maxRpm
    const engT = (rpm: number) => {
      const full = (rpm >= p.maxRpm ? 0 : this.engineTorque(rpm)) * tcScale;
      const drag = p.engineBrake * Math.min(1, rpm / p.maxRpm);
      // ralenti: o carburador segura as rotações
      const idle = rpm < p.idleRpm ? (p.idleRpm - rpm) * 0.01 : 0;
      return thr * full - (1 - thr) * drag + idle;
    };
    // capacidade da embraiagem centrífuga às rotações do motor
    const capacity = (rpm: number) => p.clutchTorque * smoothstep(p.clutchEngageRpm, p.clutchLockRpm, rpm);
    let axleDrive = 0; // N·m no eixo vindos do motor
    let inertia = p.axleInertia;
    const reverse = this.escReverse && this.brake > 0.001;
    // elétrico: motor sempre ligado ao eixo (sem embraiagem)
    if (p.electric) this.clutchLocked = true;
    if (this.clutchLocked && p.electric) {
      this.rpm = Math.abs(axleRpm);
    } else if (this.clutchLocked) {
      this.rpm = axleRpm;
      // abre quando o binário que a atravessa passa do que aguenta a estas rotações: o do
      // motor menos o que acelera a própria cambota (α do eixo do subpasso anterior)
      const through = engT(this.rpm) - p.engineInertia * ratio * this.axleAccel;
      if (this.rpm < p.clutchEngageRpm || Math.abs(through) > capacity(this.rpm)) this.clutchLocked = false;
    }
    if (this.clutchLocked) {
      // motor e eixo juntos
      inertia = p.axleInertia + p.engineInertia * ratio * ratio;
      if (p.electric) {
        // binário para a frente com o acelerador; a regeneração opõe-se sempre ao rodar (também a recuar)
        const full = (this.rpm >= p.maxRpm ? 0 : this.engineTorque(this.rpm)) * tcScale;
        const regen = p.engineBrake * Math.min(1, this.rpm / p.maxRpm) * Math.sign(axleRpm);
        axleDrive = (thr * full - (1 - thr) * regen) * ratio * p.driveEfficiency;
      } else axleDrive = engT(this.rpm) * ratio * p.driveEfficiency;
    } else {
      // embraiagem a patinar: o motor tem a sua própria inércia
      // sentido do patinar: o das rotações; se forem iguais (acabou de abrir), o do binário do motor
      // binário pelo patinar, com uma zona de transição de CLUTCH_SLIP_BAND rpm: com ±capacidade
      // logo à volta de rel = 0 o sentido trocava a cada subpasso (o eixo passava à frente do
      // motor e era travado, e vice-versa) e quase nada passava: o kart ficava num patamar
      // (~55 km/h) com o gás a fundo até se levantar o pé
      const rel = this.rpm - axleRpm;
      const Tc = capacity(this.rpm) * Math.max(-1, Math.min(1, rel / CLUTCH_SLIP_BAND));
      axleDrive = Tc * ratio * p.driveEfficiency;
      const before = this.rpm - axleRpm;
      this.rpm = Math.max(0, this.rpm + ((engT(this.rpm) - Tc) / p.engineInertia) * dt * RPM);
      // as rotações cruzaram as do eixo com a embraiagem a agarrar: fecha. Só um cruzamento a
      // sério: logo depois de abrir (rotações iguais, before = 0) voltava a fechar no mesmo
      // subpasso e, pouco acima de clutchEngageRpm, o kart ficava preso a 30–45 km/h com o gás
      // a fundo (só passava o pouco que a embraiagem aguenta a essas rotações)
      // (ou, a patinar já dentro da zona de transição, quando ela aguenta o binário todo do motor)
      const after = this.rpm - axleRpm;
      const holds = Math.abs(after) < CLUTCH_SLIP_BAND && Math.abs(engT(this.rpm)) < 0.9 * capacity(this.rpm);
      if (this.rpm >= p.clutchEngageRpm && ((before !== 0 && before * after <= 0) || holds)) {
        this.clutchLocked = true;
        this.rpm = axleRpm;
      }
    }

    // forças das rodas de trás em função de ω, e a sua derivada (para o passo implícito)
    const rearForces = (omega: number, out: number[]): void => {
      let sum = 0;
      for (let i = 2; i < 4; i++) {
        const pvx = u - r * this.wheelY[i];
        const pvy = v + r * this.wheelX[i];
        const den = Math.max(Math.abs(pvx), V_FLOOR);
        const kappa = (omega * rr - (u - (u - pvx) * this.axleScrub)) / den;
        const alpha = Math.atan2(pvy, den);
        this.wheels[i].slip = this.tire(i, l[i], kappa, alpha, surface);
        sum += this.fxw[i];
      }
      out[0] = sum;
    };
    const tmp = [0];
    rearForces(this.omega, tmp);
    const F0 = tmp[0];
    const eps = 0.05; // rad/s
    rearForces(this.omega + eps, tmp);
    const dFdw = (tmp[0] - F0) / eps;
    // I·dω/dt = T − r·ΣFx(ω), implícito: Δω = dt·(T − r·F0) / (I + dt·r·dF/dω)
    const net = axleDrive - rr * F0;
    // marcha-atrás: binário para trás direto no eixo (o motor fica ao ralenti, embraiagem aberta)
    const revT = reverse ? -p.reverseTorque * this.brake * Math.max(0, 1 + u / p.reverseTopSpeed) : 0;
    let omega = this.omega + (dt * (net + revT)) / (inertia + dt * rr * Math.max(0, dFdw));
    // travão de atrito no eixo (bloqueia: não inverte o sentido); em marcha-atrás o pedal é o "acelerador"
    let brakeT = reverse ? 0 : p.brakeTorque * this.brake;
    if (p.brakeLockMargin > 0 && brakeT > 0) {
      // o que as rodas de trás aguentam a direito (pico do pneu) com as cargas de agora
      const staticLoad = (p.mass * G * p.cgToFront) / (p.cgToFront + p.cgToRear) / 2;
      let peak = 0;
      for (let i = 2; i < 4; i++) {
        if (l[i] <= 0) continue;
        const muLoad = Math.max(0.5, 1 - p.loadSensitivity * (l[i] / staticLoad - 1));
        peak += p.tireMu * surface.grip * muLoad * this.rearGripNow * l[i];
      }
      const lat = Math.min(1, Math.abs(this.accLat) / (p.tireMu * surface.grip * G));
      brakeT = Math.min(brakeT, peak * rr * (p.brakeLockMargin + p.brakeLockLateral * Math.sqrt(lat)));
    }
    const brakeImp = (brakeT * dt) / inertia;
    if (brakeImp > 0) {
      if (Math.abs(omega) <= brakeImp) omega = 0;
      else omega -= Math.sign(omega) * brakeImp;
    }
    this.axleAccel = (omega - this.omega) / dt;
    this.omega = omega;
    if (this.clutchLocked) this.rpm = p.electric ? Math.abs(this.omega * ratio * RPM) : this.omega * ratio * RPM;

    // forças finais das rodas de trás com o ω novo
    for (let i = 2; i < 4; i++) {
      const pvx = u - r * this.wheelY[i];
      const pvy = v + r * this.wheelX[i];
      const den = Math.max(Math.abs(pvx), V_FLOOR);
      const kappa = (omega * rr - (u - (u - pvx) * this.axleScrub)) / den;
      const alpha = Math.atan2(pvy, den);
      this.wheels[i].slip = this.tire(i, l[i], kappa, alpha, surface);
      const bx = this.fxw[i] - surface.rolling * l[i] * Math.tanh(pvx / 0.5);
      const by = this.fyw[i];
      fx += bx;
      fy += by;
      tq += this.wheelX[i] * by - this.wheelY[i] * bx;
      this.wheels[i].spin += omega * dt;
    }
    for (let i = 0; i < 4; i++) this.wheels[i].load = l[i];

    // arrasto aerodinâmico
    const sp = Math.hypot(u, v);
    fx -= p.dragCoef * u * sp;
    fy -= p.dragCoef * v * sp;

    const ax = fx / p.mass;
    const ay = fy / p.mass;
    this.vx += (ax * cos - ay * sin) * dt;
    this.vz += (-ax * sin - ay * cos) * dt;
    this.yawRate += (tq / p.inertia) * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.yaw += this.yawRate * dt;
    // cargas: acelerações com o atraso do chassis
    const k = 1 - Math.exp(-dt / p.loadLag);
    this.accLong += (ax - this.accLong) * k;
    this.accLat += (ay - this.accLat) * k;
  }

  /** impulso de colisão (igual ao do Car) */
  collide(px: number, pz: number, nx: number, nz: number, penetration: number, restitution: number, friction: number): void {
    const rx = px - this.x;
    const rz = pz - this.z;
    const pvx = this.vx + this.yawRate * rz;
    const pvz = this.vz - this.yawRate * rx;
    const vn = pvx * nx + pvz * nz;
    this.x += nx * penetration;
    this.z += nz * penetration;
    if (vn >= 0) return;
    const m = this.params.mass;
    const I = this.params.inertia;
    const rn = rz * nx - rx * nz;
    const jn = (-(1 + restitution) * vn) / (1 / m + (rn * rn) / I);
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

  corners(out: number[]): number[] {
    const p = this.params;
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    let k = 0;
    for (const lx of [p.halfLength, -p.halfLength]) {
      for (const ly of [p.halfWidth, -p.halfWidth]) {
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

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** interpolação linear numa tabela [x, y] por ordem crescente de x (fora dela, o valor da ponta) */
function lookup(t: [number, number][], x: number): number {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (x <= t[i][0]) {
      const [x0, y0] = t[i - 1];
      const [x1, y1] = t[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return t[t.length - 1][1];
}

/**
 * Kart elétrico de pista coberta (aluguer/competição indoor): mais pesado (baterias),
 * velocidade máxima 80 km/h (limitador do motor), mas binário cheio desde parado —
 * arranca e sai das curvas lentas com mais força e mais direto do que o 125 (acelerador
 * elétrico sem embraiagem a patinar). Pneus mais duros (pista coberta, muitas voltas):
 * um pouco menos de grip, com a traseira bem mais presa: é fácil de conduzir (foge de frente,
 * não faz pião ao acelerar com o volante virado nem a travar em curva). Para-choques em toda
 * a volta: mais largo e mais comprido nas colisões.
 */
export const KART_ELECTRIC: KartParams = {
  ...KART_125,
  electric: true,
  mass: 190,
  inertia: 63,
  halfLength: 1.02,
  halfWidth: 0.88,
  // motor: ~43 N·m até 4700 rpm (≈54 km/h), depois ~21 kW constantes; limitador às 7000 (80 km/h)
  torqueCurve: [
    // ×1,25 com a mudança para 100 km/h: o mesmo empurrão nas rodas a arrancar
    [0, 53.8],
    [4700, 53.8],
    [5300, 47.6],
    [5900, 42.8],
    [6500, 38.9],
    [6800, 36.3],
    [6960, 25],
    [7000, 0],
  ],
  idleRpm: 0,
  maxRpm: 7000,
  // 7000 rpm ↔ 100 km/h com a roda de trás de 0,14 m (pedido do utilizador; era 80)
  gearRatio: (7000 / (60 / (2 * Math.PI))) / (100 / 3.6 / 0.14),
  driveEfficiency: 0.95,
  engineInertia: 0.012,
  // travagem regenerativa leve ao levantar o pé
  engineBrake: 5,
  throttleRate: 16,
  // travão hidráulico maior (mais 25 kg para parar)
  brakeTorque: 290,
  // pneus de pista coberta afinados para ser fácil: menos grip no total, mas a traseira muito
  // mais presa do que no 125 (o binário cheio à saída das curvas lentas, com o volante todo
  // virado, não a solta) — foge de frente antes de rodar. Com 1,45 atrás dava pião com
  // demasiada facilidade (utilizador: "super difícil de conduzir")
  tireMu: 1.9,
  frontGrip: 0.88,
  rearGrip: 1.8,
  // travar a fundo em curva não bloqueia mais o eixo do que a direito (não solta a traseira)
  brakeLockMargin: 0.9,
  brakeLockLateral: 0,
  // controlo de tração: corta a partir de 8 % de patinagem ou de ~6° de traseira a escorregar
  tractionSlip: 0.08,
  tractionAngle: 0.1,
};

/**
 * Kart elétrico de aluguer (Montijo; referência: o Sodi RSX2): 186 kg só o kart, com as
 * baterias, e o piloto por cima. O motor tem binário desde parado mas vem limitado como num
 * aluguer: ~62 km/h de máxima e 0–50 km/h em ~3,7 s (o elétrico da pista coberta faz 2,3 s).
 * Pneus de aluguer duros: menos aderência do que os outros dois, a soltar-se mais cedo e aos
 * poucos (a traseira menos presa do que no elétrico, mais do que no 125). Sem controlo de
 * tração (um aluguer não o tem); travão atrás, forte para o peso.
 */
export const KART_RENTAL: KartParams = {
  ...KART_ELECTRIC,
  rental: true,
  mass: 240,
  inertia: 80,
  halfLength: 1.05,
  halfWidth: 0.9,
  // ~28 N·m até 4800 rpm, depois a cair até ao limitador (7000 rpm ≈ 62 km/h)
  torqueCurve: [
    [0, 28],
    [4800, 28],
    [5800, 21],
    [6500, 14.5],
    [6900, 8.5],
    [7000, 0],
  ],
  gearRatio: (7000 / (60 / (2 * Math.PI))) / (62 / 3.6 / 0.14),
  engineBrake: 4,
  throttleRate: 10,
  brakeTorque: 300,
  tireMu: 1.7,
  frontGrip: 0.88,
  rearGrip: 1.5,
  tractionSlip: undefined,
  tractionAngle: undefined,
  tractionSpeed: undefined,
};
