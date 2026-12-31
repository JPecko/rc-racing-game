import * as THREE from 'three';
import type { BuildingKind } from '../../track/track';
import { inPolygon } from '../layout';
import { FacBuilder, type V3 } from './builder';
import type { FacMat } from './materials';
import type { SignAtlas, SignStyle } from './signs';

/**
 * Edifícios do recinto a partir da planta (OSM / satélite): fachadas com vãos a
 * sério (ombreiras, peitoris, caixilhos, vidro, portas, estores de enrolar),
 * soco, platibanda com rufo ou telhado de chapa / telha com beirado, caleiras e
 * tubos de queda, máquinas de ar condicionado, quadros elétricos, candeeiros,
 * placas, passeio à volta. O tipo (`kind`) decide a arquitetura: boxes com
 * portas de enrolar viradas para a pista, secretariado, torre de direção de
 * prova envidraçada com varanda, pavilhão de chapa, bar redondo envidraçado,
 * casas de campo com telhado de quatro águas.
 */
export interface FacBuilding {
  pts: [number, number][];
  height: number;
  roof: string;
  wall: string;
  kind: BuildingKind;
  /** torre de controlo na ponta mais perto da meta (boxes) */
  tower?: boolean;
  name?: string;
}

/** box aberta: o interior visível (para os adereços: kart no cavalete, bancada de trabalho) */
export interface GarageSpot {
  x: number;
  z: number;
  /** rotação em Y: o +Z local aponta para fora da box */
  rot: number;
  w: number;
  depth: number;
}

export interface BuildCtx {
  b: FacBuilder;
  signs: SignAtlas;
  /** distância (m) à borda exterior da pista (barreiras); negativa dentro */
  edgeDist: (x: number, z: number) => number;
  /** ponto da linha de meta */
  start: [number, number];
  trackName: string;
  rnd: () => number;
  garages: GarageSpot[];
  /** portas de entrada (para candeeiros, caixotes, bancos à porta): ponto na fachada e normal */
  doors: { x: number; z: number; nx: number; nz: number; main: boolean; kind: BuildingKind }[];
  boxCount: { n: number };
}

interface Opening {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  kind: 'window' | 'door' | 'glassdoor' | 'shutter' | 'gdoor' | 'glazing' | 'vent' | 'high';
  /** box aberta (só portas de enrolar) */
  open?: boolean;
  /** número da box */
  num?: number;
}

interface Style {
  wallMat: FacMat;
  plinth: number;
  plinthMat: FacMat;
  plinthColor: string;
  /** parte de baixo da parede noutro material (pavilhões: bloco até 1,5 m) */
  lower?: { top: number; mat: FacMat; color: string };
  frame: string;
  roof: 'flat' | 'gable' | 'hip' | 'slab';
  pitch: number;
  floorH: number;
}

const STYLES: Record<BuildingKind, Style> = {
  boxes: { wallMat: 'render', plinth: 0.45, plinthMat: 'block', plinthColor: '#9a968e', frame: '#d8d8d4', roof: 'gable', pitch: 8, floorH: 3.4 },
  office: { wallMat: 'render', plinth: 0.5, plinthMat: 'concrete', plinthColor: '#8f8b84', frame: '#3b3f44', roof: 'flat', pitch: 0, floorH: 3.2 },
  control: { wallMat: 'render', plinth: 0.5, plinthMat: 'concrete', plinthColor: '#8f8b84', frame: '#2d3135', roof: 'flat', pitch: 0, floorH: 3.2 },
  tower: { wallMat: 'render', plinth: 0.5, plinthMat: 'concrete', plinthColor: '#8f8b84', frame: '#2d3135', roof: 'slab', pitch: 0, floorH: 3.0 },
  restaurant: { wallMat: 'render', plinth: 0.3, plinthMat: 'concrete', plinthColor: '#8f8b84', frame: '#2d3135', roof: 'flat', pitch: 0, floorH: 3.3 },
  pavilion: { wallMat: 'cladding', plinth: 0.2, plinthMat: 'concrete', plinthColor: '#8f8b84', lower: { top: 1.6, mat: 'block', color: '#b9b5ac' }, frame: '#9da2a8', roof: 'gable', pitch: 10, floorH: 6 },
  shed: { wallMat: 'block', plinth: 0.2, plinthMat: 'concrete', plinthColor: '#8f8b84', frame: '#9da2a8', roof: 'gable', pitch: 9, floorH: 4 },
  canopy: { wallMat: 'render', plinth: 0, plinthMat: 'concrete', plinthColor: '#8f8b84', frame: '#9da2a8', roof: 'gable', pitch: 6, floorH: 4 },
  house: { wallMat: 'render', plinth: 0.6, plinthMat: 'concrete', plinthColor: '#a49c8c', frame: '#f2f0ea', roof: 'hip', pitch: 24, floorH: 2.9 },
};

const SIGN: SignStyle = { bg: '#1d3f73', fg: '#ffffff', accent: '#e3a21a' };
const BOX_SIGN: SignStyle = { bg: '#f2f1ec', fg: '#1b1b1b', accent: '#c8302a' };
const SHUTTER_COLORS = ['#d9d9d4', '#cfd2d6', '#d9d9d4', '#b9bec4', '#e2e0da'];

interface Edge {
  a: [number, number];
  b: [number, number];
  L: number;
  dx: number;
  dz: number;
  nx: number;
  nz: number;
  /** rotação em Y de uma caixa cujo x local siga a aresta */
  ry: number;
  role: 'front' | 'back' | 'side';
}

export function buildFacBuilding(bd: FacBuilding, ctx: BuildCtx): void {
  const pts = dedupe(bd.pts);
  if (pts.length < 3) return;
  const st = STYLES[bd.kind];
  const edges = edgesOf(pts);
  // frente: a aresta comprida mais perto da pista
  let front = -1;
  let bestD = Infinity;
  edges.forEach((e, i) => {
    if (e.L < 2.5) return;
    const mx = (e.a[0] + e.b[0]) / 2 + e.nx * 3;
    const mz = (e.a[1] + e.b[1]) / 2 + e.nz * 3;
    const d = ctx.edgeDist(mx, mz) - Math.min(e.L, 30) * 0.15;
    if (d < bestD) {
      bestD = d;
      front = i;
    }
  });
  const fe = edges[front] ?? edges[0];
  for (const e of edges) {
    const dot = e.nx * fe.nx + e.nz * fe.nz;
    e.role = e === fe ? 'front' : dot < -0.7 ? 'back' : 'side';
  }
  const rect = isRect(pts);
  const roof: Style['roof'] = bd.kind === 'canopy' ? 'gable' : !rect && st.roof !== 'slab' ? 'flat' : st.roof;

  if (bd.kind === 'canopy') {
    buildCanopy(bd, pts, ctx);
    return;
  }

  // altura das paredes (platibanda incluída) e dos beirados
  const r = rect ? rectFrame(pts) : null;
  const rise = r && (roof === 'gable' || roof === 'hip') ? (Math.min(r.La, r.Ls) / 2) * Math.tan((st.pitch * Math.PI) / 180) : 0;
  const wallTop = roof === 'flat' ? bd.height : roof === 'slab' ? bd.height - 0.35 : Math.max(2.9, bd.height - rise * 0.6);
  const usable = roof === 'flat' ? wallTop - 0.8 : wallTop;
  const floors = Math.max(1, Math.floor((usable + 0.4) / st.floorH));

  const shade = (y: number) => {
    const g = 0.72 + 0.28 * smooth(0, 1.2, y);
    const eave = roof === 'flat' ? 1 : 1 - 0.28 * smooth(wallTop - 1.2, wallTop, y);
    return g * eave;
  };
  const wallCol = new THREE.Color(bd.wall);
  const shutterCol = SHUTTER_COLORS[Math.floor(ctx.rnd() * SHUTTER_COLORS.length)];

  for (const e of edges) {
    const ops = layoutOpenings(bd, st, e, wallTop, usable, floors, ctx);
    facade(ctx, e, ops, wallTop, st, wallCol, shade, shutterCol, pts, bd);
  }
  // empenas (os topos acima das paredes, nos telhados de duas águas)
  if (r && roof === 'gable') gableRoof(ctx, r, wallTop, st, bd, wallCol);
  else if (r && roof === 'hip') hipRoof(ctx, r, wallTop, st, bd);
  else if (roof === 'slab') slabRoof(ctx, pts, edges, wallTop, bd);
  else flatRoof(ctx, pts, edges, wallTop, bd, floors);

  wallServices(ctx, bd, edges, wallTop, roof);
  apron(ctx, pts, edges, bd);

  if (bd.tower && r) {
    // torre de controlo na ponta mais perto da meta: quadrada, 4,5 m acima do telhado
    const side = Math.min(r.Ls, 6);
    const endSign = (r.cx + r.ax * r.La * 0.5 - ctx.start[0]) ** 2 + (r.cz + r.az * r.La * 0.5 - ctx.start[1]) ** 2 <
      (r.cx - r.ax * r.La * 0.5 - ctx.start[0]) ** 2 + (r.cz - r.az * r.La * 0.5 - ctx.start[1]) ** 2 ? 1 : -1;
    const tc = [r.cx + r.ax * (r.La / 2 - side / 2 - 0.4) * endSign, r.cz + r.az * (r.La / 2 - side / 2 - 0.4) * endSign];
    const hs = side / 2 + 0.25;
    const sq: [number, number][] = [
      [tc[0] + r.ax * hs + r.sx * hs, tc[1] + r.az * hs + r.sz * hs],
      [tc[0] - r.ax * hs + r.sx * hs, tc[1] - r.az * hs + r.sz * hs],
      [tc[0] - r.ax * hs - r.sx * hs, tc[1] - r.az * hs - r.sz * hs],
      [tc[0] + r.ax * hs - r.sx * hs, tc[1] + r.az * hs - r.sz * hs],
    ];
    buildFacBuilding({ pts: sq, height: bd.height + 4.8, roof: '#d0d0cc', wall: bd.wall, kind: 'tower', name: 'DIREÇÃO DE PROVA' }, ctx);
  }
}

