import type { Game } from '../game/game';
import { GAME_INFO, gameKind, type GameKind } from '../game/gameKind';
import { loadSettings, saveSettings } from '../game/settings';
import { formatTime } from '../game/timing';
import { localHost, localJoin, type HostRoom, type Link } from '../net/link';
import type { LiveRace } from '../net/liveRace';
import { MAX_LAPS, MAX_NAME, type PlayerInfo, type RaceResultMsg, type RoomConfig } from '../net/protocol';
import { OnlineSession } from '../net/session';
import { KART_KINDS, KART_KIND_LABELS, KART_TRACKS, TRACKS, kartBase, kartKindOf, kartTrackChoices, kartVariant, trackById, type KartKind } from '../track/tracks';
import { disciplineOf } from '../discipline';
import { blurActive, esc, pilot, safeColor, swatch } from './html';

/**
 * Modo "Contra um amigo": corrida ao vivo pela internet entre dois browsers.
 * O anfitrião cria a sala e envia o link; o amigo abre-o e os dois correm ao
 * mesmo tempo, cada um vê o outro como fantasma (sem colisões). Revanches na
 * mesma sala, com o placar das vitórias.
 *
 * Os ecrãs usam o overlay da competição (#comp / #comp-card) com botões
 * `data-on` (os da competição são `data-act`).
 */

type Screen = 'lobby' | 'joining' | 'preparing' | 'wait' | 'results' | 'pause' | 'error';

export interface OnlineDeps {
  overlay: HTMLElement;
  card: HTMLElement;
  game: () => Game | null;
  /** troca de jogo (RC / Karting), para o convidado ficar no jogo da sala */
  applyGame: (k: GameKind) => void;
  /** de volta ao menu principal (`leftRace`: o Game saiu de uma tentativa) */
  showMenu: (leftRace: boolean) => void;
  /** o nome ou a cor mudaram na sala (o menu atualiza os campos) */
  settingsChanged: () => void;
}

/** pistas de origem de cada jogo (as do editor existem só no browser de quem as fez) */
/** pistas da lista (no Kart, as de origem: o kart escolhe-se à parte) */
const onlineTracks = (k: GameKind) => (k === 'kart' ? KART_TRACKS : TRACKS);
/** nome da pista da sala, com o kart no Kart */
const roomTrackLabel = (id: string | undefined) => {
  const def = trackById(id);
  if (!def) return id ?? '';
  return def.discipline === 'kart' ? `${def.name} · ${disciplineOf(def).label}` : def.name;
};
const knownTrack = (id: string) => TRACKS.some((t) => t.id === id) || kartTrackChoices().some((t) => t.id === id);
const lapsLabel = (n: number) => `${n} ${n === 1 ? 'volta' : 'voltas'}`;
const ENTER_GUARD_MS = 400;

export class OnlineFlow {
  private session: OnlineSession | null = null;
  private hostRoom: HostRoom | null = null;
  private code = '';
  private screen: Screen | null = null;
  private shownAt = 0;
  /** há uma tentativa a decorrer no Game */
  private running = false;
  private runToken = 0;
  private wins = { me: 0, rival: 0 };
  /** canal entre separadores (?net=local), para experimentar sem internet */
  private readonly local = new URLSearchParams(location.search).get('net') === 'local';

