import * as THREE from 'three';
import type { KartParams } from '../../physics/kart';
import { hexZ, hole, latheZ as latheZFull, plate, rbox, shape } from '../car/parts';
import { DECAL, DECAL_SIZE } from './kartDecals';
import { TYRE_V } from './kartTextures';
import { KitBuilder, L, M, V3, alignY, bent, hose, pipe, polyHole, rod, smooth, smoothPath, weldBead, type FxFn, type Look } from './kit';
import { AXES, loft, orientOutward, superRing } from './shapes';
import { buildSteeringWheel } from './dash/wheelModel';

/**
 * Modelo procedimental de um kart 125 cc de competição moderno (genérico, ao
 * estilo dos chassis homologados CIK com motor X30/Rotax; nenhuma marca real),
 * à escala real:
 *
 * - **chassis** de tubo de aço cromo-molibdénio de 30 mm pintado: laço principal
 *   dobrado (longarinas + travessa de trás), travessas, barra de torção da
 *   frente, diagonal, suportes dos pinos das mangas em "C" com casquilhos
 *   inclinados (avanço e inclinação do pino), suportes das chumaceiras do eixo
 *   com chumaceiras de alumínio fundido de 3 parafusos, escoras do banco,
 *   barras dos pontões e para-choques (zincados), bandeja do chão, cordões de
 *   soldadura nas juntas
 * - **direção**: coluna de 20 mm com casquilho de cima e chumaceira de baixo,
 *   prato de direção (roda com a coluna) com dois tirantes de rótulas, mangas
 *   de eixo forjadas com braço de direção (Ackermann), pino e porcas
 * - **motor** 2T de 125 cc (à direita): cárter de alumínio fundido em duas
 *   metades, cilindro e cabeça refrigerados a água (tinta enrugada), vela com
 *   cachimbo e cabo, carburador de membrana com alavanca e cabo, caixa de ar
 *   atrás do banco, motor de arranque, tampa da ignição, embraiagem a seco
 *   (tambor com janelas e pinhão de 11 dentes, as maxilas giram às rpm do
 *   motor), suporte do motor com braçadeiras nas longarinas
 * - **escape**: coletor, câmara de expansão em cones soldados e ponteira, com
 *   cores de revenido pelo calor, silenciador escovado com fuligem na saída,
 *   molas e apoio com silent-bloc
 * - **refrigeração**: radiador à esquerda do banco (colmeia, depósitos,
 *   tampa, cortina), mangueiras com braçadeiras
 * - **transmissão**: corrente 219 (elos instanciados, animados), coroa de 79
 *   dentes com porta-coroa, proteção da corrente; eixo de 50 mm com escatel,
 *   cubos, anéis de travamento
 * - **travão**: disco ventilado e furado, pinça flutuante, bomba com
 *   reservatório, vareta do pedal e tubo hidráulico ao longo da longarina
 * - depósito de combustível com tampa e respiro, tubo de gasolina com filtro,
 *   cabo do acelerador, bateria, transponder, pedais de alumínio com molas,
 *   parafusos e porcas (instanciados), banco de fibra de vidro
 * - **carenagem** CIK em polietileno (cor do jogador): nariz, painel frontal,
 *   pontões e para-choques traseiro, com autocolantes projetados
 * - **rodas**: slicks 10×4,50-5 e 11×7,10-5 (perfil com flanco e ombro, UV para
 *   letras e desgaste) em jantes de 5" de alumínio fundido com válvula
 *
 * Coordenadas do kart (m): +X frente, +Y cima, +Z direita (a esquerda da
 * física é −Z), chão em y = 0, origem por baixo do CG (os eixos estão em
 * x = cgToFront e x = −cgToRear, como na física). As rodas e as mangas são
 * modeladas do lado esquerdo (face de fora para −Z); as da direita são o espelho.
 */

/** caixa de cantos redondos; as peças pequenas ficam caixas simples (poupam triângulos) */
const rb = (w: number, h: number, d: number, r: number, seg = 1): THREE.BufferGeometry => {
  if (Math.min(w, h, d) < 0.016 && seg <= 1) return new THREE.BoxGeometry(w, h, d);
  return rbox(w, h, d, r, Math.max(w, h, d) < 0.13 ? Math.min(seg, 1) : Math.min(seg, 2));
};

/** torno com o número de lados limitado pelo raio (peças pequenas não precisam de 28 lados) */
const latheZ = (prof: [number, number][], seg: number): THREE.BufferGeometry => {
  const rMax = prof.reduce((m, p) => Math.max(m, p[0]), 0);
  const cap = rMax < 0.012 ? 10 : rMax < 0.03 ? 16 : rMax < 0.06 ? 22 : 64;
  return latheZFull(prof, Math.min(seg, cap));
};

// ---------------------------------------------------------------------------
// acabamentos

const FRAME: Look = { c: '#8a9199', r: 0.3, m: 0.55, l: L.PAINT, wear: 0.6 };
const FRAME_BLACK: Look = { c: '#1c1e21', r: 0.38, m: 0.25, l: L.PAINT, wear: 0.6 };
const WELD: Look = { c: '#8a9199', r: 0.38, m: 0.55, l: L.WELD };
const ZINC: Look = { c: '#cbc6b4', r: 0.3, m: 1, l: L.ZINC, wear: 0.3 };
const CHROME: Look = { c: '#d4d8dc', r: 0.14, m: 1, l: L.ZINC, wear: 0.4 };
const STEEL_DARK: Look = { c: '#4a4d51', r: 0.38, m: 1, l: L.ZINC };
const CAST: Look = { c: '#aeb2b7', r: 0.48, m: 0.85, l: L.CAST, wear: 0.4 };
const MACH: Look = { c: '#c9cdd2', r: 0.24, m: 1, l: L.MACHINED, wear: 0.3 };
const ANOD_RED: Look = { c: '#a3241d', r: 0.3, m: 0.85, l: L.ANOD, wear: 0.5 };
const ANOD_GOLD: Look = { c: '#c4952f', r: 0.3, m: 0.9, l: L.ANOD, wear: 0.5 };
const ANOD_BLUE: Look = { c: '#2551a3', r: 0.3, m: 0.85, l: L.ANOD, wear: 0.5 };
const ANOD_BLACK: Look = { c: '#1b1c1f', r: 0.32, m: 0.7, l: L.ANOD, wear: 0.5 };
const PLASTIC_BLACK: Look = { c: '#17181b', r: 0.55, m: 0, l: L.PLASTIC };
const RUBBER: Look = { c: '#151515', r: 0.85, m: 0, l: L.RUBBER, wear: 0.2 };
const HOSE: Look = { c: '#1a1a1b', r: 0.6, m: 0, l: L.RUBBER, wear: 0.2 };
const EXHAUST: Look = { c: '#8f9094', r: 0.38, m: 0.9, l: L.EXHAUST, wear: 0.3 };
const SILENCER: Look = { c: '#c4c8cc', r: 0.28, m: 0.95, l: L.BRUSHED, wear: 0.3 };
const DISC: Look = { c: '#8b8f95', r: 0.32, m: 1, l: L.DISC, wear: 0.2 };
const SEAT: Look = { c: '#131417', r: 0.18, m: 0.05, l: L.GLASS, wear: 0.7 };
const RAD: Look = { c: '#3a3d41', r: 0.55, m: 0.6, l: L.RAD, wear: 0 };
const CHAIN: Look = { c: '#5c5c5e', r: 0.35, m: 1, l: L.CHAIN, dirt: 1.4 };
const CRINKLE: Look = { c: '#2a2b2e', r: 0.5, m: 0.3, l: L.CRINKLE };
const TANK: Look = { c: '#e6e1d0', r: 0.3, m: 0, l: L.PLASTIC, wear: 0.4 };
const FUEL_HOSE: Look = { c: '#c9c27a', r: 0.3, m: 0, l: L.RUBBER, wear: 0 };
const LEAD: Look = { c: '#b3271d', r: 0.45, m: 0, l: L.RUBBER, wear: 0 };
const CERAMIC: Look = { c: '#e9e7e0', r: 0.25, m: 0, l: L.PLASTIC, wear: 0 };
const BRASS: Look = { c: '#b48f4a', r: 0.32, m: 1, l: L.ZINC, wear: 0.2 };
const YELLOW: Look = { c: '#d8b21e', r: 0.45, m: 0, l: L.PLASTIC };
const PAD: Look = { c: '#3b342c', r: 0.8, m: 0, l: L.CAST };
/** carenagem: branco = cor do jogador, escuro = frisos */
const BODY: Look = { c: '#ffffff', r: 0.3, m: 0, l: L.PLASTIC };
const BODY_DARK: Look = { c: '#262628', r: 0.45, m: 0, l: L.PLASTIC };

// ---------------------------------------------------------------------------
// medidas

/** raio do tubo do chassis (30 mm) */
const TUBE_R = 0.015;
/** z dos pinos das mangas de eixo (as rodas da frente rodam à volta deles) */
/** inclinação da face dos pedais em repouso (rad, desde a horizontal) */
export const PEDAL_FACE = (38 * Math.PI) / 180;
export const KINGPIN_Z = 0.44;
/** avanço (topo do pino para trás) e inclinação do pino (topo para dentro), rad */
export const CASTER = 0.24;
export const KPI = 0.17;
/** jante de 5" (raio da sede do talão) */
export const RIM_R = 0.0635;
/** corrente 219: passo (m), pinhão de 11 e coroa de 79 dentes */
export const CHAIN_PITCH = 0.00777;
const pitchRadius = (teeth: number) => CHAIN_PITCH / (2 * Math.sin(Math.PI / teeth));
export const DRIVE_R = pitchRadius(11);
export const SPROCKET_R = pitchRadius(79);
/** plano da corrente (z) */
const CHAIN_Z = 0.255;
/** largura dos pneus (m): frente, trás */
const TYRE_W = [0.125, 0.185];
/** raio extra do pneu sem carga (a deformação achata-o no chão) */
export const TYRE_GROW = 0.004;

/** eixo do pino da manga (unitário) do lado esquerdo (side = −1) ou direito (+1) */
export function kingpinAxis(side: number): THREE.Vector3 {
  return V3(-Math.tan(CASTER), 1, -side * Math.tan(KPI)).normalize();
}

export interface PedalGeometry {
  geo: THREE.BufferGeometry;
  /** pivô do pedal (referencial do kart); o pedal roda à volta de Z */
  pivot: THREE.Vector3;
  /** ponto de apoio do pé em repouso (referencial do kart) */
  contact: THREE.Vector3;
}

export interface ChainPath {
  /** centros do pinhão (motor) e da coroa (eixo) no plano XY, e os raios primitivos */
  c1: THREE.Vector2;
  r1: number;
  c2: THREE.Vector2;
  r2: number;
  z: number;
}

export interface KartGeometry {
  /** chassis, direção fixa, travão, radiador, depósito, banco… (material mecânico com torção) */
  chassis: THREE.BufferGeometry;
  /** carenagem (cor do jogador, autocolantes) */
  bodywork: THREE.BufferGeometry;
  /** parafuso (instanciado) e onde vão no chassis */
  fastener: THREE.BufferGeometry;
  fasteners: THREE.Matrix4[];
  /** motor, escape e caixa de ar (vibram juntos), no referencial do motor (origem na cambota) */
  engine: THREE.BufferGeometry;
  engineOrigin: THREE.Vector3;
  /** tambor da embraiagem e pinhão (giram com a corrente) e maxilas (giram às rpm), à volta de Z */
  drive: THREE.BufferGeometry;
  clutch: THREE.BufferGeometry;
  /** centro do pinhão no referencial do motor */
  driveCentre: THREE.Vector3;
  /** um elo da corrente (centrado, ao longo de +X) e o percurso */
  chainLink: THREE.BufferGeometry;
  chain: ChainPath;
  /** eixo de trás (eixo, cubos, disco, coroa), no referencial do eixo */
  axleSpin: THREE.BufferGeometry;
  /** volante + coluna + prato de direção, no referencial do volante (eixo da coluna em +X, "cima" em +Y, +Z = esquerda do piloto) */
  steering: THREE.BufferGeometry;
  wheelHub: THREE.Vector3;
  wheelBasis: THREE.Matrix4;
  wheelRadius: number;
  /** diâmetro do punho do aro (m) e onde as mãos agarram (esquerda, direita; referencial do volante) */
  wheelThickness: number;
  wheelGrips: [THREE.Vector3, THREE.Vector3];
  /** caixa do painel (referencial do painel) e a origem dele no referencial do volante */
  dash: THREE.BufferGeometry;
  dashPivot: THREE.Vector3;
  /** comprimento da coluna (do cubo à chumaceira de baixo, ao longo de −X do volante) */
  columnLength: number;
  /** furos do prato de direção (tirante esquerdo, direito), no referencial do volante */
  plateHoles: [THREE.Vector3, THREE.Vector3];
  /** tirante (ao longo de +Y, de 0 a `tieRodLength`) */
  tieRod: THREE.BufferGeometry;
  tieRodLength: number;
  /** manga de eixo da esquerda no referencial do pivô (pino ao longo de `kingpinAxis(-1)`) */
  spindle: THREE.BufferGeometry;
  /** ponta do braço de direção da manga esquerda (referencial do pivô) */
  armTip: THREE.Vector3;
  /** pedais: travão (esquerda), acelerador (direita) */
  pedals: [PedalGeometry, PedalGeometry];
  /** rodas (referencial da roda esquerda) */
  tyreFront: THREE.BufferGeometry;
  tyreRear: THREE.BufferGeometry;
  rimFront: THREE.BufferGeometry;
  rimRear: THREE.BufferGeometry;
}

