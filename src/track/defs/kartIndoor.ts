import type { TrackDef } from '../track';
import { cantos, type Vertice } from './shapes';

/**
 * Polígono do traçado [x, z, raio] (m), pela ordem de corrida; a meta no primeiro.
 * Figura de 8 num pavilhão: a diagonal de baixo (com a meta) passa no túnel ao meio;
 * a de cima atravessa-o por cima, num segundo piso com rampas dos dois lados.
 */
export const KART_INDOOR_VERTICES: Vertice[] = [
  [15.2, -13.6, 0],
  // lóbulo oeste (à direita): fundo, gancho que entra para o meio e volta, lado oeste a subir
  [-38, 34, 14],
  [-77, 34, 10],
  [-77, 9, 9],
  [-34, 9, 9],
  [-34, -9, 9],
  [-77, -9, 9],
  [-77, -34, 10],
  // topo norte, já na rampa, e a diagonal de cima por cima do túnel
  [-38, -34, 14],
  // desce pelo fundo; lóbulo leste (à esquerda), com o gancho do outro lado
  [38, 34, 14],
  [77, 34, 10],
  [77, 9, 9],
  [34, 9, 9],
  [34, -9, 9],
  [77, -9, 9],
  [77, -34, 10],
  [38, -34, 14],
];

/**
 * Kartódromo indoor em dois pisos: 618 m de asfalto com 8 m de largura entre paredes
 * de pneus (sem escapatória, como nos kartódromos cobertos), num pavilhão de ~165 × 85 m.
 * A volta é uma figura de 8: a reta da meta corre na diagonal do piso de baixo e passa
 * num túnel de 25 m; do outro lado do pavilhão a pista sobe 4,6 m por uma rampa (~11 %)
 * ao longo da parede oeste e do topo norte, atravessa o pavilhão por cima do túnel no
 * piso de cima e desce pelo fundo. Em cada lóbulo um gancho entra para o meio e volta.
 */
export const KART_INDOOR: TrackDef = {
  id: 'kart-indoor',
  name: 'Kartódromo Indoor',
  discipline: 'kart',
  // kart elétrico (para-choques à volta, 80 km/h, binário desde parado)
  kart: 'electric',
  width: 8,
  defaultSurface: 'asphalt',
  kerbs: 'auto',
  // câmara "palanque": na varanda do bar, a meio da parede norte
  driverStand: [0, -44],
  points: cantos(KART_INDOOR_VERTICES),
  // rampa do piso de cima: sobe em ~70 m até 14 m antes do cruzamento, plana por cima
  // do túnel, desce em ~66 m
  elevation: [
    { at: 0.39659, height: 0 },
    { at: 0.50991, height: 4.6 },
    { at: 0.55524, height: 4.6 },
    { at: 0.66209, height: 0 },
  ],
  venue: {
    indoor: { hall: [-86, -50, 86, 48], height: 13 },
  },
};