// ---------------------------------------------------------------------------
// vãos

function layoutOpenings(bd: FacBuilding, st: Style, e: Edge, wallTop: number, usable: number, floors: number, ctx: BuildCtx): Opening[] {
  const ops: Opening[] = [];
  const L = e.L;
  if (L < 1.6) return ops;
  const rnd = ctx.rnd;
  const bays = (w: number, margin: number) => {
    const n = Math.floor((L - 2 * margin) / w);
    const c: number[] = [];
    for (let i = 0; i < n; i++) c.push(L / 2 + (i - (n - 1) / 2) * w);
    return c;
  };
  const windowRow = (y0: number, y1: number, w: number, bay: number, skip?: (u: number) => boolean) => {
    for (const u of bays(bay, 0.7)) if (!skip?.(u)) ops.push({ u0: u - w / 2, u1: u + w / 2, v0: y0, v1: y1, kind: 'window' });
  };
  const fl = (k: number) => k * st.floorH;
  switch (bd.kind) {
    case 'boxes': {
      if (e.role === 'front') {
        for (const u of bays(4.2, 0.6)) {
          ctx.boxCount.n++;
          ops.push({ u0: u - 1.6, u1: u + 1.6, v0: 0, v1: Math.min(3.0, wallTop - 0.6), kind: 'shutter', open: rnd() < 0.45, num: ctx.boxCount.n });
        }
      } else if (e.role === 'back') {
        const us = bays(4.2, 0.6);
        us.forEach((u, i) => {
          if (i % 3 === 1) ops.push({ u0: u - 0.45, u1: u + 0.45, v0: 0, v1: 2.15, kind: 'door' });
          else ops.push({ u0: u - 0.7, u1: u + 0.7, v0: Math.min(2.0, wallTop - 1.3), v1: Math.min(2.65, wallTop - 0.55), kind: 'high' });
        });
      } else if (L > 2.5) {
        ops.push({ u0: L / 2 - 0.45, u1: L / 2 + 0.45, v0: 0, v1: 2.15, kind: 'door' });
        if (L > 5) ops.push({ u0: L * 0.25 - 0.25, u1: L * 0.25 + 0.25, v0: wallTop - 1.1, v1: wallTop - 0.6, kind: 'vent' });
      }
      break;
    }
    case 'office':
    case 'control':
    case 'restaurant': {
      const isFront = e.role === 'front';
      const door = isFront && L > 4.5 ? L / 2 : e.role === 'back' && L > 6 ? L * 0.3 : -1;
      if (bd.kind === 'restaurant' && L > 2.2) {
        ops.push({ u0: 0.35, u1: L - 0.35, v0: 0.3, v1: Math.min(2.9, usable - 0.4), kind: 'glazing' });
        if (isFront) ops[ops.length - 1] = { u0: L / 2 - 1.0, u1: L / 2 + 1.0, v0: 0, v1: 2.4, kind: 'glassdoor' };
        break;
      }
      if (door > 0) {
        ops.push({ u0: door - (isFront ? 1.0 : 0.45), u1: door + (isFront ? 1.0 : 0.45), v0: 0, v1: isFront ? 2.5 : 2.15, kind: isFront ? 'glassdoor' : 'door' });
      }
      for (let k = 0; k < floors; k++) {
        const top = k === floors - 1;
        if (bd.kind === 'control' && top && isFront && L > 3) {
          ops.push({ u0: 0.45, u1: L - 0.45, v0: fl(k) + 0.35, v1: Math.min(fl(k) + 2.9, usable), kind: 'glazing' });
          continue;
        }
        const bay = isFront ? 2.8 : 3.6;
        const w = isFront ? 1.5 : 1.2;
        windowRow(fl(k) + 0.95, fl(k) + 2.3, w, bay, k === 0 && door > 0 ? (u) => Math.abs(u - door) < 1.8 : undefined);
      }
      break;
    }
    case 'tower': {
      // fuste: porta e janelas pequenas; o último piso envidraçado a toda a volta
      const top = usable - 3.0;
      if (e.role === 'front' || (e.role === 'side' && L > 3)) {
        if (e.role === 'front') ops.push({ u0: L / 2 - 0.45, u1: L / 2 + 0.45, v0: 0, v1: 2.15, kind: 'door' });
        for (let y = 3.2; y + 1.5 < top; y += 3.2) ops.push({ u0: L / 2 - 0.5, u1: L / 2 + 0.5, v0: y + 0.6, v1: y + 1.8, kind: 'window' });
      }
      ops.push({ u0: 0.3, u1: L - 0.3, v0: top + 0.4, v1: usable - 0.1, kind: 'glazing' });
      break;
    }
    case 'pavilion': {
      if (e.role === 'front') {
        const n = L > 16 ? 2 : 1;
        for (let i = 0; i < n; i++) {
          const u = L * ((i + 1) / (n + 1));
          ops.push({ u0: u - 2.3, u1: u + 2.3, v0: 0, v1: Math.min(4.2, wallTop - 0.8), kind: 'gdoor' });
        }
        ops.push({ u0: 0.9, u1: 1.85, v0: 0, v1: 2.15, kind: 'door' });
      }
      // janelas altas em banda (luz natural da oficina)
      const y0 = wallTop - 1.6;
      if (y0 > 4.4 || e.role !== 'front') windowRow(Math.max(2.2, y0), wallTop - 0.5, 2.2, 4.5);
      else windowRow(Math.max(2.2, y0), wallTop - 0.5, 2.2, 4.5, (u) => ops.some((o) => o.kind === 'gdoor' && u > o.u0 - 1.2 && u < o.u1 + 1.2));
      if (e.role === 'side' && L > 6) ops.push({ u0: L / 2 - 0.45, u1: L / 2 + 0.45, v0: 0, v1: 2.15, kind: 'door' });
      break;
    }
    case 'shed': {
      if (e.role === 'front' && L > 5) ops.push({ u0: L / 2 - 1.5, u1: L / 2 + 1.5, v0: 0, v1: Math.min(3, wallTop - 0.5), kind: 'shutter', open: false });
      else if (e.role === 'front') ops.push({ u0: L / 2 - 0.45, u1: L / 2 + 0.45, v0: 0, v1: 2.1, kind: 'door' });
      else if (L > 4) ops.push({ u0: L / 2 - 0.5, u1: L / 2 + 0.5, v0: wallTop - 1.2, v1: wallTop - 0.5, kind: 'high' });
      break;
    }
    case 'house': {
      const door = e.role === 'front' && L > 3 ? L / 2 : -1;
      if (door > 0) ops.push({ u0: door - 0.5, u1: door + 0.5, v0: 0, v1: 2.2, kind: 'door' });
      for (let k = 0; k < floors; k++) windowRow(fl(k) + 1.0, fl(k) + 2.2, 1.0, 3.4, k === 0 && door > 0 ? (u) => Math.abs(u - door) < 1.3 : undefined);
      break;
    }
    default:
      break;
  }
  return ops;
}

