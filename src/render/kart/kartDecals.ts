import * as THREE from 'three';
import { canvasTexture, makeCanvas } from '../textures';
import type { DecalAtlas } from './kartMaterials';

/**
 * Autocolantes da carenagem: um atlas por kart (o número muda), com marcas
 * genéricas inventadas (nenhuma marca real). Cada região é desenhada em metros
 * (a escala do canvas faz a conversão), por isso as proporções no kart saem
 * certas. As regiões são projetadas na carenagem por kartModel.ts.
 * O nome do piloto vai nos pontões, no para-choques de trás e no painel da
 * frente (setName redesenha o atlas quando muda).
 */

const W = 1024;
const H = 1024;

/** regiões do atlas: [x, y, largura, altura] em píxeis do canvas e o tamanho real (m) */
export const DECAL = {
  POD_R: 0,
  POD_L: 1,
  REAR: 2,
  NOSE_FRONT: 3,
  NOSE_TOP: 4,
  PANEL: 5,
} as const;

interface Region {
  px: [number, number, number, number];
  /** largura e altura reais da região (m) */
  m: [number, number];
}

/** tamanhos reais: têm de bater com as projeções em kartModel.ts */
export const DECAL_SIZE = {
  pod: [0.68, 0.2] as [number, number],
  rear: [1.56, 0.21] as [number, number],
  noseFront: [1.0, 0.18] as [number, number],
  noseTop: [1.0, 0.3] as [number, number],
  panel: [0.34, 0.25] as [number, number],
};

const REGIONS: Region[] = [
  { px: [0, 0, 1024, 256], m: DECAL_SIZE.pod },
  { px: [0, 256, 1024, 256], m: DECAL_SIZE.pod },
  { px: [0, 512, 1024, 160], m: DECAL_SIZE.rear },
  { px: [0, 672, 1024, 128], m: DECAL_SIZE.noseFront },
  { px: [0, 800, 512, 224], m: DECAL_SIZE.noseTop },
  { px: [512, 800, 384, 224], m: DECAL_SIZE.panel },
];

const FONT = 'system-ui, "Segoe UI", sans-serif';

export interface KartDecals extends DecalAtlas {
  /** escreve o nome do piloto (ou da equipa) na carenagem; '' = só as marcas */
  setName(name: string): void;
  /** cores extra da pintura (0 a 2; a principal é a do plástico) */
  setLivery(colors: readonly string[]): void;
}

export function createDecalAtlas(number: string, name = '', livery: readonly string[] = []): KartDecals {
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d')!;
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  const rects = REGIONS.map((r) => new THREE.Vector4(r.px[0] / W, 1 - (r.px[1] + r.px[3]) / H, r.px[2] / W, r.px[3] / H));
  let shownName = name.trim().toUpperCase().slice(0, 24);
  let shownLivery = livery.slice(0, 2);
  let drawn = '';
  const redraw = () => {
    const key = shownName + '|' + shownLivery.join(',');
    if (key === drawn) return;
    drawn = key;
    drawAtlas(ctx, number, shownName, shownLivery);
    tex.needsUpdate = true;
  };
  const setName = (n: string) => {
    shownName = n.trim().toUpperCase().slice(0, 24);
    redraw();
  };
  const setLivery = (colors: readonly string[]) => {
    shownLivery = colors.slice(0, 2);
    redraw();
  };
  redraw();
  return { texture: tex, rects, setName, setLivery };
}

/**
 * Pintura com as cores extra (por baixo dos autocolantes), desenhada em cada região
 * em metros: com uma cor, faixas largas; com duas, a segunda faz os filetes e as pontas.
 *  - pontões: uma onda larga que sobe de trás para a frente, com filete
 *  - para-choques de trás: as pontas na cor 2 e um "V" ao centro
 *  - nariz (frente e cima): uma flecha que aponta para a frente, com filetes
 *  - painel frontal: a metade de baixo e uma faixa oblíqua
 */