// ---------------------------------------------------------------------------
// sujidade, borracha e desgaste pela posição

const chassisFx: FxFn = (p) => {
  const low = smooth(0.13, 0.03, p.y);
  const nearRear = Math.abs(p.z) > 0.42 && p.x < -0.15 ? smooth(0.32, 0.08, p.y) : 0;
  const nearFront = Math.abs(p.z) > 0.36 && p.x > 0.4 ? smooth(0.25, 0.08, p.y) : 0;
  return [0.14 + 0.7 * low + 0.35 * nearRear + 0.25 * nearFront, 0.25 * (nearRear + nearFront), 0.35 + 0.5 * low];
};
const engineFx: FxFn = (p) => [0.3 + 0.55 * smooth(0.14, 0.06, p.y), 0, 0.4];
const bodyFx: FxFn = (p) => {
  const az = Math.abs(p.z);
  const low = smooth(0.17, 0.06, p.y);
  // zonas de toque: ilharga de baixo dos pontões, cantos do nariz, para-choques de trás
  const podSide = az > 0.55 && p.x > -0.3 && p.x < 0.5 ? smooth(0.26, 0.1, p.y) : 0;
  const noseFront = p.x > 0.92 ? smooth(0.92, 1.02, p.x) * (0.5 + smooth(0.15, 0.45, az)) : 0;
  const rear = p.x < -0.78 ? 0.6 + 0.4 * smooth(0.45, 0.75, az) : 0;
  // projeção das rodas da frente nos pontões e no nariz
  const spray = (p.x > 0.3 && p.x < 0.55 && az > 0.38) || (p.x > 0.74 && p.x < 0.9 && az > 0.36) ? 0.45 : 0;
  const dirt = 0.12 + 0.6 * low + spray * 0.6 + (p.x < -0.75 ? 0.25 : 0);
  const rub = Math.min(1, 0.55 * podSide + 0.3 * noseFront + 0.55 * rear + spray * 0.5);
  const wear = Math.min(1, 0.2 + 0.5 * podSide + 0.35 * noseFront + 0.5 * rear + 0.3 * low);
  return [dirt, rub, wear];
};

// ---------------------------------------------------------------------------