// ---------------------------------------------------------------------------
// fachada: grelha de painéis à volta dos vãos, ombreiras e o que está dentro

function facade(
  ctx: BuildCtx,
  e: Edge,
  ops: Opening[],
  wallTop: number,
  st: Style,
  wallCol: THREE.Color,
  shade: (y: number) => number,
  shutterCol: string,
  pts: [number, number][],
  bd: FacBuilding,
): void {
  const b = ctx.b;
  const P = (u: number, y: number, t: number): V3 => [e.a[0] + e.dx * u + e.nx * t, y, e.a[1] + e.dz * u + e.nz * t];
  const N: V3 = [e.nx, 0, e.nz];
  const U: V3 = [e.dx, 0, e.dz];
  const UP: V3 = [0, 1, 0];
  const O = P(0, 0, 0);
  const zones: { top: number; mat: FacMat; col: THREE.Color; t: number }[] = [];
  if (st.plinth > 0) zones.push({ top: st.plinth, mat: st.plinthMat, col: new THREE.Color(st.plinthColor), t: 0.035 });
  if (st.lower) zones.push({ top: st.lower.top, mat: st.lower.mat, col: new THREE.Color(st.lower.color).multiply(wallCol).multiplyScalar(1.1), t: 0 });
  zones.push({ top: wallTop, mat: st.wallMat, col: wallCol, t: 0 });

  const us = new Set<number>([0, e.L]);
  const vs = new Set<number>([0, Math.min(1.3, wallTop), wallTop]);
  for (const z of zones) vs.add(Math.min(z.top, wallTop));
  for (const o of ops) {
    us.add(o.u0);
    us.add(o.u1);
    vs.add(o.v0);
    vs.add(o.v1);
  }
  const U_ = [...us].filter((u) => u >= 0 && u <= e.L).sort((p, q) => p - q);
  const V_ = [...vs].filter((v) => v >= 0 && v <= wallTop).sort((p, q) => p - q);
  const inOp = (u: number, v: number) => ops.some((o) => u > o.u0 && u < o.u1 && v > o.v0 && v < o.v1);
  const sp = (y: number) => Math.max(0, 1 - y / 0.6);
  for (let j = 0; j + 1 < V_.length; j++) {
    const v0 = V_[j], v1 = V_[j + 1];
    if (v1 - v0 < 1e-4) continue;
    const vm = (v0 + v1) / 2;
    const zone = zones.find((z) => vm < z.top) ?? zones[zones.length - 1];
    for (let i = 0; i + 1 < U_.length; i++) {
      let u0 = U_[i], u1 = U_[i + 1];
      if (u1 - u0 < 1e-4) continue;
      if (inOp((u0 + u1) / 2, vm)) continue;
      // soco saliente: prolonga nas esquinas para fechar
      if (zone.t > 0) {
        if (i === 0) u0 -= zone.t;
        if (i + 2 === U_.length) u1 += zone.t;
      }
      const t = zone.t;
      b.face(zone.mat, P(u0, v0, t), P(u1, v0, t), P(u1, v1, t), P(u0, v1, t), N, zone.col, U, UP, O,
        [shade(v0), shade(v0), shade(v1), shade(v1)], [sp(v0), sp(v0), sp(v1), sp(v1)]);
      // remate de cima do soco
      if (t > 0 && Math.abs(v1 - zone.top) < 1e-4) {
        b.face(zone.mat, P(u0, v1, 0), P(u1, v1, 0), P(u1, v1, t), P(u0, v1, t), UP, zone.col, U, N, O, [0.8, 0.8, 1, 1]);
      }
    }
  }

  // vãos
  const frameCol = new THREE.Color(st.frame);
  for (const o of ops) {
    const depth = o.kind === 'glazing' ? 0.08 : o.kind === 'shutter' || o.kind === 'gdoor' ? 0.22 : o.kind === 'vent' ? 0.05 : 0.15;
    const w = o.u1 - o.u0;
    const h = o.v1 - o.v0;
    const revCol = o.v0 < st.plinth ? zones[0].col : wallCol;
    const revMat = o.v0 < st.plinth && o.kind !== 'window' ? st.wallMat : st.wallMat;
    // ombreiras: topo (escuro), lados, fundo (se não for porta)
    b.face(revMat, P(o.u0, o.v1, 0), P(o.u1, o.v1, 0), P(o.u1, o.v1, -depth), P(o.u0, o.v1, -depth), [0, -1, 0], revCol, U, N, O, [0.75, 0.75, 0.5, 0.5], undefined, false);
    b.face(revMat, P(o.u0, o.v0, 0), P(o.u0, o.v1, 0), P(o.u0, o.v1, -depth), P(o.u0, o.v0, -depth), U, revCol, N, UP, O, [0.85, 0.85, 0.6, 0.6], undefined, false);
    b.face(revMat, P(o.u1, o.v0, 0), P(o.u1, o.v1, 0), P(o.u1, o.v1, -depth), P(o.u1, o.v0, -depth), [-U[0], 0, -U[2]], revCol, N, UP, O, [0.85, 0.85, 0.6, 0.6], undefined, false);
    if (o.v0 > 0.01) b.face(revMat, P(o.u0, o.v0, 0), P(o.u1, o.v0, 0), P(o.u1, o.v0, -depth), P(o.u0, o.v0, -depth), UP, revCol, U, N, O, [0.9, 0.9, 0.75, 0.75], undefined, false);
    const mid = (o.u0 + o.u1) / 2;
    const back = -depth;
    switch (o.kind) {
      case 'window':
      case 'high': {
        glassPane(ctx, P, e, o.u0, o.u1, o.v0, o.v1, back, frameCol, w > 1.3, h > 1.7);
        // peitoril de pedra
        const [sx, , sz] = P(mid, 0, -0.03);
        b.box('concrete', sx, o.v0 - 0.025, sz, w + 0.14, 0.05, 0.2, e.ry, '#d2cdc2');
        if (bd.kind === 'house') {
          // moldura de cantaria à volta (casas de campo)
          for (const [uu, ww] of [[o.u0 - 0.07, 0.14], [o.u1 + 0.07, 0.14]] as const) {
            const [x, , z] = P(uu, 0, 0.012);
            b.box('concrete', x, (o.v0 + o.v1) / 2, z, ww, h, 0.025, e.ry, '#ddd8cc', undefined, false);
          }
          const [x, , z] = P(mid, 0, 0.012);
          b.box('concrete', x, o.v1 + 0.07, z, w + 0.28, 0.14, 0.025, e.ry, '#ddd8cc', undefined, false);
        }
        break;
      }
      case 'glazing': {
        glassPane(ctx, P, e, o.u0, o.u1, o.v0, o.v1, back, frameCol, false, false, 1.25);
        break;
      }
      case 'glassdoor': {
        glassPane(ctx, P, e, o.u0, o.u1, o.v0, o.v1, back, frameCol, true, true);
        // puxadores
        for (const du of [-0.12, 0.12]) {
          const [x, , z] = P(mid + du, 0, back + 0.06);
          b.box('metal', x, 1.05, z, 0.03, 0.5, 0.03, e.ry, '#c9ccd0');
        }
        const [x, , z] = P(mid, 0, 0);
        ctx.doors.push({ x, z, nx: e.nx, nz: e.nz, main: true, kind: bd.kind });
        // pala de betão por cima da entrada e a placa do edifício
        const [px, , pz] = P(mid, 0, 0.75);
        b.box('concrete', px, o.v1 + 0.45, pz, w + 1.6, 0.16, 1.5, e.ry, '#d8d4cb');
        b.box('metal', px, o.v1 + 0.45, pz, w + 1.64, 0.2, 1.54, e.ry, '#4a4f55', undefined, true);
        const name = bd.name ?? DEFAULT_NAMES[bd.kind];
        if (name) {
          const [sx, , sz] = P(mid, 0, 1.53);
          ctx.signs.add(name, { ...SIGN, sub: ctx.trackName.toUpperCase() }, [sx, o.v1 + 0.45, sz], U, N, Math.min(w + 1.5, 5), 0.2 * 1.0);
          const [tx, , tz] = P(mid, 0, 0.02);
          ctx.signs.add(name, { ...SIGN, sub: ctx.trackName.toUpperCase() }, [tx, Math.min(wallTop - 0.55, o.v1 + 1.3), tz], U, N, Math.min(w + 2, 4.2), 0.75);
        }
        break;
      }
      case 'door': {
        const [x, , z] = P(mid, 0, back + 0.02);
        b.box('paint', x, (o.v0 + o.v1) / 2, z, w - 0.02, h - 0.01, 0.05, e.ry, bd.kind === 'house' ? '#6b4a2e' : '#5d636b');
        const [hx, , hz] = P(o.u1 - 0.12, 0, back + 0.06);
        b.box('metal', hx, 1.02, hz, 0.12, 0.025, 0.04, e.ry, '#c9ccd0');
        // aro
        for (const uu of [o.u0 + 0.025, o.u1 - 0.025]) {
          const [fx, , fz] = P(uu, 0, back + 0.03);
          b.box('metal', fx, (o.v0 + o.v1) / 2, fz, 0.05, h, 0.06, e.ry, frameCol);
        }
        const [tx, , tz] = P(mid, 0, back + 0.03);
        b.box('metal', tx, o.v1 - 0.025, tz, w, 0.05, 0.06, e.ry, frameCol);
        const [dx, , dz] = P(mid, 0, 0);
        ctx.doors.push({ x: dx, z: dz, nx: e.nx, nz: e.nz, main: false, kind: bd.kind });
        // candeeiro por cima da porta
        const [lx, , lz] = P(mid, 0, 0.1);
        b.box('paint', lx, o.v1 + 0.35, lz, 0.28, 0.16, 0.2, e.ry, '#2b2e33');
        b.box('glass', lx, o.v1 + 0.26, lz + 0, 0.24, 0.02, 0.16, e.ry, '#e8e4d4', undefined, false);
        break;
      }
      case 'shutter':
      case 'gdoor': {
        const open = !!o.open;
        const top = open ? o.v1 - 0.45 : o.v0;
        const col = o.kind === 'gdoor' ? '#c3c7cc' : shutterCol;
        b.face('shutter', P(o.u0, top, back), P(o.u1, top, back), P(o.u1, o.v1, back), P(o.u0, o.v1, back), N, col, U, UP, O,
          [0.85, 0.85, 0.7, 0.7], [0.5, 0.5, 0, 0]);
        // calhas laterais e barra de baixo
        for (const uu of [o.u0 + 0.035, o.u1 - 0.035]) {
          const [x, , z] = P(uu, 0, back + 0.04);
          b.box('metal', x, (o.v0 + o.v1) / 2, z, 0.07, h, 0.08, e.ry, '#8d939b');
        }
        const [bx, , bz] = P(mid, 0, back + 0.03);
        b.box('metal', bx, top + 0.03, bz, w - 0.08, 0.06, 0.06, e.ry, '#7b8087');
        if (open) garageInterior(ctx, e, P, o, back, pts);
        if (o.num != null) {
          const [sx, , sz] = P(mid, 0, 0.012);
          ctx.signs.add(`BOX ${o.num}`, BOX_SIGN, [sx, Math.min(o.v1 + 0.32, wallTop - 0.2), sz], U, N, 1.0, 0.3);
          // candeeiro de parede no pilar entre boxes
          const [lx, , lz] = P(o.u1 + 0.3, 0, 0.12);
          if (o.u1 + 0.3 < e.L - 0.2) {
            b.box('paint', lx, o.v1 + 0.3, lz, 0.32, 0.12, 0.22, e.ry, '#2b2e33');
            b.box('glass', lx, o.v1 + 0.235, lz, 0.28, 0.02, 0.18, e.ry, '#efe9d6', undefined, false);
          }
        }
        break;
      }
      case 'vent': {
        // grelha de ventilação: lâminas
        for (let y = o.v0 + 0.05; y < o.v1 - 0.02; y += 0.07) {
          const [x, , z] = P(mid, 0, back + 0.02);
          b.boxR('metal', x, y, z, w - 0.02, 0.012, 0.06, 0.6, e.ry, 0, '#8d939b', false);
        }
        b.face('rubber', P(o.u0, o.v0, back), P(o.u1, o.v0, back), P(o.u1, o.v1, back), P(o.u0, o.v1, back), N, '#1c1d1f', U, UP, O);
        break;
      }
    }
  }
}

