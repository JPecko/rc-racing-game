import type * as THREE from 'three';
import { BUGGY_1_10 } from '../physics/car';
import { KART_125 } from '../physics/kart';
import type { Surface } from '../physics/surfaces';
import type { Vehicle } from '../physics/vehicle';
import type { Track } from '../track/track';
import type { Discipline } from '../discipline/types';
import { CarMesh } from './carMesh';
import { KartMesh } from './kartMesh';

/** onde o veículo está na pista (para o piloto do kart olhar para a curva e sentir os pisos) */
export interface FollowContext {
  track: Track;
  /** amostra da pista mais próxima (−1 = desconhecida) */
  index: number;
  wheelSurfaces: readonly Surface[];
}

/** o que o jogo pede à malha de um veículo (buggy RC ou kart) */
export interface VehicleMesh {
  readonly root: THREE.Group;
  setColor(color: string): void;
  setVisible(v: boolean): void;
  setEnvMap(texture: THREE.Texture | null, intensity?: number): void;
  update(x: number, z: number, yaw: number, steer: number, wheelSpin: number[] | null, bodyPitch?: number, bodyRoll?: number, bodyHeave?: number): void;
  /** estado do veículo que a pose não leva (kart: rodas no ar); só o do jogador, antes de `update` */
  follow?(v: Vehicle, ctx?: FollowContext): void;
  /** câmara de bordo ligada: esconde o que fica à frente da câmara (o capacete do piloto) */
  setOnboard?(on: boolean): void;
  /** cabeça do piloto (a câmara de bordo segue-a) */
  readonly head?: { readonly headYaw: number; readonly headRoll: number };
  dispose(): void;
}

/** malha do veículo da disciplina (`ghost`: transparente, sem sombras) */
export function createVehicleMesh(disc: Discipline, color: string, ghost = false): VehicleMesh {
  return disc.id === 'kart' ? new KartMesh(KART_125, color, ghost, disc.camera.onboard) : new CarMesh(BUGGY_1_10, color, ghost);
}
