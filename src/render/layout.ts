import { raceSpeed } from './trackWear';
import { type BuildingKind, type HallDef, type PavedKind, type Track, type TrackQuery, type VenueAreaKind } from '../track/track';
import { hallWorld } from '../track/hall';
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
  /** kart: mastros com bandeiras retangulares (junto à torre) */
  flagPoles: Frame[];
  /** kart: manga de vento */
  windsock: Frame | null;
  /** kart: postos de comissários (o +Z local aponta para a pista) e número do posto */
  marshals: (Frame & { num: number })[];
  /** kart: placas de distância antes das travagens (o +Z local aponta para quem chega) */
  brakeBoards: (Frame & { label: string })[];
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
  /** altura da vedação (m) */
  fenceHeight: number;
  /** kart: bancada de espetadores (o +Z local aponta para a pista) e comprimento (m) */
  grandstand: (Frame & { length: number }) | null;
  /** kart: bancadas descobertas de alumínio junto às curvas (o +Z local aponta para a pista) */
  stands: (Frame & { length: number; ad: number })[];
  /** kart: tendas das equipas no paddock */
  kartPits: (Frame & { color: string })[];
  /** edifícios do recinto (TrackDef.venue) */
  buildings: { pts: [number, number][]; height: number; roof: string; wall: string; kind?: BuildingKind; tower?: boolean; name?: string }[];
  /** áreas pavimentadas pintadas no chão */
  paved: { pts: [number, number][]; color: string; kind?: PavedKind }[];
  /** faixas pavimentadas pintadas no chão, já cortadas onde entram na escapatória da pista */
  lanes: { pts: [number, number][]; width: number; color: string }[];
  /** kart: zona pintada com mais detalhe no chão (pista, paddock e edifícios encostados) */
  near: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
  /** vedação do recinto em polígono (em vez do retângulo `fence`) */
  fencePoly: [number, number][] | null;
  /** usos do solo à volta (pintados no chão) */
  areas: { kind: VenueAreaKind; pts: [number, number][] }[];
  /** filas de painéis solares (centro, comprimento, largura, rotação em Y do eixo comprido) */
  solarRows: { x: number; z: number; len: number; w: number; rot: number }[];
  /** filas de cepas das vinhas (centro, comprimento, rotação em Y) */
  /** filas das vinhas (e dos pomares, `orchard`) */
  vineRows: { x: number; z: number; len: number; rot: number; orchard?: boolean }[];
  /** kart: portões onde as vias cruzam a vedação (centro, direção da vedação, largura) */
  gates: { x: number; z: number; rot: number; w: number }[];
  /** kart: pista coberta (pavilhão [x0, z0, x1, z1] e altura): sem vedação, árvores, colinas nem bandeiras */
  indoor: { hall: [number, number, number, number]; height: number } | null;
  /** kart: pavilhão por onde passa parte da pista (TrackVenue.hall); o chão dele fica em `paved` */
  hall: HallDef | null;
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
    flagPoles: [],
    windsock: null,
    marshals: [],
    brakeBoards: [],
    tires: [],
    fence: { minX: minX - 4.5, maxX: maxX + 4.5, minZ: minZ - 4.5, maxZ: maxZ + 4.5, gaps: [] },
    trees: [],
    rocks: [],
    blobs: [],
    pads: [],
    paths: [],
    keepOut: [],
    fenceHeight: 1.0,
    grandstand: null,
    stands: [],
    kartPits: [],
    buildings: [],
    paved: [],
    lanes: [],
    near: null,
    fencePoly: null,
    areas: [],
    solarRows: [],
    vineRows: [],
    gates: [],
    indoor: track.def.discipline === 'kart' ? track.def.venue?.indoor ?? null : null,
    hall: track.def.discipline === 'kart' ? track.def.venue?.hall ?? null : null,
  };

  // --- ponte e túnel: nada de cenário por baixo ou encostado; sombra pintada no chão
  planCrossings(track, plan);

  // kart: recinto à escala de um kartódromo (bancada, paddock, edifícios reais)
  if (track.disc.id === 'kart') {
    planKartVenue(track, plan, edgeDist, rnd);
    return plan;
  }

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
    plan.flagPoles.some((t) => Math.hypot(x - t.x, z - t.z) < 0.8 + r) ||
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

// ---------------------------------------------------------------------------
// Kart: kartódromo

/** medidas do recinto de um kartódromo */
const KART_VENUE = {
  /** m entre as barreiras e a vedação */
  fence: 15,
  fenceHeight: 2,
  /** bancada por omissão (sem `venue.grandstand`) */
  standLength: 20,
  /** paddock por omissão: atrás da bancada */
  paddockBack: 18,
  tent: 5,
};

const TENT_COLORS = ['#c8302a', '#1d4f91', '#e8e8e8', '#f2b705', '#1f8a4c', '#333a44', '#e86a1c', '#7a2a8c'];

