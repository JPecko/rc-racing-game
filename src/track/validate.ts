/**
 * Validação de pistas: a mesma do `npm run check-track`, mas importável pelo
 * editor (sem DOM, sem three.js). Erros impedem testar/guardar; avisos são
 * lições de desenho (a pista corre, mas fica pior).
 *
 * Custo (ver o relatório do editor): uma pista de ~400 m valida em poucos ms;
 * `deep` (trajetória ideal + perfil de velocidade) custa mais e o editor só a
 * corre com atraso depois da última edição.
 */
import { Track, type TrackDef } from './track';
import { tryCantos, type Vertice } from './defs/shapes';
import type { CustomTrackFile } from './customFormat';
import { computeRacingLine, speedProfile, type SpeedLimits } from './racingLine';
import { RC, disciplineOf } from '../discipline';

export type IssueLevel = 'error' | 'warning';
export type IssueCode =
  | 'few-vertices'
  | 'fillets-overlap'
  | 'too-tight'
  | 'sections-close'
  | 'start-not-straight'
  | 'length-range'
  | 'area-too-big'
  | 'stand-too-close'
  | 'width-range'
  | 'elevation'
  | 'hairpin-wide'
  | 'straight-into-fast-corner'
  | 'low-braking'
  | 'start-short-grid';

export interface TrackIssue {
  level: IssueLevel;
  code: IssueCode;
  /** texto em pt-PT para mostrar ao utilizador */
  message: string;
  /** onde está o problema (mundo x, z), para o editor marcar e centrar */
  at?: [number, number];
  /** vértice do polígono a que se refere (editor) */
  vertex?: number;
}

export interface CornerInfo {
  /** frações da volta */
  from: number;
  to: number;
  apex: number;
  turnDeg: number;
  left: boolean;
  minRadius: number;
  /** onde pôr a etiqueta T1..Tn (mundo x, z) */
  label: [number, number];
}

export interface TrackStats {
  length: number;
  minRadius: number;
  /** largura × profundidade (m), com as barreiras */
  area: [number, number];
  corners: CornerInfo[];
  kerbs: number;
  /** só com `deep`: fração do tempo da volta a travar (desaceleração > 3 m/s²) */
  brakingFraction?: number;
  /** só com `deep`: tempo de volta estimado pelo perfil de velocidade (s) */
  lapEstimate?: number;
}

export interface ValidationReport {
  /** sem erros (os avisos não contam) */
  ok: boolean;
  issues: TrackIssue[];
  stats: TrackStats | null;
  track: Track | null;
}

// ---------------------------------------------------------------------------
// Limites: por disciplina (`track.disc.rules`, src/discipline/). Os do RC foram
// calibrados nas pistas do jogo (191–394 m de volta; a maior área é a do Grand
// Slam, 130,6 × 44,1 m ≈ 5760 m²); o significado de cada um:
//  - tightMargin: folga mínima entre o raio do eixo e meia largura (m)
//  - sectionGap: distância mínima entre eixos de troços não adjacentes, além da largura (m); com
//    escapatória, além da largura do asfalto (a escapatória encolhe entre troços próximos)
//  - sectionAlong: dois troços só se comparam se estiverem a mais disto ao longo da volta (m)
//  - maxArea / maxSide: área (m²) e lado (m) máximos, com barreiras (RC: ~1,3× o Grand Slam; a textura do chão é única)
//  - standClearance: palanque a pelo menos isto da barreira (m)
//  - cornerRadius: curvas = troços com raio abaixo disto (m), como na lista do check-track
//  - startClear: meta sem curvas a menos disto da linha (m), para a frente e para trás (grelha nos dois sentidos)
//  - startMaxCurvature: curvatura máxima junto à meta (1/m)
//  - startMaxTurnDeg: desvio máximo do polígono no vértice da meta (graus)
//  - startGridStraight: aviso, reta antes/depois da meta mais curta do que isto (m)
//  - hairpinTurnDeg / hairpinMaxRadius: aviso, gancho (≥ 150°) com raio mínimo acima disto (m)
//  - longStraight / fastCornerDeg: aviso, reta ≥ isto (m) a acabar num conjunto de curvas que vira menos de fastCornerDeg
//  - cornerChainGap: curvas a menos disto (m) umas das outras contam como um só conjunto
//  - lowBrakingFraction: aviso (deep), menos do que esta fração do tempo de volta a travar. As pistas
//    do jogo dão 33–38%; uma oval de raios largos (≥ 15 m) dá 14–20%, porque mesmo aí o perfil trava
//    um pouco antes de cada curva
//  - brakingDecel: desaceleração (m/s²) a partir da qual o perfil conta como travagem (como o bot-lap)

