import * as THREE from 'three';
import type { Track, TrackQuery } from '../../track/track';
import { type EnvPlan, type Frame, inPolygon, toWorld } from '../layout';
import { mulberry32 } from '../textures';
import { FacBuilder, type V3 } from './builder';
import { type BuildCtx, buildFacBuilding, guessKind } from './buildings';
import { buildCrowd, type Spectator } from './crowd';
import { buildGrandstandFac, buildOpenStand } from './grandstand';
import { buildProps, CAR_COLORS, propDef, type PropSpot, type PropType } from './props';
import { SignAtlas } from './signs';
import { buildTent } from './tent';

/**
 * Recinto do kartódromo (render/facility): edifícios com arquitetura a sério,
 * bancada, sinalética e o equipamento de um recinto em uso — parque com lugares
 * pintados e carros, postes de iluminação, carrinhas e reboques no paddock,
 * boxes abertas com o kart no cavalete, bancos, contentores do lixo, ecoponto,
 * WC portáteis. Tudo construído em chão plano (y = 0); o environment pousa-o no
 * relevo depois.
 */
export function buildFacility(track: Track, plan: EnvPlan): THREE.Group {
  const g = new THREE.Group();
  g.name = 'recinto';
  const b = new FacBuilder();
  const signs = new SignAtlas();
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const hw = track.barrierHalf;
  const edgeDist = (x: number, z: number) => Math.abs(track.query(x, z, -1, q).lateral) - hw;
  const rnd = mulberry32(331);
  const ctx: BuildCtx = {
    b,
    signs,
    edgeDist,
    start: [track.px[0], track.pz[0]],
    trackName: track.def.name,
    rnd,
    garages: [],
    doors: [],
    boxCount: { n: 0 },
  };
  for (const bd of plan.buildings) {
    const near = Math.min(...bd.pts.map(([x, z]) => edgeDist(x, z)));
    const kind = bd.kind ?? guessKind(bd.pts, bd.height, bd.roof, near);
    buildFacBuilding({ ...bd, kind }, ctx);
  }
  // público: um grupo por bancada (o nível de pormenor troca-se por bancada)
  const crowdRnd = mulberry32(517);
  if (plan.grandstand) {
    const crowd: Spectator[] = [];
    for (const o of buildGrandstandFac(b, signs, plan.grandstand, plan.grandstand.length, rnd, track.def.name, crowd)) g.add(o);
    g.add(buildCrowd(crowd, crowdRnd));
  }
  const STAND_ADS: [string, string, string][] = [
    ['PNEUS PITÃO', '#f2b705', '#151515'],
    ['VELOX KARTING', '#c8302a', '#ffffff'],
    ['ÓLEOS APEX', '#151515', '#f2b705'],
  ];
  for (const st of plan.stands) {
    const crowd: Spectator[] = [];
    buildOpenStand(b, signs, st, st.length, rnd, STAND_ADS[st.ad % STAND_ADS.length], crowd);
    g.add(buildCrowd(crowd, crowdRnd));
  }

  const tentProps: PropSpot[] = [];
  const TEAMS = ['RACING KART', 'VELOX TEAM', 'MOTORSPORT', 'KART CLUBE', 'SPEED TEAM', 'ESCUDERIA', 'JUNIOR KART', 'APEX RACING'];
  plan.kartPits.forEach((k, i) => buildTent(b, signs, k, k.color, TEAMS[i % TEAMS.length], rnd, tentProps));
  for (const gt of plan.gates) buildGate(b, gt);
  const spots = [...tentProps, ...placeProps(plan, ctx, edgeDist)];
  g.add(b.build());
  g.userData.signRows = signs.rowsUsed;
  const s = signs.build();
  if (s) g.add(s);
  g.add(buildProps(spots));
  return g;
}

// ---------------------------------------------------------------------------

