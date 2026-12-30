import * as THREE from 'three';
import { addGlobalUniforms, SharedTexture } from './shadowUniforms';
import { SSR_FUNCTIONS } from './ssrHook';

/**
 * Gancho da luz no ecrã nos materiais (AO, sombras de contacto e SSR), instalado
 * de uma vez no código comum dos shaders do three (`ShaderChunk`) — nenhum
 * material precisa de `onBeforeCompile` nem de ser mexido:
 *
 * - AO (light/aoPass.ts): a textura de meia resolução é lida em cada píxel com
 *   os 4 vizinhos pesados pela profundidade (upsampling bilateral) e escurece
 *   SÓ a luz indireta — `indirectDiffuse` (hemisfério + irradiância do mapa de
 *   ambiente) com o multi-bounce do three (as cores claras perdem menos luz) e
 *   `indirectSpecular` com a oclusão especular (Lagarde) — no sítio do
 *   `aomap_fragment`. O sol (luz direta) não é tocado: tem a sombra própria.
 * - Contacto: o mesmo texel traz a sombra de contacto, que multiplica só a luz
 *   do sol, junto com a sombra das cascatas (csmShader.ts, `LB_CONTACT`).
 * - SSR (light/ssrHook.ts): troca parte do reflexo do mapa de ambiente pelo
 *   que se vê no ecrã, antes da BRDF (o Fresnel e a rugosidade do three aplicam-se).
 *
 * Os materiais afetados são os iluminados do three (standard/physical, lambert,
 * phong, toon), incluindo os que têm `onBeforeCompile` próprio (os ganchos
 * deles continuam a funcionar: fazem `replace` de `#include <...>` e o include
 * resolve para o chunk já alterado). Tudo fica desligado (custo de um uniform
 * lido) fora do render principal: reflexos, sombras e passes de máscara.
 *
 * Para o agente dos materiais (C): não é preciso fazer nada; um material que
 * NÃO deva receber AO do ecrã (ex.: vidro fino, emissivos) pode definir
 * `material.defines = { LB_NO_AO: '' }`; para SSR, `LB_NO_SSR`.
 */

/** estado partilhado (escrito pelo LightBuffers em cada frame) */
export const LB = {
  /**
   * vec4 ×4:
   * [0] x: ligado (1 só no render principal), y: força do AO, z/w: 1/largura e 1/altura (px reais)
   * [1] x: oclusão especular (0/1), y: contacto ligado (0/1), z: depuração (1 AO, 2 contacto, 3 SSR), w: SSR ligado
   * [2] SSR: x distância máx. (m), y espessura (m), z rugosidade de corte, w força
   * [3] x: SSR mip por rugosidade, y: margem do ecrã, z/w: tamanho da meia resolução (px)
   */
  info: new Float32Array(16),
  /** textura de meia resolução: R = AO, G = contacto, B = profundidade de vista (m) */
  ao: new SharedTexture(),
  /** cor HDR do frame anterior (meia resolução, com mipmaps) para o SSR */
  ssrColor: new SharedTexture(),
  /** projeção da câmara deste frame */
  proj: new Float32Array(16),
  /** vista deste frame → recorte do frame anterior (reprojeção do SSR) */
  reproj: new Float32Array(16),
};

let installed = false;

/** liga o gancho (antes de compilar qualquer material); devolve false se os chunks do three não forem os esperados */
export function installLightBufferHook(ssr: boolean): boolean {
  if (installed) return true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  if (!chunks.aomap_pars_fragment.includes('#ifdef USE_AOMAP') || !chunks.aomap_fragment.includes('#ifdef USE_AOMAP')) {
    console.warn('[luz] chunks do AO inesperados: AO/contacto/SSR desligados');
    return false;
  }
  chunks.aomap_pars_fragment = chunks.aomap_pars_fragment + PARS + (ssr ? SSR_FUNCTIONS : '');
  chunks.aomap_fragment = APPLY + chunks.aomap_fragment;
  if (ssr) {
    const maps = chunks.lights_fragment_maps;
    const a = '\tradiance += iblRadiance;';
    const b = 'clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );';
    if (maps.includes(a) && maps.includes(b)) {
      chunks.lights_fragment_maps = maps
        .replace(a, '\tradiance += lbSsr( iblRadiance, geometryNormal, material.roughness, envMapIntensity );')
        .replace(b, 'clearcoatRadiance += lbSsr( getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness ), geometryClearcoatNormal, material.clearcoatRoughness, envMapIntensity );');
    } else {
      console.warn('[luz] lights_fragment_maps inesperado: SSR desligado');
    }
  }
  addGlobalUniforms({
    lbInfo: { value: LB.info },
    lbAo: { value: LB.ao },
    ...(ssr ? { lbSsrColor: { value: LB.ssrColor }, lbProj: { value: LB.proj }, lbReproj: { value: LB.reproj } } : {}),
  });
  installed = true;
  return true;
}

