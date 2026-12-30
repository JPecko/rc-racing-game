import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/archivo/wdth-italic.css';
import { Game } from './game/game';
import { isFinished, tracksInUse } from './game/competition';
import { loadSettings, saveSettings } from './game/settings';
import { formatTime } from './game/timing';
import { preloadEnvironment } from './render/vegetation';
import { KART_TRACKS, SAMPLE_TRACK, allTracks, trackById } from './track/tracks';
import { onCustomTracksChanged } from './track/customTracks';
import { EDITOR_TEST_ID } from './track/customFormat';
import { courseId } from './track/direction';
import { clearGhost } from './game/ghost';
import { createTrackEditor, type EditorHost } from './editor/editor';
import { audio, SOUND_LEVEL_LABELS, type SoundLevel } from './audio/audio';
import { GRAPHICS_LEVEL_LABELS, loadGraphicsLevel, saveGraphicsLevel, type GraphicsLevel } from './render/fx/settings';
import { CompetitionFlow } from './ui/competitionFlow';
import { blurActive, esc } from './ui/html';
import { enhanceSelects } from './ui/select';
import { sampleCompetition, SAMPLE_NAMES } from './ui/sample';
import { defaultSetup, loadSetup, trackOptionsHtml, type TrackOption } from './ui/setup';
import { mountOnboardSettings } from './ui/onboardSettings';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const settings = loadSettings();
const params = new URLSearchParams(location.search);
enhanceSelects();

/** pistas que se podem escolher: as do jogo e as do editor (lidas de cada vez: podem mudar) */
const trackOptions = (): TrackOption[] => allTracks().map((t) => ({ id: t.id, name: t.name, pointsMultiplier: t.pointsMultiplier }));

const menu = $('menu');
const nameInput = $<HTMLInputElement>('menu-name');
const colorInput = $<HTMLInputElement>('menu-color');
const startBtn = $<HTMLButtonElement>('menu-start');
const restartBtn = $<HTMLButtonElement>('menu-restart');
const clearBtn = $<HTMLButtonElement>('menu-clear');
const loading = $('menu-loading');
const compContinueBtn = $<HTMLButtonElement>('menu-comp-continue');
const compNewBtn = $<HTMLButtonElement>('menu-comp-new');
const compAbandonBtn = $<HTMLButtonElement>('menu-comp-abandon');
const directionSel = $<HTMLSelectElement>('menu-direction');

/** nível de gráficos (efeitos em render/fx/settings.ts): mudar grava e recarrega */
const graphicsSel = $<HTMLSelectElement>('menu-graphics');
graphicsSel.innerHTML = (Object.keys(GRAPHICS_LEVEL_LABELS) as GraphicsLevel[]).map((l) => `<option value="${l}">${GRAPHICS_LEVEL_LABELS[l]}</option>`).join('');
graphicsSel.value = loadGraphicsLevel();
graphicsSel.addEventListener('change', () => {
  saveGraphicsLevel(graphicsSel.value as GraphicsLevel);
  // ?gfx= no URL mandaria mais do que a escolha gravada
  const url = new URL(location.href);
  url.searchParams.delete('gfx');
  location.replace(url.toString());
});

/** volume do som (o jogo guarda a escolha; N liga/desliga durante o jogo) */
const soundSel = $<HTMLSelectElement>('menu-sound');
soundSel.innerHTML = (Object.keys(SOUND_LEVEL_LABELS) as SoundLevel[]).map((l) => `<option value="${l}">${SOUND_LEVEL_LABELS[l]}</option>`).join('');
soundSel.value = audio.soundLevel;
soundSel.addEventListener('change', () => {
  audio.setLevel(soundSel.value as SoundLevel);
  // o seletor tem foco no menu: um bip curto deixa ouvir o volume escolhido
  audio.cue('start');
});

/** câmara de bordo do kart: campo de visão, posição no banco, movimento da cabeça (aplica-se logo) */
mountOnboardSettings($('menu-onboard-fields'));

/** sentido do contra-relógio (melhor volta e fantasma são de cada sentido) */
const DIR_KEY = 'rc.timeAttack.direction';
directionSel.value = localStorage.getItem(DIR_KEY) === 'reversed' ? 'reversed' : 'normal';

