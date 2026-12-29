import { type Track, type TrackQuery } from '../track/track';
import { SUN_DIR } from './sky';
import { mulberry32 } from './textures';

/**
 * Disposição do recinto (palanque, boxes, vedação, árvores, ...), calculada só a
 * partir dos dados da pista — nada aqui depende do traçado concreto, para servir
 * também às pistas de um futuro editor.
 *
 * É calculada antes de construir o chão, porque o chão leva "pintadas" as sombras
 * de contacto e o pisoteio destes objetos.
 */

export interface Frame {
  x: number;
  z: number;
  /** rotação em Y (o +Z local aponta para a pista) */
  rot: number;
}

export interface Blob {
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot: number;
  alpha: number;
}

export interface Pad {
  x: number;
  z: number;
  w: number;
  d: number;
  rot: number;
  color: string;
  alpha: number;
}

export interface TreeSpot {
  x: number;
  z: number;
  s: number;
  pine: boolean;
  tint: number;
  /** índice em TREE_MODELS */
  model: number;
  /** rotação em Y */
  rot: number;
}

/**
 * Árvores digitalizadas (public/assets/env/trees.glb), medidas à escala 1: centro
 * da copa relativo à base do tronco, raio da copa e altura total. Servem para pintar
 * no chão a sombra de cada árvore no sítio certo (o modelo procedimental de recurso
 * usa as mesmas proporções).
 */
export const TREE_MODELS: { name: string; conifer: boolean; crown: [number, number, number]; r: number; h: number; scale: number }[] = [
  { name: 'olive_a', conifer: false, crown: [0.03, 3.1, -0.17], r: 2.3, h: 5.0, scale: 1.0 },
  { name: 'olive_b', conifer: false, crown: [0.07, 2.4, 0.92], r: 1.9, h: 3.4, scale: 1.15 },
  { name: 'fir_a', conifer: true, crown: [0, 3.4, 0], r: 2.1, h: 8.7, scale: 0.8 },
  { name: 'fir_b', conifer: true, crown: [0, 2.4, 0], r: 1.9, h: 5.75, scale: 1.0 },
];

export interface RockSpot {
  x: number;
  z: number;
  /** maior dimensão horizontal pretendida (m) */
  size: number;
  rot: number;
  /** pedra grande (penedo) ou pequena (berma) */
  boulder: boolean;
  /** variante (escolhida no momento de construir, módulo do nº de modelos) */
  variant: number;
}

export interface EnvPlan {
  /** retângulo da pista (eixo ± meia largura) */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
  /** meia diagonal do retângulo */
  radius: number;
  /** direção da reta da meta (para alinhar as riscas da relva) */
  mainDirX: number;
  mainDirZ: number;
  stand: Frame | null;
  pits: (Frame & { color: string })[];
  container: Frame | null;
  tower: Frame | null;
  flags: Frame[];
  tires: { x: number; z: number; h: number; rot: number }[];
  /** cantos do retângulo da vedação e aberturas (pontos onde não há rede) */
  fence: { minX: number; maxX: number; minZ: number; maxZ: number; gaps: { x: number; z: number; r: number }[] };
  trees: TreeSpot[];
  /** pedras decorativas, sempre fora das barreiras (a física não as conhece) */
  rocks: RockSpot[];
  blobs: Blob[];
  pads: Pad[];
  paths: { pts: [number, number][]; width: number; alpha: number }[];
  /** zonas sem relva alta */
  keepOut: { x: number; z: number; r: number }[];
}

const CANOPY_COLORS = ['#2b5fd9', '#e8e8e8', '#d8342c', '#f2b705', '#1f8a4c', '#333a44', '#e86a1c'];

/** passa de coordenadas locais de um referencial para o mundo */
export function toWorld(f: Frame, lx: number, lz: number): [number, number] {
  const c = Math.cos(f.rot);
  const s = Math.sin(f.rot);
  return [f.x + lx * c + lz * s, f.z - lx * s + lz * c];
}

/** deslocamento no chão da sombra de um ponto à altura h */
export function shadowOffset(h: number): [number, number] {
  return [(-SUN_DIR.x / SUN_DIR.y) * h, (-SUN_DIR.z / SUN_DIR.y) * h];
}

