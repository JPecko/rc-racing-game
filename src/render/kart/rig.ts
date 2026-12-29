import type * as THREE from 'three';

/**
 * Contrato entre o kart (kartModel.ts / kartMesh.ts) e o piloto (driverRig.ts).
 * O kart diz onde estão o banco, o volante e os pedais; o piloto é montado
 * por cima e recebe a cada frame o estado da condução. Assim a malha do kart
 * e a do piloto podem evoluir à parte.
 *
 * Coordenadas: referencial do chassis do kart (+X frente, +Y cima, +Z direita,
 * origem no chão por baixo do CG). O piloto vive dentro do grupo do chassis,
 * portanto acompanha a inclinação quando a roda de trás levanta.
 */
export interface KartAnchors {
  /** ponto H (bacia) no banco */
  hip: THREE.Vector3;
  /** centro do volante */
  steeringHub: THREE.Vector3;
  /** base do volante: o X local é o eixo da coluna (a rotação do volante é à volta dele) */
  steeringBasis: THREE.Matrix4;
  /** raio do aro do volante (m, ao centro do tubo) */
  steeringRadius: number;
  /** onde as mãos agarram o aro, no referencial do volante antes da rotação (esquerda, direita) */
  grips: readonly [THREE.Vector3, THREE.Vector3];
  /** pedais: travão (pé esquerdo) e acelerador (pé direito), ponto de apoio do pé em repouso */
  brakePedal: THREE.Vector3;
  throttlePedal: THREE.Vector3;
  /** curso dos pedais (rad à volta do eixo Z do pedal, a fundo) */
  pedalTravel: number;
  /** centro do capacete (a câmara de bordo fica lá dentro) */
  helmetCentre: THREE.Vector3;
}

/** estado da condução a cada frame (o que o piloto precisa para se mexer) */
export interface DriverFrame {
  /** s desde o frame anterior (0 no primeiro) */
  dt: number;
  /** rad, ângulo das rodas da frente (+ = esquerda) */
  steer: number;
  /** rad, rotação do volante à volta do eixo da coluna */
  steeringAngle: number;
  /** 0..1 */
  throttle: number;
  brake: number;
  /** m/s */
  speed: number;
  /** m/s², no referencial do kart: longitudinal (+ a acelerar) e lateral (+ para a esquerda) */
  accelLong: number;
  accelLat: number;
  /** rad/s */
  yawRate: number;
  /** atitude do chassis (rad) */
  bodyPitch: number;
  bodyRoll: number;
  /** 0..1, vibração da pista (corretores, relva, gravilha, velocidade) */
  vibration: number;
  /** rad, quanto a pista vira à frente do kart (+ esquerda) — para o piloto olhar para a curva antes de lá chegar */
  lookAhead: number;
  /** fantasma: sem estado da física (acelerações 0), só a pose */
  ghost: boolean;
}

export interface DriverRigOptions {
  color: string;
  ghost: boolean;
  anchors: KartAnchors;
  /** semente para as variações de cada piloto (postura, tiques, tempo de reação) */
  variant: number;
  /** guarda um material (o KartMesh trata do fantasma, dos reflexos e do dispose) */
  keep<M extends THREE.Material>(m: M, opts?: { reflective?: boolean; colored?: boolean }): M;
}

/** o piloto montado no kart */
export interface DriverRig {
  /** vai para dentro do grupo do chassis */
  readonly root: THREE.Group;
  update(f: DriverFrame, anchors: KartAnchors): void;
  /** câmara de bordo: esconde o que fica à frente da câmara */
  setOnboard(on: boolean): void;
  /** orientação atual da cabeça (rad): a câmara de bordo segue-a */
  readonly headYaw: number;
  readonly headRoll: number;
  dispose(): void;
}
