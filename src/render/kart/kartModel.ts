import * as THREE from 'three';
import type { KartParams } from '../../physics/kart';
import { M, PartBuilder, hexZ, hole, latheZ, plate, rbox, shape } from '../car/parts';
import { AXES, V3, bentTube, loft, orientOutward, superRing, sweep, tube } from './shapes';

/**
 * Modelo procedimental de um kart 125 cc de competição (genérico, não é réplica
 * de nenhum chassis comercial), gerado por código à escala real:
 *
 * - chassis de tubo de aço de 32 mm (longarinas, travessas, suportes das
 *   mangas em "C", barras laterais e para-choques), bandeja do chão, coluna de
 *   direção com suporte, pedais, tirantes, depósito de combustível e banco de
 *   fibra (casca em "U" ao longo do perfil do banco)
 * - carenagem em plástico (cor do jogador): nariz largo, pontões laterais,
 *   painel frontal e para-choques traseiro, com as placas do número
 * - motor 2T de 125 cc do lado direito (cárter, cilindro e cabeça com
 *   refrigeração a água, embraiagem, carburador, caixa de ar, radiador à
 *   esquerda com as mangueiras), escape com câmara de expansão e silenciador
 * - eixo traseiro de 50 mm com chumaceiras, disco de travão com pinça,
 *   corrente e coroa
 * - rodas slick em jantes de 5": à frente 10×4,5", atrás 11×7,1"
 *
 * Coordenadas do kart (m): +X frente, +Y cima, +Z direita (a esquerda da
 * física é −Z), chão em y = 0, origem por baixo do CG (os eixos estão em
 * x = cgToFront e x = −cgToRear, como na física). As rodas são modeladas no
 * referencial da roda esquerda (eixo em Z, face de fora para −Z).
 */

type Finish = [string, number, number];
const FRAME: Finish = ['#b7bcc3', 0.26, 0.92];
const FRAME_DARK: Finish = ['#4d5259', 0.38, 0.85];
const ALU: Finish = ['#c8cdd3', 0.28, 0.95];
const CAST: Finish = ['#9ea2a8', 0.5, 0.75];
const ENGINE_DARK: Finish = ['#2a2c30', 0.45, 0.5];
const BLACK: Finish = ['#141516', 0.55, 0];
const GLOSS_BLACK: Finish = ['#0e0f11', 0.25, 0.1];
const RUBBER: Finish = ['#121212', 0.82, 0];
const HOSE: Finish = ['#161616', 0.6, 0];
const EXHAUST: Finish = ['#8a7f73', 0.36, 0.85];
const SILENCER: Finish = ['#c5c9ce', 0.3, 0.9];
const CHAIN: Finish = ['#3a3a3a', 0.45, 1];
const SPROCKET: Finish = ['#b5302a', 0.3, 0.85];
const DISC: Finish = ['#8b9096', 0.34, 1];
const CALIPER: Finish = ['#c79a35', 0.3, 0.9];
const TANK: Finish = ['#d9d4c3', 0.35, 0];
const RAD_CORE: Finish = ['#2b2e32', 0.65, 0.6];
const SPARK: Finish = ['#d2551c', 0.45, 0];
const RIM: Finish = ['#c3c7cd', 0.3, 0.92];
const SCREEN: Finish = ['#1d3442', 0.12, 0.1];
const WHITE: Finish = ['#ffffff', 0.5, 0];
/** carenagem: branco = cor do jogador (o material multiplica), escuro = friso */
const PAINT_DARK: Finish = ['#2a2a2c', 0.5, 0];

const add = (b: PartBuilder, g: THREE.BufferGeometry, f: Finish, m?: THREE.Matrix4) => b.add(g, f[0], f[1], f[2], m);

/** raio do tubo do chassis (32 mm) */
const TUBE_R = 0.016;
/** z dos pinos das mangas de eixo (as rodas da frente rodam à volta deles) */
export const KINGPIN_Z = 0.44;
/** jante de 5" */
const RIM_R = 0.0635;

