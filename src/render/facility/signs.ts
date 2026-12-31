import * as THREE from 'three';
import { makeCanvas } from '../textures';
import type { V3 } from './builder';

/**
 * Sinalética do recinto (placas de edifícios, números das boxes, direções do
 * parque): um atlas de texto por recinto e uma só malha com todas as placas.
 * Cada placa ocupa uma linha do atlas com a largura proporcional ao formato da
 * placa, para o texto não sair esticado.
 */
export interface SignStyle {
  bg: string;
  fg: string;
  /** subtítulo, em letra mais pequena */
  sub?: string;
  /** risca de cor do lado esquerdo (identidade do recinto) */
  accent?: string;
}

const ROW = 80;
const W = 1024;
const MAX_ROWS = 64;

export class SignAtlas {
  private readonly rows = new Map<string, { row: number; u0: number; frac: number }>();
  /** empacotamento em prateleiras: linha atual e ocupação dela */
  private row = 0;
  private x = 0;
  private readonly c = makeCanvas(W, ROW * MAX_ROWS);
  private readonly ctx = this.c.getContext('2d')!;
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly uv: number[] = [];

  private slot(text: string, aspect: number, s: SignStyle): { row: number; u0: number; frac: number } {
    const key = `${text}|${s.sub ?? ''}|${s.bg}|${s.fg}|${s.accent ?? ''}|${Math.round(aspect * 4)}`;
    let r = this.rows.get(key);
    if (r) return r;
    const w = Math.min(W, Math.round(ROW * aspect));
    if (this.x + w > W) {
      this.row = Math.min(this.row + 1, MAX_ROWS - 1);
      this.x = 0;
    }
    const row = this.row;
    const x = this.x;
    this.x += w + 2;
    const y = row * ROW;
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, 0);
    ctx.beginPath();
    ctx.rect(0, y, w, ROW);
    ctx.clip();
    ctx.fillStyle = s.bg;
    ctx.fillRect(0, y, w, ROW);
    // moldura e sujidade leve na parte de baixo
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, y + 1.5, w - 3, ROW - 3);
    const grad = ctx.createLinearGradient(0, y + ROW * 0.6, 0, y + ROW);
    grad.addColorStop(0, 'rgba(60,50,40,0)');
    grad.addColorStop(1, 'rgba(60,50,40,0.18)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, y, w, ROW);
    let x0 = 0;
    if (s.accent) {
      ctx.fillStyle = s.accent;
      ctx.fillRect(0, y, ROW * 0.22, ROW);
      x0 = ROW * 0.22;
    }
    ctx.fillStyle = s.fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cx = (x0 + w) / 2;
    const maxW = (w - x0) * 0.9;
    ctx.font = `700 ${Math.round(ROW * (s.sub ? 0.44 : 0.58))}px "Archivo Variable", system-ui, sans-serif`;
    ctx.fillText(text, cx, y + ROW * (s.sub ? 0.36 : 0.53), maxW);
    if (s.sub) {
      ctx.font = `500 ${Math.round(ROW * 0.24)}px "Archivo Variable", system-ui, sans-serif`;
      ctx.fillText(s.sub, cx, y + ROW * 0.76, maxW);
    }
    ctx.restore();
    r = { row, u0: x / W, frac: (x + w) / W };
    this.rows.set(key, r);
    return r;
  }

  /**
   * Placa retangular: centro `c`, largura `w` ao longo de `right`, altura `h`, virada para
   * `normal` (a face com o texto). Com `back`, a traseira é desenhada em cinzento.
   */
  add(text: string, s: SignStyle, c: V3, right: V3, normal: V3, w: number, h: number): void {
    const { row, u0, frac } = this.slot(text, w / h, s);
    const v0 = 1 - (row + 1) / MAX_ROWS;
    const v1 = 1 - row / MAX_ROWS;
    // a direita de quem olha para a placa (o texto lê-se nesse sentido)
    void right;
    const rx = normal[2], rz = -normal[0];
    const hx = (rx * w) / 2, hz = (rz * w) / 2;
    const off = 0.004;
    const ox = normal[0] * off, oz = normal[2] * off;
    const a: V3 = [c[0] - hx + ox, c[1] - h / 2, c[2] - hz + oz];
    const b: V3 = [c[0] + hx + ox, c[1] - h / 2, c[2] + hz + oz];
    const cc: V3 = [c[0] + hx + ox, c[1] + h / 2, c[2] + hz + oz];
    const d: V3 = [c[0] - hx + ox, c[1] + h / 2, c[2] - hz + oz];
    const quad: [V3, number, number][] = [[a, u0, v0], [b, frac, v0], [cc, frac, v1], [d, u0, v1]];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const [p, u, v] = quad[i];
      this.p.push(p[0], p[1], p[2]);
      this.n.push(normal[0], normal[1], normal[2]);
      this.uv.push(u, v);
    }
  }

  /** linhas do atlas usadas (para os testes de capacidade) */
  get rowsUsed(): number {
    return this.row + 1;
  }

  build(): THREE.Mesh | null {
    if (!this.p.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.computeBoundingSphere();
    const tex = new THREE.CanvasTexture(this.c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.05 }));
    mesh.receiveShadow = true;
    mesh.name = 'placas';
    return mesh;
  }
}
