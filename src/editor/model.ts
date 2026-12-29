/**
 * Documento do editor de pistas, sem DOM: o ficheiro da pista (CustomTrackFile)
 * e a seleção, com as operações de edição. Testável em Node
 * (`npx tsx scripts/editor-model-test.ts`).
 *
 * Convenções: coordenadas em metros (plano XZ), arredondadas a 0,1 m; o
 * vértice 0 é a meta e tem sempre raio 0; as zonas de piso são frações da
 * volta (0..1, arredondadas a 1e-4), podendo dar a volta (from > to).
 */
import { RC } from '../discipline/rc';
import {
  MAX_NAME_LENGTH,
  MAX_VERTICES,
  WIDTH_RANGE,
  defFromCustom,
  type BaseSurfaceId,
  type CustomTrackFile,
} from '../track/customFormat';
import type { Vertice } from '../track/defs/shapes';
import { Track, type TrackZone } from '../track/track';
import type { SurfaceId } from '../physics/surfaces';

export type ZoneSide = 'all' | 'left' | 'right';
export type Selection = { kind: 'vertex'; index: number } | { kind: 'zone'; index: number } | null;

/** raio máximo que o editor deixa pôr num vértice (m) */
export const MAX_RADIUS = RC.editor.maxRadius;
/** raio de um vértice novo (m), se couber */
export const DEFAULT_RADIUS = RC.editor.defaultRadius;
/** curva no antigo vértice da meta abaixo da qual ele se apaga ao mudar a meta (graus) */
const COLLINEAR_DEG = 1;
/** folga (m) entre a meta e o início/fim das curvas do lado onde fica */
const START_MARGIN = RC.editor.startMargin;
/** zonas mais curtas do que isto (fração da volta) desaparecem */
const MIN_ZONE = 0.001;

export const round1 = (v: number): number => Math.round(v * 10) / 10;
export const roundF = (f: number): number => Math.round(f * 1e4) / 1e4;

/** encaixe numa grelha de `step` metros */
export function snap(v: number, step = 1): number {
  return round1(Math.round(v / step) * step);
}

/** fração da volta normalizada a [0, 1) */
export function wrapF(f: number): number {
  const r = roundF(((f % 1) + 1) % 1);
  return r >= 1 ? 0 : r;
}

export function zoneSide(z: TrackZone): ZoneSide {
  if (z.latMin != null && z.latMax == null) return 'left';
  if (z.latMax != null && z.latMin == null) return 'right';
  return 'all';
}

/** a zona cobre a fração `f`? (com volta) */
export function zoneContains(z: TrackZone, f: number): boolean {
  return z.from <= z.to ? f >= z.from && f < z.to : f >= z.from || f < z.to;
}

/** distância de um ponto a um segmento, e a posição (0..1) da projeção */
export function pointSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): { d: number; t: number } {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return { d: Math.hypot(px - (ax + dx * t), pz - (az + dz * t)), t };
}

/** ângulo de viragem no vértice i (rad, + = direita, como em `cantos`) */
export function turnAt(v: Vertice[], i: number): number {
  const n = v.length;
  const [x, z] = v[i];
  const [px, pz] = v[(i - 1 + n) % n];
  const [nx, nz] = v[(i + 1) % n];
  const l1 = Math.hypot(x - px, z - pz) || 1;
  const l2 = Math.hypot(nx - x, nz - z) || 1;
  const d1x = (x - px) / l1, d1z = (z - pz) / l1;
  const d2x = (nx - x) / l2, d2z = (nz - z) / l2;
  return Math.atan2(d1x * d2z - d1z * d2x, d1x * d2x + d1z * d2z);
}

/** comprimento da tangente da curva no vértice i (o que a curva "come" a cada lado) */
export function tangentAt(v: Vertice[], i: number): number {
  const r = i === 0 ? 0 : v[i][2];
  return r > 0 ? r * Math.tan(Math.abs(turnAt(v, i)) / 2) : 0;
}