export interface KartGeometry {
  /** chassis, motor, banco, coluna (cor/PBR por vértice) */
  parts: THREE.BufferGeometry;
  /** carenagem (cor do jogador × cor por vértice) */
  paint: THREE.BufferGeometry;
  /** placas do número (UV para a textura do número) */
  decals: THREE.BufferGeometry;
  /** volante, no referencial do volante (eixo da coluna em +X, "cima" do volante em +Y, +Z = esquerda do piloto) */
  wheel: THREE.BufferGeometry;
  /** centro do volante e base da orientação (no referencial do kart) */
  wheelHub: THREE.Vector3;
  wheelBasis: THREE.Matrix4;
  /** raio do aro do volante (m) */
  wheelRadius: number;
  /** pedais (ponto de apoio do pé): travão à esquerda, acelerador à direita */
  brakePedal: THREE.Vector3;
  throttlePedal: THREE.Vector3;
  /** peças que rodam com o eixo de trás (eixo, disco, coroa), no referencial do eixo */
  axleSpin: THREE.BufferGeometry;
  /** rodas (referencial da roda esquerda) */
  tyreFront: THREE.BufferGeometry;
  tyreRear: THREE.BufferGeometry;
  rimFront: THREE.BufferGeometry;
  rimRear: THREE.BufferGeometry;
  /** manga de eixo da esquerda, no referencial do pino (a roda está a −Z) */
  spindle: THREE.BufferGeometry;
}