const DEFAULT_NAMES: Partial<Record<BuildingKind, string>> = {
  office: 'SECRETARIADO',
  control: 'DIREÇÃO DE PROVA',
  restaurant: 'BAR · RESTAURANTE',
};

/** vidro com caixilho (perfil de alumínio), montante a meio e travessa, ou montantes de `grid` em `grid` m */
function glassPane(
  ctx: BuildCtx,
  P: (u: number, y: number, t: number) => V3,
  e: Edge,
  u0: number, u1: number, v0: number, v1: number,
  back: number,
  frame: THREE.Color,
  mullion: boolean,
  transom: boolean,
  grid = 0,
): void {
  const b = ctx.b;
  const N: V3 = [e.nx, 0, e.nz];
  const U: V3 = [e.dx, 0, e.dz];
  // cada vidro com um tom ligeiramente diferente (estores, cortinas, reflexo)
  const r = ctx.rnd();
  const glass = new THREE.Color(r < 0.25 ? '#6f7a80' : r < 0.4 ? '#8b8a80' : '#4b5a63').multiplyScalar(0.9 + ctx.rnd() * 0.2);
  b.face('glass', P(u0, v0, back), P(u1, v0, back), P(u1, v1, back), P(u0, v1, back), N, glass, U, [0, 1, 0], P(0, 0, 0), undefined, undefined, false);
  const fw = 0.06;
  const fd = 0.07;
  const t = back + fd / 2 - 0.01;
  const w = u1 - u0;
  const h = v1 - v0;
  const bar = (u: number, y: number, bw: number, bh: number) => {
    const [x, , z] = P(u, 0, t);
    b.box('metal', x, y, z, bw, bh, fd, e.ry, frame, undefined, false);
  };
  bar(u0 + fw / 2, (v0 + v1) / 2, fw, h);
  bar(u1 - fw / 2, (v0 + v1) / 2, fw, h);
  bar((u0 + u1) / 2, v0 + fw / 2, w, fw);
  bar((u0 + u1) / 2, v1 - fw / 2, w, fw);
  if (grid > 0) {
    const n = Math.max(1, Math.round(w / grid));
    for (let i = 1; i < n; i++) bar(u0 + (w * i) / n, (v0 + v1) / 2, 0.07, h);
    if (h > 2.2) bar((u0 + u1) / 2, v0 + h * 0.36, w, 0.06);
  } else {
    if (mullion) bar((u0 + u1) / 2, (v0 + v1) / 2, 0.05, h);
    if (transom) bar((u0 + u1) / 2, v0 + h * 0.8, w, 0.05);
  }
}

