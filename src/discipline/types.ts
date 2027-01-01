import type { Surface, SurfaceId } from '../physics/surfaces';
import type { Vehicle } from '../physics/vehicle';
import type { SpeedLimits } from '../track/racingLine';
import type { KartParams } from '../physics/kart';

/**
 * Uma disciplina (RC 1/10, kart 125 cc…): tudo o que depende do tamanho e do
 * tipo do veículo. O mundo está sempre em metros reais; o que muda são as
 * medidas relativas ao veículo (câmara, pó, barreiras, corretores) e as regras
 * das pistas. Não há um fator de escala único: cada valor é dado à mão.
 *
 * A disciplina chega a cada módulo pela pista (`Track.disc`, a partir de
 * `TrackDef.discipline`), não por estado global.
 */
export type DisciplineId = 'rc' | 'kart';

export interface TrackScale {
  /** m entre amostras do eixo */
  sampleSpacing: number;
  /** m de cada lado na medida da curvatura (corretores, raios do check-track) */
  curvatureWindow: number;
  /** m de largura dos corretores, da borda para dentro */
  kerbWidth: number;
  /** m de altura do topo dos corretores (perfil em kerbProfile.ts) */
  kerbHeight: number;
  /** raio (m) abaixo do qual a geração automática põe corretor no interior */
  kerbAutoRadius: number;
  /** m que o corretor automático se estende antes e depois da curva */
  kerbExtend: number;
  /** amostras de cada lado da procura do ponto mais próximo com índice conhecido */
  queryWindow: number;
  /** m de diferença de altura mínima num cruzamento ponte/túnel */
  crossingClearance: number;
  /** m além da largura abaixo dos quais dois troços contam como sobrepostos */
  overlapMargin: number;
  /** m de túnel do troço de baixo, centrado no cruzamento */
  tunnelLength: number;
  /** m, raio do tubo da barreira (desenho) */
  barrierRadius: number;
}

export interface BarrierParams {
  restitutionSoft: number;
  restitutionHard: number;
  /** velocidade de impacto (m/s) a partir da qual a restituição é a de impacto forte */
  restitutionSpeed: number;
  /** abaixo desta velocidade de aproximação (m/s) não há ressalto */
  restingSpeed: number;
  friction: number;
  wheelFriction: number;
  /** 1/s */
  contactDrag: number;
  softYawFactor: number;
  softSpeed: number;
  hardSpeed: number;
  /** m de folga do contacto */
  slop: number;
}

export interface ChaseCamera {
  /** m atrás do veículo, + por m/s */
  dist: number;
  distPerSpeed: number;
  /** m de altura, + por m/s */
  height: number;
  heightPerSpeed: number;
  /** m à frente do veículo para onde olha, e a que altura */
  ahead: number;
  lookY: number;
  fov: number;
}

/** câmara de bordo (capacete do piloto), no referencial do veículo */
export interface OnboardCamera {
  /** m: posição do olho (x = frente, y = altura, z = para a direita) */
  x: number;
  y: number;
  z: number;
  /** m à frente do olho para onde olha, e a que altura (abaixo do olho: vê o volante e o nariz) */
  ahead: number;
  lookY: number;
  fov: number;
  /** fração do ângulo da direção com que a cabeça olha para dentro da curva */
  headYaw: number;
}

/** câmara do palanque ("TV"): fixa, só roda e faz zoom pela distância d (fov = gain/(d + offset)) */
export interface StandCamera {
  height: number;
  zoomGain: number;
  zoomOffset: number;
  fovMin: number;
  fovMax: number;
  /** m acima do chão para onde aponta (no veículo) */
  lookY: number;
}

export interface CameraScale {
  chase: ChaseCamera;
  /** câmara de bordo (só as disciplinas com piloto à vista; sem ela não entra no ciclo) */
  onboard?: OnboardCamera;
  stand: StandCamera;
  /** vista de cima: altura e recuo (m) */
  topHeight: number;
  topBack: number;
  near: number;
  far: number;
}

export interface FeelScale {
  /** m além da barreira a partir dos quais o veículo é reposto na pista */
  resetBeyond: number;
  /** salto visual nos toques: impacto mínimo (m/s), ganho e velocidade máxima (m/s) */
  hopFrom: number;
  hopGain: number;
  hopMax: number;
  /** pó: emissões por segundo e por roda, e a intensidade pelo deslize e pela velocidade */
  dustRate: number;
  dustSlipFrom: number;
  dustSlipGain: number;
  dustSpeedGain: number;
  /** marcas de pneu: largura e comprimento de segmento (m) */
  skidWidth: number;
  skidSegment: number;
}

