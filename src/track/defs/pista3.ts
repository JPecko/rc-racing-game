import type { TrackDef } from '../track';

/**
 * RASCUNHO: oval provisório, só para o menu e os testes funcionarem enquanto
 * a pista não é desenhada. Pista 3: relva.
 */
export const PISTA_3: TrackDef = {
  id: 'pista-3',
  name: 'Pista 3 (rascunho)',
  width: 3.2,
  defaultSurface: 'grass',
  driverStand: [0, -6],
  kerbs: 'auto',
  points: [
    [-12, 0],
    [0, 0],
    [12, 0],
    [19, 3],
    [21, 10],
    [19, 17],
    [12, 20],
    [0, 20],
    [-12, 20],
    [-19, 17],
    [-21, 10],
    [-19, 3],
  ],
};
