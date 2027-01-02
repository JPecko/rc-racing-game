import { gameKey } from './gameKind';
import type { GhostLap } from './ghost';
import { courseId, flipLap } from '../track/direction';

/**
 * Modo Competição: vários pilotos no mesmo computador, cada um corre sozinho
 * contra o relógio, à vez. Uma competição tem N mangas de V voltas; em cada
 * manga todos os pilotos fazem uma tentativa (partida parada com contagem) e
 * conta o tempo total das V voltas.
 *
 * Pontos por manga conforme o sistema escolhido (F1, MotoGP ou RC: o 1.º
 * recebe tantos pontos quantos os pilotos, cada lugar abaixo menos um);
 * desistência (DNF) dá 0. Uma manga numa pista com `pointsMultiplier` (o
 * Grand Slam) vale esse múltiplo dos pontos.
 *
 * Este módulo é só lógica (sem DOM nem Three.js), para se poder testar em Node.
 */

export const MAX_PLAYERS = 8;
export const MAX_LAPS = 20;
export const MAX_HEATS = 10;

/** fantasmas dos adversários durante a tentativa */
export type GhostMode = 'all' | 'best' | 'off';

export const GHOST_MODE_LABELS: Record<GhostMode, string> = {
  all: 'Todos os adversários',
  best: 'Só o melhor tempo',
  off: 'Desligados',
};

/**
 * Ordem de saída a partir da 2.ª manga (na 1.ª é a ordem dos pilotos). Correr
 * no fim dá uma ligeira vantagem (já se sabe o tempo a bater).
 */
export type StartOrder = 'leaderFirst' | 'leaderLast' | 'fixed' | 'random';

export const START_ORDER_LABELS: Record<StartOrder, string> = {
  leaderFirst: 'Líder primeiro',
  leaderLast: 'Líder em último',
  fixed: 'Sempre a mesma',
  random: 'Sorteio (todas)',
};

/** sistema de pontos por manga */
export type PointsSystem = 'f1' | 'motogp' | 'rc';

/** pontos por lugar (1.º, 2.º, …); a partir do fim da tabela, 0 */
const POINTS_TABLES: Record<Exclude<PointsSystem, 'rc'>, number[]> = {
  f1: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
  motogp: [25, 20, 16, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
};

export const POINTS_SYSTEM_LABELS: Record<PointsSystem, string> = {
  f1: 'F1',
  motogp: 'MotoGP',
  rc: 'RC (um por lugar)',
};

/** gerador de números aleatórios em [0, 1) (os testes passam um determinístico) */
export type Rng = () => number;

/** baralha (Fisher-Yates) uma cópia da lista */
export function shuffled<T>(list: readonly T[], rng: Rng = Math.random): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** cores por omissão dos pilotos (bem distintas entre si) */
export const PLAYER_COLORS = ['#e8462a', '#2a7de8', '#3ddc84', '#f2c230', '#c77dff', '#ff8fb1', '#22d3ee', '#f5f5f5'];

export interface Player {
  /** índice do piloto na competição (0..n-1) */
  id: number;
  name: string;
  color: string;
  /** cores extra da pintura do kart (0 a 2, além de `color`) */
  livery?: string[];
}

/** cores extra da pintura: só cores #rrggbb, no máximo 2 */
export function cleanLivery(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 2) : [];
}

/** pista de uma manga (o nome vai junto, para os ecrãs não dependerem do registo de pistas) */
export interface HeatTrack {
  id: string;
  name: string;
  /** os pontos desta manga multiplicam-se por isto (Grand Slam: 2); em falta = 1 */
  pointsMultiplier?: number;
}

