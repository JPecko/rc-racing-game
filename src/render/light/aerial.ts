import * as THREE from 'three';

/**
 * Perspetiva aérea (neblina física) em todos os materiais do three, pelos
 * pedaços de shader do nevoeiro (`fog_*`):
 *
 *   L = L_superfície · T(d) + L_dispersa · (1 − T(d)),   T = exp(−(β_R + β_M) · d)
 *
 * com d a distância real (não a profundidade), β_R o Rayleigh do ar ao nível
 * do chão (RGB: o azul apaga-se mais depressa, os longes ficam azulados) e
 * β_M a neblina (aerossóis, cinzenta). A luz dispersa é a do sol (com as fases
 * de Rayleigh e de Mie: mais clara e quente do lado do sol) mais a do céu
 * (isotrópica). Corre em HDR linear, ANTES do tone mapping (o nevoeiro do
 * three mistura-se depois do tone mapping e da conversão para sRGB quando se
 * desenha direto no ecrã — a neblina antiga mudava com o nível de gráficos).
 *
 * Uniforms: o three só atualiza os do `THREE.Fog` (cor, near, far) em todos os
 * materiais, por isso são reaproveitados com outro significado (lightRig.ts):
 *
 *   fog.color = radiância do céu dispersa (RGB, unidades da cena)
 *   fog.near  = β_M, extinção da neblina (1/m)
 *   fog.far   = iluminância do sol no chão (luminância, unidades da cena)
 *
 * A direção do sol, a sua cor, o Rayleigh e a anisotropia ficam como
 * constantes no shader (não mudam durante o jogo).
 */
export interface AerialConstants {
  sunDir: THREE.Vector3;
  /** cor do sol no chão (luminância 1, já com o balanço de brancos) */
  sunTint: [number, number, number];
  /** Rayleigh ao nível do chão (1/m) */
  betaR: [number, number, number];
  mieG: number;
}

const f = (v: number) => (Number.isFinite(v) ? v : 0).toExponential(6);
const v3 = (a: ArrayLike<number>) => `vec3( ${f(a[0])}, ${f(a[1])}, ${f(a[2])} )`;

const ORIGINAL_OPAQUE = THREE.ShaderChunk.opaque_fragment;

/** ?fog=classic volta ao nevoeiro do three (comparar) */
export const CLASSIC_FOG = typeof location !== 'undefined' && new URLSearchParams(location.search).get('fog') === 'classic';

/** instala os pedaços (chamar antes de compilar qualquer material) */
export function installAerialPerspective(c: AerialConstants): void {
  if (CLASSIC_FOG) return;
  // pode ser chamada de novo (outra pista, outro sol): parte sempre do opaque_fragment original
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  const g = Math.max(-0.95, Math.min(0.95, c.mieG));
  chunks.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
	varying vec3 vFogWorld;
#endif
`;
  chunks.fog_vertex = /* glsl */ `
#ifdef USE_FOG
	// vetor câmara → vértice no mundo (v · M = transposta(M) · v; a rotação da vista é ortonormada)
	vFogWorld = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;
#endif
`;
  chunks.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	uniform float fogNear;
	uniform float fogFar;
	varying vec3 vFogWorld;
	const vec3 PF_BETA_R = ${v3(c.betaR)};
	const vec3 PF_SUN = ${v3(c.sunDir.toArray())};
	const vec3 PF_SUN_TINT = ${v3(c.sunTint)};
	const float PF_G = ${f(g)};
	vec3 pfAerial( vec3 col ) {
		float d = length( vFogWorld );
		float mu = dot( vFogWorld / max( d, 1e-4 ), PF_SUN );
		float pr = 0.0596831 * ( 1.0 + mu * mu );
		float g2 = PF_G * PF_G;
		float pm = 0.1193662 * ( 1.0 - g2 ) / ( 2.0 + g2 ) * ( 1.0 + mu * mu ) / pow( max( 1e-4, 1.0 + g2 - 2.0 * PF_G * mu ), 1.5 );
		vec3 bm = vec3( fogNear );
		vec3 ext = PF_BETA_R + bm;
		vec3 T = exp( - ext * d );
		vec3 es = PF_SUN_TINT * fogFar;
		// albedo dos aerossóis ~0,9: parte da neblina absorve
		vec3 src = ( PF_BETA_R * ( es * pr + fogColor ) + 0.9 * bm * ( es * pm + fogColor ) ) / ext;
		return col * T + src * ( 1.0 - T );
	}
#endif
`;
  // a neblina entra logo a seguir à cor final do material, ainda em linear (antes do tone mapping)
  chunks.opaque_fragment = `${ORIGINAL_OPAQUE}
#ifdef USE_FOG
	gl_FragColor.rgb = pfAerial( gl_FragColor.rgb );
#endif
#define PF_FOG_DONE
`;
  // materiais sem opaque_fragment (raros): neblina no sítio de sempre
  chunks.fog_fragment = /* glsl */ `
#if defined( USE_FOG ) && ! defined( PF_FOG_DONE )
	gl_FragColor.rgb = pfAerial( gl_FragColor.rgb );
#endif
`;
}
