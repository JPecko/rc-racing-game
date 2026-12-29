import type { TrackDef } from '../track';
import { cantos, type Vertice } from './shapes';

/** polígono do traçado [x, z, raio] (m), pela ordem de corrida; a meta no primeiro */
export const KART_TESTE_VERTICES: Vertice[] = [
  [0, 0, 0],
  // fim da reta da meta → gancho de 180° em dois vértices (T1–T2)
  [170, 0, 13],
  [170, 42, 13],
  // curta reta de volta e curva rápida à direita (T3), em arco largo
  [95, 42, 40],
  [40, 110, 30],
  // médias (T4, T5)
  [110, 170, 22],
  [30, 205, 18],
  // chicane (T6–T7)
  [-25, 175, 12],
  [-55, 200, 12],
  // descida pelo lado esquerdo (T8) e curva para a meta (T9)
  [-110, 170, 28],
  [-100, 40, 30],
  [-55, 0, 25],
];

/**
 * Kartódromo de teste (protótipo do kart, fase 2 do docs/plano-kart.md): asfalto
 * de 9 m com corretores automáticos na borda, escapatória de relva de 6 m e a
 * parede de pneus depois dela. Uma reta de ~200 m para a velocidade máxima, um
 * gancho para travar a fundo e levantar a roda de dentro, uma curva rápida, duas
 * médias e uma chicane. Serve para afinar a física, não é a pista a sério.
 */
export const KART_TESTE: TrackDef = {
  id: 'kart-teste',
  name: 'Kartódromo de teste',
  discipline: 'kart',
  width: 9,
  runoff: { width: 6, surface: 'grass' },
  defaultSurface: 'asphalt',
  kerbs: 'auto',
  driverStand: [60, -22],
  points: cantos(KART_TESTE_VERTICES),
};
