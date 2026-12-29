import * as THREE from 'three';

/**
 * Primitivas de modelação do kart (as do buggy estão em ../car/parts.ts): superfícies
 * "loft" entre secções, tubos de raio variável ao longo de uma curva e secções
 * superelípticas (caixas de cantos redondos, como as peças de plástico injetado).
 */

/**
 * Superfície entre secções (anéis fechados com o mesmo número de pontos), com
 * tampas opcionais nas pontas. As normais saem para fora se os anéis rodarem no
 * sentido direto vistos do primeiro para o último (verificado com `flip`).
 */
export function loft(rings: THREE.Vector3[][], capStart = true, capEnd = true, flip = false): THREE.BufferGeometry {
  const n = rings[0].length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (const r of rings) for (const p of r) pos.push(p.x, p.y, p.z);
  for (let s = 0; s < rings.length - 1; s++) {
    for (let i = 0; i < n; i++) {
      const a = s * n + i;
      const b = s * n + ((i + 1) % n);
      const c = (s + 1) * n + i;
      const d = (s + 1) * n + ((i + 1) % n);
      if (flip) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  }
  const cap = (ring: THREE.Vector3[], base: number, reverse: boolean) => {
    const c = new THREE.Vector3();
    for (const p of ring) c.add(p);
    c.divideScalar(ring.length);
    const ci = pos.length / 3;
    pos.push(c.x, c.y, c.z);
    for (let i = 0; i < n; i++) {
      const a = base + i;
      const b = base + ((i + 1) % n);
      if (reverse !== flip) idx.push(ci, a, b);
      else idx.push(ci, b, a);
    }
  };
  // tampas com vértices próprios (aresta viva, normal plana)
  const capRing = (ring: THREE.Vector3[], reverse: boolean) => {
    const base = pos.length / 3;
    for (const p of ring) pos.push(p.x, p.y, p.z);
    cap(ring, base, reverse);
  };
  if (capStart) capRing(rings[0], false);
  if (capEnd) capRing(rings[rings.length - 1], true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Pontos de uma superelipse (expoente `p`: 2 = elipse, 4+ = caixa de cantos
 * redondos) no plano (u, v) de centro c: c + u·a·cosθ + v·b·sinθ.
 */
export function superRing(c: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, a: number, b: number, p: number, n: number, shape?: (cu: number, cv: number) => [number, number]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const e = 2 / p;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    let cu = Math.sign(ct) * Math.pow(Math.abs(ct), e);
    let cv = Math.sign(st) * Math.pow(Math.abs(st), e);
    if (shape) [cu, cv] = shape(cu, cv);
    out.push(c.clone().addScaledVector(u, cu * a).addScaledVector(v, cv * b));
  }
  return out;
}

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
export const AXES = { X, Y, Z };

/**
 * Tubo ao longo de uma curva (Catmull-Rom pelos pontos), com raio em função de
 * t ∈ [0, 1] e tampas nas pontas. Serve para os tubos do chassis dobrados, o
 * escape (raio variável), os braços e as pernas do piloto.
 */
export function sweep(points: THREE.Vector3[], radius: number | ((t: number) => number), segments = 24, radial = 10, caps = true, tension = 0.5): THREE.BufferGeometry {
  const curve = points.length === 2 ? new THREE.LineCurve3(points[0], points[1]) : new THREE.CatmullRomCurve3(points, false, 'catmullrom', tension);
  const frames = curve.computeFrenetFrames(segments, false);
  const rf = typeof radius === 'number' ? () => radius : radius;
  const rings: THREE.Vector3[][] = [];
  for (let s = 0; s <= segments; s++) {
    const t = s / segments;
    const p = curve.getPointAt(t);
    const r = rf(t);
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      ring.push(p.clone().addScaledVector(frames.normals[s], Math.cos(a) * r).addScaledVector(frames.binormals[s], Math.sin(a) * r));
    }
    rings.push(ring);
  }
  return orientOutward(loft(rings, caps, caps));
}

/** tubo reto entre dois pontos (raio constante) */
export function tube(a: THREE.Vector3, b: THREE.Vector3, r: number, radial = 10): THREE.BufferGeometry {
  return sweep([a, b], r, 1, radial, true);
}

/**
 * Tubo dobrado por vários pontos com cantos de raio `bend` (como um tubo de
 * chassis: troços retos e curvas), em vez de uma Catmull-Rom.
 */
export function bentTube(points: THREE.Vector3[], r: number, bend = 0.06, radial = 10): THREE.BufferGeometry {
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
  const len = path.getLength();
  const segments = Math.max(4, Math.ceil(len / 0.03));
  const pts = path.getSpacedPoints(segments);
  // referencial que não roda (transporte paralelo) ao longo dos pontos
  const rings: THREE.Vector3[][] = [];
  let normal = new THREE.Vector3();
  for (let s = 0; s < pts.length; s++) {
    const t = (s < pts.length - 1 ? pts[s + 1].clone().sub(pts[s]) : pts[s].clone().sub(pts[s - 1])).normalize();
    if (s === 0) {
      normal = Math.abs(t.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      normal.addScaledVector(t, -normal.dot(t)).normalize();
    } else {
      normal.addScaledVector(t, -normal.dot(t)).normalize();
    }
    const bin = new THREE.Vector3().crossVectors(t, normal);
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      ring.push(pts[s].clone().addScaledVector(normal, Math.cos(a) * r).addScaledVector(bin, Math.sin(a) * r));
    }
    rings.push(ring);
  }
  return orientOutward(loft(rings, true, true));
}

/**
 * Garante as normais para fora numa superfície fechada (aproximadamente
 * convexa por secções): se a maioria das normais apontar para o centróide, vira
 * os triângulos.
 */
export function orientOutward(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.attributes.position;
  const nrm = g.attributes.normal;
  const idx = g.index!;
  // centróide local de cada triângulo comparado com o centro da secção não é trivial: usa o volume com sinal
  let vol = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(pos, idx.getX(i));
    b.fromBufferAttribute(pos, idx.getX(i + 1));
    c.fromBufferAttribute(pos, idx.getX(i + 2));
    vol += a.dot(b.cross(c));
  }
  if (vol < 0) {
    const arr = idx.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const t = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = t;
    }
    idx.needsUpdate = true;
    g.computeVertexNormals();
  }
  void nrm;
  return g;
}

export const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
