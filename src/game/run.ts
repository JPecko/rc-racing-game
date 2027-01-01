import type { RunResult } from './competition';
import type { GhostLap } from './ghost';
import type { PlayerSettings } from './settings';
import type { LiveRace, OutState } from '../net/liveRace';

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
  /**
   * Tentativas dos adversários na manga (todas, seja qual for o modo dos
   * fantasmas): aparecem sempre no mapa e contam para a diferença e a torre.
   * Em falta = só `ghosts`.
   */
  rivals?: GhostLap[];
  /** texto para o HUD, ex.: "Manga 2/3" */
  label: string;
  /** manga no sentido invertido (a meta fica no mesmo sítio) */
  reversed?: boolean;
  /** inverte o sentido ao fim desta volta (o piloto dá meia-volta); 0/em falta = nunca */
  flipAt?: number;
  /**
   * Classificação provisória: a geral e o lugar na manga se a tentativa acabar
   * com `time` (tempo total projetado; null = ainda sem projeção). Em falta = sem tabela.
   */
  provisional?: (time: number | null) => Provisional;
  /**
   * Corrida ao vivo contra um amigo: o adversário chega pela rede (fantasma
   * sem colisões) e a minha posição vai para `send`. O Esc não pára o tempo.
   */
  live?: { race: LiveRace; send: (s: OutState) => void };
  /** lugar na grelha (0 = pole, 1 = ao lado); em falta = o lugar de sempre */
  gridSlot?: number;
}

/** uma linha da classificação geral provisória */
export interface ProvisionalRow {
  position: number;
  name: string;
  color: string;
  /** o piloto desta tentativa */
  me: boolean;
  points: number;
  /** pontos que ganha nesta manga (só o piloto atual, projetados) */
  gain: number;
  /** lugares ganhos (+) ou perdidos (−) em relação à geral antes da tentativa */
  move: number;
}

export interface Provisional {
  rows: ProvisionalRow[];
  /** lugar na manga entre quem já a correu (com o tempo projetado); null = sem projeção */
  heatPosition: number | null;
  /** quantos já correram a manga, contando com o piloto atual */
  heatOf: number;
}

export interface RunOutcome {
  result: RunResult;
  /** trajetória da tentativa (só se acabou as voltas todas), para servir de fantasma */
  ghost: GhostLap | null;
}

export type GameMode = 'timeAttack' | 'race';