/** interior de uma box aberta: chão, paredes e teto escuros (só a luz do dia que entra pela porta) */
function garageInterior(ctx: BuildCtx, e: Edge, P: (u: number, y: number, t: number) => V3, o: Opening, back: number, pts: [number, number][]): void {
  const b = ctx.b;
  // fundo: até onde a planta deixa (máx. 7 m)
  let depth = 1;
  for (let d = 1; d < 7.5; d += 0.5) {
    const [x, , z] = P((o.u0 + o.u1) / 2, 0, -d);
    if (!inPolygon(x, z, pts)) break;
    depth = d;
  }
  depth = Math.max(2, depth - 0.25);
  const h = o.v1 + 0.3;
  const U: V3 = [e.dx, 0, e.dz];
  const N: V3 = [e.nx, 0, e.nz];
  const UP: V3 = [0, 1, 0];
  const O = P(0, 0, 0);
  const wall = '#cfcbc2';
  const u0 = o.u0 - 0.02, u1 = o.u1 + 0.02;
  // chão de betão (mais claro à entrada), fundo, lados, teto
  b.face('concrete', P(u0, 0.01, back), P(u1, 0.01, back), P(u1, 0.01, -depth), P(u0, 0.01, -depth), UP, '#a9a59c', U, N, O, [0.85, 0.85, 0.32, 0.32], undefined, false);
  b.face('render', P(u0, 0, -depth), P(u1, 0, -depth), P(u1, h, -depth), P(u0, h, -depth), N, wall, U, UP, O, [0.22, 0.22, 0.18, 0.18], undefined, false);
  b.face('render', P(u0, 0, back), P(u0, h, back), P(u0, h, -depth), P(u0, 0, -depth), U, wall, N, UP, O, [0.5, 0.4, 0.2, 0.22], undefined, false);
  b.face('render', P(u1, 0, back), P(u1, h, back), P(u1, h, -depth), P(u1, 0, -depth), [-U[0], 0, -U[2]], wall, N, UP, O, [0.5, 0.4, 0.2, 0.22], undefined, false);
  b.face('render', P(u0, h, back), P(u1, h, back), P(u1, h, -depth), P(u0, h, -depth), [0, -1, 0], wall, U, N, O, [0.35, 0.35, 0.15, 0.15], undefined, false);
  // banda de cima do vão (por cima do estore enrolado)
  b.face('render', P(u0, o.v1 - 0.45, back - 0.01), P(u1, o.v1 - 0.45, back - 0.01), P(u1, h, back - 0.01), P(u0, h, back - 0.01), [-N[0], 0, -N[2]], wall, U, UP, O, [0.3, 0.3, 0.3, 0.3], undefined, false);
  const [x, , z] = P((o.u0 + o.u1) / 2, 0, back - 0.3);
  ctx.garages.push({ x, z, rot: Math.atan2(e.nx, e.nz), w: o.u1 - o.u0, depth: depth + back - 0.3 });
  // fluorescente no teto
  const [lx, , lz] = P((o.u0 + o.u1) / 2, 0, -depth / 2);
  b.box('glass', lx, h - 0.04, lz, 1.2, 0.04, 0.12, e.ry, '#f4f2ea', undefined, false);
}

// ---------------------------------------------------------------------------
// coberturas

function flatRoof(ctx: BuildCtx, pts: [number, number][], edges: Edge[], wallTop: number, bd: FacBuilding, floors: number): void {
  const b = ctx.b;
  const inner = offsetPoly(pts, -0.22);
  const roofY = wallTop - 0.75;
  // laje com godo
  const shape = new THREE.Shape(inner.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  b.geo('membrane', g, [1, 1, 1], new THREE.Matrix4().makeTranslation(0, roofY, 0), '#a8a49b', undefined, false);
  g.dispose();
  const UP: V3 = [0, 1, 0];
  const n = pts.length;
  const wallCol = new THREE.Color(bd.wall);
  for (let i = 0; i < n; i++) {
    const e = edges[i];
    const a = pts[i], c = pts[(i + 1) % n];
    const ia = inner[i], ic = inner[(i + 1) % n];
    const U: V3 = [e.dx, 0, e.dz];
    // face de dentro da platibanda (com sombra junto à laje)
    b.face('render', [ia[0], roofY, ia[1]], [ic[0], roofY, ic[1]], [ic[0], wallTop, ic[1]], [ia[0], wallTop, ia[1]], [-e.nx, 0, -e.nz], wallCol, U, UP, [a[0], 0, a[1]], [0.55, 0.55, 0.95, 0.95]);
    // rufo de chapa por cima (sai 3 cm para fora) e aba exterior
    const oa: [number, number] = [a[0] + e.nx * 0.04, a[1] + e.nz * 0.04];
    const oc: [number, number] = [c[0] + e.nx * 0.04, c[1] + e.nz * 0.04];
    const ia2: [number, number] = [ia[0] - e.nx * 0.03, ia[1] - e.nz * 0.03];
    const ic2: [number, number] = [ic[0] - e.nx * 0.03, ic[1] - e.nz * 0.03];
    b.face('metal', [ia2[0], wallTop + 0.03, ia2[1]], [ic2[0], wallTop + 0.03, ic2[1]], [oc[0], wallTop + 0.03, oc[1]], [oa[0], wallTop + 0.03, oa[1]], UP, '#a8adb3', U, [e.nx, 0, e.nz], [a[0], 0, a[1]]);
    b.face('metal', [oa[0], wallTop - 0.1, oa[1]], [oc[0], wallTop - 0.1, oc[1]], [oc[0], wallTop + 0.03, oc[1]], [oa[0], wallTop + 0.03, oa[1]], [e.nx, 0, e.nz], '#a8adb3', U, UP, [a[0], 0, a[1]]);
  }
  // equipamento na cobertura: máquinas de AVAC, chaminés de ventilação, antena
  const area = Math.abs(polyArea(inner));
  const nHvac = Math.min(5, Math.floor(area / 70) + (bd.kind === 'restaurant' ? 1 : 0));
  const [x0, z0, x1, z1] = bbox(inner);
  let placed = 0;
  for (let k = 0; k < 40 && placed < nHvac; k++) {
    const x = x0 + ctx.rnd() * (x1 - x0);
    const z = z0 + ctx.rnd() * (z1 - z0);
    const ry = edges[0].ry + (ctx.rnd() < 0.5 ? 0 : Math.PI / 2);
    const ok = [[-1.2, -1], [1.2, -1], [1.2, 1], [-1.2, 1]].every(([dx, dz]) => inPolygon(x + dx, z + dz, inner));
    if (!ok) continue;
    placed++;
    hvacUnit(ctx, x, roofY, z, ry);
  }
  for (let k = 0; k < 3; k++) {
    const x = x0 + ctx.rnd() * (x1 - x0);
    const z = z0 + ctx.rnd() * (z1 - z0);
    if (!inPolygon(x, z, offsetPoly(inner, -0.4))) continue;
    b.cyl('metal', x, roofY + 0.45, z, 0.08, 0.9, '#b3b7bc');
    b.cyl('metal', x, roofY + 0.93, z, 0.13, 0.06, '#9da2a8');
  }
  void floors;
}

function slabRoof(ctx: BuildCtx, pts: [number, number][], edges: Edge[], wallTop: number, bd: FacBuilding): void {
  // laje em consola (torre): sai 0,7 m e faz sombra ao vidro
  const b = ctx.b;
  const outer = offsetPoly(pts, 0.7);
  const shape = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, -z)));
  const top = new THREE.ShapeGeometry(shape);
  top.rotateX(-Math.PI / 2);
  b.geo('membrane', top, [1, 1, 1], new THREE.Matrix4().makeTranslation(0, wallTop + 0.35, 0), '#a8a49b');
  const bottom = new THREE.ShapeGeometry(shape);
  bottom.rotateX(Math.PI / 2);
  b.geo('render', bottom, [1, 1, 1], new THREE.Matrix4().makeTranslation(0, wallTop, 0), new THREE.Color(bd.wall).multiplyScalar(0.7));
  top.dispose();
  bottom.dispose();
  const n = outer.length;
  for (let i = 0; i < n; i++) {
    const e = edges[i];
    const a = outer[i], c = outer[(i + 1) % n];
    b.face('metal', [a[0], wallTop - 0.02, a[1]], [c[0], wallTop - 0.02, c[1]], [c[0], wallTop + 0.4, c[1]], [a[0], wallTop + 0.4, a[1]], [e.nx, 0, e.nz], '#e8e8e4', [e.dx, 0, e.dz], [0, 1, 0], [a[0], 0, a[1]]);
  }
  const [x0, z0, x1, z1] = bbox(pts);
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  // antena e sirene
  b.cyl('metal', cx + 0.6, wallTop + 2.0, cz + 0.4, 0.03, 3.2, '#c9ccd0');
  b.cyl('metal', cx - 0.7, wallTop + 0.65, cz - 0.5, 0.18, 0.5, '#d0d0cc');
  hvacUnit(ctx, cx - 0.3, wallTop + 0.35, cz + 0.6, edges[0].ry);
}