function placeProps(plan: EnvPlan, ctx: BuildCtx, edgeDist: (x: number, z: number) => number): PropSpot[] {
  const rnd = mulberry32(911);
  const spots: PropSpot[] = [];
  const occ: { x: number; z: number; r: number }[] = [];
  for (const k of plan.kartPits) occ.push({ x: k.x, z: k.z, r: 3.4 });
  for (const k of plan.keepOut) occ.push({ x: k.x, z: k.z, r: k.r * 0.9 });
  if (plan.grandstand) {
    const gs = plan.grandstand;
    for (let x = -gs.length / 2; x <= gs.length / 2; x += 2) {
      const [wx, wz] = toWorld(gs, x, -0.2);
      occ.push({ x: wx, z: wz, r: 3.4 });
    }
  }
  const inBuilding = (x: number, z: number, m: number) =>
    plan.buildings.some((bd) => inPolygon(x, z, bd.pts) || (m > 0 && [[m, 0], [-m, 0], [0, m], [0, -m]].some(([dx, dz]) => inPolygon(x + dx, z + dz, bd.pts))));
  const onLane = (x: number, z: number, r: number) =>
    plan.lanes.some((l) => {
      for (let i = 0; i + 1 < l.pts.length; i++) {
        const [ax, az] = l.pts[i];
        const [bx, bz] = l.pts[i + 1];
        const dx = bx - ax, dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - ax - dx * t, z - az - dz * t) < l.width / 2 + r) return true;
      }
      return false;
    });
  const free = (x: number, z: number, r: number, trackMargin = 2) =>
    edgeDist(x, z) > r + trackMargin && !inBuilding(x, z, r) && !occ.some((o) => Math.hypot(x - o.x, z - o.z) < o.r + r);
  const put = (t: PropType, x: number, z: number, rot: number, color?: string, force = false): boolean => {
    const r = propDef(t).r;
    if (!force && !free(x, z, r)) return false;
    spots.push({ t, x, z, rot, color });
    occ.push({ x, z, r });
    return true;
  };
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const TEAM = ['#c8302a', '#1d4f91', '#f2b705', '#1f8a4c', '#e8e8e8', '#e86a1c', '#7a2a8c', '#151515'];

  // --- boxes abertas: kart no cavalete, carrinho de ferramentas, bancada, pneus
  for (const gr of ctx.garages) {
    const f: Frame = { x: gr.x, z: gr.z, rot: gr.rot };
    const at = (lx: number, lz: number) => toWorld(f, lx, lz);
    const team = pick(TEAM);
    const [kx, kz] = at(0, -gr.depth * 0.42);
    put('kartStand', kx, kz, gr.rot + Math.PI, team, true);
    const [rx, rz] = at(gr.w / 2 - 0.5, -gr.depth * 0.75);
    put('rollcab', rx, rz, gr.rot, pick(['#c8302a', '#c8302a', '#1d4f91', '#222', '#e86a1c']), true);
    if (gr.depth > 3.5) {
      const [wx, wz] = at(-gr.w * 0.12, -gr.depth + 0.1);
      put('workbench', wx, wz, gr.rot, undefined, true);
    }
    const [tx, tz] = at(-gr.w / 2 + 0.35, -gr.depth * 0.3);
    put('tyres', tx, tz, 0, undefined, true);
    if (rnd() < 0.5) {
      const [jx, jz] = at(-gr.w / 2 + 0.35, -gr.depth * 0.55);
      put('jerry', jx, jz, gr.rot + 1.2, '#c8302a', true);
    }
  }

  // --- paddock: atrás de cada tenda uma carrinha ou um reboque, ao lado pneus, jerricãs, gerador
  plan.kartPits.forEach((k, i) => {
    const at = (lx: number, lz: number) => toWorld(k, lx, lz);
    const color = pick(['#e9e9e6', '#e9e9e6', '#e9e9e6', '#b9bcc0', '#53575c', k.color === '#e8e8e8' ? '#1d3f73' : k.color]);
    const kind: PropType = i % 3 === 1 ? 'flatbed' : i % 3 === 2 ? 'trailer' : 'van';
    const [vx, vz] = at(0, -6.2);
    put(kind, vx, vz, k.rot + Math.PI / 2, kind === 'van' ? color : k.color === '#e8e8e8' ? '#cfd2d6' : k.color) || put('van', ...at(3.5, -6.2), k.rot + Math.PI / 2, color);
    const [tx, tz] = at(2.9, -1.8);
    put('tyres', tx, tz, 0);
    if (rnd() < 0.6) put('generator', ...at(-3.0, -1.2), k.rot + 0.3, pick(['#e5b41e', '#c8302a', '#2f6fb0']));
    if (rnd() < 0.7) put('jerry', ...at(2.95, 0.4), k.rot + 1.4, '#c8302a');
    if (rnd() < 0.5) put('rollcab', ...at(-2.9, 1.2), k.rot + Math.PI / 2, pick(['#c8302a', '#1d4f91', '#222']));
  });

  // --- paddock pavimentado (recintos reais): carrinhas e reboques em filas ao longo do maior lado
  for (const p of plan.paved.filter((pp) => pp.kind === 'paddock')) {
    fillRows(p.pts, 7.5, 9, (x, z, rot) => {
      if (rnd() > 0.45) return;
      const t: PropType = pick(['van', 'van', 'trailer', 'flatbed', 'suv']);
      put(t, x, z, rot + (rnd() < 0.5 ? 0 : Math.PI), t === 'trailer' || t === 'flatbed' ? pick(TEAM) : pick(CAR_COLORS));
    });
  }

  // --- parques de estacionamento: lugares pintados, carros (~65 %), postes de iluminação
  let cars = 0;
  for (const p of plan.paved.filter((pp) => pp.kind === 'parking')) {
    fillParking(p.pts, (x, z, rot, ux, uz) => {
      // risca do lugar (do lado esquerdo do lugar) e um carro
      const [lx, lz] = [x - ux * 1.25, z - uz * 1.25];
      if (!inBuilding(lx, lz, 0.5) && edgeDist(lx, lz) > 2 && !onLane(lx, lz, 0)) ctx.b.box('paint', lx, 0.012, lz, 0.1, 0.01, 4.8, rot, '#d8d6cf', undefined, false);
      if (cars < 160 && rnd() < 0.65 && !onLane(x, z, 1)) {
        const t: PropType = pick(['hatch', 'hatch', 'sedan', 'sedan', 'suv', 'suv', 'van']);
        if (put(t, x + (rnd() - 0.5) * 0.25, z + (rnd() - 0.5) * 0.25, rot + (rnd() < 0.7 ? 0 : Math.PI) + (rnd() - 0.5) * 0.06, t === 'van' ? pick(['#e9e9e6', '#e9e9e6', '#b9bcc0']) : pick(CAR_COLORS))) cars++;
      }
    });
    perimeter(p.pts, 26, 1.0, (x, z) => put('pole', x, z, 0));
    // placa "P" à entrada do parque
    const [x0, z0] = p.pts[0];
    const [x1, z1] = p.pts[1];
    const sx = (x0 + x1) / 2, sz = (z0 + z1) / 2;
    if (free(sx, sz, 0.4)) signPost(ctx, sx, sz, Math.atan2(x1 - x0, z1 - z0) + Math.PI / 2, 'P', { bg: '#1f5fae', fg: '#ffffff' }, 0.8, 0.8);
  }
  for (const p of plan.paved.filter((pp) => pp.kind === 'paddock')) perimeter(p.pts, 30, 1.0, (x, z) => put('pole', x, z, 0));

  // --- portas: bancos e contentores à entrada, contentores junto às portas de serviço
  let eco = 0;
  for (const d of ctx.doors) {
    const rot = Math.atan2(d.nx, d.nz);
    const tx = d.nz, tz = -d.nx; // ao longo da fachada
    if (d.main) {
      put('bench', d.x + tx * 3.2 + d.nx * 1.4, d.z + tz * 3.2 + d.nz * 1.4, rot + Math.PI, undefined);
      put('bin', d.x - tx * 2.6 + d.nx * 1.3, d.z - tz * 2.6 + d.nz * 1.3, rot, '#6b7076');
      put('bollard', d.x + tx * 1.5 + d.nx * 2.6, d.z + tz * 1.5 + d.nz * 2.6, 0);
      put('bollard', d.x - tx * 1.5 + d.nx * 2.6, d.z - tz * 1.5 + d.nz * 2.6, 0);
      const social = d.kind === 'restaurant' || d.kind === 'office';
      if (social && eco < 2 && put('eco', d.x + tx * 7 + d.nx * 3, d.z + tz * 7 + d.nz * 3, rot)) eco++;
      if (d.kind === 'restaurant') for (let k = 0; k < 3; k++) put('picnic', d.x + tx * (-6 - k * 3) + d.nx * 4.5, d.z + tz * (-6 - k * 3) + d.nz * 4.5, rot + Math.PI / 2);
    } else if (rnd() < 0.6) {
      const c = pick(['#2f6b3a', '#5d6166', '#5d6166', '#e0b51f', '#1f5fae']);
      put('bin', d.x + tx * 1.3 + d.nx * 0.6, d.z + tz * 1.3 + d.nz * 0.6, rot, c);
      put('bin', d.x + tx * 2.0 + d.nx * 0.6, d.z + tz * 2.0 + d.nz * 0.6, rot, c);
      if (rnd() < 0.4) put('container', d.x - tx * 2.4 + d.nx * 1.0, d.z - tz * 2.4 + d.nz * 1.0, rot, '#7a8086');
    }
  }

  // --- bancada: contentores nas pontas, WC portáteis atrás de uma ponta, extintores
  if (plan.grandstand) {
    const gs = plan.grandstand;
    const at = (lx: number, lz: number) => toWorld(gs, lx, lz);
    const L = gs.length / 2;
    put('bin', ...at(-L - 1.2, 2.6), gs.rot, '#6b7076');
    put('bin', ...at(L + 1.2, 2.6), gs.rot, '#6b7076');
    put('extinguisher', ...at(L + 0.6, 3.0), 0);
    for (let k = 0; k < 3; k++) put('toilet', ...at(L + 3 + k * 1.35, -2.4), gs.rot, '#1f5fae');
    put('container', ...at(-L - 2.4, -2.0), gs.rot, '#3c6e43');
    // baias a guiar o público do paddock para a bancada
    for (let k = 0; k < 5; k++) put('barrier', ...at(-L - 3.4, 1 - k * 2.05), gs.rot + Math.PI / 2);
  }

  // --- postes também ao longo das fachadas de trás das boxes e junto à bancada
  for (const bd of plan.buildings) {
    if (bd.kind !== 'boxes') continue;
    perimeter(bd.pts, 22, 4.5, (x, z) => put('pole', x, z, 0));
  }
  return spots;
}

