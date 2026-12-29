import type { Car } from './car';
import type { Track, TrackQuery } from '../track/track';

/**
 * Colisões do chassis com as barreiras laterais da pista (tubos ao longo das
 * duas bordas). As barreiras são tratadas como semiplanos: tudo o que está a
 * mais de `halfWidth` do eixo está "dentro" da barreira, por isso não há
 * túnel possível, seja qual for a velocidade.
 *
 * Por passo:
 *  1. 8 pontos de contacto (4 cantos, meio dos para-choques e meio das ilhargas)
 *  2. separação de posição pelo ponto mais enterrado (iterada)
 *  3. impulsos sequenciais (várias iterações), com restituição só em impactos
 *     a sério — o contacto em repouso ao deslizar ao longo da barreira não
 *     ressalta nem treme — e atrito de Coulomb que tira velocidade ao raspar
 *  4. salvaguarda final: o centro do carro nunca sai da pista
 */

/**
 * Restituição (tubo de PVC / mangueira): ressalta mais nos toques leves do
 * que nos impactos fortes, em que o para-choques e a carroçaria absorvem.
 */
export const BARRIER = {
  restitutionSoft: 0.35,
  restitutionHard: 0.18,
  /** atrito carroçaria–tubo nas ilhargas e para-choques (raspar tira velocidade) */
  friction: 0.7,
  /**
   * Atrito nos cantos, que são as rodas: uma roda encostada ao tubo rola ao longo
   * dele, por isso a força é quase só perpendicular — o carro desliza e endireita
   * em vez de ficar preso de nariz contra a barreira.
   */
  wheelFriction: 0.2,
  /**
   * Arrasto de contacto (1/s): enquanto há contacto, as rodas a esfregar no tubo e o
   * para-choques a raspar tiram velocidade ao longo da barreira (andar encostado
   * ao rail tem de ser lento).
   */
  contactDrag: 1.5,
  /**
   * Toques leves: o contacto real dura dezenas de ms (para-choques, roda e tubo
   * cedem) e durante esse tempo os pneus continuam agarrados ao chão e resistem à
   * rotação. Modela-se com uma inércia de guinada efetiva maior nos impactos
   * lentos (×softYawFactor abaixo de softSpeed), que volta à real nos impactos
   * fortes (≥ hardSpeed): um toque só abana o carro, um embate a sério fá-lo rodar.
   */
  softYawFactor: 8,
  softSpeed: 1.5, // m/s de aproximação
  hardSpeed: 8,
};
/** inércia de guinada efetiva do impacto atual */
let inertiaEff = 1;
const HARD_SPEED = 10;
/** abaixo desta velocidade de aproximação (m/s) não há ressalto */
const RESTING_SPEED = 0.5;
const VELOCITY_ITERATIONS = 4;
const POSITION_ITERATIONS = 3;
/** pequena folga para manter o contacto estável sem tremer */
const SLOP = 0.002;

export interface BarrierContact {
  /** maior velocidade de impacto neste passo (m/s, ≥ 0) */
  speed: number;
  /** ponto e normal (para dentro da pista) do impacto mais forte */
  x: number;
  z: number;
  nx: number;
  nz: number;
  /** -1 = barreira direita, 1 = esquerda, 0 = sem contacto */
  side: -1 | 0 | 1;
  /** pontos do carro encostados à barreira neste passo (0 = sem contacto; para o som de raspar) */
  contacts?: number;
}

const NP = 8;
const lx = new Float64Array(NP);
const ly = new Float64Array(NP);
const wx = new Float64Array(NP);
const wz = new Float64Array(NP);
const cnx = new Float64Array(NP);
const cnz = new Float64Array(NP);
const pen = new Float64Array(NP);
const bias = new Float64Array(NP); // velocidade normal alvo (restituição)
const acc = new Float64Array(NP); // impulso normal acumulado
const accT = new Float64Array(NP);
const sideOf = new Int8Array(NP);
const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
let shapeFor: Car | null = null;

function setupShape(car: Car): void {
  if (shapeFor === car) return;
  shapeFor = car;
  const hl = car.params.halfLength;
  const hw = car.params.halfWidth;
  const pts = [
    [hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw], // cantos
    [hl, 0], [-hl, 0], // para-choques
    [0, hw], [0, -hw], // ilhargas
  ];
  pts.forEach(([a, b], k) => {
    lx[k] = a;
    ly[k] = b;
  });
}

/** posições dos pontos de contacto no mundo e profundidade de cada um */
function detect(car: Car, track: Track, hint: number): number {
  const cos = Math.cos(car.yaw);
  const sin = Math.sin(car.yaw);
  const hwT = track.halfWidth;
  let count = 0;
  for (let k = 0; k < NP; k++) {
    // mundo = lx*F + ly*L, F = (cos, -sin), L = (-sin, -cos)
    const x = car.x + lx[k] * cos - ly[k] * sin;
    const z = car.z - lx[k] * sin - ly[k] * cos;
    wx[k] = x;
    wz[k] = z;
    track.query(x, z, hint, q);
    const d = Math.abs(q.lateral) - hwT;
    if (d <= 0) {
      pen[k] = 0;
      sideOf[k] = 0;
      continue;
    }
    const s = q.lateral > 0 ? 1 : -1;
    pen[k] = d;
    sideOf[k] = s;
    cnx[k] = -track.leftX(q.index) * s;
    cnz[k] = -track.leftZ(q.index) * s;
    count++;
  }
  return count;
}

