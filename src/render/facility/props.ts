import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * Adereços do recinto, instanciados: carros e carrinhas estacionados, reboques
 * de karts, postes de iluminação, bancos, contentores do lixo, ecopontos, WC
 * portáteis, carrinhos de ferramentas, karts no cavalete, pilhas de pneus,
 * jerricãs, geradores e baias. Cada tipo tem até três partes (pintura tingida
 * pela cor da instância, peças com cor própria, vidro), cada uma uma malha
 * instanciada; as instâncias são agrupadas por células de ~120 m para o recorte
 * pela câmara. O +Z local de cada adereço é a frente.
 */
export type PropType =
  | 'hatch' | 'sedan' | 'suv' | 'van' | 'trailer' | 'flatbed'
  | 'pole' | 'bench' | 'bin' | 'container' | 'eco' | 'toilet' | 'picnic'
  | 'chair' | 'table'
  | 'rollcab' | 'kartStand' | 'tyres' | 'jerry' | 'generator' | 'barrier' | 'bollard' | 'workbench' | 'extinguisher';

type PartKind = 'paint' | 'trim' | 'glass';
interface PropDef {
  parts: Partial<Record<PartKind, THREE.BufferGeometry>>;
  /** raio no chão (para não se sobreporem) */
  r: number;
}

/** acumula caixas, cilindros e extrusões com cor por vértice, numa parte */
class Parts {
  private readonly lists: Record<PartKind, THREE.BufferGeometry[]> = { paint: [], trim: [], glass: [] };
  private readonly e = new THREE.Euler();
  add(part: PartKind, g: THREE.BufferGeometry, color: string, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    n.deleteAttribute('uv');
    n.rotateX(rx);
    n.rotateY(ry);
    n.rotateZ(rz);
    n.translate(x, y, z);
    const c = new THREE.Color(color);
    const cnt = n.attributes.position.count;
    const col = new Float32Array(cnt * 3);
    for (let i = 0; i < cnt; i++) {
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    n.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.lists[part].push(n);
    void this.e;
  }
  box(part: PartKind, w: number, h: number, d: number, color: string, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, round = 0): void {
    const g = round > 0 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(round, w / 2, h / 2, d / 2)) : new THREE.BoxGeometry(w, h, d);
    this.add(part, g, color, x, y, z, rx, ry, rz);
  }
  cyl(part: PartKind, r: number, h: number, color: string, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, seg = 12, r2 = r): void {
    this.add(part, new THREE.CylinderGeometry(r2, r, h, seg), color, x, y, z, rx, ry, rz);
  }
  /** roda deitada (eixo em x) com jante */
  wheel(r: number, w: number, x: number, y: number, z: number, rim = '#9a9ea3'): void {
    this.cyl('trim', r, w, '#151617', x, y, z, 0, 0, Math.PI / 2, 16);
    this.cyl('trim', r * 0.6, w + 0.03, rim, x, y, z, 0, 0, Math.PI / 2, 12);
    this.cyl('trim', r * 0.2, w + 0.04, '#5a5e63', x, y, z, 0, 0, Math.PI / 2, 8);
  }
  /** perfil lateral (z = comprimento, y = altura) extrudido na largura (x) */
  profile(part: PartKind, pts: [number, number][], width: number, color: string, x = 0, bevel = 0.04): void {
    const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 4 });
    g.translate(0, 0, -(width - bevel * 2) / 2);
    // shape (z, y) → mundo: x local do shape = z do mundo, z da extrusão = x do mundo
    g.rotateY(-Math.PI / 2);
    g.computeVertexNormals();
    this.add(part, g, color, x, 0, 0);
  }
  /** estreita em x os vértices acima de `y0` (tumblehome dos vidros e do tejadilho) */
  taper(part: PartKind, y0: number, y1: number, k: number, from = 0): void {
    for (const g of this.lists[part].slice(from)) {
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const t = Math.min(1, Math.max(0, (pos.getY(i) - y0) / (y1 - y0)));
        pos.setX(i, pos.getX(i) * (1 - k * t));
      }
      pos.needsUpdate = true;
      g.computeVertexNormals();
    }
  }
  count(part: PartKind): number {
    return this.lists[part].length;
  }
  done(r: number): PropDef {
    const parts: PropDef['parts'] = {};
    for (const k of Object.keys(this.lists) as PartKind[]) {
      if (this.lists[k].length) parts[k] = mergeGeometries(this.lists[k])!;
    }
    return { parts, r };
  }
}

// ---------------------------------------------------------------------------
// carros (comprimento em z, frente em +z)

