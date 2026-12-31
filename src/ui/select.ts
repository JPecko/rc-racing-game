/**
 * Selects próprios: cada <select> da página ganha um botão e uma lista
 * desenhados por nós, mas o <select> continua lá (escondido) e é a fonte da
 * verdade — `value`, `selectedIndex`, `disabled`, `innerHTML` com <optgroup> e
 * o evento `change` funcionam como antes, por isso o resto do código não muda.
 *
 * - `enhanceSelects()` uma vez no arranque: trata dos selects que já existem e
 *   dos que aparecem depois (ecrãs da competição, editor de pistas).
 * - Teclado: fechada, Enter/Espaço/F4/Alt+↓ abrem e ←/→ passam à opção anterior/seguinte
 *   (↑/↓ ficam para andar entre os controlos do menu, ver keynav.ts; `data-nocycle` tira
 *   o ←/→ às listas caras de mudar, como os gráficos, que recarregam); aberta, setas,
 *   Home/End, Enter/Espaço, Esc e procura pela primeira letra.
 *   As teclas são apanhadas na fase de captura da janela antes do jogo e do
 *   editor (que também ouvem na captura), por isso não mexem no carro.
 */

interface Enhanced {
  select: HTMLSelectElement;
  wrap: HTMLElement;
  trigger: HTMLButtonElement;
  label: HTMLElement;
}

const registry = new WeakMap<HTMLSelectElement, Enhanced>();
let open: { e: Enhanced; list: HTMLElement; active: number; items: HTMLElement[] } | null = null;
let typed = '';
let typedAt = 0;
let uid = 0;

const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!;
const indexDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex')!;

export function enhanceSelects(root: ParentNode = document.body): void {
  for (const s of root.querySelectorAll('select')) enhance(s);
  if (root !== document.body) return;
  new MutationObserver((muts) => {
    // o select da lista aberta saiu da página (ecrã redesenhado): fecha a lista
    if (open && !open.e.select.isConnected) close();
    for (const m of muts)
      for (const n of m.addedNodes) {
        if (!(n instanceof Element)) continue;
        if (n instanceof HTMLSelectElement) enhance(n);
        else for (const s of n.querySelectorAll('select')) enhance(s);
      }
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onOutside, true);
  window.addEventListener('resize', () => close());
  // a lista é fixa no ecrã: ao rodar um painel por baixo, fecha
  document.addEventListener('scroll', (ev) => {
    if (open && !open.list.contains(ev.target as Node)) close();
  }, true);
}

function enhance(select: HTMLSelectElement): void {
  if (registry.has(select) || select.multiple || select.dataset.native !== undefined) return;
  const wrap = document.createElement('span');
  wrap.className = 'csel';
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'csel-btn';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const label = document.createElement('span');
  label.className = 'csel-label';
  const chev = document.createElement('span');
  chev.className = 'csel-chev';
  chev.setAttribute('aria-hidden', 'true');
  trigger.append(label, chev);
  if (select.id) trigger.id = `${select.id}-btn`;
  if (select.title) trigger.title = select.title;
  const aria = select.getAttribute('aria-label');
  if (aria) trigger.setAttribute('aria-label', aria);

  select.parentNode!.insertBefore(wrap, select);
  wrap.append(select, trigger);
  select.classList.add('csel-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  const e: Enhanced = { select, wrap, trigger, label };
  registry.set(select, e);

  // valor mudado por código (sem evento): o botão acompanha
  Object.defineProperty(select, 'value', {
    configurable: true,
    get() {
      return valueDesc.get!.call(this);
    },
    set(v: string) {
      valueDesc.set!.call(this, v);
      sync(e);
    },
  });
  Object.defineProperty(select, 'selectedIndex', {
    configurable: true,
    get() {
      return indexDesc.get!.call(this);
    },
    set(v: number) {
      indexDesc.set!.call(this, v);
      sync(e);
    },
  });
  select.addEventListener('change', () => sync(e));
  new MutationObserver(() => sync(e)).observe(select, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['disabled', 'selected', 'label', 'hidden'],
  });
  // um <label> à volta do select: clicar no texto abre a lista
  trigger.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (open?.e === e) close();
    else show(e);
  });
  select.addEventListener('focus', () => trigger.focus());
  sync(e);
}

