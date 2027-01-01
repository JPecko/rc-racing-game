import {
  GHOST_MODE_LABELS,
  MAX_HEATS,
  MAX_LAPS,
  MAX_PLAYERS,
  PLAYER_COLORS,
  POINTS_SYSTEM_LABELS,
  START_ORDER_LABELS,
  pointsScale,
  type PointsSystem,
  type Competition,
  type CompetitionConfig,
  type GhostMode,
  type StartOrder,
  heatTrack,
  cleanLivery,
} from '../game/competition';
import { esc, safeColor } from './html';
import { isCustomId } from '../track/customFormat';
import { GAME_INFO, gameKey, gameKind } from '../game/gameKind';
import { KART_KINDS, KART_KIND_LABELS, kartBase, kartKindOf, kartVariant, trackById, type KartKind } from '../track/tracks';

/** pista que se pode escolher na competição */
export interface TrackOption {
  id: string;
  name: string;
  /** pontos a multiplicar nas mangas desta pista (Grand Slam: 2) */
  pointsMultiplier?: number;
  /** pista de kart (a competição corre-se toda com o mesmo veículo) */
  kart?: boolean;
  /** veículo da pista, mostrado a seguir ao nome (kart: "Kart 125" / "Kart elétrico") */
  vehicle?: string;
}

/** veículo de uma competição: carro RC ou kart (125 ou elétrico, conforme a pista) */
export type Vehicle = 'rc' | 'kart';
export const VEHICLE_LABELS: Record<Vehicle, string> = { rc: 'Carro RC', kart: 'Kart' };
export const vehicleOf = (t: TrackOption | undefined): Vehicle => (t?.kart ? 'kart' : 'rc');

/**
 * `<option>`s das pistas: as do jogo primeiro, as do editor num
 * `<optgroup label="Pistas personalizadas">` (nomes escapados: vêm do utilizador)
 * e as de kart num `<optgroup label="Kart">`, com o veículo de cada uma a seguir ao nome.
 */
export function trackOptionsHtml(tracks: TrackOption[]): string {
  const opt = (t: TrackOption) => `<option value="${esc(t.id)}">${esc(t.name)}${t.vehicle ? ` · ${esc(t.vehicle)}` : ''}</option>`;
  const group = (label: string, list: TrackOption[]) => (list.length ? `<optgroup label="${label}">${list.map(opt).join('')}</optgroup>` : '');
  const rc = tracks.filter((t) => !t.kart);
  const custom = rc.filter((t) => isCustomId(t.id));
  const builtIn = rc.filter((t) => !isCustomId(t.id));
  const kart = tracks.filter((t) => t.kart);
  // só pistas de kart (competição de kart): sem grupo
  if (!rc.length) return kart.map(opt).join('');
  return builtIn.map(opt).join('') + group('Pistas personalizadas', custom) + group('Kart', kart);
}

/** o que o ecrã de configuração edita; guarda-se para a próxima competição */
export interface SetupState {
  /** pista da 1.ª manga (igual a `tracks[0]`) */
  trackId: string;
  /** pista de cada manga; sempre MAX_HEATS entradas */
  tracks: string[];
  /** quantos pilotos entram */
  count: number;
  /** sempre MAX_PLAYERS entradas: quem baixa de 4 para 2 pilotos e volta a 4 não perde os nomes */
  /** `livery`: cores extra da pintura do kart (0 a 2, além de `color`) */
  players: { name: string; color: string; livery: string[] }[];
  laps: number;
  heats: number;
  ghosts: GhostMode;
  /** sentido de cada manga (true = invertido); sempre MAX_HEATS entradas */
  reversed: boolean[];
  /** a manga inverte o sentido a meio (`reversed` = sentido da 1.ª metade) */
  flip: boolean[];
  /** ordem de saída a partir da 2.ª manga */
  startOrder: StartOrder;
  /** a 1.ª manga sai por sorteio */
  drawFirst: boolean;
  /** sistema de pontos por manga */
  points: PointsSystem;
  /** kart (competição de kart): o de cada pista, ou o mesmo em todas as mangas */
  kart: KartChoice;
}