function car(kind: 'hatch' | 'sedan' | 'suv' | 'van'): PropDef {
  const p = new Parts();
  const dims = {
    hatch: { L: 4.05, W: 1.76, belt: 0.95, roof: 1.48, wb: 2.55, r: 0.31, rear: 0.25, front: 0.85 },
    sedan: { L: 4.6, W: 1.8, belt: 0.95, roof: 1.45, wb: 2.75, r: 0.32, rear: 0.9, front: 0.95 },
    suv: { L: 4.45, W: 1.85, belt: 1.08, roof: 1.68, wb: 2.68, r: 0.36, rear: 0.3, front: 0.85 },
    van: { L: 5.4, W: 2.0, belt: 1.15, roof: 2.45, wb: 3.4, r: 0.34, rear: 0.05, front: 0.55 },
  }[kind];
  const { L, W, belt, roof, r } = dims;
  const hl = L / 2;
  // carroçaria baixa (até à linha de cintura): carros em secções arredondadas, furgão extrudido
  if (kind !== 'van') carLoft(p, kind, dims);
  else p.profile('paint', [
    [-hl, 0.32], [-hl - 0.02, belt - 0.05], [-hl + 0.1, belt], [hl - dims.front, belt], [hl - 0.12, belt - 0.15], [hl, belt - 0.32], [hl, 0.3], [hl - 0.25, 0.22], [-hl + 0.25, 0.22],
  ], W, '#ffffff', 0, 0.06);
  // habitáculo: vidros escuros e tejadilho, mais estreitos em cima (tumblehome)
  const gW = W - 0.12;
  const rz0 = -hl + dims.rear + 0.05;
  const rz1 = hl - dims.front - 0.05;
  const g0 = p.count('glass');
  const p0 = p.count('paint');
  if (kind === 'van') {
    // furgão: cabine envidraçada à frente, caixa de carga fechada atrás
    p.profile('glass', [[rz1 - 0.95, belt], [rz1 - 0.95, roof - 0.06], [rz1 - 0.4, roof - 0.06], [rz1 + 0.32, belt + 0.12], [rz1 + 0.42, belt]], gW, '#20262b', 0, 0.03);
    p.box('paint', W - 0.02, roof - belt + 0.02, rz1 - 0.9 + hl, '#ffffff', 0, (roof + belt) / 2 - 0.01, (-hl + rz1 - 0.9) / 2, 0, 0, 0, 0.07);
    p.box('paint', gW + 0.02, 0.06, 0.75, '#ffffff', 0, roof - 0.04, rz1 - 0.62, 0, 0, 0, 0.03);
    for (const x of [-W / 2 + 0.005, W / 2 - 0.005]) {
      p.box('trim', 0.012, roof - 0.45, 0.012, '#2a2c2f', x, (roof + 0.45) / 2, rz1 - 0.95);
      p.box('trim', 0.012, roof - 0.45, 0.012, '#2a2c2f', x, (roof + 0.45) / 2, rz1 - 2.25);
      p.box('trim', 0.015, 0.03, 0.18, '#2a2c2f', x, belt - 0.05, rz1 - 2.05);
      for (const z of [-dims.wb / 2 - 0.05, dims.wb / 2 - 0.05]) p.cyl('trim', r + 0.07, 0.03, '#1c1d1f', x, r, z, 0, 0, Math.PI / 2, 14);
    }
    // portas de trás: vinco a meio e dois vidros pequenos
    p.box('trim', 0.012, roof - 0.5, 0.012, '#2a2c2f', 0, (roof + 0.5) / 2, -hl - 0.005);
    for (const x of [-0.45, 0.45]) p.box('glass', 0.6, 0.45, 0.02, '#20262b', x, roof - 0.45, -hl - 0.005);
    p.box('trim', W * 0.7, 0.22, 0.03, '#1c1d1f', 0, belt - 0.32, hl + 0.005);
  } else {
    // pilares B e barras do tejadilho nos SUV
    const bz = (rz0 + rz1) / 2 - 0.1;
    const wb = (W / 2) * 0.9, wt = (W / 2) * 0.74;
    for (const sx of [-1, 1]) {
      const yb = belt + 0.02, yt = roof - 0.06;
      const xb = sx * (wb + 0.006), xt = sx * (wt + 0.006);
      const len = Math.hypot(xt - xb, yt - yb);
      p.box('trim', 0.02, len, 0.09, '#15171a', (xb + xt) / 2, (yb + yt) / 2, bz, 0, 0, sx * Math.atan2(xb - xt, yt - yb) * -1);
    }
    if (kind === 'suv') for (const x of [-0.6, 0.6]) p.box('trim', 0.04, 0.05, rz1 - rz0 - 1.2, '#2a2c2f', x, roof + 0.03, (rz0 + rz1) / 2 - 0.1);
    void g0; void p0;
  }
  // rodas, faróis, farolins, matrícula, espelhos, para-choques
  const wz = dims.wb / 2;
  for (const z of [-wz, wz]) for (const x of [-W / 2 + 0.12, W / 2 - 0.12]) p.wheel(r, 0.22, x, r, z - 0.05);
  if (kind !== 'van') for (const z of [-wz, wz]) for (const x of [-W / 2 - 0.005, W / 2 + 0.005]) p.cyl('trim', r + 0.06, 0.02, '#141516', x, r + 0.02, z - 0.05, 0, 0, Math.PI / 2, 14);
  for (const x of [-W / 2 + 0.28, W / 2 - 0.28]) {
    p.box('trim', 0.34, 0.11, 0.05, '#e9eef0', x, belt - 0.25, hl - 0.01);
    p.box('trim', 0.3, 0.12, 0.05, '#9c1212', x, belt - 0.12, -hl - 0.01);
  }
  p.box('trim', 0.52, 0.11, 0.02, '#f2f2ee', 0, 0.42, hl + 0.01);
  p.box('trim', 0.52, 0.11, 0.02, '#f2f2ee', 0, 0.48, -hl - 0.01);
  const bw = kind === 'van' ? W + 0.02 : W * 0.86;
  p.box('trim', bw, 0.12, 0.1, '#2a2c2f', 0, kind === 'suv' ? 0.44 : 0.36, hl - 0.03, 0, 0, 0, 0.03);
  p.box('trim', bw, 0.12, 0.1, '#2a2c2f', 0, kind === 'suv' ? 0.44 : 0.36, -hl + 0.03, 0, 0, 0, 0.03);
  for (const x of [-W / 2 - 0.08, W / 2 + 0.08]) p.box('paint', 0.12, 0.1, 0.18, '#ffffff', x, belt + 0.08, rz1 - 0.05);
  return p.done(Math.max(L, W) / 2 + 0.2);
}