export function planEnvironment(track: Track): EnvPlan {
  const rnd = mulberry32(7);
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  // até às barreiras (com escapatória, o cenário fica para lá dela)
  const hw = track.barrierHalf;
  /** distância do ponto (x,z) à berma da pista (negativa = em cima da pista) */
  const edgeDist = (x: number, z: number) => Math.abs(track.query(x, z, -1, q).lateral) - hw;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < track.count; i++) {
    minX = Math.min(minX, track.px[i]);
    maxX = Math.max(maxX, track.px[i]);
    minZ = Math.min(minZ, track.pz[i]);
    maxZ = Math.max(maxZ, track.pz[i]);
  }
  minX -= hw;
  maxX += hw;
  minZ -= hw;
  maxZ += hw;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const radius = Math.hypot(maxX - minX, maxZ - minZ) / 2;

  const plan: EnvPlan = {
    minX,
    maxX,
    minZ,
    maxZ,
    cx,
    cz,
    radius,
    mainDirX: track.tx[0],
    mainDirZ: track.tz[0],
    stand: null,
    pits: [],
    container: null,
    tower: null,
    flags: [],
    tires: [],
    fence: { minX: minX - 4.5, maxX: maxX + 4.5, minZ: minZ - 4.5, maxZ: maxZ + 4.5, gaps: [] },
    trees: [],
    rocks: [],
    blobs: [],
    pads: [],
    paths: [],
    keepOut: [],
  };

  // --- ponte e túnel: nada de cenário por baixo ou encostado; sombra pintada no chão
  planCrossings(track, plan);

  // --- palanque dos pilotos, virado para o centro da pista
  const sd = track.def.driverStand;
  const sx = sd ? sd[0] : cx;
  const sz = sd ? sd[1] : minZ - 9;
  const stand: Frame = { x: sx, z: sz, rot: Math.atan2(cx - sx, cz - sz) };
  plan.stand = stand;
  plan.keepOut.push({ x: sx, z: sz, r: 5.5 });
  plan.fence.gaps.push({ x: sx, z: sz, r: 6.5 });
  {
    const [bx, bz] = shadowOffset(3.2);
    plan.blobs.push({ x: sx + bx, z: sz + bz, rx: 4.8, rz: 1.9, rot: stand.rot, alpha: 0.55 });
    plan.pads.push({ x: sx, z: sz, w: 10, d: 4, rot: stand.rot, color: '#8a7a5c', alpha: 0.55 });
  }

  // --- boxes (tendas) atrás do palanque, numa fila
  const pitsDepth = -8;
  let first: [number, number] | null = null;
  let last: [number, number] | null = null;
  for (let k = -3; k <= 3; k++) {
    const lx = k * 3.7 + (k === 0 ? 0 : Math.sign(k) * 0.6);
    const [x, z] = toWorld(stand, lx, pitsDepth);
    if (edgeDist(x, z) < 4) continue;
    const color = CANOPY_COLORS[Math.floor(rnd() * CANOPY_COLORS.length)];
    plan.pits.push({ x, z, rot: stand.rot + (rnd() - 0.5) * 0.06, color });
    plan.keepOut.push({ x, z, r: 2.4 });
    const [bx, bz] = shadowOffset(2.3);
    plan.blobs.push({ x: x + bx, z: z + bz, rx: 1.9, rz: 1.9, rot: stand.rot, alpha: 0.5 });
    first ??= [x, z];
    last = [x, z];
  }
  if (first && last) {
    // chão de terra/gravilha pisado nas boxes e caminho até ao palanque
    const [px, pz] = toWorld(stand, 0, pitsDepth);
    plan.pads.push({ x: px, z: pz, w: 28, d: 6, rot: stand.rot, color: '#8f8064', alpha: 0.45 });
    plan.paths.push({ pts: [[px, pz], [sx, sz]], width: 1.6, alpha: 0.45 });
    const [ox, oz] = toWorld(stand, 16.5, pitsDepth - 0.5);
    if (edgeDist(ox, oz) > 4) {
      plan.container = { x: ox, z: oz, rot: stand.rot + Math.PI / 2 };
      plan.keepOut.push({ x: ox, z: oz, r: 3.5 });
      const [bx, bz] = shadowOffset(1.6);
      plan.blobs.push({ x: ox + bx, z: oz + bz, rx: 1.6, rz: 3.4, rot: stand.rot + Math.PI / 2, alpha: 0.5 });
    }
  }

  // --- torre de cronometragem junto à meta, do lado oposto ao palanque
  {
    const lx = track.leftX(0);
    const lz = track.leftZ(0);
    const toStand = (sx - track.px[0]) * lx + (sz - track.pz[0]) * lz;
    const side = toStand > 0 ? -1 : 1;
    for (const off of [hw + 2.6, hw + 3.6, hw + 5]) {
      const x = track.px[0] + lx * off * side;
      const z = track.pz[0] + lz * off * side;
      if (edgeDist(x, z) > 2) {
        plan.tower = { x, z, rot: Math.atan2(-lx * side, -lz * side) };
        plan.keepOut.push({ x, z, r: 1.5 });
        const [bx, bz] = shadowOffset(1.8);
        plan.blobs.push({ x: x + bx, z: z + bz, rx: 1.0, rz: 1.0, rot: 0, alpha: 0.5 });
        break;
      }
    }
  }

  // --- bandeiras de praia junto à meta
  for (const [ds, side] of [
    [-7, 1],
    [-3, 1],
    [4, -1],
    [-8, -1],
  ] as const) {
    const i = (Math.round(ds / (track.length / track.count)) + track.count) % track.count;
    const off = hw + 2.2;
    const x = track.px[i] + track.leftX(i) * off * side;
    const z = track.pz[i] + track.leftZ(i) * off * side;
    if (edgeDist(x, z) < 0.7) continue;
    plan.flags.push({ x, z, rot: track.headingAt(i) + (side > 0 ? 0 : Math.PI) });
  }

  // --- pilhas de pneus nas bermas (exterior das curvas)
  for (let i = 0; i < track.count; i += 37) {
    const side = rnd() > 0.5 ? 1 : -1;
    const off = hw + 0.7 + rnd() * 0.6;
    const x = track.px[i] + track.leftX(i) * off * side;
    const z = track.pz[i] + track.leftZ(i) * off * side;
    if (edgeDist(x, z) < 0.5 || plan.keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + 0.4)) continue;
    plan.tires.push({ x, z, h: 1 + Math.floor(rnd() * 3), rot: rnd() * Math.PI });
  }

  // --- árvores: uma orla perto da vedação e uma mata ao longe
  const f = plan.fence;
  const blocked = (x: number, z: number, r: number) =>
    plan.keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + r) ||
    (x > f.minX - 2 && x < f.maxX + 2 && z > f.minZ - 2 && z < f.maxZ + 2);
  const near = plan.trees;
  for (let tries = 0; tries < 1100 && near.length < 90; tries++) {
    // ponto num anel retangular entre 6 m e 30 m fora da vedação
    const a = rnd() * Math.PI * 2;
    const d = 8 + rnd() * rnd() * 26;
    const hx = (f.maxX - f.minX) / 2 + d;
    const hz = (f.maxZ - f.minZ) / 2 + d;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const k = 1 / Math.max(Math.abs(c) / hx, Math.abs(s) / hz);
    const x = cx + c * k + (rnd() - 0.5) * 3;
    const z = cz + s * k + (rnd() - 0.5) * 3;
    // não tapar a vista do palanque para a pista nem as boxes
    if (blocked(x, z, 3.5)) continue;
    if (plan.stand && Math.hypot(x - sx, z - sz) < 16) continue;
    near.push(treeSpot(x, z, 0.8 + rnd() * 0.8, rnd() < 0.55, rnd));
  }
  // sombras pintadas: a copa (elipse alongada na direção da sombra), deslocada com a
  // rotação de cada árvore, e o tronco
  for (const t of near) {
    const m = TREE_MODELS[t.model];
    const sc = t.s * m.scale;
    const c = Math.cos(t.rot);
    const sn = Math.sin(t.rot);
    const ox = (m.crown[0] * c + m.crown[2] * sn) * sc;
    const oz = (-m.crown[0] * sn + m.crown[2] * c) * sc;
    const [bx, bz] = shadowOffset(m.crown[1] * sc);
    const along = Math.atan2(bz, bx);
    const r = m.r * sc;
    // conífera: sombra em cone (mais comprida); folhosa: copa redonda
    const len = m.conifer ? r * 0.75 + Math.hypot(...shadowOffset(m.h * sc)) * 0.35 : r * 1.25;
    plan.blobs.push({ x: t.x + ox + bx, z: t.z + oz + bz, rx: len, rz: r * (m.conifer ? 0.75 : 0.95), rot: -along, alpha: m.conifer ? 0.5 : 0.42 });
    plan.blobs.push({ x: t.x, z: t.z, rx: 0.5 * sc, rz: 0.5 * sc, rot: 0, alpha: 0.35 });
  }
  for (let k = 0; k < 170; k++) {
    const a = (k / 170) * Math.PI * 2 + rnd() * 0.03;
    const r = radius + 42 + rnd() * 40;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    near.push(treeSpot(x, z, 1.4 + rnd() * 1.3, rnd() < 0.5, rnd));
  }

  planRocks(track, plan, edgeDist, mulberry32(11));
  return plan;
}

