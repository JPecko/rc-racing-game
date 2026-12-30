import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Ferramentas de modelação do kart v2: um lote de peças que acaba numa só
 * geometria (uma chamada de desenho) com, por vértice:
 *  - `color` (tinta / cor de base, linear) e `uv` em metros (projeção de caixa,
 *    ao longo dos tubos, polar à volta de Z ou a das próprias primitivas)
 *  - `kpbr` = (rugosidade, metalicidade, camada do material, calor) — a camada
 *    escolhe os mapas (normal, rugosidade, metal, riscos) numa textura em
 *    camadas (kartTextures.ts); o calor só conta no escape (cores de revenido)
 *  - `kfx` = (sujidade, borracha, desgaste): pó acumulado, depósitos de
 *    borracha e riscos/lascas, calculados pela posição da peça no kart
 *  - na carenagem, `dA`/`dB` = (u, v, região, frente): duas projeções dos
 *    autocolantes (ver kartMaterials.ts)
 */

/** camadas de material (índices na textura em camadas) */
export const L = {
  PAINT: 0, // aço pintado (tubos, suportes): casca de laranja, riscos e lascas até ao aço
  ZINC: 1, // aço zincado / cromado (parafusos, porcas, tirantes)
  CAST: 2, // alumínio fundido em areia (cárter, chumaceiras, jantes, mangas)
  MACHINED: 3, // alumínio maquinado (marcas do torno: com UV polar ficam concêntricas)
  ANOD: 4, // alumínio anodizado (coroa, cubos, pinça)
  PLASTIC: 5, // plástico preto injetado (caixa de ar, proteção da corrente)
  RUBBER: 6, // borracha (mangueiras, punhos, foles)
  EXHAUST: 7, // aço do escape (soldaduras dos cones, revenido pelo calor)
  DISC: 8, // aço do disco de travão (retificado, UV polar)
  GLASS: 9, // fibra de vidro do banco (tecido por baixo da resina)
  RAD: 10, // colmeia do radiador (tubos e alhetas)
  CHAIN: 11, // aço da corrente (óleo e sujidade)
  WELD: 12, // cordão de soldadura (escamas)
  CRINKLE: 13, // tinta enrugada / fundição escura (cilindro, cabeça)
  BRUSHED: 14, // inox escovado (silenciador, coluna)
  GRIME: 15, // (só amostrada: manchas grandes de sujidade e borracha)
  SUEDE: 16, // camurça sintética dos punhos do volante (pelo, costura ao meio da camada em v = 0,5)
} as const;
export type Layer = (typeof L)[keyof typeof L];

export interface Look {
  /** cor de base (sRGB) */
  c: string;
  r: number;
  m: number;
  l: Layer;
  /** fator da sujidade (× a sujidade pela posição; 1 por omissão) */
  dirt?: number;
  /** desgaste: riscos, lascas, arestas gastas (0..1; 0.5 por omissão) */
  wear?: number;
  /** depósitos de borracha (0..1) */
  rub?: number;
}

export type UVMode = 'box' | 'keep' | 'polar' | number;
export type DecalFn = (pLocal: THREE.Vector3, nLocal: THREE.Vector3, p: THREE.Vector3, n: THREE.Vector3) => [number, number, number, number];

export interface AddOptions {
  /** 'box' (por omissão): projeção de caixa em metros; 'keep': UV da geometria (já em metros);
   *  número: UV da geometria × este fator; 'polar': (raio, arco) à volta do Z local */
  uv?: UVMode;
  /** calor (escape), por vértice: (posição local, uv) → 0..1 */
  heat?: (p: THREE.Vector3, uv: THREE.Vector2) => number;
  /** projeções dos autocolantes (só na carenagem) */
  decalA?: DecalFn;
  decalB?: DecalFn;
  /** sobrepõe a sujidade/borracha/desgaste pela posição (referencial do lote) */
  fx?: (p: THREE.Vector3) => [number, number, number];
}

const tmpColor = new THREE.Color();
const NONE: [number, number, number, number] = [0, 0, -1, 0];

/** sujidade/borracha/desgaste por omissão de um lote (posição no referencial do lote) */
export type FxFn = (p: THREE.Vector3) => [number, number, number];

export class KitBuilder {
  private readonly geos: THREE.BufferGeometry[] = [];
  /** `fx`: sujidade, borracha e desgaste pela posição final; `decals`: grava dA/dB */
  constructor(
    private readonly fx: FxFn = () => [0.3, 0, 0.5],
    private readonly decals = false,
  ) {}

