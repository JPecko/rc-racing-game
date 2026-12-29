/**
 * Ferramentas do editor (o que o rato faz no canvas): Traçado, Pisos, Meta e
 * Palanque. Arrastar no vazio desloca a vista em todas. As ferramentas mexem
 * no modelo e avisam o editor com `changed('drag')` (durante o gesto: só
 * redesenhar) ou `changed('commit')` (no fim: histórico, validação, rascunho).
 */
import type { SurfaceId } from '../physics/surfaces';
import type { Track } from '../track/track';
import { pointSegment, snap, type EditorModel, type ZoneSide } from './model';
import type { EditorView, PaintPreview } from './view';

export type ToolId = 'path' | 'surface' | 'start' | 'stand';

export const TOOLS: { id: ToolId; label: string; key: string; hint: string }[] = [
  {
    id: 'path',
    label: 'Traçado',
    key: '1',
    hint: 'Arrasta os vértices; clica num lado para acrescentar um vértice. Roda do rato sobre o vértice escolhido ou [ ] mudam o raio. Delete apaga.',
  },
  {
    id: 'surface',
    label: 'Pisos',
    key: '2',
    hint: 'Arrasta ao longo da pista para pintar o piso escolhido. Clica numa zona para a escolher; Delete apaga-a.',
  },
  { id: 'start', label: 'Meta', key: '3', hint: 'Clica numa reta para pôr lá a meta (a grelha fica antes dela).' },
  { id: 'stand', label: 'Palanque', key: '4', hint: 'Clica para pôr o palanque dos pilotos. "Automático" deixa o jogo escolher.' },
];

export interface ToolHost {
  model: EditorModel;
  view: EditorView;
  track(): Track | null;
  paintSurface: SurfaceId;
  paintSide: ZoneSide;
  /** drag: o traçado mexeu (gesto a meio); commit: edição acabada; select: seleção/painel; view: só redesenhar */
  changed(kind: 'drag' | 'commit' | 'select' | 'view'): void;
  status(msg: string, bad?: boolean): void;
}

/** o que o canvas mostra por cima (realces, pré-visualização) */
export interface ToolOverlay {
  hoverVertex: number;
  hoverEdge: number;
  edgeMode: 'insert' | 'start' | null;
  paint: PaintPreview | null;
}

type Gesture =
  | { kind: 'vertex'; index: number; moved: boolean; inserted: boolean; dx: number; dz: number }
  | { kind: 'paint'; d0: number; acc: number; last: number; f: number; lat: number }
  | { kind: 'stand' }
  | { kind: 'pan'; sx: number; sy: number; moved: boolean; clickClears: boolean };

const VERTEX_PX = 10;
const EDGE_PX = 8;

export class ToolController {
  tool: ToolId = 'path';
  overlay: ToolOverlay = { hoverVertex: -1, hoverEdge: -1, edgeMode: null, paint: null };
  private g: Gesture | null = null;
  private readonly h: ToolHost;

  constructor(host: ToolHost) {
    this.h = host;
  }

  get busy(): boolean {
    return this.g !== null;
  }

  /** vértice debaixo do cursor (px de ecrã) */
  vertexAt(sx: number, sy: number): number {
    const v = this.h.model.vertices;
    let best = -1, bd = VERTEX_PX;
    v.forEach((p, i) => {
      const [x, y] = this.h.view.toScreen(p[0], p[1]);
      const d = Math.hypot(x - sx, y - sy);
      if (d <= bd) [best, bd] = [i, d];
    });
    return best;
  }