/** velocidade do ponto (x, z) do carro: v + ω × r (ω segundo +Y) */
function pointVel(car: Car, x: number, z: number, nx: number, nz: number): number {
  const rx = x - car.x;
  const rz = z - car.z;
  return (car.vx + car.yawRate * rz) * nx + (car.vz - car.yawRate * rx) * nz;
}

function applyImpulse(car: Car, x: number, z: number, jx: number, jz: number): void {
  const rx = x - car.x;
  const rz = z - car.z;
  car.vx += jx / car.params.mass;
  car.vz += jz / car.params.mass;
  car.yawRate += (rz * jx - rx * jz) / inertiaEff;
}

function effMass(car: Car, x: number, z: number, nx: number, nz: number): number {
  const rn = (z - car.z) * nx - (x - car.x) * nz;
  return 1 / (1 / car.params.mass + (rn * rn) / inertiaEff);
}

const scratch: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };

/**
 * Resolve as colisões do carro com as barreiras. Devolve a maior velocidade
 * de impacto (m/s), útil para som/efeitos; `out` recebe o detalhe.
 */
export function collideWithBarriers(car: Car, track: Track, hint: number, out: BarrierContact = scratch, dt = 1 / 360): number {
  setupShape(car);
  out.speed = 0;
  out.side = 0;
  out.contacts = detect(car, track, hint);
  if (out.contacts === 0) return 0;

  // --- velocidades: preparar contactos ---
  for (let k = 0; k < NP; k++) {
    acc[k] = 0;
    accT[k] = 0;
    if (sideOf[k] === 0) continue;
    const vn = pointVel(car, wx[k], wz[k], cnx[k], cnz[k]);
    const e = BARRIER.restitutionSoft + (BARRIER.restitutionHard - BARRIER.restitutionSoft) * Math.min(1, -vn / HARD_SPEED);
    bias[k] = vn < -RESTING_SPEED ? -e * vn : 0;
    if (-vn > out.speed) {
      out.speed = -vn;
      out.x = wx[k];
      out.z = wz[k];
      out.nx = cnx[k];
      out.nz = cnz[k];
      out.side = sideOf[k] as -1 | 1;
    }
  }

  // toque leve → mais "inércia" (os pneus seguram a rotação); embate forte → a real
  const soft = 1 - smoothstep(BARRIER.softSpeed, BARRIER.hardSpeed, out.speed);
  inertiaEff = car.params.inertia * (1 + (BARRIER.softYawFactor - 1) * soft);

  // --- impulsos sequenciais com acumulação (impulso total ≥ 0) ---
  for (let it = 0; it < VELOCITY_ITERATIONS; it++) {
    for (let k = 0; k < NP; k++) {
      if (sideOf[k] === 0) continue;
      const nx = cnx[k];
      const nz = cnz[k];
      const vn = pointVel(car, wx[k], wz[k], nx, nz);
      let jn = (bias[k] - vn) * effMass(car, wx[k], wz[k], nx, nz);
      const old = acc[k];
      acc[k] = Math.max(0, old + jn);
      jn = acc[k] - old;
      applyImpulse(car, wx[k], wz[k], nx * jn, nz * jn);

      // atrito: tangente à barreira, limitado pelo impulso normal acumulado
      const tx = -nz;
      const tz = nx;
      const vt = pointVel(car, wx[k], wz[k], tx, tz);
      let jt = -vt * effMass(car, wx[k], wz[k], tx, tz);
      const oldT = accT[k];
      const maxT = (k < 4 ? BARRIER.wheelFriction : BARRIER.friction) * acc[k];
      accT[k] = Math.max(-maxT, Math.min(maxT, oldT + jt));
      jt = accT[k] - oldT;
      applyImpulse(car, wx[k], wz[k], tx * jt, tz * jt);
    }
  }

  // --- arrasto de contacto: raspar ao longo do tubo tira velocidade tangencial ---
  if (BARRIER.contactDrag > 0) {
    let k0 = -1;
    for (let k = 0; k < NP; k++) if (sideOf[k] !== 0 && (k0 < 0 || pen[k] > pen[k0])) k0 = k;
    const tx = -cnz[k0];
    const tz = cnx[k0];
    const vt = car.vx * tx + car.vz * tz;
    const dv = vt * (1 - Math.exp(-BARRIER.contactDrag * dt));
    car.vx -= tx * dv;
    car.vz -= tz * dv;
  }

  // --- posição: empurrar pelo ponto mais enterrado, repetir ---
  for (let it = 0; it < POSITION_ITERATIONS; it++) {
    let worst = -1;
    for (let k = 0; k < NP; k++) if (sideOf[k] !== 0 && (worst < 0 || pen[k] > pen[worst])) worst = k;
    if (worst < 0 || pen[worst] <= SLOP) break;
    const d = pen[worst] - SLOP * 0.5;
    car.x += cnx[worst] * d;
    car.z += cnz[worst] * d;
    if (detect(car, track, hint) === 0) break;
  }

  // --- salvaguarda: o centro nunca passa a barreira ---
  track.query(car.x, car.z, hint, q);
  const limit = track.halfWidth - car.params.halfWidth * 0.5;
  if (Math.abs(q.lateral) > limit) {
    const s = q.lateral > 0 ? 1 : -1;
    const nx = -track.leftX(q.index) * s;
    const nz = -track.leftZ(q.index) * s;
    const d = Math.abs(q.lateral) - limit;
    car.x += nx * d;
    car.z += nz * d;
    const vn = car.vx * nx + car.vz * nz;
    if (vn < 0) {
      car.vx -= vn * nx;
      car.vz -= vn * nz;
    }
  }
  return out.speed;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