/** maior raio (m, a 0,1) que cabe no vértice i sem mexer nos vizinhos */
export function maxRadiusAt(v: Vertice[], i: number): number {
  const n = v.length;
  if (i === 0 || n < 3) return 0;
  const p = (i - 1 + n) % n, q = (i + 1) % n;
  const l1 = Math.hypot(v[i][0] - v[p][0], v[i][1] - v[p][1]);
  const l2 = Math.hypot(v[q][0] - v[i][0], v[q][1] - v[i][1]);
  const avail = Math.min(l1 - tangentAt(v, p), l2 - tangentAt(v, q));
  const th = Math.tan(Math.abs(turnAt(v, i)) / 2);
  if (avail <= 0) return 0;
  if (th < 1e-6) return MAX_RADIUS;
  return Math.max(0, Math.min(MAX_RADIUS, Math.floor((avail / th) * 10 + 1e-6) / 10));
}

/** troços [a, b] lineares (dentro de 0..1) de uma zona que pode dar a volta */
function pieces(from: number, to: number): [number, number][] {
  return from <= to ? [[from, to]] : [[from, 1], [0, to]];
}

/** tira o intervalo [from, to) (com volta) de uma zona; devolve 0, 1 ou 2 zonas */
export function subtractZone(z: TrackZone, from: number, to: number): TrackZone[] {
  let segs = pieces(z.from, z.to);
  for (const [ca, cb] of pieces(from, to)) {
    const next: [number, number][] = [];
    for (const [a, b] of segs) {
      if (cb <= a || ca >= b) next.push([a, b]);
      else {
        if (ca > a) next.push([a, ca]);
        if (cb < b) next.push([cb, b]);
      }
    }
    segs = next;
  }
  segs = segs.filter(([a, b]) => b - a >= MIN_ZONE);
  // um troço que acaba em 1 e outro que começa em 0 voltam a ser uma zona só
  const end = segs.find(([, b]) => b >= 1);
  const start = segs.find(([a]) => a <= 0);
  const out: TrackZone[] = [];
  for (const s of segs) {
    if (end && start && end !== start && (s === end || s === start)) continue;
    out.push({ ...z, from: wrapF(s[0]), to: s[1] >= 1 ? 1 : roundF(s[1]) });
  }
  if (end && start && end !== start) out.push({ ...z, from: wrapF(end[0]), to: roundF(start[1]) });
  return out;
}

/** cópia funda de um ficheiro (o documento nunca partilha arrays com quem o deu) */
export function cloneFile(f: CustomTrackFile): CustomTrackFile {
  return structuredClone(f);
}

export class EditorModel {
  file: CustomTrackFile;
  sel: Selection = null;

  constructor(file: CustomTrackFile) {
    this.file = cloneFile(file);
    this.normalize();
  }

  get vertices(): Vertice[] {
    return this.file.vertices;
  }

  /** troca o documento todo (abrir, desfazer); a seleção só fica se ainda fizer sentido */
  load(file: CustomTrackFile): void {
    this.file = cloneFile(file);
    this.normalize();
    const s = this.sel;
    if (s && s.kind === 'vertex' && s.index >= this.file.vertices.length) this.sel = null;
    if (s && s.kind === 'zone' && s.index >= this.file.zones.length) this.sel = null;
  }

  private normalize(): void {
    const v = this.file.vertices;
    if (v.length) v[0] = [v[0][0], v[0][1], 0];
  }

  // ---------- traçado ----------

  moveVertex(i: number, x: number, z: number): boolean {
    const v = this.file.vertices[i];
    if (!v) return false;
    const nx = round1(x), nz = round1(z);
    if (v[0] === nx && v[1] === nz) return false;
    v[0] = nx;
    v[1] = nz;
    return true;
  }

  /** novo vértice no lado `edge` (entre edge e edge+1), no ponto (x, z); fica selecionado */
  insertOnEdge(edge: number, x: number, z: number): boolean {
    const v = this.file.vertices;
    if (v.length >= MAX_VERTICES || edge < 0 || edge >= v.length) return false;
    const i = edge + 1;
    v.splice(i, 0, [round1(x), round1(z), 0]);
    v[i][2] = Math.min(DEFAULT_RADIUS, maxRadiusAt(v, i));
    this.sel = { kind: 'vertex', index: i };
    return true;
  }

