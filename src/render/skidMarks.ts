import * as THREE from 'three';
import type { Vehicle } from '../physics/vehicle';
import { RC } from '../discipline/rc';
import type { FeelScale, FxScale } from '../discipline/types';
import type { Surface } from '../physics/surfaces';
import { FX } from './fx/settings';

/** com os estragos do chão ligados, relva e terra marcam-se lá (relevo e material), não com tiras */
const SOFT = new Set(['grass', 'clay', 'looseDirt']);

const MAX_SEGMENTS = 6000;
/** comprimento mínimo de cada troço da marca (m) */
const Y = 0.005;

interface MarkStyle {
  color: THREE.Color;
  /** opacidade máxima da marca */
  strength: number;
}
const styles = new Map<string, MarkStyle>();

/** cor e intensidade das marcas em cada piso (guardadas por piso) */
function markStyle(s: Surface): MarkStyle {
  let st = styles.get(s.id);
  if (st) return st;
  const c = new THREE.Color();
  let strength: number;
  switch (s.id) {
    case 'asphalt':
      c.setRGB(0.015, 0.015, 0.015); // borracha
      strength = 0.5;
      break;
    case 'carpet':
      c.set(s.color).multiplyScalar(0.55).lerp(new THREE.Color(0.06, 0.06, 0.065), 0.4); // fibra calcada e acinzentada
      strength = 0.28;
      break;
    case 'grass':
      c.set('#4a3c22'); // relva arrancada: vê-se a terra
      strength = 0.6;
      break;
    case 'kerb':
      c.setRGB(0.03, 0.03, 0.03);
      strength = 0.35;
      break;
    default:
      c.set(s.color).multiplyScalar(0.45); // sulcos na terra
      strength = 0.55;
  }
  st = { color: c, strength };
  styles.set(s.id, st);
  return st;
}

interface WheelTrail {
  x: number;
  /** altura do chão na ponta da marca (pistas com rampas) */
  y: number;
  z: number;
  lx: number;
  lz: number;
  rx: number;
  rz: number;
  alpha: number;
  active: boolean;
}