/**
 * Cruzamentos em dois níveis: zonas sem cenário ao longo do troço elevado
 * (rampas, pilares) e do túnel, e a sombra do tabuleiro e do túnel pintada no
 * chão (as sombras em tempo real só existem perto do carro).
 */
function planCrossings(track: Track, plan: EnvPlan): void {
  const n = track.count;
  const spacing = track.length / n;
  const hw = track.halfWidth;
  for (const c of track.crossings) {
    const step = Math.max(1, Math.round(1 / spacing));
    for (let i = c.deckFrom; i !== c.deckTo; i = (i + step) % n) {
      if (track.along(i, c.deckTo) < spacing * step) break;
      plan.keepOut.push({ x: track.px[i], z: track.pz[i], r: hw + 0.9 });
      const h = track.py[i];
      if (h < 0.05) continue;
      const [bx, bz] = shadowOffset(h);
      plan.blobs.push({ x: track.px[i] + bx, z: track.pz[i] + bz, rx: 0.9, rz: hw + 0.3, rot: track.headingAt(i), alpha: 0.32 * Math.min(1, h / 0.4) });
    }
    const half = Math.round(track.disc.track.tunnelLength / 2 / spacing);
    for (let k = -half; k <= half; k += step) {
      const i = (c.lower + k + n) % n;
      plan.keepOut.push({ x: track.px[i], z: track.pz[i], r: hw + 1.2 });
      const [bx, bz] = shadowOffset(c.upperY);
      plan.blobs.push({ x: track.px[i] + bx, z: track.pz[i] + bz, rx: 0.9, rz: hw + 0.6, rot: track.headingAt(i), alpha: 0.4 });
    }
  }
}

