/**
 * Pistas do utilizador no localStorage (uma chave com a lista toda).
 *
 * Tudo o que entra (ficheiro importado ou o próprio localStorage, que o
 * utilizador pode mexer) passa por `sanitizeTrackFile`: só sai um
 * CustomTrackFile limpo, com os campos conhecidos e valores dentro dos limites.
 * Quando o traçado de uma pista muda (ou a pista se apaga), os fantasmas dela
 * (nos dois sentidos) deixam de valer e apagam-se.
 */
import {
  CUSTOM_ID_PREFIX,
  MAX_NAME_LENGTH,
  MAX_VERTICES,
  TRACK_FILE_FORMAT,
  TRACK_FILE_VERSION,
  geometryHash,
  isCustomId,
  type BaseSurfaceId,
  type CustomTrackFile,
} from './customFormat';
import type { TrackZone } from './track';
import type { Vertice } from './defs/shapes';
import { SURFACES } from '../physics/surfaces';
import { disciplineById, isAvailableDiscipline, type DisciplineId } from '../discipline';
import { courseId } from './direction';
import { clearGhost } from '../game/ghost';

export const CUSTOM_TRACKS_KEY = 'rc.customTracks';
export const EDITOR_DRAFT_KEY = 'rc.editor.draft';
/** zonas de piso por pista (mais do que isto é lixo) */
export const MAX_ZONES = 64;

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
  let arr: unknown;
  try {
    arr = JSON.parse(ls.getItem(CUSTOM_TRACKS_KEY) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const out: CustomTrackFile[] = [];
  const seen = new Set<string>();
  for (const raw of arr) {
    const r = sanitizeTrackFile(raw);
    if (r.ok && !seen.has(r.file.id)) {
      seen.add(r.file.id);
      out.push(r.file);
    }
  }
  return out;
}

/** grava a lista; devolve a mensagem de erro se não houver espaço (a lista antiga fica) */
function writeAll(list: CustomTrackFile[]): string | undefined {
  const ls = storage();
  if (!ls) memory = list.map((f) => structuredClone(f));
  else {
    try {
      ls.setItem(CUSTOM_TRACKS_KEY, JSON.stringify(list));
    } catch {
      return 'Sem espaço no armazenamento do browser para guardar a pista.';
    }
  }
  for (const fn of listeners) fn();
  return undefined;
}

/** fantasmas da pista nos dois sentidos */
function clearGhosts(id: string): void {
  if (!storage()) return;
  for (const rev of [false, true]) {
    try {
      clearGhost(courseId(id, rev));
    } catch {
      /* sem acesso ao armazenamento: nada a apagar */
    }
  }
}

export function listCustomTracks(): CustomTrackFile[] {
  return readAll();
}

export function getCustomTrack(id: string): CustomTrackFile | undefined {
  return readAll().find((f) => f.id === id);
}

/**
 * Guarda (cria ou substitui pelo id). `geometryChanged`: pista nova ou com
 * outro traçado/pisos/largura (os fantasmas foram apagados). Com `error` não
 * se gravou nada (ficheiro inválido ou sem espaço).
 */
export function saveCustomTrack(f: CustomTrackFile): { geometryChanged: boolean; error?: string } {
  const clean = sanitizeTrackFile(f);
  if (!clean.ok) return { geometryChanged: false, error: clean.error };
  const list = readAll();
  const i = list.findIndex((t) => t.id === clean.file.id);
  const geometryChanged = i < 0 || geometryHash(list[i]) !== geometryHash(clean.file);
  const saved = { ...clean.file, updatedAt: Date.now() };
  if (i < 0) list.push(saved);
  else list[i] = saved;
  const error = writeAll(list);
  if (error) return { geometryChanged: false, error };
  if (geometryChanged) clearGhosts(saved.id);
  return { geometryChanged };
}

export function deleteCustomTrack(id: string): void {
  const list = readAll();
  const left = list.filter((f) => f.id !== id);
  if (left.length === list.length) return;
  // apagar só encolhe a lista: não falha por falta de espaço
  writeAll(left);
  clearGhosts(id);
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
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: 'Ficheiro inválido (JSON).' };
  }
  return sanitizeTrackFile(raw);
}

// ---------------------------------------------------------------------------
// validação estrita da estrutura (a geometria valida-se em validate.ts)

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round1 = (v: number) => Math.round(v * 10) / 10;
/** coordenadas acima disto (m) não são uma pista: o recinto máximo tem 170 m */
const MAX_COORD = 1000;

function isBaseSurface(s: unknown): s is BaseSurfaceId {
  return typeof s === 'string' && s !== 'kerb' && Object.prototype.hasOwnProperty.call(SURFACES, s);
}

/** limpa um nome: sem carateres de controlo, espaços colapsados, ≤ MAX_NAME_LENGTH */
export function cleanTrackName(name: unknown): string {
  const s = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return [...s].slice(0, MAX_NAME_LENGTH).join('').trim() || 'Pista sem nome';
}

function cleanZone(z: unknown): TrackZone | null {
  if (!z || typeof z !== 'object') return null;
  const o = z as Record<string, unknown>;
  if (!fin(o.from) || !fin(o.to) || !isBaseSurface(o.surface)) return null;
  const frac = (v: number) => Math.min(1, Math.max(0, v));
  const from = frac(o.from);
  const to = frac(o.to);
  if (from === to) return null;
  const out: TrackZone = { from, to, surface: o.surface };
  // v1: toda a largura, ou metade (latMin: 0 = metade esquerda; latMax: 0 = metade direita)
  const hasMin = o.latMin != null;
  const hasMax = o.latMax != null;
  if (hasMin && hasMax) return null;
  if (hasMin) {
    if (o.latMin !== 0) return null;
    out.latMin = 0;
  } else if (hasMax) {
    if (o.latMax !== 0) return null;
    out.latMax = 0;
  }
  return out;
}

