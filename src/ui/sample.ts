import { PLAYER_COLORS, createCompetition, currentPlayer, recordRun, type Competition, type Player, type RunResult } from '../game/competition';
import type { TrackOption } from './setup';

/**
 * Dados de exemplo (por omissão 4 pilotos, 3 mangas de 3 voltas) para as
 * capturas de ecrã de depuração: ?screen=setup|handover|heat|final|menu|pause,
 * com &players=N e &heats=N opcionais. Nunca se gravam.
 */

export const SAMPLE_NAMES = ['Ana', 'Bruno', 'Carla', 'Duarte', 'Eduarda', 'Filipe', 'Gonçalo', 'Helena'];

/** voltas de cada piloto em cada manga (null = desistiu) */
const LAPS: (number[] | null)[][] = [
  [[20.912, 20.433, 20.618], [20.104, 19.921, 20.037], null, [20.405, 20.214, 20.322]],
  [[19.842, 19.915, 19.731], [20.318, 20.517, 20.233], [20.803, 20.611, 20.94], [19.905, 20.012, 19.844]],
  [[19.712, 19.633, 19.801], [20.011, 19.94, 20.108], [20.522, 20.43, 20.215], [19.82, 19.771, 19.69]],
];

/** voltas inventadas para quem não está na tabela (mais pilotos ou mangas) */
function fakeLaps(heat: number, id: number): number[] {
  return [0, 1, 2].map((lap) => 19.6 + ((id * 7 + heat * 3 + lap * 5) % 11) / 10 + id * 0.013);
}

function result(laps: number[] | null): RunResult {
  if (!laps) return { time: null, laps: [20.731], bestLap: 20.731 };
  return { time: laps.reduce((a, b) => a + b, 0), laps, bestLap: Math.min(...laps) };
}

/** competição de exemplo com as primeiras `runs` tentativas já corridas; devolve também a última */
export function sampleCompetition(
  track: TrackOption,
  runs: number,
  players = 4,
  heats = 3,
): { c: Competition; last?: { heat: number; player: Player; result: RunResult } } {
  const c = createCompetition({
    trackId: track.id,
    trackName: track.name,
    players: SAMPLE_NAMES.slice(0, players).map((name, id) => ({ id, name, color: PLAYER_COLORS[id] })),
    laps: 3,
    heats,
    ghosts: 'all',
    // a 2.ª manga começa ao contrário e inverte a meio, para se ver nas capturas
    reversed: [false, true],
    flip: [false, true],
    startOrder: 'leaderFirst',
    points: 'f1',
  });
  let last: { heat: number; player: Player; result: RunResult } | undefined;
  for (let k = 0; k < runs; k++) {
    const player = currentPlayer(c);
    if (!player) break;
    const heat = c.heat;
    const table = LAPS[heat]?.[player.id];
    const r = result(table === undefined ? fakeLaps(heat, player.id) : table);
    recordRun(c, r);
    last = { heat, player, result: r };
  }
  return { c, last };
}