interface RectFrame {
  cx: number;
  cz: number;
  /** eixo comprido (unitário) e comprimento; eixo curto */
  ax: number;
  az: number;
  La: number;
  sx: number;
  sz: number;
  Ls: number;
}

function rectFrame(pts: [number, number][]): RectFrame {
  const [p0, p1, p2] = pts;
  const l1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4;
  const cz = pts.reduce((s, p) => s + p[1], 0) / 4;
  const [la, ls, A, B] = l1 >= l2 ? [l1, l2, [p0, p1], [p1, p2]] : [l2, l1, [p1, p2], [p0, p1]];
  const ax = (A[1][0] - A[0][0]) / la, az = (A[1][1] - A[0][1]) / la;
  const sx = (B[1][0] - B[0][0]) / ls, sz = (B[1][1] - B[0][1]) / ls;
  return { cx, cz, ax, az, La: la, sx, sz, Ls: ls };
}

function gableRoof(ctx: BuildCtx, r: RectFrame, wallTop: number, st: Style, bd: FacBuilding, wallCol: THREE.Color): void {
  const b = ctx.b;
  const tan = Math.tan((st.pitch * Math.PI) / 180);
  const oe = 0.45; // beiral
  const og = 0.25; // empena
  const ridgeY = wallTop + (r.Ls / 2) * tan;
  const W = (a: number, s: number, y: number): V3 => [r.cx + r.ax * a + r.sx * s, y, r.cz + r.az * a + r.sz * s];
  const A: V3 = [r.ax, 0, r.az];
  const ha = r.La / 2 + og;
  const roofCol = bd.roof;
  for (const sgn of [1, -1]) {
    const se = sgn * (r.Ls / 2 + oe);
    const ye = wallTop - oe * tan;
    // vetor ao longo da pendente (para as UV)
    const sl = Math.hypot(r.Ls / 2 + oe, ridgeY - ye);
    const V: V3 = [(r.sx * sgn * (r.Ls / 2 + oe)) / sl, (ye - ridgeY) / sl, (r.sz * sgn * (r.Ls / 2 + oe)) / sl];
    const want: V3 = [r.sx * sgn * tan, 1, r.sz * sgn * tan];
    const t = 0.06;
    b.face('roofSheet', W(-ha, 0, ridgeY + t), W(ha, 0, ridgeY + t), W(ha, se, ye + t), W(-ha, se, ye + t), want, roofCol, A, V, W(0, 0, ridgeY), [1, 1, 0.95, 0.95]);
    // forro por baixo (beiral visto de baixo)
    b.face('paint', W(-ha, 0, ridgeY - 0.02), W(ha, 0, ridgeY - 0.02), W(ha, se, ye - 0.02), W(-ha, se, ye - 0.02), [-want[0], -1, -want[2]], '#8f9296', A, V, W(0, 0, 0), [0.4, 0.4, 0.7, 0.7], undefined, false);
    // testeira, caleira e tubos de queda
    const [gx, gy, gz] = W(0, se + sgn * 0.07, ye - 0.04);
    b.box('metal', gx, gy, gz, ha * 2, 0.13, 0.14, Math.atan2(-r.az, r.ax), '#9fa4aa');
    const [fx, fy, fz] = W(0, se, ye - 0.02);
    b.box('paint', fx, fy, fz, ha * 2, 0.16, 0.03, Math.atan2(-r.az, r.ax), '#d6d6d2', undefined, false);
    for (const end of [-1, 1]) {
      const a = end * (r.La / 2 - 0.15);
      const [px, , pz] = W(a, sgn * (r.Ls / 2 + 0.08), 0);
      b.cyl('metal', px, (ye - 0.1) / 2 + 0.05, pz, 0.045, ye - 0.1, '#9fa4aa', 0, 0, 0, 8);
      const [kx, , kz] = W(a, sgn * (r.Ls / 2 + 0.08 + (oe - 0.01) / 2), 0);
      b.box('metal', kx, ye - 0.12, kz, 0.09, 0.09, oe, Math.atan2(-r.az, r.ax), '#9fa4aa');
      b.box('metal', px, 0.1, pz, 0.12, 0.1, 0.12, Math.atan2(-r.az, r.ax), '#9fa4aa');
    }
  }
  // cumeeira
  const [rx, ry, rz] = W(0, 0, ridgeY + 0.08);
  b.box('metal', rx, ry, rz, ha * 2, 0.08, 0.4, Math.atan2(-r.az, r.ax), '#9fa4aa');
  // empenas (triângulos de parede) e rufos de remate
  for (const end of [-1, 1]) {
    const a = end * r.La / 2;
    const want: V3 = [r.ax * end, 0, r.az * end];
    b.tri(st.wallMat, W(a, -r.Ls / 2, wallTop), W(a, r.Ls / 2, wallTop), W(a, 0, ridgeY), want, wallCol, [r.sx, 0, r.sz], [0, 1, 0], W(a, -r.Ls / 2, 0), 0.8);
    for (const sgn of [1, -1]) {
      const len = Math.hypot(r.Ls / 2 + oe, (r.Ls / 2 + oe) * tan);
      const [bx, by, bz] = W(end * ha, sgn * (r.Ls / 2 + oe) / 2, (ridgeY + wallTop - oe * tan) / 2 + 0.04);
      const ang = Math.atan(tan);
      // tábua de remate inclinada: caixa rodada em torno do eixo comprido
      ctx.b.boxR('paint', bx, by, bz, 0.05, 0.2, len, -sgn * ang, Math.atan2(r.ax, r.az) + Math.PI / 2, 0, '#d6d6d2');
    }
  }
}

