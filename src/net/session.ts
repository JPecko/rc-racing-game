import type { Link } from './link';
import { LiveRace, type OutState } from './liveRace';
import { parseMessage, PROTOCOL_VERSION, type NetMessage, type PlayerInfo, type RaceResultMsg, type RoomConfig } from './protocol';

/**
 * Sala de dois pilotos, de um dos lados (anfitrião ou convidado), sem DOM:
 * apresentações, relógio comum, a configuração da corrida, o arranque ao
 * mesmo tempo nos dois browsers e o resultado de cada corrida.
 *
 * Arranque: o anfitrião manda `prepare` (os dois carregam a pista e põem o
 * carro na grelha), cada um responde `ready`, e o anfitrião marca a hora da
 * contagem (`start`, no relógio dele, com folga para a mensagem chegar); o
 * convidado converte-a para o relógio dele pela diferença medida com pings.
 */

export type Role = 'host' | 'guest';
export type SessionPhase = 'lobby' | 'preparing' | 'starting' | 'racing' | 'results' | 'closed';

/** folga entre marcar a contagem e ela começar (ms): chega para a mensagem atravessar a rede */
export const START_LEAD_MS = 1200;
const PINGS = 6;
const PING_GAP_MS = 120;

export interface SessionEvents {
  /** mudou alguma coisa a mostrar (nomes, sala, fase) */
  change(): void;
  /** carregar a pista desta corrida e pôr o carro na grelha; depois chamar ready() */
  prepare(room: RoomConfig, race: LiveRace): void;
  /** a contagem começa à hora local `atMs` (relógio de `now`) */
  start(atMs: number): void;
  /** o adversário acabou ou desistiu */
  rivalFinished(result: RaceResultMsg): void;
  /** a sala fechou (`reason` para mostrar) */
  closed(reason: string): void;
}

export class OnlineSession {
  phase: SessionPhase = 'lobby';
  rival: PlayerInfo | null = null;
  /** configuração da corrida (o convidado recebe-a do anfitrião) */
  room: RoomConfig | null;
  /** número da corrida (revanches: 1, 2, …) */
  raceNo = 0;
  live: LiveRace | null = null;
  /** resultado da corrida atual, dos dois lados */
  myResult: RaceResultMsg | null = null;
  rivalResult: RaceResultMsg | null = null;
  /** relógio do anfitrião − o meu (ms); 0 no anfitrião */
  offset = 0;
  /** melhor ida-e-volta medida (ms) */
  rtt = Infinity;
  private readyMe = false;
  private readyRival = false;
  private closedReason = '';

  constructor(
    private readonly link: Link,
    readonly role: Role,
    public me: PlayerInfo,
    private readonly on: SessionEvents,
    private readonly opts: { now: () => number; knownTrack: (id: string) => boolean; room?: RoomConfig; setTimer?: (fn: () => void, ms: number) => void },
  ) {
    this.room = opts.room ?? null;
    link.onMessage = (raw) => {
      const msg = parseMessage(raw, opts.knownTrack);
      if (msg) this.receive(msg);
    };
    link.onClose = () => this.close(this.rival ? `${this.rival.name} saiu (a ligação fechou).` : 'A ligação fechou.');
    this.send({ type: 'hello', v: PROTOCOL_VERSION, player: me });
    if (role === 'host' && this.room) this.send({ type: 'room', room: this.room });
    if (role === 'guest') this.syncClock();
  }

  get isHost(): boolean {
    return this.role === 'host';
  }

  get closeReason(): string {
    return this.closedReason;
  }

  /** o anfitrião pode começar: há convidado e não há corrida a decorrer */
  get canStart(): boolean {
    return this.isHost && !!this.rival && (this.phase === 'lobby' || this.phase === 'results');
  }

  setMe(p: PlayerInfo): void {
    this.me = p;
    this.send({ type: 'hello', v: PROTOCOL_VERSION, player: p });
  }

  /** anfitrião: muda a pista, as voltas ou o sentido (entre corridas) */
  setRoom(room: RoomConfig): void {
    if (!this.isHost || (this.phase !== 'lobby' && this.phase !== 'results')) return;
    this.room = room;
    this.send({ type: 'room', room });
    this.on.change();
  }

  /** anfitrião: começa uma corrida (ou a revanche) */
  startRace(): void {
    if (!this.canStart || !this.room) return;
    this.raceNo++;
    this.send({ type: 'prepare', race: this.raceNo, room: this.room });
    this.beginPrepare(this.room);
  }

  /** pista carregada e carro na grelha */
  ready(): void {
    if (this.phase !== 'preparing') return;
    this.readyMe = true;
    if (this.isHost) this.maybeStart();
    else this.send({ type: 'ready', race: this.raceNo });
  }

