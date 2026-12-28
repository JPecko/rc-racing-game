import type { TrackDef } from '../track';

/**
 * Lameiro do Moinho — pista de relva, como as que os clubes cortam num prado
 * (~55 × 48 m, volta de ~200 m, 4,2 m de largura). Pouca aderência: o carro
 * escorrega, o embalo vale mais do que a travagem tardia e a volta ganha-se a
 * gerir a deriva nas curvas longas. Curvas principais à direita, palanque ao
 * lado da reta da meta. Numeração como em `npm run check-track`:
 *
 *  1. Reta da meta → T1, curva rápida à direita (90°, raio ~11 m): trava-se
 *     ainda a direito, porque na relva não há grip para travar a curvar, e
 *     entra-se a deixar a traseira descair, sem tocar no exterior da saída.
 *  2. "S" esquerda-direita-esquerda (T2–T4), plano e aberto: com a trajetória
 *     certa quase se endireita; quem corrige a direção de mais perde o embalo
 *     e o carro abana de um lado para o outro.
 *  3. T5, direita de raio médio para a reta de trás: a saída é que conta,
 *     acelerador progressivo para não perder a traseira.
 *  4. Reta de trás → T6, o único gancho (180°, raio ~4 m): travagem longa em
 *     relva, ápice em terra batida gasta pelas rodas e terra solta no
 *     exterior da saída — abrir o gás cedo demais atira o carro para fora.
 *  5. Reta interior → T7, "U" à esquerda (~155°, raio ~6,5 m), contra o sentido
 *     da pista: o carro chega carregado para o lado contrário e tem de rodar
 *     sem travar a fundo.
 *  6. Diagonal → T8, carrossel à direita (~150°, raio ~9,5 m) para a meta: a
 *     curva mais longa e a que mais conta, porque a velocidade de saída leva-se
 *     pela reta da meta inteira. Gás constante e deriva controlada.
 *
 * Pisos: relva em quase toda a volta. Terra batida só onde a relva já morreu:
 * na grelha de partida, à volta da meta (as partidas e os comissários pisam-na
 * sempre), e no interior do gancho, onde todos travam e rodam no mesmo sítio;
 * terra solta no exterior da saída do gancho, a que as rodas atiram ao
 * acelerar. Sem corretores: numa pista de relva os limites são as barreiras.
 *
 * Pensada para um grip de relva baixo (multiplicador ~0,5–0,8 do pneu, contra
 * 1,15 da terra batida): curvas largas e um só gancho para que, mesmo a
 * escorregar, a volta tenha ritmo.
 */
export const PISTA_3: TrackDef = {
  id: 'lameiro-do-moinho',
  name: 'Lameiro do Moinho',
  width: 4.2,
  defaultSurface: 'grass',
  driverStand: [3, -7.5],
  zones: [
    // grelha de partida e meta: relva gasta até à terra
    { from: 0.975, to: 0.03, surface: 'clay' },
    // gancho: terra batida no interior (à direita), por onde passam todos
    { from: 0.48, to: 0.565, surface: 'clay', latMax: 0.5 },
    // terra solta no exterior da saída do gancho
    { from: 0.52, to: 0.59, surface: 'looseDirt', latMin: 0.5 },
  ],
  points: [
    // reta da meta (para +x), com a meta a meio, em frente ao palanque
    [3, 0], [7.33, 0], [11.67, 0], [16, 0],
    // T1: curva rápida à direita
    [18.45, 0.28], [20.77, 1.09], [22.86, 2.4], [24.6, 4.14], [25.91, 6.23], [26.72, 8.55],
    [27, 11],
    // "S" esquerda-direita-esquerda (T2–T4)
    [27, 13], [27.39, 15.56], [28.54, 17.88], [29.4, 19.1], [30.54, 21.42], [30.93, 23.98],
    [30.54, 26.54], [29.4, 28.85], [28.54, 30.08], [27.39, 32.4], [27, 34.96], [27, 36.96],
    // T5: direita para a reta de trás
    [26.66, 39.12], [25.66, 41.07], [24.11, 42.62], [22.16, 43.62], [20, 43.96],
    // reta de trás (para −x)
    [15, 43.96], [10, 43.96], [5, 43.96], [0, 43.96], [-5, 43.96], [-10, 43.96],
    // T6: gancho
    [-12.35, 43.2], [-13.8, 41.2], [-13.8, 38.72], [-12.35, 36.72], [-10, 35.96],
    // reta interior (para +x)
    [-5.78, 35.96], [-1.55, 35.96], [2.67, 35.96],
    // T7: "U" à esquerda
    [4.96, 35.54], [6.96, 34.35], [8.4, 32.52], [9.11, 30.31], [9, 27.98], [8.07, 25.85],
    [6.46, 24.18], [4.35, 23.18],
    // diagonal
    [0.15, 22.05], [-4.05, 20.93], [-8.25, 19.8], [-12.45, 18.68],
    // T8: carrossel para a meta
    [-14.75, 17.73], [-16.71, 16.22], [-18.22, 14.25], [-19.17, 11.96], [-19.5, 9.5], [-19.17, 7.04],
    [-18.22, 4.75], [-16.71, 2.78], [-14.75, 1.27], [-12.45, 0.32],
    // início da reta da meta
    [-10, 0], [-5.67, 0], [-1.33, 0],
  ],
};