function drawLivery(region: (i: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) => void, livery: readonly string[]): void {
  if (!livery.length) return;
  const c2 = livery[0];
  const c3 = livery[1] ?? null;
  const fillPath = (ctx: CanvasRenderingContext2D, pts: [number, number][], color: string) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  /** faixa entre duas curvas y = f(x) (amostradas) */
  const band = (ctx: CanvasRenderingContext2D, w: number, lo: (x: number) => number, hi: (x: number) => number, color: string) => {
    const N = 40;
    const pts: [number, number][] = [];
    for (let i = 0; i <= N; i++) pts.push([(w * i) / N, hi((w * i) / N)]);
    for (let i = N; i >= 0; i--) pts.push([(w * i) / N, lo((w * i) / N)]);
    fillPath(ctx, pts, color);
  };
  for (const side of [DECAL.POD_R, DECAL.POD_L]) {
    region(side, (ctx, w, h) => {
      // u = 0 é a traseira no pontão direito e a frente no esquerdo: s = 0 atrás, 1 à frente
      const s = (x: number) => (side === DECAL.POD_R ? x / w : 1 - x / w);
      // faixa por cima do degrau da saia preta (6,2 cm), larga atrás e a afinar à frente (segue a cunha)
      void h;
      const lo = () => 0.064;
      const top = (x: number) => 0.064 + 0.03 * Math.pow(1 - s(x), 1.2) + 0.005;
      band(ctx, w, lo, top, c2);
      if (c3) band(ctx, w, (x) => top(x) + 0.006, (x) => top(x) + 0.016, c3);
    });
  }
  region(DECAL.REAR, (ctx, w, h) => {
    const tip = 0.36;
    fillPath(ctx, [[-0.01, -0.01], [tip, -0.01], [tip - 0.08, h + 0.01], [-0.01, h + 0.01]], c2);
    fillPath(ctx, [[w + 0.01, -0.01], [w - tip, -0.01], [w - tip + 0.08, h + 0.01], [w + 0.01, h + 0.01]], c2);
    const mid = w / 2;
    fillPath(ctx, [[mid - 0.3, h + 0.01], [mid, 0.035], [mid + 0.3, h + 0.01], [mid + 0.22, h + 0.01], [mid, 0.075], [mid - 0.22, h + 0.01]], c3 ?? c2);
    if (c3) {
      fillPath(ctx, [[tip + 0.01, -0.01], [tip + 0.03, -0.01], [tip - 0.05, h + 0.01], [tip - 0.07, h + 0.01]], c3);
      fillPath(ctx, [[w - tip - 0.01, -0.01], [w - tip - 0.03, -0.01], [w - tip + 0.05, h + 0.01], [w - tip + 0.07, h + 0.01]], c3);
    }
  });
  region(DECAL.NOSE_TOP, (ctx, w, h) => {
    // v = 0 à frente: flecha com a ponta à frente e os braços para trás, até aos pés
    const mid = w / 2;
    fillPath(ctx, [[mid, -0.02], [w + 0.01, h * 0.7], [w + 0.01, h + 0.01], [w - 0.12, h + 0.01], [mid, h * 0.32], [0.12, h + 0.01], [-0.01, h + 0.01], [-0.01, h * 0.7]], c2);
    if (c3) {
      fillPath(ctx, [[mid, h * 0.32], [w - 0.12, h + 0.01], [w - 0.16, h + 0.01], [mid, h * 0.4], [0.16, h + 0.01], [0.12, h + 0.01]], c3);
    }
  });
  region(DECAL.NOSE_FRONT, (ctx, w, h) => {
    const mid = w / 2;
    fillPath(ctx, [[-0.01, -0.01], [w + 0.01, -0.01], [w + 0.01, h * 0.42], [mid + 0.14, h * 0.42], [mid, h * 0.95], [mid - 0.14, h * 0.42], [-0.01, h * 0.42]], c2);
    if (c3) fillPath(ctx, [[-0.01, h * 0.42], [mid - 0.14, h * 0.42], [mid, h * 0.95], [mid + 0.14, h * 0.42], [w + 0.01, h * 0.42], [w + 0.01, h * 0.52], [mid + 0.17, h * 0.52], [mid, h * 1.08], [mid - 0.17, h * 0.52], [-0.01, h * 0.52]], c3);
  });
  region(DECAL.PANEL, (ctx, w, h) => {
    fillPath(ctx, [[-0.01, -0.01], [w + 0.01, -0.01], [w + 0.01, h * 0.25], [-0.01, h * 0.5]], c2);
    fillPath(ctx, [[-0.01, h * 0.58], [w + 0.01, h * 0.33], [w + 0.01, h * 0.4], [-0.01, h * 0.65]], c3 ?? c2);
  });
}