  add(geo: THREE.BufferGeometry, look: Look, m?: THREE.Matrix4, o: AddOptions = {}): this {
    const g = geo;
    if (!g.index) {
      const c = g.attributes.position.count;
      const ix = new Uint32Array(c);
      for (let i = 0; i < c; i++) ix[i] = i;
      g.setIndex(new THREE.BufferAttribute(ix, 1));
    }
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    g.morphAttributes = {};
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    const pos = g.attributes.position;
    const nrm = g.attributes.normal;
    // posições e normais locais (antes da matriz), para UV polar, calor e autocolantes
    const local = new Float32Array(pos.array as Float32Array);
    const localN = new Float32Array(nrm.array as Float32Array);
    const srcUv = g.attributes.uv ? new Float32Array(g.attributes.uv.array as Float32Array) : null;
    if (m) g.applyMatrix4(m);
    const uvMode = o.uv ?? 'box';
    const uv = new Float32Array(n * 2);
    const col = new Float32Array(n * 3);
    const kpbr = new Float32Array(n * 4);
    const kfx = new Float32Array(n * 3);
    const dA = this.decals ? new Float32Array(n * 4) : null;
    const dB = this.decals ? new Float32Array(n * 4) : null;
    tmpColor.set(look.c);
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();
    const nl = new THREE.Vector3();
    const nf = new THREE.Vector3();
    const t2 = new THREE.Vector2();
    for (let i = 0; i < n; i++) {
      p.fromBufferAttribute(pos, i);
      nf.fromBufferAttribute(nrm, i);
      q.set(local[i * 3], local[i * 3 + 1], local[i * 3 + 2]);
      nl.set(localN[i * 3], localN[i * 3 + 1], localN[i * 3 + 2]);
      // UV em metros
      if (uvMode === 'box') {
        const ax = Math.abs(nf.x);
        const ay = Math.abs(nf.y);
        const az = Math.abs(nf.z);
        if (ax >= ay && ax >= az) {
          uv[i * 2] = p.z;
          uv[i * 2 + 1] = p.y;
        } else if (ay >= az) {
          uv[i * 2] = p.x;
          uv[i * 2 + 1] = p.z;
        } else {
          uv[i * 2] = p.x;
          uv[i * 2 + 1] = p.y;
        }
      } else if (uvMode === 'polar') {
        const r = Math.hypot(q.x, q.y);
        uv[i * 2] = r;
        uv[i * 2 + 1] = Math.atan2(q.y, q.x) * Math.max(r, 0.01);
      } else if (srcUv) {
        const k = uvMode === 'keep' ? 1 : uvMode;
        uv[i * 2] = srcUv[i * 2] * k;
        uv[i * 2 + 1] = srcUv[i * 2 + 1] * k;
      }
      t2.set(uv[i * 2], uv[i * 2 + 1]);
      col[i * 3] = tmpColor.r;
      col[i * 3 + 1] = tmpColor.g;
      col[i * 3 + 2] = tmpColor.b;
      kpbr[i * 4] = look.r;
      kpbr[i * 4 + 1] = look.m;
      kpbr[i * 4 + 2] = look.l;
      kpbr[i * 4 + 3] = o.heat ? o.heat(q, t2) : 0;
      const [d, rb, w] = (o.fx ?? this.fx)(p);
      kfx[i * 3] = Math.min(1, d * (look.dirt ?? 1));
      kfx[i * 3 + 1] = Math.min(1, rb + (look.rub ?? 0));
      kfx[i * 3 + 2] = Math.min(1, w * 2 * (look.wear ?? 0.5));
      if (dA && dB) {
        const a = o.decalA ? o.decalA(q, nl, p, nf) : NONE;
        const b = o.decalB ? o.decalB(q, nl, p, nf) : NONE;
        dA.set(a, i * 4);
        dB.set(b, i * 4);
      }
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('kpbr', new THREE.BufferAttribute(kpbr, 4));
    g.setAttribute('kfx', new THREE.BufferAttribute(kfx, 3));
    if (dA && dB) {
      g.setAttribute('dA', new THREE.BufferAttribute(dA, 4));
      g.setAttribute('dB', new THREE.BufferAttribute(dB, 4));
    }
    g.clearGroups();
    this.geos.push(g);
    return this;
  }

  get empty(): boolean {
    return this.geos.length === 0;
  }

  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.geos, false)!;
    this.geos.forEach((x) => x.dispose());
    this.geos.length = 0;
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ---------------------------------------------------------------------------
// Tubos com UV (u ao longo do tubo, v à volta, em metros) e normais analíticas

export const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * pontos ao longo de uma linha quebrada com cantos de raio `bend` (tubo dobrado):
 * poucos anéis nos troços retos (um a cada `maxStep`, para a torção do chassis
 * os poder curvar) e um a cada ~`bendStep` nas curvas
 */
export function bentPath(points: THREE.Vector3[], bend: number, bendStep = 0.02, maxStep = 0.15): THREE.Vector3[] {
  const out: THREE.Vector3[] = [points[0].clone()];
  const line = (a: THREE.Vector3, b: THREE.Vector3) => {
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / maxStep));
    for (let i = 1; i <= n; i++) out.push(a.clone().lerp(b, i / n));
  };
  let from = points[0].clone();
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const dIn = p.clone().sub(points[i - 1]);
    const dOut = points[i + 1].clone().sub(p);
    const k = Math.min(bend, dIn.length() * 0.45, dOut.length() * 0.45);
    const a = p.clone().addScaledVector(dIn.normalize(), -k);
    const b = p.clone().addScaledVector(dOut.normalize(), k);
    if (from.distanceToSquared(a) > 1e-10) line(from, a);
    const q = new THREE.QuadraticBezierCurve3(a, p.clone(), b);
    const n = Math.max(3, Math.ceil(q.getLength() / bendStep));
    for (let j = 1; j <= n; j++) out.push(q.getPoint(j / n));
    from = b;
  }
  line(from, points[points.length - 1].clone());
  return out;
}

