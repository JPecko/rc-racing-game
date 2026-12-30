import * as THREE from 'three';
import { hexZ, latheZ, plate, rbox, shape } from '../../car/parts';
import { SUEDE_CYCLES } from '../kartMaterials';
import { KitBuilder, L, M, V3, hose, polyHole, smooth, type Look } from '../kit';
import {
  BUTTON_Y,
  BUTTON_Z,
  DASH_BOTTOM,
  DASH_D,
  DASH_H,
  DASH_PIVOT,
  DASH_W,
  DISH,
  FACE_H,
  FACE_W,
  FACE_X,
  FACE_Y,
  GRIP_FROM,
  GRIP_RR,
  GRIP_RX,
  GRIP_TO,
  HAND_PHI,
  RIM_R,
  RIM_TUBE,
  SPOKE_PHI,
} from './spec';

/**
 * Volante de kart de competição e caixa do registador de dados (geometria).
 *
 * - **aro** de Ø 290 mm ao centro (~320 mm por fora dos punhos, como os
 *   volantes de kart a sério, pequenos): tubo de 21,6 mm forrado a borracha;
 *   **punhos** de camurça sobre espuma das 8 h às 10 h (e das 2 h às 4 h) com
 *   secção oval ergonómica (mais grossa para a frente e para trás), nervuras
 *   para os dedos do lado de trás, pontas afinadas com um degrau onde acaba a
 *   camurça e **costura cruzada** do lado de dentro (linha cinzenta, com os
 *   furos da agulha na textura); marca amarela ao meio, em cima
 * - **prato fundo** de alumínio escovado (3 mm) recuado 40 mm para a coluna,
 *   com três braços vazados (dois quase horizontais, onde o polegar descansa,
 *   e um em baixo) e furos de aligeiramento; **cubo** maquinado com 6
 *   parafusos de cabeça cilíndrica e anilhas, porca da coluna
 * - **suporte do painel** em chapa dobrada preso aos dois parafusos de cima,
 *   e o cabo do sensor que desce pela coluna com duas abraçadeiras
 * - **painel** (`dash`, noutro grupo: vibra no suporte): caixa de plástico com
 *   costas abauladas, rebordo de borracha à volta do vidro, 4 botões de
 *   borracha, parafusos da caixa, ficha e os dois parafusos do suporte. O
 *   vidro/ecrã é uma malha à parte (dashDisplay.ts).
 *
 * Tudo no referencial do volante (spec.ts); o painel no seu (origem no suporte).
 */

const SUEDE: Look = { c: '#1f1f21', r: 0.92, m: 0, l: L.SUEDE, wear: 0.3, dirt: 0.4 };
const RIM_RUBBER: Look = { c: '#1a1b1d', r: 0.62, m: 0, l: L.RUBBER, wear: 0.5, dirt: 0.6 };
const THREAD: Look = { c: '#8e8f92', r: 0.8, m: 0, l: L.RUBBER, wear: 0, dirt: 0.4 };
const MARKER: Look = { c: '#e0b21c', r: 0.55, m: 0, l: L.PLASTIC, wear: 0.6 };
const ALU_BRUSHED: Look = { c: '#7d838a', r: 0.33, m: 1, l: L.BRUSHED, wear: 0.4 };
const ALU_MACH: Look = { c: '#c9cdd2', r: 0.22, m: 1, l: L.MACHINED, wear: 0.3 };
const ANOD_BLACK: Look = { c: '#1b1c1f', r: 0.34, m: 0.7, l: L.ANOD, wear: 0.6 };
const STEEL_BLACK: Look = { c: '#2a2b2e', r: 0.36, m: 1, l: L.ZINC, wear: 0.3 };
const ZINC: Look = { c: '#cbc6b4', r: 0.3, m: 1, l: L.ZINC, wear: 0.3 };
const HOUSING: Look = { c: '#202226', r: 0.58, m: 0, l: L.PLASTIC, wear: 0.45 };
const HOUSING_DARK: Look = { c: '#16171a', r: 0.5, m: 0, l: L.PLASTIC, wear: 0.3 };
const BEZEL: Look = { c: '#121314', r: 0.7, m: 0, l: L.RUBBER, wear: 0.3, dirt: 0.5 };
const BUTTON: Look = { c: '#3b3d42', r: 0.66, m: 0, l: L.RUBBER, wear: 0.8 };
const CABLE: Look = { c: '#141416', r: 0.5, m: 0, l: L.RUBBER, wear: 0.1 };
const TIE: Look = { c: '#101011', r: 0.45, m: 0, l: L.PLASTIC, wear: 0 };
const CONNECTOR: Look = { c: '#9a9a96', r: 0.35, m: 1, l: L.MACHINED, wear: 0.2 };

