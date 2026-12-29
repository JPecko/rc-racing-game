/**
 * Formato das pistas do editor (ficheiro .rcpista.json e localStorage).
 * Guarda-se só o polígono (vértices com raio): os pontos do eixo saem de
 * `cantos()` (determinístico). Mudar `cantos()` ou este formato = subir
 * TRACK_FILE_VERSION (e migrar em parseTrackFile).
 */
import { tryCantos, type Vertice } from './defs/shapes';
import type { TrackDef, TrackZone } from './track';
import type { SurfaceId } from '../physics/surfaces';
import { RC } from '../discipline/rc';
import type { DisciplineId } from '../discipline/types';

export const TRACK_FILE_FORMAT = 'rc-racing-track';
export const TRACK_FILE_VERSION = 1;
/** id usado pelo "Testar" do editor (o fantasma apaga-se em cada teste) */
export const EDITOR_TEST_ID = 'editor-teste';
/** ids das pistas do utilizador: 'u-' + 8 carateres [a-z0-9]; nunca '~' nem '@' */
export const CUSTOM_ID_PREFIX = 'u-';
/** RC: larguras admitidas (m); por disciplina: `disciplineById(f.discipline).rules.widthRange` */
export const WIDTH_RANGE = RC.rules.widthRange;
export const MAX_VERTICES = 60;
export const MAX_NAME_LENGTH = 32;
export type BaseSurfaceId = Exclude<SurfaceId, 'kerb'>;

export interface CustomTrackFile {
  format: typeof TRACK_FILE_FORMAT;
  version: 1;
  /** disciplina (escala e regras); em falta = RC (os ficheiros de antes do kart) */
  discipline?: DisciplineId;
  id: string;
  /** ≤ MAX_NAME_LENGTH carateres, sem espaços nas pontas */
  name: string;
  /** m, dentro de WIDTH_RANGE */
  width: number;
  defaultSurface: BaseSurfaceId;
  /** polígono pela ordem de corrida; vertices[0] = meta (raio forçado a 0); metros, arredondados a 0.1 */
  vertices: Vertice[];
  /** frações da volta 0..1; na v1 só há toda a largura, latMin: 0 (metade esquerda) ou latMax: 0 (metade direita) */
  zones: TrackZone[];
  kerbs: 'auto' | 'none';
  driverStand?: [number, number];
  /** ms desde 1970 */
  createdAt: number;
  updatedAt: number;
}

export function isCustomId(id: string): boolean {
  return /^u-[a-z0-9]{8}$/.test(id);
}

/** TrackDef jogável a partir de um ficheiro do editor; lança erro se o polígono não der pista */
export function defFromCustom(f: CustomTrackFile, idOverride?: string): TrackDef {
  const verts = f.vertices.map((v, i) => (i === 0 ? ([v[0], v[1], 0] as Vertice) : v));
  const r = tryCantos(verts);
  if (!r.ok) throw new Error(r.error);
  return {
    id: idOverride ?? f.id,
    name: f.name,
    ...(f.discipline ? { discipline: f.discipline } : {}),
    points: r.points,
    width: f.width,
    defaultSurface: f.defaultSurface,
    zones: f.zones.map((z) => ({ ...z })),
    kerbs: f.kerbs === 'auto' ? 'auto' : [],
    driverStand: f.driverStand ? [f.driverStand[0], f.driverStand[1]] : undefined,
  };
}

/** impressão digital do que muda a condução (não o nome): djb2 em hexadecimal */
export function geometryHash(f: CustomTrackFile): string {
  // a disciplina só entra se não for RC (as pistas de antes mantêm a impressão digital e os fantasmas)
  const geo: unknown[] = [f.vertices, f.width, f.zones, f.defaultSurface, f.kerbs];
  if (f.discipline && f.discipline !== 'rc') geo.push(f.discipline);
  const s = JSON.stringify(geo);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16).padStart(8, '0');
}