  /** lado do polígono debaixo do cursor (tolerância em px; mínimo `minPx`) */
  edgeAt(sx: number, sy: number, minPx = EDGE_PX): number {
    const v = this.h.model.vertices;
    const n = v.length;
    let best = -1, bd = minPx;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = this.h.view.toScreen(v[i][0], v[i][1]);
      const [bx, by] = this.h.view.toScreen(v[(i + 1) % n][0], v[(i + 1) % n][1]);
      const { d, t } = pointSegment(sx, sy, ax, ay, bx, by);
      if (d <= bd && t > 0.02 && t < 0.98) [best, bd] = [i, d];
    }
    return best;
  }

  /** ponto da pista debaixo do cursor: fração da volta e lateral, ou null fora da pista */
  private trackPoint(wx: number, wz: number, margin = 0.6): { index: number; f: number; lat: number } | null {
    const t = this.h.track();
    if (!t) return null;
    const q = t.query(wx, wz, -1, { index: 0, lateral: 0, distance: 0 });
    if (Math.abs(q.lateral) > t.halfWidth + margin) return null;
    return { index: q.index, f: t.dist[q.index] / t.length, lat: q.lateral };
  }

  private snapPt(wx: number, wz: number, free: boolean): [number, number] {
    return free ? [wx, wz] : [snap(wx), snap(wz)];
  }

  down(e: PointerEvent, sx: number, sy: number): void {
    const h = this.h;
    const [wx, wz] = h.view.toWorld(sx, sy);
    const pan = (clickClears: boolean) => {
      this.g = { kind: 'pan', sx, sy, moved: false, clickClears };
    };
    if (this.tool === 'path') {
      const vi = this.vertexAt(sx, sy);
      if (vi >= 0) {
        const p = h.model.vertices[vi];
        h.model.sel = { kind: 'vertex', index: vi };
        this.g = { kind: 'vertex', index: vi, moved: false, inserted: false, dx: p[0] - wx, dz: p[1] - wz };
        h.changed('select');
        return;
      }
      const ei = this.edgeAt(sx, sy);
      if (ei >= 0) {
        const [x, z] = this.snapPt(wx, wz, e.shiftKey);
        if (!h.model.insertOnEdge(ei, x, z)) {
          h.status('Chegaste ao máximo de vértices.', true);
          return;
        }
        const i = ei + 1;
        this.g = { kind: 'vertex', index: i, moved: false, inserted: true, dx: 0, dz: 0 };
        h.changed('drag');
        return;
      }
      pan(true);
      return;
    }
    if (this.tool === 'surface') {
      const p = this.trackPoint(wx, wz);
      const t = h.track();
      if (p && t) {
        this.g = { kind: 'paint', d0: t.dist[p.index], acc: 0, last: p.index, f: p.f, lat: p.lat };
        return;
      }
      pan(true);
      return;
    }
    if (this.tool === 'start') {
      const t = h.track();
      const ei = this.edgeAt(sx, sy, Math.max(EDGE_PX, (t?.halfWidth ?? 1) * h.view.scale));
      if (ei >= 0) {
        if (h.model.setStartOnEdge(ei, wx, wz, t)) {
          h.status('Meta mudada.');
          h.changed('commit');
        } else h.status('A meta tem de ficar na parte reta de um lado (entre duas curvas).', true);
        return;
      }
      pan(false);
      return;
    }
    // palanque
    h.model.setStand(this.snapPt(wx, wz, e.shiftKey));
    this.g = { kind: 'stand' };
    h.changed('drag');
  }

  move(e: PointerEvent, sx: number, sy: number): void {
    const h = this.h;
    const [wx, wz] = h.view.toWorld(sx, sy);
    const g = this.g;
    if (!g) {
      this.hover(sx, sy);
      return;
    }
    if (g.kind === 'pan') {
      const dx = sx - g.sx, dy = sy - g.sy;
      if (!g.moved && Math.hypot(dx, dy) < 3) return;
      g.moved = true;
      h.view.pan(dx, dy);
      g.sx = sx;
      g.sy = sy;
      h.changed('view');
      return;
    }
    if (g.kind === 'vertex') {
      const [x, z] = this.snapPt(wx + g.dx, wz + g.dz, e.shiftKey);
      if (h.model.moveVertex(g.index, x, z)) {
        g.moved = true;
        h.changed('drag');
      }
      return;
    }
    if (g.kind === 'paint') {
      const t = h.track();
      if (!t) return;
      const q = t.query(wx, wz, g.last, { index: 0, lateral: 0, distance: 0 });
      g.acc += t.signedAlong(q.index, g.last);
      g.acc = Math.max(-(t.length - 0.05), Math.min(t.length - 0.05, g.acc));
      g.last = q.index;
      const from = g.acc >= 0 ? g.d0 : g.d0 + g.acc;
      const to = g.acc >= 0 ? g.d0 + g.acc : g.d0;
      this.overlay.paint = Math.abs(g.acc) > 0.3 ? { from, to, surface: h.paintSurface, side: h.paintSide } : null;
      h.changed('view');
      return;
    }
    // palanque
    if (h.model.setStand(this.snapPt(wx, wz, e.shiftKey))) h.changed('drag');
  }

  up(): void {
    const h = this.h;
    const g = this.g;
    this.g = null;
    if (!g) return;
    if (g.kind === 'pan') {
      if (!g.moved && g.clickClears && h.model.sel) {
        h.model.sel = null;
        h.changed('select');
      }
      return;
    }
    if (g.kind === 'vertex') {
      if (g.moved || g.inserted) h.changed('commit');
      return;
    }
    if (g.kind === 'paint') {
      const t = h.track();
      this.overlay.paint = null;
      if (!t) return;
      if (Math.abs(g.acc) < 0.5) {
        // clique: escolher a zona debaixo do cursor
        const zi = h.model.zoneAt(g.f, g.lat);
        h.model.sel = zi >= 0 ? { kind: 'zone', index: zi } : null;
        h.changed('select');
        return;
      }
      const from = (g.acc >= 0 ? g.d0 : g.d0 + g.acc) / t.length;
      const to = (g.acc >= 0 ? g.d0 + g.acc : g.d0) / t.length;
      if (h.model.paintZone(from, to, h.paintSurface, h.paintSide)) h.changed('commit');
      else h.changed('select');
      return;
    }
    h.changed('commit');
  }

  cancel(): void {
    this.g = null;
    this.overlay.paint = null;
  }

  hover(sx: number, sy: number): void {
    const o = this.overlay;
    const prev = `${o.hoverVertex}|${o.hoverEdge}|${o.edgeMode}`;
    o.hoverVertex = -1;
    o.hoverEdge = -1;
    o.edgeMode = null;
    if (this.tool === 'path') {
      o.hoverVertex = this.vertexAt(sx, sy);
      if (o.hoverVertex < 0) {
        o.hoverEdge = this.edgeAt(sx, sy);
        if (o.hoverEdge >= 0) o.edgeMode = 'insert';
      }
    } else if (this.tool === 'start') {
      o.hoverEdge = this.edgeAt(sx, sy, Math.max(EDGE_PX, (this.h.track()?.halfWidth ?? 1) * this.h.view.scale));
      if (o.hoverEdge >= 0) o.edgeMode = 'start';
    }
    if (`${o.hoverVertex}|${o.hoverEdge}|${o.edgeMode}` !== prev) this.h.changed('view');
  }

  /** cursor do canvas para o sítio onde está o rato */
  cursor(): string {
    const g = this.g;
    if (g?.kind === 'pan' && g.moved) return 'grabbing';
    if (g?.kind === 'vertex') return 'grabbing';
    const o = this.overlay;
    if (this.tool === 'path') return o.hoverVertex >= 0 ? 'grab' : o.hoverEdge >= 0 ? 'copy' : 'default';
    if (this.tool === 'start') return o.hoverEdge >= 0 ? 'pointer' : 'default';
    if (this.tool === 'stand') return 'crosshair';
    return 'cell';
  }
}