export interface SteeringWheelParts {
  /** raio do aro (ao centro do tubo) e diâmetro do punho (m) */
  radius: number;
  rimThickness: number;
  /** onde as mãos agarram, ao centro do tubo (esquerda, direita), referencial do volante */
  grips: [THREE.Vector3, THREE.Vector3];
  /** caixa do painel (referencial do painel) */
  dash: THREE.BufferGeometry;
  /** referencial do painel no do volante (só translação; a inclinação é afinável na malha) */
  dashPivot: THREE.Vector3;
}

/** perfil do punho em φ' (φ do lado esquerdo; o direito usa π − φ): [semieixo radial, axial, relevo(θ)] */
function gripProfile(phiL: number, theta: number): [number, number, number] {
  const t = (phiL - GRIP_FROM) / (GRIP_TO - GRIP_FROM);
  const e = smooth(0, 0.07, t) * smooth(1, 0.93, t);
  const end = RIM_TUBE + 0.001; // degrau onde acaba a camurça
  const rr = end + (GRIP_RR - end) * e;
  const rx = end + (GRIP_RX - end) * e;
  // nervuras entre os dedos (do lado de trás e de dentro, onde as pontas dos dedos assentam)
  const d = 0.02 / RIM_R; // largura de um dedo
  let ridge = 0;
  for (let k = -2; k <= 2; k++) ridge = Math.max(ridge, Math.exp(-(((phiL - HAND_PHI + 0.15 * d - k * d) / (0.22 * d)) ** 2)));
  let dt = theta - (245 * Math.PI) / 180;
  dt = Math.atan2(Math.sin(dt), Math.cos(dt));
  const wTheta = Math.exp(-((dt / 0.95) ** 2));
  // apoio da palma (inchaço suave do lado de fora/frente, no meio do punho)
  let dp = theta - (35 * Math.PI) / 180;
  dp = Math.atan2(Math.sin(dp), Math.cos(dp));
  const palm = Math.exp(-((dp / 0.8) ** 2)) * Math.exp(-(((phiL - HAND_PHI) / 0.3) ** 2));
  return [rr, rx, e * (0.0014 * ridge * wTheta + 0.0009 * palm)];
}

/**
 * Varrimento do aro entre φ0 e φ1: secção (θ: 0 = fora, π/2 = para o piloto,
 * π = dentro, 3π/2 = atrás). UV: u = comprimento do aro (m); v = θ/2π × `vScale`.
 * Normais pela superfície paramétrica (sem vinco na costura).
 */
