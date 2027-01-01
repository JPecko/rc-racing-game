import type { TrackDef } from './track';
import { QUINTA_DO_PO } from './defs/quintaDoPo';
import { PISTA_2 } from './defs/pista2';
import { PISTA_3 } from './defs/pista3';
import { GRAND_SLAM } from './defs/grandSlam';
import { KART_TESTE } from './defs/kartTeste';
import { KART_PALMELA } from './defs/kartPalmela';
import { KART_KIRO } from './defs/kartKiro';
import { KART_INDOOR } from './defs/kartIndoor';
import { defFromCustom, geometryHash, isCustomId } from './customFormat';
import { listCustomTracks, onCustomTracksChanged } from './customTracks';

/**
 * Pistas do jogo, pela ordem do menu. Cada pista vive no seu ficheiro em
 * defs/ (dados puros: o mesmo formato que o editor produz).
 */
export const TRACKS: TrackDef[] = [QUINTA_DO_PO, PISTA_2, PISTA_3, GRAND_SLAM];

/**
 * Pistas de kart: no contra-relógio e na competição, num grupo à parte
 * ("Kart 125"); uma competição corre-se toda com o mesmo veículo.
 */
export const KART_TRACKS: TrackDef[] = [KART_TESTE, KART_PALMELA, KART_KIRO, KART_INDOOR];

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
  return allTracks().find((t) => t.id === id) ?? KART_TRACKS.find((t) => t.id === id);
}

/** scripts: `--track=<id>` escolhe a pista (por omissão, a primeira) */
export function trackFromArgs(argv: string[] = process.argv): TrackDef {
  const arg = argv.find((a) => a.startsWith('--track='))?.slice('--track='.length);
  if (!arg) return SAMPLE_TRACK;
  const def = trackById(arg);
  if (!def) throw new Error(`Pista desconhecida: ${arg} (há: ${TRACKS.map((t) => t.id).join(', ')})`);
  return def;
}
