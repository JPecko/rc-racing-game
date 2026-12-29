/**
 * Validação de pistas (a mesma do `npm run check-track`, mas importável pelo
 * editor). STUB da base comum: a implementação a sério vem do agente B.
 */
import { Track, type TrackDef } from './track';
import { tryCantos } from './defs/shapes';
import type { CustomTrackFile } from './customFormat';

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
  /** largura × profundidade (m) */
  area: [number, number];
  corners: CornerInfo[];
  kerbs: number;
}

export interface ValidationReport {
  /** sem erros (os avisos não contam) */
  ok: boolean;
  issues: TrackIssue[];
  stats: TrackStats | null;
  track: Track | null;
}

export function validateTrack(def: TrackDef, opts: { track?: Track; deep?: boolean } = {}): ValidationReport {
  let track: Track;
  try {
    track = opts.track ?? new Track(def);
  } catch (e) {
    return { ok: false, issues: [{ level: 'error', code: 'sections-close', message: String(e) }], stats: null, track: null };
  }
  const xs = def.points.map((p) => p[0]);
  const zs = def.points.map((p) => p[1]);
  const stats: TrackStats = {
    length: track.length,
    minRadius: Infinity,
    area: [Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)],
    corners: [],
    kerbs: 0,
  };
  return { ok: true, issues: [], stats, track };
}

export function validateCustom(f: CustomTrackFile, opts: { deep?: boolean } = {}): ValidationReport {
  if (f.vertices.length < 3) {
    return { ok: false, issues: [{ level: 'error', code: 'few-vertices', message: 'São precisos pelo menos 3 vértices.' }], stats: null, track: null };
  }
  const r = tryCantos(f.vertices.map((v, i) => (i === 0 ? [v[0], v[1], 0] : v)));
  if (!r.ok) {
    return {
      ok: false,
      issues: [{ level: 'error', code: 'fillets-overlap', message: r.error, vertex: r.edge }],
      stats: null,
      track: null,
    };
  }
  return validateTrack(
    { id: f.id, name: f.name, points: r.points, width: f.width, defaultSurface: f.defaultSurface, zones: f.zones, kerbs: f.kerbs === 'auto' ? 'auto' : [], driverStand: f.driverStand },
    opts,
  );
}