/**
 * Carroçaria de um carro em secções transversais arredondadas ao longo do
 * comprimento (para-choques, capô e mala inclinados, ilhargas abauladas) e o
 * habitáculo por cima (vidros com tumblehome, tejadilho na cor do carro).
 */
function carLoft(p: Parts, kind: 'hatch' | 'sedan' | 'suv', d: { L: number; W: number; belt: number; roof: number; rear: number; front: number }): void {
  const hl = d.L / 2;
  const w = d.W / 2;
  const b = d.belt;
  const sill = kind === 'suv' ? 0.34 : 0.26;
  // estações [z, fundo, cimo (capô / cintura / mala), meia largura]
  const st: [number, number, number, number][] = kind === 'hatch'
    ? [[-hl, sill + 0.1, b - 0.18, w * 0.86], [-hl + 0.08, sill, b - 0.02, w * 0.95], [-hl + 0.5, sill - 0.02, b, w], [hl - d.front, sill - 0.02, b - 0.02, w], [hl - 0.45, sill, b - 0.12, w * 0.97], [hl - 0.08, sill + 0.04, b - 0.26, w * 0.9], [hl, sill + 0.1, b - 0.36, w * 0.82]]
    : [[-hl, sill + 0.1, b - 0.16, w * 0.86], [-hl + 0.1, sill, b - 0.04, w * 0.95], [-hl + d.rear, sill - 0.02, b + 0.02, w], [hl - d.front, sill - 0.02, b - 0.02, w], [hl - 0.5, sill, b - 0.12, w * 0.98], [hl - 0.1, sill + 0.04, b - 0.26, w * 0.9], [hl, sill + 0.1, b - 0.38, w * 0.82]];
  const ring = (wd: number, y0: number, y1: number): [number, number][] => [
    [wd * 0.8, y0], [wd * 0.97, y0 + 0.1], [wd, y0 + (y1 - y0) * 0.5], [wd * 0.985, y1 - 0.08], [wd * 0.92, y1 - 0.01], [wd * 0.5, y1 + 0.012], [0, y1 + 0.016],
    [-wd * 0.5, y1 + 0.012], [-wd * 0.92, y1 - 0.01], [-wd * 0.985, y1 - 0.08], [-wd, y0 + (y1 - y0) * 0.5], [-wd * 0.97, y0 + 0.1], [-wd * 0.8, y0],
  ];
  p.add('paint', loft(st.map(([z, y0, y1, wd]) => ({ z, pts: ring(wd, y0, y1) })), true), '#ffffff');
  // habitáculo
  const rz0 = -hl + d.rear + 0.05;
  const rz1 = hl - d.front - 0.05;
  const rearRun = kind === 'sedan' ? 0.62 : 0.2;
  const wsRun = 0.8;
  const top = d.roof;
  const zs = [rz0, rz0 + rearRun * 0.5, rz0 + rearRun, rz1 - wsRun, rz1 - wsRun * 0.5, rz1];
  const ys = [b, b + (top - b) * (kind === 'sedan' ? 0.62 : 0.78), top, top, b + (top - b) * 0.58, b];
  const wb = w * 0.9, wt = w * 0.74;
  const gh = zs.map((z, i) => {
    const t = (ys[i] - b) / (top - b || 1);
    const wtop = wb + (wt - wb) * t;
    return { z, pts: [[wb, b - 0.01], [wtop, ys[i]], [wtop * 0.4, ys[i] + 0.02 * t], [-wtop * 0.4, ys[i] + 0.02 * t], [-wtop, ys[i]], [-wb, b - 0.01]] as [number, number][] };
  });
  // vidros: ilhargas e para-brisas / óculo; o tejadilho (troço plano de cima) vai para a pintura
  const glass = loft(gh, false, (seg, k) => !(seg === 2 && k >= 1 && k <= 3));
  const roofG = loft(gh, false, (seg, k) => seg === 2 && k >= 1 && k <= 3);
  p.add('glass', glass, '#1e2428');
  // o tejadilho sobe 1 cm (cobre a junta com o vidro)
  roofG.translate(0, 0.01, 0);
  p.add('paint', roofG, '#ffffff');
}

