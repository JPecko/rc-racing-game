import { Game } from './game/game';
import { isFinished } from './game/competition';
import { loadSettings, saveSettings } from './game/settings';
import { formatTime } from './game/timing';
import { preloadEnvironment } from './render/vegetation';
import { TRACKS as TRACK_DEFS, SAMPLE_TRACK, trackById } from './track/tracks';
import { GRAPHICS_LEVEL_LABELS, loadGraphicsLevel, saveGraphicsLevel, type GraphicsLevel } from './render/fx/settings';
import { CompetitionFlow } from './ui/competitionFlow';
import { blurActive } from './ui/html';
import { sampleCompetition, SAMPLE_NAMES } from './ui/sample';
import { defaultSetup, loadSetup, type TrackOption } from './ui/setup';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const settings = loadSettings();
const params = new URLSearchParams(location.search);

/** pistas que se podem escolher (por agora só há uma) */
const TRACKS: TrackOption[] = TRACK_DEFS.map((t) => ({ id: t.id, name: t.name, pointsMultiplier: t.pointsMultiplier }));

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

/** sentido do contra-relógio (melhor volta e fantasma são de cada sentido) */
const DIR_KEY = 'rc.timeAttack.direction';
directionSel.value = localStorage.getItem(DIR_KEY) === 'reversed' ? 'reversed' : 'normal';

/** pista do contra-relógio: ?track=<id>, ou a última escolhida */
const TRACK_KEY = 'rc.timeAttack.track';
const trackSel = $<HTMLSelectElement>('menu-track-select');
trackSel.innerHTML = TRACK_DEFS.map((t) => `<option value="${t.id}">${t.name.replace(/[<&]/g, '')}</option>`).join('');
const taTrack = () => trackById(trackSel.value) ?? SAMPLE_TRACK;
trackSel.value = (trackById(params.get('track')) ?? trackById(localStorage.getItem(TRACK_KEY)) ?? SAMPLE_TRACK).id;
$('menu-track').textContent = taTrack().name;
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
  tracks: TRACKS,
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
  $('menu-comp-hint').textContent = c ? 'Enter para continuar' : 'Enter para configurar';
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
  if (mode === 'timeAttack') startBtn.click();
  else if (!compNewBtn.disabled) (flow.comp ? compContinueBtn : compNewBtn).click();
});

/* ---------- ecrãs de depuração / capturas: ?screen=setup|handover|heat|final ---------- */

const screen = params.get('screen');
if (screen) {
  menu.hidden = true;
  flow.persist = false;
  const track = TRACKS[0];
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
  g.setTimeAttackDirection(directionSel.value === 'reversed');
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
    if (g.trackId !== taTrack().id) {
      g.loadTrack(taTrack());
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
    const s = loadSetup(TRACKS);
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
    flow.begin(s, { skipHandover: true, confirmReplace: false });
  }
  // ?cam=stand|top escolhe a câmara inicial (depuração / capturas de ecrã)
  const cam = params.get('cam');
  if (cam) g.setCamera(cam);
  const view = params.get('view');
  if (view) g.debugView = view.split(',').map(Number);
  const drive = params.get('drive');
  if (drive) {
    const [throttle, steer] = drive.split(',').map(Number);
    g.debugInput = { throttle, brake: 0, steer };
  }
}

void init();