export function buildKart(p: KartParams): KartGeometry {
  const xf = p.cgToFront;
  const xr = -p.cgToRear;
  const tF = p.trackFront / 2;
  const tR = p.trackRear / 2;
  const rF = p.wheelRadiusFront;
  const rR = p.wheelRadiusRear;
  const ch = new KitBuilder(chassisFx);
  const fasteners: THREE.Matrix4[] = [];
  const bolt = (at: THREE.Vector3, dir: THREE.Vector3, s = 1) => fasteners.push(alignY(at, dir, s));
  let weldSeed = 1;
  const weld = (at: THREE.Vector3, dir: THREE.Vector3, r = TUBE_R) => ch.add(weldBead(at, dir, r, weldSeed++ * 1.37), WELD, undefined, { uv: 'keep' });
  const y0 = 0.046; // centro dos tubos de baixo

  // ---------------------------------------------------------------- chassis
  // laço principal: longarina esquerda → travessa de trás → longarina direita
  const loop: THREE.Vector3[] = [];
  for (const [x, y, z] of [
    [0.6, 0.074, -0.37],
    [0.5, y0, -0.222],
    [0.12, y0, -0.25],
    [-0.28, y0, -0.3],
    [-0.5, 0.05, -0.27],
    [-0.57, 0.05, -0.12],
  ] as const)
    loop.push(V3(x, y, z));
  const loopPts = [...loop, ...loop.slice().reverse().map((v) => V3(v.x, v.y, -v.z))];
  ch.add(bent(loopPts, TUBE_R, 0.09, 10), FRAME);
  // longarina à altura de x (para pôr peças em cima dela)
  const railZ = (x: number) => {
    const pts = loop;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if ((x <= a.x && x >= b.x) || (x >= a.x && x <= b.x)) return Math.abs(a.z + ((b.z - a.z) * (x - a.x)) / (b.x - a.x || 1));
    }
    return 0.28;
  };
  // travessa da frente (entre os casquilhos de baixo dos pinos)
  const axL = kingpinAxis(-1);
  const pivotL = V3(xf, rF, -KINGPIN_Z);
  const bossLo = pivotL.clone().addScaledVector(axL, -0.055);
  const bossHi = pivotL.clone().addScaledVector(axL, 0.055);
  ch.add(bent([V3(bossLo.x - 0.005, bossLo.y, bossLo.z + 0.02), V3(xf + 0.005, 0.07, -0.3), V3(xf + 0.005, 0.07, 0.3), V3(bossLo.x - 0.005, bossLo.y, -bossLo.z - 0.02)], TUBE_R, 0.05, 12), FRAME);
  for (const s of [-1, 1]) {
    const ax = kingpinAxis(s);
    const lo = V3(bossLo.x, bossLo.y, s * -bossLo.z);
    const hi = V3(bossHi.x, bossHi.y, s * -bossHi.z);
    const pv = V3(xf, rF, s * KINGPIN_Z);
    // casquilhos do pino (inclinados como o pino) e a placa em "C" do lado de dentro
    for (const b of [lo, hi]) {
      ch.add(new THREE.CylinderGeometry(0.0145, 0.0145, 0.026, 16), FRAME, alignY(b, ax));
      bolt(b.clone().addScaledVector(ax, b === hi ? 0.013 : -0.013), b === hi ? ax : ax.clone().negate(), 0.95);
    }
    const inward = V3(0, 0, -s);
    ch.add(rb(0.034, 0.122, 0.008, 0.003), FRAME, alignY(pv.clone().addScaledVector(inward, 0.017), ax));
    // escora do casquilho de cima para a longarina, e a do "C" para a travessa
    ch.add(bent([hi.clone().addScaledVector(inward, 0.012), V3(xf - 0.05, 0.13, s * 0.38), V3(0.36, y0 + 0.004, s * railZ(0.36))], TUBE_R * 0.8, 0.05), FRAME);
    weld(hi.clone().addScaledVector(inward, 0.02), V3(-0.4, -0.5, -s * 0.5), TUBE_R * 0.8);
    weld(V3(0.37, y0 + 0.004, s * railZ(0.37)), V3(1, 0.4, s * 0.6), TUBE_R * 0.8);
    weld(V3(xf + 0.005, 0.07, s * 0.36), AXES.Z, TUBE_R);
  }
  // travessas, barra de torção da frente (amovível, zincada) e diagonal
  for (const x of [0.08, -0.3]) {
    const z = railZ(x) - 0.012;
    ch.add(rod(V3(x, y0, -z), V3(x, y0, z), TUBE_R, 12), FRAME);
    for (const s of [-1, 1]) weld(V3(x, y0, s * (z - 0.004)), AXES.Z);
  }
  {
    const z = railZ(0.42) - 0.004;
    ch.add(rod(V3(0.42, y0 + 0.024, -z), V3(0.42, y0 + 0.024, z), 0.009, 10), ZINC);
    for (const s of [-1, 1]) {
      ch.add(rb(0.03, 0.03, 0.026, 0.004), CAST, M(0.42, y0 + 0.012, s * z));
      bolt(V3(0.42, y0 + 0.028, s * z), AXES.Y, 0.8);
    }
  }
  ch.add(rod(V3(0.48, y0, -railZ(0.48) + 0.01), V3(0.1, y0, railZ(0.1) - 0.01), TUBE_R * 0.8, 10), FRAME);
  weld(V3(0.47, y0, -railZ(0.47) + 0.012), V3(-0.9, 0, 0.6), TUBE_R * 0.8);
  weld(V3(0.11, y0, railZ(0.11) - 0.012), V3(-0.9, 0, 0.6), TUBE_R * 0.8);
  // suportes das chumaceiras do eixo: braço dobrado, placa e chumaceira de 3 parafusos
  const bearingZ = 0.392;
  for (const s of [-1, 1]) {
    ch.add(bent([V3(-0.33, y0, s * railZ(-0.33)), V3(-0.39, y0 + 0.006, s * bearingZ), V3(-0.49, y0 + 0.006, s * bearingZ), V3(-0.535, 0.05, s * railZ(-0.535))], TUBE_R * 0.85, 0.035), FRAME);
    weld(V3(-0.335, y0, s * railZ(-0.335)), V3(-0.6, 0, s * 0.8), TUBE_R * 0.85);
    const plateS = shape(
      [
        [-0.07, -0.08],
        [0.07, -0.08],
        [0.065, 0.04],
        [0.035, 0.07],
        [-0.035, 0.07],
        [-0.065, 0.04],
      ],
      [hole(0, 0, 0.022)],
    );
    ch.add(plate(plateS, 0.007, 8), FRAME, M(xr, rR, s * bearingZ - 0.0035));
    // chumaceira (alumínio fundido) com rolamento e 3 parafusos
    const bc = V3(xr, rR, s * (bearingZ + 0.022));
    const lobes: [number, number][] = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const r = 0.038 + 0.012 * Math.max(0, Math.cos(3 * (a - Math.PI / 2))) ** 3;
      lobes.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    ch.add(plate(shape(lobes, [hole(0, 0, 0.026)]), 0.014, 4), CAST, M(bc.x, bc.y, bc.z - 0.007));
    ch.add(latheZ([[0.0255, -0.014], [0.032, -0.014], [0.032, 0.014], [0.0255, 0.014]], 28), CAST, M(bc.x, bc.y, bc.z));
    ch.add(latheZ([[0.0252, -0.0145], [0.0262, -0.0145], [0.0262, 0.0145], [0.0252, 0.0145]], 28), STEEL_DARK, M(bc.x, bc.y, bc.z));
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 2 + (i * 2 * Math.PI) / 3;
      bolt(V3(bc.x + Math.cos(a) * 0.044, bc.y + Math.sin(a) * 0.044, bc.z + s * 0.007), V3(0, 0, s), 0.9);
    }
  }
  // escoras do banco
  for (const s of [-1, 1]) {
    ch.add(rod(V3(0.075, y0, s * 0.18), V3(0.0, 0.085, s * 0.19), 0.0085, 8), FRAME_BLACK);
    ch.add(rod(V3(-0.2, y0, s * railZ(-0.2)), V3(-0.27, 0.17, s * 0.198), 0.0085, 8), FRAME_BLACK);
    ch.add(bent([V3(xr, rR + 0.07, s * (bearingZ - 0.004)), V3(-0.41, 0.3, s * 0.27), V3(-0.375, 0.41, s * 0.185)], 0.0085, 0.06, 8), FRAME_BLACK);
    for (const at of [V3(0.0, 0.085, s * 0.19), V3(-0.27, 0.17, s * 0.198), V3(-0.375, 0.41, s * 0.185)]) {
      ch.add(rb(0.03, 0.03, 0.006, 0.003), FRAME_BLACK, M(at.x, at.y, at.z));
      // parafuso do banco com anilha grande (por dentro)
      bolt(V3(at.x, at.y, at.z - s * 0.01), V3(0, 0, -s), 1.15);
    }
  }
  // barras dos pontões (zincadas, aparafusadas)
  for (const s of [-1, 1]) {
    ch.add(bent([V3(0.36, y0 + 0.004, s * (railZ(0.36) - 0.004)), V3(0.3, 0.074, s * 0.6), V3(-0.15, 0.074, s * 0.6), V3(-0.21, y0 + 0.004, s * (railZ(-0.21) - 0.004))], 0.0095, 0.06, 8), CHROME);
    for (const x of [0.36, -0.21]) {
      ch.add(rb(0.035, 0.034, 0.03, 0.006), CAST, M(x, y0 + 0.012, s * railZ(x)));
      bolt(V3(x, y0 + 0.03, s * railZ(x)), AXES.Y, 0.85);
    }
  }
  // para-choques da frente (zincados): de baixo e de cima, com a barra dos pedais
  ch.add(bent([V3(0.5, y0, -0.2), V3(0.86, 0.068, -0.18), V3(0.86, 0.068, 0.18), V3(0.5, y0, 0.2)], 0.0095, 0.06), CHROME);
  ch.add(bent([V3(0.6, 0.072, -0.13), V3(0.9, 0.15, -0.11), V3(0.9, 0.15, 0.11), V3(0.6, 0.072, 0.13)], 0.009, 0.05), CHROME);
  ch.add(rod(V3(0.675, 0.04, -0.19), V3(0.675, 0.04, 0.19), 0.0095, 10), FRAME);
  // para-choques de trás (tubos por baixo do plástico)
  ch.add(bent([V3(-0.55, 0.05, -0.2), V3(-0.74, 0.07, -0.25), V3(-0.74, 0.07, 0.25), V3(-0.55, 0.05, 0.2)], 0.0105, 0.05), CHROME);
  for (const s of [-1, 1]) {
    ch.add(rod(V3(-0.74, 0.07, s * 0.25), V3(-0.74, 0.07, s * 0.74), 0.0105, 10), CHROME);
    ch.add(bent([V3(-0.56, 0.06, s * 0.14), V3(-0.7, 0.16, s * 0.2), V3(-0.74, 0.16, s * 0.5)], 0.009, 0.05), CHROME);
  }
  // bandeja do chão (alumínio), aparafusada por baixo das longarinas
  {
    const tray = shape([
      [0.62, -0.165],
      [0.62, 0.165],
      [0.47, 0.205],
      [0.13, 0.235],
      [0.13, -0.235],
      [0.47, -0.205],
    ]);
    ch.add(plate(tray, 0.003, 4).rotateX(Math.PI / 2), { c: '#7f858c', r: 0.45, m: 0.8, l: L.CAST, dirt: 1.3 }, M(0, 0.031, 0));
    for (const [x, z] of [
      [0.58, 0.16],
      [0.45, 0.2],
      [0.3, 0.22],
      [0.16, 0.225],
    ])
      for (const s of [-1, 1]) bolt(V3(x, 0.032, s * z), AXES.Y, 0.6);
  }

  // ---------------------------------------------------------------- direção (parte fixa)
  const colBase = V3(0.56, 0.1, 0);
  const hub = V3(0.13, 0.45, 0);
  const axis = hub.clone().sub(colBase).normalize(); // aponta para o piloto
  const wheelUp = V3(-axis.y, axis.x, 0).multiplyScalar(-1);
  if (wheelUp.y < 0) wheelUp.negate();
  const wheelLeft = new THREE.Vector3().crossVectors(axis, wheelUp);
  const wheelBasis = new THREE.Matrix4().makeBasis(axis, wheelUp, wheelLeft);
  const colLen = hub.distanceTo(colBase);
  const colMid = colBase.clone().lerp(hub, 0.55);
  // suporte da coluna em "A" e casquilho de nylon numa braçadeira
  for (const s of [-1, 1]) {
    ch.add(rod(V3(0.44, y0 + 0.01, s * 0.2), colMid.clone().add(V3(0.01, -0.025, s * 0.03)), 0.0085, 8), FRAME);
    weld(V3(0.44, y0 + 0.012, s * 0.2), V3(-0.3, 0.6, -s * 0.3), 0.0085);
  }
  ch.add(rb(0.05, 0.03, 0.08, 0.008), CAST, alignY(colMid.clone().add(V3(0.005, -0.02, 0)), axis));
  ch.add(new THREE.CylinderGeometry(0.019, 0.019, 0.045, 18), { c: '#ece9e1', r: 0.4, m: 0, l: L.PLASTIC, wear: 0.2 }, alignY(colMid, axis));
  for (const s of [-1, 1]) bolt(colMid.clone().add(V3(0.006, -0.03, s * 0.03)), V3(0.3, -1, 0).normalize(), 0.75);
  // chumaceira de baixo da coluna, no chão
  ch.add(rb(0.06, 0.012, 0.07, 0.004), FRAME_BLACK, M(colBase.x + 0.005, 0.04, 0));
  ch.add(new THREE.CylinderGeometry(0.02, 0.022, 0.035, 18), CAST, alignY(colBase.clone().addScaledVector(axis, -0.01), axis));
  for (const s of [-1, 1]) bolt(V3(colBase.x + 0.022, 0.046, s * 0.025), AXES.Y, 0.7);

  // suportes do painel frontal
  for (const s of [-1, 1]) {
    ch.add(rod(V3(0.6, y0 + 0.012, s * 0.125), V3(0.452, 0.318, s * 0.09), 0.0065, 8), FRAME_BLACK);
    weld(V3(0.598, y0 + 0.014, s * 0.125), V3(-0.4, 0.9, 0), 0.0065);
  }

  // ---------------------------------------------------------------- pedais (suportes fixos)
  for (const s of [-1, 1]) {
    ch.add(rb(0.026, 0.03, 0.006, 0.003), FRAME_BLACK, M(0.675, 0.047, s * 0.11 - 0.021));
    ch.add(rb(0.026, 0.03, 0.006, 0.003), FRAME_BLACK, M(0.675, 0.047, s * 0.11 + 0.021));
    bolt(V3(0.675, 0.045, s * 0.11 + 0.024), AXES.Z, 0.6);
  }
  // bomba do travão com reservatório (à esquerda) e tubo hidráulico até à pinça
  const mc = V3(0.6, 0.08, -0.15);
  ch.add(rod(mc.clone().add(V3(0.035, 0, 0)), mc.clone().add(V3(-0.035, 0, 0)), 0.012, 14), CAST);
  ch.add(rb(0.03, 0.02, 0.035, 0.004), CAST, M(mc.x, mc.y - 0.02, mc.z));
  ch.add(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 14), { c: '#e2dfd2', r: 0.35, m: 0, l: L.PLASTIC }, M(mc.x - 0.01, mc.y + 0.032, mc.z));
  ch.add(new THREE.CylinderGeometry(0.013, 0.013, 0.008, 14), PLASTIC_BLACK, M(mc.x - 0.01, mc.y + 0.05, mc.z));
  ch.add(rod(mc.clone().add(V3(-0.01, 0.012, 0)), mc.clone().add(V3(-0.01, 0.018, 0)), 0.004, 8), RUBBER);
  for (const s of [-1, 1]) bolt(V3(mc.x + s * 0.01, mc.y - 0.03, mc.z), V3(0, -1, 0), 0.6);
  const caliper = V3(xr + 0.065, rR + 0.068, -0.13);
  ch.add(
    hose(
      [mc.clone().add(V3(-0.038, 0, 0)), V3(0.5, 0.068, -0.2), V3(0.3, 0.066, -railZ(0.3) + 0.004), V3(-0.05, 0.066, -railZ(-0.05) + 0.004), V3(-0.27, 0.066, -railZ(-0.27) + 0.006), V3(-0.33, 0.13, -0.2), caliper.clone().add(V3(0.012, 0.028, 0))],
      0.0032,
      60,
      6,
    ),
    { c: '#141414', r: 0.5, m: 0, l: L.RUBBER, wear: 0 },
  );
  // abraçadeiras do tubo na longarina
  for (const x of [0.25, 0.0, -0.2]) ch.add(rb(0.006, 0.014, 0.012, 0.002), PLASTIC_BLACK, M(x, 0.064, -railZ(x) + 0.004));
  // pinça flutuante (anodizada) e o suporte na travessa de trás do banco
  {
    const rot = new THREE.Matrix4().makeRotationZ(0.75);
    const at = (dx: number, dy: number, dz: number, g: THREE.BufferGeometry, look: Look) => {
      const m = new THREE.Matrix4().makeTranslation(caliper.x, caliper.y, caliper.z).multiply(rot).multiply(new THREE.Matrix4().makeTranslation(dx, dy, dz));
      ch.add(g, look, m);
    };
    for (const s of [-1, 1]) {
      at(0, 0, s * 0.017, rb(0.07, 0.04, 0.018, 0.008, 2), ANOD_GOLD);
      at(0, -0.01, s * 0.0095, rb(0.05, 0.022, 0.006, 0.002), PAD);
    }
    at(0, 0.017, 0, rb(0.05, 0.012, 0.04, 0.004), ANOD_GOLD);
    at(0.012, 0.026, 0, new THREE.CylinderGeometry(0.004, 0.004, 0.012, 8), BRASS);
    at(-0.02, 0.022, 0.018, new THREE.CylinderGeometry(0.003, 0.003, 0.01, 6), ZINC);
    for (const dx of [-0.022, 0.022]) for (const s of [-1, 1]) at(dx, 0.006, s * 0.027, hexZ(0.005, -0.003, 0.003), ZINC);
    ch.add(bent([V3(-0.3, y0 + 0.01, -0.13), V3(-0.33, 0.12, -0.13), caliper.clone().add(V3(0.02, -0.01, 0))], 0.008, 0.03, 8), FRAME_BLACK);
    ch.add(rb(0.02, 0.06, 0.006, 0.003), FRAME_BLACK, M(caliper.x + 0.03, caliper.y - 0.02, -0.105, 0, 0, 0.4));
  }

  // ---------------------------------------------------------------- depósito, gasolina, cabos
  ch.add(rb(0.26, 0.11, 0.17, 0.035, 3), TANK, M(0.37, 0.094, 0));
  // nível da gasolina (tom âmbar por baixo, através do plástico)
  ch.add(rb(0.262, 0.05, 0.172, 0.03, 2), { c: '#cdb77d', r: 0.3, m: 0, l: L.PLASTIC }, M(0.37, 0.068, 0));
  ch.add(latheZ([[0, 0.012], [0.022, 0.012], [0.024, 0.006], [0.024, -0.006], [0.02, -0.01]], 18).rotateX(-Math.PI / 2), PLASTIC_BLACK, M(0.42, 0.155, 0));
  ch.add(hose([V3(0.42, 0.17, 0.01), V3(0.43, 0.22, 0.02), V3(0.4, 0.25, 0.03)], 0.0028, 10, 6), { c: '#d6d6cc', r: 0.25, m: 0, l: L.RUBBER, wear: 0 });
  for (const s of [-1, 1]) ch.add(rb(0.012, 0.004, 0.18, 0.002), RUBBER, M(0.37 + s * 0.08, 0.151, 0));
  const carb = V3(-0.305, 0.185, 0.36);
  const fuel = [V3(0.245, 0.06, 0.04), V3(0.12, 0.05, 0.12), V3(-0.08, 0.06, railZ(-0.08) - 0.03), V3(-0.22, 0.09, 0.3), carb.clone().add(V3(0.0, -0.02, -0.03))];
  ch.add(hose(fuel, 0.0035, 40, 7), FUEL_HOSE);
  ch.add(new THREE.CylinderGeometry(0.009, 0.009, 0.03, 12), { c: '#d9d5c6', r: 0.3, m: 0, l: L.PLASTIC }, alignY(V3(0.0, 0.055, 0.2), V3(-0.6, 0.1, 0.55)));
  // cabo do acelerador (bainha preta) do pedal ao carburador
  ch.add(hose([V3(0.665, 0.085, 0.125), V3(0.6, 0.065, 0.16), V3(0.3, 0.066, railZ(0.3) - 0.008), V3(0.0, 0.068, railZ(0.0) - 0.008), V3(-0.2, 0.12, 0.33), carb.clone().add(V3(0.015, 0.025, 0.02))], 0.0026, 50, 6), { c: '#101010', r: 0.5, m: 0, l: L.RUBBER, wear: 0 });
  // bateria (à esquerda), cabo até ao motor de arranque
  ch.add(rb(0.11, 0.075, 0.06, 0.008), PLASTIC_BLACK, M(0.05, 0.1, -0.33));
  ch.add(rb(0.02, 0.012, 0.018, 0.003), { c: '#b8261c', r: 0.5, m: 0, l: L.PLASTIC }, M(0.08, 0.142, -0.33));
  ch.add(rb(0.12, 0.006, 0.07, 0.002), RUBBER, M(0.05, 0.14, -0.33));
  ch.add(rb(0.09, 0.008, 0.075, 0.002), FRAME_BLACK, M(0.05, 0.058, -0.33));
  ch.add(hose([V3(0.08, 0.14, -0.32), V3(0.06, 0.08, -0.26), V3(-0.05, 0.05, -0.05), V3(-0.12, 0.06, 0.25), V3(-0.14, 0.1, 0.33)], 0.004, 30, 6), { c: '#1b1b1b', r: 0.5, m: 0, l: L.RUBBER });
  // transponder (atrás do banco)
  ch.add(rb(0.05, 0.035, 0.08, 0.006), YELLOW, M(-0.395, 0.3, 0.1, 0, 0, -0.35));
  ch.add(rb(0.054, 0.006, 0.09, 0.002), RUBBER, M(-0.395, 0.3, 0.1, 0, 0, -0.35));

  // ---------------------------------------------------------------- banco
  const seat = seatGeometry();
  ch.add(seat, SEAT);
  // abas de fixação de lado e parafusos de cabeça grande (por fora do banco)
  // ---------------------------------------------------------------- suporte do motor (fixo ao chassis)
  const EO = V3(-0.215, 0.15, 0.37); // cambota
  {
    const rz = railZ(EO.x);
    ch.add(rb(0.2, 0.012, 0.1, 0.004), CAST, M(EO.x, 0.074, 0.335));
    for (const x of [EO.x - 0.06, EO.x + 0.06]) {
      ch.add(rb(0.032, 0.022, 0.04, 0.005), CAST, M(x, y0 + 0.017, rz));
      ch.add(rb(0.032, 0.018, 0.04, 0.005), CAST, M(x, y0 - 0.016, rz));
      for (const s of [-1, 1]) bolt(V3(x, y0 + 0.029, rz + s * 0.016), AXES.Y, 0.65);
    }
    for (const [dx, dz] of [
      [-0.07, -0.035],
      [0.07, -0.035],
      [-0.07, 0.035],
      [0.07, 0.035],
    ])
      bolt(V3(EO.x + dx, 0.08, 0.335 + dz), AXES.Y, 0.8);
  }

  // ---------------------------------------------------------------- radiador (à esquerda do banco, de frente para o ar)
  {
    const rc = V3(-0.13, 0.385, -0.43);
    const tilt = new THREE.Matrix4().makeRotationZ(0.16);
    const at = (dx: number, dy: number, dz: number) => new THREE.Matrix4().makeTranslation(rc.x, rc.y, rc.z).multiply(tilt).multiply(new THREE.Matrix4().makeTranslation(dx, dy, dz));
    ch.add(rb(0.034, 0.2, 0.25, 0.004), RAD, at(0, 0, 0));
    for (const dy of [-0.112, 0.112]) ch.add(rb(0.044, 0.026, 0.262, 0.008, 2), CAST, at(0, dy, 0));
    for (const dz of [-0.13, 0.13]) ch.add(rb(0.04, 0.25, 0.008, 0.003), FRAME_BLACK, at(0, 0, dz));
    // tampa e tubos de entrada/saída
    ch.add(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 14), ZINC, at(0, 0.131, -0.08));
    ch.add(new THREE.CylinderGeometry(0.009, 0.009, 0.02, 12).rotateX(Math.PI / 2), CAST, at(0, 0.112, 0.14));
    ch.add(new THREE.CylinderGeometry(0.009, 0.009, 0.02, 12).rotateX(Math.PI / 2), CAST, at(0, -0.112, 0.14));
    // cortina (enrolada em cima, tapa um terço da colmeia)
    ch.add(rb(0.004, 0.07, 0.245, 0.0015), PLASTIC_BLACK, at(0.021, 0.065, 0));
    ch.add(new THREE.CylinderGeometry(0.009, 0.009, 0.25, 12).rotateX(Math.PI / 2), PLASTIC_BLACK, at(0.024, 0.1, 0));
    // suportes para a longarina e para o banco
    for (const dz of [-0.09, 0.09]) {
      const a = V3(0, -0.125, dz).applyMatrix4(at(0, 0, 0));
      ch.add(rod(a, V3(-0.15, y0 + 0.01, -railZ(-0.15) + 0.005 + dz * 0.1), 0.006, 8), FRAME_BLACK);
    }
    const top = V3(0, 0.08, 0.13).applyMatrix4(at(0, 0, 0));
    ch.add(rod(top, V3(-0.33, 0.33, -0.19), 0.006, 8), FRAME_BLACK);
    // mangueiras (cabeça → depósito de cima; depósito de baixo → bomba), com braçadeiras
    const inTop = V3(0, 0.112, 0.15).applyMatrix4(at(0, 0, 0));
    const outBot = V3(0, -0.112, 0.15).applyMatrix4(at(0, 0, 0));
    const headOut = EO.clone().add(V3(0.045, 0.2, 0.0));
    const pumpOut = EO.clone().add(V3(0.075, -0.035, -0.06));
    const h1 = [headOut, V3(-0.24, 0.43, 0.3), V3(-0.43, 0.45, 0.06), V3(-0.4, 0.46, -0.2), inTop];
    const h2 = [pumpOut, V3(-0.33, 0.1, 0.27), V3(-0.45, 0.15, 0.08), V3(-0.45, 0.22, -0.2), V3(-0.25, 0.27, -0.33), outBot];
    ch.add(hose(h1, 0.0125, 32, 8), HOSE);
    ch.add(hose(h2, 0.0125, 32, 8), HOSE);
    for (const hh of [h1, h2]) {
      const pts = smoothPath(hh, 32);
      for (const k of [2, pts.length - 3]) {
        const d = pts[k + 1].clone().sub(pts[k - 1]);
        ch.add(new THREE.TorusGeometry(0.0135, 0.0022, 4, 12), ZINC, alignY(pts[k], d).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)));
      }
    }
  }

  // ---------------------------------------------------------------- proteção da corrente (plástico, presa ao chassis)
  {
    const c = V3(xr, rR, CHAIN_Z);
    ch.add(sectorPlate(0.07, 0.118, 0.1 * Math.PI, 1.05 * Math.PI, 0.004), PLASTIC_BLACK, M(c.x, c.y, c.z + 0.016));
    ch.add(arcBand(0.118, -0.012, 0.018, 0.1 * Math.PI, 1.05 * Math.PI), PLASTIC_BLACK, M(c.x, c.y, c.z));
    ch.add(rod(V3(c.x + 0.07, c.y + 0.03, c.z + 0.018), V3(-0.32, y0 + 0.01, railZ(-0.32) - 0.01), 0.005, 6), FRAME_BLACK);
    bolt(V3(c.x - 0.09, c.y + 0.03, c.z + 0.019), AXES.Z, 0.6);
  }

  const chassis = ch.build();

  // ---------------------------------------------------------------- carenagem
  const bw = new KitBuilder(bodyFx, true);
  const [nfW, nfH] = DECAL_SIZE.noseFront;
  const [ntW, ntH] = DECAL_SIZE.noseTop;
  bw.add(noseGeometry(), BODY, undefined, {
    decalA: (_q, _nl, pp, n) => [(ntW / 2 - pp.z) / ntW, (1.02 - pp.x) / ntH, DECAL.NOSE_TOP, (n.y - 0.55) * 2.5],
    decalB: (_q, _nl, pp, n) => [(nfW / 2 - pp.z) / nfW, (pp.y - 0.045) / nfH, DECAL.NOSE_FRONT, (n.x - 0.3) * 2],
  });
  bw.add(rb(0.26, 0.014, 0.86, 0.006), BODY_DARK, M(0.85, 0.05, 0));
  // suportes do nariz nas barras do para-choques
  for (const s of [-1, 1]) {
    bw.add(rb(0.04, 0.03, 0.03, 0.006), BODY_DARK, M(0.86, 0.085, s * 0.18));
  }
  const [pW, pH] = DECAL_SIZE.pod;
  for (const s of [-1, 1]) {
    bw.add(podGeometry(s), BODY, undefined, {
      decalA: (_q, _nl, pp, n) => [s > 0 ? (pp.x + 0.24) / pW : (0.44 - pp.x) / pW, (pp.y - 0.075) / pH, s > 0 ? DECAL.POD_R : DECAL.POD_L, n.z * s],
    });
    bw.add(rb(0.66, 0.012, 0.26, 0.005), BODY_DARK, M(0.1, 0.07, s * 0.5));
  }
  const [rW, rH] = DECAL_SIZE.rear;
  bw.add(rearBumperGeometry(tR), BODY, undefined, {
    decalA: (_q, _nl, pp, n) => [(pp.z + rW / 2) / rW, (pp.y - 0.05) / rH, DECAL.REAR, -n.x],
  });
  bw.add(rb(0.17, 0.012, 1.5, 0.005), BODY_DARK, M(-0.775, 0.056, 0));
  const [paW, paH] = DECAL_SIZE.panel;
  bw.add(frontPanelGeometry(), BODY, panelMatrix(), {
    decalA: (q, nl) => [(q.x + paW / 2) / paW, q.y / paH, DECAL.PANEL, nl.z],
  });
  const bodywork = bw.build();
  // suportes do painel frontal e do nariz (no chassis: já construído; vão com os parafusos)
  // (os tubos do painel estão no lote do chassis abaixo, por isso juntam-se aqui à mão)

  // ---------------------------------------------------------------- parafusos (instanciados)
  for (const s of [-1, 1]) {
    // painel e pontões
    bolt(V3(0.47, 0.28, s * 0.09).applyMatrix4(new THREE.Matrix4()), V3(1, 0.4, 0).normalize(), 0.7);
    bolt(V3(0.3, 0.09, s * 0.6), AXES.Y, 0.7);
    bolt(V3(-0.15, 0.09, s * 0.6), AXES.Y, 0.7);
    bolt(V3(0.86, 0.105, s * 0.18), AXES.Y, 0.7);
    bolt(V3(-0.86, 0.17, s * 0.3), V3(-1, 0, 0), 0.7);
  }
  const fb = new KitBuilder(() => [0.25, 0, 0.4]);
  fb.add(new THREE.CylinderGeometry(0.0095, 0.0095, 0.0016, 6, 1, false), ZINC, M(0, 0.0008, 0));
  fb.add(new THREE.CylinderGeometry(0.0074, 0.0074, 0.0055, 6), ZINC, M(0, 0.0043, 0));
  const fastener = fb.build();

  // ---------------------------------------------------------------- motor (referencial do motor: origem na cambota)
  const en = new KitBuilder(engineFx);
  const ebolt = (at: THREE.Vector3, dir: THREE.Vector3, s = 1, look: Look = ZINC) => {
    const m = alignY(at, dir, s);
    en.add(new THREE.CylinderGeometry(0.0095, 0.0095, 0.0016, 6), look, m.clone().multiply(M(0, 0.0008, 0)));
    en.add(new THREE.CylinderGeometry(0.0074, 0.0074, 0.0055, 6), look, m.clone().multiply(M(0, 0.0043, 0)));
  };
  const E = (x: number, y: number, z: number) => V3(EO.x + x, EO.y + y, EO.z + z);
  // cárter em duas metades (junta ao meio) com o fundo e as patas
  en.add(latheZ([[0.03, -0.068], [0.066, -0.068], [0.072, -0.06], [0.074, -0.004], [0.074, 0.004], [0.072, 0.052], [0.064, 0.06], [0.03, 0.06]], 28), CAST, M(EO.x, EO.y, EO.z));
  en.add(latheZ([[0.073, -0.0025], [0.078, -0.0025], [0.078, 0.0025], [0.073, 0.0025]], 28), CAST, M(EO.x, EO.y, EO.z));
  en.add(rb(0.16, 0.06, 0.12, 0.02, 2), CAST, M(EO.x, EO.y - 0.045, EO.z));
  for (const [dx, dz] of [
    [-0.07, -0.035],
    [0.07, -0.035],
    [-0.07, 0.035],
    [0.07, 0.035],
  ])
    en.add(rb(0.03, 0.012, 0.025, 0.004), CAST, M(EO.x + dx, 0.087, EO.z - 0.035 + dz));
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    ebolt(E(Math.cos(a) * 0.066, Math.sin(a) * 0.066, 0.06), AXES.Z, 0.6);
  }
  // tampa da ignição (de fora) e motor de arranque (por baixo, à frente)
  en.add(latheZ([[0, 0.016], [0.05, 0.016], [0.058, 0.01], [0.06, 0], [0.06, -0.004]], 32), CAST, M(EO.x, EO.y, EO.z + 0.062));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    ebolt(E(Math.cos(a) * 0.052, Math.sin(a) * 0.052, 0.074), AXES.Z, 0.55);
  }
  en.add(latheZ([[0, -0.05], [0.022, -0.05], [0.024, -0.045], [0.024, 0.045], [0.022, 0.05], [0, 0.05]], 20), CRINKLE, M(EO.x + 0.08, EO.y - 0.05, EO.z + 0.01));
  en.add(latheZ([[0, -0.055], [0.017, -0.055], [0.017, -0.048]], 16), CAST, M(EO.x + 0.08, EO.y - 0.05, EO.z + 0.01));
  // cilindro (camisa de água) e cabeça, inclinados para trás
  const cylM = new THREE.Matrix4().makeTranslation(EO.x, EO.y, EO.z).multiply(new THREE.Matrix4().makeRotationZ(0.12));
  const C = (x: number, y: number, z: number) => V3(x, y, z).applyMatrix4(cylM);
  const CM = (x: number, y: number, z: number) => cylM.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z));
  en.add(rb(0.1, 0.1, 0.098, 0.018, 2), CRINKLE, CM(0, 0.12, 0));
  en.add(rb(0.108, 0.01, 0.106, 0.003), CAST, CM(0, 0.072, 0));
  for (let i = 0; i < 4; i++) en.add(rb(0.104, 0.004, 0.102, 0.002), CRINKLE, CM(0, 0.09 + i * 0.016, 0)); // nervuras
  en.add(rb(0.11, 0.036, 0.108, 0.012, 2), CRINKLE, CM(0, 0.188, 0));
  en.add(latheZ([[0, 0.006], [0.03, 0.006], [0.036, 0], [0.036, -0.004]], 24).rotateX(-Math.PI / 2), CRINKLE, CM(0, 0.206, 0));
  for (const [dx, dz] of [
    [-0.04, -0.04],
    [0.04, -0.04],
    [-0.04, 0.04],
    [0.04, 0.04],
  ]) {
    ebolt(C(dx, 0.206, dz), V3(0, 1, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(cylM)), 0.85);
  }
  // vela: hexágono, isolador, cachimbo e cabo até à bobina
  en.add(new THREE.CylinderGeometry(0.0085, 0.0085, 0.008, 6), ZINC, CM(0.005, 0.214, 0));
  en.add(new THREE.CylinderGeometry(0.0055, 0.0065, 0.018, 12), CERAMIC, CM(0.005, 0.227, 0));
  en.add(new THREE.CylinderGeometry(0.011, 0.01, 0.04, 14), { c: '#1c1c1e', r: 0.6, m: 0, l: L.RUBBER }, CM(0.004, 0.252, 0, ).multiply(new THREE.Matrix4().makeRotationZ(0.3)));
  en.add(hose([C(-0.003, 0.27, 0), C(-0.05, 0.29, 0.02), C(-0.12, 0.25, 0.06), E(-0.13, 0.08, 0.075)], 0.0035, 20, 6), LEAD);
  en.add(rb(0.05, 0.035, 0.03, 0.006), PLASTIC_BLACK, M(EO.x - 0.13, EO.y + 0.06, EO.z + 0.075));
  // saída de água na cabeça
  en.add(rod(C(0.04, 0.2, 0), C(0.06, 0.22, 0), 0.008, 10), CAST);
  // janela de escape (flange com 2 porcas e as molas)
  const port = C(0.058, 0.115, 0);
  en.add(rb(0.012, 0.05, 0.06, 0.006), CAST, CM(0.054, 0.115, 0));
  for (const s of [-1, 1]) ebolt(C(0.061, 0.115, s * 0.022), V3(1, 0, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(cylM)), 0.7);
  // carburador (membrana) atrás do cárter, com a válvula de palhetas, alavanca e campânula
  en.add(rb(0.03, 0.05, 0.05, 0.006), CAST, M(EO.x - 0.077, EO.y + 0.03, EO.z));
  en.add(rb(0.05, 0.045, 0.045, 0.008, 2), CAST, M(carb.x, carb.y, carb.z));
  en.add(new THREE.CylinderGeometry(0.02, 0.02, 0.008, 18).rotateX(Math.PI / 2), MACH, M(carb.x, carb.y, carb.z + 0.026));
  en.add(rb(0.008, 0.03, 0.004, 0.002), ZINC, M(carb.x + 0.015, carb.y + 0.03, carb.z + 0.02, 0, 0, 0.5));
  en.add(latheZ([[0.016, 0], [0.016, 0.02], [0.024, 0.032]], 18).rotateY(-Math.PI / 2), MACH, M(carb.x - 0.025, carb.y, carb.z));
  // caixa de ar atrás do banco (em plástico, com as duas trompas por baixo) e a borracha de admissão
  const ab = V3(-0.53, 0.275, 0.05);
  en.add(latheZ([[0, -0.165], [0.06, -0.165], [0.07, -0.155], [0.072, 0.155], [0.062, 0.165], [0, 0.165]], 28), PLASTIC_BLACK, M(ab.x, ab.y, ab.z));
  for (const dz of [-0.1, 0.1]) en.add(latheZ([[0.071, -0.004], [0.075, -0.004], [0.075, 0.004], [0.071, 0.004]], 28), PLASTIC_BLACK, M(ab.x, ab.y, ab.z + dz));
  for (const dz of [-0.07, 0.07]) en.add(latheZ([[0.016, 0], [0.018, 0.035], [0.024, 0.045]], 16).rotateX(Math.PI / 2), PLASTIC_BLACK, M(ab.x + 0.01, ab.y - 0.068, ab.z + dz));
  en.add(rb(0.012, 0.15, 0.03, 0.003), RUBBER, M(ab.x + 0.065, ab.y + 0.0, ab.z));
  en.add(hose([carb.clone().add(V3(-0.05, 0, 0)), V3(-0.4, 0.23, 0.31), V3(-0.47, 0.26, 0.24), V3(ab.x + 0.005, ab.y, ab.z + 0.168)], 0.019, 20, 14), RUBBER);
  // escape: coletor, câmara de expansão (cones), ponteira; cores de revenido pelo calor
  const exPath = smoothPath([port.clone().add(V3(0.004, 0, 0)), V3(-0.095, 0.275, 0.4), V3(-0.085, 0.295, 0.5), V3(-0.16, 0.315, 0.55), V3(-0.31, 0.328, 0.565), V3(-0.49, 0.333, 0.548), V3(-0.62, 0.327, 0.505)], 70);
  let exLen = 0;
  for (let i = 1; i < exPath.length; i++) exLen += exPath[i].distanceTo(exPath[i - 1]);
  // perfil em cones (como se faz uma câmara: chapa enrolada e soldada), [t, raio]
  const EX_CONES: [number, number][] = [
    [0, 0.0195],
    [0.17, 0.0235],
    [0.3, 0.033],
    [0.42, 0.046],
    [0.53, 0.0555],
    [0.68, 0.0555],
    [0.8, 0.036],
    [0.9, 0.022],
    [0.93, 0.016],
    [1, 0.016],
  ];
  const exR = (t: number) => {
    for (let i = 1; i < EX_CONES.length; i++) {
      const [t1, r1] = EX_CONES[i];
      const [t0, r0] = EX_CONES[i - 1];
      if (t <= t1) return r0 + ((r1 - r0) * (t - t0)) / (t1 - t0);
    }
    return 0.016;
  };
  en.add(pipe(exPath, exR, 16, true), EXHAUST, undefined, {
    uv: 'keep',
    heat: (_q, uv) => {
      const t = uv.x / exLen;
      return t < 0.2 ? 1 - 0.3 * (t / 0.2) : t < 0.6 ? 0.7 - 0.35 * ((t - 0.2) / 0.4) : 0.35 - 0.15 * Math.min(1, (t - 0.6) / 0.3);
    },
    fx: (pp) => [0.25 + 0.4 * smooth(0.3, 0.26, pp.y), 0, 0.3],
  });
  // cordões de soldadura nas juntas dos cones
  {
    const acc = [0];
    for (let i = 1; i < exPath.length; i++) acc.push(acc[i - 1] + exPath[i].distanceTo(exPath[i - 1]));
    for (const [tc] of EX_CONES.slice(1, -1)) {
      const s0 = tc * exLen;
      let j = 1;
      while (j < acc.length - 1 && acc[j] < s0) j++;
      const at = exPath[j - 1].clone().lerp(exPath[j], (s0 - acc[j - 1]) / (acc[j] - acc[j - 1]));
      const dir = exPath[j].clone().sub(exPath[j - 1]);
      const ht = tc < 0.2 ? 1 - 0.3 * (tc / 0.2) : tc < 0.6 ? 0.7 - 0.35 * ((tc - 0.2) / 0.4) : 0.35 - 0.15 * Math.min(1, (tc - 0.6) / 0.3);
      en.add(weldBead(at, dir, exR(tc), tc * 31, 0.0022), EXHAUST, undefined, { uv: 'keep', heat: () => ht + 0.08 });
    }
  }
  // flange do coletor e molas
  en.add(new THREE.TorusGeometry(0.023, 0.004, 8, 20).rotateY(Math.PI / 2), STEEL_DARK, M(port.x + 0.006, port.y, port.z));
  for (const s of [-1, 1]) {
    en.add(pipe(springPath(port.clone().add(V3(0.008, 0.0, s * 0.03)), V3(-0.09, 0.26, 0.37 + s * 0.06), 0.004, 9), 0.0012, 4, false), ZINC, undefined, { uv: 'keep' });
  }
  // silenciador (inox escovado, rebites, fuligem na saída) e apoios
  const silA = V3(-0.6, 0.326, 0.497);
  const silB = V3(-0.87, 0.326, 0.455);
  const silDir = silB.clone().sub(silA).normalize();
  const silLen = silA.distanceTo(silB);
  en.add(latheZ([[0, 0], [0.036, 0], [0.048, 0.012], [0.05, 0.03], [0.05, silLen - 0.03], [0.048, silLen - 0.012], [0.038, silLen], [0, silLen]], 28).rotateX(-Math.PI / 2), SILENCER, alignY(silA, silDir), {
    fx: (pp) => [0.2, smooth(-0.79, -0.875, pp.x) * 0.9, 0.3],
  });
  en.add(rod(silB.clone().addScaledVector(silDir, -0.01), silB.clone().addScaledVector(silDir, 0.03), 0.014, 14), SILENCER, undefined, { fx: () => [0.2, 0.85, 0.3] });
  for (const tt of [0.03, silLen - 0.03]) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const nA = V3(0, 1, 0);
      const nB = new THREE.Vector3().crossVectors(silDir, nA).normalize();
      const at = silA.clone().addScaledVector(silDir, tt).addScaledVector(nA, Math.cos(a) * 0.0505).addScaledVector(nB, Math.sin(a) * 0.0505);
      en.add(new THREE.SphereGeometry(0.0022, 5, 2), STEEL_DARK, M(at.x, at.y, at.z));
    }
  }
  // apoio da câmara com silent-bloc (até à chumaceira de trás direita) e cinta do silenciador
  en.add(rod(V3(-0.45, 0.205, 0.392), V3(-0.43, 0.28, 0.54), 0.006, 8), FRAME_BLACK);
  en.add(new THREE.CylinderGeometry(0.012, 0.012, 0.018, 14), RUBBER, alignY(V3(-0.43, 0.285, 0.545), V3(0.2, 1, 0.6)));
  en.add(new THREE.TorusGeometry(0.052, 0.004, 6, 28), STEEL_DARK, alignY(silA.clone().addScaledVector(silDir, silLen * 0.55), silDir).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)));
  en.add(rod(silA.clone().addScaledVector(silDir, silLen * 0.55).add(V3(0, -0.05, 0)), V3(-0.74, 0.165, 0.48), 0.005, 8), FRAME_BLACK);
  const engine = en.build();
  engine.translate(-EO.x, -EO.y, -EO.z);

  // ---------------------------------------------------------------- embraiagem e pinhão (referencial do pinhão, eixo Z)
  const driveCentre = V3(0, 0, CHAIN_Z - EO.z);
  const dr = new KitBuilder(engineFx);
  // tambor com janelas (face de dentro) e pinhão de 11 dentes
  dr.add(latheZ([[0.044, 0.006], [0.05, 0.006], [0.05, 0.04], [0.044, 0.04]], 32), STEEL_DARK);
  const drumFace: THREE.Path[] = [hole(0, 0, 0.012)];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    drumFace.push(polyHole(Math.cos(a) * 0.03, Math.sin(a) * 0.03, 0.0085, 10));
  }
  const df = new THREE.Shape();
  df.absarc(0, 0, 0.05, 0, Math.PI * 2, false);
  df.holes.push(...drumFace);
  dr.add(plate(df, 0.003, 12), STEEL_DARK, M(0, 0, 0.004), { uv: 'polar' });
  dr.add(sprocketGeometry(11, DRIVE_R, 0.0026, 0.0075, []), { c: '#6b6d70', r: 0.32, m: 1, l: L.MACHINED }, undefined, { uv: 'polar' });
  dr.add(hexZ(0.009, -0.012, -0.002), ZINC);
  const drive = dr.build();
  // maxilas da embraiagem (vistas pelas janelas)
  const cl = new KitBuilder(engineFx);
  for (let i = 0; i < 3; i++) {
    const a0 = (i / 3) * Math.PI * 2 + 0.15;
    cl.add(sectorPlate(0.02, 0.043, a0, a0 + (Math.PI * 2) / 3 - 0.3, 0.02), { c: '#3a2f27', r: 0.7, m: 0.2, l: L.CAST }, M(0, 0, 0.022));
  }
  cl.add(latheZ([[0, 0.012], [0.02, 0.012], [0.02, 0.036], [0, 0.036]], 16), MACH);
  const clutch = cl.build();

  // ---------------------------------------------------------------- corrente: um elo (as placas de dentro levam escala em z)
  const lk = new KitBuilder(() => [0.45, 0, 0.3]);
  // placas (uma caixa só: à distância de ver um kart, o vão entre placas não se lê) e rolo
  lk.add(new THREE.BoxGeometry(CHAIN_PITCH + 0.0045, 0.0072, 0.0116), CHAIN);
  lk.add(new THREE.CylinderGeometry(0.0026, 0.0026, 0.0124, 4, 1, true).rotateX(Math.PI / 2), CHAIN, M(-CHAIN_PITCH / 2, 0, 0));
  const chainLink = lk.build();

  // ---------------------------------------------------------------- eixo de trás (gira com as rodas)
  const axleFx: FxFn = (q) => [0.3 + 0.3 * smooth(0.5, 0.7, Math.abs(q.z)), 0.15 * smooth(0.55, 0.7, Math.abs(q.z)), 0.4];
  const ax = new KitBuilder(axleFx);
  ax.add(latheZ([[0.021, -(tR + 0.03)], [0.025, -(tR + 0.028)], [0.025, tR + 0.028], [0.021, tR + 0.03]], 24), { c: '#b5bac0', r: 0.26, m: 1, l: L.MACHINED });
  ax.add(rb(0.0035, 0.006, 2 * tR + 0.04, 0.001), STEEL_DARK, M(0, 0.0235, 0)); // escatel
  // disco ventilado e porta-disco
  ax.add(brakeDiscGeometry(), DISC, M(0, 0, -0.13), { uv: 'polar', fx: () => [0.45, 0, 0.3] });
  ax.add(latheZ([[0.025, -0.022], [0.046, -0.022], [0.05, -0.016], [0.05, 0.016], [0.046, 0.022], [0.025, 0.022]], 24), ANOD_BLACK, M(0, 0, -0.13));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ax.add(hexZ(0.0045, 0.0, 0.006), ZINC, M(Math.cos(a) * 0.052, Math.sin(a) * 0.052, -0.13 + 0.009));
  }
  // coroa e porta-coroa
  const sprHoles: THREE.Path[] = [polyHole(0, 0, 0.026, 18)];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    sprHoles.push(polyHole(Math.cos(a) * 0.066, Math.sin(a) * 0.066, 0.016, 10));
  }
  ax.add(sprocketGeometry(79, SPROCKET_R, 0.0026, 0.005, sprHoles), ANOD_RED, M(0, 0, CHAIN_Z), { uv: 'polar' });
  ax.add(latheZ([[0.025, -0.018], [0.044, -0.018], [0.048, -0.012], [0.048, 0.008], [0.04, 0.012], [0.025, 0.012]], 24), MACH, M(0, 0, CHAIN_Z - 0.006), { uv: 'polar' });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    ax.add(hexZ(0.0045, 0.0, 0.005), ZINC, M(Math.cos(a) * 0.04, Math.sin(a) * 0.04, CHAIN_Z + 0.003));
  }
  // anéis de travamento das chumaceiras
  for (const s of [-1, 1]) {
    ax.add(latheZ([[0.025, -0.006], [0.034, -0.006], [0.034, 0.006], [0.025, 0.006]], 24), ANOD_RED, M(0, 0, s * (bearingZ - 0.012)));
    ax.add(new THREE.CylinderGeometry(0.003, 0.003, 0.006, 6), STEEL_DARK, M(0, 0.035, s * (bearingZ - 0.012)));
  }
  // cubos das rodas (alumínio, com escatel e parafusos de aperto) e flange na face da jante
  const rimHwR = TYRE_W[1] / 2 - 0.004;
  const faceR = tR + rimHwR - 0.022; // face da jante (do lado de fora)
  for (const s of [-1, 1]) {
    const z0 = s * (tR - 0.105);
    const z1 = s * faceR;
    ax.add(latheZ([[0.025, Math.min(z0, z1)], [0.036, Math.min(z0, z1)], [0.038, Math.min(z0, z1) + 0.004], [0.038, Math.max(z0, z1) - 0.004], [0.036, Math.max(z0, z1)], [0.025, Math.max(z0, z1)]], 24), MACH, undefined, { uv: 'polar' });
    ax.add(latheZ([[0.025, -0.004], [0.05, -0.004], [0.05, 0.004], [0.025, 0.004]], 24), MACH, M(0, 0, z1 - s * 0.004), { uv: 'polar' });
    for (const dz of [0.02, 0.06]) ax.add(new THREE.CylinderGeometry(0.0045, 0.0045, 0.012, 8), STEEL_DARK, M(0, 0.04, z0 + s * dz));
  }
  const axleSpin = ax.build();

  // ---------------------------------------------------------------- volante, coluna e prato de direção (referencial do volante)
  const st = new KitBuilder(() => [0.12, 0, 0.5]);
  // volante (aro, punhos, prato, cubo, suporte e cabo) e a caixa do painel: dash/wheelModel.ts
  const wheel = buildSteeringWheel(st, colLen);
  // coluna de 20 mm até à chumaceira de baixo (a ponta de cima fica dentro do cubo do volante)
  st.add(rod(V3(-colLen, 0, 0), V3(-0.05, 0, 0), 0.01, 12), { c: '#c0c5cb', r: 0.25, m: 1, l: L.BRUSHED });
  // prato de direção (gira com a coluna), com os dois furos dos tirantes
  const basisInv = wheelBasis.clone().invert();
  const toSteer = (pk: THREE.Vector3) => pk.clone().sub(hub).applyMatrix4(basisInv);
  const plateBase = colBase.clone().addScaledVector(axis, 0.025);
  const hdir = V3(-axis.y, axis.x, 0).normalize(); // para baixo e para trás da coluna
  const holeK = 0.033;
  const holesK = [plateBase.clone().addScaledVector(hdir, holeK).add(V3(0, 0, -0.014)), plateBase.clone().addScaledVector(hdir, holeK).add(V3(0, 0, 0.014))];
  const plateHoles: [THREE.Vector3, THREE.Vector3] = [toSteer(holesK[0]), toSteer(holesK[1])];
  {
    // chapa perpendicular à coluna, em lóbulo para o lado dos furos
    const c0 = toSteer(plateBase);
    const pts: [number, number][] = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const lobe = Math.max(0, Math.cos(a)) ** 2;
      const r = 0.018 + (holeK + 0.008 - 0.018) * lobe;
      pts.push([Math.cos(a) * r, Math.sin(a) * (0.018 + 0.012 * lobe)]);
    }
    // eixo local da chapa: x = direção dos furos (no referencial do volante), y = z do kart
    const hd = hdir.clone().applyMatrix3(new THREE.Matrix3().setFromMatrix4(basisInv)).normalize();
    const zk = V3(0, 0, 1).applyMatrix3(new THREE.Matrix3().setFromMatrix4(basisInv)).normalize();
    const nx = V3(1, 0, 0);
    const basis = new THREE.Matrix4().makeBasis(hd, zk, nx).setPosition(c0.x - 0.003, c0.y, c0.z);
    st.add(plate(shape(pts), 0.006, 4), MACH, basis);
    for (const h of plateHoles) st.add(new THREE.CylinderGeometry(0.0045, 0.0045, 0.03, 8).rotateZ(Math.PI / 2), ZINC, M(h.x, h.y, h.z));
  }
  const steering = st.build();

  // ---------------------------------------------------------------- manga de eixo (esquerda, referencial do pivô)
  const sp = new KitBuilder(() => [0.3, 0.05, 0.5]);
  const spAx = kingpinAxis(-1);
  sp.add(new THREE.CylinderGeometry(0.0062, 0.0062, 0.16, 10), STEEL_DARK, alignY(V3(0, 0, 0), spAx));
  for (const k of [-0.078, 0.078]) sp.add(new THREE.CylinderGeometry(0.0085, 0.0085, 0.008, 6), ZINC, alignY(spAx.clone().multiplyScalar(k), spAx));
  sp.add(new THREE.CylinderGeometry(0.0135, 0.0135, 0.08, 16), { c: '#5d6166', r: 0.4, m: 0.9, l: L.CAST }, alignY(V3(0, 0, 0), spAx));
  const offset = tF - KINGPIN_Z;
  sp.add(rod(V3(0, 0, 0.0), V3(0, 0, -(offset + 0.045)), 0.0125, 14), { c: '#6a6e73', r: 0.32, m: 1, l: L.MACHINED });
  sp.add(hexZ(0.011, -(offset + 0.075), -(offset + 0.062)), ZINC);
  sp.add(latheZ([[0.0125, -0.02], [0.02, -0.02], [0.02, -0.005], [0.0125, -0.005]], 16), ANOD_BLUE);
  const armTip = V3(-0.095, -0.03, 0.03);
  sp.add(rb(0.11, 0.012, 0.024, 0.004), { c: '#5d6166', r: 0.4, m: 0.9, l: L.CAST }, alignY(armTip.clone().multiplyScalar(0.5), V3(armTip.x, armTip.y, armTip.z)).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2)));
  sp.add(new THREE.CylinderGeometry(0.004, 0.004, 0.035, 8), ZINC, M(armTip.x, armTip.y, armTip.z));
  sp.add(new THREE.CylinderGeometry(0.0065, 0.0065, 0.005, 6), ZINC, M(armTip.x, armTip.y - 0.016, armTip.z));
  const spindle = sp.build();

  // ---------------------------------------------------------------- tirante (ao longo de +Y)
  const pivotR = V3(xf, rF, KINGPIN_Z);
  const tipL = pivotL.clone().add(armTip);
  const tipR = pivotR.clone().add(V3(armTip.x, armTip.y, -armTip.z));
  const tieRodLength = (holesK[0].distanceTo(tipL) + holesK[1].distanceTo(tipR)) / 2;
  const tr = new KitBuilder(() => [0.25, 0, 0.4]);
  tr.add(rod(V3(0, 0.03, 0), V3(0, tieRodLength - 0.03, 0), 0.0042, 8), ZINC);
  for (const [y, dir] of [
    [0, 1],
    [tieRodLength, -1],
  ] as const) {
    tr.add(new THREE.TorusGeometry(0.0075, 0.0032, 6, 14).rotateX(Math.PI / 2), ZINC, M(0, y, 0));
    tr.add(rod(V3(0, y + dir * 0.008, 0), V3(0, y + dir * 0.03, 0), 0.0055, 8), ZINC);
    tr.add(new THREE.CylinderGeometry(0.0075, 0.0075, 0.006, 6), ZINC, M(0, y + dir * 0.034, 0));
    tr.add(new THREE.SphereGeometry(0.0045, 8, 6), STEEL_DARK, M(0, y, 0));
  }
  const tieRod = tr.build();

  // ---------------------------------------------------------------- pedais (referencial do pivô de cada um)
  const pedals = ([-1, 1] as const).map((s) => {
    const pivot = V3(0.675, 0.045, s * 0.11);
    const contact = V3(0.66, 0.15, s * 0.11);
    const pb = new KitBuilder(() => [0.3, 0, 0.6]);
    const d = contact.clone().sub(pivot);
    const dir = d.clone().normalize();
    // placa do pé (alumínio maquinado com estrias) inclinada a PEDAL_FACE da horizontal
    // (sobe para a frente): com o calcanhar no fundo, a planta do pé assenta na face
    // e `contact` (onde fica a bola do pé) está na face de cima da placa
    const f = V3(Math.cos(PEDAL_FACE), Math.sin(PEDAL_FACE), 0); // ao longo da placa
    const n = V3(-f.y, f.x, 0); // normal da face (para trás e para cima, para o pé)
    const foot = d.clone().addScaledVector(n, -0.003).addScaledVector(f, 0.012);
    const footM = new THREE.Matrix4().makeBasis(n, f, V3(0, 0, 1)).setPosition(foot);
    // braço: do pivô até às costas da placa
    const back = d.clone().addScaledVector(n, -0.006);
    const len = back.length();
    const armDir = back.clone().normalize();
    pb.add(rb(0.008, len, 0.016, 0.003), FRAME_BLACK, alignY(armDir.clone().multiplyScalar(len / 2), armDir));
    pb.add(new THREE.CylinderGeometry(0.009, 0.009, 0.034, 12).rotateX(Math.PI / 2), ZINC);
    pb.add(rb(0.006, 0.085, 0.07, 0.003), s < 0 ? MACH : ANOD_BLACK, footM);
    for (let i = 0; i < 5; i++) pb.add(rb(0.003, 0.004, 0.062, 0.001), RUBBER, footM.clone().multiply(new THREE.Matrix4().makeTranslation(0.004, -0.032 + i * 0.016, 0)));
    // mola de retorno
    pb.add(pipe(springPath(dir.clone().multiplyScalar(0.03).add(V3(0.004, 0, 0)), V3(-0.06, -0.012, 0), 0.0045, 8), 0.0011, 4, false), ZINC, undefined, { uv: 'keep' });
    if (s < 0) {
      // vareta do travão até à bomba
      const a = dir.clone().multiplyScalar(0.035);
      pb.add(rod(a, mc.clone().add(V3(0.036, 0, 0)).sub(pivot), 0.0035, 8), ZINC);
    }
    return { geo: pb.build(), pivot, contact };
  }) as [PedalGeometry, PedalGeometry];

  // ---------------------------------------------------------------- rodas
  return {
    chassis,
    bodywork,
    fastener,
    fasteners,
    engine,
    engineOrigin: EO,
    drive,
    clutch,
    driveCentre,
    chainLink,
    chain: { c1: new THREE.Vector2(EO.x, EO.y), r1: DRIVE_R, c2: new THREE.Vector2(xr, rR), r2: SPROCKET_R, z: CHAIN_Z },
    axleSpin,
    steering,
    wheelHub: hub,
    wheelBasis,
    wheelRadius: wheel.radius,
    wheelThickness: wheel.rimThickness,
    wheelGrips: wheel.grips,
    dash: wheel.dash,
    dashPivot: wheel.dashPivot,
    columnLength: colLen,
    plateHoles,
    tieRod,
    tieRodLength,
    spindle,
    armTip,
    pedals,
    tyreFront: tyreGeometry(rF + TYRE_GROW, TYRE_W[0]),
    tyreRear: tyreGeometry(rR + TYRE_GROW, TYRE_W[1]),
    rimFront: rimGeometry(TYRE_W[0], false),
    rimRear: rimGeometry(TYRE_W[1], true),
  };
}

