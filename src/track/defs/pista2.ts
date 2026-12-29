import type { TrackDef } from '../track';
import { cantos, type Vertice } from './shapes';

/** polígono do traçado (também serve de modelo no editor de pistas) */
export const PISTA_2_VERTICES: Vertice[] = [
  // reta da meta, para +x
  [16, 0, 0],
  // T1: gancho à direita na ponta do braço comprido
  [58, 0, 4],
  [58, 8, 4],
  // "bus stop" a meio da reta de volta
  [42, 8, 3],
  [39, 12, 3],
  [33, 12, 3],
  [30, 8, 3],
  // ângulo à esquerda para o braço curto
  [8, 8, 4],
  // pavilhão: "S" em alcatifa
  [8, 20, 3],
  [12, 25, 3],
  [12, 29, 3],
  [8, 34, 3],
  // gancho à direita na ponta do braço curto
  [8, 46, 4],
  [0, 46, 4],
  // reta de fora e último ângulo para a meta
  [0, 0, 5],
];

/**
 * Circuito do Pavilhão: pista de clube 1/10 de estrada em forma de L
 * (~61 × 49 m, volta de ~203 m, 3,4 m de largura), com o palanque no
 * cotovelo do L, de onde se vê a pista toda. Cada braço do L são duas retas
 * paralelas unidas por um gancho; as retas compridas acabam todas em
 * travagens fortes, e quem não trava bate de frente na barreira do gancho
 * (numeração como em `npm run check-track`):
 *
 *  1. Reta da meta, a mais comprida (~40 m) → travagem forte para o gancho à
 *     direita na ponta do braço comprido (T1)
 *  2. Reta de volta com um "bus stop" a meio (T2–T5): esquerda-direita-
 *     direita-esquerda, apertado, entre os corretores
 *  3. Ângulo à esquerda para o braço curto (T6): a travagem começa no
 *     asfalto e acaba já na alcatifa do pavilhão, que agarra muito mais
 *  4. "S" rápido em alcatifa (T7–T10) e gancho à direita na ponta do braço
 *     curto (T11), também em alcatifa: dá para travar tarde
 *  5. Reta de fora (~38 m), de volta ao asfalto → último ângulo à direita
 *     (T12) para a reta da meta: sair bem daqui vale a reta inteira
 *
 * Corretores automáticos no interior das curvas apertadas. Ganchos de raio 4,
 * com os braços a 8 m (eixo a eixo): num gancho mais largo, o carro que chega
 * depressa demais encosta à barreira de fora e dá a volta "a raspar" quase
 * sem perder tempo; assim bater custa caro (ver `npm run keyboard-lap`).
 * Traçado como polígono de cantos arredondados (vértice e raio, `cantos`).
 */
export const PISTA_2: TrackDef = {
  // id novo com o traçado novo: os fantasmas do traçado antigo deixam de servir
  id: 'circuito-do-pavilhao-2',
  name: 'Circuito do Pavilhão',
  width: 3.4,
  defaultSurface: 'asphalt',
  driverStand: [36, 26],
  kerbs: 'auto',
  zones: [
    // o pavilhão: alcatifa no braço curto, do fim da travagem do T6 à saída do gancho T11
    { from: 0.455, to: 0.735, surface: 'carpet' },
  ],
  points: cantos(PISTA_2_VERTICES),
};