/**
 * Superfície por secções: anéis com o mesmo nº de pontos (ordem anti-horária vista
 * de +z), de trás para a frente. `caps` fecha as pontas; `keep(segmento, aresta)`
 * escolhe que faces entram (para separar vidro e tejadilho).
 */
function loft(st: { z: number; pts: [number, number][] }[], caps: boolean, keep?: (seg: number, k: number) => boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = st[0].pts.length;
  for (const s of st) for (const [x, y] of s.pts) pos.push(x, y, s.z);
  for (let i = 0; i + 1 < st.length; i++) {
    for (let k = 0; k + 1 < n; k++) {
      if (keep && !keep(i, k)) continue;
      const a = i * n + k, b = i * n + k + 1, c = (i + 1) * n + k + 1, e = (i + 1) * n + k;
      idx.push(a, b, c, a, c, e);
    }
    if (caps) {
      // fundo (do último ponto para o primeiro)
      const a = i * n + n - 1, b = i * n, c = (i + 1) * n, e = (i + 1) * n + n - 1;
      idx.push(a, b, c, a, c, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (!caps) return g;
  // tampas das pontas (em leque), com normais próprias
  const capG = (s: { z: number; pts: [number, number][] }, back: boolean) => {
    const cx = s.pts.reduce((t, q) => t + q[0], 0) / n;
    const cy = s.pts.reduce((t, q) => t + q[1], 0) / n;
    const pp: number[] = [];
    for (let k = 0; k < n; k++) {
      const [x0, y0] = s.pts[k];
      const [x1, y1] = s.pts[(k + 1) % n];
      if (back) pp.push(cx, cy, s.z, x1, y1, s.z, x0, y0, s.z);
      else pp.push(cx, cy, s.z, x0, y0, s.z, x1, y1, s.z);
    }
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
    cg.computeVertexNormals();
    return cg;
  };
  const out = mergeGeometries([g.toNonIndexed(), capG(st[0], true), capG(st[st.length - 1], false)])!;
  return out;
}

function trailer(): PropDef {
  // reboque fechado de karts: caixa 3,2 × 1,7 × 1,6 m, porta traseira, lança
  const p = new Parts();
  p.box('paint', 1.7, 1.55, 3.2, '#ffffff', 0, 0.55 + 0.78, -0.2, 0, 0, 0, 0.06);
  p.box('trim', 1.72, 0.06, 3.22, '#8d939b', 0, 0.58, -0.2);
  p.box('trim', 1.72, 0.05, 3.22, '#8d939b', 0, 2.1, -0.2);
  p.box('trim', 1.5, 1.35, 0.02, '#d0d2d4', 0, 1.3, -1.81);
  for (const x of [-0.95, 0.95]) {
    p.wheel(0.28, 0.18, x, 0.28, -0.2);
    p.box('trim', 0.24, 0.05, 0.85, '#1c1d1f', x * 0.98, 0.62, -0.2);
  }
  p.box('trim', 0.08, 0.08, 1.6, '#3a3d42', -0.35, 0.45, 1.85, 0, 0.35);
  p.box('trim', 0.08, 0.08, 1.6, '#3a3d42', 0.35, 0.45, 1.85, 0, -0.35);
  p.cyl('trim', 0.05, 0.45, '#3a3d42', 0, 0.25, 2.55);
  p.cyl('trim', 0.08, 0.06, '#151617', 0, 0.04, 2.55, 0, 0, Math.PI / 2);
  for (const x of [-0.72, 0.72]) p.box('trim', 0.18, 0.08, 0.03, '#9c1212', x, 0.72, -1.82);
  return p.done(2.0);
}

/** kart simplificado (chassis, pontões e nariz na cor, pneus, banco), centrado, frente +z */
function kartInto(p: Parts, y: number, z: number, tint = true): void {
  const part: PartKind = tint ? 'paint' : 'trim';
  p.box('trim', 0.7, 0.04, 1.5, '#3b3e43', 0, y + 0.06, z);
  p.box(part, 0.95, 0.16, 0.28, '#ffffff', 0, y + 0.16, z + 0.82, 0, 0, 0, 0.05);
  for (const x of [-0.5, 0.5]) p.box(part, 0.18, 0.16, 0.7, '#ffffff', x, y + 0.14, z - 0.05, 0, 0, 0, 0.05);
  p.box(part, 0.42, 0.3, 0.1, '#ffffff', 0, y + 0.28, z + 0.5, -0.4, 0, 0, 0.03);
  p.box('trim', 0.42, 0.35, 0.36, '#1d1e20', 0, y + 0.25, z - 0.25, 0, 0, 0, 0.06);
  for (const [x, zz, r, w] of [[-0.55, 0.55, 0.135, 0.13], [0.55, 0.55, 0.135, 0.13], [-0.62, -0.55, 0.14, 0.2], [0.62, -0.55, 0.14, 0.2]] as const) {
    p.cyl('trim', r, w, '#141414', x, y + r, z + zz, 0, 0, Math.PI / 2, 14);
  }
  p.box('trim', 1.3, 0.05, 0.12, '#3b3e43', 0, y + 0.14, z - 0.8);
  p.cyl('trim', 0.12, 0.03, '#202124', 0, y + 0.45, z + 0.3, -0.5, 0, 0, 12);
}

function flatbed(): PropDef {
  const p = new Parts();
  p.box('trim', 1.8, 0.08, 3.2, '#5a5f66', 0, 0.62, -0.2);
  for (const x of [-0.95, 0.95]) p.wheel(0.28, 0.18, x, 0.28, -0.2);
  p.box('trim', 0.08, 0.08, 1.6, '#3a3d42', -0.35, 0.5, 1.85, 0, 0.35);
  p.box('trim', 0.08, 0.08, 1.6, '#3a3d42', 0.35, 0.5, 1.85, 0, -0.35);
  p.cyl('trim', 0.05, 0.45, '#3a3d42', 0, 0.25, 2.55);
  kartInto(p, 0.66, 0.6);
  kartInto(p, 0.66, -1.0);
  return p.done(2.0);
}

function pole(): PropDef {
  // poste de iluminação de 9 m, galvanizado, com duas luminárias LED
  const p = new Parts();
  p.box('trim', 0.5, 0.35, 0.5, '#a19d95', 0, 0.17, 0);
  p.cyl('trim', 0.1, 9, '#a8adb3', 0, 4.5 + 0.3, 0, 0, 0, 0, 10, 0.06);
  p.box('trim', 0.3, 0.45, 0.14, '#9da2a8', 0, 1.2, 0.09);
  for (const s of [-1, 1]) {
    p.box('trim', 0.06, 0.06, 1.1, '#a8adb3', 0, 9.2, s * 0.5);
    p.box('trim', 0.4, 0.09, 0.7, '#3a3e43', 0, 9.2, s * 1.05, s * 0.08);
    p.box('glass', 0.34, 0.01, 0.6, '#d8d6cc', 0, 9.15, s * 1.05, s * 0.08);
  }
  return p.done(0.5);
}

function bench(): PropDef {
  const p = new Parts();
  for (let i = 0; i < 3; i++) p.box('trim', 1.8, 0.04, 0.12, '#8a6a46', 0, 0.45, -0.15 + i * 0.14, 0, 0, 0, 0.01);
  for (let i = 0; i < 2; i++) p.box('trim', 1.8, 0.11, 0.035, '#8a6a46', 0, 0.62 + i * 0.15, -0.26, -0.15, 0, 0, 0.01);
  for (const x of [-0.75, 0.75]) {
    p.box('trim', 0.06, 0.45, 0.06, '#3e4247', x, 0.22, 0.1);
    p.box('trim', 0.06, 0.85, 0.06, '#3e4247', x, 0.42, -0.25, -0.15);
    p.box('trim', 0.06, 0.05, 0.5, '#3e4247', x, 0.42, -0.05);
  }
  return p.done(1.0);
}

function bin(): PropDef {
  // contentor de 240 l com rodas
  const p = new Parts();
  p.add('paint', new THREE.CylinderGeometry(0.29, 0.25, 0.95, 4, 1), '#ffffff', 0, 0.52, 0, 0, Math.PI / 4);
  p.box('paint', 0.62, 0.05, 0.7, '#dddddd', 0, 1.02, 0.03, 0, 0, 0, 0.02);
  p.box('trim', 0.5, 0.04, 0.04, '#222', 0, 0.98, -0.37);
  for (const x of [-0.24, 0.24]) p.cyl('trim', 0.1, 0.06, '#151617', x, 0.1, -0.3, 0, 0, Math.PI / 2);
  return p.done(0.45);
}

function container(): PropDef {
  // contentor de 1100 l, tampa curva
  const p = new Parts();
  p.box('paint', 1.35, 1.0, 1.05, '#ffffff', 0, 0.65, 0, 0, 0, 0, 0.06);
  p.add('paint', new THREE.CylinderGeometry(0.55, 0.55, 1.38, 12, 1, false, 0, Math.PI), '#e6e6e6', 0, 1.15, 0, 0, Math.PI / 2, Math.PI / 2);
  for (const x of [-0.55, 0.55]) for (const z of [-0.4, 0.4]) p.cyl('trim', 0.08, 0.06, '#151617', x, 0.08, z, 0, 0, Math.PI / 2);
  p.box('trim', 1.4, 0.06, 0.06, '#8d939b', 0, 0.95, 0.56);
  return p.done(0.9);
}

function eco(): PropDef {
  // ecoponto: três vidrões (embalagens, papel, vidro) — cores fixas
  const p = new Parts();
  ([['#e9c21a', -1.35], ['#1f5fae', 0], ['#2f8a3c', 1.35]] as const).forEach(([c, x]) => {
    p.box('trim', 1.15, 1.55, 1.15, c, x, 0.8, 0, 0, 0, 0, 0.12);
    p.add('trim', new THREE.SphereGeometry(0.58, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), c, x, 1.55, 0);
    p.cyl('trim', 0.12, 0.25, '#4a4d52', x, 1.95, 0);
    p.cyl('trim', 0.12, 0.02, '#151617', x, 1.2, 0.58, Math.PI / 2);
  });
  return p.done(2.2);
}

function toilet(): PropDef {
  const p = new Parts();
  p.box('paint', 1.15, 2.2, 1.2, '#ffffff', 0, 1.15, 0, 0, 0, 0, 0.04);
  p.box('trim', 1.25, 0.1, 1.3, '#e8e8e4', 0, 2.3, 0, 0, 0, 0, 0.04);
  p.box('trim', 1.2, 0.1, 1.25, '#e8e8e4', 0, 0.05, 0);
  p.box('trim', 0.75, 1.85, 0.02, '#d9d9d4', 0, 1.1, 0.61);
  p.box('trim', 0.12, 0.05, 0.03, '#c62828', 0.25, 1.1, 0.63);
  return p.done(0.9);
}

function picnic(): PropDef {
  const p = new Parts();
  p.box('trim', 1.8, 0.05, 0.8, '#8a6a46', 0, 0.74, 0, 0, 0, 0, 0.01);
  for (const z of [-0.65, 0.65]) p.box('trim', 1.8, 0.04, 0.28, '#8a6a46', 0, 0.45, z, 0, 0, 0, 0.01);
  for (const x of [-0.7, 0.7]) {
    p.box('trim', 0.07, 0.85, 0.07, '#6f5537', x, 0.4, 0.3, 0.6);
    p.box('trim', 0.07, 0.85, 0.07, '#6f5537', x, 0.4, -0.3, -0.6);
  }
  return p.done(1.2);
}

function chair(): PropDef {
  // cadeira de campismo dobrável (lona na cor da equipa)
  const p = new Parts();
  p.box('paint', 0.5, 0.03, 0.45, '#ffffff', 0, 0.45, 0, 0.08);
  p.box('paint', 0.5, 0.5, 0.03, '#ffffff', 0, 0.72, -0.24, -0.18);
  for (const x of [-0.25, 0.25]) {
    p.box('trim', 0.025, 0.62, 0.025, '#2a2c2f', x, 0.3, 0.05, 0.45);
    p.box('trim', 0.025, 0.62, 0.025, '#2a2c2f', x, 0.3, -0.05, -0.45);
    p.box('trim', 0.03, 0.03, 0.4, '#2a2c2f', x, 0.62, 0.0);
  }
  return p.done(0.45);
}

function table(): PropDef {
  // mesa dobrável de tampo branco
  const p = new Parts();
  p.box('trim', 1.8, 0.04, 0.75, '#e4e3de', 0, 0.74, 0, 0, 0, 0, 0.015);
  for (const x of [-0.82, 0.82]) for (const z of [-0.3, 0.3]) p.cyl('trim', 0.018, 0.72, '#8d939b', x, 0.36, z, 0, 0, 0, 8);
  // em cima: caixa de peças, portátil aberto, garrafa
  p.box('trim', 0.4, 0.15, 0.3, '#c8302a', -0.5, 0.84, 0.05);
  p.box('trim', 0.34, 0.015, 0.24, '#2a2c2f', 0.35, 0.77, 0.08);
  p.box('trim', 0.34, 0.22, 0.012, '#1c1e21', 0.35, 0.88, -0.04, -0.2);
  p.cyl('trim', 0.035, 0.24, '#3a78c2', 0.0, 0.88, -0.15);
  return p.done(1.0);
}

function rollcab(): PropDef {
  // carrinho de ferramentas com gavetas
  const p = new Parts();
  p.box('paint', 0.72, 0.85, 0.46, '#ffffff', 0, 0.55, 0, 0, 0, 0, 0.02);
  for (let i = 0; i < 6; i++) p.box('trim', 0.66, 0.012, 0.01, '#1c1c1c', 0, 0.2 + i * 0.13, 0.235);
  for (let i = 0; i < 6; i++) p.box('trim', 0.4, 0.018, 0.02, '#c9ccd0', 0, 0.25 + i * 0.13, 0.245);
  p.box('trim', 0.76, 0.03, 0.5, '#2a2c2f', 0, 0.99, 0);
  for (const x of [-0.3, 0.3]) for (const z of [-0.18, 0.18]) p.cyl('trim', 0.05, 0.04, '#151617', x, 0.06, z, 0, 0, Math.PI / 2);
  return p.done(0.5);
}

function kartStand(): PropDef {
  // cavalete de kart (aço) com o kart em cima
  const p = new Parts();
  for (const z of [-0.45, 0.45]) {
    p.box('trim', 0.5, 0.04, 0.04, '#5d6269', 0, 0.48, z);
    for (const x of [-0.22, 0.22]) p.box('trim', 0.04, 0.48, 0.04, '#5d6269', x, 0.24, z);
  }
  for (const x of [-0.22, 0.22]) p.cyl('trim', 0.05, 0.04, '#151617', x, 0.05, 0.45, 0, 0, Math.PI / 2);
  kartInto(p, 0.5, 0);
  return p.done(1.0);
}

function tyres(): PropDef {
  const p = new Parts();
  for (let i = 0; i < 4; i++) p.add('trim', new THREE.TorusGeometry(0.11, 0.07, 6, 14), '#141414', 0, 0.07 + i * 0.14, 0, Math.PI / 2);
  for (let i = 0; i < 4; i++) p.cyl('trim', 0.08, 0.13, '#8d939b', 0, 0.07 + i * 0.14, 0);
  return p.done(0.3);
}

function jerry(): PropDef {
  const p = new Parts();
  p.box('paint', 0.17, 0.34, 0.33, '#ffffff', 0, 0.17, 0, 0, 0, 0, 0.02);
  p.box('trim', 0.03, 0.04, 0.12, '#222', 0, 0.36, -0.05);
  p.cyl('trim', 0.025, 0.05, '#222', 0, 0.36, 0.11);
  return p.done(0.25);
}

function generator(): PropDef {
  const p = new Parts();
  p.box('trim', 0.6, 0.04, 0.45, '#2a2c2f', 0, 0.3, 0);
  for (const x of [-0.28, 0.28]) for (const z of [-0.2, 0.2]) p.box('trim', 0.03, 0.55, 0.03, '#2a2c2f', x, 0.28, z);
  p.box('paint', 0.5, 0.3, 0.38, '#ffffff', 0, 0.42, 0, 0, 0, 0, 0.04);
  p.box('trim', 0.42, 0.16, 0.3, '#3a3d42', 0, 0.2, 0);
  return p.done(0.45);
}

function barrier(): PropDef {
  // baia de contenção (grade metálica de 2 m)
  const p = new Parts();
  p.box('trim', 2.0, 0.035, 0.035, '#b8bcc0', 0, 1.08, 0);
  p.box('trim', 2.0, 0.035, 0.035, '#b8bcc0', 0, 0.18, 0);
  for (const x of [-0.98, 0.98]) p.box('trim', 0.035, 1.0, 0.035, '#b8bcc0', x, 0.62, 0);
  for (let i = 1; i < 14; i++) p.box('trim', 0.015, 0.88, 0.015, '#b8bcc0', -1 + i * (2 / 14), 0.63, 0);
  for (const x of [-0.9, 0.9]) p.box('trim', 0.04, 0.04, 0.6, '#9da2a8', x, 0.02, 0, 0, 0, 0.1);
  return p.done(1.0);
}

function bollard(): PropDef {
  const p = new Parts();
  p.cyl('trim', 0.07, 0.9, '#3a3d42', 0, 0.45, 0);
  p.cyl('trim', 0.071, 0.06, '#e3e3e0', 0, 0.75, 0);
  return p.done(0.2);
}

function workbench(): PropDef {
  const p = new Parts();
  p.box('trim', 1.8, 0.05, 0.7, '#8a6a46', 0, 0.9, 0);
  for (const x of [-0.85, 0.85]) for (const z of [-0.3, 0.3]) p.box('trim', 0.05, 0.88, 0.05, '#4d5359', x, 0.44, z);
  p.box('trim', 1.8, 0.03, 0.65, '#4d5359', 0, 0.25, 0);
  p.box('trim', 1.8, 0.9, 0.03, '#5d6269', 0, 1.4, -0.34);
  for (let i = 0; i < 8; i++) p.box('trim', 0.03, 0.15 + (i % 3) * 0.05, 0.02, '#a4a8ad', -0.7 + i * 0.2, 1.45, -0.31);
  p.box('trim', 0.35, 0.2, 0.25, '#c8302a', -0.5, 1.02, 0.05);
  p.box('trim', 0.25, 0.12, 0.2, '#1d4f91', 0.4, 0.98, 0.1);
  return p.done(1.0);
}

function extinguisher(): PropDef {
  const p = new Parts();
  p.cyl('trim', 0.09, 0.5, '#c22a22', 0, 0.3, 0);
  p.cyl('trim', 0.03, 0.08, '#222', 0, 0.58, 0);
  p.box('trim', 0.3, 0.04, 0.3, '#c22a22', 0, 0.02, 0);
  return p.done(0.25);
}

const BUILDERS: Record<PropType, () => PropDef> = {
  hatch: () => car('hatch'), sedan: () => car('sedan'), suv: () => car('suv'), van: () => car('van'),
  trailer, flatbed, chair, table, pole, bench, bin, container, eco, toilet, picnic, rollcab, kartStand, tyres, jerry, generator, barrier, bollard, workbench, extinguisher,
};

const defs = new Map<PropType, PropDef>();
export function propDef(t: PropType): PropDef {
  let d = defs.get(t);
  if (!d) defs.set(t, (d = BUILDERS[t]()));
  return d;
}

const MATS: Record<PartKind, THREE.MeshStandardMaterial | null> = { paint: null, trim: null, glass: null };
function partMat(k: PartKind): THREE.MeshStandardMaterial {
  return (MATS[k] ??=
    k === 'paint'
      ? new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.12 })
      : k === 'glass'
        ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.06, metalness: 0.7 })
        : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.1 }));
}