/** atalhos com os valores do RC (scripts, editor) */
export const TIGHT_MARGIN = RC.rules.tightMargin;
export const SECTION_GAP = RC.rules.sectionGap;
export const LENGTH_RANGE = RC.rules.lengthRange;
/** volta mínima (m) de uma pista dentro de um estádio (`venue.stadium`) */
export const STADIUM_MIN_LENGTH = 350;
export const MAX_AREA = RC.rules.maxArea;
export const MAX_SIDE = RC.rules.maxSide;
export const STAND_CLEARANCE = RC.rules.standClearance;
export const CORNER_RADIUS = RC.rules.cornerRadius;
export const START_CLEAR = RC.rules.startClear;
export const START_MAX_TURN_DEG = RC.rules.startMaxTurnDeg;
export const START_GRID_STRAIGHT = RC.rules.startGridStraight;
export const HAIRPIN_TURN_DEG = RC.rules.hairpinTurnDeg;
export const HAIRPIN_MAX_RADIUS = RC.rules.hairpinMaxRadius;
export const LONG_STRAIGHT = RC.rules.longStraight;
export const FAST_CORNER_DEG = RC.rules.fastCornerDeg;
export const LOW_BRAKING_FRACTION = RC.rules.lowBrakingFraction;

/** limites por omissão do bot-lap no RC (lat 9,5 m/s², travagem 8 m/s², buggy 1/10) */
export function botLimits(latAccel = 9.5, brakeDecel = 8): SpeedLimits {
  return RC.rules.speedLimits(latAccel, brakeDecel);
}

// ---------------------------------------------------------------------------
// Medidas (também usadas pelo scripts/check-track.ts para imprimir)

const fmt = (v: number, d = 1) => v.toFixed(d).replace('.', ',');

/** raio de curvatura em cada amostra pelo ângulo entre tangentes a ±5 amostras (como o check-track) */
export function radiusProfile(track: Track): Float64Array {
  const n = track.count;
  const out = new Float64Array(n);
  // ±curvatureWindow em amostras nominais (RC: ±5 amostras de 0,2 m)
  const sc = track.disc.track;
  const w = Math.max(1, Math.round(sc.curvatureWindow / sc.sampleSpacing));
  const arc = 2 * w * sc.sampleSpacing;
  for (let i = 0; i < n; i++) {
    const p = (i - w + n) % n;
    const q = (i + w) % n;
    const ang = Math.atan2(track.tx[p] * track.tz[q] - track.tz[p] * track.tx[q], track.tx[p] * track.tx[q] + track.tz[p] * track.tz[q]);
    out[i] = Math.abs(arc / (ang || 1e-9));
  }
  return out;
}

export interface CornerSpan {
  /** índices de amostra (to exclusivo, pode dar a volta) */
  from: number;
  to: number;
  apex: number;
  minR: number;
  /** viragem total com sinal (rad, + = esquerda) */
  turn: number;
}

