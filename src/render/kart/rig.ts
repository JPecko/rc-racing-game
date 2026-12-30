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
  /** base do volante: o X local é o eixo da coluna (a rotação do volante é à volta dele); já inclui a vibração do volante */
  steeringBasis: THREE.Matrix4;
  /** raio do aro do volante (m, ao centro do tubo) */
  steeringRadius: number;
  /** espessura (diâmetro, m) do tubo do aro onde as mãos agarram; sem ela o piloto usa 30 mm */
  steeringRimThickness?: number;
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

  // --- sinais da física (base do cockpit; a física é a única fonte de verdade) ---
  /** rpm do motor (vibração do motor: o 2 tempos dispara uma vez por volta, f = rpm/60) */
  rpm: number;
  /** rad/s, velocidade de rotação do volante */
  steeringRate: number;
  /** 0..1 (com sinal: + puxa o volante para a esquerda), binário de autoalinhamento na direção, pela força lateral da frente */
  steeringTorque: number;
  /** deslize normalizado dos pneus (1 = no pico, > 1 a escorregar): média da frente e da traseira */
  frontSlip: number;
  rearSlip: number;
  /** 0..1, rugosidade do piso por baixo das rodas (asfalto 0, relva/terra 0,6, corretor 1), sem a velocidade */
  surfaceRough: number;
  /** 0..1, pancada neste frame (uma roda a entrar num corretor ou a sair do asfalto, pela velocidade); decai sozinha */
  impact: number;
  /** rad, torção do chassis (a da malha do kart; + = roda de trás esquerda no ar) */
  chassisTwist: number;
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
  /**
   * Olho do piloto para a câmara de bordo, no referencial do chassis do kart (já
   * com o movimento da cabeça e a estabilização do olhar). Devolve false se o rig
   * não o souber (a câmara usa então headYaw/headRoll e a posição fixa).
   */
  eyePose?(out: THREE.Matrix4): boolean;
  /** orientação atual da cabeça (rad): a câmara de bordo segue-a */
  readonly headYaw: number;
  readonly headRoll: number;
  dispose(): void;
}