function sync(e: Enhanced): void {
  const { select, trigger, label, wrap } = e;
  const opt = select.selectedOptions[0];
  label.textContent = opt ? opt.textContent : '';
  trigger.disabled = select.disabled;
  wrap.classList.toggle('disabled', select.disabled);
  wrap.hidden = select.hidden;
  if (open?.e === e) render();
}

function options(select: HTMLSelectElement): HTMLOptionElement[] {
  return [...select.options].filter((o) => !o.hidden);
}

function show(e: Enhanced): void {
  close();
  if (e.select.disabled) return;
  const list = document.createElement('div');
  list.className = 'csel-list';
  list.setAttribute('role', 'listbox');
  list.id = `csel-list-${++uid}`;
  // dentro do editor (ou de outro overlay) para herdar o contexto; senão no body
  (e.wrap.closest('.overlay') ?? document.body).appendChild(list);
  e.trigger.setAttribute('aria-expanded', 'true');
  e.trigger.setAttribute('aria-controls', list.id);
  e.wrap.classList.add('open');
  open = { e, list, active: Math.max(0, options(e.select).indexOf(e.select.selectedOptions[0])), items: [] };
  render();
  place();
  open.items[open.active]?.scrollIntoView({ block: 'nearest' });
}

function render(): void {
  if (!open) return;
  const { e, list } = open;
  list.textContent = '';
  open.items = [];
  const selected = e.select.selectedOptions[0];
  let group: HTMLOptGroupElement | null = null;
  for (const o of options(e.select)) {
    const g = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement : null;
    if (g !== group) {
      group = g;
      if (g) {
        const h = document.createElement('div');
        h.className = 'csel-group';
        h.textContent = g.label;
        list.appendChild(h);
      }
    }
    const item = document.createElement('div');
    item.className = 'csel-opt';
    item.setAttribute('role', 'option');
    item.textContent = o.textContent;
    if (g) item.classList.add('in-group');
    if (o === selected) {
      item.classList.add('selected');
      item.setAttribute('aria-selected', 'true');
    }
    if (o.disabled || g?.disabled) item.classList.add('disabled');
    const i = open.items.length;
    item.addEventListener('pointerenter', () => setActive(i, false));
    item.addEventListener('click', (ev) => {
      ev.stopPropagation();
      choose(i);
    });
    list.appendChild(item);
    open.items.push(item);
  }
  setActive(Math.min(open.active, open.items.length - 1), false);
}

/** a lista abre por baixo do botão (ou por cima, se não couber), com a largura dele no mínimo */
function place(): void {
  if (!open) return;
  const r = open.e.trigger.getBoundingClientRect();
  const { list } = open;
  const margin = 8;
  list.style.minWidth = `${r.width}px`;
  list.style.left = '0px';
  list.style.top = '0px';
  list.style.maxHeight = '';
  const below = innerHeight - r.bottom - margin;
  const above = r.top - margin;
  const natural = list.scrollHeight;
  const up = natural > below && above > below;
  const room = (up ? above : below) - 4;
  list.style.maxHeight = `${Math.max(120, Math.min(room, 360))}px`;
  const h = list.getBoundingClientRect().height;
  const w = list.getBoundingClientRect().width;
  list.style.left = `${Math.max(margin, Math.min(r.left, innerWidth - w - margin))}px`;
  list.style.top = `${up ? r.top - h - 4 : r.bottom + 4}px`;
  list.classList.toggle('up', up);
}

function setActive(i: number, scroll = true): void {
  if (!open) return;
  open.items[open.active]?.classList.remove('active');
  open.active = i;
  const it = open.items[i];
  if (!it) return;
  it.classList.add('active');
  if (!it.id) it.id = `${open.list.id}-${i}`;
  open.e.trigger.setAttribute('aria-activedescendant', it.id);
  if (scroll) it.scrollIntoView({ block: 'nearest' });
}

