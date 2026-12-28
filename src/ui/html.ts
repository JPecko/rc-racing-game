/**
 * Pequenos auxiliares para montar os menus em HTML. Tudo o que vem do jogador
 * (nomes, cores) passa por aqui antes de ir para innerHTML.
 */

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** escapa texto para innerHTML */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

/** só aceita cores #rrggbb (o que um <input type="color"> devolve); o resto fica cinzento */
export function safeColor(c: string | undefined): string {
  return c && /^#[0-9a-f]{6}$/i.test(c) ? c : '#888888';
}

/** 1 → "1.º" */
export function ordinal(n: number): string {
  return `${n}.º`;
}

/** quadradinho com a cor do piloto */
export function swatch(color: string, cls = ''): string {
  return `<span class="swatch${cls ? ` ${cls}` : ''}" style="--c:${safeColor(color)}"></span>`;
}

/** cor + nome do piloto, para tabelas e listas */
export function pilot(p: { name: string; color: string }): string {
  return `<span class="pilot">${swatch(p.color)}<span class="pname">${esc(p.name)}</span></span>`;
}

/** desfoca o que tiver o foco (ao esconder menus: o Espaço ou o Enter não podem carregar num botão escondido) */
export function blurActive(): void {
  const el = document.activeElement;
  if (el instanceof HTMLElement) el.blur();
}
