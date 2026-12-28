import type { CarInput } from '../physics/car';
import type { Track } from '../track/track';
import type { RunResult } from './competition';
import { LapTimer, type LapEvent } from './timing';
import { indexAtProgress } from '../track/direction';

/**
 * Tentativa de manga da competição (só contas, sem DOM nem Three.js, para se
 * poder testar em Node): contagem 3-2-1, cronómetro desde o verde, voltas
 * contadas pela meta com os setores pela ordem, fim ao fim de V voltas e
 * desistência (DNF).
 *
 * Regras:
 *  - durante a contagem o carro está preso (comandos a zero);
 *  - o cronómetro arranca no verde; a primeira passagem pela meta depois do
 *    verde abre a volta 1, cujo tempo conta desde o verde;
 *  - cada passagem seguinte, para a frente e com todos os setores pela ordem,
 *    fecha uma volta; uma passagem sem setores (corte, marcha-atrás) não conta
 *    e o cronómetro continua a contar (a volta tem de ser refeita);
 *  - depois da última volta o carro desliza uns segundos sem comandos e só
 *    então a tentativa acaba (evento `done`, uma única vez).
 */

/** duração da contagem (s): 3, 2, 1 */
export const COUNTDOWN = 3;
/** quanto tempo o "JÁ!" fica no ecrã depois do verde (s) */
export const GO_SHOW = 0.8;
/** quanto tempo o carro desliza depois da meta, sem comandos, antes de acabar (s) */
export const COAST = 2;
/** a grelha fica este tanto (m) atrás da linha de meta */
export const GRID_BACK = 1;

export type RacePhase = 'countdown' | 'racing' | 'finished' | 'done';

export type RaceEvent =
  /** verde: o cronómetro arrancou */
  | { type: 'go' }
  /** primeira passagem pela meta depois do verde: volta 1 em curso */
  | { type: 'start' }
  /** volta contada (`lap` = número da volta, 1..V) */
  | { type: 'lap'; lap: number; time: number; best: boolean }
  /** passagem pela meta que não conta como volta (corte, sentido errado) */
  | { type: 'invalid' }
  /** acabou as voltas: o tempo está fechado, o carro desliza */
  | { type: 'finish'; result: RunResult }
  /** a tentativa acabou de vez (depois do deslize, ou desistência) */
  | { type: 'done'; result: RunResult };

/** índice da grelha de partida: GRID_BACK metros antes da meta, no sentido de corrida */
export function gridIndex(track: Pick<Track, 'count' | 'length'>, reversed = false): number {
  const back = Math.max(1, Math.round(GRID_BACK / (track.length / track.count)));
  return indexAtProgress(track.count, -back, reversed);
}

export class RaceSession {
  readonly laps: number;
  phase: RacePhase = 'countdown';
  /** tempo que falta da contagem (s) */
  countdown: number;
  /** tempo desde o verde (s); continua a contar durante o deslize final */
  time = 0;
  /** tempos das voltas contadas */
  readonly lapTimes: number[] = [];
  bestLap: number | null = null;
  /** já passou a meta depois do verde (volta 1 em curso) */
  started = false;
  /** resultado final (fixo a partir da meta ou da desistência) */
  result: RunResult | null = null;
  private lapStart = 0;
  private coast = 0;
  private readonly coastTime: number;
  private readonly timer: LapTimer;
  private readonly scratch: LapEvent[] = [];

  /** `reversed`: manga no sentido invertido (a meta fica no mesmo sítio) */
  constructor(track: Pick<Track, 'count'>, laps: number, countdown = COUNTDOWN, coast = COAST, readonly reversed = false) {
    this.laps = Math.max(1, Math.round(laps));
    this.countdown = countdown;
    this.coastTime = coast;
    this.timer = new LapTimer(track, reversed);
  }

  /** os comandos do jogador não chegam ao carro (contagem, deslize final, depois do fim) */
  get inputsLocked(): boolean {
    return this.phase !== 'racing';
  }

  /** número da contagem a mostrar (3, 2, 1), ou 0 fora dela */
  get countdownNumber(): number {
    return this.phase === 'countdown' ? Math.max(1, Math.ceil(this.countdown)) : 0;
  }

  /** acabou de ficar verde (para mostrar o "JÁ!") */
  get showGo(): boolean {
    return this.phase === 'racing' && this.time < GO_SHOW;
  }

  /** tempo de corrida a mostrar: o total fechado, ou o cronómetro */
  get raceTime(): number {
    return this.result?.time ?? this.time;
  }

  get lapsDone(): number {
    return this.lapTimes.length;
  }

  /** volta em curso (1..V) */
  get currentLap(): number {
    return Math.min(this.laps, this.lapsDone + 1);
  }

  /** tempo da volta em curso (desde o verde na volta 1) */
  get lapTime(): number {
    return this.time - this.lapStart;
  }

  /** tempos dos setores já passados na volta em curso */
  get sectorTimes(): number[] {
    return this.timer.sectorTimes;
  }

  /** a meta e os setores podem pôr a volta em curso como inválida (marcha-atrás) */
  get lapValid(): boolean {
    return this.timer.valid;
  }

  /** filtra os comandos do jogador: a zero enquanto o carro está preso ou a deslizar */
  applyInput(input: CarInput): CarInput {
    if (this.inputsLocked) {
      input.throttle = 0;
      input.brake = 0;
      input.steer = 0;
    }
    return input;
  }

  /** um passo de tempo, com o índice da pista onde está o carro */
  update(dt: number, index: number, events: RaceEvent[]): void {
    if (this.phase === 'done') return;
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown > 0) return;
      this.countdown = 0;
      this.phase = 'racing';
      this.time = 0;
      events.push({ type: 'go' });
      // a cronometragem só começa a olhar para a pista a partir do verde
      this.timer.reset();
      this.timer.update(0, index, this.scratch);
      return;
    }

    this.time += dt;
    if (this.phase === 'finished') {
      this.coast += dt;
      if (this.coast >= this.coastTime) this.end(events);
      return;
    }

    // a correr
    this.scratch.length = 0;
    this.timer.update(dt, index, this.scratch);
    for (const e of this.scratch) {
      if (e.type === 'start') {
        this.started = true;
        events.push({ type: 'start' });
      } else if (e.type === 'lap') {
        if (!e.valid) {
          events.push({ type: 'invalid' });
          continue;
        }
        const t = this.time - this.lapStart;
        this.lapStart = this.time;
        this.lapTimes.push(t);
        const best = this.bestLap == null || t < this.bestLap;
        if (best) this.bestLap = t;
        events.push({ type: 'lap', lap: this.lapTimes.length, time: t, best });
        if (this.lapTimes.length >= this.laps) {
          this.phase = 'finished';
          this.result = { time: this.time, laps: [...this.lapTimes], bestLap: this.bestLap };
          events.push({ type: 'finish', result: this.result });
          if (this.coastTime <= 0) this.end(events);
          return;
        }
      }
    }
  }

  /**
   * Desiste da tentativa (DNF). Devolve o resultado a entregar, ou null se a
   * tentativa já tinha acabado (o `done` só acontece uma vez). Se já tinha
   * cortado a meta (a meio do deslize final), conta o tempo feito.
   */
  abort(): RunResult | null {
    if (this.phase === 'done') return null;
    if (!this.result) this.result = { time: null, laps: [...this.lapTimes], bestLap: this.bestLap };
    this.phase = 'done';
    return this.result;
  }

  private end(events: RaceEvent[]): void {
    this.phase = 'done';
    events.push({ type: 'done', result: this.result! });
  }
}
