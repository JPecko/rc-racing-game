import * as THREE from 'three';
import { addGlobalUniforms } from '../light/shadowUniforms';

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
 * Penumbra física (`soft`, ver {@link CSM_SUN}): em vez do PCF de raio fixo, a
 * largura da penumbra cresce com a distância entre o obstáculo e o recetor, como
 * com o disco do sol (0,53°): a sombra de um pneu no chão é nítida, a de uma copa
 * a 10 m tem ~9 cm de penumbra. O mapa de sombras do three é de comparação
 * (`sampler2DShadow`: não se lê a profundidade), por isso a procura dos
 * obstáculos (PCSS) faz-se com comparações a vários limiares: a fração das
 * amostras tapadas por algo a mais de D1 e de D2 metros dá a distância média do
 * obstáculo. Desvio pelo plano do recetor (derivadas das coordenadas de
 * sombra): cada amostra do filtro compara-se à profundidade do plano nesse
 * ponto, o que deixa usar desvios constantes pequenos (sem acne e sem o carro a
 * "flutuar" sobre a própria sombra).
 *
 * Tem de correr antes de compilar qualquer material (o construtor de SunShadows).
 * Devolve false se o código do three não for o esperado (fica sem cascatas).
 * `search`/`filter`: amostras da procura e do filtro da penumbra física.
 */
export function installCsmShaderChunks(soft: { search: number; filter: number } = { search: 8, filter: 12 }): boolean {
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
  chunks.shadowmap_pars_fragment =
    chunks.shadowmap_pars_fragment + `\n#define CSM_SEARCH ${Math.max(2, soft.search | 0)}\n#define CSM_FILTER ${Math.max(2, soft.filter | 0)}\n` + CSM_FUNCTIONS;
  chunks.aomap_fragment = chunks.aomap_fragment + CSM_DEBUG;
  addGlobalUniforms({ csmInfo: { value: CSM_INFO }, csmSun: { value: CSM_SUN } });
  return true;
}

/**
 * Por cascata (vec4 cada, a 0 = PCF antigo do three):
 * x: tamanho do texel (m), y: profundidade do mapa (far − near, m),
 * z: raio mínimo do filtro (texels), w: reservado.
 * Escrito em cada frame pelo SunShadows/CameraCascade.
 */
export const CSM_INFO = new Float32Array(4 * CSM_LIGHTS);
/**
 * x: penumbra por metro de distância ao obstáculo (diâmetro angular do sol, rad),
 * y: distância máxima de obstáculo procurada (m), z: 1 = penumbra física
 * (0 = PCF fixo do three), w: depuração (1 = só a sombra do sol, 2 = cores das cascatas).
 */