/** kart de uma competição: o de cada pista ('track') ou um só para todas as mangas */
export type KartChoice = 'track' | KartKind;
export const KART_CHOICE_LABELS: Record<KartChoice, string> = { track: 'Kart de cada pista', ...KART_KIND_LABELS };
/** ordem no menu (as chaves numéricas, como '125', viriam primeiro num objeto) */
const KART_CHOICES: KartChoice[] = ['track', '125', 'electric'];

/** id da pista de uma manga com o kart escolhido (a versão com o outro kart tem o id com sufixo) */
export function heatTrackId(id: string, kart: KartChoice): string {
  const def = trackById(id);
  if (!def || def.discipline !== 'kart' || kart === 'track') return id;
  return kartVariant(kartBase(def), kart).id;
}

/** a pista de origem (lista das mangas) de um id com ou sem o sufixo do kart */
const baseId = (id: unknown): unknown => {
  if (typeof id !== 'string') return id;
  const def = trackById(id);
  return def && def.discipline === 'kart' ? kartBase(def).id : id;
};

/** a última configuração, uma por jogo (RC Racing / Karting) */
const KEY_BASE = 'rc.competition.setup';

const clamp = (v: unknown, lo: number, hi: number, def: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
};

const defaultName = (i: number) => `Piloto ${i + 1}`;

/** luminância aproximada (0..1) de uma cor #rrggbb */
const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};

export function defaultSetup(trackId: string): SetupState {
  return {
    trackId,
    tracks: Array.from({ length: MAX_HEATS }, () => trackId),
    count: 2,
    players: Array.from({ length: MAX_PLAYERS }, (_, i) => ({ name: defaultName(i), color: PLAYER_COLORS[i % PLAYER_COLORS.length], livery: [] as string[] })),
    laps: 3,
    heats: 3,
    ghosts: 'all',
    reversed: Array.from({ length: MAX_HEATS }, () => false),
    flip: Array.from({ length: MAX_HEATS }, () => false),
    startOrder: 'leaderFirst',
    drawFirst: false,
    points: 'f1',
    kart: 'track',
  };
}

/** junta o que vier (gravado ou de uma competição) aos valores por omissão, dentro dos limites */
function normalize(raw: Partial<SetupState> | null, tracks: TrackOption[]): SetupState {
  const d = defaultSetup(tracks[0].id);
  if (!raw) return d;
  const players = d.players.map((p, i) => {
    const r = raw.players?.[i];
    return {
      name: typeof r?.name === 'string' ? r.name.slice(0, 16) : p.name,
      color: r?.color && safeColor(r.color) === r.color ? r.color : p.color,
      livery: cleanLivery(r?.livery),
    };
  });
  const known = (id: unknown): id is string => typeof id === 'string' && tracks.some((t) => t.id === id);
  const rawTrack = baseId(raw.trackId);
  const trackId = known(rawTrack) ? rawTrack : d.trackId;
  // a competição é toda com o mesmo veículo: o da pista da 1.ª manga
  const vehicle = vehicleOf(tracks.find((t) => t.id === trackId));
  const fits = (id: unknown): id is string => known(id) && vehicleOf(tracks.find((t) => t.id === id)) === vehicle;
  // configurações gravadas antes da pista por manga: todas na pista que havia
  const heatTracks: string[] = [];
  for (let h = 0; h < MAX_HEATS; h++) {
    const t = baseId(raw.tracks?.[h]);
    heatTracks.push(fits(t) ? t : h === 0 || !raw.tracks ? trackId : heatTracks[h - 1]);
  }
  return {
    trackId: heatTracks[0],
    tracks: heatTracks,
    count: clamp(raw.count, 1, MAX_PLAYERS, d.count),
    players,
    laps: clamp(raw.laps, 1, MAX_LAPS, d.laps),
    heats: clamp(raw.heats, 1, MAX_HEATS, d.heats),
    ghosts: raw.ghosts && raw.ghosts in GHOST_MODE_LABELS ? raw.ghosts : d.ghosts,
    reversed: d.reversed.map((_, h) => raw.reversed?.[h] === true),
    flip: d.flip.map((_, h) => raw.flip?.[h] === true),
    startOrder: raw.startOrder && raw.startOrder in START_ORDER_LABELS ? raw.startOrder : d.startOrder,
    drawFirst: raw.drawFirst === true,
    points: raw.points && raw.points in POINTS_SYSTEM_LABELS ? raw.points : d.points,
    kart: raw.kart && raw.kart in KART_CHOICE_LABELS ? raw.kart : d.kart,
  };
}

