import type { TrackDef } from '../track';

/**
 * Pista de exemplo, ao estilo de uma pista de clube 1/10 TT em terra batida
 * (~47 × 34 m, volta de ~190 m). Curvas principais à direita, palanque
 * ao lado da reta da meta. Feita para premiar quem trava bem (numeração como em `npm run check-track`):
 *
 *  1. Reta da meta longa → travagem forte para o gancho (T1)
 *  2. Contra-reta curta → chicane esquerda-direita (T2–T3)
 *  3. Curva de duplo ápice à esquerda (T4)
 *  4. "S" rápido em que apetece não levantar o pé (T5–T6)
 *  5. Curva de raio decrescente (T7) com saída em terra solta
 *  6. Reta de trás → curva larga em dois tempos para a reta da meta (T8–T9)
 *
 * Corretores automáticos no interior das curvas apertadas; terra solta à
 * saída do raio decrescente e no exterior do gancho.
 */
export const QUINTA_DO_PO: TrackDef = {
  // id novo com o traçado novo: os fantasmas do traçado antigo deixam de servir
  id: 'quinta-do-pó-2',
  name: 'Quinta do Pó',
  width: 3.2,
  defaultSurface: 'clay',
  driverStand: [-2, -6],
  kerbs: 'auto',
  zones: [
    // terra solta à saída do raio decrescente: quem abre o gás cedo demais escorrega
    { from: 0.6, to: 0.67, surface: 'looseDirt' },
    // "gravilha" acumulada no exterior do gancho: castiga quem entra largo
    { from: 0.12, to: 0.19, surface: 'looseDirt', latMin: 0.6 },
  ],
  points: [
    // reta da meta (para +x)
    [-8, 0],
    [2, 0],
    [11, 0],
    // T1: gancho
    [15.5, 0],
    [17.95, 1.0],
    [18.95, 3.45],
    [17.95, 5.9],
    [15.5, 6.9],
    // contra-reta e chicane
    [10, 7],
    [6.5, 7.1],
    [4, 9],
    [1.5, 10.6],
    [-2.5, 10.8],
    // T4: duplo ápice (dois ápices separados por um troço quase reto)
    [-8.5, 10.7],
    [-11.8, 11.4],
    [-13.9, 13.7],
    [-13.9, 17.2],
    [-11.8, 19.5],
    [-8.5, 20.2],
    // T5–T6: "S" rápido
    [-3, 20],
    [2, 21.4],
    [7, 20.6],
    // T7: raio decrescente
    [12, 20.2],
    [16.5, 21],
    [19.8, 23],
    [21.4, 25.8],
    [21.2, 28.4],
    [19.2, 30.2],
    [16.2, 30.6],
    // reta de trás
    [8, 30.6],
    [-4, 30.4],
    [-12, 29.9],
    // T8–T9: curva larga para a meta
    [-18.5, 27.8],
    [-21.5, 23],
    [-22, 16],
    [-21.5, 8],
    [-19.5, 2.8],
    [-15, 0.2],
  ],
};