export function buildKart(p: KartParams): KartGeometry {
  const xf = p.cgToFront;
  const xr = -p.cgToRear;
  const tF = p.trackFront / 2;
  const tR = p.trackRear / 2;
  const rF = p.wheelRadiusFront;
  const rR = p.wheelRadiusRear;
  const parts = new PartBuilder();
  const paint = new PartBuilder();

  // ---------------------------------------------------------------- chassis
  const y0 = 0.046; // centro dos tubos de baixo (28 mm do chão)
  for (const s of [-1, 1]) {
    // longarina principal: da frente (para-choques) até à travessa de trás
    add(parts, bentTube([V3(0.82, 0.075, s * 0.15), V3(0.64, y0, s * 0.2), V3(0.36, y0, s * 0.27), V3(-0.3, y0, s * 0.3), V3(-0.6, 0.05, s * 0.26), V3(-0.6, 0.05, 0)], TUBE_R, 0.08), FRAME);
    // suporte em "C" do pino da manga
    add(parts, bentTube([V3(xf - 0.03, y0, s * 0.3), V3(xf, 0.06, s * (KINGPIN_Z - 0.03)), V3(xf, 0.17, s * (KINGPIN_Z - 0.03))], TUBE_R * 0.9, 0.03), FRAME);
    for (const y of [0.068, 0.172]) add(parts, rbox(0.045, 0.014, 0.05, 0.004), FRAME_DARK, M(xf, y, s * KINGPIN_Z));
    // diagonal do suporte da manga para a longarina
    add(parts, tube(V3(xf - 0.01, 0.15, s * (KINGPIN_Z - 0.04)), V3(0.3, y0 + 0.005, s * 0.28), TUBE_R * 0.75), FRAME);
    // barras laterais (os pontões assentam nelas)
    add(parts, bentTube([V3(0.38, y0, s * 0.27), V3(0.32, 0.085, s * 0.6), V3(-0.18, 0.085, s * 0.62), V3(-0.25, y0, s * 0.3)], TUBE_R * 0.85, 0.07), FRAME);
    // suportes das chumaceiras do eixo de trás
    add(parts, bentTube([V3(-0.26, y0, s * 0.3), V3(xr + 0.02, y0 + 0.01, s * 0.47), V3(xr - 0.1, y0 + 0.01, s * 0.47)], TUBE_R * 0.85, 0.05), FRAME);
    add(parts, rbox(0.15, 0.14, 0.01, 0.006), FRAME_DARK, M(xr, 0.1, s * 0.47));
    add(parts, new THREE.CylinderGeometry(0.043, 0.043, 0.04, 20).rotateX(Math.PI / 2), CAST, M(xr, rR, s * 0.47));
    // para-choques de trás (tubos por baixo do plástico)
    add(parts, bentTube([V3(-0.58, 0.05, s * 0.22), V3(-0.74, 0.08, s * 0.25), V3(-0.74, 0.08, s * 0.7)], TUBE_R * 0.8, 0.05), FRAME);
    // escoras do banco
    add(parts, tube(V3(-0.12, y0, s * 0.29), V3(-0.29, 0.26, s * 0.2), 0.008, 8), FRAME_DARK);
    add(parts, tube(V3(-0.58, 0.06, s * 0.2), V3(-0.4, 0.42, s * 0.13), 0.008, 8), FRAME_DARK);
  }
  // travessas
  add(parts, bentTube([V3(xf, 0.17, -(KINGPIN_Z - 0.03)), V3(xf - 0.02, 0.07, -0.3), V3(xf - 0.02, 0.07, 0.3), V3(xf, 0.17, KINGPIN_Z - 0.03)], TUBE_R, 0.05), FRAME);
  for (const x of [0.06, -0.3]) add(parts, tube(V3(x, y0, -0.29), V3(x, y0, 0.29), TUBE_R), FRAME);
  add(parts, tube(V3(0.36, y0, 0.27), V3(-0.3, y0, -0.3), TUBE_R * 0.8), FRAME);
  // para-choques da frente: tubos de baixo e de cima (o nariz monta-se neles)
  add(parts, bentTube([V3(0.62, y0, -0.21), V3(0.88, 0.065, -0.2), V3(0.88, 0.065, 0.2), V3(0.62, y0, 0.21)], TUBE_R * 0.8, 0.06), FRAME);
  add(parts, bentTube([V3(0.68, 0.06, -0.15), V3(0.9, 0.15, -0.13), V3(0.9, 0.15, 0.13), V3(0.68, 0.06, 0.15)], TUBE_R * 0.7, 0.05), FRAME);
  // bandeja do chão
  add(parts, rbox(0.62, 0.005, 0.42, 0.002), ['#3b3e43', 0.55, 0.6], M(0.34, 0.03, 0));

  // ---------------------------------------------------------------- direção
  const colBase = V3(0.56, 0.1, 0);
  const hub = V3(0.13, 0.45, 0);
  const axis = hub.clone().sub(colBase).normalize(); // aponta para o piloto
  const wheelUp = V3(-axis.y, axis.x, 0).multiplyScalar(-1); // perpendicular, para a frente e para cima
  if (wheelUp.y < 0) wheelUp.negate();
  const wheelLeft = new THREE.Vector3().crossVectors(axis, wheelUp);
  const wheelBasis = new THREE.Matrix4().makeBasis(axis, wheelUp, wheelLeft);
  add(parts, tube(colBase, hub.clone().addScaledVector(axis, -0.035), 0.0095, 10), ALU);
  add(parts, rbox(0.05, 0.03, 0.06, 0.006), FRAME_DARK, M(colBase.x, colBase.y - 0.02, 0));
  // suporte da coluna (em "A") e casquilho
  const colMid = colBase.clone().lerp(hub, 0.55);
  for (const s of [-1, 1]) add(parts, tube(V3(0.44, y0, s * 0.19), colMid, 0.009, 8), FRAME);
  add(parts, new THREE.CylinderGeometry(0.02, 0.02, 0.05, 14).applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(AXES.Y, axis))), FRAME_DARK, M(colMid.x, colMid.y, 0));
  // tirantes de direção (da base da coluna aos braços das mangas)
  for (const s of [-1, 1]) {
    add(parts, tube(V3(colBase.x - 0.01, 0.075, s * 0.03), V3(xf - 0.1, 0.1, s * (KINGPIN_Z - 0.05)), 0.006, 8), ALU);
    add(parts, new THREE.SphereGeometry(0.01, 8, 6), FRAME_DARK, M(xf - 0.1, 0.1, s * (KINGPIN_Z - 0.05)));
  }
  // pedais: travão à esquerda, acelerador à direita
  for (const s of [-1, 1]) {
    add(parts, rbox(0.012, 0.15, 0.06, 0.004), ALU, M(0.69, 0.11, s * 0.11, 0, 0, -0.35));
    add(parts, tube(V3(0.72, 0.035, s * 0.11), V3(0.66, 0.04, s * 0.11), 0.008, 8), FRAME_DARK);
  }
  // depósito entre as pernas, por baixo da coluna
  add(parts, rbox(0.24, 0.12, 0.17, 0.035, 2), TANK, M(0.4, 0.105, 0));
  add(parts, new THREE.CylinderGeometry(0.022, 0.022, 0.02, 14), BLACK, M(0.43, 0.175, 0));
  // painel frontal: suportes
  for (const s of [-1, 1]) add(parts, tube(V3(0.6, y0, s * 0.12), V3(0.52, 0.3, s * 0.1), 0.007, 8), FRAME_DARK);

  // ---------------------------------------------------------------- banco
  add(parts, seatGeometry(), GLOSS_BLACK);

  // ---------------------------------------------------------------- motor (lado direito)
  const ex = -0.25; // x do cárter
  add(parts, rbox(0.18, 0.02, 0.13, 0.004), ALU, M(ex, 0.065, 0.35));
  add(parts, rbox(0.18, 0.13, 0.13, 0.03, 2), CAST, M(ex, 0.135, 0.37));
  // cilindro e cabeça (refrigeração a água)
  add(parts, rbox(0.11, 0.13, 0.11, 0.02, 2), CAST, M(ex + 0.01, 0.255, 0.37, 0, 0, -0.12));
  add(parts, rbox(0.12, 0.045, 0.12, 0.015, 2), ENGINE_DARK, M(ex + 0.025, 0.335, 0.37, 0, 0, -0.12));
  add(parts, new THREE.CylinderGeometry(0.012, 0.012, 0.05, 10), SPARK, M(ex + 0.03, 0.375, 0.37, 0, 0, -0.12));
  add(parts, tube(V3(ex + 0.03, 0.4, 0.37), V3(ex - 0.1, 0.33, 0.44), 0.004, 6), BLACK);
  // embraiagem (tambor) do lado de dentro, com o carreto
  add(parts, new THREE.CylinderGeometry(0.058, 0.058, 0.04, 22).rotateX(Math.PI / 2), ENGINE_DARK, M(ex, 0.11, 0.285));
  add(parts, new THREE.CylinderGeometry(0.03, 0.03, 0.01, 14).rotateX(Math.PI / 2), CHAIN, M(ex, 0.11, 0.258));
  // carburador e tubo de admissão até à caixa de ar
  add(parts, rbox(0.06, 0.05, 0.05, 0.01), ALU, M(ex + 0.02, 0.2, 0.29));
  add(parts, sweep([V3(ex + 0.02, 0.2, 0.27), V3(ex - 0.05, 0.24, 0.18), V3(-0.47, 0.27, 0.12)], 0.022, 12, 10), BLACK);
  // caixa de ar atrás do banco
  add(parts, new THREE.CylinderGeometry(0.068, 0.068, 0.3, 22).rotateX(Math.PI / 2), BLACK, M(-0.53, 0.27, 0.04));
  add(parts, new THREE.CylinderGeometry(0.07, 0.07, 0.012, 22).rotateX(Math.PI / 2), FRAME_DARK, M(-0.53, 0.27, 0.19));
  add(parts, new THREE.CylinderGeometry(0.07, 0.07, 0.012, 22).rotateX(Math.PI / 2), FRAME_DARK, M(-0.53, 0.27, -0.11));
  // radiador à esquerda do banco, com as mangueiras por trás do banco
  add(parts, rbox(0.24, 0.2, 0.035, 0.008), RAD_CORE, M(-0.13, 0.38, -0.42, 0, 0, 0.1));
  add(parts, rbox(0.26, 0.22, 0.02, 0.006), FRAME_DARK, M(-0.13, 0.38, -0.445, 0, 0, 0.1));
  for (let i = 0; i < 9; i++) add(parts, rbox(0.004, 0.19, 0.004, 0.001), BLACK, M(-0.23 + i * 0.025, 0.38, -0.4, 0, 0, 0.1));
  for (const s of [-1, 1]) add(parts, tube(V3(-0.2 + s * 0.06, 0.27, -0.42), V3(-0.22 + s * 0.06, y0, -0.3), 0.007, 8), FRAME_DARK);
  add(parts, sweep([V3(ex + 0.03, 0.34, 0.33), V3(-0.43, 0.38, 0.18), V3(-0.45, 0.4, -0.18), V3(-0.24, 0.46, -0.42)], 0.013, 22, 8), HOSE);
  add(parts, sweep([V3(ex - 0.04, 0.12, 0.31), V3(-0.46, 0.2, 0.14), V3(-0.47, 0.22, -0.2), V3(-0.22, 0.3, -0.42)], 0.013, 22, 8), HOSE);
  // escape: coletor, câmara de expansão e silenciador (para trás, por cima do para-choques)
  const pipe = [V3(ex + 0.07, 0.235, 0.42), V3(ex + 0.13, 0.27, 0.5), V3(ex + 0.08, 0.31, 0.57), V3(-0.38, 0.33, 0.58), V3(-0.55, 0.33, 0.54), V3(-0.66, 0.325, 0.49)];
  add(parts, sweep(pipe, (t) => 0.02 + 0.033 * Math.sin(Math.min(1, t * 1.15) * Math.PI) ** 0.8, 40, 14), EXHAUST);
  add(parts, tube(V3(-0.64, 0.325, 0.49), V3(-0.88, 0.325, 0.45), 0.048, 20), SILENCER);
  add(parts, new THREE.CylinderGeometry(0.015, 0.015, 0.03, 10).rotateZ(Math.PI / 2), BLACK, M(-0.895, 0.325, 0.447));
  add(parts, tube(V3(-0.7, 0.3, 0.47), V3(-0.72, 0.08, 0.5), 0.005, 6), FRAME_DARK);
  // corrente entre o carreto do motor e a coroa
  add(parts, chainGeometry(V3(ex, 0.11, 0.258), 0.03, V3(xr, rR, 0.258), 0.1), CHAIN);
  // pinça do travão (fixa ao chassis), à frente e em cima do disco
  add(parts, rbox(0.06, 0.045, 0.05, 0.01), CALIPER, M(xr + 0.07, rR + 0.06, -0.13, 0, 0, 0.7));
  add(parts, tube(V3(xr + 0.09, rR + 0.09, -0.13), V3(0.1, 0.06, -0.24), 0.004, 6), BLACK);

  // ---------------------------------------------------------------- carenagem (cor do jogador)
  add(paint, noseGeometry(), WHITE);
  add(paint, rbox(0.3, 0.014, 0.9, 0.006), PAINT_DARK, M(0.88, 0.052, 0));
  for (const s of [-1, 1]) {
    add(paint, podGeometry(s), WHITE);
    // friso escuro em baixo do pontão
    add(paint, rbox(0.64, 0.012, 0.25, 0.005), PAINT_DARK, M(0.1, 0.072, s * 0.5));
  }
  add(paint, rearBumperGeometry(tR), WHITE);
  add(paint, rbox(0.17, 0.012, 1.48, 0.005), PAINT_DARK, M(-0.77, 0.058, 0));
  const panel = frontPanelGeometry();
  add(paint, panel, WHITE);

  // ---------------------------------------------------------------- placas do número
  const decals = decalGeometry();

  // ---------------------------------------------------------------- volante
  const wheel = steeringWheelGeometry();

  // ---------------------------------------------------------------- eixo de trás (roda com as rodas)
  const axle = new PartBuilder();
  add(axle, new THREE.CylinderGeometry(0.025, 0.025, 2 * tR - 0.05, 18).rotateX(Math.PI / 2), ALU);
  add(axle, brakeDiscGeometry(), DISC, M(0, 0, -0.13));
  add(axle, new THREE.CylinderGeometry(0.04, 0.04, 0.03, 18).rotateX(Math.PI / 2), FRAME_DARK, M(0, 0, -0.13));
  add(axle, sprocketGeometry(), SPROCKET, M(0, 0, 0.258));
  add(axle, new THREE.CylinderGeometry(0.045, 0.045, 0.03, 18).rotateX(Math.PI / 2), FRAME_DARK, M(0, 0, 0.258));
  // cubos das rodas
  for (const s of [-1, 1]) add(axle, new THREE.CylinderGeometry(0.042, 0.042, 0.09, 18).rotateX(Math.PI / 2), CAST, M(0, 0, s * (tR - 0.06)));

  return {
    parts: parts.build(),
    paint: paint.build(),
    decals,
    wheel,
    wheelHub: hub,
    wheelBasis,
    wheelRadius: STEERING_R,
    brakePedal: V3(0.66, 0.15, -0.11),
    throttlePedal: V3(0.66, 0.15, 0.11),
    axleSpin: axle.build(),
    tyreFront: tyreGeometry(rF, 0.125),
    tyreRear: tyreGeometry(rR, 0.185),
    rimFront: rimGeometry(0.125, false),
    rimRear: rimGeometry(0.185, true),
    spindle: spindleGeometry(tF - KINGPIN_Z),
  };
}