function treeSpot(x: number, z: number, s: number, pine: boolean, rnd: () => number): TreeSpot {
  const tint = rnd();
  const variant = rnd() < 0.5 ? 0 : 1;
  const model = (pine ? 2 : 0) + variant;
  return { x, z, s, pine, tint, model, rot: rnd() * Math.PI * 2 };
}

/**
 * Pedras: pequenas nas bermas (por fora das barreiras, mais nas curvas, onde os
 * pilotos cortam), penedos junto à vedação, nos cantos das boxes e no meio das árvores.
 */
function planRocks(track: Track, plan: EnvPlan, edgeDist: (x: number, z: number) => number, rnd: () => number): void {
  const hw = track.halfWidth;
  const rocks = plan.rocks;
  const f = plan.fence;
  const near = (x: number, z: number, r: number) =>
    plan.keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + r) ||
    plan.tires.some((t) => Math.hypot(x - t.x, z - t.z) < 0.6 + r) ||
    plan.flags.some((t) => Math.hypot(x - t.x, z - t.z) < 0.6 + r) ||
    (plan.tower != null && Math.hypot(x - plan.tower.x, z - plan.tower.z) < 1.6 + r) ||
    rocks.some((o) => Math.hypot(x - o.x, z - o.z) < (o.size + r * 2) * 0.55);
  const inFence = (x: number, z: number, m: number) => x > f.minX - m && x < f.maxX + m && z > f.minZ - m && z < f.maxZ + m;
  const add = (x: number, z: number, size: number, boulder: boolean) => {
    rocks.push({ x, z, size, rot: rnd() * Math.PI * 2, boulder, variant: Math.floor(rnd() * 1000) });
    // sombra de contacto (as pedras não projetam sombras em tempo real)
    const [bx, bz] = shadowOffset(size * 0.22);
    plan.blobs.push({ x: x + bx, z: z + bz, rx: size * 0.62, rz: size * 0.55, rot: rnd() * 3, alpha: 0.55 });
  };

  // curvatura com sinal por amostra (+ = curva à esquerda)
  const n = track.count;
  const ds = track.length / n;
  const curv = (i: number) => {
    const a = (i - 3 + n) % n;
    const b = (i + 3) % n;
    return ((track.tx[b] - track.tx[a]) * track.leftX(i) + (track.tz[b] - track.tz[a]) * track.leftZ(i)) / (6 * ds);
  };
  // bermas: grupos de 1–3 pedras a cada ~4 m, sobretudo por fora das curvas
  const step = Math.max(1, Math.round(4 / ds));
  for (let i = 0; i < n; i += step) {
    const k = curv(i);
    const outside = k > 0 ? -1 : 1;
    if (Math.abs(k) < 0.04 && rnd() < 0.6) continue;
    const side = Math.abs(k) > 0.04 && rnd() < 0.8 ? outside : rnd() < 0.5 ? 1 : -1;
    const count = 1 + Math.floor(rnd() * rnd() * 3);
    for (let c = 0; c < count; c++) {
      const size = 0.16 + rnd() * rnd() * 0.45;
      const off = hw + 0.45 + size * 0.5 + rnd() * rnd() * 2.2;
      const j = (i + Math.round((rnd() - 0.5) * 6)) % n;
      const x = track.px[j] + track.leftX(j) * off * side + (rnd() - 0.5) * 0.3;
      const z = track.pz[j] + track.leftZ(j) * off * side + (rnd() - 0.5) * 0.3;
      // longe de qualquer troço da pista (nunca ao alcance do carro) e dentro da vedação
      if (edgeDist(x, z) < 0.35 + size * 0.6 || !inFence(x, z, -0.4) || near(x, z, size * 0.5)) continue;
      add(x, z, size, false);
    }
  }

  // penedos encostados à vedação, por fora (não nas aberturas nem atrás do palanque)
  const perim = 2 * (f.maxX - f.minX + f.maxZ - f.minZ);
  for (let k = 0; k < 40 && rocks.filter((r) => r.boulder).length < 14; k++) {
    let t = rnd() * perim;
    let x: number;
    let z: number;
    const out = 0.9 + rnd() * 2.5;
    const w = f.maxX - f.minX;
    const h = f.maxZ - f.minZ;
    if (t < w) [x, z] = [f.minX + t, f.minZ - out];
    else if ((t -= w) < h) [x, z] = [f.maxX + out, f.minZ + t];
    else if ((t -= h) < w) [x, z] = [f.maxX - t, f.maxZ + out];
    else [x, z] = [f.minX - out, f.maxZ - (t - w)];
    const size = 0.7 + rnd() * 0.9;
    if (f.gaps.some((g) => Math.hypot(x - g.x, z - g.z) < g.r + 3) || near(x, z, size * 0.5)) continue;
    if (edgeDist(x, z) < 1.5) continue;
    add(x, z, size, true);
    // pedras pequenas à volta do penedo
    for (let c = 0; c < 2; c++) {
      const a = rnd() * Math.PI * 2;
      const d = size * 0.6 + 0.2 + rnd() * 0.4;
      const sx = x + Math.cos(a) * d;
      const sz = z + Math.sin(a) * d;
      const ss = 0.18 + rnd() * 0.25;
      if (!near(sx, sz, ss * 0.5) && !inFence(sx, sz, 0.3)) add(sx, sz, ss, false);
    }
  }

  // cantos do chão das boxes
  if (plan.stand && plan.pits.length) {
    for (const lx of [-15.5, 15.5, -14.5, 14.8]) {
      for (const lz of [-11.5, -4.6]) {
        if (rnd() < 0.45) continue;
        const [x, z] = toWorld(plan.stand, lx + (rnd() - 0.5) * 1.5, lz + (rnd() - 0.5) * 1.0);
        const size = 0.35 + rnd() * 0.5;
        if (edgeDist(x, z) < 1.5 || near(x, z, size * 0.5)) continue;
        add(x, z, size, size > 0.6);
      }
    }
  }

  // penedos no meio das árvores (fora da vedação)
  for (let k = 0, placed = 0; k < 60 && placed < 24; k++) {
    const t = plan.trees[Math.floor(rnd() * Math.min(plan.trees.length, 90))];
    if (!t) break;
    const a = rnd() * Math.PI * 2;
    const d = 2.5 + rnd() * 4;
    const x = t.x + Math.cos(a) * d;
    const z = t.z + Math.sin(a) * d;
    const size = 0.5 + rnd() * 1.2;
    if (inFence(x, z, 1) || near(x, z, size * 0.5)) continue;
    if (plan.stand && Math.hypot(x - plan.stand.x, z - plan.stand.z) < 14) continue;
    add(x, z, size, true);
    placed++;
  }
}
