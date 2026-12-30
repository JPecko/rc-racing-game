/**
 * Afinação em tempo real (só para desenvolvimento): cada módulo regista os seus
 * parâmetros e lê-os a cada frame de `param.value`; com `?tune` aparece um painel
 * com deslizadores (mudam sem rebuild nem reinício) e um botão para copiar os
 * valores em JSON. `?cockpitdebug` liga as visualizações de depuração (alvos do
 * IK, limites das articulações, vetores de aceleração, binário da direção,
 * sinais de vibração) — cada módulo desenha as suas quando `cockpitDebug` é true.
 *
 * Sem `?tune` os parâmetros existem na mesma (com o valor por omissão) e não há
 * DOM nenhum.
 */
export interface TuneParam {
  readonly group: string;
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly def: number;
  value: number;
}

const params = new Map<string, TuneParam>();
const query = typeof location === 'undefined' ? null : new URLSearchParams(location.search);
export const tuneEnabled = query?.has('tune') ?? false;
export const cockpitDebug = query?.has('cockpitdebug') ?? false;
let panel: HTMLElement | null = null;
let dirty = false;

/** regista (ou devolve, se já existir) um parâmetro; `group` agrupa no painel, ex. "mãos" */
export function tune(group: string, name: string, def: number, min: number, max: number, step = (max - min) / 200): TuneParam {
  const key = `${group}/${name}`;
  let p = params.get(key);
  if (!p) {
    p = { group, name, min, max, step, def, value: def };
    params.set(key, p);
    dirty = true;
    if (tuneEnabled) queueMicrotask(render);
  }
  return p;
}

/** todos os valores (para copiar para o código) */
export function tuneValues(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, p] of params) out[k] = p.value;
  return out;
}

function render(): void {
  if (!dirty || typeof document === 'undefined') return;
  dirty = false;
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'tune-panel';
    panel.style.cssText =
      'position:fixed;right:8px;top:8px;bottom:8px;width:300px;overflow:auto;z-index:50;background:rgba(14,16,20,.88);color:#e8eaee;font:12px/1.35 system-ui,sans-serif;padding:8px 10px;border-radius:8px;pointer-events:auto';
    // as teclas do jogo não devem mexer nos deslizadores (nem o contrário)
    panel.addEventListener('keydown', (e) => e.stopPropagation(), true);
    document.body.appendChild(panel);
  }
  const groups = new Map<string, TuneParam[]>();
  for (const p of params.values()) {
    if (!groups.has(p.group)) groups.set(p.group, []);
    groups.get(p.group)!.push(p);
  }
  panel.textContent = '';
  const copy = document.createElement('button');
  copy.textContent = 'Copiar JSON';
  copy.onclick = () => void navigator.clipboard?.writeText(JSON.stringify(tuneValues(), null, 1));
  panel.appendChild(copy);
  for (const [g, list] of groups) {
    const h = document.createElement('div');
    h.textContent = g;
    h.style.cssText = 'margin:10px 0 4px;font-weight:700;color:#ffd21f';
    panel.appendChild(h);
    for (const p of list) {
      const row = document.createElement('label');
      row.style.cssText = 'display:grid;grid-template-columns:1fr 110px 44px;gap:6px;align-items:center';
      const name = document.createElement('span');
      name.textContent = p.name;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(p.min);
      input.max = String(p.max);
      input.step = String(p.step);
      input.value = String(p.value);
      const val = document.createElement('span');
      val.textContent = fmt(p.value);
      input.oninput = () => {
        p.value = Number(input.value);
        val.textContent = fmt(p.value);
      };
      name.ondblclick = () => {
        p.value = p.def;
        input.value = String(p.def);
        val.textContent = fmt(p.def);
      };
      row.append(name, input, val);
      panel.appendChild(row);
    }
  }
}

const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3));