// ---------------------------------------------------------------------------
// carenagem

/** nariz: largo e baixo, com as "bochechas" levantadas à frente das rodas */
function noseGeometry(): THREE.BufferGeometry {
  const rings: THREE.Vector3[][] = [];
  const N = 14;
  for (let k = 0; k <= N; k++) {
    const t = k / N; // 0 = atrás (junto ao piloto), 1 = frente
    const x = 0.74 + 0.29 * t;
    const round = t > 0.82 ? Math.sqrt(Math.max(0, 1 - ((t - 0.82) / 0.18) ** 2)) : t < 0.06 ? 0.7 + 0.3 * Math.sqrt(t / 0.06) : 1;
    const top = 0.215 - 0.08 * t;
    const bottom = 0.05;
    const a = (0.48 - 0.03 * t * t) * (0.55 + 0.45 * round);
    const b = ((top - bottom) / 2) * (0.35 + 0.65 * round);
    const yc = bottom + b;
    rings.push(
      superRing(V3(x, yc, 0), AXES.Z, AXES.Y, a, b, 5, 40, (cu, cv) => {
        // em cima: cava ao centro (para os pés) e bochechas dos lados
        if (cv > 0) cv *= 0.8 + 0.55 * smooth(0.25, 0.75, Math.abs(cu));
        return [cu, cv];
      }),
    );
  }
  return orientOutward(loft(rings, true, true));
}

