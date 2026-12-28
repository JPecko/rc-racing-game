import { formatDelta, formatTime } from './timing';

export interface LapRecord {
  lap: number;
  time: number;
  sectors: number[];
  valid: boolean;
  best: boolean;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class Hud {
  private readonly el = {
    current: $('hud-current'),
    delta: $('hud-delta'),
    last: $('hud-last'),
    best: $('hud-best'),
    lap: $('hud-lap'),
    speed: $('hud-speed'),
    surface: $('hud-surface'),
    laps: $('hud-laps'),
    toast: $('hud-toast'),
    camera: $('hud-camera'),
    wrongWay: $('hud-wrongway'),
    sectors: $('hud-sectors'),
  };
  private toastTimer = 0;

  setCurrent(t: number, running: boolean, valid: boolean): void {
    this.el.current.textContent = running ? formatTime(t) : 'Volta lançada';
    this.el.current.classList.toggle('invalid', running && !valid);
  }

  setDelta(d: number | null): void {
    if (d == null) {
      this.el.delta.textContent = '';
      return;
    }
    this.el.delta.textContent = formatDelta(d);
    this.el.delta.className = d <= 0 ? 'delta good' : 'delta bad';
  }

  setLast(t: number | null): void {
    this.el.last.textContent = formatTime(t);
  }

  setBest(t: number | null, who?: string): void {
    this.el.best.textContent = formatTime(t) + (who ? ` · ${who}` : '');
  }

  setLap(n: number): void {
    this.el.lap.textContent = String(n);
  }

  setSpeed(ms: number): void {
    // velocidade real do carro RC, em km/h
    this.el.speed.textContent = String(Math.round(ms * 3.6));
  }

  setSurface(name: string): void {
    this.el.surface.textContent = name;
  }

  setCamera(name: string): void {
    this.el.camera.textContent = name;
  }

  setWrongWay(v: boolean): void {
    this.el.wrongWay.hidden = !v;
  }

  setSectors(current: number[], best: number[] | null): void {
    this.el.sectors.innerHTML = [0, 1, 2]
      .map((i) => {
        const t = current[i];
        if (t == null) return `<span class="sector">S${i + 1}</span>`;
        const b = best?.[i];
        const cls = b == null ? '' : t <= b ? 'good' : 'bad';
        return `<span class="sector ${cls}">${t.toFixed(2)}</span>`;
      })
      .join('');
  }

  setLaps(laps: LapRecord[]): void {
    this.el.laps.innerHTML = laps
      .slice(-6)
      .reverse()
      .map(
        (l) =>
          `<li class="${l.valid ? '' : 'invalid'} ${l.best ? 'best' : ''}"><span>${l.lap}</span><span>${formatTime(l.time)}</span></li>`,
      )
      .join('');
  }

  toast(msg: string, ms = 1800): void {
    this.el.toast.textContent = msg;
    this.el.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.el.toast.classList.remove('show'), ms);
  }
}
