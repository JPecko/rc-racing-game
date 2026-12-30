import type * as THREE from 'three';
import type { Pass } from 'three/addons/postprocessing/Pass.js';
import type { Track } from '../../track/track';

/** o que um efeito de pós-processamento recebe ao ser criado (fixo durante o jogo) */
export interface PostContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** profundidade da cena deste frame (do render principal, antes dos efeitos) */
  depthTexture: THREE.DepthTexture;
  /** direção unitária para o sol (mundo) */
  sunDir: THREE.Vector3;
  /** raiz da malha do carro do jogador (fica nítido na desfocagem de movimento) */
  playerCar: THREE.Object3D;
}

/** estado de cada frame que os efeitos podem usar */
export interface PostFrame {
  dt: number;
  /** pista atual (pisos, distâncias) */
  track: Track;
  /** carro do jogador: posição e velocidade no plano (m, m/s) */
  car: { x: number; y: number; z: number; vx: number; vz: number; speed: number };
  /** câmara de bordo ligada (luz do cockpit) */
  onboard: boolean;
  /** adaptação do olho à luz (disciplina: `fx.eyeAdaptation`) */
  adapt: boolean;
  /**
   * escape quente do veículo do jogador (kart): saída (mundo), direção da pluma
   * (unitária, para onde o ar quente vai) e força 0..1; força 0 = sem escape (RC)
   */
  exhaust: { x: number; y: number; z: number; dx: number; dy: number; dz: number; strength: number };
}

/**
 * Um efeito de ecrã. O pipeline põe os passes por esta ordem: ar quente,
 * raios de sol, desfocagem de movimento, e por fim a saída (tone mapping e
 * sRGB). Cada passe lê o resultado do anterior (`readBuffer`) como de costume
 * no EffectComposer; a cena chega em linear (HDR, sem tone mapping).
 */
export interface PostEffect {
  readonly pass: Pass;
  /** antes de cada frame */
  update(frame: PostFrame): void;
  /** tamanho em píxeis reais (já com o devicePixelRatio) */
  setSize(width: number, height: number): void;
  /** nova pista carregada */
  setTrack?(track: Track): void;
  dispose(): void;
}
