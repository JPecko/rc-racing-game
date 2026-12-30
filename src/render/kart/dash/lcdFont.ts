/**
 * Letra de matriz de pontos do LCD do painel (5×7 e algarismos 3×5) e
 * algarismos de 7 segmentos com os segmentos apagados à vista ("fantasma"),
 * desenhados ponto a ponto num contexto 2D em que 1 unidade = 1 ponto do LCD.
 * Nada aloca: os glifos são máscaras de bits pré-calculadas.
 */

// 5×7: cada linha é uma cadeia de 5 caracteres ('#' = ponto aceso)
const G5: Record<string, string[]> = {
  A: [' ### ', '#   #', '#   #', '#####', '#   #', '#   #', '#   #'],
  B: ['#### ', '#   #', '#   #', '#### ', '#   #', '#   #', '#### '],
  C: [' ### ', '#   #', '#    ', '#    ', '#    ', '#   #', ' ### '],
  D: ['#### ', '#   #', '#   #', '#   #', '#   #', '#   #', '#### '],
  E: ['#####', '#    ', '#    ', '#### ', '#    ', '#    ', '#####'],
  F: ['#####', '#    ', '#    ', '#### ', '#    ', '#    ', '#    '],
  G: [' ### ', '#   #', '#    ', '# ###', '#   #', '#   #', ' ####'],
  H: ['#   #', '#   #', '#   #', '#####', '#   #', '#   #', '#   #'],
  I: [' ### ', '  #  ', '  #  ', '  #  ', '  #  ', '  #  ', ' ### '],
  K: ['#   #', '#  # ', '# #  ', '##   ', '# #  ', '#  # ', '#   #'],
  L: ['#    ', '#    ', '#    ', '#    ', '#    ', '#    ', '#####'],
  M: ['#   #', '## ##', '# # #', '# # #', '#   #', '#   #', '#   #'],
  N: ['#   #', '##  #', '# # #', '#  ##', '#   #', '#   #', '#   #'],
  O: [' ### ', '#   #', '#   #', '#   #', '#   #', '#   #', ' ### '],
  P: ['#### ', '#   #', '#   #', '#### ', '#    ', '#    ', '#    '],
  R: ['#### ', '#   #', '#   #', '#### ', '# #  ', '#  # ', '#   #'],
  S: [' ####', '#    ', '#    ', ' ### ', '    #', '    #', '#### '],
  T: ['#####', '  #  ', '  #  ', '  #  ', '  #  ', '  #  ', '  #  '],
  U: ['#   #', '#   #', '#   #', '#   #', '#   #', '#   #', ' ### '],
  V: ['#   #', '#   #', '#   #', '#   #', '#   #', ' # # ', '  #  '],
  W: ['#   #', '#   #', '#   #', '# # #', '# # #', '## ##', '#   #'],
  X: ['#   #', '#   #', ' # # ', '  #  ', ' # # ', '#   #', '#   #'],
  '0': [' ### ', '#   #', '#  ##', '# # #', '##  #', '#   #', ' ### '],
  '1': ['  #  ', ' ##  ', '  #  ', '  #  ', '  #  ', '  #  ', ' ### '],
  '2': [' ### ', '#   #', '    #', '   # ', '  #  ', ' #   ', '#####'],
  '3': ['#####', '   # ', '  #  ', '   # ', '    #', '#   #', ' ### '],
  '4': ['   # ', '  ## ', ' # # ', '#  # ', '#####', '   # ', '   # '],
  '5': ['#####', '#    ', '#### ', '    #', '    #', '#   #', ' ### '],
  '6': ['  ## ', ' #   ', '#    ', '#### ', '#   #', '#   #', ' ### '],
  '7': ['#####', '    #', '   # ', '  #  ', ' #   ', ' #   ', ' #   '],
  '8': [' ### ', '#   #', '#   #', ' ### ', '#   #', '#   #', ' ### '],
  '9': [' ### ', '#   #', '#   #', ' ####', '    #', '   # ', ' ##  '],
  '/': ['    #', '    #', '   # ', '  #  ', ' #   ', '#    ', '#    '],
  '-': ['     ', '     ', '     ', '#####', '     ', '     ', '     '],
  '°': [' ##  ', '#  # ', '#  # ', ' ##  ', '     ', '     ', '     '],
  '.': ['     ', '     ', '     ', '     ', '     ', ' ##  ', ' ##  '],
  ':': ['     ', ' ##  ', ' ##  ', '     ', ' ##  ', ' ##  ', '     '],
  ' ': ['     ', '     ', '     ', '     ', '     ', '     ', '     '],
};

