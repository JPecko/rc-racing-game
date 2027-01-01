/**
 * Mensagens trocadas entre os dois browsers numa corrida contra um amigo.
 * Tudo o que chega do outro lado passa por `parseMessage` (validação estrita):
 * nomes cortados, cores #rrggbb, números finitos e listas com tamanho limitado.
 */

export const PROTOCOL_VERSION = 1;
export const MAX_NAME = 16;
export const MAX_LAPS = 20;
/** no máximo tantos frames (x, z, yaw, steer) por mensagem de estado */
export const MAX_FRAMES_PER_MSG = 120;

export interface PlayerInfo {
  name: string;
  color: string;
  /** cores extra da pintura (kart) */
  livery: string[];
}

/** o que o anfitrião escolheu: jogo, pista, voltas e sentido */
export interface RoomConfig {
  game: 'rc' | 'kart';
  trackId: string;
  laps: number;
  reversed: boolean;
}

export interface RaceResultMsg {
  /** tempo total; null = desistiu */
  time: number | null;
  laps: number[];
  bestLap: number | null;
}

export type NetMessage =
  /** logo a seguir a ligar (e quando o piloto muda o nome ou a cor) */
  | { type: 'hello'; v: number; player: PlayerInfo }
  /** anfitrião → convidado: a configuração da corrida (também quando muda) */
  | { type: 'room'; room: RoomConfig }
  /** relógio: o convidado pergunta, o anfitrião responde com a hora dele */
  | { type: 'ping'; t0: number }
  | { type: 'pong'; t0: number; t1: number }
  /** anfitrião → convidado: vamos correr (carrega a pista e põe o carro na grelha) */
  | { type: 'prepare'; race: number; room: RoomConfig }
  /** pista carregada e carro na grelha */
  | { type: 'ready'; race: number }
  /** anfitrião → convidado: a contagem começa à hora `at` (relógio do anfitrião, ms) */
  | { type: 'start'; race: number; at: number }
  /**
   * posição do carro: frames novos desde a última mensagem (x, z, yaw, steer a
   * cada GHOST_DT desde o verde, a começar no frame `from`), o instante `t` e
   * a distância de corrida `d` nesse instante, e as voltas já contadas
   */
  | { type: 'state'; race: number; from: number; f: number[]; t: number; d: number; laps: number[] }
  /** acabou (ou desistiu) */
  | { type: 'finish'; race: number; result: RaceResultMsg }
  /** saiu da sala */
  | { type: 'bye' };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

function cleanName(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME) : '';
  return s || 'Amigo';
}

function parsePlayer(v: unknown): PlayerInfo | null {
  if (!v || typeof v !== 'object') return null;
  const p = v as Record<string, unknown>;
  return {
    name: cleanName(p.name),
    color: isColor(p.color) ? p.color : '#888888',
    livery: Array.isArray(p.livery) ? p.livery.filter(isColor).slice(0, 2) : [],
  };
}

function parseRoom(v: unknown, knownTrack: (id: string) => boolean): RoomConfig | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  if (r.game !== 'rc' && r.game !== 'kart') return null;
  if (typeof r.trackId !== 'string' || !knownTrack(r.trackId)) return null;
  if (!isNum(r.laps) || r.laps < 1 || r.laps > MAX_LAPS) return null;
  return { game: r.game, trackId: r.trackId, laps: Math.round(r.laps), reversed: r.reversed === true };
}

function parseResult(v: unknown): RaceResultMsg | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const time = r.time === null ? null : isNum(r.time) && r.time > 0 ? r.time : undefined;
  if (time === undefined) return null;
  const laps = Array.isArray(r.laps) ? r.laps.filter(isNum).slice(0, MAX_LAPS) : [];
  const bestLap = isNum(r.bestLap) ? r.bestLap : null;
  return { time, laps, bestLap };
}

/**
 * Valida uma mensagem recebida. `knownTrack` diz se a pista existe neste
 * browser (só as pistas de origem do jogo: as do editor são de cada um).
 * Devolve null para tudo o que não é uma mensagem válida.
 */
export function parseMessage(raw: unknown, knownTrack: (id: string) => boolean): NetMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const race = isNum(m.race) ? Math.round(m.race) : NaN;
  switch (m.type) {
    case 'hello': {
      const player = parsePlayer(m.player);
      return player && isNum(m.v) ? { type: 'hello', v: m.v, player } : null;
    }
    case 'room': {
      const room = parseRoom(m.room, knownTrack);
      return room ? { type: 'room', room } : null;
    }
    case 'ping':
      return isNum(m.t0) ? { type: 'ping', t0: m.t0 } : null;
    case 'pong':
      return isNum(m.t0) && isNum(m.t1) ? { type: 'pong', t0: m.t0, t1: m.t1 } : null;
    case 'prepare': {
      const room = parseRoom(m.room, knownTrack);
      return room && Number.isFinite(race) ? { type: 'prepare', race, room } : null;
    }
    case 'ready':
      return Number.isFinite(race) ? { type: 'ready', race } : null;
    case 'start':
      return Number.isFinite(race) && isNum(m.at) ? { type: 'start', race, at: m.at } : null;
    case 'state': {
      if (!Number.isFinite(race) || !isNum(m.from) || m.from < 0 || !isNum(m.t) || !isNum(m.d)) return null;
      const f = m.f;
      if (!Array.isArray(f) || f.length % 4 !== 0 || f.length > MAX_FRAMES_PER_MSG * 4 || !f.every(isNum)) return null;
      const laps = Array.isArray(m.laps) ? m.laps.filter(isNum).slice(0, MAX_LAPS) : [];
      return { type: 'state', race, from: Math.round(m.from), f: f as number[], t: m.t, d: m.d, laps };
    }
    case 'finish': {
      const result = parseResult(m.result);
      return result && Number.isFinite(race) ? { type: 'finish', race, result } : null;
    }
    case 'bye':
      return { type: 'bye' };
  }
  return null;
}