/** posição/orientação do painel frontal (inclinado para trás, à frente das canelas) */
function panelMatrix(): THREE.Matrix4 {
  return new THREE.Matrix4().makeTranslation(0.5, 0.215, 0).multiply(new THREE.Matrix4().makeRotationZ(0.42)).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
}

// ---------------------------------------------------------------------------
// carenagem

/**
 * Meia secção (z ≥ 0) de uma carenagem moderna, de baixo ao centro até ao
 * canal de cima ao centro: fundo plano, lábio de spoiler em baixo, ilharga,
 * ombro redondo, crista da "bochecha" e a descida suave para o canal central.
 */
function bodySection(hw: number, bot: number, crest: number, chan: number, lip = 0.01): THREE.Vector3[] {
  const pts = [
    V3(0, bot, 0),
    V3(hw * 0.5, bot, 0),
    V3(hw - 0.035, bot + 0.002, 0),
    V3(hw + lip, bot + 0.022, 0),
    V3(hw - 0.004, bot + 0.05, 0),
    V3(hw - 0.012, crest - 0.05, 0),
    V3(hw - 0.04, crest - 0.008, 0),
    V3(hw * 0.74, crest + 0.004, 0),
    V3(hw * 0.5, (crest + chan) / 2 + 0.006, 0),
    V3(hw * 0.24, chan + 0.004, 0),
    V3(0, chan, 0),
  ];
  return smoothPath(pts, 60, 0.5);
}

