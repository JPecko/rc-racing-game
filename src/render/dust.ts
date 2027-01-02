import * as THREE from 'three';
import { DUST_LIGHT } from './fx/dustVolumetric';
import type { Surface } from '../physics/surfaces';
import { FX } from './fx/settings';
import { VolumetricDust } from './fx/dustVolumetric';

const MAX = 700;

/**
 * Partículas de pó levantadas pelas rodas quando deslizam ou aceleram.
 * Cada partícula guarda a cor do piso onde nasceu (pistas mistas: cada roda levanta o
 * pó do seu piso), é iluminada de forma simples (mais clara em cima, do lado do sol)
 * e cresce/esbate-se ao subir.
 *
 * Com `FX.volumetricDust` ligado, o pó passa a nuvens volumétricas iluminadas pelo
 * sol (ver `fx/dustVolumetric.ts`); a API para o jogo é a mesma e `points` continua
 * a ser a única raiz na cena (para `hideFromReflections`).
 */
export class Dust {
  readonly points: THREE.Object3D;
  private readonly volumetric: VolumetricDust | null = FX.volumetricDust ? new VolumetricDust() : null;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 3);
  private readonly life = new Float32Array(MAX);
  private readonly maxLife = new Float32Array(MAX);
  private readonly alpha = new Float32Array(MAX);
  private readonly size = new Float32Array(MAX);
  private readonly seed = new Float32Array(MAX);
  private next = 0;
  /** escala das nuvens (disciplina: `fx.dustSize`; 1 = RC): tamanho, espalhamento, velocidade e crescimento */
  scale = 1;
  private readonly grow = new Float32Array(MAX);
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly color = new THREE.Color('#c49a74');
  /** cor do pó de cada piso (para não converter a cor a cada partícula) */
  private readonly surfaceColors = new Map<string, THREE.Color>();

  constructor() {
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    this.geo.setAttribute('pcolor', new THREE.BufferAttribute(this.col, 3));
    this.geo.setAttribute('seed', new THREE.BufferAttribute(this.seed, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { scale: { value: 600 }, light: { value: 1.25 }, lightScale: { value: DUST_LIGHT.scale } },
      vertexShader: /* glsl */ `
        attribute float alpha;
        attribute float size;
        attribute float seed;
        attribute vec3 pcolor;
        varying float vAlpha;
        varying float vSeed;
        varying vec3 vColor;
        uniform float scale;
        void main() {
          vAlpha = alpha;
          vSeed = seed;
          vColor = pcolor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 lightScale; // a luz do sítio (fx/dustVolumetric.ts: DUST_LIGHT)
        uniform float light;
        varying float vAlpha;
        varying float vSeed;
        varying vec3 vColor;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float d = length(p);
          if (d > 0.5) discard;
          // nuvem irregular: lóbulos que variam por partícula
          float a = atan(p.y, p.x);
          float lobes = 0.08 * sin(a * 3.0 + vSeed * 6.28) + 0.05 * sin(a * 5.0 - vSeed * 11.0);
          float m = smoothstep(0.5 + lobes * 0.5, 0.05, d + lobes);
          // iluminação barata: topo (p.y < 0 em gl_PointCoord) mais claro
          float shade = mix(1.08, 0.78, gl_PointCoord.y);
          vec3 c = vColor * light * shade;
          gl_FragColor = vec4(c * lightScale, vAlpha * m);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    if (this.volumetric) {
      this.points = this.volumetric.mesh;
    } else {
      this.points = new THREE.Points(this.geo, this.mat);
      this.points.frustumCulled = false;
    }
  }

  /** cor das próximas partículas (a do piso sob o carro) */
  setColor(c: string): void {
    this.color.set(c);
  }

  setViewportHeight(h: number): void {
    this.mat.uniforms.scale.value = h * 0.9;
  }

  /** `surface`: piso onde a partícula nasce (por omissão, a cor de `setColor`) */
  emit(x: number, y: number, z: number, vx: number, vz: number, amount: number, surface?: Surface): void {
    let color = this.color;
    if (surface) {
      color = this.surfaceColors.get(surface.id) ?? new THREE.Color(surface.dustColor);
      this.surfaceColors.set(surface.id, color);
    }
    if (this.volumetric) {
      this.volumetric.emit(x, y, z, vx, vz, amount, color, this.scale);
      return;
    }
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    const k = this.scale;
    this.pos[i * 3] = x + (Math.random() - 0.5) * 0.04 * k;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.04 * k;
    this.vel[i * 3] = vx * 0.25 + (Math.random() - 0.5) * 0.6 * k;
    this.vel[i * 3 + 1] = (0.3 + Math.random() * 0.5 * amount) * k;
    this.vel[i * 3 + 2] = vz * 0.25 + (Math.random() - 0.5) * 0.6 * k;
    this.maxLife[i] = this.life[i] = 0.7 + Math.random() * 1.0;
    this.size[i] = (0.05 + Math.random() * 0.06) * k;
    this.grow[i] = 0.32 * k;
    this.seed[i] = Math.random();
    const v = 0.9 + Math.random() * 0.2;
    this.col[i * 3] = color.r * v;
    this.col[i * 3 + 1] = color.g * v;
    this.col[i * 3 + 2] = color.b * v;
  }

  update(dt: number): void {
    if (this.volumetric) {
      this.volumetric.update(dt);
      return;
    }
    const drag = Math.exp(-dt * 2.5);
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      this.vel[i * 3] *= drag;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * drag - 0.12 * dt;
      this.vel[i * 3 + 2] *= drag;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] = Math.max(0.01, this.pos[i * 3 + 1] + this.vel[i * 3 + 1] * dt);
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] += dt * this.grow[i];
      this.alpha[i] = 0.4 * k * k * Math.min(1, (this.maxLife[i] - this.life[i]) * 10);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.alpha.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
    this.geo.attributes.pcolor.needsUpdate = true;
    this.geo.attributes.seed.needsUpdate = true;
  }
}
