import * as THREE from 'three';
import { M, PartBuilder, rbox } from '../car/parts';
import { AXES, V3, loft, orientOutward, superRing, sweep } from './shapes';

/**
 * Piloto sentado no kart (fato, luvas, botas e capacete integral), em peças
 * que se mexem à parte:
 *  - pernas e bacia: fixas no chassis (pés nos pedais)
 *  - tronco e pescoço: inclinam-se à volta da bacia com a força lateral
 *  - cabeça (capacete): roda com a direção e inclina-se para dentro da curva
 *  - braços: braço e antebraço de comprimento fixo, com o cotovelo calculado
 *    a cada frame (cinemática inversa de dois segmentos) para as mãos ficarem
 *    no volante
 *
 * O fato e o capacete multiplicam a cor do jogador pela cor por vértice
 * (branco = cor do jogador; escuro = painéis, luvas, botas).
 * Coordenadas do kart (ver kartModel.ts): +X frente, +Y cima, +Z direita.
 */

type Finish = [string, number, number];
const SUIT: Finish = ['#ffffff', 0.82, 0];
const SUIT_DARK: Finish = ['#2a2c31', 0.8, 0];
const GLOVE: Finish = ['#1f2125', 0.7, 0];
const BOOT: Finish = ['#1a1b1e', 0.55, 0];
const VISOR: Finish = ['#07090c', 0.06, 0.4];
const STRIPE: Finish = ['#f3f3f1', 0.3, 0];
const HELMET_DARK: Finish = ['#141518', 0.4, 0.1];
const WHITE_F: Finish = ['#ffffff', 0.5, 0];
const add = (b: PartBuilder, g: THREE.BufferGeometry, f: Finish, m?: THREE.Matrix4) => b.add(g, f[0], f[1], f[2], m);

/** pivô do tronco (bacia, no assento) */
export const HIP_PIVOT = V3(-0.16, 0.13, 0);
/** comprimentos do braço e do antebraço (até ao centro da luva) */
export const UPPER_ARM = 0.28;
export const FOREARM = 0.29;
/** raio do capacete (casca) */
export const HELMET_R = 0.15;

export interface DriverGeometry {
  /** bacia, pernas e botas (referencial do kart) */
  legs: THREE.BufferGeometry;
  /** tronco e pescoço, no referencial do pivô da bacia */
  torso: THREE.BufferGeometry;
  /** ombros (referencial do pivô da bacia), esquerdo (−Z) e direito */
  shoulders: [THREE.Vector3, THREE.Vector3];
  /** casca do capacete e detalhes (viseira, risca, aileron), no referencial do pescoço */
  helmet: THREE.BufferGeometry;
  helmetDetails: THREE.BufferGeometry;
  /** pivô da cabeça (base do pescoço, referencial do kart) */
  neck: THREE.Vector3;
  /** braço e antebraço ao longo de +Y, de 0 ao comprimento */
  upperArm: THREE.BufferGeometry;
  forearm: THREE.BufferGeometry;
}