/** anel fechado (simétrico em z) com n pontos espaçados pelo comprimento, em x */
function sectionRing(half: THREE.Vector3[], x: number, n: number): THREE.Vector3[] {
  // de cima ao centro → lado −z → fundo → lado +z → cima (sentido único em todos os anéis)
  const full = [...half.map((p) => V3(p.x, p.y, -p.x)).reverse(), ...half.slice(1).map((p) => V3(p.x, p.y, p.x))];
  // half guarda (z, y) em (x, y): troca para (x, y, z)
  const pts = full.map((p) => V3(x, p.y, p.z));
  pts.pop();
  const acc = [0];
  for (let i = 1; i <= pts.length; i++) acc.push(acc[i - 1] + pts[i % pts.length].distanceTo(pts[i - 1]));
  const L = acc[acc.length - 1];
  const out: THREE.Vector3[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const sk = (L * k) / n;
    while (j < acc.length - 2 && acc[j + 1] < sk) j++;
    const f = (sk - acc[j]) / (acc[j + 1] - acc[j] || 1);
    out.push(pts[j].clone().lerp(pts[(j + 1) % pts.length], f));
  }
  return out;
}

/**
 * Nariz CIK moderno: estreito atrás (junto ao painel), alarga-se até à frente
 * das rodas; bochechas levantadas dos lados, canal ao centro para os pés, lábio
 * de spoiler em baixo e a frente arredondada e inclinada. Muitos anéis e pontos
 * (normais suaves: sem facetas vistas do banco).
 */