/**
 * Recinto padrão de um kartódromo sem planta real: direção de prova com o último
 * piso envidraçado ao lado da bancada, secretariado do outro lado, fila de boxes
 * atrás do paddock, oficina, parque de estacionamento e paddock pavimentados, e o
 * caminho de acesso. Cada peça só entra se ficar longe da pista.
 */
function planDefaultFacility(plan: EnvPlan, stand: Frame, standLen: number, edgeDist: (x: number, z: number) => number): void {
  const rect = (cx: number, cz: number, w: number, d: number): [number, number][] =>
    [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => toWorld(stand, cx + x, cz + z));
  const clear = (pts: [number, number][], m: number) => pts.every(([x, z]) => edgeDist(x, z) > m) && edgeDist(...centre(pts)) > m;
  const side = standLen / 2;
  const add = (pts: [number, number][], height: number, kind: BuildingKind, name?: string, roof = '#d6d6d2', wall = '#ebe8e1') => {
    if (!clear(pts, 6)) return false;
    plan.buildings.push({ pts, height, roof, wall, kind, name });
    return true;
  };
  const pave = (pts: [number, number][], color: string, kind?: PavedKind) => {
    if (clear(pts, 4)) plan.paved.push({ pts, color, kind });
  };
  // pisos primeiro (pintados no chão, por baixo dos edifícios)
  pave(rect(6, -24, 64, 22), '#86847e', 'paddock');
  pave(rect(-side - 40, -24, 26, 32), '#5f6061', 'parking');
  pave(rect(side + 12, -8, 22, 14), '#8f8d87');
  pave(rect(-side - 16, -6, 28, 13), '#8f8d87');
  add(rect(side + 12, -8, 15, 9), 7.6, 'control', 'DIREÇÃO DE PROVA');
  add(rect(-side - 11, -6, 12, 8), 4.2, 'office', 'SECRETARIADO');
  add(rect(-side - 21, -6, 9, 6.5), 3.6, 'restaurant', 'BAR');
  add(rect(2, -40.5, 50, 7.5), 4.6, 'boxes', undefined, '#c9c9c4', '#e9e6de');
  add(rect(side + 42, -26, 16, 22), 7.2, 'pavilion', 'OFICINA', '#c4c8cc', '#e4e2dc');
  // acesso: do parque para fora do recinto
  const a = toWorld(stand, -side - 40, -40);
  const b = toWorld(stand, -side - 40, -110);
  if (edgeDist(...b) > 6) plan.lanes.push({ pts: [a, b], width: 6, color: '#55555a' });
}

/**
 * Bancadas descobertas junto às curvas mais fechadas, do lado de fora, viradas para o
 * vértice: só onde cabem (longe de qualquer troço, dentro da vedação, fora de edifícios,
 * pisos, vias, campos e de outras bancadas). Até três, das curvas com mais ângulo.
 */
function planOpenStands(track: Track, plan: EnvPlan, edgeDist: (x: number, z: number) => number): void {
  const n = track.count;
  const ds = track.length / n;
  const win = Math.max(1, Math.round(12 / ds));
  // ângulo de curva numa janela de ±12 m
  const turn = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let a = 0;
    for (let k = -win; k <= win; k++) a += track.curvature[(i + k + n) % n] * ds;
    turn[i] = a;
  }
  const cand: number[] = [];
  const step = Math.max(1, Math.round(4 / ds));
  for (let i = 0; i < n; i += step) {
    if (Math.abs(turn[i]) < 1.0) continue;
    let best = true;
    for (let k = -win * 2; k <= win * 2; k += step) if (Math.abs(turn[(i + k + n) % n]) > Math.abs(turn[i])) best = false;
    if (best) cand.push(i);
  }
  cand.sort((a, b) => Math.abs(turn[b]) - Math.abs(turn[a]));
  const f = plan.fence;
  const inFence = (x: number, z: number) =>
    plan.fencePoly ? inPolygon(x, z, plan.fencePoly) : x > f.minX + 3 && x < f.maxX - 3 && z > f.minZ + 3 && z < f.maxZ - 3;
  const fields = (track.def.venue?.areas ?? []).filter((a) => a.kind !== 'grassland' && a.kind !== 'meadow');
  const others: [number, number][] = plan.grandstand ? [[plan.grandstand.x, plan.grandstand.z]] : [];
  const DEPTH = 3.75;
  for (const i of cand) {
    if (plan.stands.length >= 3) break;
    const side = turn[i] > 0 ? -1 : 1;
    let placed = false;
    for (const len of [14, 10]) {
      for (const gap of [6, 9, 13]) {
        const off = track.barrierAt(i, side) + gap + DEPTH / 2;
        const x = track.px[i] + track.leftX(i) * off * side;
        const z = track.pz[i] + track.leftZ(i) * off * side;
        const fr: Frame = { x, z, rot: Math.atan2(track.px[i] - x, track.pz[i] - z) };
        if (others.some(([ox, oz]) => Math.hypot(ox - x, oz - z) < 45)) continue;
        let ok = true;
        for (let lx = -len / 2 - 1; lx <= len / 2 + 1.01 && ok; lx += 1.5) {
          for (let lz = -DEPTH / 2 - 1.5; lz <= DEPTH / 2 + 0.51 && ok; lz += 1.25) {
            const [wx, wz] = toWorld(fr, lx, lz);
            if (edgeDist(wx, wz) < 4 || !inFence(wx, wz) || onVenue(plan, wx, wz, 2)) ok = false;
            else if (plan.keepOut.some((k) => Math.hypot(wx - k.x, wz - k.z) < k.r + 0.5)) ok = false;
            else if (plan.lanes.some((l) => polylineDist(wx, wz, l.pts) < l.width / 2 + 1)) ok = false;
            else if (fields.some((a) => inPolygon(wx, wz, a.pts))) ok = false;
          }
        }
        if (!ok) continue;
        plan.stands.push({ ...fr, length: len, ad: plan.stands.length });
        others.push([x, z]);
        plan.keepOut.push({ x, z, r: len / 2 + 1.5 });
        const [bx, bz] = shadowOffset(2);
        plan.blobs.push({ x: x + bx, z: z + bz, rx: len / 2 + 0.3, rz: 2.2, rot: fr.rot, alpha: 0.35 });
        plan.pads.push({ x, z, w: len + 2.5, d: DEPTH + 2.5, rot: fr.rot, color: '#8f8a7c', alpha: 0.45 });
        placed = true;
        break;
      }
      if (placed) break;
    }
  }
}

