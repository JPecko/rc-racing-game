import * as THREE from 'three';
import type { Surface } from '../../physics/surfaces';
import { tune } from '../kart/tuning';

const MAX = 360;
const GRAVITY = 9.81;

const P = {
  rate: tune('ambiente de bordo', 'detritos por s (máx.)', 70, 0, 300, 1),
  rubberFrom: tune('ambiente de bordo', 'borracha: deslize a partir de', 1.05, 0.5, 2, 0.01),
  size: tune('ambiente de bordo', 'detritos: tamanho (m)', 0.012, 0.003, 0.04, 0.001),
  dirtRate: tune('ambiente de bordo', 'pó no cockpit: por s fora de pista', 0.012, 0, 0.1, 0.001),
};

/** cor dos detritos de cada piso (pedacinhos de borracha no asfalto, relva e terra fora dele) */
const COLORS: Record<string, THREE.Color> = {
  asphalt: new THREE.Color('#1c1c1e'),
  kerb: new THREE.Color('#2a2826'),
  grass: new THREE.Color('#4f6b2c'),
  clay: new THREE.Color('#8a5a3c'),
  looseDirt: new THREE.Color('#7a6248'),
  carpet: new THREE.Color('#2a2a2a'),
};

/** o que os detritos precisam de cada roda (o kart do jogador ou um fantasma) */
export interface DebrisWheel {
  x: number;
  y: number;
  z: number;
  /** deslize normalizado (1 = no pico); fantasma: 0 */
  slip: number;
  surface: Surface;
}

/**
 * Detritos pequenos atirados pelos pneus, só quando há razão física para isso:
 * pedacinhos de borracha a deslizar forte no asfalto, relva e terra a rodar fora
 * de pista. Saem da traseira da zona de contacto, para cima e para trás em
 * relação ao kart — da câmara de bordo passam junto às rodas da frente e para
 * os lados, como nas câmaras de capacete. Pontos pequenos com balística simples
 * (gravidade e arrasto), um draw call, sem texturas.
 *
 * `dirt` (0..1) acumula com o tempo fora de pista (pó e terra que assentam no
 * cockpit); a malha do kart pode lê-lo (`setDirt`), se o souber usar.
 */
export class Debris {
  readonly points: THREE.Points;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 3);
  private readonly life = new Float32Array(MAX);
  private readonly ground = new Float32Array(MAX);
  private readonly geo = new THREE.BufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  private next = 0;
  private acc = 0;
  /** 0..1, pó acumulado no cockpit */
  dirt = 0;

  constructor() {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { size: { value: P.size.value }, scale: { value: 600 } },
      vertexColors: true,
      vertexShader: /* glsl */ `
        uniform float size;
        uniform float scale;
        varying vec3 vColor;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // mínimo de 1,5 px: ao longe ficam pontinhos, não desaparecem a piscar
          gl_PointSize = max(1.5, size * scale / -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          if (dot(p, p) > 0.25) discard;
          gl_FragColor = vec4(vColor, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.geo.setDrawRange(0, MAX);
    for (let i = 0; i < MAX; i++) this.pos[i * 3 + 1] = -1000;
  }

  setViewportHeight(h: number): void {
    this.mat.uniforms.scale.value = h * 0.9;
  }

  /** recomeço (pista nova, sessão nova): sem detritos nem pó acumulado */
  clear(): void {
    this.life.fill(0);
    for (let i = 0; i < MAX; i++) this.pos[i * 3 + 1] = -1000;
    this.dirt = 0;
  }

  /**
   * As rodas de um veículo neste frame: `vx`, `vz` = velocidade (m/s); `yaw` dá o
   * sentido para trás. `player`: acumula o pó do cockpit.
   */
  emit(dt: number, wheels: readonly DebrisWheel[], vx: number, vz: number, yaw: number, player: boolean): void {
    const speed = Math.hypot(vx, vz);
    if (speed < 2 || dt <= 0) return;
    let offTrack = 0;
    let want = 0;
    const rates: number[] = [];
    for (const w of wheels) {
      const id = w.surface.id;
      const loose = id === 'grass' || id === 'looseDirt' || id === 'clay';
      // borracha: só a deslizar forte; relva e terra: a rodar já levanta, mais a deslizar
      const r = loose ? Math.min(1, speed / 20) * (0.35 + Math.max(0, w.slip - 0.6)) : Math.max(0, w.slip - P.rubberFrom.value) * Math.min(1, speed / 15) * 0.8;
      rates.push(r);
      want += r;
      if (loose) offTrack += 1 / wheels.length;
    }
    if (player) this.dirt = Math.min(1, this.dirt + offTrack * Math.min(1, speed / 15) * P.dirtRate.value * dt);
    if (want <= 0) return;
    this.acc += dt * P.rate.value * Math.min(1, want / wheels.length) * wheels.length;
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    while (this.acc >= 1) {
      this.acc -= 1;
      // roda sorteada pelo peso de cada uma
      let pick = Math.random() * want;
      let k = 0;
      while (k < wheels.length - 1 && pick > rates[k]) pick -= rates[k++];
      const w = wheels[k];
      const i = this.next;
      this.next = (this.next + 1) % MAX;
      const c = COLORS[w.surface.id] ?? COLORS.asphalt;
      const v = 0.8 + Math.random() * 0.4;
      this.col[i * 3] = c.r * v;
      this.col[i * 3 + 1] = c.g * v;
      this.col[i * 3 + 2] = c.b * v;
      // da traseira da zona de contacto, para cima; para trás em relação ao kart
      const back = 0.05 + Math.random() * 0.1;
      this.pos[i * 3] = w.x - fx * back;
      this.pos[i * 3 + 1] = w.y + 0.02 + Math.random() * 0.06;
      this.pos[i * 3 + 2] = w.z - fz * back;
      const keep = 0.15 + Math.random() * 0.55;
      const side = (Math.random() - 0.5) * 1.6;
      this.vel[i * 3] = vx * keep - fz * side;
      this.vel[i * 3 + 1] = 0.6 + Math.random() * (1.2 + speed * 0.05);
      this.vel[i * 3 + 2] = vz * keep + fx * side;
      this.life[i] = 0.5 + Math.random() * 0.7;
      this.ground[i] = w.y;
    }
  }

  update(dt: number): void {
    this.mat.uniforms.size.value = P.size.value;
    if (dt <= 0) return;
    const drag = Math.exp(-dt * 0.8);
    let alive = false;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      alive = true;
      this.life[i] -= dt;
      const j = i * 3;
      this.vel[j] *= drag;
      this.vel[j + 2] *= drag;
      this.vel[j + 1] -= GRAVITY * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.pos[j + 1] < this.ground[i]) {
        // no chão: fica parado até acabar a vida (e some)
        this.pos[j + 1] = this.ground[i] + 0.002;
        this.vel[j] = this.vel[j + 1] = this.vel[j + 2] = 0;
        this.life[i] = Math.min(this.life[i], 0.15);
      }
      if (this.life[i] <= 0) this.pos[j + 1] = -1000;
    }
    this.points.visible = alive;
    if (alive) {
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.color.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