function noseGeometry(): THREE.BufferGeometry {
  const rings: THREE.Vector3[][] = [];
  const N = 40;
  const P = 96;
  for (let k = 0; k <= N; k++) {
    const u = k / N;
    const t = Math.sin((u * Math.PI) / 2) ** 0.85; // anéis mais juntos na frente redonda
    const x = 0.72 + 0.33 * t;
    const front = t > 0.78 ? Math.sqrt(Math.max(0, 1 - ((t - 0.78) / 0.22) ** 2)) : 1;
    const back = t < 0.05 ? 0.8 + 0.2 * Math.sqrt(t / 0.05) : 1;
    const e = Math.max(0.05, front * back);
    const hw = (0.3 + 0.2 * smooth(0.0, 0.42, t)) * (0.62 + 0.38 * e);
    const bot = 0.045;
    const crest = bot + (0.165 - 0.05 * t) * (0.3 + 0.7 * e);
    const chan = bot + (0.1 - 0.025 * t) * (0.3 + 0.7 * e);
    const half = bodySection(hw, bot, crest, chan, 0.012 * e).map((p) => V3(p.x, p.y, 0));
    // a frente inclina para trás em cima (como um bico de spoiler)
    const ring = sectionRing(half, x, P);
    for (const q of ring) q.x -= 0.035 * smooth(0.6, 1, t) * ((q.y - bot) / 0.12);
    rings.push(ring);
  }
  return orientOutward(loft(rings, true, true));
}