/** lugares de estacionamento: filas duplas (2 × 5 m) com corredor de 6,5 m, ao longo do maior lado */
function fillParking(pts: [number, number][], cb: (x: number, z: number, rot: number, ux: number, uz: number) => void): void {
  const { ux, uz, vx, vz, u0, u1, v0, v1 } = axes(pts);
  const period = 16.5;
  for (let v = v0 + 3; v < v1 - 2.5; v += period) {
    for (const [dv, face] of [[0, 1], [5, -1]] as const) {
      const vv = v + dv;
      for (let u = u0 + 1.6; u < u1 - 1.3; u += 2.5) {
        const x = ux * u + vx * vv;
        const z = uz * u + vz * vv;
        // os quatro cantos do lugar dentro do parque
        const ok = [[-1.2, -2.4], [1.2, -2.4], [1.2, 2.4], [-1.2, 2.4]].every(([a, c]) => inPolygon(x + ux * a + vx * c, z + uz * a + vz * c, pts));
        if (!ok) continue;
        cb(x, z, Math.atan2(vx * face, vz * face), ux, uz);
      }
    }
  }
}

/** filas de lugares grandes (carrinhas, reboques) */
function fillRows(pts: [number, number][], du: number, dv: number, cb: (x: number, z: number, rot: number) => void): void {
  const { ux, uz, vx, vz, u0, u1, v0, v1 } = axes(pts);
  for (let v = v0 + 4; v < v1 - 3; v += dv * 2) {
    for (let u = u0 + 3; u < u1 - 3; u += du) {
      const x = ux * u + vx * v;
      const z = uz * u + vz * v;
      const ok = [[-1.5, -3.2], [1.5, -3.2], [1.5, 3.2], [-1.5, 3.2]].every(([a, c]) => inPolygon(x + ux * a + vx * c, z + uz * a + vz * c, pts));
      if (ok) cb(x, z, Math.atan2(vx, vz));
    }
  }
}

