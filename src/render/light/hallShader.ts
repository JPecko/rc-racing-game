import * as THREE from 'three';
import { addGlobalUniforms } from './shadowUniforms';

/**
 * Código partilhado pelos shaders de todos os materiais iluminados para a luz dos
 * pavilhões (hallLight.ts), instalado de uma vez no `ShaderChunk` como o AO e as
 * cascatas (sem mexer em materiais).
 *
 * `HL.info` (vec4 ×4), escrito pela LightRig em cada frame:
 *  [0] x: escala dos emissivos (ecrãs, painéis, LEDs afinados para a exposição de dia;
 *      com a câmara mais aberta de um pavilhão ficariam estourados — 0 conta como 1)
 */
export const HL = {
  info: new Float32Array(16),
};

let installed = false;

/** chamar antes de compilar qualquer material (construtor da LightRig) */
export function installHallShader(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  chunks.lights_fragment_begin = /* glsl */ `
	{
		float hlEmit = hlInfo[ 0 ].x;
		totalEmissiveRadiance *= hlEmit > 0.0 ? hlEmit : 1.0;
	}
` + chunks.lights_fragment_begin;
  chunks.lights_pars_begin = /* glsl */ `
uniform vec4 hlInfo[ 4 ];
` + chunks.lights_pars_begin;
  HL.info[0] = 1;
  addGlobalUniforms({ hlInfo: { value: HL.info } });
}
