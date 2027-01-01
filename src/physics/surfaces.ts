/**
 * Tipos de piso. Cada piso altera o comportamento dos pneus:
 *  - grip: multiplicador do coeficiente de atrito pico
 *  - stiffness: multiplicador do "B" de Pacejka (pisos soltos = pneu mais progressivo)
 *  - slideRatio: fração do grip que sobra quando o pneu já está a deslizar
 *  - rolling: coeficiente de resistência ao rolamento
 *
 * A ideia é que uma pista seja composta por zonas, cada uma com o seu piso,
 * e que o editor de pistas (futuro) possa misturá-las.
 *
 * Valores para um buggy 1/10 TT com pneus de pinos (medidos com `npm run surface-test`):
 *  - alcatifa: o piso com mais aderência e o mais direto (pneu rígido, ~1,45 g em
 *    curva); quando se solta perde mais grip, por isso pede mãos suaves
 *  - asfalto: muita aderência (~1,2 g), um pouco menos do que a alcatifa porque os
 *    pinos "dançam" no piso duro; o que rola melhor
 *  - terra batida / terra solta: afinadas à mão para a condução no teclado — não mexer
 *  - relva cortada: pouca aderência (~0,6 g) e muita resistência ao rolamento (o carro
 *    abranda bem ao levantar o pé); o pneu não se enterra (resposta quase tão direta
 *    como na terra) e, a deslizar, mantém quase todo o atrito: derrapagens longas mas
 *    apanháveis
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
  /** alcatifa de pista indoor (feltro): sem pó */
  carpet: {
    id: 'carpet',
    name: 'Alcatifa',
    grip: 1.6,
    stiffness: 1.4,
    slideRatio: 0.68,
    rolling: 0.022,
    dust: 0,
    color: '#2d4058',
    dustColor: '#000000',
  },
  /** pouco pó, marcas de borracha escuras */
  asphalt: {
    id: 'asphalt',
    name: 'Asfalto',
    grip: 1.3,
    stiffness: 1.15,
    slideRatio: 0.74,
    rolling: 0.016,
    dust: 0.05,
    color: '#4c4b49',
    dustColor: '#888888',
  },
  /** relva cortada: levanta bocados de relva e terra */
  grass: {
    id: 'grass',
    name: 'Relva',
    grip: 0.62,
    stiffness: 0.95,
    slideRatio: 0.88,
    rolling: 0.11,
    dust: 0.2,
    color: '#5d8f3a',
    // o pó na relva vem da terra por baixo (acastanhado), não da erva
    dustColor: '#9a8466',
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