const PARS = /* glsl */ `
#if ( defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG ) || defined( TOON ) ) && ! defined( LB_NO_AO )
	#define LB_LIT 1
	#define LB_CONTACT 1

	uniform vec4 lbInfo[ 4 ];
	uniform sampler2D lbAo;

	// AO (x) e contacto (y) deste píxel: 4 texels de meia resolução, pesados pela
	// distância bilinear e pela semelhança da profundidade (não passa de um objeto
	// para o fundo nas silhuetas)
	vec2 lbCache = vec2( -1.0 );
	vec2 lbSample() {
		if ( lbInfo[ 0 ].x < 0.5 ) return vec2( 1.0 );
		if ( lbCache.x >= 0.0 ) return lbCache;
		ivec2 hs = ivec2( lbInfo[ 3 ].zw );
		vec2 p = gl_FragCoord.xy * 0.5 - 0.5;
		vec2 f = fract( p );
		ivec2 b = ivec2( floor( p ) );
		float z = vViewPosition.z;
		float tol = 0.015 * z + 0.004;
		vec2 sum = vec2( 0.0 );
		float wsum = 0.0;
		vec2 best = vec2( 1.0 );
		float bestDz = 1e9;
		for ( int j = 0; j < 2; j ++ ) {
			for ( int i = 0; i < 2; i ++ ) {
				ivec2 q = clamp( b + ivec2( i, j ), ivec2( 0 ), hs - 1 );
				vec4 t = texelFetch( lbAo, q, 0 );
				float dz = abs( t.b - z );
				float bw = ( i == 0 ? 1.0 - f.x : f.x ) * ( j == 0 ? 1.0 - f.y : f.y );
				float w = bw * exp( - dz / tol ) + 1e-6 * bw;
				sum += t.rg * w;
				wsum += w;
				if ( dz < bestDz ) { bestDz = dz; best = t.rg; }
			}
		}
		// nenhum texel à profundidade deste píxel (transparentes, que não entram na pré-passagem): sem AO
		lbCache = bestDz > 6.0 * tol ? vec2( 1.0 ) : wsum > 1e-3 ? sum / wsum : best;
		return lbCache;
	}

	float lbContactShadow() {
		return lbInfo[ 1 ].y > 0.5 ? lbSample().y : 1.0;
	}
#endif
`;

/** antes do aomap_fragment do three (que fica igual, para os materiais com aoMap) */
const APPLY = /* glsl */ `
#ifdef LB_LIT
	if ( lbInfo[ 0 ].x > 0.5 ) {
		float lbAoV = mix( 1.0, lbSample().x, lbInfo[ 0 ].y );
		#if defined( STANDARD )
			reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( lbAoV, material.diffuseContribution );
			if ( lbInfo[ 1 ].x > 0.5 ) {
				float lbNV = saturate( dot( geometryNormal, geometryViewDir ) );
				reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( computeSpecularOcclusion( lbNV, lbAoV, material.roughness ), material.specularColorBlended );
				#if defined( USE_CLEARCOAT )
					clearcoatSpecularIndirect *= computeSpecularOcclusion( saturate( dot( geometryClearcoatNormal, geometryViewDir ) ), lbAoV, material.clearcoatRoughness );
				#endif
			}
		#else
			reflectedLight.indirectDiffuse *= lbAoV;
		#endif
		float lbDbg = lbInfo[ 1 ].z;
		if ( lbDbg > 0.5 ) {
			vec3 lbC = lbDbg < 1.5 ? vec3( lbAoV ) : lbDbg < 2.5 ? vec3( lbSample().y ) : vec3( 0.0 );
			#ifdef LB_SSR
				if ( lbDbg > 2.5 ) lbC = lbSsrDbg.rgb + vec3( 0.0, 0.0, 0.08 ) * ( 1.0 - lbSsrDbg.a );
			#endif
			reflectedLight.directDiffuse = lbC;
			reflectedLight.directSpecular = vec3( 0.0 );
			reflectedLight.indirectDiffuse = vec3( 0.0 );
			reflectedLight.indirectSpecular = vec3( 0.0 );
			#if defined( USE_CLEARCOAT )
				clearcoatSpecularIndirect = vec3( 0.0 );
				clearcoatSpecularDirect = vec3( 0.0 );
			#endif
		}
	}
#endif
`;
