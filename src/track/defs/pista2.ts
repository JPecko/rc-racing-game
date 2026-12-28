import type { TrackDef } from '../track';

/**
 * Circuito do Pavilhão: pista de clube 1/10 de estrada, em asfalto
 * (~44 × 38 m, volta de ~185 m, 3,4 m de largura). Mais corrida e fluida do
 * que a terra batida, com um troço técnico em alcatifa: o "pavilhão" coberto
 * no meio do recinto, onde ficam o gancho e a chicane. Curvas principais à
 * direita, palanque ao lado da reta da meta (numeração como em `npm run check-track`):
 *
 *  1. Reta da meta longa (~30 m) → travagem forte para o gancho à direita (T1),
 *     de raio largo: quem trava a direito e solta o travão a entrar ganha a saída
 *  2. Contra-reta curta → gancho à esquerda já dentro do pavilhão (T2): a
 *     travagem começa no asfalto e acaba na alcatifa, que agarra muito mais —
 *     dá para travar mais tarde do que parece, mas não no asfalto
 *  3. Chicane direita-esquerda na alcatifa (T3–T4): aderência alta e direção
 *     viva; quem corta a direito passa por cima dos corretores
 *  4. Saída do pavilhão para o asfalto mesmo antes do carrossel (T5), uma curva
 *     longa à direita de raio constante (~5,5 m): o grip cai à entrada, por isso
 *     trava-se já no asfalto e segura-se o carro numa linha redonda, a acelerar com calma
 *  5. Reta de trás curta → "S" rápido direita-esquerda (T6–T7), só a levantar o pé
 *  6. Curva rápida à direita, de raio largo (~10 m), para a lateral (T8): a linha
 *     do "S" decide a velocidade com que se entra
 *  7. Última curva à direita (T9), de raio médio, para a reta da meta: sair
 *     bem daqui vale a reta inteira
 *
 * Corretores automáticos no interior das curvas apertadas. Alcatifa desde o
 * fim da contra-reta (antes do T2) até à saída da chicane.
 */
export const PISTA_2: TrackDef = {
  id: 'circuito-do-pavilhao',
  name: 'Circuito do Pavilhão',
  width: 3.4,
  defaultSurface: 'asphalt',
  driverStand: [0, -6],
  kerbs: 'auto',
  zones: [
    // o pavilhão: alcatifa desde ~4 m antes do T2 até à saída da chicane (T4)
    { from: 0.29, to: 0.495, surface: 'carpet' },
  ],
  points: [
    // reta da meta (para +x)
    [-6, 0],
    [3, 0],
    [10, 0],
    [13.5, 0],
    // T1: gancho à direita
    ...arco(16, 4.3, 4.3, -90, 90),
    // contra-reta
    [13.5, 8.6],
    [8, 8.6],
    [1, 8.6],
    [-4, 8.6],
    // T2: gancho à esquerda (alcatifa)
    ...arco(-6.5, 11.9, 3.3, -90, -270),
    [-4, 15.2],
    [1, 15.2],
    // T3–T4: chicane (alcatifa)
    [3.8, 15.8],
    [5.6, 17.6],
    [6.8, 20],
    [8.4, 22.4],
    [11.4, 23.3],
    [13.5, 23.3],
    // T5: carrossel de raio constante
    ...arco(16, 28.85, 5.55, -90, 90),
    // reta de trás e "S" rápido (T6–T7): dois arcos de 10 m encadeados
    [13.5, 34.4],
    [9, 34.4],
    ...arco(5, 24.4, 10, 90, 125),
    ...arco(-6.47, 40.78, 10, -55, -90).slice(1),
    // T8: curva rápida de raio largo
    ...arco(-9, 20.78, 10, 90, 180),
    // lateral e T9, a última curva
    [-19, 14.5],
    [-19, 8.5],
    ...arco(-13, 6, 6, 180, 270),
    [-10.5, 0],
  ],
};

/**
 * Pontos de um arco de circunferência de centro (cx, cz) e raio r, do ângulo
 * a0 ao a1 (graus, no plano XZ), com passos de ~22,5°: assim as curvas têm
 * raio quase constante na spline.
 */
function arco(cx: number, cz: number, r: number, a0: number, a1: number): [number, number][] {
  const n = Math.max(2, Math.round(Math.abs(a1 - a0) / 22.5));
  const out: [number, number][] = [];
  for (let k = 0; k <= n; k++) {
    const a = ((a0 + ((a1 - a0) * k) / n) * Math.PI) / 180;
    out.push([+(cx + r * Math.cos(a)).toFixed(2), +(cz + r * Math.sin(a)).toFixed(2)]);
  }
  return out;
}
