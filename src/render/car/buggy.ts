import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarParams } from '../../physics/car';
import { M, PartBuilder, type Skin, V, ball, cylY, helix, hexZ, hole, latheZ, plate, rbox, rod, segMatrix, shape, slot } from './parts';
import { shellGeometry } from './shell';

/**
 * Modelo detalhado de um buggy 1/10 4WD genérico (não é réplica de nenhum kit
 * comercial), gerado por código:
 *
 * - suspensa (rola/arfa com a carroçaria): chassis em alumínio com rasgos e
 *   "kick-up" à frente, caixas de diferencial, torres de amortecedores em carbono,
 *   amortecedores com corpo anodizado, veio e mola, convés superior, bateria
 *   "stick" com fitas, motor sem escovas com dissipador, ESC com ventoinha,
 *   servo com salva-servos, recetor com tubo de antena, cabos, para-choques,
 *   suportes de asa, carroçaria em lexan e asa com abas laterais.
 * - suspensão (malha com esqueleto, `suspension`): braços triangulares,
 *   tirantes de sopé, barras de direção, semieixos CVD com foles e
 *   amortecedores. Cada peça tem o seu osso por canto (ver `SuspCorner`): os
 *   braços e tirantes rodam à volta da ponta na manga para seguir a carroçaria;
 *   os amortecedores têm o corpo preso à torre, a haste ao braço e a mola estica
 *   entre os dois.
 * - rodas (instanciadas, 4 cópias): pneu de pitões (carcaça + 88 pitões
 *   sextavados em 4 filas desencontradas), jante de prato com cubo sextavado e
 *   porca, e manga de eixo / porta-cubo.
 *
 * Todas as coordenadas são do carro (m): +X frente, +Y cima, -Z esquerda,
 * chão em y = 0; as rodas são modeladas no referencial da roda esquerda
 * (eixo em Z, face de fora para -Z).
 */
/** peça entre a carroçaria (`inner`) e a manga / roda (`outer`, fixa) */
export interface SuspLink {
  inner: THREE.Vector3;
  outer: THREE.Vector3;
  /** estica para manter as duas pontas ligadas (tirantes, semieixos); os braços só rodam */
  stretch: boolean;
  /** osso (índice no esqueleto) */
  bone: number;
}

/** um canto da suspensão (FL, FR, RL, RR), em coordenadas do carro */
export interface SuspCorner {
  /** braço, tirante de sopé, semieixo e (à frente) barra de direção */
  links: SuspLink[];
  /** o braço que leva a ponta de baixo do amortecedor (= links[0]) */
  arm: SuspLink;
  /** pontas do amortecedor em repouso: em baixo no braço, em cima na torre */
  shockLow: THREE.Vector3;
  shockUp: THREE.Vector3;
  shockLowBone: number;
  shockUpBone: number;
}

/** ossos por canto: braço, haste, corpo do amortecedor, tirante, semieixo, direção */
export const BONES_PER_CORNER = 6;

export interface BuggyGeometry {
  /** altura do referencial da geometria suspensa */
  bodyY: number;
  /** geometrias da parte suspensa, já relativas a bodyY */
  paint: THREE.BufferGeometry;
  carbon: THREE.BufferGeometry;
  sprung: THREE.BufferGeometry;
  /** suspensão (coordenadas do carro), com skinIndex/skinWeight: 4 × BONES_PER_CORNER ossos */
  suspension: THREE.BufferGeometry;
  corners: SuspCorner[];
  /** referencial da roda esquerda */
  tyre: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
  upright: THREE.BufferGeometry;
  /** largura de referência do pneu (as rodas da frente e de trás escalam em Z) */
  tyreWidth: number;
}