/** pontão lateral: mais baixo e redondo à frente, alto e direito atrás */
function podGeometry(s: number): THREE.BufferGeometry {
  const rings: THREE.Vector3[][] = [];
  const N = 16;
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
    rings.push(superRing(V3(x, bottom + b, s * 0.5), AXES.Z, AXES.Y, a, b, 4.5, 32));
  }
  return orientOutward(loft(rings, true, true));
}

/** para-choques traseiro: plástico a toda a largura, por trás das rodas */
function rearBumperGeometry(tR: number): THREE.BufferGeometry {
  const rings: THREE.Vector3[][] = [];
  const half = tR + 0.075;
  const N = 24;
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const z = -half + 2 * half * t;
    const e = Math.min(1, Math.sqrt(Math.max(0, 1 - ((Math.abs(z) - (half - 0.06)) / 0.06) ** 2)) + (Math.abs(z) < half - 0.06 ? 1 : 0));
    const ee = Math.max(0.15, e);
    // um pouco mais alto ao centro (onde fica o número)
    const top = 0.225 + 0.03 * (1 - smooth(0.25, 0.5, Math.abs(z)));
    const bottom = 0.055;
    const b = ((top - bottom) / 2) * (0.4 + 0.6 * ee);
    rings.push(superRing(V3(-0.775, bottom + b, z), AXES.X, AXES.Y, 0.08 * (0.5 + 0.5 * ee), b, 5, 28));
  }
  return orientOutward(loft(rings, true, true));
}