/** curvas (troços com raio < CORNER_RADIUS e viragem > 0,25 rad), pela numeração T1..Tn do check-track */
export function findCorners(track: Track): CornerSpan[] {
  const R = track.disc.rules;
  const n = track.count;
  const corners: CornerSpan[] = [];
  const kc = 1 / R.cornerRadius;
  let i0 = 0;
  while (i0 < n && Math.abs(track.curvature[i0]) >= kc) i0++;
  for (let k = 0; k < n; k++) {
    const i = (i0 + k) % n;
    if (Math.abs(track.curvature[i]) < kc) continue;
    const sign = Math.sign(track.curvature[i]);
    let len = 0;
    let turn = 0;
    let apex = i;
    while (len < n && Math.sign(track.curvature[(i + len) % n]) === sign && Math.abs(track.curvature[(i + len) % n]) >= kc) {
      const j = (i + len) % n;
      turn += track.curvature[j] * (track.length / n);
      if (Math.abs(track.curvature[j]) > Math.abs(track.curvature[apex])) apex = j;
      len++;
    }
    if (Math.abs(turn) > 0.25) corners.push({ from: i, to: (i + len) % n, apex, minR: 1 / Math.abs(track.curvature[apex]), turn });
    k += len - 1;
  }
  return corners;
}

/** onde pôr a etiqueta de uma curva: no interior, a meia largura + 1,2 m do eixo */
export function cornerLabel(track: Track, c: CornerSpan): [number, number] {
  const side = Math.sign(track.curvature[c.apex]);
  const off = track.halfWidth + 1.2;
  return [track.px[c.apex] + track.leftX(c.apex) * off * side, track.pz[c.apex] + track.leftZ(c.apex) * off * side];
}

/** caixa das amostras do eixo, sem barreiras */
export function trackBounds(track: Track): { x0: number; x1: number; z0: number; z1: number } {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < track.count; i++) {
    x0 = Math.min(x0, track.px[i]); x1 = Math.max(x1, track.px[i]);
    z0 = Math.min(z0, track.pz[i]); z1 = Math.max(z1, track.pz[i]);
  }
  return { x0, x1, z0, z1 };
}

export interface ClosePair {
  a: number;
  b: number;
  d: number;
}

/**
 * Menor distância entre secções não adjacentes (a > SECTION_ALONG m ao longo
 * da volta; os cruzamentos em dois níveis não contam) e os pares abaixo de
 * `limit`, já agrupados: um por zona (o pior), no máximo `maxPairs`.
 */
export function closeSections(track: Track, limit: number, maxPairs = 3): { worst: ClosePair; close: ClosePair[] } {
  const R = track.disc.rules;
  const n = track.count;
  const { px, pz, py, dist } = track;
  const L = track.length;
  let worst: ClosePair = { a: 0, b: 0, d: Infinity };
  const below: ClosePair[] = [];
  const lim2 = limit * limit;
  for (let i = 0; i < n; i += 2) {
    const xi = px[i], zi = pz[i], di = dist[i], yi = py[i];
    for (let j = i + 1; j < n; j += 2) {
      const dd = Math.abs(di - dist[j]);
      if (Math.min(dd, L - dd) < R.sectionAlong) continue;
      if (Math.abs(yi - py[j]) >= track.disc.track.crossingClearance) continue;
      const dx = xi - px[j], dz = zi - pz[j];
      const d2 = dx * dx + dz * dz;
      if (d2 < worst.d) worst = { a: i, b: j, d: d2 };
      if (d2 < lim2 && below.length < 50000) below.push({ a: i, b: j, d: d2 });
    }
  }
  worst.d = Math.sqrt(worst.d);
  below.sort((p, q) => p.d - q.d);
  const near = (i: number, j: number) => {
    const dd = Math.abs(dist[i] - dist[j]);
    return Math.min(dd, L - dd) < 10;
  };
  const close: ClosePair[] = [];
  for (const p of below) {
    if (close.length >= maxPairs) break;
    if (close.some((c) => (near(c.a, p.a) && near(c.b, p.b)) || (near(c.a, p.b) && near(c.b, p.a)))) continue;
    close.push({ ...p, d: Math.sqrt(p.d) });
  }
  return { worst, close };
}

