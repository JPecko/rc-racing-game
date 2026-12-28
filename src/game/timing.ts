import type { Track } from '../track/track';
import { progressIndex } from '../track/direction';

export const SECTORS = 3;

export type LapEvent =
  | { type: 'start' }
  | { type: 'sector'; sector: number; time: number }
  | { type: 'lap'; time: number; sectors: number[]; valid: boolean };

/**
 * Cronometragem por progresso ao longo do eixo da pista.
 * Volta lançada: o cronómetro arranca na primeira passagem pela meta.
 * Uma volta só conta se passar por todos os setores pela ordem certa.
 */
export class LapTimer {
  running = false;
  lapTime = 0;
  lap = 0;
  valid = true;
  sectorTimes: number[] = [];
  private lastIndex = -1;
  private nextSector = 1;
  private readonly track: Pick<Track, 'count'>;
  /** sentido invertido: a volta faz-se ao contrário (meta no mesmo sítio) */
  readonly reversed: boolean;

  constructor(track: Pick<Track, 'count'>, reversed = false) {
    this.track = track;
    this.reversed = reversed;
  }

  reset(): void {
    this.running = false;
    this.lapTime = 0;
    this.lap = 0;
    this.valid = true;
    this.sectorTimes = [];
    this.lastIndex = -1;
    this.nextSector = 1;
  }

  /** a volta atual deixa de contar (ex.: reposição do carro) */
  invalidate(): void {
    if (this.running) this.valid = false;
  }

  /** `trackIndex`: índice da pista onde está o carro (no sentido normal da pista) */
  update(dt: number, trackIndex: number, events: LapEvent[]): void {
    const n = this.track.count;
    // daqui para baixo tudo em progresso no sentido de corrida
    const index = progressIndex(n, trackIndex, this.reversed);
    if (this.running) this.lapTime += dt;
    const prev = this.lastIndex;
    this.lastIndex = index;
    if (prev < 0) return;

    const crossedForward = prev > n * 0.8 && index < n * 0.2;
    const crossedBackward = prev < n * 0.2 && index > n * 0.8;

    if (crossedBackward && this.running) {
      this.valid = false;
      this.nextSector = 1;
    }

    // setores intermédios
    if (this.running && this.nextSector < SECTORS) {
      const boundary = Math.floor((n * this.nextSector) / SECTORS);
      if (prev < boundary && index >= boundary && index - prev < n / 2) {
        const t = this.lapTime - this.sectorTimes.reduce((a, b) => a + b, 0);
        this.sectorTimes.push(t);
        events.push({ type: 'sector', sector: this.nextSector, time: this.lapTime });
        this.nextSector++;
      }
    }

    if (crossedForward) {
      if (!this.running) {
        this.running = true;
        events.push({ type: 'start' });
      } else {
        const complete = this.nextSector === SECTORS;
        const last = this.lapTime - this.sectorTimes.reduce((a, b) => a + b, 0);
        const sectors = [...this.sectorTimes, last];
        events.push({ type: 'lap', time: this.lapTime, sectors, valid: this.valid && complete });
        this.lap++;
      }
      this.lapTime = 0;
      this.sectorTimes = [];
      this.nextSector = 1;
      this.valid = true;
    }
  }
}

export function formatTime(t: number | null | undefined): string {
  if (t == null || !isFinite(t)) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export function formatDelta(d: number): string {
  return `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(3)}`;
}