  /** apaga um vértice (fica sempre com pelo menos 3); apagar a meta passa-a para o seguinte */
  deleteVertex(i: number): boolean {
    const v = this.file.vertices;
    if (v.length <= 3 || !v[i]) return false;
    v.splice(i, 1);
    this.normalize();
    this.sel = v.length ? { kind: 'vertex', index: Math.min(i, v.length - 1) } : null;
    return true;
  }

  /** raio da curva no vértice, limitado ao que cabe dos dois lados */
  setRadius(i: number, r: number): boolean {
    const v = this.file.vertices;
    if (!v[i] || i === 0) return false;
    const nr = round1(Math.max(0, Math.min(r, maxRadiusAt(v, i))));
    if (nr === v[i][2]) return false;
    v[i][2] = nr;
    return true;
  }

  maxRadius(i: number): number {
    return maxRadiusAt(this.file.vertices, i);
  }

  /** Track da pista atual, ou null se o polígono não der pista */
  buildTrack(): Track | null {
    try {
      return new Track(defFromCustom(this.file));
    } catch {
      return null;
    }
  }

  /**
   * Põe a meta no lado `edge`, no ponto mais perto de (x, z) da parte reta do
   * lado: novo vértice de raio 0, que passa a ser o vértice 0. O antigo vértice
   * da meta apaga-se se estiver alinhado (< 1°); senão ganha uma curva.
   * As zonas rodam com a volta. Devolve false se o ponto não estiver numa reta.
   */
  setStartOnEdge(edge: number, x: number, z: number, track: Track | null = this.buildTrack()): boolean {
    const v = this.file.vertices;
    const n = v.length;
    if (edge < 0 || edge >= n) return false;
    const a = v[edge], b = v[(edge + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) return false;
    const dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len;
    const lo = tangentAt(v, edge) + START_MARGIN;
    const hi = len - tangentAt(v, (edge + 1) % n) - START_MARGIN;
    if (hi < lo) return false;
    const s = Math.max(lo, Math.min(hi, (x - a[0]) * dx + (z - a[1]) * dz));
    const px = round1(a[0] + dx * s), pz = round1(a[1] + dz * s);
    if (Math.hypot(px - a[0], pz - a[1]) < 0.2 || Math.hypot(px - b[0], pz - b[1]) < 0.2) return false;

    // fração da volta (antiga) onde fica a nova meta, para rodar as zonas
    let f0 = 0;
    if (track) {
      const q = track.query(px, pz, -1, { index: 0, lateral: 0, distance: 0 });
      f0 = wrapF(q.distance / track.length);
    }

    const oldStart = v[0];
    const withNew: Vertice[] = [...v.slice(0, edge + 1), [px, pz, 0], ...v.slice(edge + 1)];
    const k = edge + 1;
    const rotated = [...withNew.slice(k), ...withNew.slice(0, k)];
    const oi = rotated.indexOf(oldStart);
    if (Math.abs(turnAt(rotated, oi)) * (180 / Math.PI) < COLLINEAR_DEG) rotated.splice(oi, 1);
    else {
      // curva suave: numa viragem pequena, um raio pequeno dava um "bico" (arco de poucos cm)
      rotated[oi] = [oldStart[0], oldStart[1], 0];
      const half = Math.tan(Math.abs(turnAt(rotated, oi)) / 2);
      rotated[oi][2] = Math.min(maxRadiusAt(rotated, oi), Math.max(DEFAULT_RADIUS, round1(2 / half)));
    }
    this.file.vertices = rotated;
    if (f0 !== 0) {
      this.file.zones = this.file.zones.map((zn) => ({ ...zn, from: wrapF(zn.from - f0), to: zoneTo(zn.to - f0) }));
    }
    this.sel = { kind: 'vertex', index: 0 };
    return true;
  }

  /** inverte o sentido: a meta fica no vértice 0, as zonas espelham-se na volta e trocam de lado */
  reverse(): boolean {
    const v = this.file.vertices;
    const [first, ...rest] = v;
    this.file.vertices = [first, ...rest.reverse()];
    this.file.zones = this.file.zones.map((z) => {
      const out: TrackZone = { from: wrapF(1 - z.to), to: zoneTo(1 - z.from), surface: z.surface };
      if (z.latMax != null) out.latMin = z.latMax === 0 ? 0 : -z.latMax;
      if (z.latMin != null) out.latMax = z.latMin === 0 ? 0 : -z.latMin;
      return out;
    });
    const s = this.sel;
    if (s?.kind === 'vertex' && s.index > 0) this.sel = { kind: 'vertex', index: v.length - s.index };
    return true;
  }

  // ---------- pisos ----------

  /**
   * Pinta [from, to) (frações, com volta) com `surface` na largura toda ou numa
   * metade. Tapa o que lá estava (do mesmo lado; a largura toda tapa tudo).
   * Pintar a largura toda com o piso base só apaga.
   */
  paintZone(from: number, to: number, surface: SurfaceId, side: ZoneSide): boolean {
    const a = wrapF(from);
    const b = zoneTo(to);
    if (Math.abs(b - a) < MIN_ZONE || (a === 0 && b === 0)) return false;
    const before = JSON.stringify(this.file.zones);
    const zones: TrackZone[] = [];
    for (const z of this.file.zones) {
      if (side === 'all' || zoneSide(z) === side) zones.push(...subtractZone(z, a, b));
      else zones.push(z);
    }
    if (!(side === 'all' && surface === this.file.defaultSurface)) {
      const z: TrackZone = { from: a, to: b, surface };
      if (side === 'left') z.latMin = 0;
      if (side === 'right') z.latMax = 0;
      zones.push(z);
      this.sel = { kind: 'zone', index: zones.length - 1 };
    } else this.sel = null;
    this.file.zones = zones;
    return JSON.stringify(zones) !== before;
  }

  removeZone(i: number): boolean {
    if (!this.file.zones[i]) return false;
    this.file.zones.splice(i, 1);
    this.sel = null;
    return true;
  }

  /** zona por cima na fração `f` e na lateral `lat` (+ = esquerda), como o jogo a vê */
  zoneAt(f: number, lat: number): number {
    const zs = this.file.zones;
    for (let i = zs.length - 1; i >= 0; i--) {
      const s = zoneSide(zs[i]);
      if (s === 'all' || !zoneContains(zs[i], f)) continue;
      if ((s === 'left' && lat >= 0) || (s === 'right' && lat <= 0)) return i;
    }
    for (let i = zs.length - 1; i >= 0; i--) if (zoneSide(zs[i]) === 'all' && zoneContains(zs[i], f)) return i;
    return -1;
  }

  // ---------- propriedades ----------

  setStand(p: [number, number] | null): boolean {
    const old = JSON.stringify(this.file.driverStand ?? null);
    if (p) this.file.driverStand = [round1(p[0]), round1(p[1])];
    else delete this.file.driverStand;
    return JSON.stringify(this.file.driverStand ?? null) !== old;
  }

  setWidth(w: number): boolean {
    if (!Number.isFinite(w)) return false;
    const nw = round1(Math.max(WIDTH_RANGE[0], Math.min(WIDTH_RANGE[1], w)));
    if (nw === this.file.width) return false;
    this.file.width = nw;
    return true;
  }

  setName(name: string): boolean {
    const n = name.trim().slice(0, MAX_NAME_LENGTH).trim() || 'Pista sem nome';
    if (n === this.file.name) return false;
    this.file.name = n;
    return true;
  }

  setDefaultSurface(s: BaseSurfaceId): boolean {
    if (s === this.file.defaultSurface) return false;
    this.file.defaultSurface = s;
    // zonas da largura toda com o novo piso base deixam de servir
    this.file.zones = this.file.zones.filter((z) => !(zoneSide(z) === 'all' && z.surface === s));
    this.sel = null;
    return true;
  }

  setKerbs(k: 'auto' | 'none'): boolean {
    if (k === this.file.kerbs) return false;
    this.file.kerbs = k;
    return true;
  }
}

/** fim de uma zona: como wrapF mas 1 fica 1 (zona até à meta) */
function zoneTo(f: number): number {
  const w = wrapF(f);
  return w === 0 ? 1 : w;
}
