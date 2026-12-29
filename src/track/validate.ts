/**
 * Validação de pistas: a mesma do `npm run check-track`, mas importável pelo
 * editor (sem DOM, sem three.js). Erros impedem testar/guardar; avisos são
 * lições de desenho (a pista corre, mas fica pior).
 *
 * Custo (ver o relatório do editor): uma pista de ~400 m valida em poucos ms;
 * `deep` (trajetória ideal + perfil de velocidade) custa mais e o editor só a
 * corre com atraso depois da última edição.
 */
import { CROSSING_CLEARANCE, Track, type TrackDef } from './track';
import { tryCantos, type Vertice } from './defs/shapes';
import { WIDTH_RANGE, type CustomTrackFile } from './customFormat';
import { computeRacingLine, speedProfile, type SpeedLimits } from './racingLine';
import { BUGGY_1_10 } from '../physics/car';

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
// Limites (calibrados nas pistas do jogo: 191–394 m de volta; a maior área é
// a do Grand Slam, 130,6 × 44,1 m ≈ 5760 m²)

/** folga mínima entre o raio do eixo e meia largura (m) */
export const TIGHT_MARGIN = 0.6;
/** distância mínima entre eixos de troços não adjacentes, além da largura (m) */
export const SECTION_GAP = 1.5;
/** dois troços só se comparam se estiverem a mais disto ao longo da volta (m) */
const SECTION_ALONG = 15;
export const LENGTH_RANGE = [80, 700] as const;
/** área (m²) e lado (m) máximos, com barreiras: ~1,3× o Grand Slam (a textura do chão é única) */
export const MAX_AREA = 7500;
export const MAX_SIDE = 170;
/** palanque a pelo menos isto da barreira (m) */
export const STAND_CLEARANCE = 1.5;
/** curvas: troços com raio abaixo disto (m), como na lista do check-track */
export const CORNER_RADIUS = 12;
/** meta: sem curvas a menos disto da linha (m), para a frente e para trás (grelha nos dois sentidos) */
export const START_CLEAR = 3;
/** curvatura máxima junto à meta (1/m) */
const START_MAX_CURVATURE = 1 / 20;
/** desvio máximo do polígono no vértice da meta (graus) */
export const START_MAX_TURN_DEG = 3;
/** aviso: reta antes/depois da meta mais curta do que isto (m) */
export const START_GRID_STRAIGHT = 4;
/** aviso: gancho (≥ 150°) com raio mínimo acima disto (m) */
export const HAIRPIN_TURN_DEG = 150;
export const HAIRPIN_MAX_RADIUS = 4;
/** aviso: reta ≥ isto (m) a acabar num conjunto de curvas que vira menos de FAST_CORNER_DEG */
export const LONG_STRAIGHT = 20;
export const FAST_CORNER_DEG = 80;
/** curvas a menos disto (m) umas das outras contam como um só conjunto */
const CORNER_CHAIN_GAP = 8;
/**
 * aviso (deep): menos do que esta fração do tempo de volta a travar. As pistas
 * do jogo dão 33–38%; uma oval de raios largos (≥ 15 m) dá 14–20%, porque mesmo
 * aí o perfil trava um pouco antes de cada curva.
 */
export const LOW_BRAKING_FRACTION = 0.2;
/** desaceleração (m/s²) a partir da qual o perfil conta como travagem (como o bot-lap) */
const BRAKING_DECEL = 3;

/** limites por omissão do bot-lap (lat 9,5 m/s², travagem 8 m/s², buggy 1/10) */
export function botLimits(latAccel = 9.5, brakeDecel = 8): SpeedLimits {
  const p = BUGGY_1_10;
  return {
    latAccel,
    brakeDecel,
    accel: (v) => Math.min(9, (p.motorForce * Math.max(0, 1 - v / p.topSpeed) - p.dragCoef * v * v) / p.mass),
    topSpeed: p.topSpeed * 0.95,
  };
}