export interface CompetitionConfig {
  /** pista da 1.ª manga (e de todas, nas competições gravadas antes de haver pista por manga) */
  trackId: string;
  trackName: string;
  /** pista de cada manga; em falta = `trackId` */
  heatTracks?: HeatTrack[];
  players: Player[];
  /** voltas por manga */
  laps: number;
  /** número de mangas */
  heats: number;
  ghosts: GhostMode;
  /** sentido de cada manga (true = invertido); em falta = normal */
  reversed?: boolean[];
  /** mangas que invertem o sentido a meio (o piloto dá meia-volta); `reversed` é o sentido da 1.ª metade */
  flip?: boolean[];
  /** ordem de saída a partir da 2.ª manga; em falta = líder em último (competições gravadas antes da opção) */
  startOrder?: StartOrder;
  /** a 1.ª manga sai por sorteio (com 'random' é sempre) */
  drawFirst?: boolean;
  /** sistema de pontos; em falta = 'rc' (competições gravadas antes da opção) */
  points?: PointsSystem;
  /**
   * Kart: o sugerido a cada piloto antes de correr ('track' = o de cada pista, '125',
   * 'electric' / 'rental'); cada piloto pode trocar em cada manga. Em falta = o de cada pista.
   */
  kart?: string;
}

/** resultado de uma tentativa (uma manga de um piloto) */
export interface RunResult {
  /** tempo total desde o verde até ao fim da última volta (s); null = desistiu (DNF) */
  time: number | null;
  /** tempo de cada volta completada (s) */
  laps: number[];
  /** melhor volta da tentativa (s) */
  bestLap: number | null;
  /** kart com que correu ('125' / 'electric' / 'rental'; só nas competições de kart) */
  kart?: string;
}

export interface HeatEntry {
  player: Player;
  result: RunResult;
  /** lugar na manga (1 = primeiro); empates ao milésimo partilham o lugar */
  position: number;
  points: number;
}

export interface Standing {
  player: Player;
  points: number;
  /** lugar em cada manga (null = ainda não correu ou desistiu) */
  positions: (number | null)[];
  wins: number;
  /** melhor tempo total numa manga (desempate final) */
  bestTime: number | null;
  /** melhor volta de toda a competição */
  bestLap: number | null;
  /** lugar na classificação geral */
  position: number;
}

export interface Competition {
  version: 1;
  config: CompetitionConfig;
  createdAt: number;
  /** manga atual (0..heats-1); igual a heats quando acabou */
  heat: number;
  /** ordem de saída da manga atual (ids dos pilotos) */
  order: number[];
  /** quantos pilotos da manga atual já correram */
  turn: number;
  /** results[manga][id do piloto] */
  results: (RunResult | null)[][];
}

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v) || lo));

export function createCompetition(config: CompetitionConfig, rng: Rng = Math.random): Competition {
  const players = config.players.slice(0, MAX_PLAYERS).map((p, id) => ({
    id,
    name: p.name.trim() || `Piloto ${id + 1}`,
    color: p.color || PLAYER_COLORS[id % PLAYER_COLORS.length],
    livery: cleanLivery(p.livery),
  }));
  if (players.length === 0) throw new Error('A competição precisa de pelo menos um piloto');
  const cfg: CompetitionConfig = {
    ...config,
    players,
    laps: clampInt(config.laps, 1, MAX_LAPS),
    heats: clampInt(config.heats, 1, MAX_HEATS),
  };
  cfg.reversed = Array.from({ length: cfg.heats }, (_, h) => config.reversed?.[h] === true);
  // inversão a meio só com 2 voltas ou mais
  cfg.flip = Array.from({ length: cfg.heats }, (_, h) => cfg.laps >= 2 && config.flip?.[h] === true);
  // manga sem pista: fica com a da manga anterior (a 1.ª, com `trackId`)
  const heatTracks: HeatTrack[] = [];
  for (let h = 0; h < cfg.heats; h++) {
    const t = config.heatTracks?.[h];
    const mult = t?.pointsMultiplier;
    heatTracks.push(
      t?.id
        ? { id: t.id, name: t.name || t.id, ...(mult && mult > 0 && mult !== 1 ? { pointsMultiplier: mult } : {}) }
        : (heatTracks[h - 1] ?? { id: config.trackId, name: config.trackName }),
    );
  }
  cfg.heatTracks = heatTracks;
  cfg.trackId = heatTracks[0].id;
  cfg.trackName = heatTracks[0].name;
  cfg.startOrder = config.startOrder && config.startOrder in START_ORDER_LABELS ? config.startOrder : 'leaderLast';
  cfg.points = config.points && config.points in POINTS_SYSTEM_LABELS ? config.points : 'rc';
  cfg.drawFirst = cfg.startOrder === 'random' || config.drawFirst === true;
  const ids = players.map((p) => p.id);
  return {
    version: 1,
    config: cfg,
    createdAt: Date.now(),
    heat: 0,
    order: cfg.drawFirst ? shuffled(ids, rng) : ids,
    turn: 0,
    results: Array.from({ length: cfg.heats }, () => players.map(() => null)),
  };
}