/**
 * Aceita só um CustomTrackFile bem formado: formato e versão certos, id do
 * utilizador, números finitos, pisos conhecidos (nunca 'kerb'), 3..MAX_VERTICES
 * vértices. Corrige o que é só "fora dos limites": largura (WIDTH_RANGE), raios
 * negativos, nome comprido, zonas estragadas (saem).
 */
export function sanitizeTrackFile(raw: unknown): { ok: true; file: CustomTrackFile } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Não é um ficheiro de pista.' };
  const o = raw as Record<string, unknown>;
  if (o.format !== TRACK_FILE_FORMAT) return { ok: false, error: 'Não é um ficheiro de pista.' };
  if (!fin(o.version) || !Number.isInteger(o.version) || o.version < 1) return { ok: false, error: 'Ficheiro de pista inválido (versão).' };
  if (o.version > TRACK_FILE_VERSION) return { ok: false, error: 'Ficheiro de uma versão mais recente do jogo: atualiza o jogo para o abrir.' };
  if (typeof o.id !== 'string' || !isCustomId(o.id)) return { ok: false, error: 'Ficheiro de pista inválido (identificador).' };
  if (o.discipline != null && !isAvailableDiscipline(o.discipline)) return { ok: false, error: 'Pista de uma disciplina que esta versão do jogo não tem.' };
  const disc = disciplineById(o.discipline as DisciplineId | undefined);
  if (!fin(o.width)) return { ok: false, error: 'Ficheiro de pista inválido (largura).' };
  if (!isBaseSurface(o.defaultSurface)) return { ok: false, error: 'Ficheiro de pista inválido (piso desconhecido).' };
  if (!Array.isArray(o.vertices) || o.vertices.length < 3) return { ok: false, error: 'Ficheiro de pista inválido: são precisos pelo menos 3 vértices.' };
  if (o.vertices.length > MAX_VERTICES) return { ok: false, error: `Ficheiro de pista inválido: mais de ${MAX_VERTICES} vértices.` };
  const vertices: Vertice[] = [];
  for (const v of o.vertices) {
    if (!Array.isArray(v) || v.length < 3 || !fin(v[0]) || !fin(v[1]) || !fin(v[2])) return { ok: false, error: 'Ficheiro de pista inválido (vértices).' };
    if (Math.abs(v[0]) > MAX_COORD || Math.abs(v[1]) > MAX_COORD || v[2] > MAX_COORD) return { ok: false, error: 'Ficheiro de pista inválido (vértices fora do recinto).' };
    vertices.push([round1(v[0]), round1(v[1]), vertices.length === 0 ? 0 : Math.max(0, round1(v[2]))]);
  }
  let zones: TrackZone[] = [];
  if (o.zones != null) {
    if (!Array.isArray(o.zones)) return { ok: false, error: 'Ficheiro de pista inválido (zonas).' };
    zones = o.zones.map(cleanZone).filter((z): z is TrackZone => z !== null).slice(0, MAX_ZONES);
  }
  const file: CustomTrackFile = {
    format: TRACK_FILE_FORMAT,
    version: 1,
    id: o.id,
    ...(disc.id !== 'rc' ? { discipline: disc.id } : {}),
    name: cleanTrackName(o.name),
    width: Math.min(disc.rules.widthRange[1], Math.max(disc.rules.widthRange[0], round1(o.width))),
    defaultSurface: o.defaultSurface,
    vertices,
    zones,
    kerbs: o.kerbs === 'none' ? 'none' : 'auto',
    createdAt: fin(o.createdAt) ? o.createdAt : Date.now(),
    updatedAt: fin(o.updatedAt) ? o.updatedAt : Date.now(),
  };
  const ds = o.driverStand;
  if (Array.isArray(ds) && ds.length >= 2 && fin(ds[0]) && fin(ds[1]) && Math.abs(ds[0]) <= MAX_COORD && Math.abs(ds[1]) <= MAX_COORD) {
    file.driverStand = [round1(ds[0]), round1(ds[1])];
  }
  return { ok: true, file };
}

// ---------------------------------------------------------------------------
// rascunho do editor (sobrevive a recarregar a página e ao "Testar")

/** rascunho guardado (mesmo formato; o id pode ainda não estar na lista) */
export function loadEditorDraft(): CustomTrackFile | null {
  const ls = storage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(EDITOR_DRAFT_KEY);
    if (!raw) return null;
    const r = parseTrackFile(raw);
    return r.ok ? r.file : null;
  } catch {
    return null;
  }
}

/** guarda o rascunho; devolve false se não houver espaço (ou armazenamento) */
export function saveEditorDraft(f: CustomTrackFile | null): boolean {
  const ls = storage();
  if (!ls) return false;
  try {
    if (f) ls.setItem(EDITOR_DRAFT_KEY, JSON.stringify(f));
    else ls.removeItem(EDITOR_DRAFT_KEY);
    return true;
  } catch {
    return false;
  }
}

/** avisa quando a lista muda (guardar/apagar); devolve a função para deixar de ouvir */
export function onCustomTracksChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
