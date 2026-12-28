import type { TrackDef } from './track';

/**
 * Pista de exemplo: terra batida, com reta da meta, gancho, chicane,
 * um "S" rápido e uma curva em cotovelo antes da reta.
 */
export const SAMPLE_TRACK: TrackDef = {
  id: 'quinta-do-pó',
  name: 'Quinta do Pó',
  width: 3.2,
  defaultSurface: 'clay',
  driverStand: [12, -9],
  points: [
    [-4, 0],
    [8, 0],
    [20, 0],
    [28, 1.5],
    [32, 6],
    [30, 11],
    [24, 12.5],
    [18, 11.5],
    [13, 13.5],
    [11, 19],
    [15, 24],
    [22, 24.5],
    [29, 23.5],
    [35, 26],
    [37, 32],
    [33, 37],
    [24, 38],
    [14, 38],
    [5, 37],
    [-1, 33],
    [-3, 27],
    [-9, 23],
    [-14, 18],
    [-13, 11],
    [-16, 5],
    [-13, 0.5],
  ],
};
