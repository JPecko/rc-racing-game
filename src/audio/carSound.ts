import type { AudioScale } from '../discipline/types';
import type { Surface } from '../physics/surfaces';
import type { Vehicle } from '../physics/vehicle';
import { KartSoundModel, type KartSoundState } from './kartSoundModel';
import { SoundModel, type SoundState } from './soundModel';

/** o estado do som de um veículo: o do elétrico (RC) ou o do 2 tempos (kart, com `kind`) */
export type CarSoundState = SoundState | KartSoundState;

export interface CarSoundModel {
  update(dt: number, car: Vehicle, surfaces: readonly Surface[], touching?: boolean): CarSoundState;
  reset(): void;
}

export function isKartSound(s: CarSoundState): s is KartSoundState {
  return (s as KartSoundState).kind === 'twoStroke';
}

/** o modelo de som da disciplina (pela voz do motor em `AudioScale.voice`) */
export function createSoundModel(scale: AudioScale): CarSoundModel {
  return scale.voice === 'twoStroke' ? new KartSoundModel(scale) : new SoundModel(scale);
}
