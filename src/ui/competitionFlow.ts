import {
  addRaceGhost,
  clearCompetition,
  createCompetition,
  currentPlayer,
  emptyGhosts,
  ghostsForRun,
  heatCourseId,
  heatFlipAt,
  heatFlips,
  heatReversed,
  heatTrack,
  isFinished,
  lastKart,
  loadCompetition,
  loadRaceGhosts,
  provisionalStandings,
  recordRun,
  saveCompetition,
  saveRaceGhosts,
  type Competition,
  type GhostMode,
  type Player,
  type RaceGhosts,
  type RunResult,
} from '../game/competition';
import type { Game } from '../game/game';
import { KART_KINDS, kartBase, kartKindOf, kartVariant, trackById, type KartKind } from '../track/tracks';
import type { RunOutcome } from '../game/run';
import { blurActive } from './html';
import { finalHtml, handoverHtml, pauseHtml, resultHtml } from './screens';
import { configFromSetup, loadSetup, renderSetup, saveSetup, setupFromCompetition, type SetupState, type TrackOption } from './setup';

type Screen = 'setup' | 'handover' | 'result' | 'final' | 'pause';

/** depois de um ecrã aparecer, o Enter só conta passado este tempo (quem acabou de correr pode ter teclas carregadas) */
const ENTER_GUARD_MS = 400;
/** se o Game não chamar o onDone depois de abortRun(), a desistência grava-se ao fim deste tempo */
const ABORT_FALLBACK_MS = 1500;

export interface FlowDeps {
  /** overlay onde se desenham os ecrãs da competição */
  overlay: HTMLElement;
  card: HTMLElement;
  /** null enquanto o cenário carrega */
  game: () => Game | null;
  /** pistas que se podem escolher (lidas de cada vez: as do editor podem mudar) */
  tracks: () => TrackOption[];
  /** mostra o menu principal (no separador Competição); `leftRace` = acabou de sair de uma tentativa (o Game voltou ao contra-relógio) */
  showMenu: (leftRace: boolean) => void;
}

/**
 * Fluxo do modo Competição (hot-seat): configuração → vez de cada piloto →
 * tentativa (Game.startRun) → resultado → … → pódio. A competição e os
 * fantasmas gravam-se depois de cada tentativa, para se poder continuar
 * mais tarde.
 */
export class CompetitionFlow {
  comp: Competition | null;
  private ghosts: RaceGhosts;
  /** kart escolhido no ecrã da vez, por `${manga}:${piloto}` (até correr; depois fica no resultado) */
  private kartPick = new Map<string, KartKind>();
  /** false nas capturas de depuração (?screen, ?race): não mexe no que está gravado */
  persist = true;
  private screen: Screen | null = null;
  private shownAt = 0;
  /** há uma tentativa a decorrer no Game */
  private running = false;
  /** cada tentativa tem um número; um onDone atrasado de uma tentativa abandonada é ignorado */
  private runToken = 0;

  constructor(private readonly deps: FlowDeps) {
    this.comp = loadCompetition();
    this.ghosts = this.comp ? loadRaceGhosts() : emptyGhosts();
    this.listen(deps);
  }

  /** trocou-se de jogo (RC Racing / Karting): a competição gravada é a desse jogo */
  reload(): void {
    this.comp = loadCompetition();
    this.ghosts = this.comp ? loadRaceGhosts() : emptyGhosts();
  }

