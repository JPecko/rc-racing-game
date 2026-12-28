/**
 * Tipos de piso. Cada piso altera o comportamento dos pneus:
 *  - grip: multiplicador do coeficiente de atrito pico
 *  - stiffness: multiplicador do "B" de Pacejka (pisos soltos = pneu mais progressivo)
 *  - slideRatio: fração do grip que sobra quando o pneu já está a deslizar
 *  - rolling: coeficiente de resistência ao rolamento
 *
 * A ideia é que uma pista seja composta por zonas, cada uma com o seu piso,
 * e que o editor de pistas (futuro) possa misturá-las.
 */
export interface Surface {
  id: SurfaceId;
  name: string;
  grip: number;
  stiffness: number;
  slideRatio: number;
  rolling: number;
  /** quanto pó / partículas o piso levanta (0..1) */
  dust: number;
  color: string;
  dustColor: string;
}

export type SurfaceId = 'clay' | 'looseDirt' | 'carpet' | 'asphalt' | 'grass' | 'kerb';

export const SURFACES: Record<SurfaceId, Surface> = {
  clay: {
    id: 'clay',
    name: 'Terra batida',
    grip: 1.15,
    stiffness: 1.0,
    slideRatio: 0.78,
    rolling: 0.035,
    dust: 0.6,
    color: '#a8724a',
    dustColor: '#c49a74',
  },
  looseDirt: {
    id: 'looseDirt',
    name: 'Terra solta',
    grip: 0.8,
    stiffness: 0.7,
    slideRatio: 0.85,
    rolling: 0.07,
    dust: 1.0,
    color: '#9c7a56',
    dustColor: '#cdb08a',
  },
  carpet: {
    id: 'carpet',
    name: 'Alcatifa',
    grip: 1.55,
    stiffness: 1.25,
    slideRatio: 0.7,
    rolling: 0.02,
    dust: 0,
    color: '#3d4f63',
    dustColor: '#000000',
  },
  asphalt: {
    id: 'asphalt',
    name: 'Asfalto',
    grip: 1.2,
    stiffness: 1.15,
    slideRatio: 0.75,
    rolling: 0.015,
    dust: 0.05,
    color: '#4a4a4f',
    dustColor: '#888888',
  },
  grass: {
    id: 'grass',
    name: 'Relva',
    grip: 0.6,
    stiffness: 0.6,
    slideRatio: 0.85,
    rolling: 0.15,
    dust: 0.2,
    color: '#4f7a3a',
    dustColor: '#6f8f4f',
  },
  /** corretor de plástico com relevo, no interior das curvas: menos grip e trepida */
  kerb: {
    id: 'kerb',
    name: 'Corretor',
    grip: 0.95,
    stiffness: 1.1,
    slideRatio: 0.72,
    rolling: 0.06,
    dust: 0.1,
    color: '#c8352e',
    dustColor: '#b89a80',
  },
};
