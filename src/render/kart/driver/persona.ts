import { mulberry32 } from '../../textures';

/**
 * Variações de cada piloto, derivadas da semente (`variant`, 0..1) e da cor:
 * postura, maneira de agarrar o volante, como antecipa as curvas com a cabeça
 * e pequenos tiques. Deterministas: a mesma semente dá sempre o mesmo piloto.
 */
export interface Persona {
  /** escala dos segmentos (braços e pernas), ~0,97..1,03 */
  scale: number;
  /** inclinação das costas (rad, a partir da vertical) */
  recline: number;
  /** mãos no aro: 0 = "9 e 3", até ~0,4 rad = "10 e 2" */
  gripAngle: number;
  /** rotação da mão à volta do aro (rad): ~2 = costas da mão para fora e para o piloto, pulso quase direito com o antebraço */
  handRoll: number;
  /** cotovelos para fora (0 = colados ao corpo, 1 = abertos) */
  elbowOut: number;
  /** joelhos abertos */
  kneeOut: number;
  /** pés virados para fora (rad) */
  toeOut: number;
  /** quanto a cabeça segue a curva que aí vem (× lookAhead) e com quanta antecedência (s) */
  headLead: number;
  leadTime: number;
  /** rapidez da cabeça (rad/s da mola) */
  headSpeed: number;
  /** ganho da inclinação da cabeça contra a força lateral */
  headRollGain: number;
  /** cabeça ligeiramente de lado (tique, rad) */
  headTilt: number;
  /** "rigidez" do tronco: frequência própria (rad/s) e amortecimento */
  torsoFreq: number;
  torsoDamp: number;
  /** quanto o tronco balança com a força lateral */
  sway: number;
  /** s entre olhadelas por cima do ombro (parado / em reta) */
  glanceEvery: number;
  /** s entre esticões dos dedos */
  fingerEvery: number;
  /** viseira: 0 fumada, 1 espelhada azul, 2 espelhada dourada */
  visor: number;
  /** desenho do capacete (0..1) */
  design: number;
  /** cor de destaque das luvas/botas/colar */
  accent: string;
  /** semente para o ruído e os tiques */
  seed: number;
}

const ACCENTS = ['#e8e8e6', '#d42a22', '#1f63c9', '#f0b419', '#2fa24a'];

export function makePersona(variant: number, color: string): Persona {
  let h = Math.floor(variant * 4294967296) >>> 0;
  for (let i = 0; i < color.length; i++) h = Math.imul(h ^ color.charCodeAt(i), 16777619) >>> 0;
  const rnd = mulberry32(h);
  const r = (a: number, b: number) => a + (b - a) * rnd();
  return {
    scale: r(0.97, 1.03),
    recline: r(0.33, 0.39),
    // pega dos profissionais: "9h15" (polegares por cima dos braços do volante); o rnd() extra mantém a sequência das outras variações
    gripAngle: rnd() < 0.6 ? r(0, 0.1) : r(0.06, 0.16),
    handRoll: r(1.78, 2.05),
    elbowOut: r(0.35, 0.85),
    kneeOut: r(0.45, 0.8),
    toeOut: r(0.05, 0.2),
    headLead: r(0.32, 0.55),
    leadTime: r(0.05, 0.3),
    headSpeed: r(4.2, 6.2),
    headRollGain: r(0.8, 1.2),
    headTilt: r(-0.03, 0.03),
    torsoFreq: r(7, 10.5),
    torsoDamp: r(0.45, 0.7),
    sway: r(0.8, 1.25),
    glanceEvery: r(6, 13),
    fingerEvery: r(3, 8),
    visor: rnd() < 0.6 ? 0 : rnd() < 0.5 ? 1 : 2,
    design: rnd(),
    accent: ACCENTS[Math.floor(rnd() * ACCENTS.length)],
    seed: h,
  };
}