// cores e PBR: [cor, rugosidade, metalicidade]. Valores físicos: metais com
// metalicidade 1 e a cor = F0 (alumínio #d6d8db, crómio #c4c6c8, aço mais escuro;
// anodizado = metal tingido), dielétricos com 0 e albedo ≥ ~0,025 (nylon e borracha
// pretos são cinzentos muito escuros, não pretos); a mola é aço pintado (dielétrico)
type Finish = [string, number, number];
const NYLON: Finish = ['#2e2f32', 0.55, 0];
const NYLON_GREY: Finish = ['#45484d', 0.5, 0];
const ALU: Finish = ['#d6d8db', 0.3, 1];
const ALU_CHASSIS: Finish = ['#c3c7cc', 0.36, 1];
const GUNMETAL: Finish = ['#5a5f67', 0.34, 1];
const BLUE_ANO: Finish = ['#2b62d4', 0.27, 1];
const TIN: Finish = ['#d9ad4a', 0.22, 1];
const CHROME: Finish = ['#c4c6c8', 0.08, 1];
const STEEL: Finish = ['#a9adb1', 0.32, 1];
const SPRING: Finish = ['#c0321d', 0.36, 0];
const RUBBER: Finish = ['#333333', 0.85, 0];
const BATTERY: Finish = ['#2f3136', 0.28, 0];
const LABEL: Finish = ['#e2661b', 0.4, 0];
const WIRE_RED: Finish = ['#c22a1f', 0.45, 0];
const WIRE_BLACK: Finish = ['#2a2a2a', 0.45, 0];
const WIRE_BLUE: Finish = ['#2852b8', 0.45, 0];
const RIM: Finish = ['#e0dfda', 0.42, 0];
const ANT_CAP: Finish = ['#f0a020', 0.45, 0];

const add = (b: PartBuilder, g: THREE.BufferGeometry, f: Finish, m?: THREE.Matrix4) => b.add(g, f[0], f[1], f[2], m);

/** chapa no plano XZ (contorno em (x, z)), espessura para baixo a partir de yTop */
function planXZ(s: THREE.Shape, t: number, yTop: number): THREE.BufferGeometry {
  return plate(s, t).rotateX(Math.PI / 2).translate(0, yTop, 0);
}

/** chapa vertical no plano YZ (contorno em (z, y)), centrada em x, inclinada `lean` rad para trás */
function planeYZ(s: THREE.Shape, t: number, x: number, yPivot: number, lean: number): [THREE.BufferGeometry, THREE.Matrix4] {
  const m = new THREE.Matrix4()
    .makeTranslation(x, yPivot, 0)
    .multiply(new THREE.Matrix4().makeRotationZ(lean))
    .multiply(new THREE.Matrix4().makeTranslation(0, -yPivot, 0));
  const g = plate(s, t).rotateY(Math.PI / 2).translate(-t / 2, 0, 0).applyMatrix4(m);
  return [g, m];
}

/** dobra para cima a frente do chassis ("kick-up") */
const KICK_X = 0.17;
const KICK = Math.tan(0.25);
function kick(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    if (x > KICK_X) p.setY(i, p.getY(i) + (x - KICK_X) * KICK);
  }
  g.computeVertexNormals();
  return g;
}

const mirrorZ = (pts: [number, number][]): [number, number][] => {
  // contorno simétrico em z: os pontos dados são o lado esquerdo (z < 0), da traseira para a frente
  const right = pts.map(([x, z]) => [x, -z] as [number, number]).reverse();
  return [...pts, ...right];
};
const mirrorU = (pts: [number, number][]): [number, number][] => {
  // contorno simétrico em u (torres): pontos dados com u ≥ 0, de baixo para cima
  const left = pts.map(([u, v]) => [-u, v] as [number, number]).reverse();
  return [...pts, ...left];
};

