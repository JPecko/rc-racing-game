import * as THREE from 'three';
import { canvasTexture, makeCanvas } from '../textures';
import { SHELL_X0, SHELL_X1, shellPoint } from './shell';

/**
 * Autocolantes da carroçaria (ficam por baixo do verniz): janelas fumadas,
 * riscas, número de corrida nas ilhargas e no capot, e um pequeno letreiro.
 * Desenhados no espaço UV da carroçaria; os textos e os círculos são corrigidos
 * para a escala real da superfície em cada ponto (não ficam ovais) e para o lado
 * de onde são lidos (o UV está espelhado vistos de fora).
 */

const W = 1024;
const H = 512;

const cx = (x: number) => ((x - SHELL_X0) / (SHELL_X1 - SHELL_X0)) * W;
const cy = (v: number) => (1 - v) * H; // flipY da textura

type View = 'top' | 'left' | 'right';

/** píxeis por milímetro ao longo de x e ao longo da secção em (x, v) */
function scaleAt(x: number, v: number): [number, number] {
  const su = W / ((SHELL_X1 - SHELL_X0) * 1000);
  const dv = 0.01;
  const a = shellPoint(x, v - dv);
  const b = shellPoint(x, v + dv);
  const mmPerV = (a.distanceTo(b) * 1000) / (2 * dv);
  return [su, H / mmPerV];
}

/** prepara o contexto para desenhar em mm à volta de (x, v), lido a partir de `view` */
function frame(ctx: CanvasRenderingContext2D, x: number, v: number, view: View): void {
  const [su, sv] = scaleAt(x, v);
  const X = cx(x);
  const Y = cy(v);
  if (view === 'top') ctx.setTransform(0, -sv, -su, 0, X, Y);
  else if (view === 'left') ctx.setTransform(-su, 0, 0, sv, X, Y);
  else ctx.setTransform(su, 0, 0, -sv, X, Y);
}

function roundel(ctx: CanvasRenderingContext2D, x: number, v: number, view: View, r: number, number: string): void {
  frame(ctx, x, v, view);
  ctx.fillStyle = '#f4f4f0';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = r * 0.12;
  ctx.strokeStyle = '#151515';
  ctx.stroke();
  ctx.fillStyle = '#121212';
  ctx.font = `800 ${r * 1.3}px system-ui, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(number, 0, r * 0.08, r * 1.6);
}

function label(ctx: CanvasRenderingContext2D, x: number, v: number, view: View, size: number, text: string, color: string): void {
  frame(ctx, x, v, view);
  ctx.fillStyle = color;
  ctx.font = `italic 800 ${size}px system-ui, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 0);
}

/** polígono suave em coordenadas (x, v) da carroçaria */
function blob(ctx: CanvasRenderingContext2D, pts: [number, number][]): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const P = pts.map(([x, v]) => [cx(x), cy(v)] as const);
  ctx.beginPath();
  const n = P.length;
  const mid = (i: number) => [(P[i][0] + P[(i + 1) % n][0]) / 2, (P[i][1] + P[(i + 1) % n][1]) / 2] as const;
  const m0 = mid(n - 1);
  ctx.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const m = mid(i);
    ctx.quadraticCurveTo(P[i][0], P[i][1], m[0], m[1]);
  }
  ctx.closePath();
}

export function shellDecals(number: string): THREE.CanvasTexture {
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  // --- janelas: para-brisas e laterais, vidro fumado com friso preto
  const glass = 'rgba(14,17,22,0.97)';
  const frameCol = 'rgba(4,4,4,1)';
  const windows: [number, number][][] = [
    [
      [0.092, 0.43],
      [0.092, 0.57],
      [0.05, 0.69],
      [0.022, 0.68],
      [0.022, 0.32],
      [0.05, 0.31],
    ],
  ];
  for (const s of [0, 1]) {
    const m = (v: number) => (s ? 1 - v : v);
    windows.push([
      [0.035, m(0.3)],
      [0.008, m(0.33)],
      [-0.038, m(0.335)],
      [-0.052, m(0.29)],
      [-0.035, m(0.215)],
      [0.02, m(0.215)],
    ]);
  }
  for (const w of windows) {
    blob(ctx, w);
    ctx.fillStyle = frameCol;
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = frameCol;
    ctx.stroke();
    blob(ctx, w);
    ctx.fillStyle = glass;
    ctx.fill();
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // --- riscas no capot (preta larga + brancas finas)
  const x0 = cx(0.1);
  const x1 = cx(SHELL_X1);
  ctx.fillStyle = 'rgba(16,16,16,0.95)';
  ctx.fillRect(x0, cy(0.535), x1 - x0, cy(0.465) - cy(0.535));
  ctx.fillStyle = 'rgba(245,245,240,0.95)';
  for (const v of [0.552, 0.448]) ctx.fillRect(x0, cy(v) - 4, x1 - x0, 8);

  // --- faixa lateral em baixo (branca com filete preto) e "corte" na diagonal
  for (const s of [0, 1]) {
    const m = (v: number) => (s ? 1 - v : v);
    ctx.fillStyle = 'rgba(245,245,240,0.96)';
    ctx.beginPath();
    ctx.moveTo(cx(SHELL_X0), cy(m(0.03)));
    ctx.lineTo(cx(0.2), cy(m(0.03)));
    ctx.lineTo(cx(0.175), cy(m(0.075)));
    ctx.lineTo(cx(SHELL_X0), cy(m(0.075)));
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(16,16,16,0.95)';
    ctx.fillRect(cx(SHELL_X0), cy(m(0.088)) - 3, cx(0.165) - cx(SHELL_X0), 6);
  }

  // --- números e letreiro
  roundel(ctx, -0.052, 0.17, 'left', 11, number);
  roundel(ctx, -0.052, 0.83, 'right', 11, number);
  roundel(ctx, 0.17, 0.5, 'top', 8.5, number);
  label(ctx, 0.075, 0.125, 'left', 5.2, 'RC RACING', '#121212');
  label(ctx, 0.075, 0.875, 'right', 5.2, 'RC RACING', '#121212');
  label(ctx, -0.06, 0.5, 'top', 6, 'Q-PÓ', 'rgba(245,245,240,0.95)');

  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