/** a manga `heat` corre-se no sentido invertido? */
export function heatReversed(c: Competition, heat: number): boolean {
  return c.config.reversed?.[heat] === true;
}

/** a manga `heat` inverte o sentido a meio? */
export function heatFlips(c: Competition, heat: number): boolean {
  return c.config.flip?.[heat] === true && c.config.laps >= 2;
}

/** volta ao fim da qual a manga `heat` inverte o sentido (0 = não inverte) */
export function heatFlipAt(c: Competition, heat: number): number {
  return heatFlips(c, heat) ? flipLap(c.config.laps) : 0;
}

/** sentido da manga em texto, ou '' no sentido normal sem inversão */
export function heatDirectionLabel(c: Competition, heat: number): string {
  const rev = heatReversed(c, heat);
  if (!heatFlips(c, heat)) return rev ? 'sentido invertido' : '';
  return rev ? 'invertido, a meio normal' : 'normal, a meio invertido';
}

/** pista da manga `heat` */
export function heatTrack(c: Competition, heat: number): HeatTrack {
  return c.config.heatTracks?.[heat] ?? { id: c.config.trackId, name: c.config.trackName };
}

/**
 * O kart que o piloto usou da última vez numa manga anterior na mesma pista (`sameTrack`
 * diz se a pista de outra manga é a mesma, com qualquer kart), ou null.
 */
export function lastKart(c: Competition, playerId: number, heat: number, sameTrack: (heat: number) => boolean): string | null {
  for (let h = Math.min(heat, c.config.heats) - 1; h >= 0; h--) {
    const k = c.results[h]?.[playerId]?.kart;
    if (k && sameTrack(h)) return k;
  }
  return null;
}

/** a competição corre-se toda na mesma pista? */
export function singleTrack(c: Competition): boolean {
  const first = heatTrack(c, 0).id;
  for (let h = 1; h < c.config.heats; h++) if (heatTrack(c, h).id !== first) return false;
  return true;
}

/** percurso (pista + sentido) da manga: os fantasmas só servem na mesma pista e no mesmo sentido */
export function heatCourseId(c: Competition, heat: number): string {
  return courseId(heatTrack(c, heat).id, heatReversed(c, heat), heatFlips(c, heat));
}

export function isFinished(c: Competition): boolean {
  return c.heat >= c.config.heats;
}

/** piloto que corre a seguir (null se a competição acabou) */
export function currentPlayer(c: Competition): Player | null {
  if (isFinished(c)) return null;
  return c.config.players[c.order[c.turn]];
}

/** a manga `heat` já foi corrida por todos? */
export function heatComplete(c: Competition, heat: number): boolean {
  return c.results[heat]?.every((r) => r != null) ?? false;
}

/** pontos de um lugar numa manga (`multiplier`: manga a dobrar, ex.: Grand Slam) */
export function pointsFor(position: number, players: number, dnf: boolean, system: PointsSystem = 'rc', multiplier = 1): number {
  if (dnf) return 0;
  const base = system === 'rc' ? Math.max(0, players - position + 1) : (POINTS_TABLES[system][position - 1] ?? 0);
  return base * multiplier;
}