  private listen(deps: FlowDeps): void {

    deps.card.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
      if (btn && !btn.disabled) this.act(btn.dataset.act as string, btn.dataset.kart);
    });
    window.addEventListener('keydown', (e) => {
      if (deps.overlay.hidden || e.repeat || !this.screen || this.screen === 'setup') return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.code === 'Escape' && this.screen === 'pause') {
        // depois do Keyboard do Game (que ignora o Esc em pausa): se retomasse já, o Game voltava a pausar
        setTimeout(() => this.screen === 'pause' && this.act('resume'), 0);
        return;
      }
      if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
      if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT') return; // o próprio elemento trata do Enter
      if (performance.now() - this.shownAt < ENTER_GUARD_MS) return;
      e.preventDefault();
      deps.card.querySelector<HTMLButtonElement>('[data-primary]')?.click();
    });
  }

  get visible(): boolean {
    return !this.deps.overlay.hidden;
  }

  /** "Manga 2/3 · a seguir: Ana", para o menu principal */
  status(): string {
    const c = this.comp;
    if (!c) return '';
    if (isFinished(c)) return 'Competição terminada';
    return `Manga ${c.heat + 1}/${c.config.heats} · ${heatTrack(c, c.heat).name} · a seguir: ${currentPlayer(c)?.name ?? ''}`;
  }

  /** "Continuar competição" no menu */
  continue(): void {
    if (!this.comp) return this.openSetup();
    if (isFinished(this.comp)) this.final();
    else this.handover();
  }

  /** abandona a competição gravada */
  abandon(): void {
    this.comp = null;
    this.ghosts = emptyGhosts();
    this.kartPick.clear();
    if (this.persist) clearCompetition();
  }

  openSetup(prefill?: SetupState): void {
    const state = prefill ?? loadSetup(this.deps.tracks());
    this.show('setup', '');
    renderSetup(this.deps.card, state, this.deps.tracks(), {
      back: () => this.toMenu(),
      start: (s) => this.begin(s),
    });
    this.deps.card.querySelector<HTMLInputElement>('.players input[type="text"]')?.focus();
  }

  /** começa já a competição (ex.: ?race=N, sem menus) */
  begin(s: SetupState, opts: { skipHandover?: boolean; confirmReplace?: boolean } = {}): void {
    const replace = opts.confirmReplace ?? true;
    if (replace && this.comp && !isFinished(this.comp) && !confirm('Já há uma competição a decorrer. Começar uma nova apaga-a. Continuar?')) return;
    if (this.persist) saveSetup(s);
    this.abandon();
    this.comp = createCompetition(configFromSetup(s, this.deps.tracks()));
    this.save();
    if (opts.skipHandover) this.run();
    else this.handover();
  }

  /** mostra uma competição já feita (amostras de depuração) */
  showSample(c: Competition, screen: 'handover' | 'result' | 'final', last?: { heat: number; player: Player; result: RunResult }): void {
    this.persist = false;
    this.comp = c;
    this.ghosts = emptyGhosts();
    this.kartPick.clear();
    if (screen === 'result' && last) this.result(last.heat, last.player, last.result);
    else if (screen === 'final') this.final();
    else this.handover();
  }

  /** pausa pedida pelo Game a meio de uma tentativa */
  pause(): void {
    if (!this.running || !this.comp) return; // tentativa já acabou: o ecrã de resultado trata do resto
    this.show('pause', pauseHtml(this.comp));
  }

  /** mostra o cartão de pausa sem tentativa a decorrer (captura de ecrã ?screen=pause) */
  debugPause(): void {
    if (this.comp) this.show('pause', pauseHtml(this.comp));
  }

  hide(): void {
    this.screen = null;
    this.deps.overlay.hidden = true;
    blurActive();
  }

  /* ---------- ecrãs ---------- */

  private show(screen: Screen, html: string): void {
    this.screen = screen;
    this.shownAt = performance.now();
    this.deps.card.innerHTML = html;
    this.deps.card.classList.toggle('narrow', screen === 'pause');
    this.deps.card.scrollTop = 0;
    this.deps.overlay.hidden = false;
    blurActive();
  }

  private handover(error?: string): void {
    const c = this.comp;
    const p = c && currentPlayer(c);
    if (!c || !p) return this.final();
    this.show('handover', handoverHtml(c, ghostsForRun(c, this.ghosts, p.id).length, error, this.kartFor(c, p.id) ?? undefined));
  }

  /**
   * Kart do piloto nesta manga (null se não for de kart): o que escolheu no ecrã da vez; senão o
   * da última manga em que correu nesta pista; senão o sugerido na configuração; senão o da pista.
   */
  private kartFor(c: Competition, playerId: number): KartKind | null {
    const def = trackById(heatTrack(c, c.heat).id);
    if (!def || def.discipline !== 'kart') return null;
    const picked = this.kartPick.get(`${c.heat}:${playerId}`);
    if (picked) return picked;
    const base = kartBase(def).id;
    const last = lastKart(c, playerId, c.heat, (h) => {
      const d = trackById(heatTrack(c, h).id);
      return !!d && kartBase(d).id === base;
    });
    const isKind = (k: unknown): k is KartKind => KART_KINDS.includes(k as KartKind);
    if (isKind(last)) return last;
    if (isKind(c.config.kart)) return c.config.kart;
    return kartKindOf(def);
  }

  private result(heat: number, player: Player, result: RunResult): void {
    if (!this.comp) return;
    this.show('result', resultHtml(this.comp, heat, player, result));
  }

  private final(): void {
    if (!this.comp) return this.toMenu();
    this.show('final', finalHtml(this.comp));
  }

  /* ---------- ações dos botões ---------- */

  private act(a: string, kart?: string): void {
    const game = this.deps.game();
    switch (a) {
      case 'kart': {
        // troca de kart no ecrã da vez (só para esta manga deste piloto)
        const c = this.comp;
        const p = c && currentPlayer(c);
        if (c && p && KART_KINDS.includes(kart as KartKind)) this.kartPick.set(`${c.heat}:${p.id}`, kart as KartKind);
        return this.handover();
      }
      case 'run':
        return this.run();
      case 'next':
        return this.continue();
      case 'menu':
        // a competição fica gravada; quando se sai do pódio, acabou de vez
        if (this.screen === 'final') this.abandon();
        return this.toMenu();
      case 'new': {
        const base = loadSetup(this.deps.tracks());
        const prefill = this.comp ? setupFromCompetition(this.comp, this.deps.tracks(), base) : base;
        this.abandon();
        return this.openSetup(prefill);
      }
      case 'resume':
        this.hide();
        game?.resume();
        return;
      case 'restart':
        // a mesma tentativa, outra vez da grelha: não grava nada nem chama o onDone
        if (!this.running) return;
        this.hide();
        game?.restartRun();
        return;
      case 'ghosts':
        return this.cycleGhosts();
      case 'abort':
        return this.abortRun();
      case 'exit':
        // a tentativa não conta; a competição continua gravada como estava
        this.running = false;
        this.runToken++;
        return this.toMenu();
    }
  }

  private toMenu(): void {
    const game = this.deps.game();
    const leftRace = game?.mode === 'race';
    if (leftRace) game.exitRace();
    this.hide();
    this.deps.showMenu(leftRace);
  }

  /** a tentativa do piloto atual */
  private run(): void {
    const c = this.comp;
    const p = c && currentPlayer(c);
    const game = this.deps.game();
    if (!c || !p) return;
    if (!game) return this.handover('O cenário ainda está a carregar… tenta daqui a pouco.');
    // a competição pode ser noutra pista que não a carregada; no kart, com o kart do piloto
    const heatDef = trackById(heatTrack(c, c.heat).id);
    const kart = this.kartFor(c, p.id);
    const def = heatDef && kart ? kartVariant(kartBase(heatDef), kart) : heatDef;
    // pista do editor apagada entretanto: não corre noutra pista
    if (!def) return this.handover('A pista desta manga já não existe.');
    // mesmo id mas outra definição (pista do editor alterada): recarrega
    if (game.trackDef !== def) game.loadTrack(def, true);
    const token = ++this.runToken;
    this.hide();
    this.running = true;
    try {
      game.startRun(
        {
          player: { name: p.name, color: p.color, livery: p.livery ?? [] },
          laps: c.config.laps,
          ghosts: ghostsForRun(c, this.ghosts, p.id),
          rivals: ghostsForRun(c, this.ghosts, p.id, 'all'),
          label: `Manga ${c.heat + 1}/${c.config.heats}${heatFlips(c, c.heat) ? (heatReversed(c, c.heat) ? ' ←⇄→' : ' →⇄←') : heatReversed(c, c.heat) ? ' ←' : ''}`,
          reversed: heatReversed(c, c.heat),
          flipAt: heatFlipAt(c, c.heat),
          provisional: c.config.players.length > 1 ? (time) => {
            const pr = provisionalStandings(c, time);
            return {
              rows: pr.rows.map((r) => ({ position: r.standing.position, name: r.standing.player.name, color: r.standing.player.color, me: r.me, points: r.standing.points, gain: r.gain, move: r.move })),
              heatPosition: pr.heatPosition,
              heatOf: pr.heatOf,
            };
          } : undefined,
        },
        (outcome) => {
          if (token === this.runToken && this.running) this.finishRun(outcome);
        },
      );
    } catch (err) {
      console.error(err);
      this.running = false;
      this.runToken++;
      this.handover(`Não foi possível começar a tentativa: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** muda o modo dos fantasmas da competição; a meio de uma tentativa (pausa) troca-os já */
  private cycleGhosts(): void {
    const c = this.comp;
    if (!c) return;
    const order: GhostMode[] = ['all', 'best', 'off'];
    c.config.ghosts = order[(order.indexOf(c.config.ghosts) + 1) % order.length];
    this.save();
    const p = currentPlayer(c);
    if (this.screen === 'pause') {
      if (this.running && p) this.deps.game()?.setRunGhosts(ghostsForRun(c, this.ghosts, p.id));
      this.show('pause', pauseHtml(c));
    } else if (this.screen === 'handover') this.handover();
  }

  private abortRun(): void {
    if (!confirm('Desistir desta manga? Conta como desistência (0 pontos).')) return;
    const token = this.runToken;
    this.hide();
    this.deps.game()?.abortRun();
    // salvaguarda: se o Game não chamar o onDone, a desistência grava-se na mesma
    setTimeout(() => {
      if (token === this.runToken && this.running) this.finishRun({ result: { time: null, laps: [], bestLap: null }, ghost: null });
    }, ABORT_FALLBACK_MS);
  }

  private finishRun(outcome: RunOutcome): void {
    const c = this.comp;
    const p = c && currentPlayer(c);
    this.running = false;
    this.runToken++;
    if (!c || !p) return;
    const heat = c.heat;
    const kart = this.kartFor(c, p.id);
    recordRun(c, kart ? { ...outcome.result, kart } : outcome.result);
    // o fantasma fica no percurso da manga (o mesmo para os dois karts: quem corre com outro
    // kart vê-o na mesma)
    if (outcome.ghost) addRaceGhost(this.ghosts, p.id, { ...outcome.ghost, trackId: heatCourseId(c, heat) });
    this.save();
    this.result(heat, p, outcome.result);
  }

  private save(): void {
    if (!this.persist || !this.comp) return;
    saveCompetition(this.comp);
    saveRaceGhosts(this.ghosts);
  }
}
