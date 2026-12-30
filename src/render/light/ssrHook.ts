/**
 * Reflexos no ecrã (SSR) dentro dos materiais, no sítio do reflexo do mapa de
 * ambiente (`lights_fragment_maps`, ver aoHook.ts).
 *
 * Porquê no material e não num passe de ecrã: o renderer é "forward" (sem
 * G-buffer com rugosidade e F0), e no material já estão a rugosidade, a normal
 * (com o normal map), o clearcoat e a BRDF do three. O SSR só troca a radiância
 * pré-filtrada do mapa de ambiente (o "probe" do carro ou o céu) pela que se vê
 * no ecrã quando o raio a encontra; o Fresnel (Schlick com rugosidade, split-sum)
 * e a energia aplicam-se depois como para o mapa de ambiente — o reflexo varia
 * com o ângulo, a rugosidade e o que está à volta, e onde o raio falha (céu, fora
 * do ecrã, para a câmara) fica o mapa de ambiente.
 *
 * O raio anda na profundidade de meia resolução da pré-passagem do AO (canal B
 * da textura do AO, em metros) e a cor vem do frame anterior (HDR linear, meia
 * resolução com mipmaps), reprojetada com a câmara do frame anterior. A
 * rugosidade escolhe o mip (cone do lóbulo GGX) e corta o SSR acima de
 * `lbInfo[2].z` (o asfalto e a terra são rugosos: nunca ficam molhados nem
 * espelhados). Custo: só nos píxeis com rugosidade abaixo do corte (carroçaria,
 * viseira, metal, vidro do painel), 16 passos + 4 de refinamento.
 */
export const SSR_STEPS = 16;

export const SSR_FUNCTIONS = /* glsl */ `
#if ( defined( STANDARD ) || defined( PHYSICAL ) ) && defined( LB_LIT ) && ! defined( LB_NO_SSR )
	#define LB_SSR 1
	uniform sampler2D lbSsrColor;
	uniform mat4 lbProj;
	uniform mat4 lbReproj;
	vec4 lbSsrDbg = vec4( 0.0 );

	float lbSceneZ( vec2 uv ) {
		ivec2 hs = ivec2( lbInfo[ 3 ].zw );
		return texelFetch( lbAo, clamp( ivec2( uv * lbInfo[ 3 ].zw ), ivec2( 0 ), hs - 1 ), 0 ).b;
	}

	vec2 lbToUv( vec3 q ) {
		vec4 c = lbProj * vec4( q, 1.0 );
		return c.xy / c.w * 0.5 + 0.5;
	}

	// env: radiância do mapa de ambiente (já com envMapIntensity); devolve a mistura com o ecrã
	vec3 lbSsr( vec3 env, vec3 N, float rough, float envScale ) {
		if ( lbInfo[ 0 ].x < 0.5 || lbInfo[ 1 ].w < 0.5 ) return env;
		float cut = lbInfo[ 2 ].z;
		float wR = 1.0 - smoothstep( 0.45 * cut, cut, rough );
		if ( wR <= 0.0 ) return env;
		vec3 P = - vViewPosition;
		vec3 V = normalize( vViewPosition );
		vec3 R = reflect( - V, N );
		// raios virados para a câmara saem do que o ecrã sabe
		float wDir = 1.0 - smoothstep( 0.15, 0.55, R.z );
		if ( wDir <= 0.0 ) return env;
		float z0 = vViewPosition.z;
		// tamanho de um texel de meia resolução a esta distância (m)
		float px = 2.0 * z0 / ( lbProj[ 1 ][ 1 ] * lbInfo[ 3 ].w );
		float maxD = lbInfo[ 2 ].x;
		float jit = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
		float start = 2.5 * px;
		float tPrev = start;
		float tHit = -1.0;
		for ( int i = 0; i < ${SSR_STEPS}; i ++ ) {
			float s = ( float( i ) + jit ) / float( ${SSR_STEPS} );
			float t = start + maxD * s * s;
			vec3 Q = P + R * t;
			if ( - Q.z < 0.02 ) break;
			vec2 uv = lbToUv( Q );
			if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) break;
			float dz = - Q.z - lbSceneZ( uv );
			// atrás de uma superfície, mas não muito (não passa por trás de objetos)
			float thick = max( lbInfo[ 2 ].y, 0.03 * ( - Q.z ) ) + ( t - tPrev );
			if ( dz > 0.5 * px && dz < thick ) {
				// refinamento binário entre o passo anterior e este
				float a = tPrev;
				float b = t;
				for ( int k = 0; k < 4; k ++ ) {
					float m = 0.5 * ( a + b );
					vec3 M = P + R * m;
					if ( - M.z - lbSceneZ( lbToUv( M ) ) > 0.0 ) b = m;
					else a = m;
				}
				tHit = b;
				break;
			}
			tPrev = t;
		}
		if ( tHit < 0.0 ) return env;
		vec3 H = P + R * tHit;
		vec4 pc = lbReproj * vec4( H, 1.0 );
		vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
		vec2 hv = lbToUv( H );
		// margens do ecrã (agora e no frame anterior) e fim do alcance
		vec2 e = min( min( hv, 1.0 - hv ), min( puv, 1.0 - puv ) );
		float wEdge = smoothstep( 0.0, lbInfo[ 3 ].y, min( e.x, e.y ) );
		float wDist = 1.0 - smoothstep( 0.6 * maxD, maxD, tHit );
		float conf = wR * wDir * wEdge * wDist * step( 0.0, pc.w );
		if ( conf <= 0.0 ) return env;
		// cone do lóbulo especular: o reflexo baço desfoca com a distância ao ponto refletido
		float zH = max( - H.z, 0.05 );
		float conePx = tHit * rough * rough * 2.0 * lbProj[ 1 ][ 1 ] * 0.5 * lbInfo[ 3 ].w / zH;
		float lod = clamp( log2( max( conePx, 1.0 ) ) + rough * lbInfo[ 3 ].x, 0.0, 6.0 );
		vec3 col = textureLod( lbSsrColor, puv, lod ).rgb * envScale;
		float k = conf * lbInfo[ 2 ].w;
		lbSsrDbg = vec4( col * k, k );
		return mix( env, col, k );
	}
#else
	vec3 lbSsr( vec3 env, vec3 N, float rough, float envScale ) { return env; }
#endif
`;