/** multiplicador de pontos da manga `heat` (1 = normal) */
export function heatMultiplier(c: Competition, heat: number): number {
  return heatTrack(c, heat).pointsMultiplier ?? 1;
}

/** pontos dos lugares 1..n, ex.: "25-18-15-12" (sem multiplicador) */
export function pointsScale(system: PointsSystem, players: number): string {
  return Array.from({ length: players }, (_, i) => pointsFor(i + 1, players, false, system)).join('-');
}

/**
 * Guarda o resultado do piloto atual e avança a vez. Quando todos correram a
 * manga, passa à seguinte, com a ordem de saída escolhida (startOrder): pela
 * classificação geral com o líder primeiro, ou com o líder em último (já a
 * saber o tempo a bater), ou sempre a ordem dos pilotos.
 */
export function recordRun(c: Competition, result: RunResult, rng: Rng = Math.random): void {
  const p = currentPlayer(c);
  if (!p) return;
  c.results[c.heat][p.id] = result;
  c.turn++;
  if (c.turn < c.order.length) return;
  c.heat++;
  c.turn = 0;
  if (!isFinished(c)) c.order = startOrderFor(c, rng);
}

/** ordem de saída da manga seguinte, conforme a opção da competição */
export function startOrderFor(c: Competition, rng: Rng = Math.random): number[] {
  const mode = c.config.startOrder ?? 'leaderLast';
  if (mode === 'random') return shuffled(c.config.players.map((p) => p.id), rng);
  // "sempre a mesma": a da 1.ª manga (a da lista, ou a sorteada)
  if (mode === 'fixed') return [...c.order];
  const byStanding = standings(c).map((s) => s.player.id);
  return mode === 'leaderFirst' ? byStanding : byStanding.reverse();
}

/** classificação de uma manga, só com quem já correu (mais rápido primeiro, DNF no fim) */
export function heatClassification(c: Competition, heat: number): HeatEntry[] {
  const n = c.config.players.length;
  const entries = c.config.players
    .map((player) => ({ player, result: c.results[heat]?.[player.id] }))
    .filter((e): e is { player: Player; result: RunResult } => e.result != null)
    .sort((a, b) => cmpTime(a.result.time, b.result.time) || a.player.id - b.player.id);
  const out: HeatEntry[] = [];
  entries.forEach((e, i) => {
    const prev = out[i - 1];
    const tied = prev && e.result.time != null && ms(prev.result.time) === ms(e.result.time);
    const position = tied ? prev.position : i + 1;
    out.push({ ...e, position, points: pointsFor(position, n, e.result.time == null, c.config.points ?? 'rc', heatMultiplier(c, heat)) });
  });
  return out;
}

/**
 * Classificação geral: pontos; desempate por mais vitórias, depois mais
 * segundos lugares, etc.; por fim o melhor tempo total numa manga.
 */
export function standings(c: Competition): Standing[] {
  const n = c.config.players.length;
  const table: Standing[] = c.config.players.map((player) => ({
    player,
    points: 0,
    positions: [],
    wins: 0,
    bestTime: null,
    bestLap: null,
    position: 0,
  }));
  for (let h = 0; h < c.config.heats; h++) {
    const cls = heatClassification(c, h);
    for (const s of table) {
      const e = cls.find((x) => x.player.id === s.player.id);
      // a desistência não conta como lugar (nem para os desempates)
      s.positions.push(e && e.result.time != null ? e.position : null);
      if (!e) continue;
      s.points += e.points;
      if (e.position === 1 && e.result.time != null) s.wins++;
      s.bestTime = minOrNull(s.bestTime, e.result.time);
      s.bestLap = minOrNull(s.bestLap, e.result.bestLap);
    }
  }
  const cmp = (a: Standing, b: Standing): number => {
    if (a.points !== b.points) return b.points - a.points;
    for (let pos = 1; pos <= n; pos++) {
      const ca = countPos(a, pos);
      const cb = countPos(b, pos);
      if (ca !== cb) return cb - ca;
    }
    return cmpTime(a.bestTime, b.bestTime);
  };
  table.sort((a, b) => cmp(a, b) || a.player.id - b.player.id);
  table.forEach((s, i) => (s.position = i > 0 && cmp(table[i - 1], s) === 0 ? table[i - 1].position : i + 1));
  return table;
}

