import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * Ferramentas de modelação do carro: um "lote" de peças que acaba numa única
 * geometria (uma chamada de desenho), com cor e PBR (rugosidade, metalicidade)
 * por vértice, e primitivas usadas pelo modelo (tubos entre dois pontos, molas,
 * chapas recortadas, caixas arredondadas).
 */

const KEEP = new Set(['position', 'normal', 'uv']);
const tmpColor = new THREE.Color();

/**
 * Osso(s) de uma peça num lote com esqueleto: um índice (peça rígida) ou uma
 * função da posição do vértice *antes* da matriz da peça que devolve
 * [osso A, osso B, peso de B] (ex.: mola que estica entre as duas pontas).
 */
export type Skin = number | ((x: number, y: number, z: number) => [number, number, number]);

/** Junta peças com cor/PBR por vértice; `build()` devolve uma geometria indexada. */
export class PartBuilder {
  private readonly geos: THREE.BufferGeometry[] = [];
  /** osso das próximas peças (só nos lotes com `skinned`) */
  bone: Skin = 0;
  /**
   * plain: ignora cor/PBR (lotes de material único, ex.: pintura, carbono, borracha);
   * skinned: grava skinIndex/skinWeight por vértice (para um THREE.SkinnedMesh).
   */
  constructor(
    private readonly plain = false,
    private readonly skinned = false,
  ) {}

  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation = '#ffffff', rough = 0.5, metal = 0, m?: THREE.Matrix4): this {
    for (const name of Object.keys(geo.attributes)) if (!KEEP.has(name)) geo.deleteAttribute(name);
    if (this.skinned) {
      const pos = geo.attributes.position;
      const n = pos.count;
      const si = new Uint16Array(n * 4);
      const sw = new Float32Array(n * 4);
      const bone = this.bone;
      for (let i = 0; i < n; i++) {
        if (typeof bone === 'number') {
          si[i * 4] = bone;
          sw[i * 4] = 1;
        } else {
          const [b0, b1, w] = bone(pos.getX(i), pos.getY(i), pos.getZ(i));
          si[i * 4] = b0;
          si[i * 4 + 1] = b1;
          sw[i * 4] = 1 - w;
          sw[i * 4 + 1] = w;
        }
      }
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    }
    if (m) geo.applyMatrix4(m);
    geo.morphAttributes = {};
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const n = geo.attributes.position.count;
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
    if (!geo.index) {
      const idx = new Uint32Array(n);
      for (let i = 0; i < n; i++) idx[i] = i;
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    if (!this.plain) {
      tmpColor.set(color);
      const col = new Float32Array(n * 3);
      const pbr = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        col[i * 3] = tmpColor.r;
        col[i * 3 + 1] = tmpColor.g;
        col[i * 3 + 2] = tmpColor.b;
        pbr[i * 2] = rough;
        pbr[i * 2 + 1] = metal;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('pbr', new THREE.BufferAttribute(pbr, 2));
    }
    geo.clearGroups();
    this.geos.push(geo);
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
    return g;
  }
}

// ---------------------------------------------------------------------------
// Transformações

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** matriz a partir de posição, rotação (Euler XYZ) e escala */
export function M(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  return new THREE.Matrix4().compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
}

/** matriz que leva o eixo local +Y (de 0 a |p1-p0|) para o segmento p0 → p1 */
export function segMatrix(p0: THREE.Vector3, p1: THREE.Vector3): THREE.Matrix4 {
  const d = _v.subVectors(p1, p0).normalize();
  _q.setFromUnitVectors(UP, d);
  return new THREE.Matrix4().compose(p0, _q, _s.set(1, 1, 1));
}

export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------------------
// Primitivas

/** cilindro ao longo de +Y, de y=0 a y=len */
export function cylY(r0: number, r1: number, len: number, seg = 8, open = false): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r1, r0, len, seg, 1, open).translate(0, len / 2, 0);
}

/** varão (cilindro) entre dois pontos */
export function rod(p0: THREE.Vector3, p1: THREE.Vector3, r: number, seg = 6, open = true): THREE.BufferGeometry {
  return cylY(r, r, p0.distanceTo(p1), seg, open).applyMatrix4(segMatrix(p0, p1));
}

/** caixa com arestas arredondadas, centrada (seg = 0: caixa simples) */
export function rbox(w: number, h: number, d: number, r: number, seg = 1): THREE.BufferGeometry {
  if (seg <= 0) return new THREE.BoxGeometry(w, h, d);
  return new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2, h / 2, d / 2) * 0.999);
}

/** esfera simples */
export function ball(r: number, seg = 6): THREE.BufferGeometry {
  return new THREE.SphereGeometry(r, seg, Math.max(3, seg - 2));
}

/** mola helicoidal ao longo de +Y (0..len), raio médio r, arame de raio wire */
export function helix(r: number, len: number, turns: number, wire: number, segPerTurn = 10, radial = 4): THREE.BufferGeometry {
  class Helix extends THREE.Curve<THREE.Vector3> {
    override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
      const a = t * turns * Math.PI * 2;
      return target.set(Math.cos(a) * r, t * len, Math.sin(a) * r);
    }
  }
  return new THREE.TubeGeometry(new Helix(), Math.round(turns * segPerTurn), wire, radial, false);
}

/** contorno fechado a partir de pontos 2D */
export function shape(pts: [number, number][], holes: THREE.Path[] = []): THREE.Shape {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  s.holes.push(...holes);
  return s;
}

/** furo circular */
export function hole(cx: number, cy: number, r: number): THREE.Path {
  const p = new THREE.Path();
  p.absarc(cx, cy, r, 0, Math.PI * 2, true);
  return p;
}

/** furo oblongo (rasgo) entre dois centros */
export function slot(x0: number, y0: number, x1: number, y1: number, r: number): THREE.Path {
  const a = Math.atan2(y1 - y0, x1 - x0);
  const p = new THREE.Path();
  p.absarc(x1, y1, r, a - Math.PI / 2, a + Math.PI / 2, false);
  p.absarc(x0, y0, r, a + Math.PI / 2, a + (3 * Math.PI) / 2, false);
  p.closePath();
  return p;
}

/** chapa: contorno no plano XY extrudido em +Z com espessura `depth` */
export function plate(s: THREE.Shape, depth: number, curveSegments = 6): THREE.BufferGeometry {
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments });
}

/** perfil de revolução à volta do eixo Z (pontos [raio, z]) — lathe com eixo Y rodado para Z */
export function latheZ(pts: [number, number][], segments: number): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(
    pts.map(([r, z]) => new THREE.Vector2(r, z)),
    segments,
  );
  g.rotateX(Math.PI / 2);
  return g;
}

/** prisma hexagonal ao longo de Z (porcas, cubos sextavados), de z0 a z1 */
export function hexZ(r: number, z0: number, z1: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r, r, z1 - z0, 6).rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2);
}
