import type { TrackDef } from '../track';

/**
 * RASCUNHO: oval provisório, só para o menu e os testes funcionarem enquanto
 * a pista não é desenhada. Pista 2: asfalto, com alguma parte em alcatifa.
 */
export const PISTA_2: TrackDef = {
  id: 'pista-2',
  name: 'Pista 2 (rascunho)',
  width: 3.2,
  defaultSurface: 'asphalt',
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
