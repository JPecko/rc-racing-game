import type { RunResult } from './competition';
import type { GhostLap } from './ghost';
import type { PlayerSettings } from './settings';

/**
 * Contrato entre o Game (pista, carro, cronometragem) e o fluxo da competição
 * (menus em main.ts): uma tentativa de manga de um piloto.
 */
export interface RunSpec {
  player: PlayerSettings;
  /** voltas a completar */
  laps: number;
  /** fantasmas a mostrar (tentativas anteriores, já cronometradas desde o verde) */
  ghosts: GhostLap[];
  /** texto para o HUD, ex.: "Manga 2/3" */
  label: string;
  /** manga no sentido invertido (a meta fica no mesmo sítio) */
  reversed?: boolean;
}

export interface RunOutcome {
  result: RunResult;
  /** trajetória da tentativa (só se acabou as voltas todas), para servir de fantasma */
  ghost: GhostLap | null;
}

export type GameMode = 'timeAttack' | 'race';
