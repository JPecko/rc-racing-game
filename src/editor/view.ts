/**
 * Vista de cima do editor (canvas 2D): câmara (centro + escala), conversão
 * mundo ↔ ecrã, zoom e deslocamento, e o desenho da pista — fita colorida
 * pelos pisos, corretores, barreiras, meta, polígono de controlo, vértices,
 * etiquetas das curvas, problemas da validação e palanque.
 *
 * No ecrã, x do mundo para a direita e z para baixo (como o mini mapa).
 */
import { SURFACES, type SurfaceId } from '../physics/surfaces';
import { KERB_WIDTH, type Track } from '../track/track';
import type { TrackIssue, ValidationReport } from '../track/validate';
import type { CustomTrackFile } from '../track/customFormat';
import { tangentAt, turnAt, type ZoneSide } from './model';

export interface PaintPreview {
  /** metros ao longo da volta (from < to; podem passar de L) */
  from: number;
  to: number;
  surface: SurfaceId;
  side: ZoneSide;
}

export interface DrawState {
  file: CustomTrackFile;
  track: Track | null;
  /** erro do polígono (curvas que não cabem): só se desenha o polígono */
  error: { message: string; edge: number } | null;
  report: ValidationReport | null;
  selVertex: number;
  selZone: number;
  hoverVertex: number;
  /** lado realçado (inserir vértice / pôr a meta) */
  hoverEdge: number;
  /** cor do realce do lado: inserir (branco) ou meta (verde) */
  edgeMode: 'insert' | 'start' | null;
  paint: PaintPreview | null;
  focusIssue: TrackIssue | null;
}

const BG = '#1d2224';
const GRID_MINOR = 'rgba(255,255,255,0.045)';
const GRID_MAJOR = 'rgba(255,255,255,0.11)';
const BARRIER = '#e9e4d8';
const ACCENT = '#e8462a';
const ERROR = '#ff5a4f';
const WARNING = '#ffc83d';