function hipRoof(ctx: BuildCtx, r: RectFrame, wallTop: number, st: Style, bd: FacBuilding): void {
  const b = ctx.b;
  const tan = Math.tan((st.pitch * Math.PI) / 180);
  const o = 0.35;
  const ha = r.La / 2 + o;
  const hs = r.Ls / 2 + o;
  const ye = wallTop - o * tan;
  const ridgeY = ye + hs * tan;
  const rl = Math.max(0, ha - hs);
  const W = (a: number, s: number, y: number): V3 => [r.cx + r.ax * a + r.sx * s, y, r.cz + r.az * a + r.sz * s];
  const A: V3 = [r.ax, 0, r.az];
  const S: V3 = [r.sx, 0, r.sz];
  const col = bd.roof;
  for (const sgn of [1, -1]) {
    const want: V3 = [r.sx * sgn * tan, 1, r.sz * sgn * tan];
    const l = Math.hypot(hs, hs * tan);
    const V: V3 = [(r.sx * sgn * hs) / l, -(hs * tan) / l, (r.sz * sgn * hs) / l];
    b.face('tiles', W(-rl, 0, ridgeY), W(rl, 0, ridgeY), W(ha, sgn * hs, ye), W(-ha, sgn * hs, ye), want, col, A, V, W(0, 0, ridgeY), [1, 1, 0.92, 0.92]);
    b.face('paint', W(-ha, sgn * hs, ye - 0.01), W(ha, sgn * hs, ye - 0.01), W(ha, sgn * (r.Ls / 2), wallTop - 0.01), W(-ha, sgn * (r.Ls / 2), wallTop - 0.01), [0, -1, 0], '#d9d4c8', A, S, W(0, 0, 0), [0.6, 0.6, 0.45, 0.45], undefined, false);
  }
  for (const end of [1, -1]) {
    const want: V3 = [r.ax * end * tan, 1, r.az * end * tan];
    const l = Math.hypot(hs, hs * tan);
    const V: V3 = [(r.ax * end * hs) / l, -(hs * tan) / l, (r.az * end * hs) / l];
    b.tri('tiles', W(end * rl, 0, ridgeY), W(end * ha, hs, ye), W(end * ha, -hs, ye), want, col, S, V, W(end * rl, 0, ridgeY), 0.95);
    b.face('paint', W(end * ha, -hs, ye - 0.01), W(end * ha, hs, ye - 0.01), W(end * r.La / 2, r.Ls / 2, wallTop - 0.01), W(end * r.La / 2, -r.Ls / 2, wallTop - 0.01), [0, -1, 0], '#d9d4c8', S, A, W(0, 0, 0), [0.6, 0.6, 0.45, 0.45], undefined, false);
  }
  // cumeeira e rincões (telha de canudo)
  const [cx, cy, cz] = W(0, 0, ridgeY + 0.05);
  if (rl > 0.1) b.box('tiles', cx, cy, cz, rl * 2, 0.12, 0.24, Math.atan2(-r.az, r.ax), col);
  // beirado: telha à vista ao longo do beiral (faixa escura) e uma chaminé
  for (const sgn of [1, -1]) {
    const [bx, by, bz] = W(0, sgn * hs, ye - 0.06);
    b.box('tiles', bx, by, bz, ha * 2, 0.12, 0.08, Math.atan2(-r.az, r.ax), new THREE.Color(col).multiplyScalar(0.8));
  }
  if (r.La > 7) {
    const [hx, , hz] = W(r.La * 0.25, r.Ls * 0.15, 0);
    b.box('render', hx, ridgeY + 0.2, hz, 0.7, 1.6, 0.5, Math.atan2(-r.az, r.ax), bd.wall);
    b.box('tiles', hx, ridgeY + 1.05, hz, 0.85, 0.1, 0.65, Math.atan2(-r.az, r.ax), col);
  }
}

/** alpendre / cobertura aberta: pilares de aço, vigas e chapa (posto de combustível, alpendre do paddock) */
function buildCanopy(bd: FacBuilding, pts: [number, number][], ctx: BuildCtx): void {
  const b = ctx.b;
  const rect = isRect(pts);
  const r = rect ? rectFrame(pts) : null;
  const H = Math.max(3, bd.height - 0.3);
  if (!r) {
    // forma qualquer: laje plana com pilares nos cantos
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const top = new THREE.ShapeGeometry(shape);
    top.rotateX(-Math.PI / 2);
    b.geo('metal', top, [1, 1, 1], new THREE.Matrix4().makeTranslation(0, H + 0.3, 0), bd.roof);
    const bot = new THREE.ShapeGeometry(shape);
    bot.rotateX(Math.PI / 2);
    b.geo('paint', bot, [1, 1, 1], new THREE.Matrix4().makeTranslation(0, H, 0), '#c9ccd0');
    top.dispose();
    bot.dispose();
    for (const [x, z] of offsetPoly(pts, -0.4)) b.box('paint', x, H / 2, z, 0.2, H, 0.2, 0, '#7d838a');
    return;
  }
  const W = (a: number, s: number, y: number): V3 => [r.cx + r.ax * a + r.sx * s, y, r.cz + r.az * a + r.sz * s];
  const ry = Math.atan2(-r.az, r.ax);
  const nA = Math.max(1, Math.round(r.La / 5));
  for (let i = 0; i <= nA; i++) {
    const a = -r.La / 2 + 0.2 + ((r.La - 0.4) * i) / nA;
    for (const s of [-1, 1]) {
      const [x, , z] = W(a, s * (r.Ls / 2 - 0.2), 0);
      b.box('paint', x, H / 2, z, 0.18, H, 0.18, ry, '#5f656c');
      b.box('concrete', x, 0.1, z, 0.4, 0.2, 0.4, ry, '#a29e96');
    }
    const [bx, , bz] = W(a, 0, 0);
    b.box('paint', bx, H + 0.1, bz, 0.14, 0.25, r.Ls, ry, '#5f656c');
  }
  for (const s of [-1, 1]) {
    const [x, , z] = W(0, s * (r.Ls / 2 - 0.2), 0);
    b.box('paint', x, H + 0.1, z, r.La, 0.22, 0.14, ry, '#5f656c');
  }
  const tan = Math.tan((STYLES.canopy.pitch * Math.PI) / 180);
  const hs = r.Ls / 2 + 0.3;
  const ha = r.La / 2 + 0.3;
  for (const sgn of [1, -1]) {
    const want: V3 = [r.sx * sgn * tan, 1, r.sz * sgn * tan];
    const l = Math.hypot(hs, hs * tan);
    const V: V3 = [(r.sx * sgn * hs) / l, -(hs * tan) / l, (r.sz * sgn * hs) / l];
    const yr = H + 0.25 + hs * tan;
    b.face('roofSheet', W(-ha, 0, yr), W(ha, 0, yr), W(ha, sgn * hs, H + 0.25), W(-ha, sgn * hs, H + 0.25), want, bd.roof, [r.ax, 0, r.az], V, W(0, 0, yr));
    b.face('roofSheet', W(-ha, 0, yr - 0.03), W(ha, 0, yr - 0.03), W(ha, sgn * hs, H + 0.22), W(-ha, sgn * hs, H + 0.22), [-want[0], -1, -want[2]], new THREE.Color(bd.roof).multiplyScalar(0.55), [r.ax, 0, r.az], V, W(0, 0, yr), undefined, undefined, false);
  }
}

function hvacUnit(ctx: BuildCtx, x: number, y: number, z: number, ry: number): void {
  const b = ctx.b;
  b.box('paint', x, y + 0.08, z, 2.0, 0.16, 1.2, ry, '#6b7076');
  b.box('paint', x, y + 0.66, z, 1.8, 1.0, 1.0, ry, '#d4d6d8', (yy) => 0.75 + 0.25 * smooth(-0.5, 0.5, yy));
  // ventiladores em cima (grelha escura) e tubagem
  const c = Math.cos(ry), s = Math.sin(ry);
  for (const dx of [-0.45, 0.45]) {
    b.cyl('rubber', x + c * dx, y + 1.17, z - s * dx, 0.36, 0.03, '#1e2022', 0, 0, 0, 16);
    b.cyl('metal', x + c * dx, y + 1.19, z - s * dx, 0.06, 0.03, '#8d939b');
  }
  b.box('metal', x - s * 0.55, y + 0.35, z - c * 0.55, 0.12, 0.12, 0.4, ry, '#2a2c2f');
}

// ---------------------------------------------------------------------------
// instalações nas paredes: quadro elétrico com tubo, ar condicionado, tubos de queda das coberturas planas

