import type { TrackDef } from '../track';
import { cantos, type Vertice } from './shapes';

/** polígono do traçado (também serve de modelo no editor de pistas) */
export const PISTA_3_VERTICES: Vertice[] = [
  // reta da meta (para +x), com a meta em frente ao palanque
  [0, 0, 0],
  // T1 e lóbulo direito (T2–T3)
  [38, 0, 7],
  [34, 40, 9],
  [16, 40, 6],
  // o entalhe: gancho à esquerda (T4)
  [2, 22, 5],
  // lóbulo esquerdo (T5–T6), reta do lado esquerdo e T7 para a meta
  [-12, 42, 6],
  [-34, 40, 9],
  [-38, 0, 7],
];

/**
 * Lameiro do Moinho: pista de relva, como as que os clubes cortam num prado,
 * em forma de rim (~79 × 46 m, volta de ~225 m, 4,2 m de largura): o lado de
 * baixo tem um entalhe que entra até ao meio do recinto. Pouca aderência: o
 * carro escorrega, o embalo vale muito e a volta ganha-se a gerir a deriva.
 * Curvas principais à direita, palanque ao lado da reta da meta. Numeração
 * como em `npm run check-track`:
 *
 *  1. Reta da meta comprida (~60 m) → T1, direita de ~85° (raio ~7 m): na
 *     relva trava-se ainda a direito, porque não há grip para travar a curvar
 *  2. Lóbulo direito: direita longa e rápida (T2) e direita mais curta (T3)
 *     que leva para dentro do entalhe — a saída do T2 já é a entrada do T3
 *  3. O entalhe: T4, o único gancho, à esquerda (~100°, raio ~4,5 m), contra
 *     o sentido da pista; ápice em terra batida gasta pelas rodas e terra
 *     solta no exterior da saída — abrir o gás cedo demais atira o carro para
 *     fora
 *  4. Saída do entalhe à direita (T5) e direita larga (T6) a abrir o lóbulo
 *     esquerdo
 *  5. Reta do lado esquerdo (~30 m) → T7, direita de ~85° (raio ~7 m) para a
 *     meta: a velocidade de saída leva-se pela reta da meta inteira
 *
 * Pisos: relva em quase toda a volta. Terra batida só onde a relva já morreu:
 * na grelha de partida e à volta da meta, e no interior do gancho, onde todos
 * travam e rodam no mesmo sítio; terra solta no exterior da saída do gancho,
 * a que as rodas atiram ao acelerar. Sem corretores: numa pista de relva os
 * limites são as barreiras.
 *
 * Pensada para um grip de relva baixo: curvas largas e um só gancho, para
 * que, mesmo a escorregar, a volta tenha ritmo (o piloto de `npm run bot-lap`
 * precisa de `--lat=5 --brake=5`; travar ganha ~8 s a só levantar o pé).
 */
export const PISTA_3: TrackDef = {
  // id novo com o traçado novo: os fantasmas do traçado antigo deixam de servir
  id: 'lameiro-do-moinho-2',
  name: 'Lameiro do Moinho',
  width: 4.2,
  defaultSurface: 'grass',
  driverStand: [0, -7.5],
  zones: [
    // grelha de partida e meta: relva gasta até à terra
    { from: 0.975, to: 0.03, surface: 'clay' },
    // gancho (à esquerda): terra batida no interior, por onde passam todos
    { from: 0.455, to: 0.53, surface: 'clay', latMin: -0.5 },
    // terra solta no exterior da saída do gancho
    { from: 0.49, to: 0.56, surface: 'looseDirt', latMax: -0.5 },
  ],
  points: cantos(PISTA_3_VERTICES),
};
