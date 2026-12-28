import * as THREE from 'three';

/**
 * Número de luzes direcionais com sombra que formam as cascatas: o sol (índice 0,
 * a única que ilumina) e as cascatas extra (intensidade 0, só têm mapa de sombras).
 */
export const CSM_LIGHTS = 3;

/**
 * Seleção da cascata no shader (sombras do sol perto e longe).
 *
 * Em vez de passar a cada material os limites de cada cascata (como o
 * `three/addons/csm/CSM.js`, que obriga a `setupMaterial` em todos os materiais e
 * choca com os `onBeforeCompile` do projeto), troca-se de uma vez o código comum
 * dos shaders (`ShaderChunk`): cada fragmento usa a cascata mais fina que o
 * contém, vendo onde cai nas coordenadas de sombra que o three já calcula para
 * cada luz. Junto à borda de uma cascata mistura com a seguinte (sem costura
 * visível); fora da última fica iluminado (o nevoeiro já tapa ao longe).
 *
 * As luzes das cascatas extra não entram na iluminação (saltam o `RE_Direct`):
 * a luz continua a ser só o sol, com o mesmo custo de antes.
 *
 * Tem de correr antes de compilar qualquer material (o construtor de SunShadows).
 * Devolve false se o código do three não for o esperado (fica sem cascatas).
 */
export function installCsmShaderChunks(): boolean {
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  if (chunks.lights_fragment_begin.includes('csmSunShadow')) return true;
  const lights = chunks.lights_fragment_begin;
  const start = lights.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const end = lights.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (start < 0 || end < start || !lights.slice(start, end).includes('getShadow( directionalShadowMap[ i ]')) {
    console.warn('[csm] código de luzes do three inesperado: sombras em cascata desligadas');
    return false;
  }
  chunks.lights_fragment_begin = lights.slice(0, start) + DIR_LIGHTS + '\n' + lights.slice(end);
  chunks.shadowmap_pars_fragment = chunks.shadowmap_pars_fragment + CSM_FUNCTIONS;
  return true;
}

/** ciclo das luzes direcionais: o sol com a sombra em cascata, as cascatas extra saltadas */
const DIR_LIGHTS = /* glsl */ `
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )

	DirectionalLight directionalLight;
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLightShadow;
	#endif

	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {

		#if ( UNROLLED_LOOP_INDEX == 0 ) || ( UNROLLED_LOOP_INDEX >= ${CSM_LIGHTS} )

		directionalLight = directionalLights[ i ];

		getDirectionalLightInfo( directionalLight, directLight );

		#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX == 0 ) && ( NUM_DIR_LIGHT_SHADOWS >= ${CSM_LIGHTS} )
		directLight.color *= ( directLight.visible && receiveShadow ) ? csmSunShadow() : 1.0;
		#elif defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];
		directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
		#endif

		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );

		#endif

	}
	#pragma unroll_loop_end

#endif
`;

/**
 * Funções globais (no fim de shadowmap_pars_fragment, onde já existem os mapas,
 * as coordenadas e getShadow). Os índices dos samplers têm de ser constantes.
 */
const CSM_FUNCTIONS = /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS >= ${CSM_LIGHTS}

	// 0 fora da cascata, 1 bem dentro; sobe ao longo de \`band\` (em UV) a partir da borda
	float csmCover( vec4 coord, float band ) {
		vec3 p = coord.xyz / coord.w;
		if ( p.z < 0.0 || p.z > 1.0 ) return 0.0;
		vec2 e = min( p.xy, 1.0 - p.xy );
		return smoothstep( 0.0, band, min( e.x, e.y ) );
	}

	float csmShadowAt0() {
		DirectionalLightShadow s = directionalLightShadows[ 0 ];
		return getShadow( directionalShadowMap[ 0 ], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[ 0 ] );
	}

	float csmShadowAt1() {
		DirectionalLightShadow s = directionalLightShadows[ 1 ];
		return getShadow( directionalShadowMap[ 1 ], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[ 1 ] );
	}

	float csmShadowAt2() {
		DirectionalLightShadow s = directionalLightShadows[ 2 ];
		return getShadow( directionalShadowMap[ 2 ], s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[ 2 ] );
	}

	// cascata 0: à volta do carro (22 m); 1: perto da câmara; 2: longe.
	// Quase sempre só uma amostra (a da cascata mais fina que cobre o ponto)
	float csmSunShadow() {
		float w0 = csmCover( vDirectionalShadowCoord[ 0 ], 0.08 );
		if ( w0 >= 1.0 ) return csmShadowAt0();
		float w1 = csmCover( vDirectionalShadowCoord[ 1 ], 0.05 );
		float s;
		if ( w1 >= 1.0 ) {
			s = csmShadowAt1();
		} else {
			float w2 = csmCover( vDirectionalShadowCoord[ 2 ], 0.12 );
			s = w2 > 0.0 ? mix( 1.0, csmShadowAt2(), w2 ) : 1.0;
			if ( w1 > 0.0 ) s = mix( s, csmShadowAt1(), w1 );
		}
		if ( w0 > 0.0 ) s = mix( s, csmShadowAt0(), w0 );
		return s;
	}

#endif
`;
