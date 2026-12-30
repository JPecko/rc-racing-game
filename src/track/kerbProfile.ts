import type { Track } from './track';

/**
 * Perfil transversal dos corretores (o mesmo para a física e para a malha):
 * `u` = 0 na borda de dentro (do lado da pista) até 1 na borda de fora.
 *  - rampa curta e arredondada nos primeiros 20% (a aresta que os pneus atacam)
 *  - topo quase plano, a descair ligeiramente para fora (escoa a água)
 *  - na borda de fora acaba (o chão de fora está ao nível do asfalto)
 * Nas pontas de cada corretor a altura sobe aos poucos (`kerbTaper`), sem degrau.
 * Devolve a fração da altura máxima (`disc.track.kerbHeight`).
 */
export function kerbProfile(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < 0.2) {
    const t = u / 0.2;
    return t * t * (3 - 2 * t);
  }
  return 1 - 0.15 * ((u - 0.2) / 0.8);
}

/** altura (m) do corretor na amostra `index`, a `lateral` m do eixo (+ = esquerda); 0 fora dele */
export function kerbHeightAt(track: Track, index: number, lateral: number): number {
  const n = track.count;
  const side = track.kerbSide[((index % n) + n) % n];
  if (side === 0) return 0;
  const w = track.disc.track.kerbWidth;
  const u = (lateral * side - (track.halfWidth - w)) / w;
  return kerbProfile(u) * track.disc.track.kerbHeight * kerbTaper(track)[((index % n) + n) % n];
}

const tapers = new WeakMap<Track, Float32Array>();

/** rampa das pontas (0–1) em cada amostra: sobe em ~0,6 larguras do corretor a partir de cada ponta */
export function kerbTaper(track: Track): Float32Array {
  let t = tapers.get(track);
  if (t) return t;
  const n = track.count;
  const spacing = track.length / n;
  const ramp = Math.max(spacing, track.disc.track.kerbWidth * 0.6);
  t = new Float32Array(n);
  for (const k of track.kerbs) {
    const len = (((k.to - k.from) % n) + n) % n;
    for (let j = 0; j <= len; j++) {
      const i = (k.from + j) % n;
      const d = Math.min(j, len - j) * spacing;
      const x = Math.min(1, d / ramp);
      t[i] = Math.max(t[i], x * x * (3 - 2 * x));
    }
  }
  tapers.set(track, t);
  return t;
}
