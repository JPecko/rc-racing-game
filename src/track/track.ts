import { SURFACES, type Surface, type SurfaceId } from '../physics/surfaces';

/**
 * Definição de uma pista, em dados puros (serializável) — é este o formato
 * que um futuro editor de pistas irá produzir.
 *
 * Coordenadas em metros no plano XZ do mundo. A pista é um circuito fechado
 * definido por pontos de controlo de uma spline Catmull-Rom.
 * O sentido de corrida é o da ordem dos pontos; a meta fica no primeiro ponto.
 */
export interface TrackDef {
  id: string;
  name: string;
  points: [number, number][];
  /** largura da pista em metros (de barreira a barreira) */
  width: number;
  defaultSurface: SurfaceId;
  /** zonas de piso diferente, em fração da volta (0..1) */
  zones?: { from: number; to: number; surface: SurfaceId }[];
  /** onde fica o palanque dos pilotos (para a câmara "palanque") */
  driverStand?: [number, number];
}

export interface TrackQuery {
  index: number;
  /** distância lateral ao eixo, positiva para a esquerda do sentido de corrida */
  lateral: number;
  /** distância percorrida ao longo da volta (m) */
  distance: number;
}

const SAMPLE_SPACING = 0.2;

export class Track {
  readonly def: TrackDef;
  readonly halfWidth: number;
  /** amostras do eixo, espaçadas uniformemente */
  readonly px: Float64Array;
  readonly pz: Float64Array;
  /** tangente unitária no sentido de corrida */
  readonly tx: Float64Array;
  readonly tz: Float64Array;
  readonly dist: Float64Array;
  readonly count: number;
  readonly length: number;
  private readonly surfaceIdx: Surface[];

  constructor(def: TrackDef) {
    this.def = def;
    this.halfWidth = def.width / 2;

    // 1) amostragem densa da spline
    const dense = sampleCatmullRom(def.points, 40);
    // 2) reamostragem com espaçamento constante
    const cum: number[] = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1];
      const b = dense[i % dense.length];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = cum[cum.length - 1];
    const n = Math.round(total / SAMPLE_SPACING);
    const step = total / n;
    this.count = n;
    this.length = total;
    this.px = new Float64Array(n);
    this.pz = new Float64Array(n);
    this.tx = new Float64Array(n);
    this.tz = new Float64Array(n);
    this.dist = new Float64Array(n);
    let seg = 0;
    for (let i = 0; i < n; i++) {
      const s = i * step;
      while (cum[seg + 1] < s) seg++;
      const a = dense[seg];
      const b = dense[(seg + 1) % dense.length];
      const f = (s - cum[seg]) / (cum[seg + 1] - cum[seg] || 1);
      this.px[i] = a[0] + (b[0] - a[0]) * f;
      this.pz[i] = a[1] + (b[1] - a[1]) * f;
      this.dist[i] = s;
    }
    for (let i = 0; i < n; i++) {
      const p = (i - 1 + n) % n;
      const q = (i + 1) % n;
      const dx = this.px[q] - this.px[p];
      const dz = this.pz[q] - this.pz[p];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l;
      this.tz[i] = dz / l;
    }

    // 3) piso por amostra
    const def0 = SURFACES[def.defaultSurface];
    this.surfaceIdx = new Array(n).fill(def0);
    for (const z of def.zones ?? []) {
      for (let i = 0; i < n; i++) {
        const f = i / n;
        const inside = z.from <= z.to ? f >= z.from && f < z.to : f >= z.from || f < z.to;
        if (inside) this.surfaceIdx[i] = SURFACES[z.surface];
      }
    }
  }

  surfaceAt(index: number): Surface {
    return this.surfaceIdx[((index % this.count) + this.count) % this.count];
  }

  /** vetor "esquerda" da pista na amostra i (perpendicular à tangente) */
  leftX(i: number): number {
    return this.tz[i];
  }
  leftZ(i: number): number {
    return -this.tx[i];
  }

  /**
   * Ponto do eixo mais próximo de (x, z). Com `hint` >= 0 procura só numa
   * janela à volta dessa amostra (evita saltar para outra parte da pista
   * quando duas secções passam perto uma da outra).
   */
  query(x: number, z: number, hint: number, out: TrackQuery): TrackQuery {
    const n = this.count;
    let best = -1;
    let bestD = Infinity;
    if (hint >= 0) {
      const w = 60; // ±12 m
      for (let k = -w; k <= w; k++) {
        const i = (hint + k + n) % n;
        const dx = x - this.px[i];
        const dz = z - this.pz[i];
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    } else {
      for (let i = 0; i < n; i++) {
        const dx = x - this.px[i];
        const dz = z - this.pz[i];
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    const dx = x - this.px[best];
    const dz = z - this.pz[best];
    out.index = best;
    out.lateral = dx * this.leftX(best) + dz * this.leftZ(best);
    out.distance = this.dist[best] + dx * this.tx[best] + dz * this.tz[best];
    return out;
  }

  /** ângulo de orientação (yaw, convenção do carro) da pista na amostra i */
  headingAt(i: number): number {
    // frente do carro = (cos ψ, -sin ψ)
    return Math.atan2(-this.tz[i], this.tx[i]);
  }
}

/** Catmull-Rom uniforme, circuito fechado */
function sampleCatmullRom(pts: [number, number][], perSegment: number): [number, number][] {
  const out: [number, number][] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let k = 0; k < perSegment; k++) {
      const t = k / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const c = (a: number, b: number, c_: number, d: number) =>
        0.5 * (2 * b + (-a + c_) * t + (2 * a - 5 * b + 4 * c_ - d) * t2 + (-a + 3 * b - 3 * c_ + d) * t3);
      out.push([c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  return out;
}
