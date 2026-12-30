import type { CarInput } from '../physics/car';
import type { Track } from '../track/track';
import { RC } from '../discipline/rc';
import type { Discipline } from '../discipline/types';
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
 *  - manga com inversão a meio (`flipAt` > 0): ao fechar a volta `flipAt` o
 *    sentido de corrida passa a ser o contrário e o piloto dá meia-volta (o
 *    cronómetro não pára); a volta seguinte abre quando voltar a passar a meta,
 *    já no sentido novo, e conta desde a passagem anterior (inclui a meia-volta);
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
export const GRID_BACK = RC.gridBack;

export type RacePhase = 'countdown' | 'racing' | 'finished' | 'done';

export type RaceEvent =
  /** verde: o cronómetro arrancou */
  | { type: 'go' }
  /** primeira passagem pela meta depois do verde: volta 1 em curso */
  | { type: 'start' }
  /** manga com inversão: fechou a volta da inversão, o piloto tem de dar meia-volta */
  | { type: 'flip' }
  /** depois da meia-volta, passou a meta no sentido novo: a volta seguinte está em curso */
  | { type: 'turned' }
  /** volta contada (`lap` = número da volta, 1..V) */
  | { type: 'lap'; lap: number; time: number; best: boolean }
  /** passagem pela meta que não conta como volta (corte, sentido errado) */
  | { type: 'invalid' }
  /** acabou as voltas: o tempo está fechado, o carro desliza */
  | { type: 'finish'; result: RunResult }
  /** a tentativa acabou de vez (depois do deslize, ou desistência) */
  | { type: 'done'; result: RunResult };

/** índice da grelha de partida: GRID_BACK metros antes da meta, no sentido de corrida */
export function gridIndex(track: Pick<Track, 'count' | 'length'> & { disc?: Pick<Discipline, 'gridBack'> }, reversed = false): number {
  const back = Math.max(1, Math.round((track.disc?.gridBack ?? GRID_BACK) / (track.length / track.count)));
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
  /**
   * Diferença para a melhor volta desta tentativa no último ponto de cronometragem
   * (fim de cada sector e meta; − = mais rápido). null = ainda sem referência.
   * Para o painel do kart: fica parada até ao ponto seguinte, como num cronómetro a sério
   */
  splitDelta: number | null = null;
  /** tempos acumulados no fim de cada sector da melhor volta, por sentido (true = invertido) */
  private readonly bestSplits = new Map<boolean, number[]>();
  private lapStart = 0;
  private coast = 0;
  private readonly coastTime: number;
  private timer: LapTimer;
  private readonly scratch: LapEvent[] = [];
  private readonly track: Pick<Track, 'count'>;
  /** sentido de corrida no arranque (a meta fica no mesmo sítio) */
  readonly startReversed: boolean;
  /** volta ao fim da qual o sentido se inverte (0 = nunca) */
  readonly flipAt: number;
  /** já inverteu o sentido (desde o fecho da volta `flipAt`) */
  flipped = false;
  /** a dar meia-volta: inverteu, mas ainda não voltou a passar a meta no sentido novo */
  turning = false;

  /**
   * `reversed`: manga (ou a 1.ª metade dela) no sentido invertido; `flipAt` > 0:
   * inverte o sentido ao fim dessa volta (tem de ficar antes da última)
   */
  constructor(track: Pick<Track, 'count'>, laps: number, countdown = COUNTDOWN, coast = COAST, reversed = false, flipAt = 0) {
    this.laps = Math.max(1, Math.round(laps));
    this.countdown = countdown;
    this.coastTime = coast;
    this.track = track;
    this.startReversed = reversed;
    this.flipAt = flipAt > 0 && flipAt < this.laps ? Math.round(flipAt) : 0;
    this.timer = new LapTimer(track, reversed);
  }

  /** sentido de corrida atual (muda a meio numa manga com inversão) */
  get reversed(): boolean {
    return this.flipped ? !this.startReversed : this.startReversed;
  }

  /** já passou a meta no sentido atual (para a distância de corrida): falso na grelha e na meia-volta */
  get legStarted(): boolean {
    return this.started && !this.turning;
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
      if (e.type === 'sector') {
        const best = this.bestSplits.get(this.reversed);
        if (best && best[e.sector - 1] != null) this.splitDelta = e.time - best[e.sector - 1];
      } else if (e.type === 'lap' && e.valid) {
        // parciais da volta do cronómetro (a 1.ª volta da grelha conta só desde a meta, como as outras)
        const splits: number[] = [];
        e.sectors.reduce((acc, s) => (splits.push(acc + s), acc + s), 0);
        const best = this.bestSplits.get(this.reversed);
        if (best) this.splitDelta = e.time - best[best.length - 1];
        if (!best || e.time < best[best.length - 1]) this.bestSplits.set(this.reversed, splits);
      }
      if (e.type === 'start') {
        if (this.turning) {
          this.turning = false;
          events.push({ type: 'turned' });
        } else {
          this.started = true;
          events.push({ type: 'start' });
        }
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
        if (this.lapTimes.length === this.flipAt && !this.flipped) {
          this.flip(index, events);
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

  /**
   * Inverte o sentido de corrida logo a seguir à meta: cronometragem nova no
   * sentido contrário, à espera que o carro volte a passar a meta (meia-volta).
   * A volta em curso continua a contar desde esta passagem.
   */
  private flip(index: number, events: RaceEvent[]): void {
    this.flipped = true;
    this.turning = true;
    this.timer = new LapTimer(this.track, this.reversed);
    this.timer.update(0, index, this.scratch);
    events.push({ type: 'flip' });
  }

  private end(events: RaceEvent[]): void {
    this.phase = 'done';
    events.push({ type: 'done', result: this.result! });
  }
}
