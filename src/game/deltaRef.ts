import type { Track, TrackQuery } from '../track/track';
import { GHOST_DT, type GhostLap } from './ghost';
import { progressDistance } from '../track/direction';

/**
 * Referência para o delta em tempo real: para cada distância percorrida na
 * volta, quanto tempo a melhor volta demorou a lá chegar.
 */
export class DeltaRef {
  private readonly dist: number[] = [];
  private readonly time: number[] = [];

  /** `reversed`: a volta foi feita no sentido invertido (distâncias no sentido de corrida) */
  constructor(track: Track, lap: GhostLap, reversed = false) {
    const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
    let hint = -1;
    let maxD = -Infinity;
    for (let f = 0; f < lap.frames.length / 4; f++) {
      track.query(lap.frames[f * 4], lap.frames[f * 4 + 1], hint, q);
      hint = q.index;
      let d = progressDistance(track.length, q, reversed);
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

/**
 * Distância de corrida (m) desde a meta, contando só as voltas que contam:
 * negativa na grelha (antes da primeira passagem pela meta), depois
 * voltas contadas × perímetro + distância na volta. Uma passagem pela meta
 * que não conta faz a distância recuar uma volta (a volta tem de ser refeita).
 */
export function raceDistance(trackLength: number, lapsDone: number, started: boolean, lapDistance: number): number {
  // antes de passar a meta (grelha, ou meia-volta a meio da manga) o carro está "antes" da meta
  if (!started) return lapsDone * trackLength + (lapDistance > trackLength / 2 ? lapDistance - trackLength : lapDistance);
  return lapsDone * trackLength + lapDistance;
}

/**
 * Referência para a diferença em corrida (competição): para cada distância de
 * corrida, quanto tempo o fantasma (tentativa gravada desde o verde) demorou a
 * lá chegar. As voltas do fantasma (ghost.sectors = tempos das voltas
 * contadas) dizem quantas voltas já tinha em cada instante.
 */
export class RaceDeltaRef {
  private readonly dist: number[] = [];
  private readonly time: number[] = [];

  /**
   * `reversed`: a tentativa foi no sentido invertido (distâncias no sentido de
   * corrida); `flipAt` > 0: o sentido inverteu-se ao fim dessa volta (até voltar
   * a passar a meta, na meia-volta, o fantasma está "antes" da meta)
   */
  constructor(track: Track, ghost: GhostLap, reversed = false, flipAt = 0) {
    const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
    const L = track.length;
    const ends: number[] = [];
    let acc = 0;
    for (const t of ghost.sectors) ends.push((acc += t));
    let hint = -1;
    let prevD = -1;
    let started = false;
    let laps = 0;
    let flipped = false;
    let maxD = -Infinity;
    for (let f = 0; f < ghost.frames.length / 4; f++) {
      const t = f * GHOST_DT;
      track.query(ghost.frames[f * 4], ghost.frames[f * 4 + 1], hint, q);
      hint = q.index;
      while (laps < ends.length && ends[laps] <= t) laps++;
      if (flipAt > 0 && !flipped && laps >= flipAt) {
        flipped = true;
        started = false;
        prevD = -1;
      }
      const d = progressDistance(L, q, flipped ? !reversed : reversed);
      // primeira passagem pela meta: a distância salta do fim da volta para o início
      if (!started && prevD > L * 0.8 && d < L * 0.2) started = true;
      prevD = d;
      let rd = raceDistance(L, laps, started, d);
      // tempos das voltas arredondados (gravação): a volta pode "fechar" uns
      // centésimos antes de o fantasma passar a meta — nunca salta uma volta
      if (rd - maxD > L / 2 && maxD > -Infinity) rd -= L;
      if (rd <= maxD) continue;
      maxD = rd;
      this.dist.push(rd);
      this.time.push(t);
    }
  }

  /** distância de corrida do fantasma no instante `t` (antes do início: a da grelha; depois do fim: a final) */
  distanceAt(t: number): number {
    const ts = this.time;
    if (ts.length === 0) return -Infinity;
    if (t <= ts[0]) return this.dist[0];
    if (t >= ts[ts.length - 1]) return this.dist[ts.length - 1];
    let lo = 0;
    let hi = ts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] <= t) lo = mid;
      else hi = mid;
    }
    const k = (t - ts[lo]) / (ts[hi] - ts[lo] || 1);
    return this.dist[lo] + (this.dist[hi] - this.dist[lo]) * k;
  }

  /** instante em que o fantasma passou a distância de corrida `distance` (null fora da gravação) */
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