/** pontão lateral: mais baixo e redondo à frente, alto e direito atrás */
function podGeometry(s: number): THREE.BufferGeometry {
  const rings: THREE.Vector3[][] = [];
  const N = 26;
  for (let k = 0; k <= N; k++) {
    const t = k / N; // 0 = atrás, 1 = frente
    const x = -0.24 + 0.68 * t;
    const front = t > 0.75 ? Math.sqrt(Math.max(0, 1 - ((t - 0.75) / 0.25) ** 2)) : 1;
    const back = t < 0.05 ? 0.75 + 0.25 * Math.sqrt(t / 0.05) : 1;
    const e = Math.max(0.12, front * back);
    const top = 0.275 - 0.08 * t;
    const bottom = 0.078;
    const b = ((top - bottom) / 2) * (0.3 + 0.7 * e);
    const a = 0.125 * (0.45 + 0.55 * e);
    rings.push(
      superRing(V3(x, bottom + b, s * 0.5), AXES.Z, AXES.Y, a, b, 4.5, 56, (cu, cv) => {
        // friso (linha de molde) a meia altura do lado de fora
        if (cu * s > 0.9 && Math.abs(cv) < 0.35) cu *= 1.012;
        return [cu, cv];
      }),
    );
  }
  return orientOutward(loft(rings, true, true));
}

/** para-choques traseiro: plástico a toda a largura, por trás das rodas */
function rearBumperGeometry(tR: number): THREE.BufferGeometry {
  const rings: THREE.Vector3[][] = [];
  const half = tR + 0.075;
  const N = 22;
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const z = -half + 2 * half * t;
    const e = Math.min(1, Math.sqrt(Math.max(0, 1 - ((Math.abs(z) - (half - 0.06)) / 0.06) ** 2)) + (Math.abs(z) < half - 0.06 ? 1 : 0));
    const ee = Math.max(0.15, e);
    const top = 0.225 + 0.03 * (1 - smooth(0.25, 0.5, Math.abs(z)));
    const bottom = 0.055;
    const b = ((top - bottom) / 2) * (0.4 + 0.6 * ee);
    rings.push(superRing(V3(-0.775, bottom + b, z), AXES.X, AXES.Y, 0.08 * (0.5 + 0.5 * ee), b, 5, 40));
  }
  return orientOutward(loft(rings, true, true));
}

/** painel frontal (no referencial da chapa: x à largura, y à altura, z = espessura) */
function frontPanelGeometry(): THREE.BufferGeometry {
  // contorno com cantos redondos (o plástico injetado não tem arestas vivas)
  const corners: [number, number, number][] = [
    [-0.1, 0, 0.02],
    [0.1, 0, 0.02],
    [0.172, 0.2, 0.03],
    [0.13, 0.252, 0.045],
    [-0.13, 0.252, 0.045],
    [-0.172, 0.2, 0.03],
  ];
  const s = new THREE.Shape();
  const n = corners.length;
  for (let i = 0; i < n; i++) {
    const [px, py] = corners[(i + n - 1) % n];
    const [cx, cy, r] = corners[i];
    const [nx, ny] = corners[(i + 1) % n];
    const d0 = Math.hypot(px - cx, py - cy);
    const d1 = Math.hypot(nx - cx, ny - cy);
    const ax = cx + ((px - cx) / d0) * r;
    const ay = cy + ((py - cy) / d0) * r;
    const bx = cx + ((nx - cx) / d1) * r;
    const by = cy + ((ny - cy) / d1) * r;
    if (i === 0) s.moveTo(ax, ay);
    else s.lineTo(ax, ay);
    s.quadraticCurveTo(cx, cy, bx, by);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, {
    depth: 0.004,
    curveSegments: 10,
    bevelEnabled: true,
    bevelThickness: 0.0025,
    bevelSize: 0.0025,
    bevelSegments: 3,
  });
  // curvada à volta do eixo vertical (convexa para a frente, +z da chapa) e uma ponta de "lábio" em cima
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    pos.setZ(i, pos.getZ(i) - 1.6 * x * x + 0.05 * smooth(0.2, 0.26, y) * (y - 0.2));
  }
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// banco, peças da transmissão

