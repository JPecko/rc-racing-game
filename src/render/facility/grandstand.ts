import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { type Frame, toWorld } from '../layout';
import type { FacBuilder, V3 } from './builder';
import type { SignAtlas } from './signs';

/**
 * Bancada de espetadores de um kartódromo: bancadas de betão em degraus com
 * cadeiras de plástico individuais (instanciadas), escadas de acesso com
 * corrimão, muro e guarda à frente, paredes laterais, parede de trás em chapa,
 * pórticos de aço com consolas que seguram a cobertura de chapa inclinada para
 * trás (caleira e tubos de queda), testeira com publicidade, projetores e
 * colunas de som. Alguns espetadores sentados e encostados à guarda.
 * O +Z local aponta para a pista; a frente da bancada fica em z = +2,2.
 */
export function buildGrandstandFac(b: FacBuilder, signs: SignAtlas, f: Frame, length: number, rnd: () => number, trackName: string): THREE.Object3D[] {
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
  const people: { m: THREE.Matrix4; shirt: THREE.Color; skin: THREE.Color; legs: THREE.Color; standing: boolean }[] = [];
  const palette = ['#1d4f91', '#1d4f91', '#1d4f91', '#c8302a'];
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry);
  const one = new THREE.Vector3(1, 1, 1);
  const SHIRTS = ['#1d4f91', '#c8302a', '#2f2f2f', '#e5c21e', '#3c8a3c', '#e8e8e8', '#7a2a8c', '#e86a1c', '#8a9aa8', '#f0f0ea', '#1f1f22'];
  const SKIN = ['#e0b08c', '#d29b77', '#b47a52', '#8a5a3a', '#f0c8a8'];
  const LEGS = ['#2c3a55', '#1f2430', '#6b6250', '#3d4a5c', '#cfc8b8', '#20242a'];
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  // lugares ocupados em grupos (famílias, equipas), mais à frente e ao centro
  for (let r = 0; r < ROWS; r++) {
    const y = BASE + RISE * r;
    const z = FRONT - DEPTH * r - DEPTH * 0.42;
    let group = 0;
    for (let x = -half + 0.45; x < half - 0.3; x += 0.5) {
      if (inAisle(x)) continue;
      const p = W(x, y, z);
      seatMats.push(new THREE.Matrix4().compose(new THREE.Vector3(...p), q, one));
      seatCols.push(new THREE.Color(r === ROWS - 1 && Math.abs(x) < 2 ? '#e8e8e8' : palette[Math.floor((x + half) / 3 + r) % palette.length]));
      if (group <= 0 && rnd() < 0.09 * (1.3 - r / ROWS) * (1.2 - Math.abs(x) / half * 0.5)) group = 1 + Math.floor(rnd() * 4);
      if (group > 0) {
        group--;
        const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry + (rnd() - 0.5) * 0.4), one);
        people.push({ m, shirt: new THREE.Color(pick(SHIRTS)), skin: new THREE.Color(pick(SKIN)), legs: new THREE.Color(pick(LEGS)), standing: false });
      }
    }
  }
  // alguns de pé, encostados à guarda (no chão, à frente da bancada)
  for (let x = -half + 1; x < half - 1; x += 1.6) {
    if (rnd() > 0.25) continue;
    const p = W(x + (rnd() - 0.5) * 0.6, 0, FRONT + 0.55);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry + (rnd() - 0.5) * 0.8), one);
    people.push({ m, shirt: new THREE.Color(pick(SHIRTS)), skin: new THREE.Color(pick(SKIN)), legs: new THREE.Color(pick(LEGS)), standing: true });
  }
  const out: THREE.Object3D[] = [];
  out.push(instanced(seatGeo(), plasticMat(), seatMats, seatCols));
  const sitting = people.filter((p) => !p.standing);
  const standing = people.filter((p) => p.standing);
  for (const [list, pose] of [[sitting, 'sit'], [standing, 'stand']] as const) {
    if (!list.length) continue;
    const g = personGeo(pose);
    out.push(instanced(g.torso, clothMat(), list.map((p) => p.m), list.map((p) => p.shirt)));
    out.push(instanced(g.head, skinMat(), list.map((p) => p.m), list.map((p) => p.skin)));
    out.push(instanced(g.legs, clothMat(), list.map((p) => p.m), list.map((p) => p.legs)));
  }
  return out;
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

const pg: Record<string, { torso: THREE.BufferGeometry; head: THREE.BufferGeometry; legs: THREE.BufferGeometry }> = {};
/** pessoa simples (sentada na cadeira ou de pé): tronco com braços, cabeça, pernas */
function personGeo(pose: 'sit' | 'stand') {
  if (pg[pose]) return pg[pose];
  const parts = (list: THREE.BufferGeometry[]) => mergeGeometries(list.map((g) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; }))!;
  const sit = pose === 'sit';
  const hip = sit ? 0.46 : 0.92;
  const torso = new RoundedBoxGeometry(0.36, 0.52, 0.22, 2, 0.08);
  torso.translate(0, hip + 0.28, sit ? -0.06 : 0);
  if (sit) torso.rotateX(0);
  const armL = new RoundedBoxGeometry(0.1, 0.42, 0.11, 1, 0.04);
  const armR = armL.clone();
  if (sit) {
    armL.rotateX(-0.9);
    armR.rotateX(-0.9);
    armL.translate(-0.22, hip + 0.3, 0.06);
    armR.translate(0.22, hip + 0.3, 0.06);
  } else {
    // de pé, braços apoiados na guarda à frente
    armL.rotateX(-1.1);
    armR.rotateX(-1.1);
    armL.translate(-0.22, hip + 0.38, 0.14);
    armR.translate(0.22, hip + 0.38, 0.14);
  }
  const head = new THREE.SphereGeometry(0.105, 12, 10);
  head.scale(1, 1.15, 1.05);
  head.translate(0, hip + 0.72, sit ? -0.04 : 0.02);
  const neck = new THREE.CylinderGeometry(0.05, 0.055, 0.1, 8);
  neck.translate(0, hip + 0.58, sit ? -0.05 : 0);
  const legs: THREE.BufferGeometry[] = [];
  for (const s of [-0.1, 0.1]) {
    if (sit) {
      const thigh = new RoundedBoxGeometry(0.15, 0.15, 0.46, 1, 0.05);
      thigh.translate(s, hip, 0.17);
      const shin = new RoundedBoxGeometry(0.12, 0.46, 0.13, 1, 0.04);
      shin.translate(s, hip - 0.23, 0.38);
      const shoe = new THREE.BoxGeometry(0.11, 0.08, 0.24);
      shoe.translate(s, 0.04 - 0.0, 0.43);
      legs.push(thigh, shin, shoe);
    } else {
      const leg = new RoundedBoxGeometry(0.14, 0.9, 0.15, 1, 0.05);
      leg.translate(s, 0.47, 0);
      const shoe = new THREE.BoxGeometry(0.11, 0.08, 0.26);
      shoe.translate(s, 0.04, 0.05);
      legs.push(leg, shoe);
    }
  }
  pg[pose] = { torso: parts([torso, armL, armR]), head: parts([head, neck]), legs: parts(legs) };
  return pg[pose];
}

let plastic: THREE.MeshStandardMaterial | null = null;
let cloth: THREE.MeshStandardMaterial | null = null;
let skin: THREE.MeshStandardMaterial | null = null;
const plasticMat = () => (plastic ??= new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0 }));
const clothMat = () => (cloth ??= new THREE.MeshStandardMaterial({ roughness: 0.92 }));
const skinMat = () => (skin ??= new THREE.MeshStandardMaterial({ roughness: 0.6 }));