/** eixos do polígono: u ao longo do maior lado, v perpendicular; extensão em u e v */
function axes(pts: [number, number][]) {
  let best = 0;
  let ux = 1, uz = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    const l = Math.hypot(bx - ax, bz - az);
    if (l > best) {
      best = l;
      ux = (bx - ax) / l;
      uz = (bz - az) / l;
    }
  }
  const vx = -uz, vz = ux;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, z] of pts) {
    const u = x * ux + z * uz;
    const v = x * vx + z * vz;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u);
    v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  return { ux, uz, vx, vz, u0, u1, v0, v1 };
}

/** pontos de `step` em `step` m ao longo do contorno, `inset` m para dentro (negativo: para fora) */
function perimeter(pts: [number, number][], step: number, inset: number, cb: (x: number, z: number) => void): void {
  let area = 0;
  for (let i = 0; i < pts.length; i++) area += pts[i][0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * pts[i][1];
  const s = area > 0 ? 1 : -1;
  let acc = step / 2;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 1e-3) continue;
    const dx = (bx - ax) / l, dz = (bz - az) / l;
    // normal para dentro (área positiva em x,z ⇒ dentro à "esquerda" (−dz, dx))
    const nx = -dz * s, nz = dx * s;
    while (acc < l) {
      cb(ax + dx * acc + nx * inset, az + dz * acc + nz * inset);
      acc += step;
    }
    acc -= l;
  }
}

