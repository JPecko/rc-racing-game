/**
 * Modelos para começar uma pista nova: uma oval simples e cópias de duas
 * pistas do jogo (com id e nome novos — as originais não se editam).
 */
import { TRACK_FILE_FORMAT, type BaseSurfaceId, type CustomTrackFile } from '../track/customFormat';
import { newCustomTrackId } from '../track/customTracks';
import type { Vertice } from '../track/defs/shapes';
import { PISTA_2, PISTA_2_VERTICES } from '../track/defs/pista2';
import { PISTA_3, PISTA_3_VERTICES } from '../track/defs/pista3';
import type { TrackDef, TrackZone } from '../track/track';

export type TemplateId = 'oval' | 'pista2' | 'pista3';

export interface TemplateInfo {
  id: TemplateId;
  label: string;
  note: string;
}

export const TEMPLATES: TemplateInfo[] = [
  { id: 'oval', label: 'Oval', note: 'Duas retas e duas curvas: para começar do zero' },
  { id: 'pista2', label: PISTA_2.name, note: 'Cópia da pista de asfalto e alcatifa' },
  { id: 'pista3', label: PISTA_3.name, note: 'Cópia da pista de relva' },
];

/** a oval: reta da meta para +x, curvas à direita de raio 9 m */
const OVAL_VERTICES: Vertice[] = [
  [0, 0, 0],
  [30, 0, 9],
  [30, 24, 9],
  [-30, 24, 9],
  [-30, 0, 9],
];

/** zonas no formato do editor: na v1 as faixas laterais são só metades (latMin: 0 ou latMax: 0) */
function editorZones(zones: TrackZone[] | undefined): TrackZone[] {
  return (zones ?? []).map((z) => {
    const out: TrackZone = { from: z.from, to: z.to, surface: z.surface };
    if (z.latMin != null && z.latMax == null) out.latMin = 0;
    else if (z.latMax != null && z.latMin == null) out.latMax = 0;
    return out;
  });
}

function base(name: string, vertices: Vertice[], width: number, surface: BaseSurfaceId): CustomTrackFile {
  const now = Date.now();
  return {
    format: TRACK_FILE_FORMAT,
    version: 1,
    id: newCustomTrackId(),
    name,
    width,
    defaultSurface: surface,
    vertices: vertices.map((v, i) => [v[0], v[1], i === 0 ? 0 : v[2]] as Vertice),
    zones: [],
    kerbs: 'auto',
    createdAt: now,
    updatedAt: now,
  };
}

function copyOf(def: TrackDef, vertices: Vertice[]): CustomTrackFile {
  const f = base(`${def.name} (cópia)`, vertices, def.width, def.defaultSurface as BaseSurfaceId);
  f.zones = editorZones(def.zones);
  f.kerbs = def.kerbs === 'auto' ? 'auto' : 'none';
  if (def.driverStand) f.driverStand = [def.driverStand[0], def.driverStand[1]];
  return f;
}

export function isTemplateId(s: string): s is TemplateId {
  return TEMPLATES.some((t) => t.id === s);
}

/** ficheiro novo (id novo) a partir de um modelo */
export function fromTemplate(id: TemplateId): CustomTrackFile {
  switch (id) {
    case 'pista2':
      return copyOf(PISTA_2, PISTA_2_VERTICES);
    case 'pista3':
      return copyOf(PISTA_3, PISTA_3_VERTICES);
    default:
      return base('Oval', OVAL_VERTICES, 4, 'asphalt');
  }
}
