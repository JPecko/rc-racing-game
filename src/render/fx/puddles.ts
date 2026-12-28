import * as THREE from 'three';
import type { Track } from '../../track/track';
import { FX } from './settings';

/** o carro, para as poças reagirem (ondas e salpicos quando passa por elas) */
export interface PuddleCar {
  x: number;
  z: number;
  /** altura do chão debaixo do carro */
  y: number;
  vx: number;
  vz: number;
  speed: number;
  /** posições das 4 rodas no mundo (x, z intercalados) */
  wheels: Float32Array;
}

/**
 * Poças de água nas pistas de terra e relva, com ondulação e salpicos quando
 * o carro passa (só visual: não mexem na física).
 *
 * Por fazer: com `FX.puddles` desligado ou ainda sem implementação fica vazio.
 */
export class Puddles {
  readonly root = new THREE.Group();

  constructor() {
    this.root.name = 'puddles';
    void FX;
  }

  /** nova pista: escolhe onde ficam as poças */
  setTrack(_track: Track): void {}

  update(_dt: number, _car: PuddleCar): void {}
}