export function loadSetup(tracks: TrackOption[]): SetupState {
  try {
    const raw = localStorage.getItem(gameKey(KEY_BASE));
    return normalize(raw ? (JSON.parse(raw) as Partial<SetupState>) : null, tracks);
  } catch {
    return normalize(null, tracks);
  }
}

export function saveSetup(s: SetupState): void {
  try {
    localStorage.setItem(gameKey(KEY_BASE), JSON.stringify(s));
  } catch {
    /* sem espaço: ignora */
  }
}

/** configuração com os mesmos pilotos e regras de uma competição (para "Nova competição") */
/** o kart de uma competição já feita: um só se todas as mangas o usaram fora da pista dele */
function kartOfCompetition(c: Competition): KartChoice {
  const defs = Array.from({ length: c.config.heats }, (_, h) => trackById(heatTrack(c, h).id)).filter((d) => d?.discipline === 'kart');
  if (!defs.length) return 'track';
  const kinds = defs.map((d) => kartKindOf(d!));
  if (defs.every((d, i) => kinds[i] === kartKindOf(kartBase(d!)))) return 'track';
  return KART_KINDS.find((k) => kinds.every((x) => x === k)) ?? 'track';
}

export function setupFromCompetition(c: Competition, tracks: TrackOption[], base: SetupState): SetupState {
  const players = base.players.map((p, i) => ({ ...p, ...c.config.players[i], livery: cleanLivery(c.config.players[i]?.livery ?? p.livery) }));
  return normalize(
    {
      trackId: c.config.trackId,
      // mangas a mais na configuração gravada ficam com a pista da última manga da competição
      tracks: Array.from({ length: MAX_HEATS }, (_, h) => heatTrack(c, Math.min(h, c.config.heats - 1)).id),
      count: c.config.players.length,
      players,
      laps: c.config.laps,
      heats: c.config.heats,
      ghosts: c.config.ghosts,
      reversed: c.config.reversed ?? [],
      flip: c.config.flip ?? [],
      startOrder: c.config.startOrder,
      // com sorteio em cada manga a caixa não conta: fica como estava na configuração gravada
      drawFirst: c.config.startOrder === 'random' ? base.drawFirst : c.config.drawFirst,
      points: c.config.points,
      kart: kartOfCompetition(c),
    },
    tracks,
  );
}

export function configFromSetup(s: SetupState, tracks: TrackOption[]): CompetitionConfig {
  const byId = (id: string) => tracks.find((t) => t.id === id) ?? tracks[0];
  const heatTracks = s.tracks.slice(0, s.heats).map((id) => {
    const t = byId(id);
    // kart: a pista com o kart escolhido (recordes e fantasmas de cada kart à parte)
    return { id: t.kart ? heatTrackId(t.id, s.kart) : t.id, name: t.name, pointsMultiplier: t.pointsMultiplier };
  });
  return {
    trackId: heatTracks[0].id,
    trackName: heatTracks[0].name,
    heatTracks,
    players: s.players.slice(0, s.count).map((p, id) => ({ id, name: p.name.trim() || defaultName(id), color: p.color, livery: [...p.livery] })),
    laps: s.laps,
    heats: s.heats,
    ghosts: s.ghosts,
    reversed: s.reversed.slice(0, s.heats),
    flip: s.flip.slice(0, s.heats).map((f) => f && s.laps >= 2),
    startOrder: s.startOrder,
    drawFirst: s.drawFirst,
    points: s.points,
  };
}