/** `helmetCentre`: centro do capacete no referencial do kart (a câmara de bordo fica lá dentro) */
export function buildDriver(helmetCentre: THREE.Vector3): DriverGeometry {
  const neck = helmetCentre.clone().add(V3(-0.01, -0.14, 0));

  // ---------------------------------------------------------------- pernas
  const legs = new PartBuilder();
  add(legs, new THREE.SphereGeometry(1, 20, 12), SUIT, M(-0.15, 0.125, 0, 0, 0, 0, 0.15, 0.085, 0.165));
  for (const s of [-1, 1]) {
    const hip = V3(-0.12, 0.125, s * 0.095);
    const knee = V3(0.2, 0.29, s * 0.13);
    const ankle = V3(0.57, 0.12, s * 0.11);
    add(legs, sweep([hip, knee], (t) => 0.085 - 0.022 * t, 8, 14), SUIT);
    add(legs, new THREE.SphereGeometry(0.063, 14, 10), SUIT, M(knee.x, knee.y, knee.z));
    add(legs, sweep([knee, ankle], (t) => 0.058 - 0.016 * t, 8, 12), SUIT);
    // bota: biqueira para cima, no pedal
    add(legs, rbox(0.15, 0.07, 0.085, 0.03, 2), BOOT, M(0.62, 0.135, s * 0.11, 0, 0, 0.7));
    add(legs, new THREE.CylinderGeometry(0.045, 0.045, 0.05, 12).rotateZ(Math.PI / 2 - 0.45), BOOT, M(ankle.x, ankle.y, ankle.z));
  }

  // ---------------------------------------------------------------- tronco (referencial da bacia)
  const torso = new PartBuilder();
  const spine = [V3(-0.15, 0.13, 0), V3(-0.205, 0.28, 0), V3(-0.25, 0.43, 0), V3(-0.28, 0.56, 0), V3(-0.29, 0.64, 0)];
  const curve = new THREE.CatmullRomCurve3(spine);
  const widths = [0.155, 0.152, 0.19, 0.215, 0.16];
  const depths = [0.1, 0.095, 0.12, 0.11, 0.075];
  const rings: THREE.Vector3[][] = [];
  const N = 16;
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const p = curve.getPointAt(t);
    const tg = curve.getTangentAt(t);
    const fwd = V3(tg.y, -tg.x, 0).normalize();
    if (fwd.x < 0) fwd.negate();
    const f = t * (widths.length - 1);
    const i = Math.min(widths.length - 2, Math.floor(f));
    const u = f - i;
    // topo arredondado (ombros)
    const top = t > 0.8 ? Math.sqrt(Math.max(0.08, 1 - ((t - 0.8) / 0.2) ** 2)) : 1;
    const w = (widths[i] + (widths[i + 1] - widths[i]) * u) * (0.5 + 0.5 * top);
    const d = (depths[i] + (depths[i + 1] - depths[i]) * u) * (0.6 + 0.4 * top);
    rings.push(superRing(p, AXES.Z, fwd, w, d, 2.6, 28));
  }
  add(torso, orientOutward(loft(rings, true, true)), SUIT);
  const shoulders: [THREE.Vector3, THREE.Vector3] = [V3(-0.28, 0.585, -0.19), V3(-0.28, 0.585, 0.19)];
  for (const sh of shoulders) add(torso, new THREE.SphereGeometry(0.07, 14, 10), SUIT, M(sh.x, sh.y, sh.z));
  // pescoço e gola
  add(torso, sweep([V3(-0.29, 0.6, 0), neck.clone().add(V3(0, 0.04, 0))], 0.052, 4, 14), SUIT);
  add(torso, new THREE.TorusGeometry(0.062, 0.02, 8, 20).rotateX(Math.PI / 2), SUIT_DARK, M(-0.29, 0.645, 0));
  const torsoGeo = torso.build();
  paintSuit(torsoGeo);
  torsoGeo.translate(-HIP_PIVOT.x, -HIP_PIVOT.y, -HIP_PIVOT.z);
  for (const sh of shoulders) sh.sub(HIP_PIVOT);

  // ---------------------------------------------------------------- capacete (referencial do pescoço)
  const c = helmetCentre.clone().sub(neck);
  const shell = new PartBuilder();
  add(shell, new THREE.SphereGeometry(HELMET_R, 32, 22), WHITE_F, M(c.x, c.y, c.z, 0, 0, 0, 1.05, 1, 0.95));
  // queixeira
  add(shell, rbox(0.1, 0.07, 0.2, 0.035, 2), WHITE_F, M(c.x + 0.085, c.y - 0.085, c.z, 0, 0, 0.35));
  const details = new PartBuilder();
  const seg = (r: number, phi0: number, dPhi: number, th0: number, dTh: number) =>
    new THREE.SphereGeometry(r, 32, 6, phi0, dPhi, th0, dTh).applyMatrix4(M(c.x, c.y, c.z, 0, 0, 0, 1.05, 1, 0.95));
  // viseira fumada, à frente (φ = π é +X)
  add(details, seg(HELMET_R + 0.003, Math.PI - 0.95, 1.9, 1.22, 0.5), VISOR);
  // risca à volta do capacete e aileron
  add(details, seg(HELMET_R + 0.0015, 0, Math.PI * 2, 0.88, 0.1), STRIPE);
  add(details, rbox(0.06, 0.018, 0.16, 0.008), HELMET_DARK, M(c.x - 0.13, c.y + 0.07, c.z, 0, 0, -0.5));
  // respiradouro da queixeira e rebordo do pescoço
  add(details, rbox(0.03, 0.03, 0.08, 0.01), HELMET_DARK, M(c.x + 0.125, c.y - 0.075, c.z, 0, 0, 0.35));
  add(details, new THREE.TorusGeometry(0.095, 0.014, 8, 24).rotateX(Math.PI / 2), HELMET_DARK, M(c.x - 0.005, c.y - 0.125, c.z));

  // ---------------------------------------------------------------- braços
  const upper = new PartBuilder();
  add(upper, sweep([V3(0, 0, 0), V3(0, UPPER_ARM, 0)], (t) => 0.05 - 0.008 * t, 4, 12), SUIT);
  add(upper, new THREE.SphereGeometry(0.043, 12, 8), SUIT, M(0, UPPER_ARM, 0));
  const fore = new PartBuilder();
  add(fore, sweep([V3(0, 0, 0), V3(0, FOREARM - 0.05, 0)], (t) => 0.042 - 0.007 * t, 4, 12), SUIT);
  add(fore, new THREE.CylinderGeometry(0.039, 0.039, 0.05, 12), GLOVE, M(0, FOREARM - 0.06, 0));
  add(fore, rbox(0.06, 0.09, 0.05, 0.022, 2), GLOVE, M(0, FOREARM - 0.005, 0));

  return {
    legs: legs.build(),
    torso: torsoGeo,
    shoulders,
    helmet: shell.build(),
    helmetDetails: details.build(),
    neck,
    upperArm: upper.build(),
    forearm: fore.build(),
  };
}

/** painéis escuros nas ilhargas do fato (por posição do vértice, depois de juntar as peças) */
function paintSuit(g: THREE.BufferGeometry): void {
  const pos = g.attributes.position;
  const col = g.attributes.color;
  const dark = new THREE.Color(SUIT_DARK[0]);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const z = Math.abs(pos.getZ(i));
    if (y > 0.2 && y < 0.52 && z > 0.125 && z < 0.21) col.setXYZ(i, dark.r, dark.g, dark.b);
  }
  col.needsUpdate = true;
}

