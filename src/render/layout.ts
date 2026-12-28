import type { Track, TrackQuery } from '../track/track';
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
  const hw = track.halfWidth;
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
    blobs: [],
    pads: [],
    paths: [],
    keepOut: [],
  };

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
    if (edgeDist(x, z) < 0.5) continue;
    plan.tires.push({ x, z, h: 1 + Math.floor(rnd() * 3), rot: rnd() * Math.PI });
  }

  // --- árvores: uma orla perto da vedação e uma mata ao longe
  const f = plan.fence;
  const blocked = (x: number, z: number, r: number) =>
    plan.keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + r) ||
    (x > f.minX - 2 && x < f.maxX + 2 && z > f.minZ - 2 && z < f.maxZ + 2);
  const near = plan.trees;
  for (let tries = 0; tries < 900 && near.length < 75; tries++) {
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
    near.push({ x, z, s: 0.8 + rnd() * 0.8, pine: rnd() < 0.55, tint: rnd() });
  }
  for (const t of near) {
    const [bx, bz] = shadowOffset(3.2 * t.s);
    const r = (t.pine ? 1.3 : 1.9) * t.s;
    plan.blobs.push({ x: t.x + bx * 0.9, z: t.z + bz * 0.9, rx: r, rz: r, rot: 0, alpha: 0.45 });
  }
  for (let k = 0; k < 170; k++) {
    const a = (k / 170) * Math.PI * 2 + rnd() * 0.03;
    const r = radius + 42 + rnd() * 40;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    near.push({ x, z, s: 1.4 + rnd() * 1.3, pine: rnd() < 0.5, tint: rnd() });
  }
  return plan;
}
