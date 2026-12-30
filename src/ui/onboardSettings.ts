import { ONBOARD_LIMITS, onboardSettings, saveOnboardSettings, type OnboardSettings } from '../game/settings';

const LABELS: Record<keyof OnboardSettings, { label: string; unit: string; hint: string }> = {
  fov: { label: 'Campo de visão', unit: '°', hint: 'Ângulo vertical da vista. Mais aberto vê mais à volta; mais fechado aproxima o volante e a pista.' },
  eyeHeight: { label: 'Altura dos olhos', unit: 'cm', hint: 'Mais alto vê mais pista por cima do volante; mais baixo fica mais encaixado no banco.' },
  eyeForward: { label: 'Posição no banco', unit: 'cm', hint: 'Para a frente aproxima o volante e o painel; para trás afasta-os.' },
  headMotion: { label: 'Movimento da cabeça', unit: '%', hint: 'Inércia da cabeça nas travagens e curvas, inclinação para dentro das curvas e pancadas do piso. 0 = câmara presa ao kart.' },
};

const fmt = (k: keyof OnboardSettings, v: number) => {
  const sign = (k === 'eyeHeight' || k === 'eyeForward') && v > 0 ? '+' : '';
  return `${sign}${Number.isInteger(v) ? v : v.toFixed(1)} ${LABELS[k].unit}`;
};

/**
 * Definições da câmara de bordo no menu (campo de visão, posição no banco e
 * movimento da cabeça): deslizadores que mudam a câmara logo (o jogo lê
 * `onboardSettings` a cada frame) e gravam no browser. "Repor" volta aos de série.
 */
export function mountOnboardSettings(host: HTMLElement): void {
  host.textContent = '';
  const keys = Object.keys(ONBOARD_LIMITS) as (keyof OnboardSettings)[];
  const outputs = new Map<keyof OnboardSettings, { input: HTMLInputElement; out: HTMLOutputElement }>();
  for (const k of keys) {
    const l = ONBOARD_LIMITS[k];
    const row = document.createElement('label');
    row.className = 'field range-field';
    row.title = LABELS[k].hint;
    const head = document.createElement('span');
    head.textContent = LABELS[k].label;
    const out = document.createElement('output');
    head.appendChild(out);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(l.min);
    input.max = String(l.max);
    input.step = String(l.step);
    input.value = String(onboardSettings[k]);
    out.textContent = fmt(k, onboardSettings[k]);
    input.addEventListener('input', () => {
      onboardSettings[k] = Number(input.value);
      out.textContent = fmt(k, onboardSettings[k]);
      saveOnboardSettings();
    });
    row.append(head, input);
    host.appendChild(row);
    outputs.set(k, { input, out });
  }
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'quiet onboard-reset';
  reset.textContent = 'Repor de série';
  reset.addEventListener('click', () => {
    for (const k of keys) {
      onboardSettings[k] = ONBOARD_LIMITS[k].def;
      const o = outputs.get(k)!;
      o.input.value = String(onboardSettings[k]);
      o.out.textContent = fmt(k, onboardSettings[k]);
    }
    saveOnboardSettings();
  });
  host.appendChild(reset);
}
