import * as THREE from 'three';
import { DUST_LIGHT } from './dustVolumetric';
import type { Surface } from '../../physics/surfaces';
import { tune } from '../kart/tuning';

const MAX = 900;
const GRAVITY = 9.81;

const P = {
  rate: tune('ambiente de bordo', 'detritos por s (máx.)', 70, 0, 300, 1),
  rubberFrom: tune('ambiente de bordo', 'borracha: deslize a partir de', 1.05, 0.5, 2, 0.01),
  size: tune('ambiente de bordo', 'detritos: tamanho (m)', 0.012, 0.003, 0.04, 0.001),
  dirtRate: tune('ambiente de bordo', 'pó no cockpit: por s fora de pista', 0.012, 0, 0.1, 0.001),
  eject: tune('ambiente de bordo', 'detritos por m² arrancado (× largura)', 30, 0, 120, 1),
};

/** tipos de fragmento: balística e forma diferentes */
const enum Kind {
  /** torrão de terra / pedaço de borracha: redondo, cai e fica */
  Clod = 0,
  /** bocado de relva: fino e comprido, roda, muito travado pelo ar */
  Grass = 1,
  /** grão de pó: pequeno, quase a flutuar, some depressa */
  Speck = 2,
  /** gravilha: pedra, pouco arrasto, ressalta */
  Gravel = 3,
}

/** cores (sRGB) de cada piso por tipo de fragmento */
const C = (h: string) => new THREE.Color(h);
const RUBBER = C('#1c1c1e');
const PALETTE: Record<string, { clod: THREE.Color; grass: THREE.Color; speck: THREE.Color; gravel: THREE.Color }> = {
  grass: { clod: C('#4a3522'), grass: C('#557a2e'), speck: C('#6d6045'), gravel: C('#5e5850') },
  clay: { clod: C('#8a5a3c'), grass: C('#6b6a3a'), speck: C('#b08a66'), gravel: C('#7a6a5a') },
  looseDirt: { clod: C('#7a6248'), grass: C('#6b6a3a'), speck: C('#b9a07c'), gravel: C('#8a8276') },
};

/** o que os detritos precisam de cada roda (o veículo do jogador ou um fantasma) */
export interface DebrisWheel {
  x: number;
  y: number;
  z: number;
  /** deslize normalizado (1 = no pico); fantasma: 0 */
  slip: number;
  surface: Surface;
  /** carga relativa à estática (1 = parado); sem valor: 1 */
  load?: number;
  /** o que a roda arrancou nesta imagem (m², de `GroundDamage.ejecta`): relva e terra */
  grass?: number;
  soil?: number;
  /** largura do pneu (m); sem valor: a do kart */
  width?: number;
}

/**
 * Detritos atirados pelos pneus, só quando há razão física para isso: borracha a
 * deslizar forte no asfalto; relva, terra, gravilha e pó a rodar fora de pista,
 * muito mais quando o pneu desliza e arranca chão (a quantidade vem do que os
 * estragos do chão dizem que saiu: `grass`/`soil` de cada roda).
 *
 * Cada fragmento tem a sua balística: torrões caem e ficam, bocados de relva
 * esvoaçam e rodam (muito arrasto), grãos de pó quase flutuam e somem, gravilha
 * ressalta duas ou três vezes. Saem da traseira da zona de contacto, arrastados
 * com o carro e atirados para fora da derrapagem; a patinar, para trás. Pontos com
 * forma no fragment shader (redondo ou lâmina), um draw call, sem texturas.
 *
 * `scale` (disciplina: 1 = kart) encolhe tamanhos e velocidades no RC.
 * `dirt` (0..1) acumula com o tempo fora de pista (pó e terra que assentam no
 * cockpit); a malha do kart pode lê-lo (`setDirt`), se o souber usar.
 */