/** furo poligonal com `n` lados (controla o número de triângulos das chapas) */
export function polyHole(cx: number, cy: number, r: number, n = 10): THREE.Path {
  const p = new THREE.Path();
  for (let i = 0; i <= n; i++) {
    const a = -(i / n) * Math.PI * 2;
    if (i === 0) p.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    else p.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  return p;
}

/** pontos de uma Catmull-Rom (tubos flexíveis: mangueiras, cabos, escape) */
export function smoothPath(points: THREE.Vector3[], segments = 24, tension = 0.5): THREE.Vector3[] {
  const c = new THREE.CatmullRomCurve3(points, false, 'catmullrom', tension);
  return c.getSpacedPoints(segments);
}

/**
 * Tubo ao longo de pontos: transporte paralelo do referencial (não torce), costura
 * duplicada (UV contínuo), raio em função de t ∈ [0, 1], tampas opcionais.
 */
export function pipe(pts: THREE.Vector3[], radius: number | ((t: number) => number), radial = 12, caps = true): THREE.BufferGeometry {
  // orçamento de triângulos: tubos finos não precisam de tantos lados
  {
    const rMax = typeof radius === 'number' ? radius : Math.max(radius(0), radius(0.5), radius(1));
    const cap = rMax < 0.002 ? 4 : rMax < 0.004 ? 6 : rMax < 0.008 ? 8 : rMax < 0.014 ? 10 : 64;
    radial = Math.min(radial, cap);
  }
  const rf = typeof radius === 'number' ? () => radius : radius;
  const N = pts.length;
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const along: number[] = [0];
  for (let s = 1; s < N; s++) along.push(along[s - 1] + pts[s].distanceTo(pts[s - 1]));
  const total = along[N - 1] || 1;
  let normal = new THREE.Vector3();
  const t = new THREE.Vector3();
  const bin = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const frames: { n: THREE.Vector3; b: THREE.Vector3; t: THREE.Vector3 }[] = [];
  for (let s = 0; s < N; s++) {
    if (s === 0) t.subVectors(pts[1], pts[0]);
    else if (s === N - 1) t.subVectors(pts[s], pts[s - 1]);
    else t.subVectors(pts[s + 1], pts[s - 1]);
    t.normalize();
    if (s === 0) {
      normal = Math.abs(t.y) < 0.9 ? V3(0, 1, 0) : V3(1, 0, 0);
    }
    normal.addScaledVector(t, -normal.dot(t)).normalize();
    bin.crossVectors(t, normal);
    frames.push({ n: normal.clone(), b: bin.clone(), t: t.clone() });
  }
  for (let s = 0; s < N; s++) {
    const r = rf(along[s] / total);
    const f = frames[s];
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      dir.copy(f.n).multiplyScalar(Math.cos(a)).addScaledVector(f.b, Math.sin(a));
      pos.push(pts[s].x + dir.x * r, pts[s].y + dir.y * r, pts[s].z + dir.z * r);
      nor.push(dir.x, dir.y, dir.z);
      uvs.push(along[s], (i / radial) * Math.PI * 2 * r);
    }
  }
  const W = radial + 1;
  for (let s = 0; s < N - 1; s++) {
    for (let i = 0; i < radial; i++) {
      const a = s * W + i;
      const b = a + 1;
      const c = a + W;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  if (caps) {
    for (const end of [0, N - 1]) {
      const f = frames[end];
      const sgn = end === 0 ? -1 : 1;
      const r = rf(end === 0 ? 0 : 1);
      const base = pos.length / 3;
      pos.push(pts[end].x, pts[end].y, pts[end].z);
      nor.push(f.t.x * sgn, f.t.y * sgn, f.t.z * sgn);
      uvs.push(0, 0);
      for (let i = 0; i < radial; i++) {
        const a = (i / radial) * Math.PI * 2;
        dir.copy(f.n).multiplyScalar(Math.cos(a)).addScaledVector(f.b, Math.sin(a));
        pos.push(pts[end].x + dir.x * r, pts[end].y + dir.y * r, pts[end].z + dir.z * r);
        nor.push(f.t.x * sgn, f.t.y * sgn, f.t.z * sgn);
        uvs.push(Math.cos(a) * r, Math.sin(a) * r);
      }
      for (let i = 0; i < radial; i++) {
        const a = base + 1 + i;
        const b = base + 1 + ((i + 1) % radial);
        if (sgn > 0) idx.push(base, a, b);
        else idx.push(base, b, a);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

/** tubo dobrado do chassis (troços retos e curvas de raio `bend`) */
export function bent(points: THREE.Vector3[], r: number, bend = 0.07, radial = 10): THREE.BufferGeometry {
  return pipe(bentPath(points, bend), r, radial);
}

/** tubo reto */
export function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, radial = 8, caps = true): THREE.BufferGeometry {
  return pipe([a, b], r, radial, caps);
}

/** mangueira / cabo (Catmull-Rom) */
export function hose(points: THREE.Vector3[], r: number, segments = 24, radial = 8): THREE.BufferGeometry {
  return pipe(smoothPath(points, segments), r, radial);
}

/**
 * Cordão de soldadura à volta de um tubo de raio `r` (eixo `dir`) no ponto `at`:
 * toro irregular (o cordão nunca é perfeito). UV em metros (u à volta do tubo).
 */
export function weldBead(at: THREE.Vector3, dir: THREE.Vector3, r: number, seed = 1, bead = 0.0026): THREE.BufferGeometry {
  const seg = 8;
  const rad = 3;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const d = dir.clone().normalize();
  const nA = Math.abs(d.y) < 0.9 ? V3(0, 1, 0) : V3(1, 0, 0);
  nA.addScaledVector(d, -nA.dot(d)).normalize();
  const nB = new THREE.Vector3().crossVectors(d, nA);
  const R = r + bead * 0.35;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    // cordão de largura e altura variáveis
    const wob = 1 + 0.22 * Math.sin(a * 3 + seed) + 0.12 * Math.sin(a * 7 + seed * 2.3);
    const off = 0.0012 * Math.sin(a * 2 + seed * 1.7);
    const radial = V3(0, 0, 0).addScaledVector(nA, Math.cos(a)).addScaledVector(nB, Math.sin(a));
    for (let j = 0; j <= rad; j++) {
      const b = (j / rad) * Math.PI; // meia secção (o cordão assenta no tubo)
      const w = bead * wob;
      const h = bead * 0.7 * wob * Math.sin(b);
      const p = at.clone().addScaledVector(d, Math.cos(b) * w + off).addScaledVector(radial, R - bead * 0.35 + h);
      pos.push(p.x, p.y, p.z);
      uvs.push((i / seg) * Math.PI * 2 * R, (j / rad) * bead * 2);
    }
  }
  const W = rad + 1;
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < rad; j++) {
      const a = i * W + j;
      idx.push(a, a + 1, a + W, a + 1, a + W + 1, a + W);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // normais para fora do tubo
  const nrm = g.attributes.normal;
  const pa = g.attributes.position;
  const v = new THREE.Vector3();
  const nn = new THREE.Vector3();
  let flip = 0;
  for (let i = 0; i < pa.count; i++) {
    v.fromBufferAttribute(pa, i).sub(at);
    v.addScaledVector(d, -v.dot(d));
    nn.fromBufferAttribute(nrm, i);
    flip += nn.dot(v) < 0 ? 1 : -1;
  }
  if (flip > 0) {
    const ix = g.index!.array as Uint16Array;
    for (let i = 0; i < ix.length; i += 3) {
      const t = ix[i + 1];
      ix[i + 1] = ix[i + 2];
      ix[i + 2] = t;
    }
    g.computeVertexNormals();
  }
  return g;
}

/** matriz que leva +Y para a direção `dir`, em `at` */
export function alignY(at: THREE.Vector3, dir: THREE.Vector3, scale = 1): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), dir.clone().normalize());
  return new THREE.Matrix4().compose(at, q, V3(scale, scale, scale));
}

/** matriz a partir de posição e rotação (Euler XYZ) */
export function M(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), V3(sx, sy, sz));
}

export function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
