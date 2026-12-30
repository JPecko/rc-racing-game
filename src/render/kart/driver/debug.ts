import * as THREE from 'three';

/**
 * Visualizações de depuração do piloto (`?cockpitdebug`): segmentos de reta
 * num único `LineSegments` (cor por vértice, por cima de tudo), dentro do
 * grupo do piloto (referencial do chassis). Capacidade fixa, sem alocações por
 * frame: cada frame começa em `begin()`, desenha e acaba em `end()`.
 */
export class DebugLines {
  readonly object: THREE.LineSegments;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private n = 0;
  private readonly cap: number;
  private readonly c = new THREE.Color();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();

  constructor(cap = 1200) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 6);
    this.col = new Float32Array(cap * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95, toneMapped: false });
    this.object = new THREE.LineSegments(g, m);
    this.object.frustumCulled = false;
    this.object.renderOrder = 999;
  }

  begin(): void {
    this.n = 0;
  }

  line(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number): void {
    if (this.n >= this.cap) return;
    const i = this.n * 6;
    const p = this.pos;
    p[i] = x0;
    p[i + 1] = y0;
    p[i + 2] = z0;
    p[i + 3] = x1;
    p[i + 4] = y1;
    p[i + 5] = z1;
    this.c.setHex(color);
    const c = this.col;
    c[i] = c[i + 3] = this.c.r;
    c[i + 1] = c[i + 4] = this.c.g;
    c[i + 2] = c[i + 5] = this.c.b;
    this.n++;
  }

  seg(a: THREE.Vector3, b: THREE.Vector3, color: number): void {
    this.line(a.x, a.y, a.z, b.x, b.y, b.z, color);
  }

  /** seta de `o` na direção `d` (comprimento |d|) */
  ray(o: THREE.Vector3, d: THREE.Vector3, color: number): void {
    this.b.copy(o).add(d);
    this.seg(o, this.b, color);
    const len = d.length();
    if (len < 1e-4) return;
    // ponta: duas farpas no plano que contém o Y (ou o X se d for vertical)
    this.a.set(0, 1, 0);
    if (Math.abs(d.y) > 0.9 * len) this.a.set(1, 0, 0);
    this.a.cross(d).normalize().multiplyScalar(len * 0.12);
    const bx = this.b.x - d.x * 0.2;
    const by = this.b.y - d.y * 0.2;
    const bz = this.b.z - d.z * 0.2;
    this.line(this.b.x, this.b.y, this.b.z, bx + this.a.x, by + this.a.y, bz + this.a.z, color);
    this.line(this.b.x, this.b.y, this.b.z, bx - this.a.x, by - this.a.y, bz - this.a.z, color);
  }

  /** cruz de meia largura s */
  cross(p: THREE.Vector3, s: number, color: number): void {
    this.line(p.x - s, p.y, p.z, p.x + s, p.y, p.z, color);
    this.line(p.x, p.y - s, p.z, p.x, p.y + s, p.z, color);
    this.line(p.x, p.y, p.z - s, p.x, p.y, p.z + s, color);
  }

  /** arco de raio r à volta do eixo `ax` (unitário), a partir da direção `u` (unitária, ⟂ ax), de a0 a a1 rad */
  arc(c: THREE.Vector3, ax: THREE.Vector3, u: THREE.Vector3, r: number, a0: number, a1: number, color: number, steps = 16): void {
    const vx = ax.y * u.z - ax.z * u.y;
    const vy = ax.z * u.x - ax.x * u.z;
    const vz = ax.x * u.y - ax.y * u.x;
    let px = 0;
    let py = 0;
    let pz = 0;
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      const ca = Math.cos(a) * r;
      const sa = Math.sin(a) * r;
      const x = c.x + u.x * ca + vx * sa;
      const y = c.y + u.y * ca + vy * sa;
      const z = c.z + u.z * ca + vz * sa;
      if (i > 0) this.line(px, py, pz, x, y, z, color);
      px = x;
      py = y;
      pz = z;
    }
  }

  end(): void {
    const g = this.object.geometry;
    // o resto fica degenerado (sem desenhar)
    g.setDrawRange(0, this.n * 2);
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
  }
}

/** cor de verde (0) a vermelho (1) */
export function heat(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  const r = Math.round(255 * Math.min(1, 2 * x));
  const g = Math.round(255 * Math.min(1, 2 * (1 - x)));
  return (r << 16) | (g << 8) | 40;
}
