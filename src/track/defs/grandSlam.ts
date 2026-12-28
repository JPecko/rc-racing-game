import type { TrackDef } from '../track';

/**
 * RASCUNHO: oval provisório, só para o menu e os testes funcionarem enquanto
 * a pista não é desenhada. Grand Slam: todos os pisos, pelo menos o dobro do tamanho, com ponte e túnel.
 */
export const GRAND_SLAM: TrackDef = {
  id: 'grand-slam',
  name: 'Grand Slam (rascunho)',
  width: 3.2,
  defaultSurface: 'clay',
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