export function buildBuggy(params: CarParams): BuggyGeometry {
  const a = params.cgToFront;
  const b = params.cgToRear;
  const t = params.trackWidth / 2;
  const R = params.wheelRadius;
  const bodyY = R + 0.005;
  const CH = 0.0225; // face de cima do chassis

  const sprung = new PartBuilder();
  const carbon = new PartBuilder(true);
  const paint = new PartBuilder(true);
  const susp = new PartBuilder(false, true);
  /** canto: 0 FL, 1 FR, 2 RL, 3 RR (esquerda = -Z) */
  const cornerOf = (front: boolean, s: number) => (front ? 0 : 2) + (s > 0 ? 1 : 0);
  const corners: SuspCorner[] = [];

  // =====================================================================
  // chassis: placa de alumínio de 2,5 mm com rasgos e parafusos de cabeça embutida
  {
    const outline = mirrorZ([
      [-0.178, -0.03],
      [-0.17, -0.042],
      [-0.14, -0.05],
      [-0.06, -0.054],
      [0.07, -0.054],
      [0.12, -0.046],
      [0.165, -0.034],
      [0.208, -0.026],
      [0.214, -0.016],
    ]);
    const holes = [
      slot(-0.15, 0, -0.105, 0, 0.0065),
      slot(-0.045, 0.034, 0.055, 0.034, 0.004),
      slot(-0.045, -0.034, 0.055, -0.034, 0.004),
      slot(0.075, 0, 0.13, 0, 0.0055),
      hole(0.185, 0, 0.006),
      hole(-0.07, 0.0, 0.004),
      hole(0.02, 0.0, 0.004),
    ];
    add(sprung, kick(planXZ(shape(outline, holes), 0.0025, CH)), ALU_CHASSIS);
    // chanfro brilhante nas arestas (fita fina por cima do contorno)
    for (const [x, z] of [
      [-0.16, -0.032],
      [-0.16, 0.032],
      [-0.09, -0.045],
      [-0.09, 0.045],
      [0.0, -0.046],
      [0.0, 0.046],
      [0.1, -0.04],
      [0.1, 0.04],
      [-0.03, 0.0],
      [0.06, 0.0],
    ]) {
      add(sprung, cylY(0.0028, 0.0028, 0.0004, 8), STEEL, M(x, CH, z));
    }
  }

  // =====================================================================
  // caixas de diferencial (frente e trás) e saídas
  {
    add(sprung, rbox(0.042, 0.034, 0.052, 0.008, 2), NYLON, M(a, CH + 0.017, 0));
    add(sprung, rbox(0.052, 0.046, 0.06, 0.01, 2), NYLON, M(-b, CH + 0.023, 0));
    // tampas da caixa e reforço do suporte dos braços
    add(sprung, rbox(0.03, 0.022, 0.06, 0.004), NYLON_GREY, M(a, CH + 0.009, 0));
    add(sprung, rbox(0.04, 0.026, 0.066, 0.004), NYLON_GREY, M(-b, CH + 0.011, 0));
    for (const s of [-1, 1]) {
      for (const x of [a, -b]) {
        // saídas de diferencial (copos dos CVD)
        add(sprung, cylY(0.0062, 0.0062, 0.012, 10), ALU, M(x, R, s * 0.026, (s * Math.PI) / 2).multiply(M(0, -0.006, 0)));
      }
    }
    // suportes dos braços (blocos em alumínio anodizado)
    for (const x of [a - 0.017, a + 0.017, -b - 0.021, -b + 0.021]) {
      add(sprung, rbox(0.008, 0.009, 0.064, 0.002, 0), BLUE_ANO, M(x, CH + 0.0045, 0));
    }
  }

  // =====================================================================
  // torres em carbono de 4 mm e amortecedores
  const frontTower = shape(
    mirrorU([
      [0.028, 0.05],
      [0.046, 0.063],
      [0.083, 0.077],
      [0.088, 0.084],
      [0.082, 0.091],
      [0.04, 0.094],
      [0.0, 0.095],
    ]),
    [slot(-0.022, 0.071, 0.022, 0.071, 0.0065), hole(0.074, 0.085, 0.0018), hole(-0.074, 0.085, 0.0018), hole(0.052, 0.083, 0.003), hole(-0.052, 0.083, 0.003)],
  );
  const rearTower = shape(
    mirrorU([
      [0.03, 0.056],
      [0.05, 0.071],
      [0.096, 0.09],
      [0.1, 0.098],
      [0.094, 0.105],
      [0.045, 0.108],
      [0.0, 0.109],
    ]),
    [slot(-0.026, 0.079, 0.026, 0.079, 0.0072), hole(0.087, 0.097, 0.0018), hole(-0.087, 0.097, 0.0018), hole(0.064, 0.096, 0.0032), hole(-0.064, 0.096, 0.0032)],
  );
  const [ftGeo, ftM] = planeYZ(frontTower, 0.004, a - 0.014, 0.05, 0.17);
  const [rtGeo, rtM] = planeYZ(rearTower, 0.004, -b + 0.022, 0.056, -0.12);
  carbon.add(ftGeo).add(rtGeo);
  // convés superior (carbono 2,5 mm) entre a caixa da frente e o diferencial central
  carbon.add(
    planXZ(
      shape([
        [-0.03, -0.012],
        [0.095, -0.012],
        [0.125, -0.019],
        [0.13, 0.0],
        [0.125, 0.019],
        [0.095, 0.012],
        [-0.03, 0.012],
      ], [slot(0.0, 0, 0.09, 0, 0.0045)]),
      0.0025,
      CH + 0.036,
    ),
  );
  // pilares do convés
  for (const x of [-0.022, 0.06]) add(sprung, cylY(0.003, 0.003, 0.0335, 8), ALU, M(x, CH, 0));

  /**
   * amortecedor entre p0 (em baixo, no braço) e p1 (em cima, na torre): a rótula,
   * a haste e o prato de baixo seguem o osso `low`; o corpo, a tampa e a rótula
   * de cima seguem `up`; a mola mistura os dois ao longo do comprimento (estica e
   * encolhe). A haste é comprida (fica escondida dentro do corpo em extensão).
   */
  const shock = (p0: THREE.Vector3, p1: THREE.Vector3, low: number, up: number) => {
    const L = p0.distanceTo(p1);
    const m = segMatrix(p0, p1);
    const at = (g: THREE.BufferGeometry, f: Finish, y: number, bone: Skin) => {
      susp.bone = bone;
      add(susp, g, f, m.clone().multiply(M(0, y, 0)));
    };
    at(ball(0.0028, 6), NYLON, 0, low);
    at(cylY(0.00165, 0.00165, 0.66 * L, 6, true), TIN, 0, low);
    at(cylY(0.0088, 0.0088, 0.0016, 12), NYLON, 0.1 * L, low);
    at(cylY(0.0058, 0.0058, 0.56 * L, 12, true), BLUE_ANO, 0.36 * L, up);
    at(cylY(0.0068, 0.0068, 0.0035, 12), BLUE_ANO, 0.88 * L - 0.0035, up);
    at(cylY(0.0066, 0.006, 0.08 * L, 12), BLUE_ANO, 0.92 * L, up);
    // mola do prato de baixo (0,116 L) ao colar de cima (0,875 L); y local da hélice: 0..len
    const y0 = 0.116 * L;
    const len = 0.875 * L - y0;
    at(helix(0.0078, len, 8, 0.00105, 8, 4), SPRING, y0, (_x, y) => [low, up, Math.min(1, Math.max(0, y / len))]);
    at(ball(0.0026, 6), NYLON, L, up);
  };
  const ftHole = (z: number) => V(-0.004, 0.085, z).applyMatrix4(ftM);
  const rtHole = (z: number) => V(0.004, 0.097, z).applyMatrix4(rtM);
  const shockEnds: [THREE.Vector3, THREE.Vector3][] = [];
  for (const s of [-1, 1]) {
    shockEnds[cornerOf(true, s)] = [V(a + 0.004, 0.03, s * 0.088), ftHole(s * 0.074)];
    shockEnds[cornerOf(false, s)] = [V(-b + 0.006, 0.03, s * 0.092), rtHole(s * 0.087)];
  }

  // =====================================================================
  // transmissão central, motor, eletrónica e bateria
  {
    // veio central
    add(sprung, rod(V(a - 0.022, CH + 0.011, 0), V(-b + 0.027, CH + 0.011, 0), 0.0022, 6), STEEL);
    // diferencial central / embraiagem com tampa da cremalheira
    add(sprung, rbox(0.016, 0.05, 0.05, 0.006, 1), NYLON, M(-0.022, CH + 0.025, 0.018));
    add(sprung, cylY(0.0052, 0.0052, 0.003, 10), ALU, M(-0.022, CH + 0.05, 0.018));

    // motor sem escovas (lata anodizada, tampa traseira em alumínio, dissipador em anéis)
    const mx0 = -0.084;
    const my = CH + 0.0185;
    const mz = 0.026;
    const axisX = (g: THREE.BufferGeometry, f: Finish, x: number) => add(sprung, g, f, M(x, my, mz, 0, 0, -Math.PI / 2));
    axisX(cylY(0.0178, 0.0178, 0.036, 14), BLUE_ANO, mx0 + 0.009);
    axisX(cylY(0.0172, 0.0168, 0.009, 14), ALU, mx0);
    for (let k = 0; k < 5; k++) axisX(cylY(0.0196, 0.0196, 0.0022, 14, true), ALU, mx0 + 0.013 + k * 0.006);
    axisX(cylY(0.0105, 0.0105, 0.004, 12), GUNMETAL, mx0 + 0.045);
    // suporte do motor
    add(sprung, rbox(0.006, 0.03, 0.044, 0.002, 0), BLUE_ANO, M(-0.034, CH + 0.015, mz));
    // tubo de cabos do motor (3 fases) para o ESC
    const wire = (pts: THREE.Vector3[], f: Finish, r = 0.0012) => {
      for (let i = 0; i < pts.length - 1; i++) add(sprung, rod(pts[i], pts[i + 1], r, 5), f);
    };
    for (const [k, f] of [WIRE_BLUE, WIRE_BLACK, WIRE_BLUE].entries()) {
      const dz = (k - 1) * 0.004;
      wire([V(mx0 - 0.001, my + 0.008, mz + dz), V(mx0 - 0.004, my + 0.022, mz + dz), V(0.0, CH + 0.04, 0.03 + dz), V(0.012, CH + 0.03, 0.03 + dz)], f);
    }

    // ESC com dissipador e ventoinha
    const ex = 0.03;
    const ez = 0.03;
    add(sprung, rbox(0.036, 0.016, 0.034, 0.003, 1), NYLON, M(ex, CH + 0.008, ez));
    add(sprung, rbox(0.032, 0.004, 0.03, 0.001, 0), ALU, M(ex, CH + 0.018, ez));
    for (let k = 0; k < 6; k++) add(sprung, rbox(0.032, 0.007, 0.0012, 0.0004, 0), ALU, M(ex, CH + 0.0225, ez - 0.0125 + k * 0.005));
    add(sprung, cylY(0.0115, 0.0115, 0.006, 16), NYLON, M(ex, CH + 0.02, ez));
    add(sprung, cylY(0.004, 0.004, 0.0065, 10), NYLON_GREY, M(ex, CH + 0.02, ez));
    // interruptor
    add(sprung, rbox(0.01, 0.007, 0.006, 0.0015, 0), NYLON, M(ex + 0.025, CH + 0.0035, 0.046));
    // cabos da bateria (vermelho/preto) para a frente da bateria
    wire([V(ex - 0.016, CH + 0.012, ez - 0.012), V(ex - 0.02, CH + 0.03, 0.0), V(0.08, CH + 0.03, -0.012), V(0.082, CH + 0.014, -0.022)], WIRE_RED, 0.0016);
    wire([V(ex - 0.016, CH + 0.012, ez - 0.006), V(ex - 0.016, CH + 0.034, 0.002), V(0.083, CH + 0.034, -0.016), V(0.084, CH + 0.016, -0.032)], WIRE_BLACK, 0.0016);

    // bateria "stick" 2S em caixa rígida, com etiqueta e duas fitas
    const bx = 0.009;
    const bz = -0.029;
    add(sprung, rbox(0.138, 0.025, 0.047, 0.004, 1), BATTERY, M(bx, CH + 0.0125, bz));
    add(sprung, rbox(0.09, 0.0006, 0.03, 0.0002, 0), LABEL, M(bx - 0.01, CH + 0.0252, bz));
    for (const x of [bx - 0.045, bx + 0.045]) add(sprung, rbox(0.012, 0.0265, 0.05, 0.0015, 0), NYLON, M(x, CH + 0.013, bz));
    // tomadas da bateria
    add(sprung, rbox(0.006, 0.01, 0.022, 0.002, 0), NYLON, M(bx + 0.072, CH + 0.012, bz));

    // servo de perfil baixo, salva-servos e barras de direção
    const sx = 0.1;
    const sz = 0.022;
    add(sprung, rbox(0.04, 0.02, 0.02, 0.002, 1), NYLON, M(sx, CH + 0.01, sz));
    add(sprung, rbox(0.054, 0.003, 0.02, 0.001, 0), ALU, M(sx, CH + 0.016, sz));
    add(sprung, cylY(0.006, 0.006, 0.006, 10), NYLON_GREY, M(sx + 0.012, CH + 0.02, sz));
    add(sprung, rod(V(sx + 0.012, CH + 0.025, sz), V(a - 0.034, CH + 0.03, 0.0), 0.0025, 6, false), NYLON);
    add(sprung, rbox(0.012, 0.005, 0.02, 0.002, 0), NYLON, M(a - 0.034, CH + 0.03, 0));

    // recetor (caixa) com tubo de antena e ponteira
    const rx = 0.1;
    const rz = -0.03;
    add(sprung, rbox(0.03, 0.02, 0.028, 0.004, 1), NYLON_GREY, M(rx, CH + 0.01, rz));
    add(sprung, rod(V(rx - 0.008, CH + 0.02, rz - 0.006), V(rx - 0.012, 0.175, rz - 0.01), 0.0016, 6), NYLON);
    add(sprung, cylY(0.0024, 0.0022, 0.006, 8), ANT_CAP, M(rx - 0.012, 0.175, rz - 0.01));
    // cabo do servo
    wire([V(rx + 0.01, CH + 0.016, rz + 0.012), V(sx - 0.01, CH + 0.024, 0.004), V(sx - 0.02, CH + 0.012, sz - 0.008)], WIRE_BLACK, 0.0009);
  }

  // =====================================================================
  // para-choques, proteção inferior e suportes da asa
  {
    const bumper = shape(
      mirrorZ([
        [0.194, -0.026],
        [0.21, -0.05],
        [0.223, -0.057],
        [0.232, -0.049],
        [0.237, -0.022],
        [0.238, -0.006],
      ]),
      [hole(0.222, 0.035, 0.005), hole(0.222, -0.035, 0.005)],
    );
    add(sprung, kick(planXZ(bumper, 0.007, CH + 0.004)), NYLON);
    // para-choques traseiro
    add(sprung, rbox(0.016, 0.012, 0.07, 0.004, 0), NYLON, M(-b - 0.065, CH + 0.004, 0));
    add(sprung, rod(V(-b - 0.026, CH + 0.008, -0.022), V(-b - 0.062, CH + 0.006, -0.026), 0.003, 6, false), NYLON);
    add(sprung, rod(V(-b - 0.026, CH + 0.008, 0.022), V(-b - 0.062, CH + 0.006, 0.026), 0.003, 6, false), NYLON);
    // suportes da asa: da torre traseira até à asa
    for (const s of [-1, 1]) {
      const p0 = V(0, 0.104, s * 0.026).applyMatrix4(rtM);
      const p1 = V(-0.172, 0.128, s * 0.03);
      const len = p0.distanceTo(p1);
      add(sprung, new THREE.BoxGeometry(0.004, len, 0.014).translate(0, len / 2, 0), NYLON, segMatrix(p0, p1));
      add(sprung, cylY(0.004, 0.004, 0.003, 8), NYLON_GREY, M(p1.x, p1.y - 0.001, p1.z));
    }
  }

  // =====================================================================
  // carroçaria e asa (lexan pintado)
  paint.add(shellGeometry(44, 32));
  {
    // asa com perfil curvo e "gurney" no bordo de fuga, abas laterais
    const NX = 10;
    const NZ = 2;
    const chord = 0.066;
    const span = 0.176;
    const x0 = -0.142;
    const y0 = 0.126;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= NX; i++) {
      const f = i / NX;
      const x = x0 - f * chord;
      // curvatura + subida no fim (ângulo de ataque) + lábio
      const y = y0 + Math.sin(f * Math.PI) * 0.0045 + f * f * 0.006 + (f > 0.92 ? (f - 0.92) * 0.12 : 0);
      for (let j = 0; j <= NZ; j++) pos.push(x, y, -span / 2 + (j / NZ) * span);
    }
    for (let i = 0; i < NX; i++) {
      for (let j = 0; j < NZ; j++) {
        const p = i * (NZ + 1) + j;
        const q = p + NZ + 1;
        idx.push(p, p + 1, q, p + 1, q + 1, q);
      }
    }
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    wing.setIndex(idx);
    wing.computeVertexNormals();
    if (wing.attributes.normal.getY(0) < 0) {
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      wing.setIndex(idx);
      wing.computeVertexNormals();
    }
    const solid = (g: THREE.BufferGeometry) => {
      // zona do mapa sem autocolantes (canto transparente)
      const n = g.attributes.position.count;
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2).fill(0.999), 2));
      return g;
    };
    paint.add(solid(wing));
    const plateShape = shape([
      [x0 + 0.004, y0 - 0.004],
      [x0 - chord - 0.002, y0 - 0.006],
      [x0 - chord - 0.004, y0 + 0.017],
      [x0 - chord + 0.01, y0 + 0.022],
      [x0 - 0.024, y0 + 0.011],
      [x0 + 0.002, y0 + 0.005],
    ]);
    for (const s of [-1, 1]) paint.add(solid(plate(plateShape, 0.0015, 2).translate(0, 0, s * (span / 2) - 0.00075)));
  }

  // =====================================================================
  // suspensão: braços, tirantes, barras de direção, semieixos e amortecedores
  for (const [front, s] of [
    [true, -1],
    [true, 1],
    [false, -1],
    [false, 1],
  ] as const) {
    const c = cornerOf(front, s);
    const base = c * BONES_PER_CORNER;
    const links: SuspLink[] = [];
    const arm = (xc: number, inW: number, outW: number, zIn: number, zOut: number, y: number) => {
      susp.bone = base;
      links.push({ inner: V(xc, y - 0.003, s * zIn), outer: V(xc, y - 0.003, s * zOut), stretch: false, bone: base });
      const pts: [number, number][] = [
        [xc - inW / 2, s * zIn],
        [xc + inW / 2, s * zIn],
        [xc + outW / 2, s * zOut],
        [xc - outW / 2, s * zOut],
      ];
      const inner = new THREE.Path(
        [
          [xc - inW / 2 + 0.006, s * (zIn + 0.006)],
          [xc + inW / 2 - 0.006, s * (zIn + 0.006)],
          [xc + outW / 2 - 0.0025, s * (zOut - 0.016)],
          [xc - outW / 2 + 0.0025, s * (zOut - 0.016)],
        ].map(([x, z]) => new THREE.Vector2(x, z)),
      );
      add(susp, planXZ(shape(pts, [inner]), 0.006, y), NYLON);
      // varões de articulação interiores e exteriores
      add(susp, rod(V(xc - inW / 2 - 0.002, y - 0.003, s * zIn), V(xc + inW / 2 + 0.002, y - 0.003, s * zIn), 0.0032, 8, false), NYLON);
      add(susp, rod(V(xc - outW / 2 - 0.002, y - 0.003, s * zOut), V(xc + outW / 2 + 0.002, y - 0.003, s * zOut), 0.0028, 8, false), NYLON);
    };
    if (front) arm(a, 0.034, 0.014, 0.03, t - 0.027, 0.027);
    else arm(-b, 0.042, 0.016, 0.032, t - 0.027, 0.027);

    // tirantes (esticadores com rótulas): p0 na carroçaria, p1 na manga
    const link = (p0: THREE.Vector3, p1: THREE.Vector3, bone: number) => {
      susp.bone = bone;
      links.push({ inner: p0, outer: p1, stretch: true, bone });
      add(susp, rod(p0, p1, 0.0015, 6), CHROME);
      for (const p of [p0, p1]) add(susp, rbox(0.006, 0.0055, 0.008, 0.002, 0), NYLON, M(p.x, p.y, p.z));
    };
    // tirante de sopé
    if (front) link(V(a - 0.006, 0.057, s * 0.028), V(a, 0.06, s * (t - 0.032)), base + 3);
    else link(V(-b + 0.004, 0.074, s * 0.032), V(-b, 0.063, s * (t - 0.032)), base + 3);

    // semieixo CVD: copo, fole, veio
    {
      const x = front ? a : -b;
      const p0 = V(x, R, s * 0.032);
      const p1 = V(x, R, s * (t - 0.022));
      susp.bone = base + 4;
      links.push({ inner: p0, outer: p1, stretch: true, bone: base + 4 });
      add(susp, rod(p0, p1, 0.0024, 8), STEEL);
      const boot = cylY(0.0062, 0.0034, 0.009, 10).applyMatrix4(segMatrix(p0, p1));
      add(susp, boot, RUBBER);
      const p2 = V(x, R, s * (t - 0.028));
      add(susp, cylY(0.0034, 0.0058, 0.006, 10).applyMatrix4(segMatrix(p2, p1)), RUBBER);
    }
    // barra de direção (do salva-servos à manga)
    if (front) link(V(a - 0.034, CH + 0.03, s * 0.008), V(a - 0.018, 0.05, s * (t - 0.04)), base + 5);

    const [lo, up] = shockEnds[c];
    shock(lo, up, base + 1, base + 2);
    corners[c] = { links, arm: links[0], shockLow: lo, shockUp: up, shockLowBone: base + 1, shockUpBone: base + 2 };
  }

  // =====================================================================
  // rodas (referencial da roda esquerda: eixo Z, face de fora para -Z)
  const tyreWidth = 0.04;
  const tyre = tyreGeometry(R, tyreWidth);
  const rim = rimGeometry();
  const upright = uprightGeometry();

  const toBody = (g: THREE.BufferGeometry) => g.translate(0, -bodyY, 0);
  return {
    bodyY,
    paint: toBody(paint.build()),
    carbon: toBody(carbon.build()),
    sprung: toBody(sprung.build()),
    suspension: susp.build(),
    corners,
    tyre,
    rim,
    upright,
    tyreWidth,
  };
}

