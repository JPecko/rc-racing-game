import * as THREE from 'three';

/**
 * Tone mapping fílmico: AgX (Troy Sobotka / Blender, na versão da Filament que
 * o three traz) com um "look" fotográfico suave — um pouco mais de contraste e
 * de saturação do que o AgX de base (que fica lavado), muito menos do que o
 * ACES do three (que satura e desvia os tons: vermelhos para laranja, céu
 * para ciano, e esmaga os pretos). O AgX comprime as altas luzes para o branco
 * de forma natural (como a película/o sensor), sem bloom.
 *
 * É o `CustomToneMapping` do three, por isso vale nos dois caminhos: no render
 * direto (cada material faz o tone mapping) e no OutputPass do pipeline.
 * O look fica em constantes (o three não tem uniforms globais para isto); a
 * exposição é o `toneMappingExposure` de sempre.
 *
 * `?tonemap=aces|agx|neutral` troca a curva para comparar.
 */
export interface ToneLook {
  /** expoente do look (> 1 = mais contraste à volta do cinzento médio) */
  power: number;
  /** saturação do look (1 = a do AgX) */
  saturation: number;
}

export const DEFAULT_LOOK: ToneLook = { power: 1.1, saturation: 1.2 };

const f = (v: number) => v.toFixed(5);

let installed: THREE.ToneMapping | null = null;

export function installToneMapping(look: ToneLook = DEFAULT_LOOK): THREE.ToneMapping {
  if (installed != null) return installed;
  installed = pickToneMapping(look);
  return installed;
}

function pickToneMapping(look: ToneLook): THREE.ToneMapping {
  const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('tonemap');
  if (q === 'aces') return THREE.ACESFilmicToneMapping;
  if (q === 'agx') return THREE.AgXToneMapping;
  if (q === 'neutral') return THREE.NeutralToneMapping;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const before = chunks.tonemapping_pars_fragment;
  const custom = /* glsl */ `
vec3 CustomToneMapping( vec3 color ) {
	const mat3 AgXInsetMatrix = mat3(
		vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ),
		vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ),
		vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 )
	);
	const mat3 AgXOutsetMatrix = mat3(
		vec3( 1.1271005818144368, - 0.1413297634984383, - 0.14132976349843826 ),
		vec3( - 0.11060664309660323, 1.157823702216272, - 0.11060664309660294 ),
		vec3( - 0.016493938717834573, - 0.016493938717834257, 1.2519364065950405 )
	);
	const float AgxMinEv = - 12.47393;
	const float AgxMaxEv = 4.026069;
	color *= toneMappingExposure;
	color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
	color = AgXInsetMatrix * color;
	color = max( color, 1e-10 );
	color = log2( color );
	color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv );
	color = clamp( color, 0.0, 1.0 );
	color = agxDefaultContrastApprox( color );
	// look (ASC CDL, como os looks do Blender): contraste e saturação suaves
	color = pow( max( color, vec3( 0.0 ) ), vec3( ${f(look.power)} ) );
	float agxLuma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
	color = agxLuma + ${f(look.saturation)} * ( color - agxLuma );
	color = AgXOutsetMatrix * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	color = LINEAR_REC2020_TO_LINEAR_SRGB * color;
	return clamp( color, 0.0, 1.0 );
}
`;
  const after = before.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', custom);
  if (after === before) {
    console.warn('[luz] tonemapping_pars_fragment do three inesperado: AgX de base');
    return THREE.AgXToneMapping;
  }
  chunks.tonemapping_pars_fragment = after;
  return THREE.CustomToneMapping;
}
