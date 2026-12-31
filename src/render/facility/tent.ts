import * as THREE from 'three';
import { type Frame, toWorld } from '../layout';
import type { FacBuilder, V3 } from './builder';
import type { PropSpot } from './props';
import type { SignAtlas } from './signs';

/**
 * Tenda de equipa no paddock (5 × 5 m, tipo "pop-up" profissional): pernas de
 * alumínio em perfil hexagonal com sapatas e pesos, tesouras do teto, lona em
 * pirâmide baixa com sanefa e o nome da equipa, parede de trás em lona. Dentro:
 * kart no cavalete, carrinho de ferramentas, mesa, cadeiras, pneus (adereços
 * instanciados). O +Z local aponta para a frente aberta (para a pista).
 */
export function buildTent(b: FacBuilder, signs: SignAtlas, f: Frame, color: string, team: string, rnd: () => number, props: PropSpot[]): void {
  const S = 2.45;
  const H = 2.45;
  const W = (lx: number, y: number, lz: number): V3 => {
    const [x, z] = toWorld(f, lx, lz);
    return [x, y, z];
  };
  const ry = f.rot;
  const X: V3 = [Math.cos(ry), 0, -Math.sin(ry)];
  const Z: V3 = [Math.sin(ry), 0, Math.cos(ry)];
  const alu = '#c9cdd2';
  for (const lx of [-S, S]) {
    for (const lz of [-S, S]) {
      const p = W(lx, 0, lz);
      b.cyl('metal', p[0], H / 2, p[2], 0.035, H, alu, 0, 0, 0, 6);
      b.box('metal', p[0], 0.01, p[2], 0.18, 0.02, 0.18, ry, '#8d939b');
      // peso de cimento na perna
      b.cyl('paint', p[0], 0.12, p[2], 0.13, 0.22, '#3a3d42', 0, 0, 0, 12);
    }
  }
  // travessas do topo e tesouras
  for (const [lx, lz, w, d] of [[0, S, 2 * S, 0.04], [0, -S, 2 * S, 0.04], [S, 0, 0.04, 2 * S], [-S, 0, 0.04, 2 * S]] as const) {
    const p = W(lx, 0, lz);
    b.box('metal', p[0], H - 0.04, p[2], w, 0.05, d, ry, alu, undefined, false);
    for (let k = -1; k <= 1; k += 2) {
      const q = W(lx + (w > 1 ? k * S * 0.5 : 0), 0, lz + (d > 1 ? k * S * 0.5 : 0));
      b.boxR('metal', q[0], H - 0.18, q[2], w > 1 ? S : 0.025, 0.025, d > 1 ? S : 0.025, 0, ry, 0, alu, false);
    }
  }
  // lona: pirâmide (4 triângulos) e sanefa
  const apex = W(0, H + 0.85, 0);
  const c = [W(-S - 0.05, H, -S - 0.05), W(S + 0.05, H, -S - 0.05), W(S + 0.05, H, S + 0.05), W(-S - 0.05, H, S + 0.05)];
  for (let i = 0; i < 4; i++) {
    const a = c[i], d = c[(i + 1) % 4];
    const mx = (a[0] + d[0]) / 2 - apex[0], mz = (a[2] + d[2]) / 2 - apex[2];
    const l = Math.hypot(mx, mz) || 1;
    const want: V3 = [mx / l, 0.6, mz / l];
    const U: V3 = [(d[0] - a[0]) / (2 * S), 0, (d[2] - a[2]) / (2 * S)];
    b.tri('fabric', a, d, apex, want, color, U, [0, 1, 0], a, 0.95);
  }
  const val = 0.3;
  for (let i = 0; i < 4; i++) {
    const a = c[i], d = c[(i + 1) % 4];
    const mx = (a[0] + d[0]) / 2 - f.x, mz = (a[2] + d[2]) / 2 - f.z;
    const l = Math.hypot(mx, mz) || 1;
    const U: V3 = [(d[0] - a[0]) / (2 * S), 0, (d[2] - a[2]) / (2 * S)];
    b.face('fabric', [a[0], H - val, a[2]], [d[0], H - val, d[2]], [d[0], H, d[2]], [a[0], H, a[2]], [mx / l, 0, mz / l], color, U, [0, 1, 0], a, [0.85, 0.85, 1, 1]);
  }
  // nome da equipa na sanefa da frente e de trás
  const front = W(0, H - val / 2, S + 0.06);
  signs.add(team, { bg: color, fg: textOn(color) }, front, X, Z, 2.6, val - 0.04);
  // parede de trás (lona) e uma parede lateral meio fechada
  const back0 = W(-S, 0.05, -S), back1 = W(S, 0.05, -S);
  b.face('fabric', back0, back1, [back1[0], H - val, back1[2]], [back0[0], H - val, back0[2]], Z, color, X, [0, 1, 0], back0, [0.7, 0.7, 0.9, 0.9]);
  if (rnd() < 0.5) {
    const s0 = W(-S, 0.05, -S), s1 = W(-S, 0.05, 0);
    b.face('fabric', s0, s1, [s1[0], H - val, s1[2]], [s0[0], H - val, s0[2]], X, color, Z, [0, 1, 0], s0, [0.7, 0.7, 0.9, 0.9]);
  }
  // tapete de borracha no chão
  const m = W(0, 0.012, 0);
  b.box('rubber', m[0], m[1], m[2], 2 * S - 0.4, 0.012, 2 * S - 0.4, ry, '#2a2c2f', undefined, false);
  // conteúdo
  const at = (lx: number, lz: number) => toWorld(f, lx, lz);
  const kx = (rnd() - 0.5) * 1.0;
  const [x1, z1] = at(kx, 0.5);
  props.push({ t: 'kartStand', x: x1, z: z1, rot: ry + (rnd() < 0.5 ? 0 : Math.PI), color: pick(rnd, ['#c8302a', '#1d4f91', '#f2b705', '#1f8a4c', '#e8e8e8', color]) });
  const [x2, z2] = at(-1.75, -1.9);
  props.push({ t: 'rollcab', x: x2, z: z2, rot: ry, color: pick(rnd, ['#c8302a', '#c8302a', '#1d4f91', '#222']) });
  const [x3, z3] = at(0.6, -1.85);
  props.push({ t: 'table', x: x3, z: z3, rot: ry });
  const [x4, z4] = at(1.95, -1.6);
  props.push({ t: 'tyres', x: x4, z: z4, rot: 0 });
  for (const lx of [-1.4, 1.8]) {
    const [x, z] = at(lx, 1.9 + rnd() * 0.3);
    props.push({ t: 'chair', x, z, rot: ry + Math.PI + (rnd() - 0.5) * 0.8, color });
  }
  void THREE;
}

function pick<T>(rnd: () => number, a: T[]): T {
  return a[Math.floor(rnd() * a.length)];
}

function textOn(bg: string): string {
  const c = new THREE.Color(bg);
  return c.r * 0.3 + c.g * 0.59 + c.b * 0.11 > 0.55 ? '#151515' : '#ffffff';
}