/** painel frontal: placa à frente das canelas, inclinada para trás */
function frontPanelGeometry(): THREE.BufferGeometry {
  const s = shape([
    [-0.1, 0],
    [0.1, 0],
    [0.17, 0.2],
    [0.165, 0.235],
    [0.13, 0.25],
    [-0.13, 0.25],
    [-0.165, 0.235],
    [-0.17, 0.2],
  ]);
  return plate(s, 0.007, 4).rotateY(Math.PI / 2).rotateZ(0.42).translate(0.5, 0.215, 0);
}

/** placas do número: painel frontal, ilhargas dos pontões e para-choques de trás */
function decalGeometry(): THREE.BufferGeometry {
  const geos: THREE.BufferGeometry[] = [];
  // painel frontal: à frente da face (normal +X, inclinada como o painel)
  geos.push(new THREE.PlaneGeometry(0.2, 0.15).rotateY(Math.PI / 2).translate(0.0075, 0.12, 0).rotateZ(0.42).translate(0.5, 0.215, 0));
  for (const s of [-1, 1]) {
    // ilharga do pontão, lida de fora (a esquerda vista de −Z)
    const g = new THREE.PlaneGeometry(0.15, 0.11);
    if (s < 0) g.rotateY(Math.PI);
    geos.push(g.translate(-0.08, 0.18, s * 0.628));
  }
  geos.push(new THREE.PlaneGeometry(0.17, 0.12).rotateY(-Math.PI / 2).translate(-0.857, 0.18, 0));
  for (const g of geos) {
    g.deleteAttribute('normal');
    g.computeVertexNormals();
  }
  const b = new PartBuilder(true);
  for (const g of geos) b.add(g);
  return b.build();
}

// ---------------------------------------------------------------------------
// banco, volante, motor

