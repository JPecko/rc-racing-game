import type { Track, TrackQuery } from '../track/track';
import { GHOST_DT, type GhostLap } from './ghost';

/**
 * Referência para o delta em tempo real: para cada distância percorrida na
 * volta, quanto tempo a melhor volta demorou a lá chegar.
 */
export class DeltaRef {
  private readonly dist: number[] = [];
  private readonly time: number[] = [];

  constructor(track: Track, lap: GhostLap) {
    const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
    let hint = -1;
    let maxD = -Infinity;
    for (let f = 0; f < lap.frames.length / 4; f++) {
      track.query(lap.frames[f * 4], lap.frames[f * 4 + 1], hint, q);
      hint = q.index;
      let d = q.distance;
      if (f < 20 && d > track.length * 0.5) d -= track.length;
      if (d <= maxD) continue;
      maxD = d;
      this.dist.push(d);
      this.time.push(f * GHOST_DT);
    }
  }

  timeAt(distance: number): number | null {
    const ds = this.dist;
    if (ds.length < 2 || distance < ds[0] || distance > ds[ds.length - 1]) return null;
    let lo = 0;
    let hi = ds.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ds[mid] <= distance) lo = mid;
      else hi = mid;
    }
    const k = (distance - ds[lo]) / (ds[hi] - ds[lo] || 1);
    return this.time[lo] + (this.time[hi] - this.time[lo]) * k;
  }
}
