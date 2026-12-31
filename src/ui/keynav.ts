/**
 * Navegação dos menus só com o teclado (menu principal, configuração e ecrãs da
 * competição; o ecrã de entrada tem as suas teclas em main.ts):
 *
 *  - setas: passam o foco para o controlo mais próximo nessa direção (pelo que se vê
 *    no ecrã, por isso as grelhas de duas colunas funcionam como se espera). Sem nada
 *    com foco, a primeira seta vai para a ação principal.
 *    - numa caixa de texto ←/→ mexem o cursor; num deslizador ←/→ mudam o valor;
 *      numa lista fechada ←/→ escolhem a opção anterior/seguinte (select.ts)
 *    - chegar a um separador (Contra-relógio / Competição) abre-o
 *  - Enter / Espaço: carregam no botão, abrem a lista, ligam a caixa de seleção
 *  - Esc: "Voltar" (configuração), ou no menu principal "Continuar" se há uma sessão
 *    em pausa, senão o ecrã de entrada (`onEscape` do menu)
 *
 * Fica de fora com o editor aberto, durante a corrida (nenhum menu visível) e
 * quando a lista de um select está aberta (select.ts apanha as teclas antes).
 */

export interface KeyNavHooks {
  /** Esc no menu principal */
  menuEscape: () => void;
}

const FOCUSABLE = 'button, input, summary, [tabindex]:not([tabindex="-1"])';

/** o painel de menu visível agora (ou null) */
function activePanel(): HTMLElement | null {
  const editor = document.getElementById('editor');
  if (editor && !editor.hidden) return null;
  const comp = document.getElementById('comp');
  if (comp && !comp.hidden) return document.getElementById('comp-card');
  const menu = document.getElementById('menu');
  if (menu && !menu.hidden) return menu.querySelector<HTMLElement>('.menu-card');
  return null;
}

function visibleControls(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
    if ((el as HTMLButtonElement).disabled) return false;
    if (el.classList.contains('csel-native') || el.getAttribute('aria-hidden') === 'true') return false;
    if (el instanceof HTMLInputElement && el.type === 'hidden') return false;
    // dentro de um <details> fechado só o <summary> conta
    const det = el.closest('details');
    if (det && !det.open && el.tagName !== 'SUMMARY') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
}

type Dir = 'up' | 'down' | 'left' | 'right';

/** o controlo mais perto na direção `d`, pelos retângulos no ecrã */
function nearest(from: HTMLElement, list: HTMLElement[], d: Dir): HTMLElement | null {
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of list) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2;
    const by = b.top + b.height / 2;
    let along: number;
    let across: number;
    if (d === 'down' || d === 'up') {
      // tem de começar abaixo (acima) do meio do atual
      along = d === 'down' ? b.top - ay : ay - b.bottom;
      if (along < -2) continue;
      // de preferência na mesma coluna: distância horizontal entre os retângulos
      across = Math.max(0, b.left - a.right, a.left - b.right) + Math.abs(bx - ax) * 0.15;
      along = Math.max(0, d === 'down' ? b.top - a.bottom : a.top - b.bottom) + Math.abs(by - ay) * 0.1;
    } else {
      along = d === 'right' ? b.left - ax : ax - b.right;
      if (along < -2) continue;
      // de preferência na mesma linha
      across = Math.max(0, b.top - a.bottom, a.top - b.bottom) * 4 + Math.abs(by - ay) * 0.5;
      along = Math.max(0, d === 'right' ? b.left - a.right : a.left - b.right);
    }
    const score = along + across * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

export function installKeyNav(hooks: KeyNavHooks): void {
  // instalado antes do Game: o Esc que pausa o jogo passa aqui ainda sem menu (e não volta logo atrás)
  window.addEventListener('keydown', (e) => {
    const panel = activePanel();
    if (!panel || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = document.activeElement as HTMLElement | null;
    const inside = !!t && panel.contains(t);
    const dir = DIRS[e.key];

    if (dir) {
      if (inside && t instanceof HTMLInputElement) {
        // caixas de texto e deslizadores: ←/→ são deles
        const own = t.type === 'text' || t.type === 'range' || t.type === 'number';
        if (own && (dir === 'left' || dir === 'right')) return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      const list = visibleControls(panel);
      if (!list.length) return;
      let next: HTMLElement | null;
      if (!inside) next = panel.querySelector<HTMLElement>('[data-primary], button.primary:not([hidden])') ?? list[0];
      else next = nearest(t as HTMLElement, list, dir);
      if (!next) return;
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: 'nearest' });
      // chegar a um separador abre-o
      if (next.getAttribute('role') === 'tab' && next.getAttribute('aria-selected') !== 'true') next.click();
      return;
    }

    if (e.repeat) return;
    if (e.key === 'Enter' && inside && t instanceof HTMLInputElement && t.type === 'checkbox') {
      e.preventDefault();
      t.click();
      return;
    }
    if (e.key === 'Escape') {
      const back = panel.querySelector<HTMLButtonElement>('[data-act="back"]');
      if (back) {
        e.preventDefault();
        back.click();
        return;
      }
      if (panel.classList.contains('menu-card')) {
        e.preventDefault();
        hooks.menuEscape();
      }
    }
  });
}
