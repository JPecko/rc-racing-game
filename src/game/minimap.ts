import type { Track } from '../track/track';

/** um carro no mini mapa */
export interface MapDot {
  x: number;
  z: number;
  color: string;
  /** o carro do jogador: maior e com contorno branco, desenhado por cima */
  me?: boolean;
}

/** tamanho máximo do mini mapa (px CSS): pistas compridas ficam largas, as outras mais altas */
const MAX_W = 300;
const MAX_H = 190;
const PAD = 12;

/**
 * Mini mapa num canto do ecrã: a pista vista de cima (sempre na mesma
 * orientação, +x para a direita e +z para baixo) e uma bolinha por carro. A
 * pista desenha-se uma vez por pista num canvas à parte; em cada frame só se
 * copiam o fundo e as bolinhas.
 */
export class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bg = document.createElement('canvas');
  private scale = 1;
  private ox = 0;
  private oz = 0;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private visible = true;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.canvas.hidden = !v;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** desenha a pista (chamar ao carregar uma pista) */
  setTrack(track: Track): void {
    const n = track.count;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      x0 = Math.min(x0, track.px[i]); x1 = Math.max(x1, track.px[i]);
      z0 = Math.min(z0, track.pz[i]); z1 = Math.max(z1, track.pz[i]);
    }
    const hw = track.halfWidth;
    x0 -= hw; x1 += hw; z0 -= hw; z1 += hw;
    this.scale = Math.min((MAX_W - PAD * 2) / (x1 - x0), (MAX_H - PAD * 2) / (z1 - z0));
    this.w = Math.round((x1 - x0) * this.scale + PAD * 2);
    this.h = Math.round((z1 - z0) * this.scale + PAD * 2);
    this.ox = x0;
    this.oz = z0;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [this.canvas, this.bg]) {
      c.width = Math.round(this.w * this.dpr);
      c.height = Math.round(this.h * this.dpr);
    }
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;

    const g = this.bg.getContext('2d')!;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    const lw = Math.max(4, track.def.width * this.scale);
    const path = (from: number, to: number) => {
      g.beginPath();
      for (let k = from; k <= to; k++) {
        const i = k % n;
        const [x, y] = this.toMap(track.px[i], track.pz[i]);
        if (k === from) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
    };
    const stroke = (from: number, to: number) => {
      // contorno escuro e faixa clara: lê-se em cima de qualquer cenário
      path(from, to);
      g.strokeStyle = 'rgba(10, 11, 14, 0.85)';
      g.lineWidth = lw + 3;
      g.stroke();
      path(from, to);
      g.strokeStyle = 'rgba(232, 228, 218, 0.9)';
      g.lineWidth = lw;
      g.stroke();
    };
    stroke(0, n);
    // ponte por cima do resto (o túnel fica por baixo)
    if (track.hasElevation) {
      let k = 0;
      while (k < n) {
        if (track.py[k] <= 0.3) {
          k++;
          continue;
        }
        const from = k;
        while (k < n && track.py[k] > 0.3) k++;
        stroke(Math.max(0, from - 1), Math.min(n, k));
      }
    }
    // linha de meta
    const [mx, my] = this.toMap(track.px[0], track.pz[0]);
    const lx = track.leftX(0), lz = track.leftZ(0);
    const r = (track.def.width / 2) * this.scale + 1;
    g.beginPath();
    g.moveTo(mx + lx * r, my + lz * r);
    g.lineTo(mx - lx * r, my - lz * r);
    g.strokeStyle = '#111';
    g.lineWidth = 3;
    g.stroke();
  }

  private toMap(x: number, z: number): [number, number] {
    return [PAD + (x - this.ox) * this.scale, PAD + (z - this.oz) * this.scale];
  }

  /** fundo com a pista e as bolinhas dos carros (o do jogador por cima) */
  draw(dots: MapDot[]): void {
    if (!this.visible || this.w === 0) return;
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.bg, 0, 0);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const order = [...dots].sort((a, b) => Number(!!a.me) - Number(!!b.me));
    for (const d of order) {
      const [x, y] = this.toMap(d.x, d.z);
      g.beginPath();
      g.arc(x, y, d.me ? 7 : 5.5, 0, Math.PI * 2);
      g.fillStyle = d.color;
      g.fill();
      g.lineWidth = d.me ? 2.5 : 1.5;
      g.strokeStyle = d.me ? '#fff' : 'rgba(0, 0, 0, 0.8)';
      g.stroke();
    }
  }
}