// ---------------------------------------------------------------------------
// Medidas (também usadas pelo scripts/check-track.ts para imprimir)

const fmt = (v: number, d = 1) => v.toFixed(d).replace('.', ',');

/** raio de curvatura em cada amostra pelo ângulo entre tangentes a ±5 amostras (como o check-track) */
export function radiusProfile(track: Track): Float64Array {
  const n = track.count;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i - 5 + n) % n;
    const q = (i + 5) % n;
    const ang = Math.atan2(track.tx[p] * track.tz[q] - track.tz[p] * track.tx[q], track.tx[p] * track.tx[q] + track.tz[p] * track.tz[q]);
    out[i] = Math.abs((10 * 0.2) / (ang || 1e-9));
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
  const n = track.count;
  const corners: CornerSpan[] = [];
  const kc = 1 / CORNER_RADIUS;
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
      if (Math.min(dd, L - dd) < SECTION_ALONG) continue;
      if (Math.abs(yi - py[j]) >= CROSSING_CLEARANCE) continue;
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
export function brakingEstimate(track: Track, lim: SpeedLimits = botLimits()): { fraction: number; lapTime: number } {
  const line = computeRacingLine(track, 0.4);
  const v = speedProfile(line, lim);
  const n = v.length;
  let total = 0;
  let braking = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dt = line.ds[i] / Math.max(0.5, (v[i] + v[j]) / 2);
    total += dt;
    if ((v[i] * v[i] - v[j] * v[j]) / (2 * line.ds[i]) > BRAKING_DECEL) braking += dt;
  }
  return { fraction: braking / total, lapTime: total };
}

// ---------------------------------------------------------------------------

const P = (track: Track, i: number): [number, number] => [+track.px[i].toFixed(2), +track.pz[i].toFixed(2)];

