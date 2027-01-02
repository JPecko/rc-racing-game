import * as THREE from 'three';
import { rbox } from '../car/parts';
import { KitBuilder, L, M, V3, hose, rod, type Look } from './kit';

/**
 * Peças do kart elétrico de pista coberta (KartParams.electric):
 *  - para-choques em anel à volta do kart todo (por fora das quatro rodas), de
 *    plástico preto com uma faixa de borracha, preso ao chassis por tubos;
 *  - baterias (à esquerda do banco e à frente, no lugar do depósito), controlador
 *    atrás do banco e cabos de alta tensão cor-de-laranja;
 *  - motor elétrico no suporte do motor (no lote do "motor", que no elétrico não vibra).
 */

const BUMPER: Look = { c: '#1d1e21', r: 0.6, m: 0, l: L.PLASTIC, wear: 0.8, rub: 0.6 };
const BUMPER_STRIP: Look = { c: '#121212', r: 0.85, m: 0, l: L.RUBBER, wear: 0.3, rub: 0.9 };
const MOUNT: Look = { c: '#1c1e21', r: 0.38, m: 0.25, l: L.PAINT, wear: 0.6 };
const BATTERY: Look = { c: '#25272b', r: 0.45, m: 0.3, l: L.CAST, wear: 0.4 };
const HV: Look = { c: '#e0661a', r: 0.45, m: 0, l: L.RUBBER, wear: 0 };
const WARN: Look = { c: '#e7c21c', r: 0.45, m: 0, l: L.PLASTIC, wear: 0.2 };
const MOTOR: Look = { c: '#2e3136', r: 0.42, m: 0.7, l: L.CAST, wear: 0.4 };
const MOTOR_CAP: Look = { c: '#2551a3', r: 0.3, m: 0.85, l: L.ANOD, wear: 0.5 };
const FIN: Look = { c: '#aeb2b7', r: 0.4, m: 0.9, l: L.MACHINED, wear: 0.3 };

const rb = (w: number, h: number, d: number, r: number, s = 2) => rbox(w, h, d, r, s);

/** medidas do anel (referencial do kart: x para a frente, z para a esquerda, origem no CG ao chão) */
export const RING = { front: 1.07, rear: -0.93, side: 0.87, corner: 0.24, y: 0.165, thick: 0.06, height: 0.13 };

/** anel fechado em planta (retângulo de cantos redondos), no sentido anti-horário visto de cima */
function ringPath(): THREE.Vector2[] {
  const { front, rear, side, corner } = RING;
  const pts: THREE.Vector2[] = [];
  const centres: [number, number, number][] = [
    [front - corner, side - corner, 0],
    [rear + corner, side - corner, Math.PI / 2],
    [rear + corner, -side + corner, Math.PI],
    [front - corner, -side + corner, (3 * Math.PI) / 2],
  ];
  for (const [cx, cz, a0] of centres) {
    for (let i = 0; i <= 8; i++) {
      const a = a0 + (i / 8) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + Math.cos(a) * corner, cz + Math.sin(a) * corner));
    }
  }
  return pts;
}

/**
 * Varre um perfil (pares [para fora, para cima] em m) ao longo do anel fechado.
 * UV em metros: u ao longo do anel, v ao longo do perfil.
 */
