import type { Surface } from './surfaces';

/**
 * O que o resto do jogo (colisões, pisos, câmaras, som, efeitos) precisa de saber
 * de um veículo, seja o buggy RC (`Car`) ou o kart. A dinâmica de cada um fica na
 * sua classe; aqui só o estado e a geometria comuns.
 *
 * Convenções (iguais às do `Car`): ψ (yaw) positivo = rodar para a esquerda;
 * frente F = (cos ψ, −sin ψ); esquerda L = (−sin ψ, −cos ψ); no referencial do
 * veículo x = frente, y = esquerda.
 */
export interface VehicleInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (direita) .. 1 (esquerda)
}

/** estado por roda, exposto para efeitos visuais (pó, marcas) e som */
export interface WheelState {
  load: number; // N
  slip: number; // 0..1+ quanto está a deslizar (>1 = saturado)
  spin: number; // rad (rotação visual acumulada)
}

/** massa e medidas usadas fora da dinâmica (colisões, som, efeitos) */
export interface VehicleBody {
  mass: number; // kg
  inertia: number; // kg·m² (guinada)
  halfLength: number; // m, caixa de colisão
  halfWidth: number; // m
  wheelRadius: number; // m
  /** m/s, velocidade máxima nominal (som, perfis de velocidade) */
  topSpeed: number;
}

export interface Vehicle {
  readonly body: VehicleBody;
  /** posição das rodas no referencial do veículo: FL, FR, RL, RR (x = frente, y = esquerda) */
  readonly wheelX: readonly number[];
  readonly wheelY: readonly number[];
  readonly wheels: WheelState[];
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  yawRate: number;
  /** ângulo atual das rodas da frente (rad) */
  steer: number;
  /** acelerador e travão filtrados (0..1) */
  throttle: number;
  brake: number;
  /** atitude visual da carroçaria (rad, m) */
  bodyPitch: number;
  bodyRoll: number;
  bodyHeave: number;
  readonly speed: number;
  /** velocidade longitudinal (m/s, positiva para a frente) */
  readonly forwardSpeed: number;
  /** a andar em marcha-atrás (luzes, som) */
  readonly reversing: boolean;
  step(dt: number, input: VehicleInput, surface: Surface): void;
  reset(x: number, z: number, yaw: number): void;
  /** impulso de colisão no ponto (px, pz) segundo a normal (nx, nz) */
  collide(px: number, pz: number, nx: number, nz: number, penetration: number, restitution: number, friction: number): void;
  /** cantos da caixa de colisão no mundo */
  corners(out: number[]): number[];
}