  constructor(private readonly deps: OnlineDeps) {
    deps.card.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-on]');
      if (btn && !btn.disabled) this.act(btn.dataset.on as string, btn);
    });
    window.addEventListener('keydown', (e) => {
      if (deps.overlay.hidden || !this.screen || e.repeat) return;
      if (e.code === 'Escape' && this.screen === 'pause') {
        setTimeout(() => this.screen === 'pause' && this.act('resume'), 0);
        return;
      }
      if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT') return;
      if (performance.now() - this.shownAt < ENTER_GUARD_MS) return;
      e.preventDefault();
      deps.card.querySelector<HTMLButtonElement>('[data-on-primary]:not([disabled])')?.click();
    });
    // fechar o separador: o outro fica a saber logo (sem esperar que a ligação caia)
    addEventListener('pagehide', () => this.session?.leave());
  }

  /** há uma sala aberta (a espera, a correr ou nos resultados) */
  get active(): boolean {
    return this.session != null || this.hostRoom != null || this.screen === 'joining';
  }

  /* ---------- entrar ---------- */

  /** anfitrião: abre a sala e mostra o link */
  async host(): Promise<void> {
    this.reset();
    const k = gameKind();
    const last = localStorage.getItem('online.room');
    let room: RoomConfig = { game: k, trackId: onlineTracks(k)[0].id, laps: 3, reversed: false };
    try {
      const saved = last ? (JSON.parse(last) as RoomConfig) : null;
      if (saved && saved.game === k && knownTrack(saved.trackId)) room = { ...room, laps: saved.laps, reversed: saved.reversed, trackId: saved.trackId };
    } catch {
      /* ignora */
    }
    this.pendingRoom = room;
    this.showLobby();
    this.setStatus('A abrir a sala…');
    try {
      const { newRoomCode, peerHost } = await import('../net/peer');
      const code = newRoomCode();
      const hr = this.local ? localHost(code) : await peerHost(code);
      if (this.screen !== 'lobby') return hr.close();
      this.hostRoom = hr;
      this.code = code;
      hr.onGuest = (link) => this.connected(link, 'host');
      hr.onError = (msg) => this.setStatus(msg, true);
      this.showLobby();
    } catch (err) {
      this.error(err instanceof Error ? err.message : String(err));
    }
  }

  /** convidado: liga à sala do link */
  async join(code: string): Promise<void> {
    this.reset();
    this.code = code;
    this.show('joining', `
      <header class="screen-head"><p class="eyebrow">Contra um amigo</p><h2>A entrar na sala…</h2></header>
      <p class="sub">A ligar diretamente ao browser do teu amigo. Pode demorar uns segundos.</p>
      <div class="buttons row"><button type="button" data-on="exit">Cancelar</button></div>`);
    try {
      const { isRoomCode, peerJoin } = await import('../net/peer');
      if (!isRoomCode(code)) throw new Error('O link da sala não está certo.');
      const link = this.local ? await localJoin(code) : await peerJoin(code);
      if (this.screen !== 'joining') return link.close();
      this.connected(link, 'guest');
    } catch (err) {
      this.error(err instanceof Error ? err.message : String(err));
    }
  }

  /** configuração da sala do anfitrião antes de haver sessão */
  private pendingRoom: RoomConfig | null = null;

  private me(): PlayerInfo {
    const s = loadSettings();
    return { name: (s.name || 'Piloto').slice(0, MAX_NAME), color: safeColor(s.color), livery: (s.livery ?? []).slice(0, 2) };
  }

  private connected(link: Link, role: 'host' | 'guest'): void {
    this.hostRoom = null; // a sala já não aceita mais ninguém (o PeerJS recusa; o canal local também)
    this.session = new OnlineSession(
      link,
      role,
      this.me(),
      {
        change: () => this.onChange(),
        prepare: (room, live) => this.prepare(room, live),
        start: (at) => this.scheduleStart(at),
        rivalFinished: (r) => this.rivalFinished(r),
        closed: (reason) => this.closed(reason),
      },
      { now: () => performance.now(), knownTrack, room: this.pendingRoom ?? undefined },
    );
    this.showLobby();
  }

  /* ---------- sala de espera ---------- */

  private get room(): RoomConfig | null {
    return this.session?.room ?? this.pendingRoom;
  }

  private get isHost(): boolean {
    return this.session ? this.session.isHost : this.pendingRoom != null;
  }

  private linkUrl(): string {
    const u = new URL(location.pathname, location.origin);
    u.searchParams.set('sala', this.code);
    if (this.local) u.searchParams.set('net', 'local');
    return u.toString();
  }

  private showLobby(): void {
    const s = this.session;
    const room = this.room;
    const host = this.isHost;
    const me = this.me();
    const tracks = room ? onlineTracks(room.game) : [];
    const rival = s?.rival;
    const trackName = room ? roomTrackLabel(room.trackId) : '';
    const roomDef = room ? trackById(room.trackId) : undefined;
    const listId = roomDef?.discipline === 'kart' ? kartBase(roomDef).id : room?.trackId;
    const config = host && room
      ? `<div class="setup-grid online-grid">
          <label>Pista <select name="track">${tracks.map((t) => `<option value="${esc(t.id)}"${t.id === listId ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
          ${roomDef?.discipline === 'kart' ? `<label>Kart <select name="kart">${KART_KINDS.map((k) => `<option value="${k}"${k === kartKindOf(roomDef) ? ' selected' : ''}>${esc(KART_KIND_LABELS[k])}</option>`).join('')}</select></label>` : ''}
          <label>Voltas <span class="stepper" data-k="laps" role="group" aria-label="Voltas"><button type="button" data-d="-1" aria-label="Menos">−</button><output>${room.laps}</output><button type="button" data-d="1" aria-label="Mais">+</button></span></label>
          <label>Sentido <select name="dir"><option value="normal"${room.reversed ? '' : ' selected'}>Normal →</option><option value="reversed"${room.reversed ? ' selected' : ''}>Invertido ←</option></select></label>
        </div>`
      : `<p class="sub online-room">${room ? `${esc(trackName)} · ${lapsLabel(room.laps)}${room.reversed ? ' · sentido invertido' : ''}` : 'À espera da configuração do anfitrião…'}</p>`;
    const linkBox = host
      ? this.code
        ? `<div class="online-link">
            <input type="text" readonly value="${esc(this.linkUrl())}" aria-label="Link da sala" />
            <button type="button" data-on="copy">Copiar link</button>
          </div>
          <p class="hint">Envia este link ao teu amigo. A sala fica aberta enquanto este separador estiver aberto.</p>`
        : ''
      : '';
    const players = `<ul class="online-players">
        <li>${pilot(me)}<small>${host ? 'anfitrião · tu' : 'tu'}</small></li>
        <li>${rival ? `${pilot(rival)}<small>${host ? 'convidado' : 'anfitrião'}</small>` : '<span class="muted">À espera do teu amigo…</span>'}</li>
      </ul>`;
    const score = this.wins.me + this.wins.rival > 0 && rival ? `<p class="sub">Vitórias: ${esc(me.name)} ${this.wins.me} – ${this.wins.rival} ${esc(rival.name)}</p>` : '';
    this.show('lobby', `
      <header class="screen-head">
        <p class="eyebrow">Contra um amigo · ${esc(GAME_INFO[room?.game ?? gameKind()].title)} · ao vivo</p>
        <h2>${host ? 'A tua sala' : 'Sala do teu amigo'}</h2>
      </header>
      ${linkBox}
      ${players}
      ${score}
      <div class="field-row online-me">
        <label class="field grow"><span>O teu nome</span><input name="name" maxlength="${MAX_NAME}" autocomplete="off" value="${esc(me.name)}" /></label>
        <label class="field"><span>Cor</span><input name="color" type="color" value="${safeColor(me.color)}" /></label>
      </div>
      ${config}
      <p class="sub online-status" aria-live="polite"></p>
      <div class="buttons row">
        <button type="button" data-on="exit">Sair da sala</button>
        ${host ? `<button type="button" class="primary" data-on="start" data-on-primary${s?.canStart ? '' : ' disabled'}>Começar corrida</button>` : ''}
      </div>
      <p class="hint">Correm os dois ao mesmo tempo; o outro aparece como fantasma (sem toques). O <kbd>Esc</kbd> não pára o tempo.</p>`);
    this.setStatus(
      !host
        ? rival
          ? `À espera que ${esc(rival.name)} comece a corrida…`
          : 'Ligado. À espera do anfitrião…'
        : !this.code
          ? 'A abrir a sala…'
          : rival
            ? `${esc(rival.name)} entrou. Quando quiseres, começa a corrida.`
            : '',
    );
    this.bindLobby();
  }

  private bindLobby(): void {
    const card = this.deps.card;
    const name = card.querySelector<HTMLInputElement>('input[name="name"]');
    const color = card.querySelector<HTMLInputElement>('input[name="color"]');
    const saveMe = () => {
      const s = loadSettings();
      s.name = name?.value.trim().slice(0, MAX_NAME) || s.name;
      s.color = color?.value ?? s.color;
      saveSettings(s);
      this.deps.settingsChanged();
      this.session?.setMe(this.me());
      const li = card.querySelector('.online-players li');
      if (li) li.innerHTML = `${pilot(this.me())}<small>${this.isHost ? 'anfitrião · tu' : 'tu'}</small>`;
    };
    name?.addEventListener('change', saveMe);
    color?.addEventListener('input', saveMe);
    const track = card.querySelector<HTMLSelectElement>('select[name="track"]');
    const dir = card.querySelector<HTMLSelectElement>('select[name="dir"]');
    const kart = card.querySelector<HTMLSelectElement>('select[name="kart"]');
    const syncStepper = (laps: number) => {
      const out = card.querySelector('.stepper output');
      if (out) out.textContent = String(laps);
      for (const b of card.querySelectorAll<HTMLButtonElement>('.stepper button')) b.disabled = Number(b.dataset.d) < 0 ? laps <= 1 : laps >= MAX_LAPS;
    };
    const update = (patch: Partial<RoomConfig>) => {
      const room = this.room;
      if (!room) return;
      const next = { ...room, ...patch };
      localStorage.setItem('online.room', JSON.stringify(next));
      // (setRoom avisa o convidado; o change que daí vem não refaz este ecrã: só o do convidado)
      if (this.session) this.session.setRoom(next);
      else this.pendingRoom = next;
      syncStepper(next.laps);
    };
    // outra pista: com o kart dela; o campo Kart troca para a versão com o outro kart
    track?.addEventListener('change', () => {
      const def = trackById(track.value);
      if (kart && def) kart.value = kartKindOf(def);
      update({ trackId: track.value });
    });
    kart?.addEventListener('change', () => {
      const def = trackById(this.room?.trackId);
      if (def) update({ trackId: kartVariant(kartBase(def), kart.value as KartKind).id });
    });
    dir?.addEventListener('change', () => update({ reversed: dir.value === 'reversed' }));
    for (const b of card.querySelectorAll<HTMLButtonElement>('.stepper button'))
      b.addEventListener('click', () => {
        const room = this.room;
        if (room) update({ laps: Math.max(1, Math.min(MAX_LAPS, room.laps + Number(b.dataset.d))) });
      });
    if (this.room) syncStepper(this.room.laps);
  }

  private setStatus(html: string, warn = false): void {
    const el = this.deps.card.querySelector<HTMLElement>('.online-status');
    if (!el) return;
    el.innerHTML = html;
    el.classList.toggle('warn', warn);
  }

  /** a sessão mudou (chegou o outro, a sala, um resultado…) */
  private onChange(): void {
    const s = this.session;
    if (!s) return;
    if (this.screen === 'lobby') {
      // o convidado muda de jogo se a sala for do outro
      if (!s.isHost && s.room && s.room.game !== gameKind()) this.deps.applyGame(s.room.game);
      // refaz o ecrã (o anfitrião só quando muda o convidado), sem tirar o foco a quem está a escrever o nome
      const typing = document.activeElement instanceof HTMLInputElement && this.deps.card.contains(document.activeElement);
      const key = `${s.rival?.name}|${s.rival?.color}|${s.isHost ? '' : JSON.stringify(s.room)}`;
      const changed = key !== this.lobbyKey;
      this.lobbyKey = key;
      if (!typing && changed) this.showLobby();
      else {
        const start = this.deps.card.querySelector<HTMLButtonElement>('[data-on="start"]');
        if (start) start.disabled = !s.canStart;
      }
    } else if (this.screen === 'wait' || this.screen === 'results') this.showAfter();
  }

  /* ---------- corrida ---------- */

  private live: LiveRace | null = null;
  /** o que o ecrã da sala mostra do outro lado (só se refaz quando muda) */
  private lobbyKey = '';

  private prepare(room: RoomConfig, live: LiveRace): void {
    this.live = live;
    const s = this.session!;
    this.show('preparing', `
      <header class="screen-head"><p class="eyebrow">Contra um amigo · ${esc(roomTrackLabel(room.trackId))} · ${lapsLabel(room.laps)}</p><h2>Prontos?</h2></header>
      <p class="sub">A carregar a pista e a acertar os relógios com ${esc(s.rival?.name ?? 'o teu amigo')}…</p>
      <div class="buttons row"><button type="button" data-on="exit">Sair da sala</button></div>`);
    const go = () => {
      const game = this.deps.game();
      if (!game) return void setTimeout(go, 300);
      if (room.game !== gameKind()) this.deps.applyGame(room.game);
      const def = trackById(room.trackId);
      if (!def) return this.error('Esta pista não existe neste browser.');
      if (game.mode === 'race') game.exitRace();
      if (game.trackDef !== def) game.loadTrack(def, true);
      s.ready();
    };
    // deixa o ecrã aparecer antes de carregar a pista (pode demorar um pouco)
    setTimeout(go, 30);
  }

  private scheduleStart(at: number): void {
    const wait = Math.max(0, at - performance.now());
    setTimeout(() => this.run(), wait);
  }

  private run(): void {
    const s = this.session;
    const game = this.deps.game();
    const room = s?.room;
    if (!s || !game || !room || !this.live || s.phase === 'closed') return;
    const me = this.me();
    const token = ++this.runToken;
    this.hide();
    this.running = true;
    const live = this.live;
    game.startRun(
      {
        player: { name: me.name, color: me.color, livery: me.livery },
        laps: room.laps,
        ghosts: [],
        label: `Contra ${s.rival?.name ?? 'amigo'}`,
        reversed: room.reversed,
        live: { race: live, send: (st) => s.sendState(st) },
        gridSlot: s.isHost ? 0 : 1,
      },
      (outcome) => {
        if (token !== this.runToken) return;
        this.running = false;
        game.setInputHold(false);
        s.finish(outcome.result);
        this.showAfter();
      },
    );
    s.racing();
  }

  /** pausa pedida pelo Game (Esc): o tempo continua, o carro fica sem comandos */
  pause(): void {
    if (!this.running) return;
    this.deps.game()?.setInputHold(true);
    this.show('pause', `
      <header class="screen-head"><p class="eyebrow">Corrida ao vivo</p><h2>O tempo não pára</h2></header>
      <div class="buttons">
        <button type="button" class="primary" data-on="resume" data-on-primary>Continuar</button>
        <button type="button" data-on="abort">Desistir</button>
      </div>
      <p class="hint">Com este cartão aberto o carro fica sem comandos e o cronómetro continua. <kbd>Esc</kbd> volta à corrida.</p>`, true);
  }

  private rivalFinished(r: RaceResultMsg): void {
    const name = this.session?.rival?.name ?? 'O teu amigo';
    if (this.running) this.deps.game()?.toast(r.time == null ? `${name} desistiu` : `${name} acabou: ${formatTime(r.time)}`, 2600);
  }

  /** depois da minha meta: à espera do outro, ou os resultados */
  private showAfter(): void {
    const s = this.session;
    if (!s || this.running) return;
    const me = this.me();
    const rival = s.rival ?? { name: 'Amigo', color: '#888888', livery: [] };
    const mine = s.myResult;
    if (!mine) return;
    const theirs = s.rivalResult;
    const gone = s.phase === 'closed';
    if (!theirs && !gone) {
      const lapsDone = this.live?.rival.laps.length ?? 0;
      this.show('wait', `
        <header class="screen-head"><p class="eyebrow">Contra ${esc(rival.name)}</p><h2>${mine.time == null ? 'Desististe' : formatTime(mine.time)}</h2></header>
        <p class="sub">À espera de ${esc(rival.name)}… (${lapsDone}/${s.room?.laps ?? 0} voltas)</p>
        <div class="buttons"><button type="button" data-on="exit">Sair da sala</button></div>`, true);
      return;
    }
    const rows = [
      { p: me, r: mine, me: true },
      { p: rival, r: theirs ?? { time: null, laps: [], bestLap: null }, me: false },
    ].sort((a, b) => (a.r.time ?? Infinity) - (b.r.time ?? Infinity));
    const winnerMe = rows[0].me && rows[0].r.time != null;
    const winnerRival = !rows[0].me && rows[0].r.time != null;
    // conta a vitória uma vez por corrida
    if (this.countedRace !== s.raceNo && (theirs || gone)) {
      this.countedRace = s.raceNo;
      if (winnerMe) this.wins.me++;
      else if (winnerRival) this.wins.rival++;
    }
    const lead = rows[0].r.time;
    const table = `<table class="tbl"><thead><tr><th></th><th>Piloto</th><th class="t">Total</th><th class="t">Melhor volta</th><th class="t">Diferença</th></tr></thead><tbody>${rows
      .map((e, i) => `<tr class="${e.me ? 'me' : ''}"><td class="num">${e.r.time == null ? '—' : `${i + 1}.º`}</td><td>${pilot(e.p)}</td>
        <td class="t">${e.r.time == null ? '<span class="dnf">Desistiu</span>' : formatTime(e.r.time)}</td>
        <td class="t">${e.r.bestLap == null ? '—' : formatTime(e.r.bestLap)}</td>
        <td class="t">${i === 0 || e.r.time == null || lead == null ? '' : `+${(e.r.time - lead).toFixed(3)}`}</td></tr>`)
      .join('')}</tbody></table>`;
    const title = gone && !theirs ? `${esc(rival.name)} saiu` : winnerMe ? 'Ganhaste!' : winnerRival ? `Ganhou ${esc(rival.name)}` : 'Sem vencedor';
    this.show('results', `
      <header class="screen-head"><p class="eyebrow">Contra um amigo · ${esc(roomTrackLabel(s.room?.trackId))} · ${lapsLabel(s.room?.laps ?? 0)}</p>
        <h2 class="pilot-title">${winnerMe ? swatch(me.color, 'big') : winnerRival ? swatch(rival.color, 'big') : ''}${title}</h2></header>
      ${table}
      <p class="sub">Vitórias: ${esc(me.name)} ${this.wins.me} – ${this.wins.rival} ${esc(rival.name)}</p>
      ${gone ? `<p class="sub warn">${esc(s.closeReason)}</p>` : ''}
      <div class="buttons row">
        <button type="button" data-on="exit">Sair da sala</button>
        ${!gone && s.isHost ? '<button type="button" data-on="lobby">Mudar pista</button><button type="button" class="primary" data-on="again" data-on-primary>Revanche</button>' : ''}
        ${!gone && !s.isHost ? `<span class="muted online-wait">À espera que ${esc(rival.name)} comece a revanche…</span>` : ''}
      </div>`);
  }

  private countedRace = 0;

  private closed(reason: string): void {
    const game = this.deps.game();
    if (this.running) {
      // a correr: continua sozinho até ao fim (o fantasma fica parado)
      game?.toast(reason, 3500);
      return;
    }
    if (this.screen === 'results' || this.screen === 'wait') return this.showAfter();
    if (this.screen && this.screen !== 'error') this.error(reason);
  }

  private error(msg: string): void {
    this.show('error', `
      <header class="screen-head"><p class="eyebrow">Contra um amigo</p><h2>Sem ligação</h2></header>
      <p class="sub warn">${esc(msg)}</p>
      <div class="buttons row">
        <button type="button" data-on="exit">Menu principal</button>
        ${this.isHost || !this.code ? '<button type="button" class="primary" data-on="rehost" data-on-primary>Criar outra sala</button>' : '<button type="button" class="primary" data-on="rejoin" data-on-primary>Tentar outra vez</button>'}
      </div>`);
  }

  /* ---------- botões ---------- */

  private act(a: string, btn?: HTMLButtonElement): void {
    const game = this.deps.game();
    const s = this.session;
    switch (a) {
      case 'copy': {
        const url = this.linkUrl();
        const input = this.deps.card.querySelector<HTMLInputElement>('.online-link input');
        const done = () => btn && ((btn.textContent = 'Copiado ✓'), setTimeout(() => btn.isConnected && (btn.textContent = 'Copiar link'), 1600));
        navigator.clipboard?.writeText(url).then(done, () => {
          input?.select();
          document.execCommand('copy');
          done();
        }) ?? (input?.select(), document.execCommand('copy'), done());
        return;
      }
      case 'start':
      case 'again':
        s?.startRace();
        return;
      case 'lobby':
        return this.showLobby();
      case 'resume':
        game?.setInputHold(false);
        this.hide();
        return;
      case 'abort':
        if (!confirm('Desistir desta corrida?')) return;
        this.hide();
        game?.setInputHold(false);
        game?.abortRun();
        return;
      case 'rehost':
        return void this.host();
      case 'rejoin':
        return void this.join(this.code);
      case 'exit':
        return this.exit();
    }
  }

  /** sai da sala e volta ao menu */
  exit(): void {
    const game = this.deps.game();
    this.reset();
    const leftRace = game?.mode === 'race';
    if (leftRace) game!.exitRace();
    // o link da sala já não serve: tira-o da barra de endereço
    const u = new URL(location.href);
    if (u.searchParams.has('sala')) {
      u.searchParams.delete('sala');
      u.searchParams.delete('net');
      history.replaceState(null, '', u.toString());
    }
    this.hide();
    this.deps.showMenu(leftRace);
  }

  private reset(): void {
    this.runToken++;
    this.running = false;
    this.session?.leave();
    this.session = null;
    this.hostRoom?.close();
    this.hostRoom = null;
    this.pendingRoom = null;
    this.live = null;
    this.code = '';
    this.wins = { me: 0, rival: 0 };
    this.countedRace = 0;
    this.deps.game()?.setInputHold(false);
  }

  /* ---------- ecrãs ---------- */

  private show(screen: Screen, html: string, narrow = false): void {
    this.screen = screen;
    this.shownAt = performance.now();
    this.deps.card.innerHTML = html;
    this.deps.card.classList.toggle('narrow', narrow);
    this.deps.card.scrollTop = 0;
    this.deps.overlay.hidden = false;
    blurActive();
  }

  hide(): void {
    this.screen = null;
    this.deps.overlay.hidden = true;
    blurActive();
  }
}