// ---------------------------------------------------------------------------

/** pneu de pitões: carcaça (lathe) + pitões sextavados troncocónicos em 4 filas desencontradas */
function tyreGeometry(R: number, W: number): THREE.BufferGeometry {
  const pinH = 0.0034;
  const r0 = R - pinH + 0.0003;
  const hw = W / 2;
  const prof: [number, number][] = [
    [0.0262, -hw + 0.0005],
    [0.03, -hw],
    [0.034, -hw + 0.0003],
    [r0 - 0.002, -hw + 0.0013],
    [r0 - 0.0006, -hw + 0.0035],
    [r0, -hw + 0.008],
    [r0, hw - 0.008],
    [r0 - 0.0006, hw - 0.0035],
    [r0 - 0.002, hw - 0.0013],
    [0.034, hw - 0.0003],
    [0.03, hw],
    [0.0262, hw - 0.0005],
  ];
  // de dentro para fora pela face exterior (-Z) → normais para fora
  const carcass = latheZ(prof, 28);
  const geos: THREE.BufferGeometry[] = [carcass];

  const pin = mergeGeometries([
    new THREE.CylinderGeometry(0.00135, 0.0019, pinH, 6, 1, true).translate(0, pinH / 2, 0),
    new THREE.CircleGeometry(0.00135, 6).rotateX(-Math.PI / 2).translate(0, pinH, 0),
  ])!;
  const N = 22;
  const rows = [-0.0138, -0.0046, 0.0046, 0.0138].map((z) => (z / 0.04) * W);
  rows.forEach((z, row) => {
    const edge = Math.abs(z) > hw * 0.6;
    const tilt = edge ? Math.sign(z) * 0.3 : 0;
    const rBase = edge ? r0 - 0.0007 : r0 - 0.0003;
    for (let k = 0; k < N; k++) {
      const ang = ((k + (row % 2) * 0.5) / N) * Math.PI * 2;
      const m = new THREE.Matrix4()
        .makeRotationZ(ang)
        .multiply(new THREE.Matrix4().makeTranslation(0, rBase, z))
        .multiply(new THREE.Matrix4().makeRotationX(tilt));
      geos.push(pin.clone().applyMatrix4(m));
    }
  });
  for (const g of geos) {
    g.deleteAttribute('uv');
    if (!g.index) {
      const n = g.attributes.position.count;
      g.setIndex([...Array(n).keys()]);
    }
  }
  const g = mergeGeometries(geos)!;
  geos.forEach((x) => x.dispose());
  pin.dispose();
  return g;
}

