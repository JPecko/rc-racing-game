import type { SurfaceId } from '../../physics/surfaces';
import type { Track, TrackQuery } from '../../track/track';

/**
 * Onde ficam as poças de uma pista e que forma têm. Dados puros (sem three.js),
 * deterministas por id da pista: a mesma pista tem sempre as mesmas poças.
 */
export interface PuddleSpot {
  /** centro no mundo (m) */
  x: number;
  z: number;
  /** altura do piso no sítio (m) */
  y: number;
  /** raio "nominal" da água (m); a forma é irregular à volta disto */
  radius: number;
  /** meia largura do quadrado que cobre a água e a orla molhada (m) */
  half: number;
  /** amostra da pista mais próxima */
  index: number;
  /** distância lateral ao eixo (m, + = esquerda) */
  lateral: number;
  /** piso onde está (para a cor da água barrenta e da orla) */
  surface: SurfaceId;
  /** semente da forma */
  seed: number;
}

/** pisos onde a água pode ficar (terra batida, terra solta, relva) */
const WET_SURFACES: ReadonlySet<SurfaceId> = new Set<SurfaceId>(['clay', 'looseDirt', 'grass']);
/** raio da barreira (como em trackMesh): o piso da pista vai até halfWidth + isto */
const BARRIER_R = 0.07;
/** raio mínimo e máximo das poças (m) — o carro tem 28 cm entre eixos */
const R_MIN = 0.22;
const R_MAX = 0.55;
/** meia largura do quadrado em relação ao raio (lóbulos + orla molhada) */
export const HALF_PER_RADIUS = 2.0;

/** gerador pseudo-aleatório pequeno e determinista (mulberry32) */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Escolhe as poças da pista. Só em terra/relva (nunca em asfalto, alcatifa ou
 * corretores), longe da ponte, das rampas e do túnel, longe da meta e de
 * outros troços da pista que passem perto. Metade fica na faixa de corrida,
 * a outra metade encostada à barreira (meio dentro, meio fora).
 */
export function placePuddles(track: Track): PuddleSpot[] {
  // disciplinas sem poças (kart v1)
  if (!track.disc.fx.puddles) return [];
  const n = track.count;
  const step = track.length / n;
  const hw = track.halfWidth;
  let wet = 0;
  for (let i = 0; i < n; i++) if (WET_SURFACES.has(track.surfaceAt(i).id)) wet++;
  const wetLength = wet * step;
  if (wetLength < 8) return [];
  // pista toda de terra/relva: até 6; pista mista (ex.: Grand Slam) só um par nos troços de terra
  const mixed = wet < n * 0.9;
  const target = mixed ? Math.max(2, Math.min(3, Math.round(wetLength / 90))) : Math.max(3, Math.min(6, Math.round(wetLength / 32)));

  const rnd = mulberry32(hashString(track.def.id) ^ 0x9e3779b9);
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const spots: PuddleSpot[] = [];
  // índices proibidos: ponte + rampas, túnel (com margem)
  const banned = new Uint8Array(n);
  const margin = Math.round(3 / step);
  for (const c of track.crossings) {
    for (const [a, b] of [[c.deckFrom, c.deckTo], [c.tunnelFrom, c.tunnelTo]]) {
      for (let i = (a - margin + n) % n; i !== (b + margin) % n; i = (i + 1) % n) banned[i] = 1;
    }
  }

  for (let attempt = 0; attempt < 400 && spots.length < target; attempt++) {
    const i = Math.floor(rnd() * n);
    const radius = R_MIN + (R_MAX - R_MIN) * rnd() * rnd();
    const atEdge = spots.length % 2 === 1;
    const side = rnd() < 0.5 ? 1 : -1;
    // na faixa: não demasiado colada à barreira; na borda: o centro perto da barreira, a água passa por baixo dela
    const lateral = atEdge ? side * (hw - radius * (0.15 + 0.45 * rnd())) : (rnd() * 2 - 1) * Math.max(0, hw - radius * 1.4);
    if (banned[i] || track.along(i, 0) < 6) continue;
    const x = track.px[i] + track.leftX(i) * lateral;
    const z = track.pz[i] + track.leftZ(i) * lateral;
    const y = track.py[i];
    const half = radius * HALF_PER_RADIUS;
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < s.half + half + 1.5)) continue;
    if (!footprintOk(track, i, x, z, y, half, q)) continue;
    spots.push({ x, z, y: y + 0.002, radius, half, index: i, lateral, surface: track.surfaceAtLateral(i, lateral).id, seed: Math.floor(rnd() * 1e9) });
  }
  return spots;
}

