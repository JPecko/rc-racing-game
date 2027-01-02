import type { Track } from './track';

/**
 * Trajetória ideal aproximada e perfil de velocidade.
 * Serve ao piloto automático de validação (scripts/bot-lap.ts) e, no futuro,
 * aos oponentes controlados pelo computador.
 */
export interface RacingLine {
  /** desvio lateral ao eixo em cada amostra da pista (m, + = esquerda) */
  offset: Float64Array;
  x: Float64Array;
  z: Float64Array;
  /** curvatura com sinal da trajetória (1/m, + = esquerda) */
  curvature: Float64Array;
  /** comprimento de cada troço i → i+1 (m) */
  ds: Float64Array;
  length: number;
  /** amostras de cada lado na média da curvatura do perfil de velocidade */
  smooth: number;
}

/**
 * Suaviza a trajetória dentro da pista (relaxação iterativa: cada ponto
 * aproxima-se do ponto médio dos vizinhos, o que minimiza a curvatura).
 * `margin` é a distância mínima do centro do carro à barreira.
 */
export function computeRacingLine(track: Track, margin = 0.35, iterations = 600): RacingLine {
  const n = track.count;
  // barreira no limite do asfalto (pistas cobertas, sem escapatória): ninguém encosta a
  // roda ao muro de pneus — o centro do kart fica a meia largura + 0,6 m da barreira, e mais
  // se o kart for mais comprido (nos ganchos os cantos de trás varrem para dentro); 125: ~1,3 m,
  // o elétrico, com o para-choques à volta, ~1,9 m
  const k = track.disc.kart;
  const clear = k ? k.halfWidth + 0.6 + Math.max(0, k.halfLength - 0.93) * 5 : 1.3;
  const wall = track.disc.id === 'kart' ? track.barrierHalf - clear : Infinity;
  // margem de asfalto até à barreira (pistas cobertas como o Montijo): a barreira de cada
  // amostra, que encolhe entre troços próximos e no interior das curvas apertadas
  // (Track.barrierAt). Com escapatória de relva fica a regra geral: o kart não vai à relva.
  const perSample = track.disc.id === 'kart' && track.def.runoff?.surface === 'asphalt';
  const limL = new Float64Array(n);
  const limR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    limL[i] = Math.min(track.halfWidth - margin, perSample ? track.barrierAt(i, 1) - clear : wall);
    limR[i] = Math.min(track.halfWidth - margin, perSample ? track.barrierAt(i, -1) - clear : wall);
  }
  const off = new Float64Array(n);
  // vizinhos a ±1,2 m no RC; à escala da disciplina (kart: ±4,8 m), senão a trajetória
  // de uma pista larga fica aos solavancos onde encosta às bordas
  const sc = track.disc.track.curvatureWindow;
  const span = Math.max(2, Math.round((1.2 * sc) / (track.length / n)));
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < n; i++) {
      const a = (i - span + n) % n;
      const b = (i + span) % n;
      const ax = track.px[a] + track.leftX(a) * off[a];
      const az = track.pz[a] + track.leftZ(a) * off[a];
      const bx = track.px[b] + track.leftX(b) * off[b];
      const bz = track.pz[b] + track.leftZ(b) * off[b];
      const mx = (ax + bx) / 2 - track.px[i];
      const mz = (az + bz) / 2 - track.pz[i];
      const target = mx * track.leftX(i) + mz * track.leftZ(i);
      off[i] = Math.max(-limR[i], Math.min(limL[i], off[i] + (target - off[i]) * 0.5));
    }
  }
  return lineFromOffset(track, off);
}

export function lineFromOffset(track: Track, offset: Float64Array): RacingLine {
  const n = track.count;
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = track.px[i] + track.leftX(i) * offset[i];
    z[i] = track.pz[i] + track.leftZ(i) * offset[i];
  }
  const ds = new Float64Array(n);
  let length = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    ds[i] = Math.hypot(x[j] - x[i], z[j] - z[i]);
    length += ds[i];
  }
  // curvatura pelo círculo que passa por 3 pontos a ±w amostras (RC: ±0,8 m; kart: ±3,2 m)
  const sc = track.disc.track.curvatureWindow;
  const curvature = new Float64Array(n);
  const w = Math.max(1, Math.round((0.8 * sc) / (track.length / n)));
  for (let i = 0; i < n; i++) {
    const a = (i - w + n) % n;
    const b = (i + w) % n;
    const ux = x[i] - x[a], uz = z[i] - z[a];
    const vx = x[b] - x[i], vz = z[b] - z[i];
    const cross = ux * vz - uz * vx;
    const la = Math.hypot(ux, uz), lb = Math.hypot(vx, vz), lc = Math.hypot(x[b] - x[a], z[b] - z[a]);
    // esquerda = (tz, -tx): virar à esquerda dá cross < 0
    curvature[i] = (-2 * cross) / (la * lb * lc || 1);
  }
  // média da curvatura no perfil: ±0,4 m no RC (2 amostras), ±1,6 m no kart
  const smooth = Math.max(2, Math.round((0.4 * sc) / (track.length / n)));
  return { offset, x, z, curvature, ds, length, smooth };
}

export interface SpeedLimits {
  /** aceleração lateral máxima (m/s²) */
  latAccel: number;
  /** desaceleração máxima a travar (m/s²) */
  brakeDecel: number;
  /** aceleração disponível em função da velocidade (m/s²) */
  accel: (v: number) => number;
  topSpeed: number;
}

/**
 * Perfil de velocidade clássico: limite pela curvatura, passagem para trás
 * com o limite de travagem e para a frente com o de aceleração, ambos dentro
 * de uma elipse de atrito (travar em curva tira capacidade lateral).
 */
export function speedProfile(line: RacingLine, lim: SpeedLimits): Float64Array {
  const n = line.curvature.length;
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // curvatura média num pequeno troço (evita picos de ruído)
    const m = line.smooth ?? 2;
    let k = 0;
    for (let d = -m; d <= m; d++) k += Math.abs(line.curvature[(i + d + n) % n]);
    k /= 2 * m + 1;
    v[i] = Math.min(lim.topSpeed, Math.sqrt(lim.latAccel / Math.max(k, 1e-4)));
  }
  const avail = (vi: number, i: number, aMax: number) => {
    const ay = vi * vi * Math.abs(line.curvature[i]);
    const f = Math.min(1, ay / lim.latAccel);
    return aMax * Math.sqrt(Math.max(0.05, 1 - f * f));
  };
  // duas voltas em cada sentido para fechar o circuito
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 2 * n - 1; k >= 0; k--) {
      const i = k % n;
      const j = (i + 1) % n;
      const vb = Math.sqrt(v[j] * v[j] + 2 * avail(v[j], j, lim.brakeDecel) * line.ds[i]);
      if (vb < v[i]) v[i] = vb;
    }
    for (let k = 1; k <= 2 * n; k++) {
      const i = k % n;
      const p = (i - 1 + n) % n;
      const vf = Math.sqrt(v[p] * v[p] + 2 * avail(v[p], p, lim.accel(v[p])) * line.ds[p]);
      if (vf < v[i]) v[i] = vf;
    }
  }
  return v;
}
