import { createDashData, type DashData } from './dashData';
import { formatDelta, formatTime } from './timing';
import { esc, safeColor } from '../ui/html';
import { Kart } from '../physics/kart';
import type { Vehicle } from '../physics/vehicle';
import type { ProvisionalRow } from './run';

/** uma linha da torre de tempos (competição) */
export interface TowerRow {
  name: string;
  color: string;
  /** o jogador */
  me: boolean;
  /** diferença do jogador para este adversário (s; − = o jogador vai à frente); null = sem referência */
  gap: number | null;
  /** já acabou a manga */
  done: boolean;
}

export interface LapRecord {
  lap: number;
  time: number;
  sectors: number[];
  valid: boolean;
  best: boolean;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** elemento novo dentro de `parent` (o HUD do kart cria os seus, o index.html é o do RC) */
function child(parent: Element | null, tag: string, cls: string, before: Element | null = null): HTMLElement {
  const el = document.createElement(tag);
  el.className = cls;
  parent?.insertBefore(el, before);
  return el;
}

/** zona vermelha do conta-rotações do kart (rpm) */
/** zona vermelha do conta-rotações, em fração do corte (125: 14 500 de 16 000) */
const RPM_RED = 14500 / 16000;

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
    bestLabel: $('hud-best-label'),
    kartBests: $('hud-kart-bests'),
    raceTitle: $('hud-race-title'),
    raceColor: $('hud-race-color'),
    raceLabel: $('hud-race-label'),
    countdown: $('hud-countdown'),
    ghostLabels: $('hud-ghost-labels'),
    bigTime: $('hud-big-time'),
    bigPos: $('hud-big-pos'),
    bigPosN: $('hud-big-pos-n'),
    bigPosOf: $('hud-big-pos-of'),
    bigLap: $('hud-big-lap'),
    bigLapN: $('hud-big-lap-n'),
    bigLapOf: $('hud-big-lap-of'),
    bigDelta: $('hud-big-delta'),
    tower: $('hud-tower'),
    big: $('hud-big'),
    right: $('hud-right'),
    standings: $('hud-standings'),
  };
  private cornerKey = '';
  private standingsKey = '';
  /** a mesma telemetria, para o painel 3D do volante do kart */
  readonly dash: DashData = createDashData();
  private towerKey = '';
  private labels: HTMLElement[] = [];
  private countdownText = '';
  private toastTimer = 0;
  /** conta-rotações do kart (por cima da velocidade) e painel ?stats; criados na primeira vez */
  private rpm: { root: HTMLElement; value: HTMLElement; bar: HTMLElement } | null = null;
  private stats: HTMLElement | null = null;
  private statsAt = 0;
  private gaugeKind = '';

  /**
   * Mostradores do veículo: o kart tem conta-rotações (rpm do motor) e, com
   * `stats` (?stats), um painel com a embraiagem, as cargas das 4 rodas (e
   * quais estão no ar) e o escorregamento κ do eixo de trás. O RC não tem.
   */
  setVehicleGauges(v: Vehicle, stats: boolean): void {
    const kart = v instanceof Kart ? v : null;
    const kind = kart ? (stats ? 'kart-stats' : 'kart') : 'rc';
    if (kind !== this.gaugeKind) {
      this.gaugeKind = kind;
      if (kart && !this.rpm) {
        const speed = document.querySelector('#hud .panel.speed');
        const root = child(speed, 'div', 'rpm', speed?.firstElementChild ?? null);
        const value = child(root, 'span', 'rpm-value');
        child(root, 'small', '').textContent = ' rpm';
        const track = child(root, 'div', 'rpm-bar');
        const bar = child(track, 'i', '');
        child(track, 'b', '').style.left = `${RPM_RED * 100}%`;
        this.rpm = { root, value, bar };
      }
      if (this.rpm) this.rpm.root.hidden = !kart;
      if (kart && stats && !this.stats) this.stats = child(document.getElementById('hud'), 'div', 'panel kart-stats');
      if (this.stats) this.stats.hidden = !(kart && stats);
    }
    if (!kart) return;
    const r = this.rpm!;
    const rpm = Math.round(kart.rpm / 50) * 50;
    const txt = rpm.toLocaleString('pt-PT');
    if (r.value.textContent !== txt) r.value.textContent = txt;
    r.bar.style.width = `${Math.min(100, (kart.rpm / kart.params.maxRpm) * 100).toFixed(1)}%`;
    r.root.classList.toggle('red', kart.rpm >= RPM_RED * kart.params.maxRpm);
    // painel ?stats: ~10 vezes por segundo (o DOM não precisa de mais)
    if (!this.stats || !stats) return;
    const now = performance.now();
    if (now - this.statsAt < 100) return;
    this.statsAt = now;
    const p = kart.params;
    const u = kart.forwardSpeed;
    // κ do eixo: (ω·r − u) / |u| (o mesmo piso de velocidade da física)
    const kappa = (kart.omega * p.wheelRadiusRear - u) / Math.max(Math.abs(u), 1.5);
    const w = kart.wheels;
    const cell = (i: number) => {
      const air = w[i].load <= 0;
      return `<td class="${air ? 'air' : ''}">${air ? 'no ar' : `${Math.round(w[i].load)} N`}<small>${w[i].slip.toFixed(2)}</small></td>`;
    };
    this.stats.innerHTML =
      `<div class="row"><label>Motor</label><span>${Math.round(kart.rpm)} rpm</span></div>` +
      `<div class="row"><label>Embraiagem</label><span class="${kart.clutchLocked ? 'good' : 'bad'}">${kart.clutchLocked ? 'fechada' : 'a patinar'}</span></div>` +
      `<div class="row"><label>Acelerador · travão</label><span>${Math.round(kart.throttle * 100)} % · ${Math.round(kart.brake * 100)} %</span></div>` +
      `<div class="row"><label>κ do eixo</label><span class="${Math.abs(kappa) > 0.12 ? 'bad' : ''}">${(kappa >= 0 ? '+' : '') + kappa.toFixed(3)}</span></div>` +
      `<div class="row"><label>Lateral · longitudinal</label><span>${(kart.accLat / 9.81).toFixed(2)} g · ${(kart.accLong / 9.81).toFixed(2)} g</span></div>` +
      `<table><tr><th></th><th>Esq.</th><th>Dir.</th></tr>` +
      `<tr><th>Frente</th>${cell(0)}${cell(1)}</tr><tr><th>Trás</th>${cell(2)}${cell(3)}</tr></table>` +
      `<div class="hint">carga (N) · deslize do pneu</div>`;
  }

  setCurrent(t: number, running: boolean, valid: boolean): void {
    this.dash.lapTime = t;
    this.dash.running = running;
    this.dash.valid = valid;
    this.el.current.textContent = running ? formatTime(t) : 'Volta lançada';
    this.el.current.classList.toggle('invalid', running && !valid);
    this.el.bigTime.textContent = formatTime(running ? t : 0);
    this.el.bigTime.classList.toggle('invalid', running && !valid);
  }

  /**
   * Competição: posição na manga e volta, no próprio cronómetro grande ao centro
   * (posição à esquerda do tempo, volta à direita). `pos` null esconde a posição
   * (ainda não há com quem comparar); `lastLap` realça a última volta.
   */
  setCorner(pos: number | null, posOf: number, lap: number, laps: number, lastLap: boolean): void {
    const key = `${pos}|${posOf}|${lap}|${laps}|${lastLap}`;
    if (key === this.cornerKey) return;
    this.cornerKey = key;
    this.el.bigPos.hidden = pos == null;
    this.el.bigPosN.textContent = pos == null ? '' : String(pos);
    this.el.bigPosOf.textContent = pos == null || posOf <= 1 ? '' : `/${posOf}`;
    this.el.bigPos.classList.toggle('p1', pos === 1);
    this.el.bigLap.hidden = laps <= 0;
    this.el.bigLapN.textContent = String(lap);
    this.el.bigLapOf.textContent = `/${laps}`;
    this.el.bigLap.classList.toggle('last', lastLap);
  }

  /** classificação geral provisória (competição); null esconde */
  setStandings(rows: ProvisionalRow[] | null): void {
    const html =
      rows == null
        ? ''
        : rows
            .map((r) => {
              const mv = r.move > 0 ? `<b class="up">▲${r.move}</b>` : r.move < 0 ? `<b class="down">▼${-r.move}</b>` : '<b></b>';
              const gain = r.gain > 0 ? `<small class="gain">+${r.gain}</small>` : '';
              return `<li class="${r.me ? 'me' : ''}"><span class="p">${r.position}</span>${mv}<i style="background:${safeColor(r.color)}"></i><span class="n">${esc(r.name)}</span>${gain}<span class="pts">${r.points}</span></li>`;
            })
            .join('');
    if (html === this.standingsKey) return;
    this.standingsKey = html;
    this.el.standings.hidden = rows == null;
    this.el.standings.querySelector('ol')!.innerHTML = html;
  }

  /** torre de tempos da competição: pilotos por posição na manga; null esconde */
  setTower(rows: TowerRow[] | null): void {
    const html =
      rows == null
        ? ''
        : rows
            .map((r, i) => {
              const g = r.me ? '' : r.gap == null ? '<span class="muted">—</span>' : `<span class="${r.gap <= 0 ? 'good' : 'bad'}">${formatDelta(r.gap).slice(0, -1)}</span>`;
              return `<li class="${r.me ? 'me' : ''}${r.done ? ' done' : ''}"><span class="p">${i + 1}</span><i style="background:${safeColor(r.color)}"></i><span class="n">${esc(r.name)}</span><span class="g">${g}</span></li>`;
            })
            .join('');
    // só mexe no DOM quando muda (a diferença muda ao centésimo)
    if (html === this.towerKey) return;
    this.towerKey = html;
    this.el.tower.hidden = rows == null;
    this.el.tower.innerHTML = html;
  }

  /** competição: cronómetro da corrida (desde o verde) */
  /** competição: tempo total no ecrã; o painel do kart mostra o da volta atual */
  setRaceTime(t: number, lapTime = 0, running = false): void {
    this.dash.lapTime = lapTime;
    this.dash.running = running;
    this.dash.valid = true;
    this.el.current.textContent = formatTime(t);
    this.el.current.classList.remove('invalid');
    this.el.bigTime.textContent = formatTime(t);
    this.el.bigTime.classList.remove('invalid');
  }

  /** competição: diferença para o adversário logo à frente (ou, em 1.º, logo atrás), pela distância de corrida */
  setGap(d: number | null, who: string): void {
    if (d == null) {
      this.el.delta.textContent = '';
      this.el.bigDelta.textContent = '';
      return;
    }
    this.el.delta.textContent = `${formatDelta(d)} · ${who}`;
    this.el.delta.className = d <= 0 ? 'delta good' : 'delta bad';
    this.el.bigDelta.textContent = `${formatDelta(d)} ${who}`;
    this.el.bigDelta.className = d <= 0 ? 'delta good' : 'delta bad';
  }

  /** competição: volta em curso, ex.: "2/5" */
  setLapOf(n: number, total: number): void {
    this.dash.lap = n;
    this.dash.laps = total;
    this.el.lap.textContent = `${n}/${total}`;
  }

  /**
   * Liga/desliga o HUD da competição: título (manga e piloto, com a cor do
   * carro) e a linha "Melhor" passa a ser a melhor volta da tentativa.
   */
  setRaceMode(on: boolean, label = '', color = ''): void {
    this.el.raceTitle.hidden = !on;
    this.el.raceLabel.textContent = label;
    this.el.raceColor.style.background = color;
    this.el.bestLabel.textContent = on ? 'Melhor volta' : this.bestName;
    this.raceMode = on;
    this.el.kartBests.hidden = on || !this.el.kartBests.childElementCount;
    document.getElementById('hud')?.classList.toggle('race', on);
    this.el.right.hidden = !on;
    if (!on) {
      this.setStandings(null);
      this.cornerKey = '';
      this.el.bigPos.hidden = true;
      this.el.bigLap.hidden = true;
      this.setCountdown(null);
      this.setGhostLabels([]);
      this.setTower(null);
    }
  }

  /** mensagem grande ao centro (contagem, "JÁ!", tempo final); null esconde */
  setCountdown(text: string | null, kind = '', sub = ''): void {
    const key = text == null ? '' : `${kind}|${text}|${sub}`;
    if (key === this.countdownText) return;
    this.countdownText = key;
    const el = this.el.countdown;
    el.hidden = text == null;
    // contagem, "JÁ!" e tempo final: o cronómetro grande sai da frente (está a zeros ou repete o tempo)
    this.el.big.hidden = text != null;
    if (text == null) return;
    el.className = kind;
    el.innerHTML = `<span class="big">${text}</span>${sub ? `<span class="sub">${sub}</span>` : ''}`;
  }

  /**
   * Contra-relógio no kart: a linha "Melhor" fica com o nome do kart em uso e, por baixo, os
   * recordes dos outros karts na mesma pista (com a cor do fantasma). null = só "Melhor".
   */
  setKartBests(current: string | null, others: { label: string; time: number | null; who?: string; color?: string }[]): void {
    this.bestName = current ? `Melhor · ${current}` : 'Melhor';
    if (!this.raceMode) this.el.bestLabel.textContent = this.bestName;
    this.el.kartBests.replaceChildren(
      ...others.map((o) => {
        const row = document.createElement('div');
        row.className = 'row';
        const l = document.createElement('label');
        if (o.color && o.time != null) {
          const dot = document.createElement('i');
          dot.style.background = o.color;
          l.appendChild(dot);
        }
        l.append(o.label);
        const v = document.createElement('span');
        v.textContent = formatTime(o.time) + (o.who ? ` · ${o.who}` : '');
        row.append(l, v);
        return row;
      }),
    );
    this.el.kartBests.hidden = this.raceMode || others.length === 0;
  }
  private bestName = 'Melhor';
  private raceMode = false;
  /** de quem são as etiquetas dos fantasmas ('' = da corrida) */
  labelsTag = '';

  /** etiquetas com o nome por cima dos fantasmas dos adversários */
  setGhostLabels(ghosts: { name: string; color: string }[], tag = ''): void {
    this.labelsTag = tag;
    this.el.ghostLabels.replaceChildren();
    this.labels = ghosts.map((g) => {
      const el = document.createElement('div');
      el.className = 'ghost-label';
      el.textContent = g.name;
      el.style.borderColor = g.color;
      el.hidden = true;
      this.el.ghostLabels.appendChild(el);
      return el;
    });
  }

  /** posiciona a etiqueta `i` em píxeis do ecrã (null esconde) */
  placeGhostLabel(i: number, x: number | null, y = 0): void {
    const el = this.labels[i];
    if (!el) return;
    el.hidden = x == null;
    if (x != null) el.style.transform = `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) translate(-50%, -100%)`;
  }

  setDelta(d: number | null): void {
    this.dash.delta = d;
    if (d == null) {
      this.el.delta.textContent = '';
      this.el.bigDelta.textContent = '';
      return;
    }
    this.el.delta.textContent = formatDelta(d);
    this.el.delta.className = d <= 0 ? 'delta good' : 'delta bad';
    this.el.bigDelta.textContent = formatDelta(d);
    this.el.bigDelta.className = d <= 0 ? 'delta good' : 'delta bad';
  }

  setLast(t: number | null): void {
    this.dash.lastLap = t;
    this.el.last.textContent = formatTime(t);
  }

  setBest(t: number | null, who?: string): void {
    this.dash.bestLap = t;
    this.el.best.textContent = formatTime(t) + (who ? ` · ${who}` : '');
  }

  setLap(n: number): void {
    this.dash.lap = n;
    this.el.lap.textContent = String(n);
  }

  setSpeed(ms: number): void {
    this.dash.speed = ms;
    // velocidade real do carro RC, em km/h
    this.el.speed.textContent = String(Math.round(ms * 3.6));
  }

  setSurface(name: string): void {
    this.el.surface.textContent = name;
  }

  setCamera(name: string): void {
    this.el.camera.textContent = name;
  }

  /** faixa de aviso ("SENTIDO ERRADO", ou outro texto, ex.: a inversão a meio da manga) */
  setWrongWay(v: boolean, text = 'SENTIDO ERRADO', kind = ''): void {
    const el = this.el.wrongWay;
    el.hidden = !v;
    if (!v) return;
    if (el.textContent !== text) el.textContent = text;
    if (el.className !== kind) el.className = kind;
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