export function validateTrack(def: TrackDef, opts: { track?: Track; deep?: boolean } = {}): ValidationReport {
  const issues: TrackIssue[] = [];
  const err = (code: IssueCode, message: string, at?: [number, number]) => issues.push({ level: 'error', code, message, ...(at ? { at } : {}) });
  const warn = (code: IssueCode, message: string, at?: [number, number]) => issues.push({ level: 'warning', code, message, ...(at ? { at } : {}) });

  if (!(def.width >= WIDTH_RANGE[0] && def.width <= WIDTH_RANGE[1])) {
    err('width-range', `Largura de ${fmt(def.width)} m fora dos limites (${fmt(WIDTH_RANGE[0])}–${fmt(WIDTH_RANGE[1], 0)} m).`);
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

  // comprimento e área
  const L = track.length;
  const b = trackBounds(track);
  const centre: [number, number] = [+((b.x0 + b.x1) / 2).toFixed(2), +((b.z0 + b.z1) / 2).toFixed(2)];
  if (L < LENGTH_RANGE[0]) err('length-range', `Volta curta demais: ${fmt(L, 0)} m (mínimo ${LENGTH_RANGE[0]} m).`, centre);
  else if (L > LENGTH_RANGE[1]) err('length-range', `Volta comprida demais: ${fmt(L, 0)} m (máximo ${LENGTH_RANGE[1]} m).`, centre);
  const area: [number, number] = [b.x1 - b.x0 + def.width, b.z1 - b.z0 + def.width];
  if (area[0] * area[1] > MAX_AREA || Math.max(area[0], area[1]) > MAX_SIDE) {
    err(
      'area-too-big',
      `Recinto grande demais: ${fmt(area[0], 0)} × ${fmt(area[1], 0)} m (máximo ${MAX_AREA} m² e ${MAX_SIDE} m de lado).`,
      centre,
    );
  }

  // curvas demasiado apertadas: uma mensagem por troço abaixo do limite
  const radius = radiusProfile(track);
  let minR = Infinity;
  for (let i = 0; i < n; i++) minR = Math.min(minR, radius[i]);
  const tightLim = hw + TIGHT_MARGIN;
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

  // troços demasiado próximos (barreiras sobrepostas) ou a pista a cruzar-se
  const clearance = def.width + SECTION_GAP;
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

  // desníveis (só pistas do jogo, como o Grand Slam)
  if (track.hasElevation) {
    const e = elevationInfo(track);
    if (e.maxGrade > 0.15) err('elevation', 'Rampa demasiado inclinada (> 15%).', P(track, e.maxGradeAt));
    if (e.maxBend > 0.01) err('elevation', 'Quina no perfil de altura.');
    for (const c of track.crossings) {
      if (c.upperY - c.lowerY < CROSSING_CLEARANCE) err('elevation', `Altura livre abaixo de ${CROSSING_CLEARANCE} m no cruzamento.`, [c.x, c.z]);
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
    if (Math.abs(sq.lateral) < hw + STAND_CLEARANCE) {
      err('stand-too-close', `Palanque demasiado perto da pista (mínimo ${fmt(STAND_CLEARANCE)} m da barreira).`, [sx, sz]);
    }
  }

  // meta: tem de ficar numa reta (grelha 1 m atrás no sentido normal, à frente no invertido)
  {
    const w = Math.round(START_CLEAR / step);
    let kMax = 0;
    for (let d = -w; d <= w; d++) kMax = Math.max(kMax, Math.abs(track.curvature[(d + n) % n]));
    if (kMax > START_MAX_CURVATURE) {
      err('start-not-straight', `A meta tem de ficar numa reta (há curva a menos de ${START_CLEAR} m).`, P(track, 0));
    } else {
      // comprimento da reta para trás e para a frente da meta
      const kc = 1 / CORNER_RADIUS;
      let back = 0;
      while (back < n && Math.abs(track.curvature[(n - back) % n]) < kc) back++;
      let fwd = 0;
      while (fwd < n && Math.abs(track.curvature[fwd % n]) < kc) fwd++;
      const shortest = Math.min(back, fwd) * step;
      if (shortest < START_GRID_STRAIGHT) {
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
    if (deg >= HAIRPIN_TURN_DEG && c.minR > HAIRPIN_MAX_RADIUS) {
      warn(
        'hairpin-wide',
        `${name}: gancho largo (raio ${fmt(c.minR)} m): o carro encosta à barreira exterior sem perder tempo. Raio ≤ ${HAIRPIN_MAX_RADIUS} m obriga a travar.`,
        P(track, c.apex),
      );
    }
    if (spans.length < 2) return;
    const prev = spans[(k - 1 + spans.length) % spans.length];
    const straight = along(prev.to, c.from);
    if (straight < LONG_STRAIGHT) return;
    // conjunto de curvas encadeadas a seguir à reta
    let total = deg;
    for (let m = 1; m < spans.length; m++) {
      const a = spans[(k + m - 1) % spans.length];
      const nx = spans[(k + m) % spans.length];
      if (along(a.to, nx.from) >= CORNER_CHAIN_GAP) break;
      total += Math.abs((nx.turn * 180) / Math.PI);
    }
    if (total < FAST_CORNER_DEG) {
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
    if (est.fraction < LOW_BRAKING_FRACTION) {
      warn(
        'low-braking',
        `Trava-se pouco: ${fmt(est.fraction * 100, 0)}% do tempo de volta (menos de ${fmt(LOW_BRAKING_FRACTION * 100, 0)}%; as pistas do jogo têm mais de 30%). Retas a acabar em curvas apertadas dão travagens a sério.`,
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
  if (turn0 > START_MAX_TURN_DEG && !report.issues.some((i) => i.code === 'start-not-straight')) {
    report.issues.push({
      level: 'error',
      code: 'start-not-straight',
      message: `A meta tem de ficar numa reta: o traçado vira ${turn0.toFixed(0)}° no vértice da meta (máximo ${START_MAX_TURN_DEG}°).`,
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