export interface ElevationInfo {
  top: number;
  maxGrade: number;
  maxGradeAt: number;
  maxStep: number;
  maxBend: number;
}

export function elevationInfo(track: Track): ElevationInfo {
  const n = track.count;
  const e: ElevationInfo = { top: 0, maxGrade: 0, maxGradeAt: 0, maxStep: 0, maxBend: 0 };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    e.top = Math.max(e.top, track.py[i]);
    if (Math.abs(track.grade[i]) > e.maxGrade) {
      e.maxGrade = Math.abs(track.grade[i]);
      e.maxGradeAt = i;
    }
    e.maxStep = Math.max(e.maxStep, Math.abs(track.py[j] - track.py[i]));
    e.maxBend = Math.max(e.maxBend, Math.abs(track.grade[j] - track.grade[i]));
  }
  return e;
}

/** fração do tempo de volta a travar e tempo de volta estimado (perfil do bot-lap) */
export function brakingEstimate(track: Track, lim: SpeedLimits = track.disc.rules.speedLimits()): { fraction: number; lapTime: number } {
  const R = track.disc.rules;
  const line = computeRacingLine(track, 0.4);
  const v = speedProfile(line, lim);
  const n = v.length;
  let total = 0;
  let braking = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dt = line.ds[i] / Math.max(0.5, (v[i] + v[j]) / 2);
    total += dt;
    if ((v[i] * v[i] - v[j] * v[j]) / (2 * line.ds[i]) > R.brakingDecel) braking += dt;
  }
  return { fraction: braking / total, lapTime: total };
}

// ---------------------------------------------------------------------------

const P = (track: Track, i: number): [number, number] => [+track.px[i].toFixed(2), +track.pz[i].toFixed(2)];

