import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { type Frame, toWorld } from '../layout';
import type { FacBuilder, V3 } from './builder';
import type { SignAtlas } from './signs';
import type { Spectator } from './crowd';

/**
 * Bancada de espetadores de um kartódromo: bancadas de betão em degraus com
 * cadeiras de plástico individuais (instanciadas), escadas de acesso com
 * corrimão, muro e guarda à frente, paredes laterais, parede de trás em chapa,
 * pórticos de aço com consolas que seguram a cobertura de chapa inclinada para
 * trás (caleira e tubos de queda), testeira com publicidade, projetores e
 * colunas de som. O público (sentado e de pé junto ao muro) vai para `crowd`.
 * O +Z local aponta para a pista; a frente da bancada fica em z = +2,2.
 */
export function buildGrandstandFac(b: FacBuilder, signs: SignAtlas, f: Frame, length: number, rnd: () => number, trackName: string, crowd: Spectator[]): THREE.Object3D[] {
  const ROWS = 6;
  const DEPTH = 0.8;
  const RISE = 0.4;
  const FRONT = 2.2;
  const BASE = 0.55; // altura do primeiro degrau
  const backZ = FRONT - DEPTH * ROWS;
  const topY = BASE + RISE * (ROWS - 1);
  const W = (lx: number, y: number, lz: number): V3 => {
    const [x, z] = toWorld(f, lx, lz);
    return [x, y, z];
  };
  const ry = f.rot;
  const X: V3 = [Math.cos(ry), 0, -Math.sin(ry)];
  const Z: V3 = [Math.sin(ry), 0, Math.cos(ry)];
  const UP: V3 = [0, 1, 0];
  const O = W(-length / 2, 0, FRONT);
  const concrete = '#bdb8ae';
  const half = length / 2;

  // corredores de escada: de ~9 em 9 m
  const nAisle = Math.max(1, Math.round(length / 9));
  const aisles: number[] = [];
  for (let i = 0; i < nAisle; i++) aisles.push(-half + (length * (i + 0.5)) / nAisle);
  const AISLE = 1.1;
  const inAisle = (x: number) => aisles.some((a) => Math.abs(x - a) < AISLE / 2);

  // --- degraus: espelho (vertical) e cobertor (horizontal) de cada fiada
  for (let r = 0; r < ROWS; r++) {
    const zf = FRONT - DEPTH * r;
    const zb = zf - DEPTH;
    const y0 = r === 0 ? 0 : BASE + RISE * (r - 1);
    const y1 = BASE + RISE * r;
    b.face('concrete', W(-half, y0, zf), W(half, y0, zf), W(half, y1, zf), W(-half, y1, zf), Z, concrete, X, UP, O, [0.55, 0.55, 0.95, 0.95]);
    b.face('concrete', W(-half, y1, zf), W(half, y1, zf), W(half, y1, zb), W(-half, y1, zb), UP, concrete, X, Z, O, [0.95, 0.95, 0.7, 0.7]);
    // focinho do degrau pintado (amarelo de segurança) nas escadas
    for (const a of aisles) {
      const p = W(a, y1 + 0.004, zf - 0.05);
      b.box('concrete', p[0], p[1], p[2], AISLE, 0.01, 0.1, ry, '#d9b62a', undefined, false);
      // meio-degrau da escada (dois degraus por fiada)
      const h = W(a, y1 - RISE / 2, zf + 0.2);
      if (r > 0) b.box('concrete', h[0], y1 - RISE / 2 - RISE / 4, h[2], AISLE, RISE / 2, 0.4, ry, concrete, (y) => 0.7 + 0.3 * (y + 0.1) / 0.2);
    }
  }
  // parede de trás (chapa), por baixo e acima da última fiada, e o tardoz
  const backTop = topY + 2.9;
  b.face('cladding', W(-half, 0, backZ), W(half, 0, backZ), W(half, backTop, backZ), W(-half, backTop, backZ), [-Z[0], 0, -Z[2]], '#9aa2ab', [-X[0], 0, -X[2]], UP, O, [0.65, 0.65, 0.95, 0.95], [0.6, 0.6, 0, 0]);
  b.face('cladding', W(-half, topY, backZ + 0.02), W(half, topY, backZ + 0.02), W(half, backTop, backZ + 0.02), W(-half, backTop, backZ + 0.02), Z, '#b7bdc4', X, UP, O, [0.5, 0.5, 0.8, 0.8]);
  // paredes laterais (betão), em degrau
  for (const s of [-1, 1]) {
    const x = s * (half + 0.1);
    for (let r = 0; r < ROWS; r++) {
      const zf = FRONT - DEPTH * r;
      const y1 = BASE + RISE * r + 1.0;
      const p = W(x, y1 / 2, zf - DEPTH / 2);
      b.box('concrete', p[0], p[1], p[2], 0.2, y1, DEPTH, ry, concrete, (y) => 0.65 + 0.35 * Math.min(1, (y + y1 / 2) / 1.2), true, 0.6);
    }
  }
  // muro da frente e guarda de tubo
  {
    const p = W(0, 0.55, FRONT + 0.1);
    b.box('concrete', p[0], p[1], p[2], length + 0.4, 1.1, 0.2, ry, concrete, (y) => 0.6 + 0.4 * Math.min(1, (y + 0.55) / 1.1), true, 0.7);
    railing(b, W, ry, -half, half, 1.1, FRONT + 0.1, 1.0);
  }
  // corrimãos a meio das escadas
  for (const a of aisles) {
    for (let r = 1; r < ROWS; r++) {
      const zf = FRONT - DEPTH * r;
      const y = BASE + RISE * r;
      const p = W(a, y + 0.45, zf - DEPTH / 2);
      b.cyl('metal', p[0], y + 0.45, p[2], 0.022, 0.9, '#c3c7cc', 0, 0, 0, 8);
    }
    const len = Math.hypot(DEPTH * (ROWS - 1), RISE * (ROWS - 1));
    const p = W(a, (BASE + topY) / 2 + 0.95, FRONT - DEPTH * (ROWS / 2));
    b.cyl('metal', p[0], p[1], p[2], 0.025, len, '#c3c7cc', Math.PI / 2 - Math.atan2(RISE, DEPTH), ry, 0, 8);
  }

  // --- estrutura e cobertura: pórticos a cada ~6 m, consola até à frente
  const nBay = Math.max(1, Math.round(length / 6));
  const roofBackY = backTop + 0.1;
  const roofFrontZ = FRONT + 0.9;
  const roofFrontY = roofBackY + 0.45;
  const steel = '#4d5359';
  for (let i = 0; i <= nBay; i++) {
    const x = -half + (length * i) / nBay;
    const c = W(x, roofBackY / 2, backZ - 0.2);
    b.box('paint', c[0], c[1], c[2], 0.22, roofBackY, 0.3, ry, steel);
    const base = W(x, 0.12, backZ - 0.2);
    b.box('concrete', base[0], base[1], base[2], 0.5, 0.24, 0.5, ry, '#a29e96');
    // consola: viga inclinada (mais alta junto ao pilar)
    const len = roofFrontZ - (backZ - 0.2);
    const m = W(x, (roofBackY + roofFrontY) / 2 - 0.25, (roofFrontZ + backZ - 0.2) / 2);
    const tilt = Math.atan2(roofFrontY - roofBackY, len);
    b.boxR('paint', m[0], m[1], m[2], 0.16, 0.4, len, -tilt, ry, 0, steel);
    // escora diagonal do pilar à consola
    const d = W(x, roofBackY - 1.1, backZ + 0.9);
    b.boxR('paint', d[0], d[1], d[2], 0.1, 0.1, 2.6, -Math.PI / 4, ry, 0, steel);
  }
  // chapa da cobertura (por cima e por baixo)
  {
    const yb = roofBackY + 0.02, yf = roofFrontY;
    const zb = backZ - 0.5;
    const sl = Math.hypot(roofFrontZ - zb, yf - yb);
    const V: V3 = [Z[0] * (roofFrontZ - zb) / sl, (yf - yb) / sl, Z[2] * (roofFrontZ - zb) / sl];
    b.face('roofSheet', W(-half - 0.3, yb, zb), W(half + 0.3, yb, zb), W(half + 0.3, yf, roofFrontZ), W(-half - 0.3, yf, roofFrontZ), UP, '#c9ccd0', X, V, O);
    b.face('roofSheet', W(-half - 0.3, yb - 0.04, zb), W(half + 0.3, yb - 0.04, zb), W(half + 0.3, yf - 0.04, roofFrontZ), W(-half - 0.3, yf - 0.04, roofFrontZ), [0, -1, 0], '#8b9096', X, V, O, [0.55, 0.55, 0.8, 0.8], undefined, false);
    // testeira da frente com publicidade e o nome do kartódromo
    const t = W(0, yf - 0.25, roofFrontZ + 0.03);
    b.box('paint', t[0], t[1], t[2], length + 0.6, 0.6, 0.06, ry, '#1d3f73');
    const n = Math.max(1, Math.floor(length / 8));
    const ads: [string, string, string][] = [
      [trackName.toUpperCase(), '#1d3f73', '#ffffff'],
      ['PNEUS PITÃO', '#f2b705', '#151515'],
      ['VELOX KARTING', '#c8302a', '#ffffff'],
      ['ÓLEOS APEX', '#151515', '#f2b705'],
    ];
    for (let k = 0; k < n; k++) {
      const [txt, bg, fg] = ads[k % ads.length];
      const cx = -half + (length * (k + 0.5)) / n;
      const p = W(cx, yf - 0.25, roofFrontZ + 0.065);
      signs.add(txt, { bg, fg }, p, X, Z, Math.min(length / n - 0.3, 6.5), 0.52);
    }
    // caleira atrás e tubos de queda nas pontas
    const g = W(0, yb - 0.05, zb - 0.07);
    b.box('metal', g[0], g[1], g[2], length + 0.6, 0.14, 0.15, ry, '#9fa4aa');
    for (const s of [-1, 1]) {
      const p = W(s * (half + 0.1), 0, zb - 0.1);
      b.cyl('metal', p[0], yb / 2, p[2], 0.05, yb, '#9fa4aa');
    }
    // projetores e colunas de som por baixo da consola
    for (let i = 0; i < nBay; i++) {
      const x = -half + (length * (i + 0.5)) / nBay;
      const p = W(x, yf - 0.75, roofFrontZ - 0.4);
      b.boxR('paint', p[0], p[1], p[2], 0.45, 0.3, 0.12, -0.5, ry, 0, '#2b2e33');
      b.boxR('glass', p[0] + Z[0] * 0.065, p[1] - 0.03, p[2] + Z[2] * 0.065, 0.4, 0.24, 0.01, -0.5, ry, 0, '#e8e6dc', false);
      if (i % 2 === 0) {
        const s = W(x + 1.5, yf - 0.9, roofFrontZ - 1.0);
        b.boxR('paint', s[0], s[1], s[2], 0.3, 0.5, 0.3, -0.3, ry, 0, '#1f2124');
      }
    }
  }

  // --- cadeiras (instanciadas) e espetadores
  const seatMats: THREE.Matrix4[] = [];
  const seatCols: THREE.Color[] = [];
  const palette = ['#1d4f91', '#1d4f91', '#1d4f91', '#c8302a'];
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry);
  const one = new THREE.Vector3(1, 1, 1);
  // bancada bem composta: grupos (famílias, equipas, amigos) com lugares vagos pelo meio;
  // mais cheia à frente e ao centro
  for (let r = 0; r < ROWS; r++) {
    const y = BASE + RISE * r;
    const z = FRONT - DEPTH * r - DEPTH * 0.42;
    let group = 0;
    let gap = 0;
    for (let x = -half + 0.45; x < half - 0.3; x += 0.5) {
      if (inAisle(x)) continue;
      const p = W(x, y, z);
      seatMats.push(new THREE.Matrix4().compose(new THREE.Vector3(...p), q, one));
      seatCols.push(new THREE.Color(r === ROWS - 1 && Math.abs(x) < 2 ? '#e8e8e8' : palette[Math.floor((x + half) / 3 + r) % palette.length]));
      if (group <= 0 && gap <= 0) {
        const fill = 0.75 * (1.15 - (0.35 * r) / ROWS) * (1.1 - (Math.abs(x) / half) * 0.3);
        if (rnd() < fill) group = 2 + Math.floor(rnd() * 5);
        else gap = 1 + Math.floor(rnd() * 2);
      }
      if (group > 0) {
        group--;
        if (group === 0) gap = rnd() < 0.6 ? 1 : 0;
        const kid = rnd() < 0.12;
        crowd.push({ pos: p, rot: ry + (rnd() - 0.5) * 0.3, pose: 'sit', kid });
      } else gap--;
    }
  }
  // de pé junto ao muro da frente (do lado da pista), aos pares e sozinhos
  for (let x = -half + 0.8; x < half - 0.8; x += 0.7) {
    if (rnd() > 0.32) continue;
    const n = rnd() < 0.5 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const p = W(x + k * 0.55 + (rnd() - 0.5) * 0.15, 0, FRONT + 0.5 + rnd() * 0.5);
      crowd.push({ pos: p, rot: ry + (rnd() - 0.5) * 0.6, pose: 'stand', kid: rnd() < 0.1 });
    }
    x += n * 0.55;
  }
  return [instanced(seatGeo(), plasticMat(), seatMats, seatCols)];
}

