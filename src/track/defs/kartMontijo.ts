import type { TrackDef } from '../track';
import { cantos, type Vertice } from './shapes';

/**
 * Kartódromo do Montijo (Estrada Vaza Borracha, Alto Estanqueiro), pista Racing:
 * parte coberta num pavilhão de ~100 × 101 m e parte ao ar livre à volta da fachada
 * leste. Coordenadas em metros, x para leste e z para sul, à volta de 38.6894 N,
 * 8.9410 W (a mesma projeção do OSM em docs/plano-montijo.md).
 *
 * O pavilhão está rodado ~15°. A parte coberta desenha-se nos eixos dele, com
 * `pav(u, v, raio)`: u para leste a partir da parede oeste e v para sul a partir da
 * parede norte. A forma segue o mapa oficial "Pista Racing indoor/outdoor" (o do tempo
 * das fotos de 2022), que desenha o pavilhão rodado 90° e sem escala. Ao rodá-lo, as
 * duas ligações ao exterior caem nas duas portas reais da parede sul. A largura do
 * pavilhão dá a escala norte–sul. De leste para oeste os troços estão espaçados como
 * numa pista coberta: 7 m de asfalto, margem e barreira entre eles.
 */
const PAV_O: [number, number] = [-22, -8]; // canto noroeste (OSM, way 1154888322)
const PAV_L = Math.hypot(97, -26);
const PAV_E: [number, number] = [97 / PAV_L, -26 / PAV_L]; // ao longo da parede norte

/** ponto nos eixos do pavilhão (u leste, v sul) → mundo */
export function pav(u: number, v: number): [number, number] {
  return [+(PAV_O[0] + u * PAV_E[0] - v * PAV_E[1]).toFixed(2), +(PAV_O[1] + u * PAV_E[1] + v * PAV_E[0]).toFixed(2)];
}
const p = (u: number, v: number, r: number): Vertice => [...pav(u, v), r];

/** planta do pavilhão (eixos u/v): 100 m de leste a oeste, 101 m de norte a sul */
export const MONTIJO_HALL = { w: 100, d: 101 };

/**
 * Polígono do traçado [x, z, raio] (m), pela ordem de corrida; a meta no primeiro.
 * Sentido: para leste na reta da meta, junto à parede norte (com as boxes do lado de
 * fora, encostadas à parede).
 */
export const KART_MONTIJO_VERTICES: Vertice[] = [
  // reta da meta (u 6–66, v 12,5): a meta a u = 40 (no mapa, ~42), com a grelha atrás
  p(40, 12.5, 0),
  // fim da reta: para sul, ao longo do lado leste (o lado da pista Kids)
  p(66, 12.5, 6),
  // para oeste; gancho à esquerda ao fundo (pilar a meio) e volta para leste
  p(66, 75, 6),
  p(17.5, 75, 5.3),
  p(17.5, 85.65, 5.3),
  // para sul até à porta de saída (a leste, a 9 m da de entrada)
  p(73.3, 85.65, 6),
  // ---- exterior (ajustado ao OSM 1582726914, desvio médio 0,17 m) ----
  // sai do pavilhão, vira para leste e segue para norte na reta junto à fachada
  [77.73, 77.48, 9.59],
  [107.44, 68.12, 5],
  // gancho norte
  [85.07, -22.82, 5],
  [97.68, -25.39, 6.59],
  // reta de fora, para sul (com a fila de pneus a meio), curva larga a sudeste
  [119.53, 55.33, 39.04],
  [114.74, 74.48, 20.44],
  // laço à volta da ilha a sul do pavilhão e volta a entrar pela porta oeste
  [80, 96.02, 5],
  [64.79, 95.23, 6.2],
  // ---- outra vez dentro ----
  // entra para norte e vira logo para oeste, ao longo da parede sul
  p(64, 95.5, 5.6),
  // para norte junto à parede oeste, depois para leste
  p(6.5, 95.5, 6),
  p(6.5, 62, 6),
  // para norte: entra no "caracol"
  p(54, 62, 6),
  p(54, 24, 6),
  // caracol: oeste, sul, leste, gancho à direita à volta do pilar e de novo para oeste
  p(20, 24, 6),
  p(20, 38, 5.3),
  p(43, 38, 5.3),
  p(43, 48.65, 5.3),
  // para norte junto à parede oeste e para a reta da meta
  p(6.5, 48.65, 6),
  p(6.5, 12.5, 6),
];

