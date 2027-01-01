import { GHOST_DT, ghostPoseAt, type GhostLap, type GhostPose } from '../game/ghost';
import type { PlayerInfo, RaceResultMsg } from './protocol';

/**
 * Corrida ao vivo contra um amigo, do lado de cada browser (só contas, sem
 * rede nem DOM, para se testar em Node):
 *  - o adversário é um fantasma cuja trajetória vai chegando aos bocados
 *    (`rival.lap.frames` cresce), desenhado um pouco atrás no tempo para
 *    andar liso apesar do atraso da rede;
 *  - para a diferença e a posição guardam-se, dos dois lados, pares
 *    (instante, distância de corrida): o meu e o dele.
 */

/** pares (instante, distância de corrida) sempre a subir, para procurar nos dois sentidos */
export class TimeDistLog {
  private readonly ts: number[] = [];
  private readonly ds: number[] = [];

  push(t: number, d: number): void {
    const n = this.ts.length;
    if (n && t <= this.ts[n - 1]) return;
    // a distância só sobe (uma volta que não conta faz recuar: fica no máximo até a voltar a passar)
    if (n && d <= this.ds[n - 1]) {
      this.ts.push(t);
      this.ds.push(this.ds[n - 1]);
      return;
    }
    this.ts.push(t);
    this.ds.push(d);
  }

  get length(): number {
    return this.ts.length;
  }

  get lastTime(): number {
    return this.ts.length ? this.ts[this.ts.length - 1] : -Infinity;
  }

  get lastDistance(): number {
    return this.ds.length ? this.ds[this.ds.length - 1] : -Infinity;
  }

  /** distância no instante `t` (antes do primeiro: o primeiro; depois do último: o último) */
  distanceAt(t: number): number {
    const ts = this.ts;
    if (!ts.length) return -Infinity;
    if (t <= ts[0]) return this.ds[0];
    if (t >= ts[ts.length - 1]) return this.ds[ts.length - 1];
    const i = search(ts, t);
    const k = (t - ts[i]) / (ts[i + 1] - ts[i] || 1);
    return this.ds[i] + (this.ds[i + 1] - this.ds[i]) * k;
  }

  /** primeiro instante em que chegou à distância `d` (null se ainda não chegou) */
  timeAt(d: number): number | null {
    const ds = this.ds;
    if (ds.length < 2 || d < ds[0] || d > ds[ds.length - 1]) return null;
    let lo = 0;
    let hi = ds.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ds[mid] < d) lo = mid;
      else hi = mid;
    }
    if (ds[lo] >= d) return this.ts[lo];
    const k = (d - ds[lo]) / (ds[hi] - ds[lo] || 1);
    return this.ts[lo] + (this.ts[hi] - this.ts[lo]) * k;
  }
}