  /** a contagem começou (o jogo arrancou a tentativa) */
  racing(): void {
    if (this.phase === 'starting') this.phase = 'racing';
    this.on.change();
  }

  /** estado do meu carro a enviar */
  sendState(s: OutState): void {
    if (this.phase === 'racing' || this.phase === 'starting') this.send({ type: 'state', race: this.raceNo, ...s });
  }

  /** acabei (ou desisti) */
  finish(result: RaceResultMsg): void {
    if (this.myResult || this.phase === 'closed') return;
    const last = this.live?.flush();
    if (last) this.send({ type: 'state', race: this.raceNo, ...last });
    this.myResult = result;
    this.send({ type: 'finish', race: this.raceNo, result });
    this.checkResults();
  }

  /** saio da sala */
  leave(): void {
    if (this.phase === 'closed') return;
    this.send({ type: 'bye' });
    this.close('Saíste da sala.');
  }

  /* ---------- por dentro ---------- */

  private send(m: NetMessage): void {
    if (this.phase !== 'closed') this.link.send(m);
  }

  private timer(fn: () => void, ms: number): void {
    (this.opts.setTimer ?? ((f, t) => setTimeout(f, t)))(fn, ms);
  }

  private syncClock(): void {
    for (let i = 0; i < PINGS; i++) this.timer(() => this.send({ type: 'ping', t0: this.opts.now() }), i * PING_GAP_MS);
  }

  private beginPrepare(room: RoomConfig): void {
    this.phase = 'preparing';
    this.readyMe = false;
    this.readyRival = false;
    this.myResult = null;
    this.rivalResult = null;
    this.live = new LiveRace(this.rival!, room.trackId);
    this.on.prepare(room, this.live);
    this.on.change();
  }

  private maybeStart(): void {
    if (!this.isHost || this.phase !== 'preparing' || !this.readyMe || !this.readyRival) return;
    const at = this.opts.now() + START_LEAD_MS;
    this.phase = 'starting';
    this.send({ type: 'start', race: this.raceNo, at });
    this.on.start(at);
    this.on.change();
  }

  private checkResults(): void {
    if (this.myResult && this.rivalResult && this.phase !== 'closed') this.phase = 'results';
    this.on.change();
  }

  private close(reason: string): void {
    if (this.phase === 'closed') return;
    this.phase = 'closed';
    this.closedReason = reason;
    if (this.live) this.live.rival.gone = true;
    this.link.close();
    this.on.closed(reason);
    this.on.change();
  }

  private receive(m: NetMessage): void {
    if (this.phase === 'closed') return;
    switch (m.type) {
      case 'hello':
        if (m.v !== PROTOCOL_VERSION) {
          this.close('O teu amigo tem outra versão do jogo. Atualizem os dois a página.');
          return;
        }
        this.rival = m.player;
        if (this.live) {
          this.live.rival.player = m.player;
          this.live.rival.lap.carName = m.player.name;
          this.live.rival.lap.color = m.player.color;
          this.live.rival.lap.livery = m.player.livery;
        }
        this.on.change();
        return;
      case 'room':
        if (this.isHost) return;
        this.room = m.room;
        this.on.change();
        return;
      case 'ping':
        if (this.isHost) this.send({ type: 'pong', t0: m.t0, t1: this.opts.now() });
        return;
      case 'pong': {
        if (this.isHost) return;
        const t2 = this.opts.now();
        const rtt = t2 - m.t0;
        if (rtt >= 0 && rtt < this.rtt) {
          this.rtt = rtt;
          this.offset = m.t1 - (m.t0 + t2) / 2;
        }
        return;
      }
      case 'prepare':
        if (this.isHost || !this.rival) return;
        this.raceNo = m.race;
        this.room = m.room;
        // o relógio pode ter escorregado desde a última corrida
        this.rtt = Infinity;
        this.syncClock();
        this.beginPrepare(m.room);
        return;
      case 'ready':
        if (!this.isHost || m.race !== this.raceNo) return;
        this.readyRival = true;
        this.maybeStart();
        return;
      case 'start':
        if (this.isHost || m.race !== this.raceNo || this.phase !== 'preparing') return;
        this.phase = 'starting';
        this.on.start(m.at - this.offset);
        this.on.change();
        return;
      case 'state':
        if (m.race === this.raceNo) this.live?.remote(m);
        return;
      case 'finish':
        if (m.race !== this.raceNo || this.rivalResult) return;
        this.rivalResult = m.result;
        this.live?.finished(m.result);
        this.on.rivalFinished(m.result);
        this.checkResults();
        return;
      case 'bye':
        this.close(`${this.rival?.name ?? 'O teu amigo'} saiu da sala.`);
        return;
    }
  }
}