/** voz do motor: brushless do RC ou 2 tempos do kart (modelo e síntese diferentes) */
export type EngineVoice = 'electric' | 'twoStroke';

/** efeitos e render à escala do veículo (pó, marcas, sombras, reflexos, vegetação, poças) */
export interface FxScale {
  /** pó: multiplicador do tamanho, do espalhamento, da velocidade e do crescimento das partículas */
  dustSize: number;
  /** marcas: largura do pneu da frente (m; a de trás é `feel.skidWidth`) */
  skidWidthFront: number;
  /** m entre duas posições da roda acima dos quais a marca é cortada (salto, reposição) */
  skidBreak: number;
  /** m, meia largura do mapa de sombras centrado no veículo */
  shadowHalf: number;
  /** sombras em cascata: até onde (m) e a partir de onde se divide (m) */
  csmFar: number;
  csmSplitFrom: number;
  /** reflexos dinâmicos: altura da captura, planos de recorte e avanço máximo (m) */
  reflectionHeight: number;
  reflectionNear: number;
  reflectionFar: number;
  reflectionMaxLead: number;
  /** m: distâncias de troca do nível de detalhe das árvores */
  vegetationLod: readonly [number, number];
  /** poças com ondulação nos troços de terra/relva */
  puddles: boolean;
  /** adaptação do olho à luz (exposição automática lenta; post/eyeAdaptation.ts) */
  eyeAdaptation: boolean;
  /** m, saída do escape no referencial do veículo (x frente, y cima, z direita): ar quente; null = elétrico */
  exhaust: readonly [number, number, number] | null;
}

export interface AudioScale {
  voice: EngineVoice;
  /** fator da frequência do zumbido elétrico (1 = brushless do RC; motor grande de kart: mais grave) */
  motorPitch?: number;
  /** toques na barreira soam a parede de pneus (kart), não ao baque do chassis do RC */
  tyreWall?: boolean;
  /** m por risca do corretor (o "trrr" do som) */
  kerbStripe: number;
  /** m até onde o som do veículo não se atenua com a distância da câmara */
  near: number;
  /** m por oitava (mais ou menos) do filtro de distância */
  distFalloff: number;
  /** impacto: velocidade (m/s) a partir da qual soa e intervalo até ao máximo */
  impactFrom: number;
  impactRange: number;
}

/** regras do check-track e do editor (ver validate.ts para o significado de cada uma) */
export interface TrackRules {
  widthRange: readonly [number, number];
  lengthRange: readonly [number, number];
  maxArea: number;
  maxSide: number;
  tightMargin: number;
  sectionGap: number;
  sectionAlong: number;
  standClearance: number;
  cornerRadius: number;
  startClear: number;
  startMaxCurvature: number;
  startMaxTurnDeg: number;
  startGridStraight: number;
  hairpinTurnDeg: number;
  hairpinMaxRadius: number;
  longStraight: number;
  fastCornerDeg: number;
  cornerChainGap: number;
  lowBrakingFraction: number;
  brakingDecel: number;
  /** a disciplina admite cruzamentos em dois níveis (ponte/túnel) */
  crossings: boolean;
  /** perfil de velocidade do bot (lat e travagem em m/s²) */
  speedLimits(latAccel?: number, brakeDecel?: number): SpeedLimits;
}

export interface EditorScale {
  maxRadius: number;
  defaultRadius: number;
  startMargin: number;
}

export interface Discipline {
  id: DisciplineId;
  label: string;
  /** pisos com o grip para os pneus desta disciplina (os ids são os mesmos) */
  surfaces: Record<SurfaceId, Surface>;
  createVehicle(): Vehicle;
  track: TrackScale;
  barrier: BarrierParams;
  camera: CameraScale;
  feel: FeelScale;
  fx: FxScale;
  audio: AudioScale;
  rules: TrackRules;
  editor: EditorScale;
  /** m antes da meta onde fica a grelha de partida */
  gridBack: number;
  /** kart: os parâmetros do veículo (física e malha); as variantes (elétrico) trocam-nos */
  kart?: KartParams;
}