export const CSM_SUN = new Float32Array([0.00925, 20, 1, 0]);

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

	uniform vec4 csmInfo[ ${CSM_LIGHTS} ];
	uniform vec4 csmSun;

	// a última visibilidade calculada (a grelha de luminárias dos pavilhões reaproveita-a:
	// light/hallShader.ts — lá dentro as cascatas são verticais, as das luminárias)
	float csmLastVis = 1.0;

	// depuração (?lightbuf=shadow|cascades): lidos no fim do aomap_fragment
	float csmDbgShadow = 1.0;
	vec3 csmDbgCascade = vec3( 1.0 );

	// declive da profundidade do mapa por unidade de UV, no plano do recetor (derivadas de ecrã)
	vec2 csmSlope( vec4 coord ) {
		vec3 p = coord.xyz / coord.w;
		vec3 dx = dFdx( p );
		vec3 dy = dFdy( p );
		float det = dx.x * dy.y - dx.y * dy.x;
		if ( abs( det ) < 1e-14 ) return vec2( 0.0 );
		return vec2( dx.z * dy.y - dy.z * dx.y, dy.z * dx.x - dx.z * dy.x ) / det;
	}

	// sombra de uma cascata: PCSS por limiares (ver csmShader.ts) ou o PCF do three
	float csmSoft( sampler2DShadow map, DirectionalLightShadow s, vec4 coord, vec4 info, vec2 slope ) {
		if ( csmSun.z < 0.5 || info.x <= 0.0 ) {
			return getShadow( map, s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, coord );
		}
		vec3 p = coord.xyz / coord.w;
		p.z += s.shadowBias;
		if ( p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0 ) return 1.0;
		float mapM = info.x * s.shadowMapSize.x;
		float toDepth = 1.0 / info.y;
		// declive limitado a ~3 m de profundidade por metro (≈72°): nas arestas as derivadas disparam
		float maxS = 3.0 * mapM * toDepth;
		float sl = length( slope );
		if ( sl > maxS ) slope *= maxS / sl;
		float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
		// 1) procura dos obstáculos num disco com meia penumbra do obstáculo mais longe que conta
		float searchM = max( 0.5 * csmSun.x * csmSun.y, 2.0 * info.z * info.x );
		float searchUV = searchM / mapM;
		float b0 = 0.0;
		for ( int i = 0; i < CSM_SEARCH; i ++ ) {
			vec2 o = vogelDiskSample( i, CSM_SEARCH, phi ) * searchUV;
			b0 += 1.0 - texture( map, vec3( p.xy + o, p.z + dot( slope, o ) ) );
		}
		if ( b0 < 0.5 ) return 1.0; // nada à volta: ao sol (a maior parte do ecrã sai aqui)
		// fração dos obstáculos a mais de D1 e D2 metros do recetor → distância média
		const float D1 = 0.6;
		const float D2 = 4.0;
		float b1 = 0.0;
		float b2 = 0.0;
		for ( int i = 0; i < CSM_SEARCH; i ++ ) {
			vec2 o = vogelDiskSample( i, CSM_SEARCH, phi ) * searchUV;
			float z = p.z + dot( slope, o );
			b1 += 1.0 - texture( map, vec3( p.xy + o, z - D1 * toDepth ) );
			b2 += 1.0 - texture( map, vec3( p.xy + o, z - D2 * toDepth ) );
		}
		float f1 = b1 / b0;
		float f2 = b2 / b0;
		float dist = 0.5 * D1 * ( 1.0 + f1 ) + 0.5 * ( D2 - D1 ) * ( f1 + f2 ) + f2 * D2;
		// 2) filtro com a largura da penumbra (nunca menos que o raio mínimo nem mais que a procura)
		float rM = clamp( 0.5 * csmSun.x * dist, info.z * info.x, searchM );
		float rUV = rM / mapM;
		float lit = 0.0;
		for ( int i = 0; i < CSM_FILTER; i ++ ) {
			vec2 o = vogelDiskSample( i, CSM_FILTER, phi + 1.7 ) * rUV;
			lit += texture( map, vec3( p.xy + o, p.z + dot( slope, o ) ) );
		}
		return mix( 1.0, lit / float( CSM_FILTER ), s.shadowIntensity );
	}

	float csmShadowAt0( vec2 slope ) {
		return csmSoft( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ], vDirectionalShadowCoord[ 0 ], csmInfo[ 0 ], slope );
	}

	float csmShadowAt1( vec2 slope ) {
		return csmSoft( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ], vDirectionalShadowCoord[ 1 ], csmInfo[ 1 ], slope );
	}

	float csmShadowAt2( vec2 slope ) {
		return csmSoft( directionalShadowMap[ 2 ], directionalLightShadows[ 2 ], vDirectionalShadowCoord[ 2 ], csmInfo[ 2 ], slope );
	}

	// cascata 0: à volta do carro (22 m); 1: perto da câmara; 2: longe.
	// Quase sempre só uma amostra (a da cascata mais fina que cobre o ponto)
	float csmSunShadowPick() {
		// derivadas fora dos ramos (fluxo uniforme)
		vec2 sl0 = csmSlope( vDirectionalShadowCoord[ 0 ] );
		vec2 sl1 = csmSlope( vDirectionalShadowCoord[ 1 ] );
		vec2 sl2 = csmSlope( vDirectionalShadowCoord[ 2 ] );
		float w0 = csmCover( vDirectionalShadowCoord[ 0 ], 0.08 );
		if ( w0 >= 1.0 ) {
			csmDbgCascade = vec3( 1.0, 0.35, 0.35 );
			return csmShadowAt0( sl0 );
		}
		float w1 = csmCover( vDirectionalShadowCoord[ 1 ], 0.05 );
		float s;
		if ( w1 >= 1.0 ) {
			s = csmShadowAt1( sl1 );
			csmDbgCascade = vec3( 0.35, 1.0, 0.35 );
		} else {
			float w2 = csmCover( vDirectionalShadowCoord[ 2 ], 0.12 );
			s = w2 > 0.0 ? mix( 1.0, csmShadowAt2( sl2 ), w2 ) : 1.0;
			csmDbgCascade = mix( vec3( 1.0 ), vec3( 0.35, 0.35, 1.0 ), w2 );
			if ( w1 > 0.0 ) {
				s = mix( s, csmShadowAt1( sl1 ), w1 );
				csmDbgCascade = mix( csmDbgCascade, vec3( 0.35, 1.0, 0.35 ), w1 );
			}
		}
		if ( w0 > 0.0 ) {
			s = mix( s, csmShadowAt0( sl0 ), w0 );
			csmDbgCascade = mix( csmDbgCascade, vec3( 1.0, 0.35, 0.35 ), w0 );
		}
		return s;
	}

	// + sombras de contacto no ecrã (light/contact*, só com o AO/contacto ligados)
	float csmSunShadow() {
		float s = csmSunShadowPick();
		#ifdef LB_CONTACT
		s *= lbContactShadow();
		#endif
		csmDbgShadow = s;
		csmLastVis = s;
		return s;
	}

#endif
`;

/** depuração das sombras: ?lightbuf=shadow (visibilidade do sol) e ?lightbuf=cascades (cores) */
const CSM_DEBUG = /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS >= ${CSM_LIGHTS} && ( defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG ) || defined( TOON ) )
	if ( csmSun.w > 0.5 ) {
		vec3 dbg = csmSun.w < 1.5 ? vec3( csmDbgShadow ) : csmDbgCascade * ( 0.35 + 0.65 * csmDbgShadow );
		reflectedLight.directDiffuse = dbg;
		reflectedLight.directSpecular = vec3( 0.0 );
		reflectedLight.indirectDiffuse = vec3( 0.0 );
		reflectedLight.indirectSpecular = vec3( 0.0 );
	}
#endif
`;
