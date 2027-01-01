import type { TrackDef } from '../track';
import { cantos, type Vertice } from './shapes';

/**
 * Polígono do traçado [x, z, raio] (m), pela ordem de corrida; a meta no primeiro.
 * Tudo cabe dentro da frente das bancadas (±63 × ±46 m): o relvado e a pista de
 * atletismo à volta, como nas corridas de campeões montadas em estádios.
 */
export const KART_LUZ_VERTICES: Vertice[] = [
  [0, -35, 0],
  // reta da meta ao longo da bancada central, gancho largo para o topo (T1–T2)
  [53, -35, 11],
  [53, 35, 11],
  // o "alfinete" que entra pelo meio-campo (T3–T6)
  [25, 35, 9],
  [25, -5, 9],
  [7, -5, 9],
  [7, 35, 9],
  // reta ao longo da bancada do lado de lá, curva para o topo (T7)
  [-53, 35, 11],
  // chicane rápida junto ao topo (T8–T9) e curva para a meta (T10)
  [-53, 12, 10],
  [-44, 0, 10],
  [-53, -12, 10],
  [-53, -35, 11],
];

/**
 * Estádio da Luz (Lisboa): pista de kart montada no relvado, como nas corridas em
 * estádios. ~400 m de asfalto com 8 m de largura, 3 m de relva até à parede de
 * pneus, reta da meta de ~70 m ao longo da bancada principal, um alfinete que entra
 * pelo meio-campo e uma chicane rápida. À volta o anel contínuo de três bandas de
 * bancadas vermelhas, a cobertura e os quatro arcos de aço (render/facility/stadium.ts).
 */
export const KART_LUZ: TrackDef = {
  id: 'kart-luz',
  name: 'Estádio da Luz',
  discipline: 'kart',
  width: 8,
  runoff: { width: 3, surface: 'grass' },
  defaultSurface: 'asphalt',
  kerbs: 'auto',
  // câmara "palanque": na 2.ª fila da bancada principal, depois da meta (o pórtico não a tapa)
  driverStand: [14, -47.2],
  points: cantos(KART_LUZ_VERTICES),
  venue: {
    paddock: { at: [16, 12], w: 8, d: 6, rot: 0, tents: 0 },
    ground: { base: '#3f7d2c', runoff: '#3f7d2c' },
    stadium: {
      at: [0, 0],
      halfX: 63,
      halfZ: 46,
      corner: 18,
      pitch: { halfX: 52.5, halfZ: 34 },
      seats: '#c3161c',
      name: 'ESTÁDIO DA LUZ',
    },
  },
};
