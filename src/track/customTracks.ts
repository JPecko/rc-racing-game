/**
 * Pistas do utilizador no localStorage (uma chave com a lista toda).
 * Base comum: versão simples; o agente B completa (validação estrita do
 * ficheiro, quota, apagar fantasmas quando o traçado muda).
 */
import {
  CUSTOM_ID_PREFIX,
  TRACK_FILE_FORMAT,
  TRACK_FILE_VERSION,
  geometryHash,
  type CustomTrackFile,
} from './customFormat';

export const CUSTOM_TRACKS_KEY = 'rc.customTracks';
export const EDITOR_DRAFT_KEY = 'rc.editor.draft';

const listeners = new Set<() => void>();
/** sem localStorage (scripts em Node): lista em memória */
let memory: CustomTrackFile[] = [];

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readAll(): CustomTrackFile[] {
  const ls = storage();
  if (!ls) return memory.map((f) => structuredClone(f));
  try {
    const arr = JSON.parse(ls.getItem(CUSTOM_TRACKS_KEY) ?? '[]');
    return Array.isArray(arr) ? (arr as CustomTrackFile[]) : [];
  } catch {
    return [];
  }
}

function writeAll(list: CustomTrackFile[]): void {
  const ls = storage();
  if (!ls) memory = list.map((f) => structuredClone(f));
  else ls.setItem(CUSTOM_TRACKS_KEY, JSON.stringify(list));
  for (const fn of listeners) fn();
}

export function listCustomTracks(): CustomTrackFile[] {
  return readAll();
}

export function getCustomTrack(id: string): CustomTrackFile | undefined {
  return readAll().find((f) => f.id === id);
}

export function saveCustomTrack(f: CustomTrackFile): { geometryChanged: boolean } {
  const list = readAll();
  const i = list.findIndex((t) => t.id === f.id);
  const geometryChanged = i < 0 || geometryHash(list[i]) !== geometryHash(f);
  const saved = { ...structuredClone(f), updatedAt: Date.now() };
  if (i < 0) list.push(saved);
  else list[i] = saved;
  writeAll(list);
  return { geometryChanged };
}

export function deleteCustomTrack(id: string): void {
  writeAll(readAll().filter((f) => f.id !== id));
}

export function newCustomTrackId(): string {
  const taken = new Set(readAll().map((f) => f.id));
  for (;;) {
    let s = '';
    for (let i = 0; i < 8; i++) s += '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 36)];
    const id = CUSTOM_ID_PREFIX + s;
    if (!taken.has(id)) return id;
  }
}

export function serializeTrackFile(f: CustomTrackFile): string {
  return JSON.stringify(f, null, 2);
}

export function parseTrackFile(json: string): { ok: true; file: CustomTrackFile } | { ok: false; error: string } {
  try {
    const f = JSON.parse(json) as CustomTrackFile;
    if (f?.format !== TRACK_FILE_FORMAT) return { ok: false, error: 'Não é um ficheiro de pista.' };
    if (f.version > TRACK_FILE_VERSION) return { ok: false, error: 'Ficheiro de uma versão mais recente do jogo.' };
    return { ok: true, file: f };
  } catch {
    return { ok: false, error: 'Ficheiro inválido (JSON).' };
  }
}

/** avisa quando a lista muda (guardar/apagar); devolve a função para deixar de ouvir */
export function onCustomTracksChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