function search(a: number[], v: number): number {
  let lo = 0;
  let hi = a.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (a[mid] <= v) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** o adversário, tal como vai chegando pela rede */
export interface LiveRival {
  player: PlayerInfo;
  /** trajetória desde o verde; `time` = tempo total quando acabar (até lá, Infinity) */
  lap: GhostLap;
  /** (instante, distância de corrida) do adversário */
  log: TimeDistLog;
  /** voltas contadas do adversário */
  laps: number[];
  /** resultado (quando acabou ou desistiu) */
  result: RaceResultMsg | null;
  /** a ligação caiu ou saiu da sala */
  gone: boolean;
}

/** estado a enviar ao outro lado (a mensagem 'state' sem o número da corrida) */
export interface OutState {
  from: number;
  f: number[];
  t: number;
  d: number;
  laps: number[];
}

/** de quanto em quanto tempo (s de corrida) se envia a posição */
export const SEND_EVERY = 0.05;
/** atraso mínimo com que se desenha o adversário (s), além do atraso medido */
const DISPLAY_MARGIN = 0.04;
/** o atraso de desenho sobe logo, mas desce devagar (s de atraso por s) */
const DELAY_DECAY = 0.25;

export class LiveRace {
  readonly rival: LiveRival;
  /** (instante, distância de corrida) meus */
  readonly mine = new TimeDistLog();
  private readonly frames: number[] = [];
  private sentFrames = 0;
  private nextFrameT = 0;
  private lastSendT = -Infinity;
  private pendingT = 0;
  private pendingD = 0;
  private lapTimes: number[] = [];
  private sentLaps = 0;
  /** atraso com que se desenha o adversário (s) */
  private delay = 0.1;
  private lastRaceTime = -1;
  private lastWall = 0;
  private lastClock = 0;

  constructor(rival: PlayerInfo, trackId: string) {
    this.rival = {
      player: rival,
      lap: { trackId, carName: rival.name, color: rival.color, livery: rival.livery, time: Infinity, sectors: [], frames: [] },
      log: new TimeDistLog(),
      laps: [],
      result: null,
      gone: false,
    };
  }

  /**
   * Um passo da física (desde o verde até acabar): a minha posição, distância
   * de corrida e voltas. Devolve o estado a enviar, se for altura (SEND_EVERY).
   */
  local(t: number, x: number, z: number, yaw: number, steer: number, dist: number, laps: readonly number[]): OutState | null {
    while (t >= this.nextFrameT) {
      this.frames.push(r3(x), r3(z), r3(yaw), r3(steer));
      this.nextFrameT += GHOST_DT;
    }
    this.mine.push(t, dist);
    this.pendingT = t;
    this.pendingD = dist;
    if (laps.length !== this.lapTimes.length) this.lapTimes = [...laps];
    if (t - this.lastSendT < SEND_EVERY) return null;
    return this.flush();
  }

  /** o que falta enviar (também no fim, para o último bocado chegar) */
  flush(): OutState | null {
    if (this.sentFrames === this.frames.length && this.sentLaps === this.lapTimes.length && this.pendingT === this.lastSendT) return null;
    const from = this.sentFrames / 4;
    const f = this.frames.slice(this.sentFrames, this.sentFrames + 120 * 4);
    this.sentFrames += f.length;
    this.sentLaps = this.lapTimes.length;
    this.lastSendT = this.pendingT;
    return { from, f, t: r3(this.pendingT), d: r3(this.pendingD), laps: this.lapTimes.map(r3) };
  }

  /** estado recebido do adversário */
  remote(s: OutState): void {
    const lap = this.rival.lap;
    const have = lap.frames.length / 4;
    // frames repetidos ou fora de ordem: só se aproveita o que continua a trajetória
    if (s.from <= have) {
      const skip = (have - s.from) * 4;
      for (let i = skip; i < s.f.length; i++) lap.frames.push(s.f[i]);
    }
    if (s.laps.length >= this.rival.laps.length) {
      this.rival.laps = [...s.laps];
      lap.sectors = [...s.laps];
    }
    this.rival.log.push(s.t, s.d);
  }

  /** o adversário acabou (ou desistiu) */
  finished(result: RaceResultMsg): void {
    this.rival.result = result;
    if (result.time != null) this.rival.lap.time = result.time;
  }

  get rivalDone(): boolean {
    return this.rival.result != null;
  }

  /**
   * Relógio da corrida para desenhar o adversário: o tempo de corrida enquanto
   * anda; quando pára (acabei, ou o jogo está em pausa à espera dele), continua
   * pelo relógio de parede.
   */
  clock(raceTime: number, wallMs: number): number {
    if (raceTime !== this.lastRaceTime) {
      this.lastRaceTime = raceTime;
      this.lastWall = wallMs;
      this.lastClock = raceTime;
      return raceTime;
    }
    return Math.max(this.lastClock, raceTime + Math.max(0, wallMs - this.lastWall) / 1000);
  }

  /**
   * Pose do adversário para desenhar no instante `t` (o meu relógio de
   * corrida), um pouco atrás para ter sempre dois frames entre os quais
   * interpolar. `dt` = tempo do frame (para o atraso descer devagar).
   */
  rivalPose(t: number, dt: number, out: GhostPose): GhostPose | null {
    const lap = this.rival.lap;
    const count = lap.frames.length / 4;
    if (count < 2) return null;
    const lastT = (count - 1) * GHOST_DT;
    // já acabou: fica no último frame (o resto é o deslize depois da meta)
    if (this.rival.result || this.rival.gone) return ghostPoseAt(lap, Math.min(t, lastT - 1e-6), out);
    const behind = t - lastT;
    if (behind + DISPLAY_MARGIN > this.delay) this.delay = behind + DISPLAY_MARGIN;
    else this.delay = Math.max(behind + DISPLAY_MARGIN, this.delay - DELAY_DECAY * dt);
    this.delay = Math.min(this.delay, 2);
    return ghostPoseAt(lap, Math.max(0, Math.min(t - this.delay, lastT - 1e-6)), out);
  }

  /**
   * Diferença para o adversário (s; − = vou à frente), pela distância de
   * corrida: à frente dele, quanto tempo antes passei onde ele está agora;
   * atrás, há quanto tempo ele passou onde eu estou.
   */
  gap(myDist: number, myTime: number | null, raceTime: number): number | null {
    const rv = this.rival;
    if (myTime != null && rv.result) return rv.result.time == null ? null : myTime - rv.result.time;
    if (rv.log.length < 2) return null;
    const theirs = rv.log.timeAt(myDist);
    if (theirs != null && myTime == null) return raceTime - theirs;
    const mine = this.mine.timeAt(rv.log.lastDistance);
    if (mine != null) return mine - rv.log.lastTime;
    return null;
  }

  /** distância de corrida do adversário (a última conhecida) */
  get rivalDistance(): number {
    return this.rival.log.lastDistance;
  }
}

function r3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