/**
 * Classificação provisória durante a tentativa do piloto atual: a geral e o
 * lugar na manga como se acabasse com `time` (null = desistência ainda não,
 * só a geral atual). Não mexe na competição.
 */
export function provisionalStandings(c: Competition, time: number | null): { rows: { standing: Standing; gain: number; move: number; me: boolean }[]; heatPosition: number | null; heatOf: number } {
  const p = currentPlayer(c);
  const before = standings(c);
  const heat = c.heat;
  let after = before;
  let heatPosition: number | null = null;
  const ranHeat = c.results[heat]?.filter((r) => r != null).length ?? 0;
  if (p && time != null && heat < c.config.heats) {
    const results = c.results.map((r) => [...r]);
    results[heat][p.id] = { time, laps: [], bestLap: null };
    const hyp: Competition = { ...c, results };
    after = standings(hyp);
    heatPosition = heatClassification(hyp, heat).find((e) => e.player.id === p.id)?.position ?? null;
  }
  const beforePos = new Map(before.map((s) => [s.player.id, s.position]));
  const beforePts = new Map(before.map((s) => [s.player.id, s.points]));
  return {
    rows: after.map((s) => ({
      standing: s,
      me: s.player.id === p?.id,
      gain: s.points - (beforePts.get(s.player.id) ?? 0),
      move: (beforePos.get(s.player.id) ?? s.position) - s.position,
    })),
    heatPosition,
    heatOf: ranHeat + (p ? 1 : 0),
  };
}

/* ---------- gravação (localStorage) ---------- */

// uma competição gravada por jogo (RC Racing / Karting): ver gameKind.ts
const KEY_BASE = 'rc.competition';
const GHOSTS_BASE = 'rc.competition.ghosts';
const keyNow = () => gameKey(KEY_BASE);
const ghostsKeyNow = () => gameKey(GHOSTS_BASE);

/**
 * Antes de haver dois jogos havia uma só competição gravada (em `rc.…`). Se for de
 * kart, passa para o lugar do Karting (com os fantasmas). Uma vez, à entrada.
 */
export function migrateCompetitionSlot(isKartTrack: (id: string) => boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(KEY_BASE);
    const kartKey = KEY_BASE.replace(/^rc\./, 'kart.');
    if (!raw || localStorage.getItem(kartKey)) return;
    const c = JSON.parse(raw) as Competition;
    if (c?.version !== 1 || !isKartTrack(heatTrack(c, 0).id)) return;
    localStorage.setItem(kartKey, raw);
    const g = localStorage.getItem(GHOSTS_BASE);
    if (g) localStorage.setItem(GHOSTS_BASE.replace(/^rc\./, 'kart.'), g);
    localStorage.removeItem(KEY_BASE);
    localStorage.removeItem(GHOSTS_BASE);
  } catch {
    /* gravação ilegível: fica onde está */
  }
}

export function saveCompetition(c: Competition): void {
  try {
    localStorage.setItem(keyNow(), JSON.stringify(c));
  } catch {
    /* sem espaço: ignora */
  }
}

export function loadCompetition(): Competition | null {
  try {
    const raw = localStorage.getItem(keyNow());
    const c = raw ? (JSON.parse(raw) as Competition) : null;
    return c?.version === 1 ? c : null;
  } catch {
    return null;
  }
}

/**
 * Pistas usadas pela competição gravada que ainda não acabou (todas as mangas).
 * O editor não deixa apagar estas pistas e pede confirmação para as alterar.
 * Sem DOM: só lê o localStorage (em Node, sem localStorage, devolve vazio).
 */
