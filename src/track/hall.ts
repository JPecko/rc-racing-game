import type { HallDef, Track } from './track';

/**
 * Referencial de um pavilhão parcial (TrackVenue.hall): u ao longo de `dir` (0..w) e
 * v 90° à direita dele (0..d), a partir do canto `at`.
 */
export function hallLocal(h: HallDef, x: number, z: number): [number, number] {
  const dx = x - h.at[0];
  const dz = z - h.at[1];
  return [dx * h.dir[0] + dz * h.dir[1], -dx * h.dir[1] + dz * h.dir[0]];
}

export function hallWorld(h: HallDef, u: number, v: number): [number, number] {
  return [h.at[0] + u * h.dir[0] - v * h.dir[1], h.at[1] + u * h.dir[1] + v * h.dir[0]];
}

/** rotação em Y do referencial (o eixo x local passa a `dir`) */
export function hallRotation(h: HallDef): number {
  return Math.atan2(-h.dir[1], h.dir[0]);
}

/**
 * Quanto o ponto está dentro do pavilhão: 0 fora, 1 a mais de `soft` m das paredes por
 * dentro; pelo meio, a transição das portas (para a luz).
 */
export function hallInside(h: HallDef, x: number, z: number, soft = 3): number {
  const [u, v] = hallLocal(h, x, z);
  const d = Math.min(u, h.w - u, v, h.d - v);
  return Math.max(0, Math.min(1, d / soft + 0.5));
}

/** porta numa parede: parede 0 norte (v = 0), 1 leste (u = w), 2 sul (v = d), 3 oeste (u = 0); `t` ao longo dela */
export interface HallDoor {
  wall: 0 | 1 | 2 | 3;
  t0: number;
  t1: number;
}

/**
 * Portas onde a pista atravessa as paredes: em cada passagem, a largura da pista até às
 * barreiras dos dois lados, mais as próprias barreiras e folga, medida ao longo da parede.
 */
export function hallDoors(h: HallDef, track: Track): HallDoor[] {
  const doors: HallDoor[] = [];
  const inside = (i: number) => {
    const [u, v] = hallLocal(h, track.px[i], track.pz[i]);
    return u > 0 && u < h.w && v > 0 && v < h.d;
  };
  const n = track.count;
  let prev = inside(n - 1);
  for (let i = 0; i < n; i++) {
    const now = inside(i);
    if (now !== prev) {
      const [u, v] = hallLocal(h, track.px[i], track.pz[i]);
      const dist = [v, h.w - u, h.d - v, u];
      const wall = dist.indexOf(Math.min(...dist)) as 0 | 1 | 2 | 3;
      const t = wall === 0 || wall === 2 ? u : v;
      // ângulo entre a pista e a parede: a abertura é a largura / seno
      const [tu, tv] = [track.tx[i] * h.dir[0] + track.tz[i] * h.dir[1], -track.tx[i] * h.dir[1] + track.tz[i] * h.dir[0]];
      const across = Math.max(0.5, Math.abs(wall === 0 || wall === 2 ? tv : tu));
      const R = track.disc.track.barrierRadius;
      const half = (Math.max(track.barrierAt(i, 1), track.barrierAt(i, -1)) + 2 * R + 0.6) / across;
      doors.push({ wall, t0: t - half, t1: t + half });
    }
    prev = now;
  }
  // portas quase encostadas na mesma parede ficam uma só abertura (um portão largo)
  doors.sort((a, b) => a.wall - b.wall || a.t0 - b.t0);
  const out: HallDoor[] = [];
  for (const d of doors) {
    const last = out[out.length - 1];
    if (last && last.wall === d.wall && d.t0 - last.t1 < 2) last.t1 = Math.max(last.t1, d.t1);
    else out.push({ ...d });
  }
  return out;
}