function sweepRing(profile: [number, number][], y: number): THREE.BufferGeometry {
  const path = ringPath();
  const n = path.length;
  const m = profile.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let along = 0;
  const pv: number[] = [0];
  for (let j = 1; j < m; j++) pv.push(pv[j - 1] + Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]));
  for (let i = 0; i <= n; i++) {
    const a = path[(i - 1 + n) % n];
    const p = path[i % n];
    const b = path[(i + 1) % n];
    if (i > 0) along += p.distanceTo(a);
    // normal para fora (o caminho vai no sentido anti-horário: fora = direita da tangente)
    const tx = b.x - a.x;
    const tz = b.y - a.y;
    const l = Math.hypot(tx, tz) || 1;
    const ox = -tz / l;
    const oz = tx / l;
    // garante que aponta para fora do centro
    const s = ox * p.x + oz * p.y > 0 ? 1 : -1;
    for (let j = 0; j < m; j++) {
      const [o, h] = profile[j];
      pos.push(p.x + ox * s * o, y + h, p.y + oz * s * o);
      uv.push(along, pv[j]);
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j;
      const b = (i + 1) * m + j;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // a ordem dos triângulos depende do sentido: normais para fora do perfil
  const nrm = g.attributes.normal;
  const test = new THREE.Vector3().fromBufferAttribute(nrm, Math.floor(m / 2));
  const p0 = path[0];
  if (test.x * p0.x + test.z * p0.y < 0) {
    for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

/** para-choques em anel e os tubos que o prendem ao chassis */
export function addBumperRing(ch: KitBuilder, railZ: (x: number) => number, y0: number): void {
  const { thick: t, height: h, y } = RING;
  // casca: face de dentro, topo arredondado, face de fora com a faixa de borracha saliente
  const shell: [number, number][] = [
    [-t / 2, -h / 2],
    [-t / 2, h / 2 - 0.015],
    [-t / 2 + 0.012, h / 2],
    [t / 2 - 0.012, h / 2],
    [t / 2, h / 2 - 0.015],
    [t / 2, -h / 2 + 0.015],
    [t / 2 - 0.012, -h / 2],
    [-t / 2, -h / 2],
  ];
  ch.add(sweepRing(shell, y), BUMPER, undefined, { uv: 'keep' });
  const strip: [number, number][] = [
    [t / 2 - 0.002, -0.028],
    [t / 2 + 0.014, -0.022],
    [t / 2 + 0.018, 0],
    [t / 2 + 0.014, 0.022],
    [t / 2 - 0.002, 0.028],
  ];
  ch.add(sweepRing(strip, y + 0.005), BUMPER_STRIP, undefined, { uv: 'keep' });
  const inner = RING.side - t / 2;
  // laterais: dois tubos de cada lado, da longarina ao anel (entre as rodas)
  for (const s of [-1, 1]) {
    for (const x of [0.18, -0.16]) {
      const a = V3(x, y0 + 0.01, s * railZ(x));
      const b = V3(x, y - 0.02, s * inner);
      ch.add(rod(a, b, 0.013, 10), MOUNT);
      ch.add(rb(0.06, 0.07, 0.012, 0.004), MOUNT, M(x, y - 0.01, s * (inner - 0.006)));
    }
    // frente: do laço da frente do chassis ao anel, por baixo do nariz
    ch.add(rod(V3(0.6, 0.074, s * 0.34), V3(RING.front - t / 2, y - 0.03, s * 0.34), 0.013, 10), MOUNT);
    // trás: da travessa de trás ao anel, por baixo do para-choques
    ch.add(rod(V3(-0.56, 0.05, s * 0.14), V3(RING.rear + t / 2, y - 0.03, s * 0.34), 0.013, 10), MOUNT);
    ch.add(rod(V3(-0.5, 0.05, s * 0.27), V3(RING.rear + t / 2, y - 0.03, s * 0.6), 0.013, 10), MOUNT);
  }
}

/** baterias, controlador e cabos de alta tensão (fixos ao chassis) */
export function addElectricPack(ch: KitBuilder, motorTerminal: THREE.Vector3): void {
  // bateria grande à esquerda do banco, deitada no chão do chassis (no lugar do radiador)
  const left = V3(-0.1, 0.115, -0.43);
  ch.add(rb(0.42, 0.13, 0.2, 0.012), BATTERY, M(left.x, left.y, left.z));
  for (let i = 0; i < 6; i++) ch.add(rb(0.008, 0.11, 0.205, 0.002), BATTERY, M(left.x - 0.18 + i * 0.072, left.y, left.z));
  ch.add(rb(0.1, 0.004, 0.06, 0.001), WARN, M(left.x + 0.08, left.y + 0.066, left.z));
  // bateria da frente, no lugar do depósito
  const front = V3(0.36, 0.09, 0);
  ch.add(rb(0.3, 0.09, 0.22, 0.01), BATTERY, M(front.x, front.y, front.z));
  ch.add(rb(0.08, 0.004, 0.05, 0.001), WARN, M(front.x, front.y + 0.046, front.z + 0.05));
  // cintas
  for (const dx of [-0.09, 0.09]) ch.add(rb(0.02, 0.095, 0.226, 0.002), { c: '#111', r: 0.8, m: 0, l: L.RUBBER }, M(front.x + dx, front.y + 0.003, front.z));
  // controlador atrás do banco, com alhetas
  const ctl = V3(-0.42, 0.24, 0.16);
  ch.add(rb(0.09, 0.16, 0.18, 0.008), { c: '#3a3d42', r: 0.35, m: 0.85, l: L.CAST }, M(ctl.x, ctl.y, ctl.z));
  for (let i = 0; i < 7; i++) ch.add(rb(0.03, 0.15, 0.004, 0.001), FIN, M(ctl.x - 0.055, ctl.y, ctl.z - 0.075 + i * 0.025));
  ch.add(rb(0.004, 0.03, 0.06, 0.001), WARN, M(ctl.x + 0.047, ctl.y + 0.05, ctl.z));
  // cabos de alta tensão: bateria da frente → bateria do lado → controlador → motor
  const cable = (pts: THREE.Vector3[]) => ch.add(hose(pts, 0.008, 40, 8), HV);
  cable([V3(front.x - 0.15, front.y + 0.02, -0.08), V3(0.15, 0.07, -0.2), V3(0.05, 0.08, -0.33), V3(left.x + 0.21, left.y + 0.02, left.z + 0.06)]);
  cable([V3(left.x - 0.21, left.y + 0.03, left.z + 0.05), V3(-0.38, 0.14, -0.3), V3(-0.45, 0.2, -0.05), V3(ctl.x, ctl.y - 0.06, ctl.z - 0.09)]);
  cable([V3(ctl.x + 0.02, ctl.y - 0.08, ctl.z + 0.09), V3(-0.38, 0.19, 0.3), motorTerminal.clone().add(V3(-0.02, 0.02, 0))]);
  cable([V3(ctl.x + 0.02, ctl.y - 0.08, ctl.z + 0.06), V3(-0.36, 0.17, 0.3), motorTerminal.clone().add(V3(0.02, 0.02, 0))]);
}

/** motor elétrico (eixo em Z) com o centro do veio em `c`; do lado de fora do pinhão */
export function addMotor(en: KitBuilder, c: THREE.Vector3, latheZ: (p: [number, number][], seg: number) => THREE.BufferGeometry): THREE.Vector3 {
  const z0 = 0.285 - c.z;
  const len = 0.17;
  // carcaça com alhetas e tampas
  en.add(latheZ([[0.02, z0], [0.07, z0], [0.078, z0 + 0.008], [0.078, z0 + len - 0.008], [0.07, z0 + len], [0.02, z0 + len]], 40), MOTOR, M(c.x, c.y, c.z));
  for (let i = 0; i < 9; i++) {
    const z = z0 + 0.02 + i * 0.016;
    en.add(latheZ([[0.077, z], [0.086, z], [0.086, z + 0.006], [0.077, z + 0.006]], 40), MOTOR, M(c.x, c.y, c.z));
  }
  en.add(latheZ([[0, z0 + len], [0.066, z0 + len], [0.062, z0 + len + 0.016], [0.02, z0 + len + 0.02], [0, z0 + len + 0.02]], 40), MOTOR_CAP, M(c.x, c.y, c.z));
  en.add(latheZ([[0, z0 - 0.012], [0.05, z0 - 0.012], [0.05, z0], [0, z0]], 32), MOTOR, M(c.x, c.y, c.z));
  // caixa dos terminais em cima e pés ao suporte
  const term = V3(c.x, c.y + 0.095, c.z + z0 + len * 0.55);
  en.add(rb(0.07, 0.03, 0.06, 0.005), MOTOR, M(term.x, term.y - 0.005, term.z));
  for (const dx of [-0.045, 0.045]) en.add(rb(0.03, 0.08, 0.13, 0.004), MOTOR, M(c.x + dx, c.y - 0.06, c.z + z0 + len / 2));
  return term;
}

const RENTAL_SEAT: Look = { c: '#151618', r: 0.5, m: 0, l: L.PLASTIC, wear: 0.7, rub: 0.3 };
const ROLLBAR: Look = { c: '#18191b', r: 0.35, m: 0.2, l: L.PAINT, wear: 0.6 };
const PAD: Look = { c: '#1c1c1e', r: 0.8, m: 0, l: L.RUBBER, wear: 0.4 };

/**
 * Kart de aluguer (KartParams.rental, à imagem dos Sodi): banco de plástico preto de costas
 * altas, com apoio de cabeça almofadado, e arco de segurança preto atrás do banco, preso às
 * longarinas de trás e escorado ao chassis.
 */
export function addRentalParts(ch: KitBuilder, y0: number): void {
  // costas altas: o prolongamento do banco até à altura dos ombros, ligeiramente inclinado
  ch.add(rb(0.035, 0.34, 0.38, 0.015), RENTAL_SEAT, M(-0.445, 0.69, 0, 0, 0, 0.2));
  // abas laterais das costas (seguram os ombros)
  for (const s of [-1, 1]) ch.add(rb(0.09, 0.26, 0.025, 0.01), RENTAL_SEAT, M(-0.415, 0.68, s * 0.19, 0, s * 0.35, 0.2));
  // apoio de cabeça
  ch.add(rb(0.05, 0.13, 0.22, 0.03), PAD, M(-0.43, 0.87, 0, 0, 0, 0.2));
  // arco de segurança: um "U" invertido de tubo atrás do banco
  const X = -0.53;
  const hoop = [V3(X + 0.04, y0 + 0.02, 0.25), V3(X, 0.55, 0.24), V3(X - 0.02, 0.92, 0.2), V3(X - 0.02, 0.98, 0.1), V3(X - 0.02, 0.98, -0.1), V3(X - 0.02, 0.92, -0.2), V3(X, 0.55, -0.24), V3(X + 0.04, y0 + 0.02, -0.25)];
  ch.add(hose(hoop, 0.016, 40, 10), ROLLBAR);
  // escoras para trás (ao para-choques de trás) e travessa a meia altura
  for (const s of [-1, 1]) ch.add(rod(V3(X - 0.01, 0.7, s * 0.23), V3(-0.85, y0 + 0.03, s * 0.3), 0.011, 8), ROLLBAR);
  ch.add(rod(V3(X, 0.55, 0.24), V3(X, 0.55, -0.24), 0.012, 8), ROLLBAR);
}
