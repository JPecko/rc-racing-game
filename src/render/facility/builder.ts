import * as THREE from 'three';
import { type FacMat, facMaterial } from './materials';

/**
 * Lote de geometria do recinto, por material: tudo em coordenadas do mundo, sem
 * índices, com normal, UV em metros, cor por vértice (tinta × oclusão cozida) e
 * `aSplash` (sujidade da chuva junto ao chão, 0..1). No fim dá uma malha por
 * material e por célula de ~`cell` m (para o recorte pela câmara funcionar num
 * recinto de 500 m).
 */
export class FacBuilder {
  private readonly parts = new Map<string, { p: number[]; n: number[]; uv: number[]; c: number[]; s: number[] }>();
  private readonly tmpC = new THREE.Color();
  private readonly v = new THREE.Vector3();
  private readonly nrm = new THREE.Vector3();
  private readonly m3 = new THREE.Matrix3();
  constructor(readonly cell = 170) {}

  private bucket(mat: FacMat, x: number, z: number, shadow: boolean) {
    // (todas as peças fazem sombra: menos malhas, menos chamadas de desenho)
    void shadow;
    const key = `${mat}|1|${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
    let b = this.parts.get(key);
    if (!b) this.parts.set(key, (b = { p: [], n: [], uv: [], c: [], s: [] }));
    return b;
  }

  /**
   * Quadrilátero plano a→b→c→d (anti-horário visto de fora). UV = projeção em `u` e
   * `v` (vetores unitários, metros) a partir de `o`. `k` = fator de sombra em cada canto
   * (oclusão cozida), `sp` = sujidade em cada canto.
   */
  quad(
    mat: FacMat,
    a: V3, b: V3, c: V3, d: V3,
    color: string | THREE.Color,
    u: V3, v: V3, o: V3,
    k: [number, number, number, number] = [1, 1, 1, 1],
    sp: [number, number, number, number] = [0, 0, 0, 0],
    shadow = true,
  ): void {
    const col = typeof color === 'string' ? this.tmpC.set(color) : color;
    const cx = (a[0] + c[0]) / 2;
    const cz = (a[2] + c[2]) / 2;
    const bk = this.bucket(mat, cx, cz, shadow);
    // normal da face
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = d[0] - a[0], e2y = d[1] - a[1], e2z = d[2] - a[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const pts = [a, b, c, d];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const p = pts[i];
      bk.p.push(p[0], p[1], p[2]);
      bk.n.push(nx, ny, nz);
      const dx = p[0] - o[0], dy = p[1] - o[1], dz = p[2] - o[2];
      bk.uv.push(dx * u[0] + dy * u[1] + dz * u[2], dx * v[0] + dy * v[1] + dz * v[2]);
      bk.c.push(col.r * k[i], col.g * k[i], col.b * k[i]);
      bk.s.push(sp[i]);
    }
  }

  /** como `quad`, mas vira a ordem dos cantos se a normal não apontar para `want` */
  face(
    mat: FacMat,
    a: V3, b: V3, c: V3, d: V3,
    want: V3,
    color: string | THREE.Color,
    u: V3, v: V3, o: V3,
    k: [number, number, number, number] = [1, 1, 1, 1],
    sp: [number, number, number, number] = [0, 0, 0, 0],
    shadow = true,
  ): void {
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = d[0] - a[0], e2y = d[1] - a[1], e2z = d[2] - a[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (nx * want[0] + ny * want[1] + nz * want[2] >= 0) this.quad(mat, a, b, c, d, color, u, v, o, k, sp, shadow);
    else this.quad(mat, a, d, c, b, color, u, v, o, [k[0], k[3], k[2], k[1]], [sp[0], sp[3], sp[2], sp[1]], shadow);
  }

  /** triângulo (para empenas e tacaniças), virado para `want` */
  tri(mat: FacMat, a: V3, b: V3, c: V3, want: V3, color: string | THREE.Color, u: V3, v: V3, o: V3, k = 1, shadow = true): void {
    this.face(mat, a, b, c, c, want, color, u, v, o, [k, k, k, k], [0, 0, 0, 0], shadow);
  }

  /**
   * Junta uma geometria: `scale` aplica-se primeiro (as UV saem das posições já à
   * escala, projetadas no plano de cada face, em metros), depois `place` (rotação e
   * posição no mundo). `shade(yLocal)` escurece por altura (ex.: junto ao chão).
   */
  geo(
    mat: FacMat,
    g: THREE.BufferGeometry,
    scale: V3,
    place: THREE.Matrix4,
    color: string | THREE.Color,
    shade?: (y: number, ny: number) => number,
    shadow = true,
    splash = 0,
  ): void {
    const col = (typeof color === 'string' ? this.tmpC.set(color) : color).clone();
    const src = g.index ? g.toNonIndexed() : g;
    const pos = src.getAttribute('position');
    const nor = src.getAttribute('normal');
    this.v.setFromMatrixPosition(place);
    const bk = this.bucket(mat, this.v.x, this.v.z, shadow);
    this.m3.getNormalMatrix(place);
    const sx = scale[0], sy = scale[1], sz = scale[2];
    for (let t = 0; t < pos.count; t += 3) {
      // normal (local, à escala) da face → eixo dominante para as UV
      const ax = pos.getX(t) * sx, ay = pos.getY(t) * sy, az = pos.getZ(t) * sz;
      const bx = pos.getX(t + 1) * sx, by = pos.getY(t + 1) * sy, bz = pos.getZ(t + 1) * sz;
      const cx = pos.getX(t + 2) * sx, cy = pos.getY(t + 2) * sy, cz = pos.getZ(t + 2) * sz;
      const fx = Math.abs((by - ay) * (cz - az) - (bz - az) * (cy - ay));
      const fy = Math.abs((bz - az) * (cx - ax) - (bx - ax) * (cz - az));
      const fz = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
      const axis = fx >= fy && fx >= fz ? 0 : fy >= fz ? 1 : 2;
      for (let j = 0; j < 3; j++) {
        const i = t + j;
        const lx = pos.getX(i) * sx, ly = pos.getY(i) * sy, lz = pos.getZ(i) * sz;
        this.v.set(lx, ly, lz).applyMatrix4(place);
        bk.p.push(this.v.x, this.v.y, this.v.z);
        // normal com a escala não uniforme: divide pela escala
        this.nrm.set(nor.getX(i) / sx, nor.getY(i) / sy, nor.getZ(i) / sz).normalize().applyMatrix3(this.m3).normalize();
        bk.n.push(this.nrm.x, this.nrm.y, this.nrm.z);
        if (axis === 0) bk.uv.push(lz, ly);
        else if (axis === 1) bk.uv.push(lx, lz);
        else bk.uv.push(lx, ly);
        const k = shade ? shade(ly, nor.getY(i)) : 1;
        bk.c.push(col.r * k, col.g * k, col.b * k);
        bk.s.push(splash > 0 ? splash * Math.max(0, 1 - ly / 0.6) * (1 - Math.abs(nor.getY(i))) : 0);
      }
    }
    if (src !== g) src.dispose();
  }

  /** caixa centrada em (x, y, z), w (x local) × h × d (z local), rodada `ry` em Y */
  box(mat: FacMat, x: number, y: number, z: number, w: number, h: number, d: number, ry: number, color: string | THREE.Color, shade?: (y: number, ny: number) => number, shadow = true, splash = 0): void {
    PLACE.compose(this.v.set(x, y, z), Q.setFromAxisAngle(UP, ry), ONE);
    this.geo(mat, BOX, [w, h, d], PLACE.clone(), color, shade, shadow, splash);
  }

  /** caixa com rotação completa (euler YXZ) */
  boxR(mat: FacMat, x: number, y: number, z: number, w: number, h: number, d: number, rx: number, ry: number, rz: number, color: string | THREE.Color, shadow = true): void {
    PLACE.compose(this.v.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz, 'YXZ')), ONE);
    this.geo(mat, BOX, [w, h, d], PLACE.clone(), color, undefined, shadow);
  }

  /** cilindro vertical (ou deitado com rx/rz), raio r, altura h */
  cyl(mat: FacMat, x: number, y: number, z: number, r: number, h: number, color: string | THREE.Color, rx = 0, ry = 0, rz = 0, seg: 6 | 8 | 12 | 16 = 8, shadow = true): void {
    PLACE.compose(this.v.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz, 'YXZ')), ONE);
    this.geo(mat, CYLS[seg], [r * 2, h, r * 2], PLACE.clone(), color, undefined, shadow);
  }

  build(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'recinto';
    for (const [key, b] of this.parts) {
      if (!b.p.length) continue;
      const [mat, sh] = key.split('|') as [FacMat, string];
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(b.c, 3));
      geo.setAttribute('aSplash', new THREE.Float32BufferAttribute(b.s, 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, facMaterial(mat));
      mesh.castShadow = sh === '1';
      mesh.receiveShadow = true;
      g.add(mesh);
    }
    this.parts.clear();
    return g;
  }
}

export type V3 = [number, number, number];

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const PLACE = new THREE.Matrix4();
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYLS: Record<number, THREE.BufferGeometry> = {
  6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  8: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  12: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  16: new THREE.CylinderGeometry(0.5, 0.5, 1, 16),
};

/** sombra cozida junto ao chão: 0,55 no chão a 1 a ~1,2 m */
export const groundAO = (y0: number) => (y: number) => 0.6 + 0.4 * Math.min(1, Math.max(0, (y - y0) / 1.2));