/** jante de prato (nylon branco) com cubo sextavado, porca e ponta do eixo */
function rimGeometry(): THREE.BufferGeometry {
  const b = new PartBuilder();
  // perfil percorrido de modo a ter as normais para fora (ver latheZ)
  const prof: [number, number][] = [
    [0.0062, -0.0148],
    [0.0148, -0.015],
    [0.0151, -0.0154],
    [0.0214, -0.016],
    [0.0238, -0.017],
    [0.0256, -0.0186],
    [0.0267, -0.0195],
    [0.0272, -0.0191],
    [0.0272, -0.0174],
    [0.0262, -0.0166],
    [0.0262, 0.0166],
    [0.0272, 0.0174],
    [0.0272, 0.0191],
    [0.0266, 0.0196],
    [0.0248, 0.0196],
    [0.0244, 0.019],
    [0.0244, -0.0124],
    [0.0236, -0.013],
    [0.0098, -0.0128],
    [0.0062, -0.0124],
  ];
  add(b, latheZ(prof, 20), RIM);
  add(b, hexZ(0.0068, -0.0168, -0.011), NYLON);
  add(b, new THREE.CylinderGeometry(0.0052, 0.0052, 0.001, 12).rotateX(Math.PI / 2).translate(0, 0, -0.0173), ALU);
  add(b, hexZ(0.0046, -0.0215, -0.0173), ALU);
  add(b, new THREE.CylinderGeometry(0.0038, 0.0038, 0.0014, 12).rotateX(Math.PI / 2).translate(0, 0, -0.0222), BLUE_ANO);
  add(b, new THREE.CylinderGeometry(0.0016, 0.0016, 0.0016, 8).rotateX(Math.PI / 2).translate(0, 0, -0.0234), STEEL);
  return b.build();
}

/** manga de eixo / porta-cubo (simétrica em X, para servir às duas rodas de cada lado) */
function uprightGeometry(): THREE.BufferGeometry {
  const b = new PartBuilder();
  add(b, new THREE.CylinderGeometry(0.0085, 0.0085, 0.012, 12).rotateX(Math.PI / 2).translate(0, 0, 0.019), NYLON_GREY);
  add(b, rbox(0.01, 0.042, 0.008, 0.003), NYLON_GREY, M(0, -0.001, 0.027));
  add(b, ball(0.0026, 6), CHROME, M(0, 0.019, 0.027));
  add(b, ball(0.0026, 6), CHROME, M(0, -0.021, 0.027));
  add(b, new THREE.CylinderGeometry(0.0062, 0.0062, 0.002, 12).rotateX(Math.PI / 2).translate(0, 0, 0.0128), STEEL);
  return b.build();
}