/**
 * Kartódromo do Montijo: ~858 m e 7 m de largura constante. Inaugurado em 2017, com
 * 870 m e 7 m nesse ano (paraeles.pt). O interior é sinuoso, com troços paralelos a
 * ~10 m uns dos outros, separados por barreiras baixas. A única parte rápida é fora:
 * duas retas de ~85 m junto à fachada leste, com um gancho a norte.
 *
 * Fase 1 (docs/plano-montijo.md): só o traçado. O pavilhão, as margens pintadas, as
 * barreiras e o kart de aluguer vêm nas fases seguintes.
 */
export const KART_MONTIJO: TrackDef = {
  id: 'kart-montijo',
  name: 'Kartódromo do Montijo',
  discipline: 'kart',
  // kart elétrico de aluguer, à imagem dos Sodi da pista (os outros escolhem-se no campo "Kart")
  kart: 'rental',
  width: 7,
  // margem de asfalto entre a linha branca e a barreira
  // margens de asfalto até à barreira (fotos de 2022): dentro ~1–1,2 m pintado de ciano; fora
  // mais largas, com corretores pintados (blocos vermelhos e brancos). A pista sai pela
  // porta leste a 0,241 da volta e volta a entrar pela porta oeste a 0,604.
  runoff: {
    width: 1.2,
    surface: 'asphalt',
    paint: 'cyan',
    spans: [{ from: 0.247, to: 0.598, width: 2.2, paint: 'apron' }],
  },
  // numa pista coberta os troços passam a ~10 m de eixo a eixo: só margem e barreira
  // entre eles (nas portas, a 9 m)
  sectionGap: 2,
  defaultSurface: 'asphalt',
  kerbs: 'auto',
  // câmara "palanque": no mezanino das boxes, junto à parede norte
  driverStand: pav(40, 1),
  points: cantos(KART_MONTIJO_VERTICES),
  venue: {
    // recinto (OSM 1154888322, sports_centre "Kartódromo Montijo")
    boundary: [[127.3, -36.4], [123.8, -47.9], [121.6, -55.4], [-31.8, -12.6], [14.6, 132.4], [124.2, 102.7], [130.2, 49.3], [130.4, 47.3], [140.2, -28.5], [135.5, -29.7], [132.6, -31.3]],
    paved: [
      // parque de estacionamento a nordeste (OSM 1582708032)
      { kind: 'parking', color: '#6a6a68', pts: [[102.7, -41.9], [123.2, 48.5], [130.2, 49.3], [130.4, 47.3], [140.2, -28.5], [135.5, -29.7], [132.6, -31.3], [127.3, -36.4], [123.8, -47.9]] },
    ],
    // sem bancada: fica pequena, no parque, virada para a reta de fora
    grandstand: { at: [132, 10], length: 12, facing: [110, 10] },
    paddock: { at: [120, -30], w: 14, d: 10, rot: 0, tents: 0 },
    // terra batida, gravilha e betão à volta (satélite)
    ground: { base: '#a89f8a', runoff: '#8a857a' },
    // pavilhão (OSM 1154888322), ~100 × 101 m, rodado ~15°: a pista entra e sai pelas duas
    // portas da parede sul
    hall: { at: PAV_O, dir: PAV_E, w: MONTIJO_HALL.w, d: MONTIJO_HALL.d, height: 8 },
    // dentro, blocos de PVC (hallPartial/tyreBarrier); fora, pneus vermelhos e brancos com tela
    barriers: { tyres: 'redWhite', belt: 'all' },
    // armazéns e pavilhões industriais à volta (OSM): o pano de fundo das fotos
    buildings: [
      { pts: [[207.8, 115.5],[222.7, 172.4],[260.0, 162.7],[245.1, 105.9]], height: 8, kind: 'shed', roof: '#9aa0a4', wall: '#c9c6bd' }, // OSM 1248793535
      { pts: [[271.0, 131.9],[277.7, 156.7],[305.6, 149.3],[301.3, 134.9],[296.0, 136.6],[293.2, 126.5],[285.5, 128.5]], height: 6, kind: 'shed', roof: '#9aa0a4', wall: '#c9c6bd' }, // OSM 1298891460
      { pts: [[246.8, -68.2],[296.5, 49.5],[259.1, 66.9],[254.8, 56.7],[234.7, 64.6],[215.1, 18.3],[235.3, 10.2],[230.6, 1.2],[250.5, -6.6],[226.4, -60.0]], height: 9, kind: 'shed', roof: '#9aa0a4', wall: '#c9c6bd' }, // OSM 1408576769
      { pts: [[71.0, -71.7],[100.2, -81.4],[97.7, -88.4],[91.1, -86.5],[77.2, -126.2],[53.9, -118.0]], height: 7, kind: 'shed', roof: '#9aa0a4', wall: '#c9c6bd' }, // OSM 1408576770
      { pts: [[48.8, -131.9],[66.1, -137.4],[62.7, -147.6],[55.9, -145.5],[47.2, -168.9],[36.4, -165.7]], height: 6, kind: 'shed', roof: '#9aa0a4', wall: '#c9c6bd' }, // OSM 1408576771
      { pts: [[21.6, -48.3],[22.5, -46.1],[10.2, -42.4],[8.1, -44.5],[6.4, -50.9],[-2.5, -57.6],[-10.3, -81.8],[-12.6, -89.2],[6.0, -95.4]], height: 7, kind: 'shed', roof: '#9aa0a4', wall: '#c9c6bd' }, // OSM 1575546540
      { pts: [[6.0, -95.4],[5.0, -97.9],[2.9, -104.0],[-16.0, -98.4],[-12.6, -89.2]], height: 4, kind: 'shed', roof: '#9aa0a4', wall: '#c9c6bd' }, // OSM 1575546541
      { pts: [[-16.0, -98.4],[-22.2, -96.9],[-24.5, -96.3],[-19.5, -78.6],[-10.3, -81.8],[-12.6, -89.2]], height: 4, kind: 'shed', roof: '#9aa0a4', wall: '#c9c6bd' }, // OSM 1575546542
    ],
  },
};

