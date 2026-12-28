import type { Car } from './car';
import type { Track, TrackQuery } from '../track/track';

const corners: number[] = new Array(8).fill(0);
const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };

/**
 * Colisão dos cantos do chassis com as barreiras laterais da pista.
 * Devolve a maior velocidade de impacto (m/s), útil para som/efeitos.
 */
export function collideWithBarriers(car: Car, track: Track, hint: number): number {
  const hw = track.halfWidth;
  car.corners(corners);
  let hit = 0;
  for (let k = 0; k < 4; k++) {
    const x = corners[k * 2];
    const z = corners[k * 2 + 1];
    track.query(x, z, hint, q);
    const lat = q.lateral;
    if (Math.abs(lat) <= hw) continue;
    const s = Math.sign(lat);
    // normal aponta para dentro da pista
    const nx = -track.leftX(q.index) * s;
    const nz = -track.leftZ(q.index) * s;
    const vn = car.vx * nx + car.vz * nz;
    hit = Math.max(hit, -vn);
    car.collide(x, z, nx, nz, Math.abs(lat) - hw, 0.3, 0.25);
    car.corners(corners);
  }
  return hit;
}