/** portões: cada cruzamento de uma via com a vedação abre a rede (com folga) e leva um portão de correr */
function planGates(plan: EnvPlan): void {
  const f = plan.fence;
  const poly: [number, number][] = plan.fencePoly ?? [[f.minX, f.minZ], [f.maxX, f.minZ], [f.maxX, f.maxZ], [f.minX, f.maxZ]];
  for (const l of plan.lanes) {
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const [ax, az] = l.pts[i];
      const [bx, bz] = l.pts[i + 1];
      for (let k = 0; k < poly.length; k++) {
        const [cx, cz] = poly[k];
        const [dx, dz] = poly[(k + 1) % poly.length];
        const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
        if (Math.abs(den) < 1e-9) continue;
        const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
        const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        if (plan.gates.some((g) => Math.hypot(g.x - x, g.z - z) < 8)) continue;
        // largura medida ao longo da vedação (a via pode cruzá-la de esguelha)
        const fx = dx - cx, fz = dz - cz;
        const fl = Math.hypot(fx, fz) || 1;
        const lx = bx - ax, lz = bz - az;
        const ll = Math.hypot(lx, lz) || 1;
        const sin = Math.abs((fx * lz - fz * lx) / (fl * ll));
        const w = Math.min(14, l.width / Math.max(0.35, sin) + 1);
        plan.gates.push({ x, z, rot: Math.atan2(-fz, fx), w });
        f.gaps.push({ x, z, r: w / 2 + 0.6 });
      }
    }
  }
}

function centre(pts: [number, number][]): [number, number] {
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

/** ponto dentro de um polígono (par-ímpar) */
export function inPolygon(x: number, z: number, pts: [number, number][]): boolean {
  let c = false;
  for (let i = 0, k = pts.length - 1; i < pts.length; k = i++) {
    const [xi, zi] = pts[i];
    const [xk, zk] = pts[k];
    if (zi > z !== zk > z && x < ((xk - xi) * (z - zi)) / (zk - zi) + xi) c = !c;
  }
  return c;
}

/** distância de um ponto a uma linha poligonal */
function polylineDist(x: number, z: number, pts: [number, number][]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    d = Math.min(d, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return d;
}

/** caixas (com folga) das peças do recinto, para o teste rápido de `onVenue` */
const venueBoxes = new WeakMap<object, [number, number, number, number]>();
function boxOf(o: { pts: [number, number][] }, grow: number): [number, number, number, number] {
  let b = venueBoxes.get(o);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, z] of o.pts) b = [Math.min(b[0], x), Math.min(b[1], z), Math.max(b[2], x), Math.max(b[3], z)];
    b = [b[0] - grow, b[1] - grow, b[2] + grow, b[3] + grow];
    venueBoxes.set(o, b);
  }
  return b;
}
const inBox = (b: [number, number, number, number], x: number, z: number, m: number) => x > b[0] - m && x < b[2] + m && z > b[1] - m && z < b[3] + m;

/** em cima de um edifício, de uma área pavimentada ou de uma faixa do recinto */
export function onVenue(plan: EnvPlan, x: number, z: number, margin = 0): boolean {
  // pavilhão: fora dele, ou encostado às paredes, não há lugar
  if (plan.indoor) {
    const [x0, z0, x1, z1] = plan.indoor.hall;
    const m = 1.5 + margin;
    if (x < x0 + m || x > x1 - m || z < z0 + m || z > z1 - m) return true;
  }
  return (
    plan.buildings.some((b) => inBox(boxOf(b, 0), x, z, 0) && inPolygon(x, z, b.pts)) ||
    plan.paved.some((p) => inBox(boxOf(p, 0), x, z, 0) && inPolygon(x, z, p.pts)) ||
    plan.lanes.some((l) => inBox(boxOf(l, l.width / 2), x, z, margin) && polylineDist(x, z, l.pts) < l.width / 2 + margin)
  );
}

