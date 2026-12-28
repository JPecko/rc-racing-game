import { Game } from './game/game';
import { loadSettings, saveSettings } from './game/settings';
import { formatTime } from './game/timing';
import { SAMPLE_TRACK } from './track/tracks';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const settings = loadSettings();
const game = new Game($<HTMLCanvasElement>('game'), SAMPLE_TRACK, settings);

const menu = $('menu');
const nameInput = $<HTMLInputElement>('menu-name');
const colorInput = $<HTMLInputElement>('menu-color');
const startBtn = $<HTMLButtonElement>('menu-start');
const restartBtn = $<HTMLButtonElement>('menu-restart');
const clearBtn = $<HTMLButtonElement>('menu-clear');

$('menu-track').textContent = game.trackName;
nameInput.value = settings.name;
colorInput.value = settings.color;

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