function rimSweep(phi0: number, phi1: number, nPhi: number, nTheta: number, prof: (phi: number, theta: number) => [number, number, number], vScale: number): THREE.BufferGeometry {
  const P = (phi: number, th: number, out: THREE.Vector3) => {
    const [rr, rx, ex] = prof(phi, th);
    const c = Math.cos(th);
    const s = Math.sin(th);
    const rad = rr * c + ex * c;
    const ax = rx * s + ex * s;
    return out.set(ax, (RIM_R + rad) * Math.sin(phi), (RIM_R + rad) * Math.cos(phi));
  };
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const n = new THREE.Vector3();
  const e = 1e-4;
  for (let i = 0; i <= nPhi; i++) {
    const phi = phi0 + ((phi1 - phi0) * i) / nPhi;
    for (let j = 0; j <= nTheta; j++) {
      const th = (j / nTheta) * Math.PI * 2;
      P(phi, th, p);
      P(phi + e, th, a).sub(P(phi - e, th, n));
      P(phi, th + e, b).sub(P(phi, th - e, n));
      n.crossVectors(a, b).normalize();
      // para fora do centro do tubo
      const cx = p.x;
      const cy = p.y - RIM_R * Math.sin(phi);
      const cz = p.z - RIM_R * Math.cos(phi);
      if (n.x * cx + n.y * cy + n.z * cz < 0) n.negate();
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      uvs.push(RIM_R * phi, (j / nTheta) * vScale);
    }
  }
  const W = nTheta + 1;
  for (let i = 0; i < nPhi; i++)
    for (let j = 0; j < nTheta; j++) {
      const q = i * W + j;
      idx.push(q, q + 1, q + W, q + 1, q + W + 1, q + W);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  // enrolamento: a face tem de olhar para onde a normal aponta
  const pa = new THREE.Vector3().fromBufferAttribute(g.attributes.position, idx[0]);
  const pb = new THREE.Vector3().fromBufferAttribute(g.attributes.position, idx[1]);
  const pc = new THREE.Vector3().fromBufferAttribute(g.attributes.position, idx[2]);
  const fn = pb.sub(pa).cross(pc.sub(pa));
  const n0 = new THREE.Vector3().fromBufferAttribute(g.attributes.normal, idx[0]);
  if (fn.dot(n0) < 0) {
    for (let k = 0; k < idx.length; k += 3) {
      const t = idx[k + 1];
      idx[k + 1] = idx[k + 2];
      idx[k + 2] = t;
    }
    g.setIndex(idx);
  }
  return g;
}

/** pontos da costura cruzada do punho (lado de dentro, θ = π): quads finos de linha */
function stitches(phi0: number, phi1: number, mirror: boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const step = 0.0042 / RIM_R;
  const half = 0.0028; // meia largura do ponto, ao longo da secção
  const w = 0.00045; // meia espessura da linha
  const pt = (phiL: number, dth: number, lift: number) => {
    const phi = mirror ? Math.PI - phiL : phiL;
    const th = Math.PI + dth;
    const [rr, rx, ex] = gripProfile(phiL, th);
    const c = Math.cos(th);
    const s = Math.sin(th);
    const rad = (rr + ex + lift) * c;
    const ax = (rx + ex + lift) * s;
    return V3(ax, (RIM_R + rad) * Math.sin(phi), (RIM_R + rad) * Math.cos(phi));
  };
  for (let f = phi0 + step; f < phi1 - step; f += step) {
    for (const sgn of [-1, 1]) {
      // um ponto em diagonal sobre a costura
      const a = pt(f - step * 0.42, (-sgn * half) / GRIP_RR, 0.00025);
      const b = pt(f + step * 0.42, (sgn * half) / GRIP_RR, 0.00025);
      const nrm = V3(-1, 0, 0); // aproximada: para dentro do aro → recalculada abaixo
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const phi = mirror ? Math.PI - f : f;
      nrm.set(-mid.x * 0.3, -Math.sin(phi), -Math.cos(phi)).normalize();
      const dir = b.clone().sub(a).normalize();
      const side = new THREE.Vector3().crossVectors(nrm, dir).normalize().multiplyScalar(w);
      const base = pos.length / 3;
      for (const q of [a.clone().add(side), a.clone().sub(side), b.clone().add(side), b.clone().sub(side)]) {
        pos.push(q.x, q.y, q.z);
        nor.push(nrm.x, nrm.y, nrm.z);
        uvs.push(0, 0);
      }
      idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  // os dois enrolamentos possíveis: duplica com a ordem trocada (linha vista dos dois lados)
  const back = idx.slice();
  for (let k = 0; k < back.length; k += 3) [back[k + 1], back[k + 2]] = [back[k + 2], back[k + 1]];
  g.setIndex([...idx, ...back]);
  return g;
}

/**
 * Tira de chapa (espessura `h`) ao longo de um braço: centro em P(t) =
 * radial·r(t) + x·x(t); a secção vai de `a(t)` a `b(t)` na direção lateral.
 */
function spokeStrip(phi: number, t0: number, t1: number, n: number, r: (t: number) => number, x: (t: number) => number, a: (t: number) => number, b: (t: number) => number, h: number): THREE.BufferGeometry {
  const rad = V3(0, Math.sin(phi), Math.cos(phi));
  const lat = V3(0, Math.cos(phi), -Math.sin(phi));
  const rings: THREE.Vector3[][] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const c = rad.clone().multiplyScalar(r(t)).add(V3(x(t), 0, 0));
    // normal da chapa: perpendicular à tangente e à lateral (para o piloto)
    const dt = 1e-3;
    const tan = rad.clone().multiplyScalar(r(t + dt) - r(t - dt)).add(V3(x(t + dt) - x(t - dt), 0, 0)).normalize();
    const nrm = new THREE.Vector3().crossVectors(lat, tan).normalize();
    if (nrm.x < 0) nrm.negate();
    const A = a(t);
    const B = b(t);
    rings.push([
      c.clone().addScaledVector(lat, A).addScaledVector(nrm, h / 2),
      c.clone().addScaledVector(lat, B).addScaledVector(nrm, h / 2),
      c.clone().addScaledVector(lat, B).addScaledVector(nrm, -h / 2),
      c.clone().addScaledVector(lat, A).addScaledVector(nrm, -h / 2),
    ]);
  }
  // caixa: 4 faces ao longo + tampas, com vértices próprios por face (arestas vivas)
  const pos: number[] = [];
  const idx: number[] = [];
  const quad = (p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3) => {
    const k = pos.length / 3;
    pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  for (let i = 0; i < n; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    for (let s = 0; s < 4; s++) {
      const s1 = (s + 1) % 4;
      quad(r0[s], r1[s], r1[s1], r0[s1]);
    }
  }
  const f = rings[0];
  const l = rings[n];
  quad(f[0], f[1], f[2], f[3]);
  quad(l[3], l[2], l[1], l[0]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  // a orientação das faces depende do sentido da lateral: garante normais para fora do centro da tira
  const p = ng.attributes.position;
  const nn = ng.attributes.normal;
  const centre = new THREE.Vector3();
  for (const ring of rings) for (const q of ring) centre.add(q);
  centre.divideScalar(rings.length * 4);
  let out = 0;
  for (let i = 0; i < p.count; i += 3) {
    const v = V3(p.getX(i), p.getY(i), p.getZ(i)).sub(centre);
    out += v.dot(V3(nn.getX(i), nn.getY(i), nn.getZ(i)));
  }
  if (out < 0) {
    const arr = p.array as Float32Array;
    for (let i = 0; i < p.count; i += 3) {
      for (let c = 0; c < 3; c++) {
        const t = arr[(i + 1) * 3 + c];
        arr[(i + 1) * 3 + c] = arr[(i + 2) * 3 + c];
        arr[(i + 2) * 3 + c] = t;
      }
    }
    ng.computeVertexNormals();
  }
  return ng;
}

/** desgaste/sujidade do volante pela posição: punhos gastos onde a palma assenta, pó em baixo */
const wheelFx = (p: THREE.Vector3): [number, number, number] => {
  const r = Math.hypot(p.y, p.z);
  const onRim = r > RIM_R - 0.02;
  const phi = Math.atan2(p.y, Math.abs(p.z));
  const palm = onRim ? Math.exp(-(((phi - HAND_PHI) / 0.32) ** 2)) : 0;
  const top = onRim && p.y > 0 ? smooth(0.1, 0.145, p.y) : 0;
  const low = smooth(0.02, -0.12, p.y);
  return [0.12 + 0.35 * low + (onRim ? 0 : 0.15), 0.05, Math.min(1, 0.25 + 0.75 * palm + 0.4 * top)];
};

/** acrescenta o volante (aro, punhos, prato, cubo, parafusos, suporte do painel, cabo) a `st` e devolve o resto */
export function buildSteeringWheel(st: KitBuilder, columnLength: number): SteeringWheelParts {
  const add = (g: THREE.BufferGeometry, look: Look, m?: THREE.Matrix4, o: Parameters<KitBuilder['add']>[3] = {}) => st.add(g, look, m, { fx: wheelFx, ...o });
  // ---------------------------------------------------------------- aro e punhos
  for (const mirror of [false, true]) {
    const prof = (phi: number, th: number) => gripProfile(mirror ? Math.PI - phi : phi, th);
    const [p0, p1] = mirror ? [Math.PI - GRIP_TO, Math.PI - GRIP_FROM] : [GRIP_FROM, GRIP_TO];
    // v: uma volta do tubo = um ciclo da textura da camurça (a costura fica em θ = π, do lado de dentro)
    add(rimSweep(p0, p1, 46, 20, prof, 1 / SUEDE_CYCLES), SUEDE, undefined, { uv: 'keep' });
    add(stitches(GRIP_FROM + 0.05, GRIP_TO - 0.05, mirror), THREAD, undefined, { uv: 'keep' });
  }
  const bare = (): [number, number, number] => [RIM_TUBE, RIM_TUBE, 0];
  const lap = 0.03; // a camurça cobre a ponta do aro nu
  const circ = 2 * Math.PI * RIM_TUBE;
  add(rimSweep(GRIP_TO - lap, Math.PI - GRIP_TO + lap, 14, 12, bare, circ), RIM_RUBBER, undefined, { uv: 'keep' });
  add(rimSweep(-Math.PI + -GRIP_FROM - lap, GRIP_FROM + lap, 26, 12, bare, circ), RIM_RUBBER, undefined, { uv: 'keep' });
  // marca amarela ao meio (em cima)
  const mk = (12 / 2 / 1000) / RIM_R;
  add(rimSweep(Math.PI / 2 - mk, Math.PI / 2 + mk, 3, 12, (): [number, number, number] => [RIM_TUBE + 0.0003, RIM_TUBE + 0.0003, 0], circ), MARKER, undefined, { uv: 'keep' });

  // ---------------------------------------------------------------- prato fundo e braços
  const xc = -DISH;
  const plateT = 0.003;
  {
    const s = shape(
      Array.from({ length: 40 }, (_, i): [number, number] => {
        const a = (i / 40) * Math.PI * 2;
        return [Math.cos(a) * 0.047, Math.sin(a) * 0.047];
      }),
      [polyHole(0, 0, 0.011, 14), ...[0.5, 0.5 + (2 * Math.PI) / 3, 0.5 + (4 * Math.PI) / 3].map((a) => polyHole(Math.cos(a + Math.PI / 6) * 0.037, Math.sin(a + Math.PI / 6) * 0.037, 0.0055, 10))],
    );
    // a forma está no plano (−z, y) do volante; a espessura vai para +x
    add(plate(s, plateT, 4).rotateY(Math.PI / 2), ALU_BRUSHED, M(xc - plateT / 2, 0, 0), { uv: 'polar' });
  }
  const r0 = 0.036;
  const r1 = RIM_R - 0.004;
  const xr = -0.006;
  const xOf = (t: number) => xc + (xr - xc) * (t * t * (3 - 2 * t));
  const rOf = (t: number) => r0 + (r1 - r0) * t;
  for (const phi of [SPOKE_PHI, Math.PI - SPOKE_PHI, -Math.PI / 2]) {
    const wOf = (t: number) => 0.017 - 0.005 * t; // meia largura
    const slot = (t: number) => 0.0055 - 0.0022 * t; // meia largura do rasgo
    const tA = 0.2;
    const tB = 0.82;
    add(spokeStrip(phi, 0, tA, 3, rOf, xOf, (t) => -wOf(t), wOf, plateT), ALU_BRUSHED);
    add(spokeStrip(phi, tB, 1, 3, rOf, xOf, (t) => -wOf(t), wOf, plateT), ALU_BRUSHED);
    add(spokeStrip(phi, tA, tB, 8, rOf, xOf, (t) => -wOf(t), (t) => -slot(t), plateT), ALU_BRUSHED);
    add(spokeStrip(phi, tA, tB, 8, rOf, xOf, slot, wOf, plateT), ALU_BRUSHED);
  }

  // ---------------------------------------------------------------- cubo, parafusos e porca da coluna
  {
    const z0 = xc - plateT / 2; // face de trás do prato (perfil em z → x)
    add(
      latheZ(
        [
          [0.0102, z0],
          [0.033, z0],
          [0.033, z0 - 0.006],
          [0.026, z0 - 0.011],
          [0.018, z0 - 0.026],
          [0.017, z0 - 0.05],
          [0.0102, z0 - 0.05],
        ],
        24,
      ).rotateY(Math.PI / 2),
      ALU_MACH,
      undefined,
      { uv: 'polar' },
    );
    // porca da coluna e anilha, à frente do prato
    const xf = xc + plateT / 2;
    add(new THREE.CylinderGeometry(0.0145, 0.0145, 0.0015, 20).rotateZ(Math.PI / 2), ZINC, M(xf + 0.00075, 0, 0));
    add(hexZ(0.0118, 0, 0.009).rotateY(Math.PI / 2), STEEL_BLACK, M(xf + 0.0015, 0, 0));
    add(new THREE.CylinderGeometry(0.006, 0.0075, 0.003, 12).rotateZ(-Math.PI / 2), ALU_MACH, M(xf + 0.012, 0, 0));
    // 6 parafusos de cabeça cilíndrica com sextavado interior, com anilhas
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const y = Math.sin(a) * 0.026;
      const z = Math.cos(a) * 0.026;
      add(new THREE.CylinderGeometry(0.0058, 0.0058, 0.0011, 12).rotateZ(Math.PI / 2), ZINC, M(xf + 0.00055, y, z));
      add(new THREE.CylinderGeometry(0.0046, 0.0048, 0.0052, 12).rotateZ(-Math.PI / 2), STEEL_BLACK, M(xf + 0.0011 + 0.0026, y, z));
      // sextavado interior: prisma escuro rebaixado (a tampa fica 0,3 mm abaixo da cabeça)
      add(hexZ(0.0022, 0, 0.0004).rotateY(Math.PI / 2), { c: '#050505', r: 0.9, m: 0, l: L.RUBBER, wear: 0 }, M(xf + 0.0011 + 0.0049, y, z));
    }
  }

  // ---------------------------------------------------------------- suporte do painel (chapa dobrada)
  {
    const [dx, dy] = DASH_PIVOT;
    const xf = xc + plateT / 2;
    const yb = 0.0225;
    const t = 0.0025;
    const w = 0.042;
    // pé nos dois parafusos de cima, sobe e dobra para a frente até às costas do painel
    const a = V3(xf + 0.0012 + t / 2, yb - 0.006, 0);
    const b = V3(xf + 0.0012 + t / 2, dy - 0.004, 0);
    const c = V3(dx - t / 2, dy + 0.004, 0);
    add(rbox(t, b.y - a.y, w, 0.001, 1), ANOD_BLACK, M(a.x, (a.y + b.y) / 2, 0));
    const len = Math.hypot(c.x - b.x, c.y - b.y);
    const ang = Math.atan2(c.y - b.y, c.x - b.x);
    add(new THREE.BoxGeometry(len, t, w), ANOD_BLACK, M((b.x + c.x) / 2, (b.y + c.y) / 2, 0, 0, 0, ang));
    add(rbox(t, 0.03, w, 0.001, 1), ANOD_BLACK, M(c.x, dy + 0.01, 0));
  }

  // ---------------------------------------------------------------- cabo do sensor pela coluna, com abraçadeiras
  {
    const [dx, dy] = DASH_PIVOT;
    const pts = [V3(dx - 0.002, dy - 0.006, -0.03), V3(dx - 0.012, dy - 0.03, -0.034), V3(xc - 0.012, -0.005, -0.03), V3(xc - 0.045, -0.006, -0.0215), V3(-0.12, -0.002, -0.0155), V3(-0.22, 0.0, -0.0142), V3(-Math.min(0.3, columnLength - 0.06), 0.0, -0.0142)];
    add(hose(pts, 0.0024, 26, 6), CABLE, undefined, { uv: 'keep' });
    for (const x of [-0.13, -0.24]) add(new THREE.TorusGeometry(0.0128, 0.0012, 4, 14).rotateY(Math.PI / 2), TIE, M(x, 0, 0));
  }

  // ---------------------------------------------------------------- painel (referencial do painel: origem no suporte)
  const dk = new KitBuilder(() => [0.12, 0, 0.35]);
  const cy = DASH_BOTTOM + DASH_H / 2;
  // caixa: frente plana, costas abauladas (eletrónica e bateria)
  dk.add(rbox(DASH_D * 0.62, DASH_H, DASH_W, 0.008, 2), HOUSING, M(DASH_D - (DASH_D * 0.62) / 2, cy, 0));
  dk.add(rbox(DASH_D * 0.55, DASH_H * 0.82, DASH_W * 0.86, 0.012, 2), HOUSING_DARK, M(DASH_D * 0.32, cy + 0.002, 0));
  // rebordo de borracha à volta do vidro
  const lipW = 0.0026;
  const lipH = 0.0019;
  const fx = DASH_D + lipH / 2;
  dk.add(new THREE.BoxGeometry(lipH, lipW, FACE_W + 2 * lipW), BEZEL, M(fx, FACE_Y + FACE_H / 2 + lipW / 2, 0));
  dk.add(new THREE.BoxGeometry(lipH, lipW, FACE_W + 2 * lipW), BEZEL, M(fx, FACE_Y - FACE_H / 2 - lipW / 2, 0));
  for (const s of [-1, 1]) dk.add(new THREE.BoxGeometry(lipH, FACE_H, lipW), BEZEL, M(fx, FACE_Y, s * (FACE_W / 2 + lipW / 2)));
  // fundo debaixo do vidro (não se vê através dele: o ecrã é opaco)
  dk.add(new THREE.BoxGeometry(0.0006, FACE_H, FACE_W), HOUSING_DARK, M(FACE_X - 0.0008, FACE_Y, 0));
  // botões de borracha (cúpula sobre um aro) e a membrana à volta
  dk.add(rbox(0.0012, 0.013, 0.112, 0.0012, 1), BEZEL, M(DASH_D + 0.0006, BUTTON_Y, 0));
  for (const z of BUTTON_Z) {
    dk.add(new THREE.CylinderGeometry(0.0054, 0.0058, 0.0022, 16).rotateZ(-Math.PI / 2), BUTTON, M(DASH_D + 0.0012 + 0.0011, BUTTON_Y, z));
    dk.add(new THREE.SphereGeometry(0.0054, 16, 4, 0, Math.PI * 2, 0, 0.5).rotateZ(-Math.PI / 2), BUTTON, M(DASH_D + 0.0012 + 0.0022 - 0.0054 * Math.cos(0.5), BUTTON_Y, z));
  }
  // parafusos da caixa (cantos de baixo, à frente) e das costas
  for (const s of [-1, 1]) {
    dk.add(new THREE.CylinderGeometry(0.0019, 0.0019, 0.0012, 8).rotateZ(-Math.PI / 2), STEEL_BLACK, M(DASH_D + 0.0006, DASH_BOTTOM + 0.0055, s * (DASH_W / 2 - 0.006)));
    dk.add(new THREE.CylinderGeometry(0.0019, 0.0019, 0.0012, 8).rotateZ(-Math.PI / 2), STEEL_BLACK, M(DASH_D + 0.0006, DASH_BOTTOM + DASH_H - 0.0028, s * (DASH_W / 2 - 0.0042)));
  }
  // parafusos do suporte (cabeças sextavadas atrás) e a ficha do cabo
  for (const s of [-1, 1]) dk.add(hexZ(0.0042, 0, 0.004).rotateY(Math.PI / 2), ZINC, M(-0.0025 - 0.004, 0.01, s * 0.012));
  dk.add(new THREE.CylinderGeometry(0.0055, 0.0055, 0.012, 14), CONNECTOR, M(0.004, DASH_BOTTOM + 0.004, -0.03));
  dk.add(new THREE.CylinderGeometry(0.0062, 0.0062, 0.004, 14), HOUSING_DARK, M(0.004, DASH_BOTTOM + 0.011, -0.03));
  const dash = dk.build();
  void FACE_X;

  const hy = Math.sin(HAND_PHI) * RIM_R;
  const hz = Math.cos(HAND_PHI) * RIM_R;
  return {
    radius: RIM_R,
    rimThickness: 2 * GRIP_RR,
    grips: [V3(0, hy, hz), V3(0, hy, -hz)],
    dash,
    dashPivot: V3(DASH_PIVOT[0], DASH_PIVOT[1], DASH_PIVOT[2]),
  };
}