export class EditorView {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  /** centro da vista (mundo) e escala (px CSS por metro) */
  cx = 0;
  cz = 0;
  scale = 6;
  /** tamanho em px CSS */
  w = 1;
  h = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  /** acerta o tamanho do canvas ao elemento; devolve true se mudou */
  resize(): boolean {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (w === this.w && h === this.h && this.canvas.width === Math.round(w * dpr)) return false;
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  toScreen(x: number, z: number): [number, number] {
    return [(x - this.cx) * this.scale + this.w / 2, (z - this.cz) * this.scale + this.h / 2];
  }

  toWorld(sx: number, sy: number): [number, number] {
    return [(sx - this.w / 2) / this.scale + this.cx, (sy - this.h / 2) / this.scale + this.cz];
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const [wx, wz] = this.toWorld(sx, sy);
    this.scale = Math.max(1.2, Math.min(60, this.scale * factor));
    // o ponto debaixo do cursor fica no mesmo sítio
    this.cx = wx - (sx - this.w / 2) / this.scale;
    this.cz = wz - (sy - this.h / 2) / this.scale;
  }

  pan(dx: number, dy: number): void {
    this.cx -= dx / this.scale;
    this.cz -= dy / this.scale;
  }

  centerOn(x: number, z: number): void {
    this.cx = x;
    this.cz = z;
  }

  /** enquadrar: a caixa (mundo) cabe na vista com margem */
  fit(x0: number, z0: number, x1: number, z1: number): void {
    const pad = 48;
    this.cx = (x0 + x1) / 2;
    this.cz = (z0 + z1) / 2;
    const sx = (this.w - pad * 2) / Math.max(10, x1 - x0);
    const sz = (this.h - pad * 2) / Math.max(10, z1 - z0);
    this.scale = Math.max(1.2, Math.min(40, Math.min(sx, sz)));
  }

  draw(s: DrawState): void {
    const c = this.ctx;
    c.fillStyle = BG;
    c.fillRect(0, 0, this.w, this.h);
    this.drawGrid();
    if (s.track) {
      this.drawRibbon(s.track, s);
      if (s.paint) this.drawPaint(s.track, s.paint);
      this.drawKerbs(s.track);
      this.drawBarriers(s.track);
      this.drawStart(s.track);
      this.drawStand(s.track, s.file);
      this.drawCorners(s.report);
    }
    this.drawPolygon(s);
    this.drawIssues(s);
    this.drawScaleBar();
  }

  // ---------- partes ----------

  private drawGrid(): void {
    const c = this.ctx;
    const [x0, z0] = this.toWorld(0, 0);
    const [x1, z1] = this.toWorld(this.w, this.h);
    const lines = (step: number, color: string) => {
      c.strokeStyle = color;
      c.lineWidth = 1;
      c.beginPath();
      for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
        const sx = Math.round(this.toScreen(x, 0)[0]) + 0.5;
        c.moveTo(sx, 0);
        c.lineTo(sx, this.h);
      }
      for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) {
        const sy = Math.round(this.toScreen(0, z)[1]) + 0.5;
        c.moveTo(0, sy);
        c.lineTo(this.w, sy);
      }
      c.stroke();
    };
    if (this.scale >= 5) lines(1, GRID_MINOR);
    lines(this.scale >= 2.5 ? 5 : 25, GRID_MAJOR);
  }

  /** fita da pista: cada metade pintada por troços da mesma cor */
  private drawRibbon(t: Track, s: DrawState): void {
    const c = this.ctx;
    const n = t.count;
    const hw = t.halfWidth;
    const sel = s.selZone >= 0 ? s.file.zones[s.selZone] : null;
    for (const side of [1, -1] as const) {
      const color = (i: number) => t.surfaceAtLateral(i, (side * hw) / 2).color;
      let i = 0;
      // começar numa mudança de cor (para não partir um troço na meta)
      let start = 0;
      for (let k = 1; k < n; k++) if (color(k) !== color(k - 1)) { start = k; break; }
      while (i < n) {
        const a = (start + i) % n;
        const col = color(a);
        let len = 1;
        while (i + len < n && color((start + i + len) % n) === col) len++;
        c.fillStyle = col;
        c.beginPath();
        for (let k = 0; k <= len; k++) {
          const j = (a + k) % n;
          const [x, y] = this.toScreen(t.px[j] + t.leftX(j) * hw * side, t.pz[j] + t.leftZ(j) * hw * side);
          if (k === 0) c.moveTo(x, y);
          else c.lineTo(x, y);
        }
        for (let k = len; k >= 0; k--) {
          const j = (a + k) % n;
          const [x, y] = this.toScreen(t.px[j], t.pz[j]);
          c.lineTo(x, y);
        }
        c.closePath();
        c.fill();
        // costura entre troços: a mesma cor por cima da linha do eixo
        c.strokeStyle = col;
        c.lineWidth = 1;
        c.stroke();
        i += len;
      }
    }
    // zona selecionada: contorno tracejado
    if (sel) {
      const from = Math.floor(sel.from * n), to = Math.floor(sel.to * n);
      const len = (to - from + n) % n || n;
      const lo = sel.latMin != null ? 0 : -hw, hi = sel.latMax != null ? 0 : hw;
      c.save();
      c.setLineDash([6, 4]);
      c.strokeStyle = '#ffffff';
      c.lineWidth = 2;
      c.beginPath();
      for (let k = 0; k <= len; k++) {
        const j = (from + k) % n;
        const [x, y] = this.toScreen(t.px[j] + t.leftX(j) * hi, t.pz[j] + t.leftZ(j) * hi);
        if (k === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      for (let k = len; k >= 0; k--) {
        const j = (from + k) % n;
        const [x, y] = this.toScreen(t.px[j] + t.leftX(j) * lo, t.pz[j] + t.leftZ(j) * lo);
        c.lineTo(x, y);
      }
      c.closePath();
      c.stroke();
      c.restore();
    }
  }

  private drawPaint(t: Track, p: PaintPreview): void {
    const c = this.ctx;
    const n = t.count;
    const step = t.length / n;
    const hw = t.halfWidth;
    const lo = p.side === 'left' ? 0 : -hw;
    const hi = p.side === 'right' ? 0 : hw;
    const a = Math.round(p.from / step), b = Math.round(p.to / step);
    const idx = (k: number) => ((k % n) + n) % n;
    c.save();
    c.globalAlpha = 0.85;
    c.fillStyle = SURFACES[p.surface].color;
    c.beginPath();
    for (let k = a; k <= b; k++) {
      const j = idx(k);
      const [x, y] = this.toScreen(t.px[j] + t.leftX(j) * hi, t.pz[j] + t.leftZ(j) * hi);
      if (k === a) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    for (let k = b; k >= a; k--) {
      const j = idx(k);
      const [x, y] = this.toScreen(t.px[j] + t.leftX(j) * lo, t.pz[j] + t.leftZ(j) * lo);
      c.lineTo(x, y);
    }
    c.closePath();
    c.fill();
    c.globalAlpha = 1;
    c.setLineDash([5, 4]);
    c.strokeStyle = '#ffffff';
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
  }

  private drawKerbs(t: Track): void {
    const c = this.ctx;
    const n = t.count;
    const off = t.halfWidth - KERB_WIDTH / 2;
    const lw = Math.max(2, KERB_WIDTH * this.scale);
    const dash = Math.max(3, 0.5 * this.scale);
    c.save();
    c.lineCap = 'butt';
    c.lineWidth = lw;
    for (const k of t.kerbs) {
      const len = (k.to - k.from + n) % n || n;
      c.beginPath();
      for (let m = 0; m <= len; m++) {
        const j = (k.from + m) % n;
        const [x, y] = this.toScreen(t.px[j] + t.leftX(j) * off * k.side, t.pz[j] + t.leftZ(j) * off * k.side);
        if (m === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.setLineDash([]);
      c.strokeStyle = '#f2efe8';
      c.stroke();
      c.setLineDash([dash, dash]);
      c.strokeStyle = SURFACES.kerb.color;
      c.stroke();
    }
    c.restore();
  }

  private drawBarriers(t: Track): void {
    const c = this.ctx;
    const n = t.count;
    const hw = t.halfWidth;
    c.strokeStyle = BARRIER;
    c.lineWidth = Math.max(1.2, Math.min(3, 0.12 * this.scale));
    for (const side of [1, -1]) {
      c.beginPath();
      for (let i = 0; i <= n; i++) {
        const j = i % n;
        const [x, y] = this.toScreen(t.px[j] + t.leftX(j) * hw * side, t.pz[j] + t.leftZ(j) * hw * side);
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.stroke();
    }
  }

  /** meta em xadrez e seta do sentido de corrida */
  private drawStart(t: Track): void {
    const c = this.ctx;
    const hw = t.halfWidth;
    const lx = t.leftX(0), lz = t.leftZ(0), tx = t.tx[0], tz = t.tz[0];
    const cells = 6;
    const sq = (2 * hw) / cells;
    for (let row = 0; row < 2; row++) {
      for (let k = 0; k < cells; k++) {
        const a = -hw + k * sq, b = a + sq;
        const f0 = (row - 1) * sq, f1 = row * sq;
        const p = (lat: number, fw: number) => this.toScreen(t.px[0] + lx * lat + tx * fw, t.pz[0] + lz * lat + tz * fw);
        c.fillStyle = (k + row) % 2 ? '#111' : '#fff';
        c.beginPath();
        c.moveTo(...p(a, f0));
        c.lineTo(...p(b, f0));
        c.lineTo(...p(b, f1));
        c.lineTo(...p(a, f1));
        c.closePath();
        c.fill();
      }
    }
    // seta do sentido, uns metros depois da meta
    const j = Math.min(t.count - 1, Math.round(5 / (t.length / t.count)));
    const [ax, ay] = this.toScreen(t.px[j], t.pz[j]);
    const ang = Math.atan2(t.tz[j], t.tx[j]);
    const sz = Math.max(7, Math.min(16, hw * 0.8 * this.scale));
    c.save();
    c.translate(ax, ay);
    c.rotate(ang);
    c.fillStyle = 'rgba(255,255,255,0.9)';
    c.beginPath();
    c.moveTo(sz, 0);
    c.lineTo(-sz * 0.6, sz * 0.7);
    c.lineTo(-sz * 0.25, 0);
    c.lineTo(-sz * 0.6, -sz * 0.7);
    c.closePath();
    c.fill();
    c.restore();
  }

  /** palanque: o escolhido, ou onde o jogo o põe sozinho (esbatido) */
  private drawStand(t: Track, f: CustomTrackFile): void {
    const c = this.ctx;
    let x: number, z: number;
    const auto = !f.driverStand;
    if (f.driverStand) [x, z] = f.driverStand;
    else {
      // como em render/layout.ts: a meio da pista em x, 9 m acima do ponto mais alto
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity;
      for (let i = 0; i < t.count; i++) {
        x0 = Math.min(x0, t.px[i]);
        x1 = Math.max(x1, t.px[i]);
        z0 = Math.min(z0, t.pz[i]);
      }
      x = (x0 + x1) / 2;
      z = z0 - 9;
    }
    const [sx, sy] = this.toScreen(x, z);
    const w = Math.max(14, 6 * this.scale), h = Math.max(7, 2.4 * this.scale);
    c.save();
    c.globalAlpha = auto ? 0.45 : 1;
    c.fillStyle = '#6b5a45';
    c.strokeStyle = '#e9e4d8';
    c.lineWidth = 1.5;
    if (auto) c.setLineDash([4, 3]);
    c.beginPath();
    c.rect(sx - w / 2, sy - h / 2, w, h);
    c.fill();
    c.stroke();
    c.setLineDash([]);
    c.fillStyle = '#e9e4d8';
    c.font = '600 11px "Archivo Variable", system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.fillText(auto ? 'Palanque (auto)' : 'Palanque', sx, sy + h / 2 + 3);
    c.restore();
  }

  private drawCorners(r: ValidationReport | null): void {
    if (!r?.stats) return;
    const c = this.ctx;
    c.save();
    c.font = '700 11px "Archivo Variable", system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    r.stats.corners.forEach((k, i) => {
      const [x, y] = this.toScreen(k.label[0], k.label[1]);
      const txt = `T${i + 1}`;
      const w = c.measureText(txt).width + 8;
      c.fillStyle = 'rgba(16,18,22,0.8)';
      c.fillRect(x - w / 2, y - 8, w, 16);
      c.fillStyle = '#f4f1ea';
      c.fillText(txt, x, y + 0.5);
    });
    c.restore();
  }

  private drawPolygon(s: DrawState): void {
    const c = this.ctx;
    const v = s.file.vertices;
    const n = v.length;
    const pts = v.map((p) => this.toScreen(p[0], p[1]));
    c.save();
    // lado realçado
    if (s.hoverEdge >= 0 && s.edgeMode) {
      const a = pts[s.hoverEdge], b = pts[(s.hoverEdge + 1) % n];
      c.strokeStyle = s.edgeMode === 'start' ? '#3ddc84' : 'rgba(255,255,255,0.9)';
      c.lineWidth = 4;
      c.beginPath();
      if (s.edgeMode === 'start') {
        // só a parte reta do lado (entre as curvas)
        const pa = v[s.hoverEdge], pb = v[(s.hoverEdge + 1) % n];
        const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) || 1;
        const t0 = tangentAt(v, s.hoverEdge) / len, t1 = 1 - tangentAt(v, (s.hoverEdge + 1) % n) / len;
        if (t1 > t0) {
          c.moveTo(a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0);
          c.lineTo(a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1);
        }
      } else {
        c.moveTo(a[0], a[1]);
        c.lineTo(b[0], b[1]);
      }
      c.stroke();
    }
    // lado com curvas que não cabem
    if (s.error) {
      const a = pts[s.error.edge % n], b = pts[(s.error.edge + 1) % n];
      if (a && b) {
        c.strokeStyle = ERROR;
        c.lineWidth = 5;
        c.beginPath();
        c.moveTo(a[0], a[1]);
        c.lineTo(b[0], b[1]);
        c.stroke();
      }
    }
    // polígono de controlo
    c.setLineDash([6, 5]);
    c.strokeStyle = s.track ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.8)';
    c.lineWidth = 1.2;
    c.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
    c.closePath();
    c.stroke();
    c.setLineDash([]);
    // círculo da curva do vértice selecionado
    const si = s.selVertex;
    if (si > 0 && v[si] && v[si][2] > 0) {
      const ring = filletCircle(v, si);
      if (ring) {
        const [rx, ry] = this.toScreen(ring.x, ring.z);
        c.strokeStyle = 'rgba(232,70,42,0.85)';
        c.setLineDash([4, 4]);
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(rx, ry, ring.r * this.scale, 0, Math.PI * 2);
        c.stroke();
        c.setLineDash([]);
        c.fillStyle = ACCENT;
        c.beginPath();
        c.arc(rx, ry, 2.5, 0, Math.PI * 2);
        c.fill();
      }
    }
    // vértices
    c.font = '600 11px "Archivo Variable", system-ui, sans-serif';
    c.textBaseline = 'middle';
    pts.forEach(([x, y], i) => {
      const selected = i === si;
      const hover = i === s.hoverVertex;
      const r = selected || hover ? 7 : 5.5;
      c.lineWidth = 2;
      c.strokeStyle = '#ffffff';
      c.fillStyle = selected ? ACCENT : i === 0 ? '#111' : '#16181d';
      c.beginPath();
      if (i === 0) c.rect(x - r, y - r, r * 2, r * 2);
      else c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      if (selected) {
        const txt = i === 0 ? 'meta' : `r ${v[i][2].toFixed(1)} m`;
        c.textAlign = 'left';
        const tw = c.measureText(txt).width + 8;
        c.fillStyle = 'rgba(16,18,22,0.85)';
        c.fillRect(x + 11, y - 9, tw, 18);
        c.fillStyle = '#ffffff';
        c.fillText(txt, x + 15, y + 0.5);
      }
    });
    c.restore();
  }

  private drawIssues(s: DrawState): void {
    const c = this.ctx;
    const issues = s.report?.issues ?? [];
    const v = s.file.vertices;
    c.save();
    c.font = '800 12px "Archivo Variable", system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const is of issues) {
      const at = issuePos(is, v);
      if (!at) continue;
      const [x, y] = this.toScreen(at[0], at[1]);
      const focus = s.focusIssue === is;
      const r = focus ? 12 : 9;
      c.fillStyle = is.level === 'error' ? ERROR : WARNING;
      c.strokeStyle = '#111';
      c.lineWidth = 2;
      c.beginPath();
      if (is.level === 'error') c.arc(x, y, r, 0, Math.PI * 2);
      else {
        c.moveTo(x, y - r);
        c.lineTo(x + r, y + r * 0.8);
        c.lineTo(x - r, y + r * 0.8);
        c.closePath();
      }
      c.fill();
      c.stroke();
      c.fillStyle = '#111';
      c.fillText('!', x, is.level === 'error' ? y + 0.5 : y + 2);
      if (focus) {
        c.strokeStyle = is.level === 'error' ? ERROR : WARNING;
        c.lineWidth = 2;
        c.beginPath();
        c.arc(x, y, r + 7, 0, Math.PI * 2);
        c.stroke();
      }
    }
    // polígono que não dá pista: aviso por cima de tudo
    if (s.error) {
      const msg = s.error.message;
      c.font = '600 13px "Archivo Variable", system-ui, sans-serif';
      const w = Math.min(this.w - 24, c.measureText(msg).width + 24);
      c.fillStyle = 'rgba(120,20,16,0.92)';
      c.fillRect(this.w / 2 - w / 2, 56, w, 30);
      c.fillStyle = '#fff';
      c.fillText(msg, this.w / 2, 71, w - 16);
    }
    c.restore();
  }

  private drawScaleBar(): void {
    const c = this.ctx;
    // 1, 2, 5, 10, 20, 50 m: a que der ~80–160 px
    const opts = [1, 2, 5, 10, 20, 50, 100];
    const m = opts.find((o) => o * this.scale >= 70) ?? 100;
    const px = m * this.scale;
    const x = 16, y = this.h - 18;
    c.save();
    c.strokeStyle = '#f4f1ea';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, y - 5);
    c.lineTo(x, y);
    c.lineTo(x + px, y);
    c.lineTo(x + px, y - 5);
    c.stroke();
    c.fillStyle = '#f4f1ea';
    c.font = '600 11px "Archivo Variable", system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'bottom';
    c.fillText(`${m} m`, x + px / 2, y - 3);
    c.restore();
  }
}

/** onde marcar um problema: o ponto dado, ou o vértice */
export function issuePos(is: TrackIssue, v: [number, number, number][]): [number, number] | null {
  if (is.at) return is.at;
  if (is.vertex != null && v[is.vertex]) return [v[is.vertex][0], v[is.vertex][1]];
  return null;
}

/** centro e raio do arco que arredonda o vértice i (como em `cantos`) */
export function filletCircle(v: [number, number, number][], i: number): { x: number; z: number; r: number } | null {
  const n = v.length;
  const [x, z, r] = v[i];
  if (r <= 0) return null;
  const [px, pz] = v[(i - 1 + n) % n];
  const l1 = Math.hypot(x - px, z - pz) || 1;
  const d1x = (x - px) / l1, d1z = (z - pz) / l1;
  const vira = turnAt(v, i);
  if (Math.abs(vira) < 1e-6) return null;
  const t = r * Math.tan(Math.abs(vira) / 2);
  const ex = x - d1x * t, ez = z - d1z * t;
  const s = Math.sign(vira);
  return { x: ex - d1z * r * s, z: ez + d1x * r * s, r };
}