/** banco de fibra: casca em "U" com espessura ao longo do perfil (assento → costas) */
function seatGeometry(): THREE.BufferGeometry {
  const path = [V3(0.03, 0.075, 0), V3(-0.08, 0.04, 0), V3(-0.22, 0.045, 0), V3(-0.31, 0.15, 0), V3(-0.37, 0.33, 0), V3(-0.41, 0.53, 0)];
  const curve = new THREE.CatmullRomCurve3(path);
  const N = 22;
  const M2 = 12; // pontos de cada lado do "U"
  const rings: THREE.Vector3[][] = [];
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const p = curve.getPointAt(t);
    const tg = curve.getTangentAt(t);
    const n = V3(tg.y, -tg.x, 0).normalize(); // para dentro do banco (cima no assento, frente nas costas)
    if (n.y < -0.2 || (n.x < 0 && n.y < 0.5)) n.negate();
    const W = 0.2 - 0.015 * t;
    const D = 0.11 + 0.05 * smooth(0.3, 0.8, t);
    const ring: THREE.Vector3[] = [];
    const outer: THREE.Vector3[] = [];
    const inner: THREE.Vector3[] = [];
    for (let i = 0; i <= M2 * 2; i++) {
      const u = -1 + i / M2;
      const h = D * Math.pow(Math.abs(u), 2.6);
      outer.push(p.clone().addScaledVector(AXES.Z, W * u).addScaledVector(n, h));
      inner.push(p.clone().addScaledVector(AXES.Z, (W - 0.009) * u).addScaledVector(n, h + 0.009));
    }
    ring.push(...outer, ...inner.reverse());
    rings.push(ring);
  }
  return orientOutward(loft(rings, true, true));
}

/** volante de 3 braços com o mostrador (cronómetro/conta-rotações) ao centro */
const STEERING_R = 0.15;
function steeringWheelGeometry(): THREE.BufferGeometry {
  const b = new PartBuilder();
  const R = STEERING_R;
  // aro (com punhos mais grossos a "9 e 3")
  add(b, new THREE.TorusGeometry(R, 0.012, 10, 48).rotateY(Math.PI / 2), BLACK);
  for (const s of [-1, 1]) {
    const g = new THREE.TorusGeometry(R, 0.017, 10, 12, 1.1).rotateZ(-0.55).rotateY(Math.PI / 2);
    if (s < 0) g.rotateX(Math.PI);
    add(b, g, RUBBER);
  }
  // braços e cubo
  for (const a of [Math.PI / 2 + 1.25, Math.PI / 2 - 1.25, -Math.PI / 2]) {
    const tip = V3(-0.012, Math.sin(a) * (R - 0.01), Math.cos(a) * (R - 0.01));
    add(b, tube(V3(-0.01, 0, 0), tip, 0.009, 8), ALU);
  }
  add(b, new THREE.CylinderGeometry(0.03, 0.035, 0.04, 16).rotateZ(Math.PI / 2), ALU, M(-0.025, 0, 0));
  // mostrador (por cima do cubo, virado para o piloto)
  add(b, rbox(0.022, 0.07, 0.11, 0.006), GLOSS_BLACK, M(0.012, 0.035, 0));
  add(b, rbox(0.002, 0.045, 0.075, 0.001), SCREEN, M(0.024, 0.04, 0));
  return b.build();
}

/** corrente: contorno das duas rodas dentadas (tangentes exteriores), no plano XY a z */
function chainGeometry(c1: THREE.Vector3, r1: number, c2: THREE.Vector3, r2: number): THREE.BufferGeometry {
  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const L = Math.hypot(dx, dy);
  const phi = Math.atan2(dy, dx);
  const beta = Math.acos((r1 - r2) / L);
  const pts: THREE.Vector3[] = [];
  const arc = (c: THREE.Vector3, r: number, a0: number, a1: number, n: number) => {
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push(V3(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, c.z));
    }
  };
  arc(c1, r1 + 0.004, phi + beta, phi + 2 * Math.PI - beta, 8);
  arc(c2, r2 + 0.004, phi - beta, phi + beta, 24);
  // tubo fechado (anel) ao longo do contorno
  const rings: THREE.Vector3[][] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    const t = q.clone().sub(p).normalize();
    const out = V3(t.y, -t.x, 0);
    const ring: THREE.Vector3[] = [];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      ring.push(p.clone().addScaledVector(out, Math.cos(a) * 0.004).addScaledVector(AXES.Z, Math.sin(a) * 0.006));
    }
    rings.push(ring);
  }
  rings.push(rings[0]);
  return loft(rings, false, false);
}

/** disco de travão ventilado e furado (eixo em Z) */
function brakeDiscGeometry(): THREE.BufferGeometry {
  const holes: THREE.Path[] = [hole(0, 0, 0.042)];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const r = i % 2 ? 0.07 : 0.078;
    holes.push(hole(Math.cos(a) * r, Math.sin(a) * r, 0.0045));
  }
  const s = new THREE.Shape();
  s.absarc(0, 0, 0.095, 0, Math.PI * 2, false);
  s.holes.push(...holes);
  return plate(s, 0.012, 32).translate(0, 0, -0.006);
}

