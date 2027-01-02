import type { TrackDef } from './track';
import { QUINTA_DO_PO } from './defs/quintaDoPo';
import { PISTA_2 } from './defs/pista2';
import { PISTA_3 } from './defs/pista3';
import { GRAND_SLAM } from './defs/grandSlam';
import { KART_TESTE } from './defs/kartTeste';
import { KART_PALMELA } from './defs/kartPalmela';
import { KART_KIRO } from './defs/kartKiro';
import { KART_INDOOR } from './defs/kartIndoor';
import { KART_MONTIJO, KART_MONTIJO_INTERIOR } from './defs/kartMontijo';
import { defFromCustom, geometryHash, isCustomId } from './customFormat';
import { listCustomTracks, onCustomTracksChanged } from './customTracks';

/**
 * Pistas do jogo, pela ordem do menu. Cada pista vive no seu ficheiro em
 * defs/ (dados puros: o mesmo formato que o editor produz).
 */
export const TRACKS: TrackDef[] = [QUINTA_DO_PO, PISTA_2, PISTA_3, GRAND_SLAM];

/**
 * Pistas de kart: no contra-relógio e na competição, num grupo à parte
 * ("Kart"); uma competição corre-se toda com o mesmo veículo.
 */
export const KART_TRACKS: TrackDef[] = [KART_TESTE, KART_PALMELA, KART_KIRO, KART_INDOOR, KART_MONTIJO, KART_MONTIJO_INTERIOR];

/** os karts: o 125 ao ar livre, o elétrico das pistas cobertas e o elétrico de aluguer (Montijo) */
export type KartKind = '125' | 'electric' | 'rental';
export const KART_KINDS: readonly KartKind[] = ['125', 'electric', 'rental'];
/** sufixo do id da pista corrida com o outro kart (recordes e fantasmas à parte) */
const KIND_SUFFIX: Record<KartKind, string> = { '125': '~125', electric: '~eletrico', rental: '~aluguer' };

/** o kart de origem de uma pista de kart (o elétrico no indoor, o 125 nas outras) */
export const kartKindOf = (def: TrackDef): KartKind => def.kart ?? '125';

const variants = new Map<string, TrackDef>();
/**
 * A pista de kart corrida com o kart `kind`: a própria, se for o dela; senão uma cópia com
 * o outro kart e o id com sufixo (`kart-palmela~eletrico`), para os recordes, os fantasmas e
 * as competições ficarem à parte. Sempre o mesmo objeto para o mesmo par.
 */
export function kartVariant(def: TrackDef, kind: KartKind): TrackDef {
  if (kartKindOf(def) === kind) return def;
  const id = def.id + KIND_SUFFIX[kind];
  let v = variants.get(id);
  if (!v) {
    v = { ...def, id, kart: kind === '125' ? undefined : kind };
    variants.set(id, v);
  }
  return v;
}

/** nomes dos karts nos menus */
export const KART_KIND_LABELS: Record<KartKind, string> = { '125': 'Kart 125', electric: 'Kart elétrico', rental: 'Kart de aluguer' };

/** a pista de origem de uma pista de kart (a própria, ou aquela de que é a versão com o outro kart) */
export function kartBase(def: TrackDef): TrackDef {
  return KART_TRACKS.find((t) => t.id === def.id || def.id.startsWith(t.id + '~')) ?? def;
}

/** todas as pistas de kart com todos os karts (ids que o online e as competições aceitam) */
export function kartTrackChoices(): TrackDef[] {
  return KART_TRACKS.flatMap((d) => [d, ...KART_KINDS.filter((k) => k !== kartKindOf(d)).map((k) => kartVariant(d, k))]);
}

/** a primeira pista (a dos testes de física e da condução afinada) */
export const SAMPLE_TRACK = QUINTA_DO_PO;

/** cache das pistas do utilizador já convertidas (o mesmo objeto enquanto não mudarem) */
let customCache: { key: string; def: TrackDef }[] = [];
let customDirty = true;
onCustomTracksChanged(() => {
  customDirty = true;
});

function customDefs(): TrackDef[] {
  if (customDirty) {
    customDirty = false;
    const old = new Map(customCache.map((c) => [c.key, c.def]));
    customCache = [];
    for (const f of listCustomTracks()) {
      const key = `${f.id}|${f.name}|${geometryHash(f)}|${f.driverStand ?? ''}`;
      try {
        customCache.push({ key, def: old.get(key) ?? defFromCustom(f) });
      } catch {
        /* polígono inválido: fica fora das listas */
      }
    }
  }
  return customCache.map((c) => c.def);
}

/** pistas do jogo + pistas do utilizador (editor) */
export function allTracks(): TrackDef[] {
  return [...TRACKS, ...customDefs()];
}

export function isCustomTrack(id: string): boolean {
  return isCustomId(id);
}

export function trackById(id: string | null | undefined): TrackDef | undefined {
  if (!id) return undefined;
  const found = allTracks().find((t) => t.id === id) ?? KART_TRACKS.find((t) => t.id === id);
  if (found) return found;
  // pista de kart com o outro kart (`kart-palmela~eletrico`, `kart-indoor~125`)
  for (const kind of KART_KINDS) {
    const sfx = KIND_SUFFIX[kind];
    if (!id.endsWith(sfx)) continue;
    const base = KART_TRACKS.find((t) => t.id === id.slice(0, -sfx.length));
    if (base) return kartVariant(base, kind);
  }
  return undefined;
}

/** scripts: `--track=<id>` escolhe a pista (por omissão, a primeira) */
export function trackFromArgs(argv: string[] = process.argv): TrackDef {
  const arg = argv.find((a) => a.startsWith('--track='))?.slice('--track='.length);
  if (!arg) return SAMPLE_TRACK;
  const def = trackById(arg);
  if (!def) throw new Error(`Pista desconhecida: ${arg} (há: ${TRACKS.map((t) => t.id).join(', ')})`);
  return def;
}