function wallServices(ctx: BuildCtx, bd: FacBuilding, edges: Edge[], wallTop: number, roof: Style['roof']): void {
  if (bd.kind === 'house' || bd.kind === 'canopy') return;
  const b = ctx.b;
  const back = edges.filter((e) => e.role !== 'front' && e.L > 4);
  const pick = back.length ? back : edges.filter((e) => e.L > 3);
  if (!pick.length) return;
  const e = pick[Math.floor(ctx.rnd() * pick.length)];
  const P = (u: number, y: number, t: number): V3 => [e.a[0] + e.dx * u + e.nx * t, y, e.a[1] + e.dz * u + e.nz * t];
  // quadro elétrico (armário de poliéster) perto de uma esquina, com tubo até à cobertura
  const uq = Math.min(1.4, e.L * 0.2);
  const [qx, , qz] = P(uq, 0, 0.16);
  b.box('paint', qx, 1.15, qz, 0.6, 0.85, 0.3, e.ry, '#c9cbc6', (y) => 0.8 + 0.2 * smooth(-0.4, 0.4, y));
  b.box('paint', qx, 1.6, qz + 0, 0.66, 0.05, 0.34, e.ry, '#b5b7b2');
  const [cx, , cz] = P(uq + 0.2, 0, 0.05);
  b.box('paint', cx, (1.6 + wallTop) / 2, cz, 0.06, wallTop - 1.6, 0.06, e.ry, '#8e9094');
  const [kx, , kz] = P(uq + 0.8, 0, 0.09);
  // contador / caixa de visita do gás e um extintor
  b.box('paint', kx, 0.6, kz, 0.4, 0.5, 0.18, e.ry, '#d8d8d2');
  if (bd.kind !== 'shed') {
    const [ex, , ez] = P(uq + 1.4, 0, 0.12);
    b.box('paint', ex, 1.2, ez, 0.3, 0.6, 0.2, e.ry, '#b8201c');
  }
  // ar condicionado (unidades exteriores) nos escritórios
  if (bd.kind === 'office' || bd.kind === 'control' || bd.kind === 'restaurant' || bd.kind === 'boxes') {
    const n = Math.min(3, Math.floor(e.L / 6));
    for (let i = 0; i < n; i++) {
      const u = e.L * ((i + 1) / (n + 1)) + 0.8;
      if (u > e.L - 1) continue;
      const y = bd.kind === 'boxes' ? 0.45 : 2.6;
      const [ax, , az] = P(u, 0, 0.32);
      b.box('paint', ax, y, az, 0.85, 0.6, 0.32, e.ry, '#ecece8', (yy) => 0.8 + 0.2 * smooth(-0.3, 0.3, yy));
      const [gx, , gz] = P(u - 0.1, 0, 0.485);
      b.cyl('rubber', gx, y, gz, 0.2, 0.01, '#2a2c2f', Math.PI / 2, e.ry, 0, 16);
      // suportes e tubo de cobre isolado
      const [sx, , sz] = P(u, 0, 0.16);
      b.box('metal', sx, y - 0.34, sz, 0.9, 0.04, 0.34, e.ry, '#7a7f85');
      const [px, , pz] = P(u + 0.48, 0, 0.04);
      b.box('rubber', px, (y + wallTop - 0.5) / 2, pz, 0.05, wallTop - 0.5 - y, 0.05, e.ry, '#efefe9');
    }
  }
  // coberturas planas: tubos de queda em duas esquinas
  if (roof === 'flat' || roof === 'slab') {
    const sorted = [...edges].sort((p, q) => q.L - p.L).slice(0, 2);
    for (const ee of sorted) {
      const PP = (u: number, t: number): [number, number] => [ee.a[0] + ee.dx * u + ee.nx * t, ee.a[1] + ee.dz * u + ee.nz * t];
      const [x, z] = PP(0.35, 0.08);
      b.cyl('metal', x, wallTop / 2, z, 0.05, wallTop, '#9fa4aa', 0, 0, 0, 8);
      b.box('metal', x, wallTop - 0.25, z, 0.2, 0.25, 0.16, ee.ry, '#9fa4aa');
    }
  }
}

/** passeio de betão à volta do edifício (com lancil), cortado onde chegaria à pista */
function apron(ctx: BuildCtx, pts: [number, number][], edges: Edge[], bd: FacBuilding): void {
  if (bd.kind === 'canopy') return;
  const b = ctx.b;
  const w = bd.kind === 'house' ? 0.8 : 1.1;
  const out = offsetPoly(pts, w);
  const UP: V3 = [0, 1, 0];
  const y = 0.07;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const e = edges[i];
    const a = pts[i], c = pts[(i + 1) % n];
    const oa = out[i], oc = out[(i + 1) % n];
    const mx = (oa[0] + oc[0]) / 2, mz = (oa[1] + oc[1]) / 2;
    if (ctx.edgeDist(mx, mz) < 1) continue;
    const col = bd.kind === 'house' ? '#c9c2b2' : '#b7b3aa';
    const U: V3 = [e.dx, 0, e.dz];
    const N: V3 = [e.nx, 0, e.nz];
    b.face('concrete', [a[0], y, a[1]], [c[0], y, c[1]], [oc[0], y, oc[1]], [oa[0], y, oa[1]], UP, col, U, N, [a[0], 0, a[1]], [0.6, 0.6, 1, 1]);
    b.face('concrete', [oa[0], 0, oa[1]], [oc[0], 0, oc[1]], [oc[0], y, oc[1]], [oa[0], y, oa[1]], N, col, U, UP, [a[0], 0, a[1]], [0.7, 0.7, 0.9, 0.9], undefined, false);
  }
}

// ---------------------------------------------------------------------------
// geometria da planta

function dedupe(pts: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.15) out.push(p);
  }
  while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.15) out.pop();
  return out;
}

function polyArea(pts: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    a += x0 * z1 - x1 * z0;
  }
  return a / 2;
}

function edgesOf(pts: [number, number][]): Edge[] {
  const ccw = polyArea(pts) > 0;
  return pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6;
    const dx = (b[0] - a[0]) / L;
    const dz = (b[1] - a[1]) / L;
    // área positiva em (x, z) ⇒ a normal exterior é (dz, -dx)... confirmada pelo teste dentro/fora
    let nx = ccw ? -dz : dz;
    let nz = ccw ? dx : -dx;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (inPolygon(mx + nx * 0.05, mz + nz * 0.05, pts)) {
      nx = -nx;
      nz = -nz;
    }
    return { a, b, L, dx, dz, nx, nz, ry: Math.atan2(-dz, dx), role: 'side' as const };
  });
}

/** desvio da planta para fora (d > 0) ou para dentro, com esquinas em meia-esquadria (limitadas) */
export function offsetPoly(pts: [number, number][], d: number): [number, number][] {
  const e = edgesOf(pts);
  const n = pts.length;
  return pts.map((p, i) => {
    const e0 = e[(i - 1 + n) % n];
    const e1 = e[i];
    let mx = e0.nx + e1.nx;
    let mz = e0.nz + e1.nz;
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml;
    mz /= ml;
    const cos = mx * e1.nx + mz * e1.nz;
    const k = d / Math.max(0.35, cos);
    return [p[0] + mx * k, p[1] + mz * k];
  });
}

function isRect(pts: [number, number][]): boolean {
  if (pts.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = pts[i], b = pts[(i + 1) % 4], c = pts[(i + 2) % 4];
    const ux = b[0] - a[0], uz = b[1] - a[1];
    const vx = c[0] - b[0], vz = c[1] - b[1];
    const cos = (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1);
    if (Math.abs(cos) > 0.12) return false;
  }
  return true;
}

function bbox(pts: [number, number][]): [number, number, number, number] {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of pts) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  return [x0, z0, x1, z1];
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** tipo por omissão quando a pista não o diz: casas de telha fora, pavilhões, boxes compridas junto à pista */
export function guessKind(pts: [number, number][], height: number, roof: string, nearTrack: number): BuildingKind {
  const c = new THREE.Color(roof);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  if (hsl.s > 0.35 && hsl.h < 0.08) return 'house';
  if (hsl.s > 0.15 && hsl.h > 0.2 && hsl.h < 0.45) return 'canopy';
  const r = isRect(pts) ? rectFrame(pts) : null;
  if (r && r.La / r.Ls > 3 && nearTrack < 40) return 'boxes';
  if (nearTrack > 80) return height > 6 ? 'pavilion' : 'shed';
  return height >= 6 ? 'office' : 'shed';
}
