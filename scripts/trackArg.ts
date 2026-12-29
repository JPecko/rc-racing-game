/**
 * Escolha da pista nos scripts:
 *
 *   --track=<id>            uma pista do jogo (ids em src/track/tracks.ts)
 *   --track-file=<ficheiro> uma pista do editor (.rcpista.json exportado)
 *
 * Em Node não há localStorage: as pistas do utilizador só chegam por ficheiro.
 */
import { readFileSync } from 'node:fs';
import type { TrackDef } from '../src/track/track';
import { SAMPLE_TRACK, TRACKS, trackById } from '../src/track/tracks';
import { parseTrackFile } from '../src/track/customTracks';
import { defFromCustom, type CustomTrackFile } from '../src/track/customFormat';

function argValue(argv: string[], name: string): string | undefined {
  return argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}

/** lê e valida (a estrutura) um ficheiro de pista do editor; lança erro com a razão */
export function loadTrackFile(path: string): CustomTrackFile {
  let json: string;
  try {
    json = readFileSync(path, 'utf8');
  } catch (e) {
    throw new Error(`Não consegui ler ${path}: ${(e as Error).message}`);
  }
  const r = parseTrackFile(json);
  if (!r.ok) throw new Error(`${path}: ${r.error}`);
  return r.file;
}

/** a pista pedida (ou null sem --track/--track-file) e, se veio de ficheiro, o ficheiro */
export function requestedTrack(argv: string[] = process.argv): { def: TrackDef; file?: CustomTrackFile } | null {
  const path = argValue(argv, 'track-file');
  if (path) {
    const file = loadTrackFile(path);
    try {
      return { def: defFromCustom(file), file };
    } catch (e) {
      throw new Error(`${path}: o polígono não dá pista (${(e as Error).message})`);
    }
  }
  const id = argValue(argv, 'track');
  if (!id) return null;
  const def = trackById(id);
  if (!def) throw new Error(`Pista desconhecida: ${id} (há: ${TRACKS.map((t) => t.id).join(', ')})`);
  return { def };
}

/** a pista pedida; por omissão a primeira (a dos testes de física) */
export function trackFromArgs(argv: string[] = process.argv): TrackDef {
  return requestedTrack(argv)?.def ?? SAMPLE_TRACK;
}