function stepper(key: string, value: number, label: string): string {
  return `<span class="stepper" data-k="${key}" role="group" aria-label="${esc(label)}">
    <button type="button" data-d="-1" aria-label="Menos">−</button><output>${value}</output><button type="button" data-d="1" aria-label="Mais">+</button>
  </span>`;
}

/**
 * Ecrã de configuração da competição: pista, pilotos (nome e cor), voltas por
 * manga, número de mangas e fantasmas. Edita `state` no sítio.
 */
export function renderSetup(
  root: HTMLElement,
  state: SetupState,
  tracks: TrackOption[],
  on: { start: (s: SetupState) => void; back: () => void },
): void {
  const vehicleTracks = (v: Vehicle) => tracks.filter((t) => vehicleOf(t) === v);
  const vehicles = (Object.keys(VEHICLE_LABELS) as Vehicle[]).filter((v) => vehicleTracks(v).length > 0);
  const vehicleNow = () => vehicleOf(tracks.find((t) => t.id === state.tracks[0]));
  let trackOptions = trackOptionsHtml(vehicleTracks(vehicleNow()));
  root.innerHTML = `
    <form class="setup" novalidate>
      <header class="screen-head">
        <p class="eyebrow">Nova competição · ${esc(GAME_INFO[gameKind()].title)}</p>
        <h2>Competição</h2>
      </header>
      <div class="setup-grid">
        <label title="Carro RC ou kart: todas as mangas com o mesmo veículo"${vehicles.length < 2 ? ' hidden' : ''}>Veículo <select name="vehicle">${vehicles
          .map((v) => `<option value="${v}">${esc(VEHICLE_LABELS[v])}</option>`)
          .join('')}</select></label>
        <label title="O kart das mangas: o de cada pista (125 ao ar livre, elétrico no indoor) ou o mesmo em todas"${vehicleNow() === 'kart' ? '' : ' hidden'}>Kart <select name="kart">${KART_CHOICES
          .map((k) => `<option value="${k}">${esc(KART_CHOICE_LABELS[k])}</option>`)
          .join('')}</select></label>
        <label title="Muda a pista de todas as mangas; em baixo escolhe-se a de cada uma">Pista <select name="track"><option value="" disabled>Várias pistas</option>${trackOptions}</select></label>
        <label>Fantasmas <select name="ghosts">${(Object.keys(GHOST_MODE_LABELS) as GhostMode[])
          .map((g) => `<option value="${g}">${esc(GHOST_MODE_LABELS[g])}</option>`)
          .join('')}</select></label>
        <label>Voltas por manga ${stepper('laps', state.laps, 'Voltas por manga')}</label>
        <label>Mangas ${stepper('heats', state.heats, 'Mangas')}</label>
        <label title="A partir da 2.ª manga, pela classificação geral (na 1.ª é a ordem dos pilotos). Correr no fim dá uma ligeira vantagem.">Ordem de saída <select name="startOrder">${(Object.keys(START_ORDER_LABELS) as StartOrder[])
          .map((o) => `<option value="${o}">${esc(START_ORDER_LABELS[o])}</option>`)
          .join('')}</select></label>
        <label class="check"><input type="checkbox" name="drawFirst" /> Sortear a 1.ª manga</label>
        <label title="Pontos por lugar em cada manga; desistência 0. Mangas no Grand Slam valem a dobrar.">Pontuação <select name="points">${(Object.keys(POINTS_SYSTEM_LABELS) as PointsSystem[])
          .map((p) => `<option value="${p}">${esc(POINTS_SYSTEM_LABELS[p])}</option>`)
          .join('')}</select></label>
      </div>
      <div class="heats-head"><span>Mangas</span><small class="muted">pista e sentido de cada manga · → normal · ← invertido · ⇄ inverte a meio</small></div>
      <div class="heat-rows" role="group" aria-label="Pista e sentido de cada manga"></div>
      <div class="players-head"><span>Pilotos</span>${stepper('count', state.count, 'Número de pilotos')}</div>
      <div class="players"></div>
      <p class="sub summary"></p>
      <div class="buttons row">
        <button type="button" data-act="back">Voltar</button>
        <button type="submit" class="primary">Começar competição</button>
      </div>
    </form>`;

  const form = root.querySelector('form') as HTMLFormElement;
  const trackSel = form.elements.namedItem('track') as HTMLSelectElement;
  const vehicleSel = form.elements.namedItem('vehicle') as HTMLSelectElement;
  vehicleSel.value = vehicleNow();
  vehicleSel.disabled = vehicles.length < 2;
  /** as listas de pistas mostram só as do veículo escolhido */
  const fillTrackSel = () => {
    trackOptions = trackOptionsHtml(vehicleTracks(vehicleNow()));
    trackSel.innerHTML = `<option value="" disabled>Várias pistas</option>${trackOptions}`;
    trackSel.disabled = vehicleTracks(vehicleNow()).length < 2;
  };
  const kartSel = form.elements.namedItem('kart') as HTMLSelectElement;
  kartSel.value = state.kart;
  const ghostSel = form.elements.namedItem('ghosts') as HTMLSelectElement;
  const playersEl = form.querySelector('.players') as HTMLElement;
  const summary = form.querySelector('.summary') as HTMLElement;
  const heatRows = form.querySelector('.heat-rows') as HTMLElement;
  // seletor de cima: a pista de todas as mangas, ou "Várias pistas" se forem diferentes
  const syncTrackSel = () => {
    const used = state.tracks.slice(0, state.heats);
    trackSel.value = used.every((id) => id === used[0]) ? used[0] : '';
  };
  fillTrackSel();
  syncTrackSel();
  ghostSel.value = state.ghosts;
  const orderSel = form.elements.namedItem('startOrder') as HTMLSelectElement;
  orderSel.value = state.startOrder;
  const pointsSel = form.elements.namedItem('points') as HTMLSelectElement;
  pointsSel.value = state.points;
  const multOf = (id: string) => tracks.find((t) => t.id === id)?.pointsMultiplier ?? 1;
  const drawBox = form.elements.namedItem('drawFirst') as HTMLInputElement;
  // com sorteio em cada manga, a 1.ª também é sorteada
  const syncDraw = () => {
    const all = state.startOrder === 'random';
    drawBox.checked = all || state.drawFirst;
    drawBox.disabled = all;
  };
  syncDraw();

  const limits: Record<string, [number, number]> = { laps: [1, MAX_LAPS], heats: [1, MAX_HEATS], count: [1, MAX_PLAYERS] };

  // inversão a meio só com 2 voltas ou mais
  const flips = (h: number) => state.flip[h] && state.laps >= 2;

  const updateSummary = () => {
    const n = state.count;
    summary.textContent =
      `${n} ${n === 1 ? 'piloto' : 'pilotos'} · ${state.heats} ${state.heats === 1 ? 'manga' : 'mangas'} de ${state.laps} ${state.laps === 1 ? 'volta' : 'voltas'}` +
      ` · pontos por manga ${pointsScale(state.points, n)} (desistência 0)` +
      (state.tracks.slice(0, state.heats).some((id) => multOf(id) > 1) ? ' · ×2 = pontos a dobrar' : '') +
      (state.reversed.slice(0, state.heats).some((r, h) => r && !flips(h))
        ? ` · ${state.reversed.slice(0, state.heats).filter((r, h) => r && !flips(h)).length} invertida(s)`
        : '') +
      (state.flip.slice(0, state.heats).some((_, h) => flips(h))
        ? ` · ${state.flip.slice(0, state.heats).filter((_, h) => flips(h)).length} com inversão a meio (depois da volta ${Math.ceil(state.laps / 2)})`
        : '') +
      (new Set(state.tracks.slice(0, state.heats)).size > 1 ? ` · ${new Set(state.tracks.slice(0, state.heats)).size} pistas` : '');
    for (const s of form.querySelectorAll<HTMLElement>('.stepper')) {
      const k = s.dataset.k as 'laps' | 'heats' | 'count';
      const [lo, hi] = limits[k];
      s.querySelector('output')!.textContent = String(state[k]);
      (s.querySelector('[data-d="-1"]') as HTMLButtonElement).disabled = state[k] <= lo;
      (s.querySelector('[data-d="1"]') as HTMLButtonElement).disabled = state[k] >= hi;
    }
  };

  // "×2" ao lado das mangas que valem pontos a dobrar
  const syncMult = () => {
    heatRows.querySelectorAll<HTMLElement>('.heat-row').forEach((row, h) => {
      const m = multOf(state.tracks[h]);
      (row.querySelector('.mult') as HTMLElement).textContent = m > 1 ? `×${m}` : '';
    });
  };

  // uma linha por manga: pista (seletor) e sentido (clicar na ficha troca-o)
  const renderHeats = () => {
    heatRows.classList.toggle('two-cols', state.heats > 5);
    heatRows.innerHTML = state.reversed
      .slice(0, state.heats)
      .map(
        (rev, h) => {
          const flip = flips(h);
          const label = flip ? (rev ? '← ⇄ →' : '→ ⇄ ←') : rev ? '← invertido' : '→ normal';
          const title = flip
            ? `Manga ${h + 1}: ${rev ? 'invertido' : 'normal'} e, a meio, ${rev ? 'normal' : 'invertido'} (o piloto dá meia-volta depois da meta)`
            : `Manga ${h + 1}: sentido ${rev ? 'invertido' : 'normal'}`;
          return `<div class="heat-row">
          <span class="num">${h + 1}</span>
          <select data-heat="${h}" aria-label="Pista da manga ${h + 1}"${vehicleTracks(vehicleNow()).length < 2 ? ' disabled' : ''}>${trackOptions}</select>
          <span class="mult" title="Pontos a dobrar nesta manga"></span>
          <button type="button" class="dir-chip${rev || flip ? ' rev' : ''}${flip ? ' flip' : ''}" data-h="${h}" aria-pressed="${rev || flip}" title="${title} (clica para trocar)">${label}</button>
        </div>`;
        },
      )
      .join('');
    for (const sel of heatRows.querySelectorAll<HTMLSelectElement>('select')) sel.value = state.tracks[Number(sel.dataset.heat)];
    syncMult();
    syncTrackSel();
  };

  /** cores extra da pintura (só no kart): uma amostra por cor, com ×, e um + enquanto houver lugar */
  const liveryHtml = (i: number) => {
    const lv = state.players[i].livery;
    const chips = lv
      .map(
        (_, j) => `<span class="lv-chip">
          <input type="color" data-i="${i}" data-l="${j}" aria-label="Cor ${j + 2} da pintura do piloto ${i + 1}" />
          <button type="button" class="lv-rm" data-rm="${i}" data-l="${j}" title="Tirar a cor ${j + 2}" aria-label="Tirar a cor ${j + 2} da pintura do piloto ${i + 1}">×</button>
        </span>`,
      )
      .join('');
    const add = lv.length < 2 ? `<button type="button" class="lv-add" data-add="${i}" title="Juntar uma cor à pintura do kart (até 3)" aria-label="Juntar uma cor à pintura do piloto ${i + 1}">+</button>` : '';
    return `<span class="livery">${chips}${add}</span>`;
  };
  const renderPlayers = () => {
    const kart = vehicleNow() === 'kart';
    playersEl.classList.toggle('two-cols', state.count > 4 && !kart);
    playersEl.innerHTML = state.players
      .slice(0, state.count)
      .map(
        (_, i) => `<div class="player-row">
          <span class="num">${i + 1}</span>
          <input type="color" data-i="${i}" aria-label="Cor ${kart ? 'principal do kart' : 'do piloto'} ${i + 1}" />
          ${kart ? liveryHtml(i) : ''}
          <input type="text" data-i="${i}" maxlength="16" placeholder="${defaultName(i)}" aria-label="Nome do piloto ${i + 1}" />
        </div>`,
      )
      .join('');
    // valores pela propriedade: não passam por HTML
    for (const input of playersEl.querySelectorAll<HTMLInputElement>('input')) {
      const p = state.players[Number(input.dataset.i)];
      if (input.dataset.l != null) input.value = p.livery[Number(input.dataset.l)];
      else input.value = input.type === 'color' ? p.color : p.name;
    }
  };

  form.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button');
    if (!btn) return;
    if (btn.dataset.act === 'back') return on.back();
    if (btn.dataset.add != null) {
      const p = state.players[Number(btn.dataset.add)];
      // a cor nova parte do branco ou do preto, o que contrastar com a principal
      if (p.livery.length < 2) p.livery.push(p.livery.length === 0 ? (lum(p.color) > 0.6 ? '#141414' : '#f5f5f5') : lum(p.livery[0]) > 0.6 ? '#141414' : '#f5f5f5');
      renderPlayers();
      return;
    }
    if (btn.dataset.rm != null) {
      state.players[Number(btn.dataset.rm)].livery.splice(Number(btn.dataset.l), 1);
      renderPlayers();
      return;
    }
    if (btn.dataset.h != null) {
      const h = Number(btn.dataset.h);
      // normal → invertido → normal⇄invertido → invertido⇄normal → normal (sem inversão a meio com 1 volta)
      const k = (state.reversed[h] ? 1 : 0) + (flips(h) ? 2 : 0);
      const next = (k + 1) % (state.laps >= 2 ? 4 : 2);
      state.reversed[h] = next % 2 === 1;
      state.flip[h] = next >= 2;
      renderHeats();
      return updateSummary();
    }
    const step = btn.closest<HTMLElement>('.stepper');
    if (!step || !btn.dataset.d) return;
    const k = step.dataset.k as 'laps' | 'heats' | 'count';
    const [lo, hi] = limits[k];
    const before = state[k];
    state[k] = Math.max(lo, Math.min(hi, state[k] + Number(btn.dataset.d)));
    // manga nova: na pista da anterior
    if (k === 'heats' && state.heats > before) state.tracks[state.heats - 1] = state.tracks[state.heats - 2];
    if (k === 'count') renderPlayers();
    if (k === 'heats' || (k === 'laps' && (before < 2) !== (state.laps < 2))) renderHeats();
    updateSummary();
  });

  form.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.i != null) {
      const p = state.players[Number(t.dataset.i)];
      if (t.dataset.l != null) p.livery[Number(t.dataset.l)] = t.value;
      else if (t.type === 'color') p.color = t.value;
      else p.name = t.value;
    }
  });
  form.addEventListener('change', (e) => {
    const t = e.target as HTMLElement;
    if (t === vehicleSel) {
      // outro veículo: todas as mangas na primeira pista dele
      const first = vehicleTracks(vehicleSel.value as Vehicle)[0];
      if (first) state.tracks.fill(first.id);
      fillTrackSel();
      renderHeats();
      renderPlayers();
      (kartSel.closest('label') as HTMLElement).hidden = vehicleNow() !== 'kart';
    } else if (t === kartSel) {
      state.kart = kartSel.value as KartChoice;
    } else if (t === trackSel && trackSel.value) {
      state.tracks.fill(trackSel.value);
      renderHeats();
    } else if (t instanceof HTMLSelectElement && t.dataset.heat != null) {
      const h = Number(t.dataset.heat);
      state.tracks[h] = t.value;
      syncMult();
      syncTrackSel();
    }
    state.trackId = state.tracks[0];
    updateSummary();
    state.ghosts = ghostSel.value as GhostMode;
    state.startOrder = orderSel.value as StartOrder;
    state.points = pointsSel.value as PointsSystem;
    if (!drawBox.disabled) state.drawFirst = drawBox.checked;
    syncDraw();
  });

  // Enter num nome passa ao nome seguinte; no último vai para "Começar competição"
  form.addEventListener('keydown', (e) => {
    const t = e.target as HTMLInputElement;
    if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
    if (t.tagName !== 'INPUT') return;
    e.preventDefault();
    const names = [...playersEl.querySelectorAll<HTMLInputElement>('input[type="text"]')];
    const i = names.indexOf(t);
    if (i >= 0 && i < names.length - 1) names[i + 1].focus();
    else (form.querySelector('button[type="submit"]') as HTMLButtonElement).focus();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    on.start(state);
  });

  renderPlayers();
  renderHeats();
  updateSummary();
}