/** pista do contra-relógio: ?track=<id>, ou a última escolhida */
const TRACK_KEY = 'rc.timeAttack.track';
const trackSel = $<HTMLSelectElement>('menu-track-select');
const taTrack = () => trackById(trackSel.value) ?? SAMPLE_TRACK;
/** (re)constrói a lista de pistas; se a escolhida desapareceu (apagada no editor), volta à primeira */
function fillTrackSelect(want: string | null): void {
  // kart (protótipo, fase 2 do docs/plano-kart.md): só no contra-relógio, num grupo à parte
  const kart = KART_TRACKS.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  trackSel.innerHTML = trackOptionsHtml(trackOptions()) + `<optgroup label="Kart 125 (protótipo)">${kart}</optgroup>`;
  trackSel.value = (trackById(want) ?? SAMPLE_TRACK).id;
  $('menu-track').textContent = taTrack().name;
}
fillTrackSelect(trackById(params.get('track'))?.id ?? localStorage.getItem(TRACK_KEY));
nameInput.value = settings.name;
colorInput.value = settings.color;

let game: Game | null = null;

// as teclas carregadas numa lista (<select>) não chegam ao Keyboard do Game (o Keyboard já ignora os <input>)
document.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'SELECT' || tag === 'TEXTAREA') e.stopPropagation();
});

/* ---------- menu principal: separadores Contra-relógio / Competição ---------- */

type MenuMode = 'timeAttack' | 'competition';
const MODE_KEY = 'rc.menu.mode';
let mode: MenuMode = localStorage.getItem(MODE_KEY) === 'competition' ? 'competition' : 'timeAttack';

function setMode(m: MenuMode): void {
  mode = m;
  localStorage.setItem(MODE_KEY, m);
  for (const k of ['timeAttack', 'competition'] as MenuMode[]) {
    $(`tab-${k}`).classList.toggle('active', k === m);
    $(`tab-${k}`).setAttribute('aria-selected', String(k === m));
    $(`menu-${k}`).hidden = k !== m;
  }
  if (m === 'competition') refreshCompetitionPanel();
}
for (const k of ['timeAttack', 'competition'] as MenuMode[]) $(`tab-${k}`).addEventListener('click', () => setMode(k));

const flow = new CompetitionFlow({
  overlay: $('comp'),
  card: $('comp-card'),
  game: () => game,
  tracks: trackOptions,
  showMenu: (leftRace) => {
    if (leftRace) {
      // depois de uma competição, o contra-relógio recomeça do zero
      startBtn.textContent = 'Correr';
      restartBtn.hidden = true;
    }
    setMode('competition');
    showMenu();
  },
});

/** botões do separador Competição conforme haja (ou não) uma competição gravada */
function refreshCompetitionPanel(): void {
  const c = flow.comp;
  $('menu-comp-saved').hidden = !c;
  $('menu-comp-status').textContent = flow.status();
  compContinueBtn.hidden = !c;
  compContinueBtn.textContent = c && isFinished(c) ? 'Ver classificação final' : 'Continuar competição';
  compAbandonBtn.hidden = !c;
  compAbandonBtn.textContent = c && isFinished(c) ? 'Apagar competição' : 'Abandonar competição';
  compNewBtn.classList.toggle('primary', !c);
  $('menu-comp-hint').innerHTML = `<kbd>Enter</kbd> para ${c ? 'continuar' : 'configurar'}`;
}

compContinueBtn.addEventListener('click', () => {
  menu.hidden = true;
  flow.continue();
});
compNewBtn.addEventListener('click', () => {
  menu.hidden = true;
  flow.openSetup();
});
compAbandonBtn.addEventListener('click', () => {
  const c = flow.comp;
  if (!c) return;
  const ask = isFinished(c) ? 'Apagar a competição terminada?' : `Abandonar a competição a decorrer (${flow.status()})? Os resultados perdem-se.`;
  if (!confirm(ask)) return;
  flow.abandon();
  refreshCompetitionPanel();
});

function showMenu(): void {
  if (game) $('menu-best').textContent = formatTime(game.bestTime);
  setMode(mode);
  menu.hidden = false;
}

window.addEventListener('keydown', (e) => {
  if (menu.hidden || e.repeat || (e.code !== 'Enter' && e.code !== 'NumpadEnter')) return;
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'BUTTON' || tag === 'SELECT') return; // o botão com foco trata do próprio Enter
  if (editor.isOpen) return;
  if (mode === 'timeAttack') startBtn.click();
  else if (!compNewBtn.disabled) (flow.comp ? compContinueBtn : compNewBtn).click();
});

/* ---------- editor de pistas ---------- */

const editorRoot = $('editor');
/** a testar a pista do editor: o sentido do contra-relógio a repor quando se volta ao editor */
let testing: { reversed: boolean } | null = null;