/**
 * Kartódromo: a vedação a 15 m das barreiras (a abraçar também o paddock e os
 * edifícios encostados à pista), a bancada de espetadores no lugar do palanque
 * dos pilotos RC (a câmara "palanque" fica no topo dela), as tendas das equipas
 * no paddock, os edifícios, os pisos e as árvores reais do `venue` quando a
 * pista os tem. Sem `venue` (pista de teste) a bancada fica no `driverStand` e
 * o paddock atrás dela.
 */
function planKartVenue(track: Track, plan: EnvPlan, edgeDist: (x: number, z: number) => number, rnd: () => number): void {
  const V = KART_VENUE;
  const venue = track.def.venue;
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  plan.fenceHeight = V.fenceHeight;

  // --- recinto real: edifícios, pisos e faixas (cortadas onde entram na escapatória)
  for (const b of venue?.buildings ?? []) {
    plan.buildings.push({ pts: b.pts, height: b.height, roof: b.roof ?? '#d8d8d4', wall: b.wall ?? '#e4e1da', kind: b.kind, tower: b.tower, name: b.name });
  }
  for (const p of venue?.paved ?? []) plan.paved.push({ pts: p.pts, color: p.color, kind: p.kind });
  // pavilhão parcial: chão de betão afagado (sem relva, árvores nem adereços lá dentro)
  if (plan.hall) {
    const h = plan.hall;
    plan.paved.push({ pts: [hallWorld(h, 0, 0), hallWorld(h, h.w, 0), hallWorld(h, h.w, h.d), hallWorld(h, 0, h.d)], color: '#8a8883' });
  }
  const outside = (x: number, z: number) => {
    track.query(x, z, -1, q);
    return Math.abs(q.lateral) > track.barrierAt(q.index, q.lateral > 0 ? 1 : -1) + 0.4;
  };
  for (const l of venue?.lanes ?? []) {
    const pts = l.closed ? [...l.pts, l.pts[0]] : l.pts;
    let run: [number, number][] = [];
    const flush = () => {
      if (run.length > 1) plan.lanes.push({ pts: run, width: l.width, color: l.color });
      run = [];
    };
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
      for (let k = 0; k <= m; k++) {
        if (k === 0 && i > 0) continue;
        const x = ax + ((bx - ax) * k) / m;
        const z = az + ((bz - az) * k) / m;
        if (outside(x, z)) run.push([x, z]);
        else flush();
      }
    }
    flush();
  }

  // --- bancada: a do recinto, ou no driverStand virada para o centro
  const { cx, cz } = plan;
  const sd = track.def.driverStand;
  const g = venue?.grandstand ?? { at: sd ?? [cx, plan.minZ - 12], length: V.standLength, facing: [cx, cz] as [number, number] };
  const [gx, gz] = g.at;
  const stand: Frame = { x: gx, z: gz, rot: Math.atan2(g.facing[0] - gx, g.facing[1] - gz) };
  const indoor = plan.indoor;
  if (!indoor) {
    plan.grandstand = { ...stand, length: g.length };
    plan.keepOut.push({ x: gx, z: gz, r: g.length / 2 + 1.5 });
  }
  if (!indoor) {
    const [bx, bz] = shadowOffset(3);
    plan.blobs.push({ x: gx + bx, z: gz + bz, rx: g.length / 2 + 0.5, rz: 3.2, rot: stand.rot, alpha: 0.5 });
    plan.pads.push({ x: gx, z: gz, w: g.length + 3, d: 7, rot: stand.rot, color: '#8f8a7c', alpha: 0.5 });
  }

  // --- paddock: tendas das equipas numa fila, viradas para a pista
  const pd = venue?.paddock ?? (() => {
    const [x, z] = toWorld(stand, 0, -V.paddockBack);
    return { at: [x, z] as [number, number], w: 48, d: 10, rot: stand.rot, tents: 7 };
  })();
  const pf: Frame = { x: pd.at[0], z: pd.at[1], rot: pd.rot };
  if (!indoor && !venue?.paved?.length) plan.pads.push({ x: pf.x, z: pf.z, w: pd.w + 6, d: pd.d + 6, rot: pf.rot, color: '#7d7a74', alpha: 0.6 });
  const gap = pd.w / Math.max(1, pd.tents);
  for (let k = 0; k < (indoor ? 0 : pd.tents); k++) {
    const lx = -pd.w / 2 + gap * (k + 0.5);
    const [x, z] = toWorld(pf, lx, 0);
    if (edgeDist(x, z) < 4) continue;
    const color = TENT_COLORS[Math.floor(rnd() * TENT_COLORS.length)];
    plan.kartPits.push({ x, z, rot: pf.rot + (rnd() - 0.5) * 0.04, color });
    plan.keepOut.push({ x, z, r: V.tent * 0.75 });
    const [bx, bz] = shadowOffset(2.6);
    plan.blobs.push({ x: x + bx, z: z + bz, rx: V.tent * 0.55, rz: V.tent * 0.55, rot: pf.rot, alpha: 0.45 });
  }

  // --- pista sem recinto real (pista de teste): um recinto padrão à volta da bancada
  if (!venue) planDefaultFacility(plan, stand, g.length, edgeDist);

  // --- vedação: as barreiras + o paddock, a bancada e os edifícios encostados à pista
  let fx0 = plan.minX, fx1 = plan.maxX, fz0 = plan.minZ, fz1 = plan.maxZ;
  const grow = (x: number, z: number) => {
    fx0 = Math.min(fx0, x); fx1 = Math.max(fx1, x);
    fz0 = Math.min(fz0, z); fz1 = Math.max(fz1, z);
  };
  const nearTrack = (pts: [number, number][]) =>
    pts.some(([x, z]) => x > plan.minX - 30 && x < plan.maxX + 30 && z > plan.minZ - 30 && z < plan.maxZ + 30);
  for (const k of [...plan.kartPits, stand]) grow(k.x, k.z);
  for (const b of plan.buildings) if (nearTrack(b.pts)) b.pts.forEach(([x, z]) => grow(x, z));
  for (const p of plan.paved) if (nearTrack(p.pts)) p.pts.forEach(([x, z]) => grow(x, z));
  plan.fence = { minX: fx0 - V.fence, maxX: fx1 + V.fence, minZ: fz0 - V.fence, maxZ: fz1 + V.fence, gaps: [] };
  plan.near = { minX: plan.fence.minX, maxX: plan.fence.maxX, minZ: plan.fence.minZ, maxZ: plan.fence.maxZ };
  // recinto real: a vedação segue o limite do recinto
  if (venue?.boundary?.length) {
    const b = venue.boundary;
    plan.fencePoly = b;
    plan.fence = {
      minX: Math.min(...b.map((p) => p[0])),
      maxX: Math.max(...b.map((p) => p[0])),
      minZ: Math.min(...b.map((p) => p[1])),
      maxZ: Math.max(...b.map((p) => p[1])),
      gaps: [],
    };
  }
  // pavilhão: a "vedação" são as paredes (não se desenha à parte)
  if (indoor) {
    const [x0, z0, x1, z1] = indoor.hall;
    plan.fence = { minX: x0, maxX: x1, minZ: z0, maxZ: z1, gaps: [] };
    plan.near = { minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
  } else planOpenStands(track, plan, edgeDist);
  planGates(plan);
  planSurroundings(track, plan);
  // o centro do recinto passa a ser o da vedação: as colinas e a mata do horizonte ficam para lá dela
  plan.cx = (plan.fence.minX + plan.fence.maxX) / 2;
  plan.cz = (plan.fence.minZ + plan.fence.maxZ) / 2;
  plan.radius = Math.hypot(plan.fence.maxX - plan.fence.minX, plan.fence.maxZ - plan.fence.minZ) / 2;

  // --- painel de cronometragem junto à meta, do lado oposto à bancada
  {
    const lx = track.leftX(0);
    const lz = track.leftZ(0);
    const toStand = (gx - track.px[0]) * lx + (gz - track.pz[0]) * lz;
    const side = toStand > 0 ? -1 : 1;
    const b = track.barrierAt(0, side);
    for (const off of [b + 2.6, b + 3.6, b + 5]) {
      const x = track.px[0] + lx * off * side;
      const z = track.pz[0] + lz * off * side;
      if (edgeDist(x, z) > 2 && !onVenue(plan, x, z, 1)) {
        plan.tower = { x, z, rot: Math.atan2(-lx * side, -lz * side) };
        plan.keepOut.push({ x, z, r: 1.5 });
        const [bx, bz] = shadowOffset(1.8);
        plan.blobs.push({ x: x + bx, z: z + bz, rx: 1.0, rz: 1.0, rot: 0, alpha: 0.5 });
        break;
      }
    }
  }

  // --- mastros com bandeiras e manga de vento, em fila atrás da torre (por fora das
  //     barreiras, longe de edifícios e tendas), alinhados com a reta da meta; não num pavilhão
  if (plan.tower && !indoor) {
    const t = plan.tower;
    const tx = track.tx[0];
    const tz = track.tz[0];
    // "para trás" da torre = para longe da pista
    const bx = -Math.sin(t.rot);
    const bz = -Math.cos(t.rot);
    const free = (x: number, z: number) =>
      edgeDist(x, z) > 3 && !onVenue(plan, x, z, 1.5) && !plan.keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + 0.6);
    for (const back of [3, 5, 7]) {
      const spots = [-6, -8.5, -11].map((d) => [t.x + tx * d + bx * back, t.z + tz * d + bz * back] as const);
      if (!spots.every(([x, z]) => free(x, z))) continue;
      for (const [x, z] of spots) {
        plan.flagPoles.push({ x, z, rot: 0 });
        plan.keepOut.push({ x, z, r: 0.8 });
      }
      break;
    }
    for (const [d, back] of [
      [7, 3],
      [9, 5],
      [-15, 4],
      [12, 6],
    ] as const) {
      const x = t.x + tx * d + bx * back;
      const z = t.z + tz * d + bz * back;
      if (!free(x, z)) continue;
      plan.windsock = { x, z, rot: 0 };
      plan.keepOut.push({ x, z, r: 0.8 });
      break;
    }
  }

  // --- bandeiras junto à meta, por fora das barreiras
  for (const [ds, side] of [
    [-14, 1],
    [-6, 1],
    [8, -1],
    [-16, -1],
  ] as const) {
    const i = (Math.round(ds / (track.length / track.count)) + track.count) % track.count;
    const off = track.barrierAt(i, side) + 2.2;
    const x = track.px[i] + track.leftX(i) * off * side;
    const z = track.pz[i] + track.leftZ(i) * off * side;
    if (indoor || edgeDist(x, z) < 0.7 || onVenue(plan, x, z)) continue;
    plan.flags.push({ x, z, rot: track.headingAt(i) + (side > 0 ? 0 : Math.PI) });
  }

  planTrackside(track, plan, edgeDist);

  // --- pilhas de pneus de reserva por fora das barreiras
  for (let i = 0; i < track.count; i += 97) {
    const side = rnd() > 0.5 ? 1 : -1;
    const off = track.barrierAt(i, side) + 1.2 + rnd() * 1.5;
    const x = track.px[i] + track.leftX(i) * off * side;
    const z = track.pz[i] + track.leftZ(i) * off * side;
    if (edgeDist(x, z) < 0.8 || onVenue(plan, x, z) || plan.keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + 0.4)) continue;
    plan.tires.push({ x, z, h: 2 + Math.floor(rnd() * 3), rot: rnd() * Math.PI });
  }

  // --- árvores: as reais do recinto, ou uma orla junto à vedação; e uma mata ao longe
  const f = plan.fence;
  const trees = plan.trees;
  if (indoor) return;
  if (venue?.trees?.length) {
    // montado: sobreiros espalhados na relva seca, fora do retângulo das árvores reais
    const cover = venue.treesCover;
    const covered = (x: number, z: number) => cover != null && x > cover[0] && x < cover[2] && z > cover[1] && z < cover[3];
    for (const a of plan.areas) {
      if (a.kind !== 'grassland' && a.kind !== 'meadow') continue;
      const xs = a.pts.map((p) => p[0]);
      const zs = a.pts.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
      const count = Math.min(900, Math.round(((x1 - x0) * (z1 - z0)) / (a.kind === 'meadow' ? 2500 : 650)));
      for (let k = 0; k < count; k++) {
        const x = x0 + rnd() * (x1 - x0);
        const z = z0 + rnd() * (z1 - z0);
        if (!inPolygon(x, z, a.pts) || covered(x, z) || onVenue(plan, x, z, 2) || edgeDist(x, z) < 4) continue;
        if (plan.areas.some((o) => (o.kind === 'vineyard' || o.kind === 'orchard' || o.kind === 'solar') && inPolygon(x, z, o.pts))) continue;
        const t = treeSpot(x, z, 1, false, rnd);
        t.s = 1.1 + rnd() * 0.9;
        trees.push(t);
      }
    }
    for (const [x, z, r] of venue.trees) {
      // longe das barreiras (e de outro troço), fora dos edifícios e dos pisos
      if (edgeDist(x, z) < Math.max(1.5, r * 0.6) || onVenue(plan, x, z, 0.5)) continue;
      if (plan.keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + r * 0.5)) continue;
      const t = treeSpot(x, z, 1, rnd() < 0.15, rnd);
      // escala pelo raio da copa medido
      t.s = Math.max(0.6, Math.min(2.2, r / (TREE_MODELS[t.model].r * TREE_MODELS[t.model].scale)));
      trees.push(t);
    }
  } else {
    for (let tries = 0; tries < 1500 && trees.length < 120; tries++) {
      const a = rnd() * Math.PI * 2;
      const d = 6 + rnd() * rnd() * 40;
      const hx = (f.maxX - f.minX) / 2 + d;
      const hz = (f.maxZ - f.minZ) / 2 + d;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const k = 1 / Math.max(Math.abs(c) / hx, Math.abs(sn) / hz);
      const x = (f.minX + f.maxX) / 2 + c * k + (rnd() - 0.5) * 4;
      const z = (f.minZ + f.maxZ) / 2 + sn * k + (rnd() - 0.5) * 4;
      if (x > f.minX - 3 && x < f.maxX + 3 && z > f.minZ - 3 && z < f.maxZ + 3) continue;
      trees.push(treeSpot(x, z, 1 + rnd() * 0.9, rnd() < 0.5, rnd));
    }
  }
  for (const t of trees) {
    const m = TREE_MODELS[t.model];
    const sc = t.s * m.scale;
    const [bx, bz] = shadowOffset(m.crown[1] * sc);
    const along = Math.atan2(bz, bx);
    const r = m.r * sc;
    const len = m.conifer ? r * 0.75 + Math.hypot(...shadowOffset(m.h * sc)) * 0.35 : r * 1.25;
    plan.blobs.push({ x: t.x + bx, z: t.z + bz, rx: len, rz: r * (m.conifer ? 0.75 : 0.95), rot: -along, alpha: m.conifer ? 0.5 : 0.42 });
    plan.blobs.push({ x: t.x, z: t.z, rx: 0.5 * sc, rz: 0.5 * sc, rot: 0, alpha: 0.35 });
  }
  // mata do horizonte (os recintos com usos do solo já têm o montado à volta)
  for (let k = 0; k < (plan.areas.length ? 0 : 220); k++) {
    const a = (k / 220) * Math.PI * 2 + rnd() * 0.03;
    const r = plan.radius + 30 + rnd() * 60;
    const x = plan.cx + Math.cos(a) * r;
    const z = plan.cz + Math.sin(a) * r;
    if (onVenue(plan, x, z, 2)) continue;
    trees.push(treeSpot(x, z, 1.5 + rnd() * 1.3, rnd() < 0.5, rnd));
  }
}