export function validateTrack(def: TrackDef, opts: { track?: Track; deep?: boolean } = {}): ValidationReport {
  const R = disciplineOf(def).rules;
  const issues: TrackIssue[] = [];
  const err = (code: IssueCode, message: string, at?: [number, number]) => issues.push({ level: 'error', code, message, ...(at ? { at } : {}) });
  const warn = (code: IssueCode, message: string, at?: [number, number]) => issues.push({ level: 'warning', code, message, ...(at ? { at } : {}) });

  if (!(def.width >= R.widthRange[0] && def.width <= R.widthRange[1])) {
    err('width-range', `Largura de ${fmt(def.width)} m fora dos limites (${fmt(R.widthRange[0])}–${fmt(R.widthRange[1], 0)} m).`);
  }
  let track: Track;
  try {
    track = opts.track ?? new Track(def);
    if (!(track.count >= 10) || !isFinite(track.length)) throw new Error('pista vazia');
  } catch {
    issues.push({ level: 'error', code: 'sections-close', message: 'O traçado não forma uma pista (pontos repetidos ou demasiado juntos).' });
    return { ok: false, issues, stats: null, track: null };
  }
  const n = track.count;
  const step = track.length / n;
  const hw = track.halfWidth;
  // até às barreiras (com escapatória, a pista ocupa mais do que a largura do asfalto)
  const bw = 2 * track.barrierHalf;

  // comprimento e área
  const L = track.length;
  const b = trackBounds(track);
  const centre: [number, number] = [+((b.x0 + b.x1) / 2).toFixed(2), +((b.z0 + b.z1) / 2).toFixed(2)];
  // pista montada num estádio: cabe no relvado (~125 × 90 m), voltas curtas como nas corridas em estádios
  const minL = track.def.venue?.stadium ? STADIUM_MIN_LENGTH : R.lengthRange[0];
  if (L < minL) err('length-range', `Volta curta demais: ${fmt(L, 0)} m (mínimo ${minL} m).`, centre);
  else if (L > R.lengthRange[1]) err('length-range', `Volta comprida demais: ${fmt(L, 0)} m (máximo ${R.lengthRange[1]} m).`, centre);
  const area: [number, number] = [b.x1 - b.x0 + bw, b.z1 - b.z0 + bw];
  if (area[0] * area[1] > R.maxArea || Math.max(area[0], area[1]) > R.maxSide) {
    err(
      'area-too-big',
      `Recinto grande demais: ${fmt(area[0], 0)} × ${fmt(area[1], 0)} m (máximo ${R.maxArea} m² e ${R.maxSide} m de lado).`,
      centre,
    );
  }

  // curvas demasiado apertadas: uma mensagem por troço abaixo do limite
  const radius = radiusProfile(track);
  let minR = Infinity;
  for (let i = 0; i < n; i++) minR = Math.min(minR, radius[i]);
  const tightLim = hw + R.tightMargin;
  if (minR < tightLim) {
    let s0 = 0;
    while (s0 < n && radius[s0] < tightLim) s0++;
    if (s0 === n) s0 = 0;
    for (let k = 0; k < n; k++) {
      const i = (s0 + k) % n;
      if (radius[i] >= tightLim) continue;
      // um troço por curva: falhas de menos de 2 m acima do limite não o partem
      const gap = Math.round(2 / step);
      let len = 0;
      let at = i;
      let above = 0;
      while (len < n) {
        const j = (i + len) % n;
        if (radius[j] < tightLim) {
          above = 0;
          if (radius[j] < radius[at]) at = j;
        } else if (++above > gap) break;
        len++;
      }
      err('too-tight', `Curva demasiado apertada para a largura: raio de ${fmt(radius[at], 2)} m (mínimo ${fmt(tightLim, 2)} m).`, P(track, at));
      k += len - 1;
    }
  }

  // troços demasiado próximos (barreiras sobrepostas) ou a pista a cruzar-se. Com
  // escapatória conta o asfalto: a escapatória encolhe sozinha onde dois troços se
  // aproximam (fica uma parede de pneus a meio, Track.barrierAt), por isso basta
  // que sobre sectionGap entre as bordas para a relva e as paredes
  const clearance = (track.barrierHalf > hw ? 2 * hw : bw) + R.sectionGap;
  const { close } = closeSections(track, clearance);
  for (const c of close) {
    const at: [number, number] = [+((track.px[c.a] + track.px[c.b]) / 2).toFixed(2), +((track.pz[c.a] + track.pz[c.b]) / 2).toFixed(2)];
    err(
      'sections-close',
      c.d < 0.5
        ? 'A pista cruza-se a si própria.'
        : `Troços demasiado próximos (barreiras sobrepostas): ${fmt(c.d, 1)} m entre eixos, mínimo ${fmt(clearance, 1)} m.`,
      at,
    );
  }

  // cruzamentos em dois níveis: só nas disciplinas que os têm (o kart, por agora, não)
  if (!R.crossings && track.crossings.length > 0) err('elevation', 'Esta disciplina não tem pontes nem túneis.', [track.crossings[0].x, track.crossings[0].z]);

  // desníveis (só pistas do jogo, como o Grand Slam)
  if (track.hasElevation) {
    const e = elevationInfo(track);
    if (e.maxGrade > 0.15) err('elevation', 'Rampa demasiado inclinada (> 15%).', P(track, e.maxGradeAt));
    if (e.maxBend > 0.01) err('elevation', 'Quina no perfil de altura.');
    for (const c of track.crossings) {
      if (c.upperY - c.lowerY < track.disc.track.crossingClearance) err('elevation', `Altura livre abaixo de ${track.disc.track.crossingClearance} m no cruzamento.`, [c.x, c.z]);
      for (let i = c.tunnelFrom; i !== c.tunnelTo; i = (i + 1) % n) {
        if (Math.abs(track.py[i] - c.lowerY) > 0.005) {
          err('elevation', `Piso do túnel não é plano em ${fmt(track.dist[i])} m.`, P(track, i));
          break;
        }
      }
    }
  }

  // palanque: fora da pista, mas perto
  if (def.driverStand) {
    const [sx, sz] = def.driverStand;
    const sq = track.query(sx, sz, -1, { index: 0, lateral: 0, distance: 0 });
    if (Math.abs(sq.lateral) < track.barrierHalf + R.standClearance) {
      err('stand-too-close', `Palanque demasiado perto da pista (mínimo ${fmt(R.standClearance)} m da barreira).`, [sx, sz]);
    }
  }

  // meta: tem de ficar numa reta (grelha 1 m atrás no sentido normal, à frente no invertido)
  {
    const w = Math.round(R.startClear / step);
    let kMax = 0;
    for (let d = -w; d <= w; d++) kMax = Math.max(kMax, Math.abs(track.curvature[(d + n) % n]));
    if (kMax > R.startMaxCurvature) {
      err('start-not-straight', `A meta tem de ficar numa reta (há curva a menos de ${R.startClear} m).`, P(track, 0));
    } else {
      // comprimento da reta para trás e para a frente da meta
      const kc = 1 / R.cornerRadius;
      let back = 0;
      while (back < n && Math.abs(track.curvature[(n - back) % n]) < kc) back++;
      let fwd = 0;
      while (fwd < n && Math.abs(track.curvature[fwd % n]) < kc) fwd++;
      const shortest = Math.min(back, fwd) * step;
      if (shortest < R.startGridStraight) {
        warn('start-short-grid', `Reta curta junto à meta (${fmt(shortest)} m): a partida faz-se já a curvar.`, P(track, 0));
      }
    }
  }

  // curvas (T1..Tn) e lições de desenho
  const spans = findCorners(track);
  const corners: CornerInfo[] = spans.map((c) => ({
    from: c.from / n,
    to: c.to / n,
    apex: c.apex / n,
    turnDeg: Math.abs((c.turn * 180) / Math.PI),
    left: c.turn > 0,
    minRadius: c.minR,
    label: cornerLabel(track, c),
  }));
  const along = (i: number, j: number) => (((j - i) % n) + n) % n * step;
  spans.forEach((c, k) => {
    const name = `T${k + 1}`;
    const deg = corners[k].turnDeg;
    if (deg >= R.hairpinTurnDeg && c.minR > R.hairpinMaxRadius) {
      warn(
        'hairpin-wide',
        `${name}: gancho largo (raio ${fmt(c.minR)} m): o carro encosta à barreira exterior sem perder tempo. Raio ≤ ${R.hairpinMaxRadius} m obriga a travar.`,
        P(track, c.apex),
      );
    }
    if (spans.length < 2) return;
    const prev = spans[(k - 1 + spans.length) % spans.length];
    const straight = along(prev.to, c.from);
    if (straight < R.longStraight) return;
    // conjunto de curvas encadeadas a seguir à reta
    let total = deg;
    for (let m = 1; m < spans.length; m++) {
      const a = spans[(k + m - 1) % spans.length];
      const nx = spans[(k + m) % spans.length];
      if (along(a.to, nx.from) >= R.cornerChainGap) break;
      total += Math.abs((nx.turn * 180) / Math.PI);
    }
    if (total < R.fastCornerDeg) {
      warn(
        'straight-into-fast-corner',
        `${name}: reta de ${fmt(straight, 0)} m a acabar numa curva de ${fmt(total, 0)}°: a travagem no fim desta reta não conta (faz-se quase a fundo).`,
        P(track, c.apex),
      );
    }
  });

  const stats: TrackStats = { length: L, minRadius: minR, area, corners, kerbs: track.kerbs.length };

  if (opts.deep) {
    const est = brakingEstimate(track);
    stats.brakingFraction = est.fraction;
    stats.lapEstimate = est.lapTime;
    if (est.fraction < R.lowBrakingFraction) {
      warn(
        'low-braking',
        `Trava-se pouco: ${fmt(est.fraction * 100, 0)}% do tempo de volta (menos de ${fmt(R.lowBrakingFraction * 100, 0)}%; as pistas do jogo têm mais de 30%). Retas a acabar em curvas apertadas dão travagens a sério.`,
      );
    }
  }

  return { ok: !issues.some((i) => i.level === 'error'), issues, stats, track };
}

