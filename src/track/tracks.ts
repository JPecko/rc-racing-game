import type { TrackDef } from './track';
import { QUINTA_DO_PO } from './defs/quintaDoPo';
import { PISTA_2 } from './defs/pista2';
import { PISTA_3 } from './defs/pista3';
import { GRAND_SLAM } from './defs/grandSlam';

/**
 * Pistas do jogo, pela ordem do menu. Cada pista vive no seu ficheiro em
 * defs/ (dados puros: o mesmo formato que um futuro editor irá produzir).
 */
export const TRACKS: TrackDef[] = [QUINTA_DO_PO, PISTA_2, PISTA_3, GRAND_SLAM];

/** a primeira pista (a dos testes de física e da condução afinada) */
export const SAMPLE_TRACK = QUINTA_DO_PO;

export function trackById(id: string | null | undefined): TrackDef | undefined {
  return TRACKS.find((t) => t.id === id);
}

/** scripts: `--track=<id>` escolhe a pista (por omissão, a primeira) */
export function trackFromArgs(argv: string[] = process.argv): TrackDef {
  const arg = argv.find((a) => a.startsWith('--track='))?.slice('--track='.length);
  if (!arg) return SAMPLE_TRACK;
  const def = trackById(arg);
  if (!def) throw new Error(`Pista desconhecida: ${arg} (há: ${TRACKS.map((t) => t.id).join(', ')})`);
  return def;
}