export interface PropSpot {
  t: PropType;
  x: number;
  z: number;
  rot: number;
  color?: string;
}

/** adereços pequenos: só se desenham perto da câmara (não se veem a mais de ~140 m) */
const SMALL = new Set<PropType>(['bench', 'bin', 'chair', 'table', 'rollcab', 'kartStand', 'tyres', 'jerry', 'generator', 'bollard', 'workbench', 'extinguisher', 'picnic', 'barrier']);
const DETAIL_DIST = 140;

/**
 * Malhas instanciadas por tipo, parte e célula. As células dos adereços pequenos
 * escondem-se longe da câmara (um objeto vazio sem recorte verifica a distância
 * a cada frame, antes de desenhar).
 */
export function buildProps(spots: PropSpot[], cell = 170): THREE.Group {
  const g = new THREE.Group();
  g.name = 'adereços';
  const groups = new Map<string, PropSpot[]>();
  for (const s of spots) {
    const k = `${s.t}|${Math.floor(s.x / cell)},${Math.floor(s.z / cell)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(s);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const c = new THREE.Color();
  const detail = new Map<string, THREE.Group>();
  for (const [k, list] of groups) {
    const t = k.split('|')[0] as PropType;
    const def = propDef(t);
    let parent: THREE.Group = g;
    if (SMALL.has(t)) {
      const ck = k.split('|')[1];
      let d = detail.get(ck);
      if (!d) {
        d = new THREE.Group();
        d.name = 'pormenor';
        detail.set(ck, d);
        g.add(d);
      }
      parent = d;
    }
    for (const part of Object.keys(def.parts) as PartKind[]) {
      const mesh = new THREE.InstancedMesh(def.parts[part]!, partMat(part), list.length);
      list.forEach((s, i) => {
        m.compose(new THREE.Vector3(s.x, 0, s.z), q.setFromAxisAngle(up, s.rot), one);
        mesh.setMatrixAt(i, m);
        if (part === 'paint') mesh.setColorAt(i, c.set(s.color ?? '#d8d8d8'));
      });
      mesh.castShadow = part !== 'glass';
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      parent.add(mesh);
    }
  }
  if (detail.size) {
    // centro (no plano) de cada célula de pormenor, já depois de pousada no relevo
    const cells = [...detail.values()];
    const box = new THREE.Box3();
    const ctr = new THREE.Vector3();
    let ready = false;
    const centres: [number, number, number][] = [];
    const probe = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    probe.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    probe.frustumCulled = false;
    probe.geometry.setDrawRange(0, 0);
    probe.onBeforeRender = (_r, _s, cam) => {
      if (!ready) {
        for (const d of cells) {
          box.setFromObject(d);
          box.getCenter(ctr);
          centres.push([ctr.x, ctr.z, Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2]);
        }
        ready = true;
      }
      const p = cam.position;
      cells.forEach((d, i) => {
        const [x, z, r] = centres[i];
        d.visible = Math.hypot(p.x - x, p.z - z) - r < DETAIL_DIST;
      });
    };
    g.add(probe);
  }
  return g;
}

/** cores de carros reais (muitos cinzentos, brancos e pretos) */
export const CAR_COLORS = ['#e9e9e6', '#e9e9e6', '#b9bcc0', '#8d9196', '#53575c', '#1d1f22', '#1d1f22', '#7b1e1e', '#1f3c6e', '#2f4a3a', '#b8a98a', '#d7d2c6', '#3a5f8f', '#a4281f'];