/** placa num poste (dupla face) */
function signPost(ctx: BuildCtx, x: number, z: number, rot: number, text: string, style: { bg: string; fg: string }, w: number, h: number): void {
  const b = ctx.b;
  b.cyl('metal', x, 1.2, z, 0.04, 2.4, '#9da2a8');
  const n: V3 = [Math.sin(rot), 0, Math.cos(rot)];
  const r: V3 = [Math.cos(rot), 0, -Math.sin(rot)];
  b.box('metal', x, 2.2, z, w + 0.04, h + 0.04, 0.03, rot, '#8d939b');
  ctx.signs.add(text, style, [x + n[0] * 0.016, 2.2, z + n[2] * 0.016], r, n, w, h);
  ctx.signs.add(text, style, [x - n[0] * 0.016, 2.2, z - n[2] * 0.016], r, [-n[0], 0, -n[2]], w, h);
}

/** portão de correr aberto: dois pilares de betão, carril, a folha de rede encostada ao lado da vedação, sinal */
function buildGate(b: FacBuilder, g: { x: number; z: number; rot: number; w: number }): void {
  const c = Math.cos(g.rot), s = -Math.sin(g.rot);
  const at = (u: number): [number, number] => [g.x + c * u, g.z + s * u];
  for (const u of [-g.w / 2, g.w / 2]) {
    const [x, z] = at(u);
    b.box('concrete', x, 1.1, z, 0.35, 2.2, 0.35, g.rot, '#c9c5bb', (y) => 0.7 + 0.3 * Math.min(1, (y + 1.1) / 1.2), true, 0.6);
    b.box('metal', x, 2.23, z, 0.4, 0.06, 0.4, g.rot, '#9da2a8');
  }
  // folha aberta: quadro de tubo com rede, pousada ao lado (por fora da abertura)
  const len = g.w;
  const [mx, mz] = at(g.w / 2 + 0.3 + len / 2);
  const nx = -s, nz = c; // afastada 0,35 m da linha da vedação
  const ox = mx + nx * 0.35, oz = mz + nz * 0.35;
  for (const y of [0.15, 1.95]) b.box('metal', ox, y, oz, len, 0.06, 0.06, g.rot, '#7f858c');
  for (let k = 0; k <= 4; k++) {
    const u = -len / 2 + (len * k) / 4;
    b.box('metal', ox + c * u, 1.05, oz + s * u, 0.06, 1.85, 0.06, g.rot, '#7f858c');
  }
  b.boxR('metal', ox, 1.05, oz, Math.hypot(len / 4, 1.8), 0.04, 0.04, 0, g.rot, Math.atan2(1.8, len / 4), '#7f858c');
  // rodas e carril
  for (const u of [-len / 2 + 0.3, len / 2 - 0.3]) b.cyl('rubber', ox + c * u, 0.08, oz + s * u, 0.08, 0.05, '#1c1d1f', 0, g.rot, Math.PI / 2, 12);
  b.box('metal', g.x + nx * 0.35, 0.01, g.z + nz * 0.35, g.w * 2 + 0.6, 0.02, 0.06, g.rot, '#6b7076');
}