/**
 * Marcas de pneus persistentes: tiras de quads num buffer circular (as mais
 * antigas são reaproveitadas). Uma única chamada de desenho. Lê o estado do carro
 * (posição, rumo e escorregamento de cada roda) — não mexe na física.
 */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly pos = new Float32Array(MAX_SEGMENTS * 4 * 3);
  private readonly col = new Float32Array(MAX_SEGMENTS * 4 * 4);
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;
  private readonly geo = new THREE.BufferGeometry();
  private next = 0;
  private total = 0;
  private dirtyFrom = -1;
  private dirtyTo = -1;
  /** medidas da disciplina da pista atual (largura do pneu, segmento) */
  feel: FeelScale = RC.feel;
  /** largura do pneu da frente e corte da marca, da disciplina */
  fx: FxScale = RC.fx;
  private readonly trails: WheelTrail[] = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, z: 0, lx: 0, lz: 0, rx: 0, rz: 0, alpha: 0, active: false }));

  constructor() {
    const idx = new Uint32Array(MAX_SEGMENTS * 6);
    for (let q = 0; q < MAX_SEGMENTS; q++) {
      const v = q * 4;
      idx.set([v, v + 2, v + 1, v, v + 3, v + 2], q * 6);
    }
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    const nrm = new Float32Array(MAX_SEGMENTS * 4 * 3);
    for (let i = 0; i < MAX_SEGMENTS * 4; i++) nrm[i * 3 + 1] = 1;
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('color', this.colAttr);
    this.geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.setDrawRange(0, 0);
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      roughness: 0.85,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
  }

  /** apaga todas as marcas (ex.: nova pista) */
  clear(): void {
    this.next = this.total = 0;
    this.geo.setDrawRange(0, 0);
    for (const t of this.trails) t.active = false;
  }

  /**
   * `surfaces`: piso debaixo de cada roda (FL, FR, RL, RR), ou um só para as quatro.
   * Cada piso marca à sua maneira: sulcos escuros na terra, borracha preta no
   * asfalto, fibra calcada (pouco visível) na alcatifa e relva arrancada na relva.
   * `groundY`: altura do chão debaixo do carro (0 numa pista plana; ponte e rampas).
   */
  update(car: Vehicle, surfaces: Surface | readonly Surface[], groundY = 0): void {
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    const fx = cos;
    const fz = -sin;
    for (let i = 0; i < 4; i++) {
      const lx = car.wheelX[i];
      const ly = car.wheelY[i];
      const x = car.x + lx * cos - ly * sin;
      const z = car.z - lx * sin - ly * cos;
      const w = car.wheels[i];
      const t = this.trails[i];
      const surf = Array.isArray(surfaces) ? surfaces[i] : (surfaces as Surface);
      const style = markStyle(surf);
      const slide = THREE.MathUtils.clamp((w.slip - 0.7) * 1.6, 0, 1);
      const alpha = car.speed > 0.4 && !(FX.groundDamage && SOFT.has(surf.id)) ? slide * style.strength : 0;
      const d = Math.hypot(x - t.x, z - t.z);
      if (d > this.fx.skidBreak || alpha < 0.03) {
        // salto (carro reposto) ou roda sem deslizar: termina a tira
        this.startTrail(t, x, z, fx, fz, alpha, i);
        t.y = groundY;
        t.active = alpha >= 0.03;
        continue;
      }
      if (!t.active) {
        this.startTrail(t, x, z, fx, fz, alpha, i);
        t.y = groundY;
        t.active = true;
        continue;
      }
      if (d < this.feel.skidSegment) continue;
      const dx = (x - t.x) / d;
      const dz = (z - t.z) / d;
      // perpendicular ao movimento da roda (num pião a marca alarga-se)
      const lateral = Math.abs(dx * -fz + dz * fx);
      const hw = (this.tyreWidth(i) / 2) * (1 + lateral * 1.5);
      // esquerda do movimento = (dz, -dx), a mesma convenção de startTrail
      const nlx = x + dz * hw;
      const nlz = z - dx * hw;
      const nrx = x - dz * hw;
      const nrz = z + dx * hw;
      this.pushQuad(t.lx, t.lz, t.rx, t.rz, nrx, nrz, nlx, nlz, t.alpha, alpha, style.color, t.y, groundY);
      t.x = x;
      t.y = groundY;
      t.z = z;
      t.lx = nlx;
      t.lz = nlz;
      t.rx = nrx;
      t.rz = nrz;
      t.alpha = alpha;
    }
    this.flush();
  }

  /** largura do pneu (m): FL, FR à frente, RL, RR atrás */
  private tyreWidth(i: number): number {
    return i < 2 ? this.fx.skidWidthFront : this.feel.skidWidth;
  }

  private startTrail(t: WheelTrail, x: number, z: number, fx: number, fz: number, alpha: number, i: number): void {
    const hw = this.tyreWidth(i) / 2;
    t.x = x;
    t.z = z;
    t.lx = x + fz * hw;
    t.lz = z - fx * hw;
    t.rx = x - fz * hw;
    t.rz = z + fx * hw;
    t.alpha = alpha * 0.3; // começa a esbater, sem corte seco
  }

  private pushQuad(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number, a0: number, a1: number, tint: THREE.Color, y0: number, y1: number): void {
    const q = this.next;
    const v = q * 12;
    y0 += Y;
    y1 += Y;
    this.pos.set([ax, y0, az, bx, y0, bz, cx, y1, cz, dx, y1, dz], v);
    const c = q * 16;
    const { r, g, b } = tint;
    this.col.set([r, g, b, a0, r, g, b, a0, r, g, b, a1, r, g, b, a1], c);
    if (this.dirtyFrom < 0) this.dirtyFrom = q;
    this.dirtyTo = q;
    this.next = (q + 1) % MAX_SEGMENTS;
    this.total = Math.min(MAX_SEGMENTS, this.total + 1);
  }

  private flush(): void {
    if (this.dirtyFrom < 0) return;
    const from = this.dirtyFrom;
    const to = this.dirtyTo;
    this.posAttr.clearUpdateRanges();
    this.colAttr.clearUpdateRanges();
    if (to >= from) {
      this.posAttr.addUpdateRange(from * 12, (to - from + 1) * 12);
      this.colAttr.addUpdateRange(from * 16, (to - from + 1) * 16);
    } else {
      // deu a volta ao buffer
      this.posAttr.addUpdateRange(from * 12, (MAX_SEGMENTS - from) * 12);
      this.posAttr.addUpdateRange(0, (to + 1) * 12);
      this.colAttr.addUpdateRange(from * 16, (MAX_SEGMENTS - from) * 16);
      this.colAttr.addUpdateRange(0, (to + 1) * 16);
    }
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.geo.setDrawRange(0, this.total * 6);
    this.dirtyFrom = this.dirtyTo = -1;
  }
}