/** ângulo (graus) que o polígono vira no vértice i */
function turnAtVertex(v: Vertice[], i: number): number {
  const n = v.length;
  const [px, pz] = v[(i - 1 + n) % n];
  const [x, z] = v[i];
  const [nx, nz] = v[(i + 1) % n];
  const a = Math.atan2(z - pz, x - px);
  const b = Math.atan2(nz - z, nx - x);
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs((d * 180) / Math.PI);
}

/** códigos que dizem respeito a um vértice do polígono (o mais próximo de `at`) */
const VERTEX_CODES = new Set<IssueCode>(['too-tight', 'hairpin-wide', 'straight-into-fast-corner']);

export function validateCustom(f: CustomTrackFile, opts: { deep?: boolean } = {}): ValidationReport {
  const R = disciplineOf(f).rules;
  const n = f.vertices.length;
  if (n < 3) {
    return { ok: false, issues: [{ level: 'error', code: 'few-vertices', message: 'São precisos pelo menos 3 vértices.' }], stats: null, track: null };
  }
  const verts = f.vertices.map((v, i) => (i === 0 ? ([v[0], v[1], 0] as Vertice) : v));
  // vértices repetidos (lado de comprimento 0) partem as contas de cantos()
  for (let i = 0; i < n; i++) {
    const a = verts[i], b = verts[(i + 1) % n];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) {
      return {
        ok: false,
        issues: [{ level: 'error', code: 'few-vertices', message: `Os vértices ${i + 1} e ${((i + 1) % n) + 1} estão no mesmo sítio.`, at: [a[0], a[1]], vertex: i }],
        stats: null,
        track: null,
      };
    }
  }
  const r = tryCantos(verts);
  if (!r.ok) {
    const i = r.edge;
    const j = (i + 1) % n;
    const m = /\(([\d.]+) > ([\d.]+) m\)/.exec(r.error);
    const detail = m ? ` (${m[1].replace('.', ',')} m > ${m[2].replace('.', ',')} m)` : '';
    return {
      ok: false,
      issues: [
        {
          level: 'error',
          code: 'fillets-overlap',
          message: `As curvas nos vértices ${i + 1} e ${j + 1} não cabem no lado${detail}: reduz os raios ou afasta os vértices.`,
          at: [(verts[i][0] + verts[j][0]) / 2, (verts[i][1] + verts[j][1]) / 2],
          vertex: i,
        },
      ],
      stats: null,
      track: null,
    };
  }
  const report = validateTrack(
    {
      id: f.id,
      name: f.name,
      points: r.points,
      width: f.width,
      defaultSurface: f.defaultSurface,
      zones: f.zones,
      kerbs: f.kerbs === 'auto' ? 'auto' : [],
      driverStand: f.driverStand,
    },
    opts,
  );
  const turn0 = turnAtVertex(verts, 0);
  if (turn0 > R.startMaxTurnDeg && !report.issues.some((i) => i.code === 'start-not-straight')) {
    report.issues.push({
      level: 'error',
      code: 'start-not-straight',
      message: `A meta tem de ficar numa reta: o traçado vira ${turn0.toFixed(0)}° no vértice da meta (máximo ${R.startMaxTurnDeg}°).`,
      at: [verts[0][0], verts[0][1]],
      vertex: 0,
    });
    report.ok = false;
  }
  for (const is of report.issues) {
    if (is.code === 'start-not-straight' || is.code === 'start-short-grid') is.vertex ??= 0;
    if (is.vertex != null || !is.at || !VERTEX_CODES.has(is.code)) continue;
    let best = 0;
    let bd = Infinity;
    verts.forEach((v, k) => {
      const d = Math.hypot(v[0] - is.at![0], v[1] - is.at![1]);
      if (d < bd) {
        bd = d;
        best = k;
      }
    });
    is.vertex = best;
  }
  return report;
}