/**
 * Arredores de um recinto real: usos do solo (pintados no chão pelo ground.ts),
 * as filas de cepas das vinhas (a cada 2,8 m, ao longo do lado mais comprido de
 * cada vinha) e as filas de painéis da central solar.
 */
function planSurroundings(track: Track, plan: EnvPlan): void {
  const venue = track.def.venue;
  for (const a of venue?.areas ?? []) plan.areas.push({ kind: a.kind, pts: a.pts });
  for (const r of venue?.solarRows ?? []) {
    // eixo comprido do retângulo
    let best = 0, bl = 0;
    for (let i = 0; i < r.length; i++) {
      const [ax, az] = r[i];
      const [bx, bz] = r[(i + 1) % r.length];
      const l = Math.hypot(bx - ax, bz - az);
      if (l > bl) [bl, best] = [l, i];
    }
    const [ax, az] = r[best];
    const [bx, bz] = r[(best + 1) % r.length];
    const cx = r.reduce((s, p) => s + p[0], 0) / r.length;
    const cz = r.reduce((s, p) => s + p[1], 0) / r.length;
    let w = 0;
    for (const [x, z] of r) w = Math.max(w, Math.abs(((x - ax) * (bz - az) - (z - az) * (bx - ax)) / bl));
    plan.solarRows.push({ x: cx, z: cz, len: bl, w: Math.min(6, w * 0.7), rot: Math.atan2(-(bz - az), bx - ax) });
  }
  // em encosta as filas partem-se em troços curtos, para cada um assentar no terreno
  const maxRow = track.def.venue?.relief ? 12 : Infinity;
  for (const a of plan.areas) {
    if (a.kind !== 'vineyard' && a.kind !== 'orchard') continue;
    const orchard = a.kind === 'orchard';
    const P = a.pts;
    let best = 0, bl = 0;
    for (let i = 0; i < P.length; i++) {
      const l = Math.hypot(P[(i + 1) % P.length][0] - P[i][0], P[(i + 1) % P.length][1] - P[i][1]);
      if (l > bl) [bl, best] = [l, i];
    }
    const dx = (P[(best + 1) % P.length][0] - P[best][0]) / bl;
    const dz = (P[(best + 1) % P.length][1] - P[best][1]) / bl;
    // coordenadas ao longo (u) e de través (v) das filas
    const us = P.map(([x, z]) => x * dx + z * dz);
    const vs = P.map(([x, z]) => -x * dz + z * dx);
    const v0 = Math.min(...vs), v1 = Math.max(...vs);
    const step = orchard ? 4.5 : 2.8;
    for (let v = v0 + step / 2; v < v1; v += step) {
      // interseções da linha v = const com o polígono, aos pares
      const cuts: number[] = [];
      for (let i = 0; i < P.length; i++) {
        const j = (i + 1) % P.length;
        if (vs[i] > v === vs[j] > v) continue;
        cuts.push(us[i] + ((v - vs[i]) / (vs[j] - vs[i])) * (us[j] - us[i]));
      }
      cuts.sort((p, q) => p - q);
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        const len = cuts[k + 1] - cuts[k] - 3;
        if (len < 4) continue;
        const parts = Math.ceil(len / maxRow);
        const pl = len / parts;
        for (let q = 0; q < parts; q++) {
          const u = cuts[k] + 1.5 + pl * (q + 0.5);
          plan.vineRows.push({ x: u * dx - v * dz, z: u * dz + v * dx, len: parts > 1 ? pl - 0.4 : pl, rot: Math.atan2(-dz, dx), orchard });
        }
      }
    }
  }
}