export class Debris {
  readonly points: THREE.Points;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 3);
  private readonly size = new Float32Array(MAX);
  /** x: tipo, y: ângulo da lâmina (rad) */
  private readonly shape = new Float32Array(MAX * 2);
  private readonly spin = new Float32Array(MAX);
  private readonly life = new Float32Array(MAX);
  private readonly ground = new Float32Array(MAX);
  private readonly kind = new Uint8Array(MAX);
  private readonly geo = new THREE.BufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  private next = 0;
  private acc = 0;
  /** 1 = kart; RC mais pequeno */
  scale = 1;
  /** 0..1, pó acumulado no cockpit */
  dirt = 0;
  private readonly rates: number[] = [];
  private readonly tmp = new THREE.Color();

  constructor() {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('psize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('shape', new THREE.BufferAttribute(this.shape, 2).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 600 }, lightScale: { value: DUST_LIGHT.scale } },
      vertexColors: true,
      vertexShader: /* glsl */ `
        uniform float scale;
        attribute float psize;
        attribute vec2 shape;
        varying vec3 vColor;
        varying vec2 vShape;
        void main() {
          vColor = color;
          vShape = shape;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          // mínimo de 1,5 px: ao longe ficam pontinhos, não desaparecem a piscar
          gl_PointSize = max(1.5, psize * scale / -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 lightScale; // a luz do sítio (fx/dustVolumetric.ts: DUST_LIGHT)
        varying vec3 vColor;
        varying vec2 vShape;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float shade = 1.0;
          if (vShape.x > 0.5 && vShape.x < 1.5) {
            // lâmina de relva: tira fina rodada
            float c = cos(vShape.y);
            float s = sin(vShape.y);
            vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
            if (abs(q.y) > 0.09 || abs(q.x) > 0.5) discard;
            shade = 0.8 + 0.4 * (q.x + 0.5);
          } else {
            if (dot(p, p) > 0.25) discard;
            // luz de cima: o lado de baixo do torrão/pedra mais escuro
            shade = 1.05 - 0.6 * max(0.0, p.y + 0.1);
          }
          gl_FragColor = vec4(vColor * shade * lightScale, 1.0);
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
    if (dt <= 0) return;
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    // derrapagem: componente da velocidade de lado (o material sai para esse lado)
    const lat = speed > 0.5 ? (vx * -fz + vz * fx) / speed : 0;
    let offTrack = 0;
    let want = 0;
    const rates = this.rates;
    rates.length = 0;
    for (const w of wheels) {
      const id = w.surface.id;
      const loose = id === 'grass' || id === 'looseDirt' || id === 'clay';
      const load = w.load ?? 1;
      let r: number;
      if (loose) {
        // a rodar já levanta alguma coisa (mais com carga), a deslizar muito mais;
        // e o que os estragos dizem que saiu do chão (m² × densidade pela largura do pneu)
        const spinning = w.slip > 1.2 && speed < 4 ? (w.slip - 1.2) * 0.8 : 0;
        r = Math.min(1, speed / 20) * (0.3 + Math.max(0, w.slip - 0.6)) * Math.min(1.5, 0.5 + 0.5 * load) + spinning;
        const ej = ((w.grass ?? 0) + (w.soil ?? 0)) / Math.max(0.01, w.width ?? 0.2);
        r += (ej * P.eject.value) / Math.max(1e-3, dt * P.rate.value);
      } else {
        // borracha: só a deslizar forte
        r = Math.max(0, w.slip - P.rubberFrom.value) * Math.min(1, speed / 15) * 0.8;
      }
      rates.push(r);
      want += r;
      if (loose) offTrack += 1 / wheels.length;
    }
    if (player) this.dirt = Math.min(1, this.dirt + offTrack * Math.min(1, speed / 15) * P.dirtRate.value * dt);
    if (want <= 0 || (speed < 2 && want < 0.5)) return;
    this.acc += dt * P.rate.value * Math.min(4, want);
    let budget = 40; // no máximo por imagem
    const sc = this.scale;
    const vs = Math.sqrt(sc);
    while (this.acc >= 1 && budget-- > 0) {
      this.acc -= 1;
      // roda sorteada pelo peso de cada uma
      let pick = Math.random() * want;
      let k = 0;
      while (k < wheels.length - 1 && pick > rates[k]) pick -= rates[k++];
      const w = wheels[k];
      const i = this.next;
      this.next = (this.next + 1) % MAX;
      const id = w.surface.id;
      const pal = PALETTE[id];
      let kind: Kind;
      let c: THREE.Color;
      const u = Math.random();
      if (!pal) {
        kind = Kind.Clod;
        c = RUBBER;
      } else if (id === 'grass') {
        // relva cortada; a terra só sai onde a relva já foi arrancada
        const g = w.grass ?? 0;
        const s = w.soil ?? 0;
        const soilFrac = g + s > 0 ? 0.15 + 0.6 * (s / (g + s)) : 0.15;
        kind = u < 0.1 ? Kind.Speck : u < 0.1 + soilFrac ? Kind.Clod : Kind.Grass;
        c = kind === Kind.Grass ? pal.grass : kind === Kind.Clod ? pal.clod : pal.speck;
      } else if (id === 'looseDirt') {
        kind = u < 0.45 ? Kind.Gravel : u < 0.8 ? Kind.Clod : Kind.Speck;
        c = kind === Kind.Gravel ? pal.gravel : kind === Kind.Clod ? pal.clod : pal.speck;
      } else {
        kind = u < 0.6 ? Kind.Clod : u < 0.9 ? Kind.Speck : Kind.Gravel;
        c = kind === Kind.Gravel ? pal.gravel : kind === Kind.Clod ? pal.clod : pal.speck;
      }
      const v = 0.75 + Math.random() * 0.5;
      this.tmp.copy(c).convertSRGBToLinear();
      this.col[i * 3] = this.tmp.r * v;
      this.col[i * 3 + 1] = this.tmp.g * v;
      this.col[i * 3 + 2] = this.tmp.b * v;
      this.kind[i] = kind;
      const base = P.size.value * sc;
      this.size[i] =
        kind === Kind.Grass ? base * (2 + Math.random() * 1.5) : kind === Kind.Speck ? base * (0.35 + Math.random() * 0.3) : kind === Kind.Gravel ? base * (0.6 + Math.random() * 0.8) : base * (0.7 + Math.random() * 1.6);
      this.shape[i * 2] = kind;
      this.shape[i * 2 + 1] = Math.random() * Math.PI;
      this.spin[i] = kind === Kind.Grass ? (Math.random() - 0.5) * 30 : 0;
      // da traseira da zona de contacto, para cima
      const back = (0.05 + Math.random() * 0.1) * sc;
      this.pos[i * 3] = w.x - fx * back;
      this.pos[i * 3 + 1] = w.y + (0.02 + Math.random() * 0.05) * sc;
      this.pos[i * 3 + 2] = w.z - fz * back;
      // arrastado com o carro, atirado para fora da derrapagem; a patinar, para trás
      const keep = 0.15 + Math.random() * 0.55;
      const side = (Math.random() - 0.5) * 1.6 * vs + lat * speed * (0.15 + Math.random() * 0.3);
      const fling = w.slip > 1.2 && w.surface.id !== 'asphalt' ? Math.min(6, (w.slip - 1.2) * 3) * vs * Math.random() : 0;
      const up = (0.6 + Math.random() * (1.2 + speed * 0.05)) * vs * (kind === Kind.Grass ? 1.2 : kind === Kind.Speck ? 0.6 : 1);
      this.vel[i * 3] = vx * keep - fz * side - fx * fling;
      this.vel[i * 3 + 1] = up + fling * 0.4;
      this.vel[i * 3 + 2] = vz * keep + fx * side - fz * fling;
      this.life[i] = kind === Kind.Speck ? 0.4 + Math.random() * 0.4 : kind === Kind.Grass ? 1.2 + Math.random() * 1.2 : 0.8 + Math.random() * 0.9;
      this.ground[i] = w.y;
    }
    if (this.acc > 4) this.acc = 4;
  }

  update(dt: number): void {
    if (dt <= 0) return;
    let alive = false;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      alive = true;
      this.life[i] -= dt;
      const j = i * 3;
      const kind = this.kind[i] as Kind;
      // arrasto e gravidade aparente de cada tipo (a relva esvoaça, o pó quase flutua)
      const drag = Math.exp(-dt * (kind === Kind.Grass ? 3.5 : kind === Kind.Speck ? 5 : kind === Kind.Gravel ? 0.15 : 0.6));
      const g = GRAVITY * (kind === Kind.Grass ? 0.45 : kind === Kind.Speck ? 0.12 : 1);
      this.vel[j] *= drag;
      this.vel[j + 2] *= drag;
      this.vel[j + 1] = this.vel[j + 1] * (kind === Kind.Grass || kind === Kind.Speck ? drag : 1) - g * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.spin[i] !== 0) this.shape[i * 2 + 1] += this.spin[i] * dt;
      if (this.pos[j + 1] < this.ground[i]) {
        this.pos[j + 1] = this.ground[i] + 0.002 * this.scale;
        if (kind === Kind.Gravel && this.vel[j + 1] < -0.8) {
          // ressalta, perde energia
          this.vel[j + 1] *= -0.35;
          this.vel[j] *= 0.6;
          this.vel[j + 2] *= 0.6;
        } else {
          // no chão: fica parado até acabar a vida (e some)
          this.vel[j] = this.vel[j + 1] = this.vel[j + 2] = 0;
          this.spin[i] = 0;
          this.life[i] = Math.min(this.life[i], kind === Kind.Speck ? 0.05 : 0.5);
        }
      }
      if (this.life[i] <= 0) this.pos[j + 1] = -1000;
    }
    this.points.visible = alive;
    if (alive) {
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.color.needsUpdate = true;
      this.geo.attributes.psize.needsUpdate = true;
      this.geo.attributes.shape.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