/** banco de fibra: casca em "U" com espessura ao longo do perfil (assento → costas) */
function seatGeometry(): THREE.BufferGeometry {
  const path = [V3(0.03, 0.075, 0), V3(-0.08, 0.04, 0), V3(-0.22, 0.045, 0), V3(-0.31, 0.15, 0), V3(-0.37, 0.33, 0), V3(-0.41, 0.53, 0)];
  const curve = new THREE.CatmullRomCurve3(path);
  const N = 14;
  const M2 = 8;
  const rings: THREE.Vector3[][] = [];
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const p = curve.getPointAt(t);
    const tg = curve.getTangentAt(t);
    const n = V3(tg.y, -tg.x, 0).normalize();
    if (n.y < -0.2 || (n.x < 0 && n.y < 0.5)) n.negate();
    const W = 0.2 - 0.015 * t;
    const D = 0.11 + 0.05 * smooth(0.3, 0.8, t);
    const outer: THREE.Vector3[] = [];
    const inner: THREE.Vector3[] = [];
    for (let i = 0; i <= M2 * 2; i++) {
      const u = -1 + i / M2;
      const h = D * Math.pow(Math.abs(u), 2.6);
      outer.push(p.clone().addScaledVector(AXES.Z, W * u).addScaledVector(n, h));
      inner.push(p.clone().addScaledVector(AXES.Z, (W - 0.009) * u).addScaledVector(n, h + 0.009));
    }
    rings.push([...outer, ...inner.reverse()]);
  }
  return orientOutward(loft(rings, true, true));
}

/** roda dentada: dentes com perfil arredondado no raio primitivo, eixo Z, centrada em z */
function sprocketGeometry(teeth: number, pitchR: number, rollerR: number, thick: number, holes: THREE.Path[]): THREE.BufferGeometry {
  const pts: [number, number][] = [];
  const per = teeth > 40 ? 4 : 8;
  const tipR = pitchR + rollerR * 0.9;
  const rootR = pitchR - rollerR * 1.05;
  for (let i = 0; i < teeth; i++) {
    for (let k = 0; k < per; k++) {
      const f = k / per;
      const a = ((i + f) / teeth) * Math.PI * 2;
      // vão do rolo (côncavo) a meio do passo, dente entre vãos
      const g = Math.cos(f * Math.PI * 2); // 1 no dente, −1 no vão
      const r = rootR + (tipR - rootR) * Math.pow(Math.max(0, (g + 1) / 2), 0.6);
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
  }
  return plate(shape(pts, holes), thick, 2).translate(0, 0, -thick / 2);
}

/** disco de travão ventilado: duas pistas com aletas entre elas, furado (eixo Z) */
function brakeDiscGeometry(): THREE.BufferGeometry {
  const b = new KitBuilder();
  const ro = 0.09;
  const ri = 0.058;
  for (const z of [-0.0055, 0.0055]) {
    const s = new THREE.Shape();
    s.absarc(0, 0, ro, 0, Math.PI * 2, false);
    s.holes.push(polyHole(0, 0, ri, 24));
    // os furos só se modelam na pista de fora (a de dentro fica escondida pelo cubo e pela pinça)
    if (z < 0) for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + (i % 2 ? 0.09 : 0);
      const r = i % 2 ? 0.068 : 0.08;
      s.holes.push(polyHole(Math.cos(a) * r, Math.sin(a) * r, 0.0032, 5));
    }
    b.add(plate(s, 0.0045, 16).translate(0, 0, z - 0.00225), DISC, undefined, { uv: 'polar' });
  }
  // aletas (curvas) entre as pistas
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const m = new THREE.Matrix4().makeRotationZ(a).multiply(new THREE.Matrix4().makeTranslation((ro + ri) / 2, 0, 0)).multiply(new THREE.Matrix4().makeRotationZ(0.35));
    b.add(new THREE.BoxGeometry(ro - ri - 0.004, 0.003, 0.0066), DISC, m);
  }
  // braços do sino até ao porta-disco
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const m = new THREE.Matrix4().makeRotationZ(a).multiply(new THREE.Matrix4().makeTranslation(0.054, 0, 0));
    b.add(rb(0.014, 0.012, 0.006, 0.002), DISC, m);
  }
  return b.build();
}

/** setor de coroa circular (chapa) no plano XY, de a0 a a1 */
function sectorPlate(r0: number, r1: number, a0: number, a1: number, depth: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.absarc(0, 0, r1, a0, a1, false);
  s.absarc(0, 0, r0, a1, a0, true);
  s.closePath();
  return plate(s, depth, 10).translate(0, 0, -depth / 2);
}

/** faixa cilíndrica (raio r, de z0 a z1) entre os ângulos a0 e a1, com as duas faces */
function arcBand(r: number, z0: number, z1: number, a0: number, a1: number, seg = 28, thick = 0.003): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (const [rr, sgn] of [
    [r, 1],
    [r - thick, -1],
  ] as const) {
    const base = pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const a = a0 + ((a1 - a0) * i) / seg;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pos.push(c * rr, s * rr, z0, c * rr, s * rr, z1);
      nor.push(c * sgn, s * sgn, 0, c * sgn, s * sgn, 0);
    }
    for (let i = 0; i < seg; i++) {
      const a = base + i * 2;
      if (sgn > 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** mola helicoidal entre a e b (pontos da hélice), raio r, n espiras */
function springPath(a: THREE.Vector3, b: THREE.Vector3, r: number, turns: number): THREE.Vector3[] {
  const d = b.clone().sub(a);
  const len = d.length();
  const t = d.clone().normalize();
  const n = Math.abs(t.y) < 0.9 ? V3(0, 1, 0) : V3(1, 0, 0);
  n.addScaledVector(t, -n.dot(t)).normalize();
  const bn = new THREE.Vector3().crossVectors(t, n);
  const pts: THREE.Vector3[] = [];
  const N = turns * 5;
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    const ang = f * turns * Math.PI * 2;
    pts.push(a.clone().addScaledVector(t, f * len).addScaledVector(n, Math.cos(ang) * r).addScaledVector(bn, Math.sin(ang) * r));
  }
  return pts;
}

// ---------------------------------------------------------------------------
// rodas

/**
 * Pneu slick (referencial da roda esquerda: face de fora em −Z). Perfil em três
 * troços com o mesmo número de pontos em todos os pneus (o v da textura bate
 * com TYRE_V): flanco de fora, piso e flanco de dentro; u à volta.
 */
function tyreGeometry(R: number, W: number): THREE.BufferGeometry {
  const hw = W / 2;
  const hb = hw - 0.006; // talão (largura da jante)
  const side = (sgn: number): THREE.Vector3[] =>
    smoothPath(
      [
        V3(RIM_R + 0.003, 0, sgn * hb),
        V3(RIM_R + 0.011, 0, sgn * (hb + 0.004)),
        V3((RIM_R + R) / 2, 0, sgn * (hw + 0.004)),
        V3(R - 0.017, 0, sgn * (hw + 0.001)),
        V3(R - 0.007, 0, sgn * (hw - 0.008)),
        V3(R - 0.0015, 0, sgn * (hw - 0.02)),
        V3(R, 0, sgn * (hw - 0.032)),
      ],
      40,
    );
  const resample = (pts: THREE.Vector3[], n: number): [number, number][] => {
    const acc = [0];
    for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const L = acc[acc.length - 1];
    const out: [number, number][] = [];
    let j = 0;
    for (let k = 0; k <= n; k++) {
      const s = (L * k) / n;
      while (j < acc.length - 2 && acc[j + 1] < s) j++;
      const f = (s - acc[j]) / (acc[j + 1] - acc[j] || 1);
      const p = pts[j].clone().lerp(pts[j + 1], f);
      out.push([p.x, p.z]);
    }
    return out;
  };
  const outer = resample(side(-1), 6);
  const inner = resample(side(1).reverse(), 6);
  const tread: [number, number][] = [];
  for (let k = 0; k <= 8; k++) {
    const z = -(hw - 0.032) + ((2 * (hw - 0.032)) * k) / 8;
    tread.push([R - 0.0012 * (z / hw) ** 2, z]);
  }
  const prof = [...outer, ...tread.slice(1), ...inner.slice(1)];
  // 72 lados: o pneu da frente ocupa um canto do ecrã na câmara de bordo (sem facetas no perfil nem no achatamento do contacto)
  const g = latheZFull(prof, 72);
  // latheZ roda o perfil: o v da LatheGeometry vai de 0 (talão de fora) a 1 (talão de dentro)
  const b = new KitBuilder();
  void TYRE_V;
  b.add(g, RUBBER, undefined, { uv: 'keep' });
  const out = b.build();
  return out;
}

/** jante de 5" (alumínio fundido): tambor, abas, face com braços, cubo, pernos e válvula */
function rimGeometry(W: number, rear: boolean): THREE.BufferGeometry {
  const rimFx: FxFn = (q) => {
    const r = Math.hypot(q.x, q.y);
    const lip = r > RIM_R + 0.002 ? 1 : 0;
    return [0.3 + 0.35 * smooth(-0.02, 0.05, q.z), 0.55 * lip, 0.45 + 0.4 * lip];
  };
  const b = new KitBuilder(rimFx);
  const hw = W / 2 - 0.004;
  const RIM: Look = { c: '#c4c7cb', r: 0.36, m: 0.9, l: L.CAST, wear: 0.6 };
  b.add(
    latheZ(
      [
        [RIM_R + 0.0095, -hw],
        [RIM_R + 0.0045, -hw + 0.004],
        [RIM_R, -hw + 0.012],
        [RIM_R - 0.004, -hw + 0.02],
        [RIM_R - 0.004, hw - 0.02],
        [RIM_R, hw - 0.012],
        [RIM_R + 0.0045, hw - 0.004],
        [RIM_R + 0.0095, hw],
        [RIM_R + 0.006, hw + 0.002],
        [RIM_R - 0.008, hw - 0.006],
        [RIM_R - 0.008, -hw + 0.006],
        [RIM_R + 0.006, -hw - 0.002],
        [RIM_R + 0.0095, -hw],
      ],
      56,
    ),
    RIM,
  );
  // face (do lado de fora): disco com 5 braços (furos em "gota")
  const faceZ = -hw + 0.022;
  const s = new THREE.Shape();
  s.absarc(0, 0, RIM_R - 0.006, 0, Math.PI * 2, false);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const p = new THREE.Path();
    const r0 = 0.028;
    const r1 = RIM_R - 0.014;
    const w = 0.28;
    p.absarc(0, 0, r1, a + w, a - w, true);
    p.absarc(Math.cos(a) * r0, Math.sin(a) * r0, 0.008, a - Math.PI / 2, a - (3 * Math.PI) / 2, true);
    p.closePath();
    s.holes.push(p);
  }
  s.holes.push(hole(0, 0, rear ? 0.026 : 0.014));
  b.add(plate(s, 0.008, 12), RIM, M(0, 0, faceZ - 0.004));
  // cubo da frente (alumínio maquinado, gira com a roda na ponta de eixo)
  if (!rear) b.add(latheZ([[0.0128, faceZ - 0.006], [0.024, faceZ - 0.006], [0.026, faceZ], [0.026, hw - 0.01], [0.022, hw], [0.0128, hw]], 24), MACH, undefined, { uv: 'polar' });
  // 3 pernos com porcas
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const x = Math.cos(a) * 0.034;
    const y = Math.sin(a) * 0.034;
    b.add(hexZ(0.0055, faceZ - 0.011, faceZ - 0.004), ZINC, M(x, y, 0));
    b.add(new THREE.CylinderGeometry(0.0035, 0.0035, 0.006, 8).rotateX(Math.PI / 2), ZINC, M(x, y, faceZ - 0.013));
  }
  // válvula (borracha com tampa)
  const va = 0.3 + Math.PI / 5;
  const vr = RIM_R - 0.012;
  b.add(new THREE.CylinderGeometry(0.0035, 0.0042, 0.016, 10).rotateX(Math.PI / 2), RUBBER, M(Math.cos(va) * vr, Math.sin(va) * vr, faceZ - 0.01));
  b.add(new THREE.CylinderGeometry(0.0038, 0.0038, 0.006, 10).rotateX(Math.PI / 2), BRASS, M(Math.cos(va) * vr, Math.sin(va) * vr, faceZ - 0.021));
  return b.build();
}
