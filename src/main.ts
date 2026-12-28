import { Game } from './game/game';
import { loadSettings, saveSettings } from './game/settings';
import { formatTime } from './game/timing';
import { preloadEnvironment } from './render/vegetation';
import { SAMPLE_TRACK } from './track/tracks';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const settings = loadSettings();

const menu = $('menu');
const nameInput = $<HTMLInputElement>('menu-name');
const colorInput = $<HTMLInputElement>('menu-color');
const startBtn = $<HTMLButtonElement>('menu-start');
const restartBtn = $<HTMLButtonElement>('menu-restart');
const clearBtn = $<HTMLButtonElement>('menu-clear');
const loading = $('menu-loading');

$('menu-track').textContent = SAMPLE_TRACK.name;
nameInput.value = settings.name;
colorInput.value = settings.color;
menu.hidden = false;

/**
 * Antes de construir a cena carregam-se os modelos digitalizados (árvores, pedras).
 * Nunca bloqueia: se falharem ou demorarem mais de 20 s, o jogo arranca com os
 * modelos procedimentais.
 */
async function init(): Promise<void> {
  startBtn.disabled = true;
  loading.hidden = false;
  loading.textContent = 'A carregar o cenário…';
  await preloadEnvironment({
    timeoutMs: 20000,
    onProgress: (done, total) => (loading.textContent = `A carregar o cenário… ${done}/${total}`),
  });
  loading.hidden = true;
  startBtn.disabled = false;

  const game = new Game($<HTMLCanvasElement>('game'), SAMPLE_TRACK, settings);
  $('menu-track').textContent = game.trackName;

  function showMenu(): void {
    $('menu-best').textContent = formatTime(game.bestTime);
    menu.hidden = false;
  }

  function start(): void {
    const s = { name: nameInput.value.trim() || 'Piloto', color: colorInput.value };
    saveSettings(s);
    menu.hidden = true;
    nameInput.blur();
    game.start(s);
  }

  startBtn.addEventListener('click', start);
  restartBtn.addEventListener('click', () => {
    game.restart();
    start();
  });
  clearBtn.addEventListener('click', () => {
    if (confirm('Apagar a melhor volta e o fantasma desta pista?')) {
      game.clearBest();
      $('menu-best').textContent = formatTime(game.bestTime);
    }
  });
  window.addEventListener('keydown', (e) => {
    if (!menu.hidden && e.code === 'Enter') start();
  });

  game.onPause = () => {
    startBtn.textContent = 'Continuar';
    restartBtn.hidden = false;
    showMenu();
  };

  // ?autostart salta o menu (útil para testes)
  const params = new URLSearchParams(location.search);
  if (params.has('autostart')) start();
  else showMenu();
  // ?cam=stand|top escolhe a câmara inicial (depuração / capturas de ecrã)
  const cam = params.get('cam');
  if (cam) game.setCamera(cam);
  const view = params.get('view');
  if (view) game.debugView = view.split(',').map(Number);
  const drive = params.get('drive');
  if (drive) {
    const [throttle, steer] = drive.split(',').map(Number);
    game.debugInput = { throttle, brake: 0, steer };
  }
}

void init();