/**
 * Variante só interior: a saída liga à entrada por um laço na faixa leste do pavilhão (onde
 * fica a pista Kids), em vez de ir lá fora. Como nos dias de chuva ou nas corridas da noite
 * (em 2025, ~53 s por volta no interior).
 */
const i0 = KART_MONTIJO_VERTICES.findIndex((v) => v[0] === p(17.5, 85.65, 0)[0] && v[1] === p(17.5, 85.65, 0)[1]);
const i1 = KART_MONTIJO_VERTICES.findIndex((v) => v[0] === p(6.5, 95.5, 0)[0] && v[1] === p(6.5, 95.5, 0)[1]);
export const KART_MONTIJO_INTERIOR_VERTICES: Vertice[] = [
  ...KART_MONTIJO_VERTICES.slice(0, i0 + 1),
  // para leste até à faixa leste, para norte, para leste, gancho para sul junto à parede leste
  p(83.5, 85.65, 5.3),
  p(83.5, 72, 5.3),
  p(94.5, 72, 5.3),
  // e para oeste ao longo da parede sul (por dentro das portas)
  p(94.5, 95.5, 5.3),
  ...KART_MONTIJO_VERTICES.slice(i1),
];

export const KART_MONTIJO_INTERIOR: TrackDef = {
  ...KART_MONTIJO,
  id: 'kart-montijo-interior',
  name: 'Kartódromo do Montijo (só interior)',
  points: cantos(KART_MONTIJO_INTERIOR_VERTICES),
  runoff: { width: 1.2, surface: 'asphalt', paint: 'cyan' },
};
