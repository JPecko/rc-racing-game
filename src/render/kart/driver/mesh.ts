import * as THREE from 'three';

/**
 * Ferramentas de modelação do piloto: um lote de peças com esqueleto (índices e
 * pesos de 2 ossos por vértice), UV e, opcionalmente, cor e PBR por vértice; e
 * "lofts" de secções com UV (para as texturas do fato e das luvas).
 */

/** osso de uma peça: um índice (peça rígida) ou função da posição (repouso) → [osso A, osso B, peso de B] */
export type Skin = number | ((p: THREE.Vector3) => [number, number, number]);
/** cor, rugosidade, metalicidade */
export type Finish = [string, number, number];
export type FinishFn = Finish | ((p: THREE.Vector3, n: THREE.Vector3) => Finish);

const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _c = new THREE.Color();

export class SkinBuilder {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly uv: number[] = [];
  private readonly si: number[] = [];
  private readonly sw: number[] = [];
  private readonly col: number[] = [];
  private readonly pbr: number[] = [];
  private readonly idx: number[] = [];

  /** `skinned`: grava os ossos; `vertexPbr`: grava cor e PBR por vértice */
  constructor(
    private readonly skinned = true,
    private readonly vertexPbr = false,
  ) {}

  /**
   * junta uma geometria (já no referencial de repouso, ou levada para lá por `m`); o
   * acabamento avalia-se na posição local, os ossos na posição de repouso
   */
  add(g: THREE.BufferGeometry, skin: Skin = 0, finish: FinishFn = ['#ffffff', 1, 0], m?: THREE.Matrix4): this {
    if (!g.attributes.normal) g.computeVertexNormals();
    // acabamento pela posição local (antes da matriz)
    const fin: Finish[] = [];
    if (this.vertexPbr) {
      const P0 = g.attributes.position;
      const N0 = g.attributes.normal;
      for (let i = 0; i < P0.count; i++) {
        fin.push(typeof finish === 'function' ? finish(_p.fromBufferAttribute(P0, i), _n.fromBufferAttribute(N0, i)) : finish);
      }
    }
    if (m) g.applyMatrix4(m);
    const P = g.attributes.position;
    const N = g.attributes.normal;
    const U = g.attributes.uv;
    const base = this.pos.length / 3;
    for (let i = 0; i < P.count; i++) {
      _p.fromBufferAttribute(P, i);
      _n.fromBufferAttribute(N, i);
      this.pos.push(_p.x, _p.y, _p.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      if (U) this.uv.push(U.getX(i), U.getY(i));
      else this.uv.push(0, 0);
      if (this.skinned) {
        if (typeof skin === 'number') {
          this.si.push(skin, 0, 0, 0);
          this.sw.push(1, 0, 0, 0);
        } else {
          const [a, b, w] = skin(_p);
          this.si.push(a, b, 0, 0);
          this.sw.push(1 - w, w, 0, 0);
        }
      }
      if (this.vertexPbr) {
        const f = fin[i];
        _c.set(f[0]);
        this.col.push(_c.r, _c.g, _c.b);
        this.pbr.push(f[1], f[2]);
      }
    }
    const flip = m ? m.determinant() < 0 : false;
    if (g.index) {
      const ix = g.index;
      for (let i = 0; i < ix.count; i += 3) {
        const a = ix.getX(i) + base;
        const b = ix.getX(i + 1) + base;
        const c = ix.getX(i + 2) + base;
        if (flip) this.idx.push(a, c, b);
        else this.idx.push(a, b, c);
      }
    } else {
      for (let i = 0; i < P.count; i += 3) {
        if (flip) this.idx.push(base + i, base + i + 2, base + i + 1);
        else this.idx.push(base + i, base + i + 1, base + i + 2);
      }
    }
    g.dispose();
    return this;
  }

  get triangles(): number {
    return this.idx.length / 3;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.skinned) {
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    }
    if (this.vertexPbr) {
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
      g.setAttribute('pbr', new THREE.Float32BufferAttribute(this.pbr, 2));
    }
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

export interface LoftUV {
  /** retângulo do atlas (0..1); sem ele, UV métrico × `metric` (texturas que repetem) */
  rect?: [number, number, number, number];
  metric?: number;
  caps?: [boolean, boolean];
}

/**
 * Superfície entre anéis fechados (mesmo número de pontos) com UV: u à volta
 * (coluna duplicada na costura, com as normais da costura em média), v ao longo
 * (pela distância entre os centros). As normais saem para fora.
 */
export function loftUV(rings: THREE.Vector3[][], o: LoftUV = {}): THREE.BufferGeometry {
  const n = rings[0].length;
  const S = rings.length;
  const centres = rings.map((r) => r.reduce((acc, p) => acc.add(p), new THREE.Vector3()).divideScalar(r.length));
  const cum = [0];
  for (let s = 1; s < S; s++) cum.push(cum[s - 1] + centres[s].distanceTo(centres[s - 1]));
  const total = cum[S - 1] || 1;
  const pos: number[] = [];
  const uv: number[] = [];
  for (let s = 0; s < S; s++) {
    // perímetro (para o UV métrico)
    let per = 0;
    const arc = [0];
    for (let i = 1; i <= n; i++) {
      per += rings[s][i % n].distanceTo(rings[s][i - 1]);
      arc.push(per);
    }
    for (let i = 0; i <= n; i++) {
      const p = rings[s][i % n];
      pos.push(p.x, p.y, p.z);
      if (o.rect) {
        const [u0, v0, u1, v1] = o.rect;
        uv.push(u0 + ((u1 - u0) * i) / n, v0 + ((v1 - v0) * cum[s]) / total);
      } else {
        const k = o.metric ?? 1;
        uv.push(arc[i] * k, cum[s] * k);
      }
    }
  }
  const idx: number[] = [];
  const W = n + 1;
  for (let s = 0; s < S - 1; s++) {
    for (let i = 0; i < n; i++) {
      const a = s * W + i;
      const b = a + 1;
      const c = a + W;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  // tampas (vértices próprios)
  const caps = o.caps ?? [false, false];
  for (const end of [0, 1]) {
    if (!caps[end]) continue;
    const s = end === 0 ? 0 : S - 1;
    const base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const p = rings[s][i];
      pos.push(p.x, p.y, p.z);
      uv.push(uv[(s * W + i) * 2], uv[(s * W + i) * 2 + 1]);
    }
    const c = centres[s];
    const ci = pos.length / 3;
    pos.push(c.x, c.y, c.z);
    uv.push(uv[s * W * 2], uv[s * W * 2 + 1]);
    for (let i = 0; i < n; i++) {
      const a = base + i;
      const b = base + ((i + 1) % n);
      if (end === 0) idx.push(ci, b, a);
      else idx.push(ci, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // para fora? (normal de um vértice do meio contra o centro do anel)
  const sm = Math.floor(S / 2);
  const nm = new THREE.Vector3().fromBufferAttribute(g.attributes.normal, sm * W + Math.floor(n / 4));
  const pm = new THREE.Vector3().fromBufferAttribute(g.attributes.position, sm * W + Math.floor(n / 4)).sub(centres[sm]);
  if (nm.dot(pm) < 0) {
    const ix = g.index!.array as Uint16Array | Uint32Array;
    for (let i = 0; i < ix.length; i += 3) {
      const t = ix[i + 1];
      ix[i + 1] = ix[i + 2];
      ix[i + 2] = t;
    }
    g.index!.needsUpdate = true;
    g.computeVertexNormals();
  }
  // costura: normais iguais nas duas colunas
  const N = g.attributes.normal;
  for (let s = 0; s < S; s++) {
    const a = s * W;
    const b = a + n;
    _n.set(N.getX(a) + N.getX(b), N.getY(a) + N.getY(b), N.getZ(a) + N.getZ(b)).normalize();
    N.setXYZ(a, _n.x, _n.y, _n.z);
    N.setXYZ(b, _n.x, _n.y, _n.z);
  }
  return g;
}

/**
 * Anel superelíptico: c + u·cos·a + v·sin·b (expoente p: 2 = elipse), começando
 * em θ0; `r(θ)` multiplica o raio (pregas, assimetrias).
 */
export function sring(
  c: THREE.Vector3,
  u: THREE.Vector3,
  v: THREE.Vector3,
  a: number,
  b: number,
  n: number,
  p = 2,
  r?: (theta: number) => number,
  bNeg?: number,
): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const e = 2 / p;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const k = r ? r(t) : 1;
    const bb = st < 0 && bNeg !== undefined ? bNeg : b;
    out.push(
      c
        .clone()
        .addScaledVector(u, Math.sign(ct) * Math.pow(Math.abs(ct), e) * a * k)
        .addScaledVector(v, Math.sign(st) * Math.pow(Math.abs(st), e) * bb * k),
    );
  }
  return out;
}

/** caminho por pontos com cantos arredondados (raio `bend`), amostrado a cada `step` m */
export function roundedPath(points: THREE.Vector3[], bend: number, step: number): THREE.Vector3[] {
  const path = new THREE.CurvePath<THREE.Vector3>();
  let from = points[0].clone();
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const dIn = p.clone().sub(points[i - 1]);
    const dOut = points[i + 1].clone().sub(p);
    const k = Math.min(bend, dIn.length() * 0.45, dOut.length() * 0.45);
    const a = p.clone().addScaledVector(dIn.normalize(), -k);
    const b = p.clone().addScaledVector(dOut.normalize(), k);
    path.add(new THREE.LineCurve3(from, a));
    path.add(new THREE.QuadraticBezierCurve3(a, p.clone(), b));
    from = b;
  }
  path.add(new THREE.LineCurve3(from, points[points.length - 1].clone()));
  const n = Math.max(2, Math.ceil(path.getLength() / step));
  return path.getSpacedPoints(n);
}

/**
 * Tubo de secção variável ao longo de pontos, com referencial transportado
 * (sem torção): `m0` dá a direção de θ = 0 no início e `qHint` a de θ = 90°. `prof(l, θ)` devolve os
 * semi-eixos [a (ao longo de m), b (ao longo de q)] à distância l do início.
 */
export function limbRings(
  pts: THREE.Vector3[],
  m0: THREE.Vector3,
  n: number,
  prof: (l: number, L: number) => [number, number, number?],
  mod?: (l: number, theta: number) => number,
  qHint?: THREE.Vector3,
): THREE.Vector3[][] {
  const rings: THREE.Vector3[][] = [];
  let hand = 1;
  let m = m0.clone();
  let l = 0;
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += pts[i].distanceTo(pts[i - 1]);
  for (let s = 0; s < pts.length; s++) {
    if (s > 0) l += pts[s].distanceTo(pts[s - 1]);
    const t = (s < pts.length - 1 ? pts[s + 1].clone().sub(pts[s]) : pts[s].clone().sub(pts[s - 1])).normalize();
    m.addScaledVector(t, -m.dot(t)).normalize();
    const q = new THREE.Vector3().crossVectors(t, m);
    if (s === 0 && qHint && q.dot(qHint) < 0) hand = -1;
    q.multiplyScalar(hand);
    const [a, b, p] = prof(l, L);
    rings.push(sring(pts[s], m, q, a, b, n, p ?? 2, mod ? (th) => mod(l, th) : undefined));
    m = m.clone();
  }
  return rings;
}

export const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
