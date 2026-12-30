import type * as THREE from 'three';
import { tune } from '../kart/tuning';
import { loadGraphicsLevel } from '../fx/settings';

/**
 * Sonda de reflexos do veículo do jogador (a câmara cúbica de render/reflections.ts):
 * parâmetros afináveis e a política por nível de gráficos.
 *
 *  - Só no nível Alto: no Médio e no Baixo o veículo usa o `scene.environment`
 *    global (só o céu), como os outros objetos.
 *  - A captura é radiância HDR linear da cena tal como foi desenhada (o céu do
 *    Sky.js com a sua intensidade e a pista iluminada pelo sol e pelo ambiente),
 *    por isso a intensidade certa é a do ambiente global: segue o
 *    `scene.environmentIntensity` (o que o agente da luz/céu escolher), × um fator
 *    afinável que por omissão é 1. Não há truques de intensidade por material.
 *  - Os fantasmas não usam a sonda (estão noutro sítio da pista: refletiriam o que
 *    está à volta do jogador); ficam com o ambiente global.
 */
export const PROBE = {
  intensity: tune('reflexos · sonda', 'intensidade (× ambiente global)', 1, 0, 2),
  facesPerFrame: tune('reflexos · sonda', 'faces por frame (0 = da qualidade)', 0, 0, 6, 1),
  idleFrames: tune('reflexos · sonda', 'pausa entre ciclos (frames)', 0, 0, 30, 1),
};

/** a sonda só existe no nível de gráficos Alto (o URL ?reflections= continua a forçar) */
export function probeAllowed(): boolean {
  return typeof location === 'undefined' ? false : loadGraphicsLevel() === 'high';
}

/** intensidade do mapa da sonda nos materiais do veículo */
export function probeIntensity(scene: THREE.Scene): number {
  return scene.environmentIntensity * PROBE.intensity.value;
}