/**
 * Bancada descoberta de alumínio (as que se alugam para as provas), junto a uma curva:
 * cinco degraus com tábuas de assento e de pés em perfil de alumínio, longarinas
 * inclinadas, prumos e contraventamento por baixo, guardas atrás e dos lados, escada
 * a meio com corrimão e uma faixa de publicidade à frente. O público senta-se nas
 * tábuas. +Z local para a pista; a frente em z = +depth/2.
 */
export function buildOpenStand(b: FacBuilder, signs: SignAtlas, f: Frame, length: number, rnd: () => number, ad: [string, string, string], crowd: Spectator[]): void {
  const ROWS = 5;
  const DEPTH = 0.75;
  const RISE = 0.34;
  const F0 = 0.3; // tábua de pés da 1.ª fila
  const FRONT = (ROWS * DEPTH) / 2;
  const W = (lx: number, y: number, lz: number): V3 => {
    const [x, z] = toWorld(f, lx, lz);
    return [x, y, z];
  };
  const ry = f.rot;
  const half = length / 2;
  const alu = '#c3c8cd';
  const aluDark = '#9aa0a6';
  const AISLE = 1.0;
  const aisle = length > 9 ? 0 : -half + 0.7;
  const inAisle = (x: number) => Math.abs(x - aisle) < AISLE / 2;
  const plank = (y: number, z: number, d: number) => {
    // tábuas de 0,12 m com uma frincha (perfil de alumínio extrudido)
    for (let k = 0; k * 0.125 < d - 0.02; k++) {
      const zz = z - 0.06 - k * 0.125;
      for (const [x0, x1] of length > 9 ? [[-half, aisle - AISLE / 2], [aisle + AISLE / 2, half]] : [[-half, half]]) {
        const p = W((x0 + x1) / 2, y, zz);
        b.box('metal', p[0], y - 0.02, p[2], x1 - x0, 0.04, 0.115, ry, k % 2 ? alu : '#ccd1d5', undefined, true);
      }
    }
  };
  for (let r = 0; r < ROWS; r++) {
    const zf = FRONT - DEPTH * r;
    const yF = F0 + RISE * r;
    plank(yF, zf, 0.3); // pés
    plank(yF + 0.44, zf - 0.38, 0.25); // assento
    // espelho atrás do assento (chapa) para não se ver por baixo
    const m = W(0, 0, zf - 0.64);
    b.box('metal', m[0], yF + 0.22, m[2], length, 0.44, 0.02, ry, aluDark, (y) => 0.6 + 0.4 * (y + 0.22) / 0.44, false);
    // degraus da escada (dois por fila)
    for (let k = 0; k < 2; k++) {
      const p = W(aisle, 0, zf - k * DEPTH / 2 - 0.18);
      b.box('metal', p[0], yF + (k * RISE) / 2 - 0.02, p[2], AISLE - 0.05, 0.04, DEPTH / 2 - 0.02, ry, '#b4b9be', undefined, true);
      const n = W(aisle, 0, zf - k * DEPTH / 2 - 0.02);
      b.box('paint', n[0], yF + (k * RISE) / 2 + 0.002, n[2], AISLE - 0.05, 0.006, 0.05, ry, '#d9b62a', undefined, false);
    }
    // público: sentado nas tábuas, com os pés na tábua da frente
    let group = 0;
    for (let x = -half + 0.35; x < half - 0.3; x += 0.52) {
      if (inAisle(x)) continue;
      if (group <= 0 && rnd() < 0.42 * (1.1 - r / ROWS * 0.4)) group = 1 + Math.floor(rnd() * 5);
      if (group > 0) {
        group--;
        crowd.push({ pos: W(x + (rnd() - 0.5) * 0.1, yF, zf - 0.66), rot: ry + (rnd() - 0.5) * 0.35, pose: 'sit', kid: rnd() < 0.12 });
      }
    }
  }
  const topY = F0 + RISE * (ROWS - 1);
  const backZ = FRONT - DEPTH * ROWS;
  // longarinas inclinadas, prumos e contraventamento (de 1,8 em 1,8 m)
  const nBay = Math.max(2, Math.round(length / 1.8));
  for (let i = 0; i <= nBay; i++) {
    const x = -half + 0.05 + ((length - 0.1) * i) / nBay;
    const len = Math.hypot(DEPTH * ROWS, topY);
    const c = W(x, 0, FRONT - (DEPTH * ROWS) / 2);
    b.boxR('metal', c[0], (F0 - 0.05 + topY + 0.4) / 2 - 0.1, c[2], 0.06, 0.16, len, Math.atan2(topY - F0 + 0.4, DEPTH * ROWS), ry, 0, aluDark);
    for (let r = 0; r <= ROWS; r += 1) {
      const zz = FRONT - DEPTH * r - (r === ROWS ? 0 : 0.05);
      const h = r === 0 ? F0 : F0 + RISE * r + (r === ROWS ? 0.1 : -RISE * 0.6);
      const p = W(x, 0, zz);
      b.box('metal', p[0], h / 2, p[2], 0.05, h, 0.05, ry, aluDark);
      const plate = W(x, 0, zz);
      b.box('metal', plate[0], 0.01, plate[2], 0.18, 0.02, 0.18, ry, '#8d9398');
    }
    if (i < nBay) {
      // cruz de Santo André por baixo, no último vão (o mais alto)
      const xm = x + (length - 0.1) / nBay / 2;
      const p = W(xm, 0, backZ + 0.02);
      const bw = (length - 0.1) / nBay;
      const ang = Math.atan2(topY, bw);
      for (const s of [-1, 1]) b.boxR('metal', p[0], topY / 2 + 0.05, p[2], Math.hypot(bw, topY), 0.04, 0.04, 0, ry, s * ang, aluDark);
    }
  }
  // guardas: atrás (1,07 m acima dos últimos pés) e dos lados, em degrau
  const rail = (x0: number, z0: number, y0: number, x1: number, z1: number, y1: number, r: number) => {
    const a = W(x0, y0, z0), c = W(x1, y1, z1);
    const dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2];
    const L = Math.hypot(dx, dy, dz);
    const yaw = Math.atan2(dx, dz);
    const pitch = Math.acos(Math.max(-1, Math.min(1, dy / L)));
    b.cyl('metal', (a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2, r, L, alu, pitch, yaw, 0, 8);
  };
  const yTop = topY + 1.07 + 0.44;
  for (const yy of [yTop, topY + 0.44 + 0.55]) rail(-half, backZ + 0.03, yy, half, backZ + 0.03, yy, 0.022);
  for (let k = 0; k <= Math.round(length / 1.5); k++) {
    const x = -half + (length * k) / Math.round(length / 1.5);
    const p = W(x, 0, backZ + 0.03);
    b.cyl('metal', p[0], (topY + yTop) / 2, p[2], 0.02, yTop - topY, alu, 0, 0, 0, 8);
  }
  for (const s of [-1, 1]) {
    const x = s * (half + 0.02);
    rail(x, FRONT - 0.1, F0 + 1.0, x, backZ + 0.03, yTop, 0.022);
    rail(x, FRONT - 0.1, F0 + 0.5, x, backZ + 0.03, topY + 0.95, 0.016);
    for (let r = 0; r <= ROWS; r++) {
      const zz = Math.max(backZ + 0.03, FRONT - 0.1 - DEPTH * r);
      const y0 = F0 + RISE * Math.min(r, ROWS - 1);
      const p = W(x, 0, zz);
      const y1 = F0 + 1.0 + ((yTop - F0 - 1.0) * (FRONT - 0.1 - zz)) / (FRONT - 0.1 - backZ - 0.03);
      b.cyl('metal', p[0], (y0 + y1) / 2, p[2], 0.02, y1 - y0, alu, 0, 0, 0, 8);
    }
  }
  // corrimão da escada
  rail(aisle - AISLE / 2 + 0.05, FRONT, F0 + 0.95, aisle - AISLE / 2 + 0.05, backZ + 0.2, topY + 0.95, 0.02);
  // degrau de entrada e faixa de publicidade à frente (lona esticada no espelho da 1.ª fila)
  const e = W(aisle, 0, FRONT + 0.25);
  b.box('metal', e[0], F0 / 2 - 0.02, e[2], AISLE, 0.04, 0.4, ry, '#b4b9be');
  const [txt, bg, fg] = ad;
  const fb = W(0, 0, FRONT + 0.01);
  b.box('fabric', fb[0], F0 / 2 + 0.02, fb[2], length - 0.1, F0 - 0.04, 0.01, ry, bg, undefined, false);
  const X: V3 = [Math.cos(ry), 0, -Math.sin(ry)];
  const Z: V3 = [Math.sin(ry), 0, Math.cos(ry)];
  // uma faixa de cada lado da escada (ou uma só, ao lado da escada da ponta)
  const halves = length > 9 ? [-(half + AISLE / 2) / 2, (half + AISLE / 2) / 2] : [(aisle + AISLE / 2 + half) / 2];
  const span = length > 9 ? half - AISLE / 2 : half - aisle - AISLE / 2;
  for (const cx of halves) {
    const sp = W(cx, 0, FRONT + 0.025);
    signs.add(txt, { bg, fg }, [sp[0], F0 / 2 + 0.02, sp[2]], X, Z, Math.min(span - 0.4, 5), F0 - 0.08);
  }
  // alguns de pé ao lado e à frente (encostados à guarda lateral)
  for (const s of [-1, 1]) {
    const n = Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      crowd.push({ pos: W(s * (half + 0.6 + rnd() * 1.2), 0, FRONT - 0.3 - rnd() * 1.5), rot: ry + s * 0.3 + (rnd() - 0.5) * 0.5, pose: 'stand', kid: rnd() < 0.15 });
    }
  }
}