const editorHost: EditorHost = {
  test(def) {
    const g = game;
    if (!g) return alert('O cenário ainda está a carregar… tenta daqui a pouco.');
    // o teste é sempre no sentido normal e sem fantasma de testes anteriores
    if (!testing) testing = { reversed: g.timeAttackReversed };
    g.setTimeAttackDirection(false);
    clearGhost(courseId(EDITOR_TEST_ID, false));
    clearGhost(courseId(EDITOR_TEST_ID, true));
    g.setSuspended(false);
    g.loadTrack({ ...def, id: EDITOR_TEST_ID }, true);
    editorRoot.hidden = true;
    menu.hidden = true;
    blurActive();
    g.start({ name: nameInput.value.trim() || settings.name || 'Piloto', color: colorInput.value });
    g.toast('Teste da pista · Esc volta ao editor', 3500);
  },
  /** pistas de uma competição gravada por acabar (o editor não as deixa apagar e avisa ao guardar) */
  tracksInUse: () => [...tracksInUse()],
  close() {
    editorRoot.hidden = true;
    game?.setSuspended(false);
    leaveEditor();
  },
};
const editor = createTrackEditor(editorRoot, editorHost);
// ?editor: o host fica à mão na consola (testes ponta-a-ponta pelo DevTools)
if (params.has('editor')) (window as unknown as { rcEditorHost: EditorHost }).rcEditorHost = editorHost;

/** abre o editor por cima do menu (o jogo fica suspenso: não desenha nem lê teclas) */
function openEditor(target?: string): void {
  menu.hidden = true;
  flow.hide();
  game?.setSuspended(true);
  blurActive();
  editor.open(target);
}

/** pausa (Esc) durante o teste: volta ao editor no mesmo estado */
function backToEditor(g: Game): void {
  if (testing) g.setTimeAttackDirection(testing.reversed);
  testing = null;
  g.setSuspended(true);
  editor.resumeAfterTest();
}

/** do editor para o menu: listas de pistas atualizadas e a pista escolhida carregada (não a do teste) */
function leaveEditor(): void {
  fillTrackSelect(trackSel.value);
  const g = game;
  if (g) {
    if (testing) g.setTimeAttackDirection(testing.reversed);
    testing = null;
    if (g.trackDef !== taTrack()) g.loadTrack(taTrack(), true);
    startBtn.textContent = 'Correr';
    restartBtn.hidden = true;
  }
  showMenu();
}

$('menu-editor').addEventListener('click', () => openEditor());

// guardar / apagar no editor (ou importar): listas do menu atualizadas
onCustomTracksChanged(() => fillTrackSelect(trackSel.value));

/* ---------- ecrãs de depuração / capturas: ?screen=setup|handover|heat|final ---------- */

const screen = params.get('screen');
if (screen) {
  menu.hidden = true;
  flow.persist = false;
  const track = trackOptions()[0];
  const n = Math.max(1, Math.min(SAMPLE_NAMES.length, Number(params.get('players')) || 4));
  const heats = Math.max(1, Math.min(10, Number(params.get('heats')) || 3));
  if (screen === 'setup') {
    const s = defaultSetup(track.id);
    s.count = n;
    SAMPLE_NAMES.forEach((name, i) => (s.players[i].name = name));
    flow.openSetup(s);
  } else {
    const runs = { final: n * heats, heat: 2 * n, handover: n + Math.floor(n / 2), menu: n + 1, pause: n + 1 }[screen] ?? 0;
    const { c, last } = sampleCompetition(track, runs, n, heats);
    if (screen === 'menu') {
      flow.comp = c;
      setMode('competition');
      menu.hidden = false;
    } else if (screen === 'pause') {
      flow.comp = c;
      flow.debugPause();
    } else flow.showSample(c, screen === 'final' ? 'final' : screen === 'heat' ? 'result' : 'handover', last);
  }
} else {
  menu.hidden = false;
  setMode(mode);
}

/**
 * Antes de construir a cena carregam-se os modelos digitalizados (árvores, pedras).
 * Nunca bloqueia: se falharem ou demorarem mais de 20 s, o jogo arranca com os
 * modelos procedimentais.
 */