function drawAtlas(ctx: CanvasRenderingContext2D, number: string, name: string, livery: readonly string[] = []): void {
  ctx.clearRect(0, 0, W, H);
  const region = (i: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) => {
    const r = REGIONS[i];
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.px[0], r.px[1], r.px[2], r.px[3]);
    ctx.clip();
    // origem no canto de baixo à esquerda da região, unidades em metros, y para cima
    ctx.translate(r.px[0], r.px[1] + r.px[3]);
    ctx.scale(r.px[2] / r.m[0], -r.px[3] / r.m[1]);
    draw(ctx, r.m[0], r.m[1]);
    ctx.restore();
  };
  /** texto em metros (o canvas tem y para cima: desvira só o texto) */
  const text = (ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, o: { color?: string; weight?: number; align?: CanvasTextAlign; stroke?: string; italic?: boolean; maxW?: number } = {}) => {
    // fonte de 100 px escalada (os browsers não gostam de fontes de frações de píxel)
    const k = size / 100;
    const mw = o.maxW != null ? o.maxW / k : undefined;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(k, -k);
    ctx.font = `${o.italic ? 'italic ' : ''}${o.weight ?? 800} 100px ${FONT}`;
    ctx.textAlign = o.align ?? 'left';
    ctx.textBaseline = 'middle';
    if (o.stroke) {
      ctx.lineWidth = 14;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = o.stroke;
      ctx.strokeText(s, 0, 0, mw);
    }
    ctx.fillStyle = o.color ?? '#fff';
    ctx.fillText(s, 0, 0, mw);
    ctx.restore();
  };
  const plate = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h * 0.18);
    ctx.fillStyle = '#f3c623';
    ctx.fill();
    ctx.lineWidth = h * 0.035;
    ctx.strokeStyle = '#141414';
    ctx.stroke();
    text(ctx, number, x + w / 2, y + h * 0.47, h * 0.78, { color: '#111', weight: 900, align: 'center', maxW: w * 0.86 });
  };
  /** faixas oblíquas (grafismo genérico) */
  const stripes = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, colors: string[], slant = 0.4) => {
    const sw = w / colors.length;
    colors.forEach((col, i) => {
      ctx.beginPath();
      ctx.moveTo(x + i * sw, y);
      ctx.lineTo(x + (i + 1) * sw * 0.82, y);
      ctx.lineTo(x + (i + 1) * sw * 0.82 + h * slant, y + h);
      ctx.lineTo(x + i * sw + h * slant, y + h);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
    });
  };
  const logo = (ctx: CanvasRenderingContext2D, x: number, y: number, size: number, align: CanvasTextAlign = 'left', color = '#fff') =>
    text(ctx, 'VELOX', x, y, size, { color, weight: 900, italic: true, align, stroke: 'rgba(0,0,0,0.75)' });

  drawLivery(region, livery);

  // pontões em cunha: a parede pintada é alta atrás e some-se à frente; a saia preta (até 6 cm) corre a todo o comprimento.
  // número na parte alta de trás, marca a meio da parede, nome e faixas na saia preta
  for (const side of [DECAL.POD_R, DECAL.POD_L]) {
    region(side, (ctx, w) => {
      // u = 0 é a traseira no pontão direito e a frente no esquerdo; t = metros a partir de trás
      const rearAtZero = side === DECAL.POD_R;
      const X = (t: number) => (rearAtZero ? t : w - t);
      plate(ctx, rearAtZero ? 0.025 : w - 0.025 - 0.12, 0.066, 0.12, 0.076);
      logo(ctx, X(0.25), 0.094, 0.044, 'center');
      if (name) text(ctx, name, X(0.31), 0.031, 0.03, { color: '#fff', weight: 900, italic: true, align: 'center', stroke: 'rgba(0,0,0,0.6)', maxW: 0.34 });
      else text(ctx, 'KART 125 · TWO-STROKE', X(0.31), 0.031, 0.02, { color: '#fff', weight: 700, align: 'center' });
      ctx.save();
      if (!rearAtZero) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      stripes(ctx, 0.52, 0.018, 0.13, 0.026, ['rgba(255,255,255,0.9)', 'rgba(150,150,155,0.9)', 'rgba(255,255,255,0.9)'], 0.6);
      ctx.restore();
    });
  }
  // para-choques de trás: número ao centro, marcas dos lados
  region(DECAL.REAR, (ctx, w) => {
    plate(ctx, w / 2 - 0.085, 0.07, 0.17, 0.12);
    logo(ctx, w / 2 - 0.13, 0.12, 0.06, 'right');
    logo(ctx, w / 2 + 0.13, 0.12, 0.06, 'left');
    // o nome do piloto nas pontas (no lugar do patrocinador)
    if (name) {
      text(ctx, name, 0.12, 0.1, 0.05, { color: '#fff', weight: 900, italic: true, stroke: 'rgba(0,0,0,0.8)', maxW: 0.28 });
      text(ctx, name, w - 0.12, 0.1, 0.05, { color: '#fff', weight: 900, italic: true, align: 'right', stroke: 'rgba(0,0,0,0.8)', maxW: 0.28 });
    } else {
      text(ctx, 'APEX OIL', 0.2, 0.09, 0.04, { color: '#fff', weight: 800, stroke: 'rgba(0,0,0,0.6)' });
      text(ctx, 'APEX OIL', w - 0.2, 0.09, 0.04, { color: '#fff', weight: 800, align: 'right', stroke: 'rgba(0,0,0,0.6)' });
    }
    stripes(ctx, 0.45, 0.03, 0.2, 0.025, ['rgba(255,255,255,0.85)', 'rgba(20,20,22,0.8)'], 0.8);
    stripes(ctx, w - 0.65, 0.03, 0.2, 0.025, ['rgba(20,20,22,0.8)', 'rgba(255,255,255,0.85)'], -0.8);
  });
  // nariz: marca à frente e em cima
  region(DECAL.NOSE_FRONT, (ctx, w) => {
    logo(ctx, w / 2, 0.058, 0.05, 'center');
    stripes(ctx, 0.12, 0.03, 0.22, 0.03, ['rgba(255,255,255,0.85)', 'rgba(20,20,22,0.8)'], 0.7);
    stripes(ctx, w - 0.34, 0.03, 0.22, 0.03, ['rgba(20,20,22,0.8)', 'rgba(255,255,255,0.85)'], -0.7);
  });
  region(DECAL.NOSE_TOP, (ctx, w, h) => {
    // lido de frente: v cresce para trás (para cima no texto)
    logo(ctx, w / 2, h * 0.55, 0.06, 'center');
    text(ctx, 'RACING DIVISION', w / 2, h * 0.72, 0.022, { color: '#fff', weight: 700, align: 'center', stroke: 'rgba(0,0,0,0.6)' });
    // faixa de cada lado (onde estão os pés)
    stripes(ctx, 0.06, h * 0.85, 0.16, 0.025, ['rgba(255,255,255,0.8)', 'rgba(20,20,22,0.75)'], 1.2);
    stripes(ctx, w - 0.22, h * 0.85, 0.16, 0.025, ['rgba(20,20,22,0.75)', 'rgba(255,255,255,0.8)'], -1.2);
  });
  // painel frontal: placa do número grande e uma tira com a marca
  region(DECAL.PANEL, (ctx, w) => {
    plate(ctx, w / 2 - 0.1, 0.055, 0.2, 0.15);
    text(ctx, name || 'VELOX', w / 2, 0.028, 0.03, { color: '#fff', weight: 900, italic: true, align: 'center', stroke: 'rgba(0,0,0,0.7)', maxW: 0.3 });
  });
}