// 3×5 (só algarismos, para as marcas da escala)
const G3: string[][] = [
  ['###', '# #', '# #', '# #', '###'],
  [' # ', '## ', ' # ', ' # ', '###'],
  ['###', '  #', '###', '#  ', '###'],
  ['###', '  #', ' ##', '  #', '###'],
  ['# #', '# #', '###', '  #', '  #'],
  ['###', '#  ', '###', '  #', '###'],
  ['###', '#  ', '###', '# #', '###'],
  ['###', '  #', ' # ', ' # ', ' # '],
  ['###', '# #', '###', '# #', '###'],
  ['###', '# #', '###', '  #', '###'],
];

/** glifo como lista de [x, y] dos pontos acesos */
type Glyph = Int8Array;
const toGlyph = (rows: string[]): Glyph => {
  const pts: number[] = [];
  rows.forEach((r, y) => {
    for (let x = 0; x < r.length; x++) if (r[x] === '#') pts.push(x, y);
  });
  return Int8Array.from(pts);
};
const F5 = new Map<string, Glyph>(Object.entries(G5).map(([k, v]) => [k, toGlyph(v)]));
const F3 = G3.map(toGlyph);

/** texto 5×7 (maiúsculas) a partir de (x, y), 6 pontos por letra; devolve o x final */
export function text5(ctx: CanvasRenderingContext2D, s: string, x: number, y: number): number {
  for (let i = 0; i < s.length; i++) {
    const g = F5.get(s[i]);
    if (g) for (let k = 0; k < g.length; k += 2) ctx.fillRect(x + g[k], y + g[k + 1], 1, 1);
    x += s[i] === '.' || s[i] === ':' ? 3 : 6;
  }
  return x;
}

/** algarismo 3×5 */
export function digit3(ctx: CanvasRenderingContext2D, d: number, x: number, y: number): void {
  const g = F3[d];
  for (let k = 0; k < g.length; k += 2) ctx.fillRect(x + g[k], y + g[k + 1], 1, 1);
}

/** inteiro 3×5 alinhado ao centro em x */
export function int3(ctx: CanvasRenderingContext2D, n: number, cx: number, y: number): void {
  const digits = n >= 10 ? 2 : 1;
  let x = Math.round(cx - (digits * 4 - 1) / 2);
  if (digits === 2) {
    digit3(ctx, Math.floor(n / 10) % 10, x, y);
    x += 4;
  }
  digit3(ctx, n % 10, x, y);
}

// ---------------------------------------------------------------------------
// 7 segmentos

/** máscara dos segmentos (a b c d e f g = bits 0..6) por algarismo; 10 = "−" */
const SEG = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x40];
export const SEG_MINUS = 10;
const SR = new Int16Array(28);
export const SEG_BLANK = -1;

export interface InkStyles {
  /** cor dos segmentos acesos e dos apagados (fantasma) */
  on: string;
  ghost: string;
}

/**
 * Algarismo de 7 segmentos com o canto superior esquerdo em (x, y), largura w,
 * altura h e traço t (em pontos). Os segmentos apagados ficam a `ghost`.
 */
export function seg7(ctx: CanvasRenderingContext2D, d: number, x: number, y: number, w: number, h: number, t: number, ink: InkStyles): void {
  const mask = d < 0 ? 0 : SEG[d];
  const hm = Math.floor((h - t) / 2);
  // [x, y, largura, altura] de cada segmento (a..g), com folga de 1 ponto nas pontas
  const r = SR;
  r.set([x + 1, y, w - 2, t, x + w - t, y + 1, t, hm, x + w - t, y + hm + t - 1, t, h - hm - t, x + 1, y + h - t, w - 2, t, x, y + hm + t - 1, t, h - hm - t, x, y + 1, t, hm, x + 1, y + hm, w - 2, t]);
  for (let s = 0; s < 7; s++) {
    ctx.fillStyle = mask & (1 << s) ? ink.on : ink.ghost;
    ctx.fillRect(r[s * 4], r[s * 4 + 1], r[s * 4 + 2], r[s * 4 + 3]);
  }
}