export function tracksInUse(): Set<string> {
  const ids = new Set<string>();
  if (typeof localStorage === 'undefined') return ids;
  const c = loadCompetition();
  if (!c || isFinished(c)) return ids;
  for (let h = 0; h < c.config.heats; h++) ids.add(heatTrack(c, h).id);
  return ids;
}

export function clearCompetition(): void {
  localStorage.removeItem(keyNow());
  localStorage.removeItem(ghostsKeyNow());
}

/**
 * Fantasmas da competição, por percurso (pista + sentido: um fantasma só
 * serve no sentido em que foi gravado): a última tentativa completa de cada
 * piloto e a tentativa mais rápida de todas. O percurso vem de
 * `ghost.trackId`. Guardam-se à parte da competição (são grandes) e com menos
 * casas decimais; se não couberem, ficam só em memória.
 */
export interface RaceGhosts {
  /** última tentativa completa de cada piloto, por `${id do piloto}@${percurso}` */
  latest: Record<string, GhostLap>;
  /** tentativa mais rápida, por percurso */
  best: Record<string, GhostLap>;
}

export function emptyGhosts(): RaceGhosts {
  return { latest: {}, best: {} };
}

const latestKey = (playerId: number, course: string) => `${playerId}@${course}`;

export function loadRaceGhosts(): RaceGhosts {
  try {
    const raw = localStorage.getItem(ghostsKeyNow());
    return raw ? migrateGhosts(JSON.parse(raw)) : emptyGhosts();
  } catch {
    return emptyGhosts();
  }
}

/** formato antigo (antes do sentido invertido): latest por id do piloto e um só best */
export function migrateGhosts(raw: { latest?: Record<string, GhostLap>; best?: GhostLap | Record<string, GhostLap> | null }): RaceGhosts {
  const g = emptyGhosts();
  for (const [k, ghost] of Object.entries(raw.latest ?? {})) g.latest[k.includes('@') ? k : latestKey(Number(k), ghost.trackId)] = ghost;
  const best = raw.best;
  if (best && 'frames' in best && Array.isArray(best.frames)) g.best[(best as GhostLap).trackId] = best as GhostLap;
  else if (best) Object.assign(g.best, best);
  return g;
}

export function saveRaceGhosts(g: RaceGhosts): void {
  try {
    localStorage.setItem(ghostsKeyNow(), JSON.stringify(g, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
  } catch {
    /* sem espaço: os fantasmas ficam só nesta sessão */
  }
}

/** junta a tentativa (completa) de um piloto aos fantasmas da competição */
export function addRaceGhost(g: RaceGhosts, playerId: number, ghost: GhostLap): void {
  const course = ghost.trackId;
  g.latest[latestKey(playerId, course)] = ghost;
  const best = g.best[course];
  if (!best || ghost.time < best.time) g.best[course] = ghost;
}

/** fantasmas a mostrar na tentativa do piloto `playerId` na manga atual, conforme o modo escolhido */
export function ghostsForRun(c: Competition, g: RaceGhosts, playerId: number, mode: GhostMode = c.config.ghosts): GhostLap[] {
  if (mode === 'off') return [];
  const course = heatCourseId(c, Math.min(c.heat, c.config.heats - 1));
  if (mode === 'best') return g.best[course] ? [g.best[course]] : [];
  return Object.entries(g.latest)
    .filter(([k, ghost]) => ghost.trackId === course && k !== latestKey(playerId, course))
    .map(([, ghost]) => ghost);
}

/* ---------- auxiliares ---------- */

function ms(t: number | null): number | null {
  return t == null ? null : Math.round(t * 1000);
}

/** compara tempos (null = DNF fica no fim) */
function cmpTime(a: number | null, b: number | null): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return (ms(a) ?? 0) - (ms(b) ?? 0);
}

function minOrNull(a: number | null, b: number | null): number | null {
  if (a == null) return b;
  if (b == null) return a;
  return Math.min(a, b);
}

function countPos(s: Standing, pos: number): number {
  return s.positions.filter((p) => p === pos).length;
}