/**
 * Kart: postos de comissários e placas de travagem, por fora das paredes de pneus.
 * - postos: nas curvas mais fechadas (pico de curvatura da trajetória), uns metros depois
 *   do vértice, do lado de fora (de onde se vê a saída e onde os karts despistados vão
 *   parar), afastados ≥ 90 m uns dos outros
 * - placas 75 / 50 / 25 m antes do fim das travagens fortes (perda > 25% a partir de > 60%
 *   da velocidade máxima), do lado de fora da curva que se segue
 */
function planTrackside(track: Track, plan: EnvPlan, edgeDist: (x: number, z: number) => number): void {
  const n = track.count;
  const ds = track.length / n;
  const R2 = 2 * track.disc.track.barrierRadius;
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  // por fora da parede de qualquer troço da pista (também de outro troço que passe perto)
  const clear = (x: number, z: number, m: number) => {
    track.query(x, z, -1, q);
    const side = q.lateral >= 0 ? 1 : -1;
    return Math.abs(q.lateral) > track.barrierAt(q.index, side) + R2 + m && edgeDist(x, z) > 1;
  };
  const free = (x: number, z: number, r: number) =>
    clear(x, z, r) && !onVenue(plan, x, z, r) && !plan.keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + r);
  const { line, v } = raceSpeed(track);
  const at = (i: number, side: number, off: number): [number, number] => [track.px[i] + track.leftX(i) * off * side, track.pz[i] + track.leftZ(i) * off * side];

  // --- postos de comissários
  const w = Math.max(1, Math.round(5 / ds));
  const curv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = -w; j <= w; j++) c += line.curvature[(i + j + n) % n];
    curv[i] = c / (2 * w + 1);
  }
  const peaks: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.abs(curv[i]);
    if (a < 1 / 30) continue;
    let top = true;
    for (let j = -3 * w; j <= 3 * w && top; j++) if (Math.abs(curv[(i + j + n) % n]) > a) top = false;
    if (top) peaks.push(i);
  }
  peaks.sort((a, b) => Math.abs(curv[b]) - Math.abs(curv[a]));
  const chosen: number[] = [];
  for (const p of peaks) {
    if (chosen.length >= 7) break;
    if (chosen.some((c) => Math.abs(track.signedAlong(c, p)) < 90)) continue;
    const outside = curv[p] > 0 ? -1 : 1;
    const i = (p + Math.round(8 / ds)) % n;
    let placed = false;
    for (const side of [outside, -outside]) {
      for (const gap of [2.2, 3.5, 5]) {
        const off = track.barrierAt(i, side) + R2 + gap;
        const [x, z] = at(i, side, off);
        if (!free(x, z, 1.6)) continue;
        // +Z local para a pista
        const rot = Math.atan2(-track.leftX(i) * side, -track.leftZ(i) * side);
        plan.marshals.push({ x, z, rot, num: 0 });
        plan.keepOut.push({ x, z, r: 2 });
        placed = true;
        break;
      }
      if (placed) break;
    }
    if (placed) chosen.push(p);
  }
  // numerados pela ordem em que se passam na volta
  const order = plan.marshals.map((m, k) => ({ m, s: track.dist[chosen[k]] })).sort((a, b) => a.s - b.s);
  order.forEach((o, k) => (o.m.num = k + 1));

  // --- placas de travagem
  let vmax = 0;
  for (let i = 0; i < n; i++) vmax = Math.max(vmax, v[i]);
  const zones: { e: number; drop: number }[] = [];
  for (let e = 0; e < n; e++) {
    // fim da travagem: mínimo local da velocidade
    const prev = v[(e - 1 + n) % n];
    const next = v[(e + 1) % n];
    if (!(v[e] <= prev && v[e] < next)) continue;
    // velocidade antes da travagem: máximo a subir para trás
    let k = e;
    let steps = 0;
    while (v[(k - 1 + n) % n] >= v[k] && steps < n / 2) {
      k = (k - 1 + n) % n;
      steps++;
    }
    const vTop = v[k];
    if (vTop < 0.6 * vmax || v[e] > 0.75 * vTop) continue;
    zones.push({ e, drop: vTop - v[e] });
  }
  // só as travagens mais fortes (num kartódromo há placas em duas ou três), cada uma com as três placas
  zones.sort((a, b) => b.drop - a.drop);
  const used: number[] = [];
  for (const { e } of zones) {
    if (used.length >= 3) break;
    if (used.some((u) => Math.abs(track.signedAlong(u, e)) < 120)) continue;
    const side = curv[e] > 0 ? -1 : 1;
    const set: (Frame & { label: string })[] = [];
    for (const [d, label] of [
      [75, '75'],
      [50, '50'],
      [25, '25'],
    ] as const) {
      const i = (e - Math.round(d / ds) + n) % n;
      const off = track.barrierAt(i, side) + R2 + 0.9;
      const [x, z] = at(i, side, off);
      if (!free(x, z, 0.5)) break;
      // de frente para quem chega
      set.push({ x, z, rot: Math.atan2(-track.tx[i], -track.tz[i]), label });
    }
    if (set.length < 3) continue;
    used.push(e);
    for (const f of set) {
      plan.brakeBoards.push(f);
      plan.keepOut.push({ x: f.x, z: f.z, r: 0.7 });
    }
  }
}