async function init(): Promise<void> {
  const waiting = [startBtn, compContinueBtn, compNewBtn];
  for (const b of waiting) b.disabled = true;
  loading.hidden = false;
  loading.textContent = 'A carregar o cenário…';
  await preloadEnvironment({
    timeoutMs: 20000,
    onProgress: (done, total) => (loading.textContent = `A carregar o cenário… ${done}/${total}`),
  });
  loading.hidden = true;
  for (const b of waiting) b.disabled = false;

  const g = new Game($<HTMLCanvasElement>('game'), taTrack(), settings);
  game = g;
  g.onSoundChange = () => (soundSel.value = audio.soundLevel);
  // ?audiodebug: o som fica em window.rcAudio (estado para testes no browser)
  if (params.has('audiodebug')) (window as unknown as { rcAudio: typeof audio }).rcAudio = audio;
  g.setTimeAttackDirection(directionSel.value === 'reversed');
  // o editor pode ter sido aberto enquanto o cenário carregava
  if (editor.isOpen) g.setSuspended(true);
  trackSel.addEventListener('change', () => {
    localStorage.setItem(TRACK_KEY, trackSel.value);
    g.loadTrack(taTrack());
    $('menu-track').textContent = taTrack().name;
    startBtn.textContent = 'Correr';
    restartBtn.hidden = true;
    $('menu-best').textContent = formatTime(g.bestTime);
  });
  directionSel.addEventListener('change', () => {
    localStorage.setItem(DIR_KEY, directionSel.value);
    g.setTimeAttackDirection(directionSel.value === 'reversed');
    // outro sentido, outra sessão: recomeça da partida
    startBtn.textContent = 'Correr';
    restartBtn.hidden = true;
    $('menu-best').textContent = formatTime(g.bestTime);
  });
  $('menu-track').textContent = g.trackName;
  $('menu-best').textContent = formatTime(g.bestTime);

  function start(): void {
    // depois de uma competição noutra pista, volta à pista escolhida no contra-relógio
    // (ou depois de um teste do editor, ou de alterar a pista escolhida no editor)
    if (g.trackDef !== taTrack()) {
      g.loadTrack(taTrack(), true);
      startBtn.textContent = 'Correr';
      restartBtn.hidden = true;
    }
    const s = { name: nameInput.value.trim() || 'Piloto', color: colorInput.value };
    saveSettings(s);
    menu.hidden = true;
    blurActive();
    g.start(s);
  }

  startBtn.addEventListener('click', start);
  restartBtn.addEventListener('click', () => {
    g.restart();
    start();
  });
  clearBtn.addEventListener('click', () => {
    if (confirm('Apagar a melhor volta e o fantasma desta pista, neste sentido?')) {
      g.clearBest();
      $('menu-best').textContent = formatTime(g.bestTime);
    }
  });

  g.onPause = () => {
    if (g.mode === 'race') return flow.pause();
    if (testing) return backToEditor(g);
    startBtn.textContent = 'Continuar';
    restartBtn.hidden = false;
    setMode('timeAttack');
    showMenu();
  };

  // ?autostart salta o menu (útil para testes)
  if (params.has('autostart')) start();
  // ?race=N: competição de 1 piloto, N voltas, 1 manga, sem menus (capturas da corrida)
  const race = params.get('race');
  if (race != null && !screen) {
    menu.hidden = true;
    flow.persist = false;
    const s = loadSetup(trackOptions());
    // &track=<id>: noutra pista
    s.trackId = taTrack().id;
    s.tracks.fill(s.trackId);
    s.count = 1;
    s.players[0] = { name: settings.name, color: settings.color };
    s.laps = Number(race) || 3;
    s.heats = 1;
    s.ghosts = 'off';
    // &rev: no sentido invertido
    s.reversed[0] = params.has('rev');
    // &flip: inverte o sentido a meio
    s.flip[0] = params.has('flip');
    flow.begin(s, { skipHandover: true, confirmReplace: false });
  }
  // ?editor[=<id>|tpl:<nome>]: abre o editor de pistas
  if (params.has('editor') && !screen) openEditor(params.get('editor') || undefined);
  // ?cam=stand|top escolhe a câmara inicial (depuração / capturas de ecrã)
  const cam = params.get('cam');
  if (cam) g.setCamera(cam);
  const view = params.get('view');
  if (view) g.debugView = view.split(',').map(Number);
  // ?debug: o jogo fica em window.rcGame (consola: estado do veículo, afinação)
  if (params.has('debug')) (window as unknown as { rcGame: Game }).rcGame = g;
  const drive = params.get('drive');
  if (drive) {
    const [throttle, steer] = drive.split(',').map(Number);
    g.debugInput = { throttle, brake: 0, steer };
  }
}

void init();
