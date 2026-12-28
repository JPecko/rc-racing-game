import type { TrackDef } from '../track';

/**
 * Grand Slam: a pista grande, com todos os pisos e um cruzamento em dois
 * níveis — uma figura de 8 em que a volta passa por cima de si própria numa
 * ponte e, do outro lado, por baixo dela num túnel (~131 × 44 m, volta de
 * ~394 m, mais do dobro da Quinta do Pó). Palanque a meio, virado para a ponte.
 * Numeração como em `npm run check-track`:
 *
 *  1. Reta da meta em asfalto (vem da descida da ponte) → travagem forte que
 *     começa no asfalto e acaba em terra: gancho à direita (T1), com gravilha
 *     por fora para quem entra largo
 *  2. Esquerda-direita em terra batida (T2–T3) a entrar na alcatifa
 *  3. Secção técnica em alcatifa (muito grip): gancho à esquerda (T4) e
 *     direita longa de dois tempos (T5)
 *  4. Terra solta no fundo do lóbulo direito (T6): o grip foge de repente
 *  5. Túnel por baixo da ponte (170–179 m), em terra, e saída à esquerda (T7)
 *  6. Reta de cima e curva rápida e larga à esquerda em relva (T8–T10):
 *     pouco grip, a pedir mãos leves
 *  7. Ziguezague em terra: gancho à direita (T11, gravilha por fora) e gancho
 *     à esquerda (T12) com saída em terra solta
 *  8. Esquerda (T13) para a rampa: sobe 0,7 m (declive máx 11,6%), ponte por
 *     cima do túnel (348–371 m), desce para a direita (T14) e a reta da meta
 *
 * Os dois troços do cruzamento estão a ~185 m um do outro na volta: o carro
 * fica sempre no seu nível (física, colisões e pisos), nos dois sentidos.
 * Corretores automáticos no interior das curvas apertadas.
 */
export const GRAND_SLAM: TrackDef = {
  id: 'grand-slam',
  name: 'Grand Slam',
  width: 3.2,
  defaultSurface: 'clay',
  driverStand: [0, -17],
  kerbs: 'auto',
  // a pista grande vale pontos a dobrar na competição
  pointsMultiplier: 2,
  zones: [
    // asfalto: rampa, ponte, descida e reta da meta, até à travagem do gancho
    { from: 0.8622, to: 0.0837, surface: 'asphalt' },
    // gravilha no exterior do gancho (T1)
    { from: 0.0837, to: 0.1319, surface: 'looseDirt', latMin: 0.6 },
    // secção técnica em alcatifa
    { from: 0.2029, to: 0.3347, surface: 'carpet' },
    // terra solta no fundo do lóbulo direito
    { from: 0.3347, to: 0.4007, surface: 'looseDirt' },
    // curva rápida em relva
    { from: 0.5883, to: 0.6796, surface: 'grass' },
    // ziguezague: gravilha por fora do primeiro gancho, terra solta à saída do segundo
    { from: 0.7025, to: 0.7430, surface: 'looseDirt', latMin: 0.6 },
    { from: 0.7608, to: 0.7963, surface: 'looseDirt' },
  ],
  // ponte: sobe 0,7 m em 9,5 m (declive máx ~11,6%), plana por cima do túnel, desce
  elevation: [
    { at: 0.8826, height: 0 },
    { at: 0.90669, height: 0.7 },
    { at: 0.91785, height: 0.7 },
    { at: 0.94194, height: 0 },
  ],
  points: [
    // reta da meta (asfalto), para +x
    [26, -20],
    [40, -20],
    [55, -20],
    // T1: gancho à direita (asfalto → terra)
    [63, -20],
    [65.45, -19],
    [66.45, -16.55],
    [65.45, -14.1],
    [63, -13.1],
    // T2–T3: para oeste e à esquerda, para baixo
    [55, -13],
    [49, -12.6],
    [45.5, -10],
    [44.5, -6],
    [43, -1.5],
    // alcatifa: T4 gancho à esquerda, T5 direita em dois tempos
    [39, 0],
    [32, 0],
    [28, 0.6],
    [26, 3.5],
    [28, 6.4],
    [32, 7],
    [38, 7],
    [42, 8.5],
    [44, 12],
    // T6: terra solta, para oeste no fundo
    [43.5, 16.5],
    [40, 19.5],
    [33, 20.5],
    [23, 20.5],
    [18, 19.5],
    [14.5, 16],
    // túnel (por baixo da ponte), para cima e para a esquerda
    [10, 10],
    [5, 5],
    [0, 0],
    [-5, -5],
    [-10, -10],
    // T7 e reta de cima, para oeste
    [-14.5, -16],
    [-19, -19.5],
    [-25, -20],
    [-38, -20],
    [-50, -20],
    // T8–T10: curva larga em relva
    [-57.8, -16.8],
    [-61, -9],
    [-57.8, -1.2],
    [-50, 2],
    // ziguezague: T11 gancho à direita, T12 gancho à esquerda
    [-44, 2],
    [-38, 2],
    [-35.55, 3],
    [-34.55, 5.45],
    [-35.55, 7.9],
    [-38, 8.9],
    [-44, 8.9],
    [-46.45, 9.9],
    [-47.45, 12.35],
    [-46.45, 14.8],
    [-44, 15.8],
    // T13: à esquerda para a rampa
    [-36, 16],
    [-28, 17.5],
    [-21, 19],
    [-16, 17.5],
    // ponte (por cima do túnel), para cima e para a direita; T14 para a reta da meta
    [-10, 10],
    [-5, 5],
    [0, 0],
    [5, -5],
    [10, -10],
    [14.5, -16],
    [18.5, -19.5],
  ],
};