function choose(i: number): void {
  if (!open) return;
  const { e } = open;
  const o = options(e.select)[i];
  if (!o || o.disabled || (o.parentElement as HTMLOptGroupElement).disabled) return;
  close();
  e.trigger.focus();
  if (o.selected) return;
  o.selected = true;
  sync(e);
  e.select.dispatchEvent(new Event('input', { bubbles: true }));
  e.select.dispatchEvent(new Event('change', { bubbles: true }));
}

function close(): void {
  if (!open) return;
  const { e, list } = open;
  list.remove();
  e.trigger.setAttribute('aria-expanded', 'false');
  e.trigger.removeAttribute('aria-activedescendant');
  e.wrap.classList.remove('open');
  open = null;
}

function onOutside(ev: PointerEvent): void {
  if (!open) return;
  const t = ev.target as Node;
  if (open.list.contains(t) || open.e.trigger.contains(t)) return;
  close();
}

function step(from: number, dir: 1 | -1): number {
  if (!open) return from;
  const n = open.items.length;
  for (let k = 1; k <= n; k++) {
    const i = from + dir * k;
    if (i < 0 || i >= n) break;
    if (!open.items[i].classList.contains('disabled')) return i;
  }
  return from;
}

/** teclas na fase de captura: com foco num select nosso, nem o jogo nem o editor as veem */
function onKey(ev: KeyboardEvent): void {
  const t = document.activeElement;
  const trigger = t instanceof HTMLButtonElement && t.classList.contains('csel-btn') ? t : null;
  if (!open && !trigger) return;
  const e = open?.e ?? (trigger ? registry.get(trigger.parentElement!.querySelector('select')!) : undefined);
  if (!e) return;
  const k = ev.key;
  if (ev.ctrlKey || ev.metaKey || (ev.altKey && k !== 'ArrowDown' && k !== 'ArrowUp')) return;
  if (!open) {
    if (k === 'Enter' || k === ' ' || k === 'F4' || (ev.altKey && (k === 'ArrowDown' || k === 'ArrowUp'))) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      show(e);
    } else if ((k === 'ArrowLeft' || k === 'ArrowRight') && !e.select.disabled && e.select.dataset.nocycle === undefined) {
      // a opção anterior/seguinte sem abrir a lista (salta as desativadas)
      ev.preventDefault();
      ev.stopImmediatePropagation();
      const opts = [...e.select.options];
      let i = e.select.selectedIndex;
      do i += k === 'ArrowRight' ? 1 : -1;
      while (i >= 0 && i < opts.length && opts[i].disabled);
      if (i >= 0 && i < opts.length) {
        e.select.selectedIndex = i;
        e.select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    // as outras teclas (Tab, Esc, atalhos do jogo/editor) seguem o caminho normal
    return;
  }
  ev.stopImmediatePropagation();
  if (k === 'Tab') {
    close();
    return;
  }
  ev.preventDefault();
  const last = open.items.length - 1;
  if (k === 'ArrowDown') setActive(step(open.active, 1));
  else if (k === 'ArrowUp') setActive(step(open.active, -1));
  else if (k === 'Home') setActive(step(-1, 1));
  else if (k === 'End') setActive(step(last + 1, -1));
  else if (k === 'PageDown') setActive(Math.min(last, open.active + 8));
  else if (k === 'PageUp') setActive(Math.max(0, open.active - 8));
  else if (k === 'Enter' || k === ' ') choose(open.active);
  else if (k === 'Escape') {
    close();
    e.trigger.focus();
  } else if (k.length === 1) {
    // procura pelo início do texto (várias letras seguidas = mesma palavra)
    const now = performance.now();
    typed = now - typedAt < 700 ? typed + k.toLowerCase() : k.toLowerCase();
    typedAt = now;
    const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const want = norm(typed);
    const n = open.items.length;
    for (let d = typed.length > 1 ? 0 : 1; d <= n; d++) {
      const i = (open.active + d) % n;
      if (norm(open.items[i].textContent ?? '').startsWith(want) && !open.items[i].classList.contains('disabled')) {
        setActive(i);
        break;
      }
    }
  }
}
