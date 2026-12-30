/**
 * Medidas do volante e do painel do kart (m), partilhadas pela modelação
 * (wheelModel.ts), pelo ecrã (dashDisplay.ts) e pela malha (kartMesh.ts).
 *
 * Referencial do volante: +X ao longo da coluna para o piloto, +Y para cima,
 * +Z à esquerda do piloto; o plano do aro é x = 0, centro no cubo.
 */

/** raio do aro ao centro do tubo: Ø 290 mm ao centro, ~320 mm por fora dos punhos */
export const RIM_R = 0.145;
/** tubo do aro nu (borracha sobre alumínio), raio */
export const RIM_TUBE = 0.0108;
/** punhos (camurça sobre espuma): semieixos radial e axial no meio do punho */
export const GRIP_RR = 0.015;
export const GRIP_RX = 0.0162;
/** punhos: de onde a onde (rad, desde as 9 h para cima, do lado esquerdo; o direito é o espelho) */
export const GRIP_FROM = (-38 * Math.PI) / 180;
export const GRIP_TO = (62 * Math.PI) / 180;
/** onde as mãos agarram (rad acima das 9 h / 3 h): ≈ 3 cm acima do centro */
export const HAND_PHI = Math.asin(0.03 / RIM_R);
/** braços: ângulo do braço da esquerda (o da direita é o espelho) e o de baixo */
export const SPOKE_PHI = (-8 * Math.PI) / 180;
/** prato central (alumínio escovado), recuado para a coluna ("prato fundo") */
export const DISH = 0.04;

/** painel: caixa (largura em z, altura em y, profundidade em x) */
export const DASH_W = 0.128;
export const DASH_H = 0.084;
export const DASH_D = 0.026;
/** origem do referencial do painel no do volante (ponto do suporte; o painel vibra à volta dele) */
export const DASH_PIVOT: readonly [number, number, number] = [-0.012, 0.036, 0];
/** fundo da caixa abaixo da origem do painel */
export const DASH_BOTTOM = -0.012;
/** vidro: tamanho (z, y) e centro (y) no referencial do painel; a textura do ecrã é 2:1 */
export const FACE_W = 0.12;
export const FACE_H = 0.06;
export const FACE_Y = DASH_BOTTOM + DASH_H - 0.004 - FACE_H / 2;
/** o vidro fica 1,2 mm acima da face da caixa, dentro de um rebordo de borracha */
export const FACE_X = DASH_D + 0.0012;
/** botões: y do centro e z de cada um (no referencial do painel) */
export const BUTTON_Y = DASH_BOTTOM + 0.0095;
export const BUTTON_Z = [0.045, 0.016, -0.016, -0.045] as const;