/** guarda de tubo: prumos de 1,5 em 1,5 m, corrimão e travessa */
function railing(b: FacBuilder, W: (lx: number, y: number, lz: number) => V3, ry: number, x0: number, x1: number, y0: number, z: number, h: number): void {
  const n = Math.max(1, Math.round((x1 - x0) / 1.5));
  for (let i = 0; i <= n; i++) {
    const p = W(x0 + ((x1 - x0) * i) / n, 0, z);
    b.cyl('metal', p[0], y0 + h / 2, p[2], 0.022, h, '#c3c7cc', 0, 0, 0, 8);
  }
  for (const yy of [y0 + h, y0 + h * 0.5]) {
    const p = W((x0 + x1) / 2, 0, z);
    b.cyl('metal', p[0], yy, p[2], yy === y0 + h ? 0.025 : 0.016, x1 - x0, '#c3c7cc', 0, ry, Math.PI / 2, 8);
  }
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, ms: THREE.Matrix4[], cs: THREE.Color[]): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, ms.length));
  ms.forEach((x, i) => {
    m.setMatrixAt(i, x);
    m.setColorAt(i, cs[i]);
  });
  m.count = ms.length;
  m.castShadow = true;
  m.receiveShadow = true;
  m.computeBoundingSphere();
  return m;
}

let seatG: THREE.BufferGeometry | null = null;
/** cadeira de plástico moldada: assento e costas arredondados, presa ao degrau */
function seatGeo(): THREE.BufferGeometry {
  if (seatG) return seatG;
  const pan = new RoundedBoxGeometry(0.44, 0.06, 0.38, 2, 0.025);
  pan.translate(0, 0.4, 0.04);
  const back = new RoundedBoxGeometry(0.44, 0.36, 0.05, 2, 0.022);
  back.rotateX(-0.18);
  back.translate(0, 0.62, -0.17);
  const leg = new THREE.BoxGeometry(0.3, 0.36, 0.06);
  leg.translate(0, 0.19, -0.05);
  seatG = mergeGeometries([pan, back, leg.toNonIndexed()].map((g) => { g.deleteAttribute('uv'); return g; }))!;
  return seatG;
}

let plastic: THREE.MeshStandardMaterial | null = null;
const plasticMat = () => (plastic ??= new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0 }));