/** coroa de alumínio (dentes e furos de aligeiramento), eixo em Z */
function sprocketGeometry(): THREE.BufferGeometry {
  const teeth = 80;
  const pts: [number, number][] = [];
  for (let i = 0; i < teeth; i++) {
    for (const [f, r] of [
      [0, 0.096],
      [0.25, 0.1],
      [0.5, 0.1],
      [0.75, 0.096],
    ] as const) {
      const a = ((i + f) / teeth) * Math.PI * 2;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
  }
  const holes = [hole(0, 0, 0.026)];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    holes.push(hole(Math.cos(a) * 0.062, Math.sin(a) * 0.062, 0.017));
  }
  return plate(shape(pts, holes), 0.005, 8).translate(0, 0, -0.0025);
}

// ---------------------------------------------------------------------------
// rodas

/** pneu slick: carcaça de revolução com ombros redondos e flancos altos (jante de 5") */
function tyreGeometry(R: number, W: number): THREE.BufferGeometry {
  const hw = W / 2;
  const prof: [number, number][] = [
    [RIM_R + 0.002, -hw + 0.008],
    [RIM_R + 0.012, -hw + 0.001],
    [(RIM_R + R) / 2, -hw - 0.003],
    [R - 0.016, -hw + 0.002],
    [R - 0.006, -hw + 0.01],
    [R - 0.0015, -hw + 0.022],
    [R, -hw + 0.04],
    [R, hw - 0.04],
    [R - 0.0015, hw - 0.022],
    [R - 0.006, hw - 0.01],
    [R - 0.016, hw - 0.002],
    [(RIM_R + R) / 2, hw + 0.003],
    [RIM_R + 0.012, hw - 0.001],
    [RIM_R + 0.002, hw - 0.008],
  ];
  const b = new PartBuilder();
  add(b, latheZ(prof, 40), RUBBER);
  return b.build();
}

/** jante de 5": tambor, aba e face com furos de aligeiramento; atrás, com o cubo do eixo */
function rimGeometry(W: number, rear: boolean): THREE.BufferGeometry {
  const b = new PartBuilder();
  const hw = W / 2 - 0.004;
  add(b, latheZ([
    [RIM_R - 0.006, -hw],
    [RIM_R + 0.004, -hw - 0.002],
    [RIM_R + 0.005, -hw + 0.004],
    [RIM_R - 0.002, -hw + 0.008],
    [RIM_R - 0.002, hw - 0.008],
    [RIM_R + 0.005, hw - 0.004],
    [RIM_R + 0.004, hw + 0.002],
    [RIM_R - 0.006, hw],
  ], 32), RIM);
  // face (do lado de fora): disco com 6 furos ovais
  const holes: THREE.Path[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    holes.push(hole(Math.cos(a) * 0.036, Math.sin(a) * 0.036, 0.012));
  }
  const s = new THREE.Shape();
  s.absarc(0, 0, RIM_R - 0.004, 0, Math.PI * 2, false);
  s.holes.push(...holes, hole(0, 0, 0.012));
  add(b, plate(s, 0.006, 24), RIM, M(0, 0, -hw + 0.012));
  add(b, hexZ(0.02, -hw + 0.004, -hw + 0.02), rear ? FRAME_DARK : ALU);
  // porcas
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    add(b, hexZ(0.006, -hw + 0.002, -hw + 0.012), ALU, M(Math.cos(a) * 0.022, Math.sin(a) * 0.022, 0));
  }
  return b.build();
}

/** manga de eixo da esquerda: pino, corpo, ponta de eixo até à roda (a −Z) e braço de direção */
function spindleGeometry(offset: number): THREE.BufferGeometry {
  const b = new PartBuilder();
  add(b, new THREE.CylinderGeometry(0.008, 0.008, 0.15, 10), FRAME_DARK, M(0, -0.015, 0));
  add(b, rbox(0.035, 0.08, 0.035, 0.008), CAST, M(0, -0.01, -0.02));
  add(b, new THREE.CylinderGeometry(0.013, 0.015, offset + 0.02, 12).rotateX(Math.PI / 2), ALU, M(0, 0, -offset / 2 - 0.01));
  add(b, rbox(0.11, 0.012, 0.025, 0.005), CAST, M(-0.06, -0.03, 0.02, 0, 0.35, 0));
  return b.build();
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