/**
 * A área da poça (círculo de raio `half`) tem de estar toda em piso molhável,
 * plana e à mesma altura, e sem outro troço da pista por perto (curvas em
 * gancho, cruzamentos): o ponto do eixo mais próximo no plano tem de ser
 * sempre o mesmo troço.
 */
function footprintOk(track: Track, i: number, x: number, z: number, y: number, half: number, q: TrackQuery): boolean {
  const reach = track.halfWidth + BARRIER_R;
  for (let ring = 0; ring <= 3; ring++) {
    const r = (half * ring) / 3;
    const k = ring === 0 ? 1 : 6 + ring * 4;
    for (let a = 0; a < k; a++) {
      const ang = (a / k) * Math.PI * 2;
      const px = x + Math.cos(ang) * r;
      const pz = z + Math.sin(ang) * r;
      track.query(px, pz, -1, q);
      if (track.along(q.index, i) > 4) return false;
      if (Math.abs(track.py[q.index] - y) > 0.002 || Math.abs(track.grade[q.index]) > 0.002) return false;
      // fora da barreira: chão em volta (só se a pista ao lado também for terra/relva)
      const lat = Math.abs(q.lateral) < reach ? q.lateral : Math.sign(q.lateral) * (track.halfWidth - 0.4);
      const s = track.surfaceAtLateral(q.index, lat);
      if (!WET_SURFACES.has(s.id)) return false;
      if (Math.abs(q.lateral) > reach + 0.9) return false;
    }
  }
  return true;
}

/** ruído de valor 2D suave (para a forma das poças) */
function valueNoise(seed: number): (x: number, y: number) => number {
  const hash = (ix: number, iy: number) => {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  return (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

/**
 * Campo da forma da poça numa grelha N×N que cobre o quadrado [−half, half]²
 * (linha j = z decrescente, como a textura no plano): > 0 dentro de água,
 * entre ~−0,4 e 0 na orla molhada. Feita de uma elipse principal e alguns
 * lóbulos, com ruído na borda para não parecer um círculo.
 */
export function puddleShape(spot: PuddleSpot, N: number): Float32Array {
  const rnd = mulberry32(spot.seed);
  const R = spot.radius;
  const blobs: { cx: number; cz: number; rx: number; rz: number; c: number; s: number }[] = [];
  const ang0 = rnd() * Math.PI;
  blobs.push({ cx: 0, cz: 0, rx: R, rz: R * (0.55 + 0.35 * rnd()), c: Math.cos(ang0), s: Math.sin(ang0) });
  const lobes = 2 + Math.floor(rnd() * 3);
  for (let k = 0; k < lobes; k++) {
    const a = rnd() * Math.PI * 2;
    const d = R * (0.35 + 0.35 * rnd());
    const ang = rnd() * Math.PI;
    const r = R * (0.35 + 0.3 * rnd());
    blobs.push({ cx: Math.cos(a) * d, cz: Math.sin(a) * d, rx: r, rz: r * (0.6 + 0.4 * rnd()), c: Math.cos(ang), s: Math.sin(ang) });
  }
  const noise = valueNoise(spot.seed ^ 0x5bd1e995);
  const out = new Float32Array(N * N);
  const H = spot.half;
  for (let j = 0; j < N; j++) {
    const lz = H - ((j + 0.5) / N) * 2 * H;
    for (let i = 0; i < N; i++) {
      const lx = ((i + 0.5) / N) * 2 * H - H;
      let f = -10;
      for (const b of blobs) {
        const dx = lx - b.cx, dz = lz - b.cz;
        const u = (dx * b.c + dz * b.s) / b.rx;
        const v = (-dx * b.s + dz * b.c) / b.rz;
        f = Math.max(f, 1 - (u * u + v * v));
      }
      const nx = lx / R;
      const nz = lz / R;
      f += 0.32 * (noise(nx * 2.2, nz * 2.2) - 0.5) + 0.14 * (noise(nx * 5.5 + 7, nz * 5.5 + 3) - 0.5);
      // apagar junto às bordas do quadrado (a orla nunca é cortada a direito)
      const e = Math.max(Math.abs(lx), Math.abs(lz)) / H;
      if (e > 0.8) {
        const t = Math.min(1, (e - 0.8) / 0.2);
        f = f * (1 - t) - 0.95 * t;
      }
      out[j * N + i] = f;
    }
  }
  return out;
}
