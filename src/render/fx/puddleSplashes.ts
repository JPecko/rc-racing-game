import * as THREE from 'three';
import { hideFromReflections } from '../reflections';

/** máximo de gotas no ar ao mesmo tempo (um só Points para todas as poças) */
const MAX = 600;
const GRAVITY = 9.8;
/** velocidade da roda (m/s) a partir da qual a água salpica */
const MIN_SPEED = 0.7;

/**
 * Salpicos: gotas atiradas para cima e para os lados quando uma roda passa
 * depressa por uma poça; caem com a gravidade e desaparecem ao voltar ao
 * nível da água (e, se caírem numa poça, fazem uma ondinha). Atualizadas no
 * CPU; só as vivas se desenham (drawRange), por isso parado não custa nada.
 */
export class PuddleSplashes {
  readonly points: THREE.Points;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 4);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly life = new Float32Array(MAX);
  /** altura da água de onde saiu cada gota (onde volta a cair) */
  private readonly floor = new Float32Array(MAX);
  private count = 0;
  /** fração de gota por emitir (para taxas baixas a muitas imagens por segundo) */
  private carry = 0;
  private readonly geo = new THREE.BufferGeometry();

  constructor() {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({
      size: 0.015,
      sizeAttenuation: true,
      map: dropTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.name = 'puddle-splashes';
    hideFromReflections(this.points);
  }

  clear(): void {
    this.count = 0;
    this.geo.setDrawRange(0, 0);
  }

  /**
   * Uma roda dentro de água a `speed` m/s: lança gotas em (x, y, z), com parte
   * da velocidade do carro, para cima e para fora (`sx`, `sz` = lado da roda).
   * Ao entrar na poça sai um esguicho maior.
   */
  emit(dt: number, x: number, y: number, z: number, vx: number, vz: number, sx: number, sz: number, speed: number, entering: boolean): void {
    if (speed < MIN_SPEED) return;
    const s = Math.min(speed, 9);
    this.carry += (s - MIN_SPEED) * 55 * dt + (entering ? 8 + s * 4 : 0);
    let n = Math.floor(this.carry);
    this.carry -= n;
    while (n-- > 0 && this.count < MAX) {
      const i = this.count++;
      const fwd = 0.15 + Math.random() * 0.5;
      const out = (0.06 + Math.random() * 0.2) * s * (Math.random() < 0.15 ? -0.4 : 1);
      const up = 0.25 + (0.1 + Math.random() * 0.13) * s;
      this.pos[i * 3] = x + (Math.random() - 0.5) * 0.03;
      this.pos[i * 3 + 1] = y + 0.005;
      this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.03;
      this.vel[i * 3] = vx * fwd + sx * out + (Math.random() - 0.5) * 0.3;
      this.vel[i * 3 + 1] = up;
      this.vel[i * 3 + 2] = vz * fwd + sz * out + (Math.random() - 0.5) * 0.3;
      this.life[i] = 0;
      this.floor[i] = y;
      // água barrenta: acinzentada, meio transparente
      const shade = 0.5 + Math.random() * 0.25;
      this.col[i * 4] = shade;
      this.col[i * 4 + 1] = shade * 0.95;
      this.col[i * 4 + 2] = shade * 0.88;
      this.col[i * 4 + 3] = 0.55 + Math.random() * 0.3;
    }
  }

  /** move as gotas; `landed(x, z)` é chamada onde cada uma volta à água */
  update(dt: number, landed: (x: number, z: number) => boolean): void {
    if (this.count === 0) return;
    const p = this.pos, v = this.vel;
    const drag = Math.exp(-1.2 * dt);
    for (let i = 0; i < this.count; ) {
      v[i * 3] *= drag;
      v[i * 3 + 2] *= drag;
      v[i * 3 + 1] -= GRAVITY * dt;
      p[i * 3] += v[i * 3] * dt;
      p[i * 3 + 1] += v[i * 3 + 1] * dt;
      p[i * 3 + 2] += v[i * 3 + 2] * dt;
      this.life[i] += dt;
      if ((p[i * 3 + 1] < this.floor[i] && v[i * 3 + 1] < 0) || this.life[i] > 2) {
        if (this.life[i] <= 2) landed(p[i * 3], p[i * 3 + 2]);
        this.kill(i);
        continue; // a última gota veio para este lugar
      }
      i++;
    }
    this.geo.setDrawRange(0, this.count);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  /** tira a gota i trocando-a pela última */
  private kill(i: number): void {
    const last = --this.count;
    if (i === last) return;
    for (let k = 0; k < 3; k++) {
      this.pos[i * 3 + k] = this.pos[last * 3 + k];
      this.vel[i * 3 + k] = this.vel[last * 3 + k];
    }
    for (let k = 0; k < 4; k++) this.col[i * 4 + k] = this.col[last * 4 + k];
    this.life[i] = this.life[last];
    this.floor[i] = this.floor[last];
  }
}

/** gota redonda e suave (pequena textura feita num canvas) */
function dropTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
