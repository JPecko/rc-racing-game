import { FX } from './settings';

/**
 * Luz através das folhas (`FX.leafTranslucency`).
 *
 * Aproximação barata de translucidez (subsurface) para a folhagem, toda no
 * shader de cada material, sem passagens extra:
 *
 *  - luz "embrulhada" (wrap lighting): o lado da copa um pouco para lá do
 *    terminador ainda recebe alguma luz, como numa folha fina — substitui o
 *    pequeno emissivo fixo que havia antes;
 *  - dispersão para a frente: quando a câmara olha para o sol através da copa,
 *    `smoothstep(dot(-V, L))` acende as folhas em verde-amarelo quente. O lóbulo
 *    é largo porque o sol está alto (~48°) e a câmara anda quase rasante: um
 *    `pow(…, k)` apertado nunca chegaria a ver o efeito;
 *  - espessura da copa: as normais da folhagem estão curvadas para fora da copa,
 *    por isso `1 - |N·V|` diz se estamos no meio da copa (muita folha à frente da
 *    luz, pouco brilho) ou na orla/nos buracos (folhas soltas, brilham mais).
 *    As orlas semi-transparentes do recorte (alfa < 1) também são mais finas.
 *
 * A sombra do sol não serve aqui: as árvores não recebem sombras (o mapa de
 * sombras só cobre ~22 m à volta do carro), por isso a "sombra" dentro da copa
 * é a espessura acima. Com o sol atrás da câmara o termo vale 0: de frente a
 * copa fica como estava, sem ar de néon.
 *
 * Custo: meia dúzia de operações por fragmento da folhagem, nada mais.
 */

/** ganho da luz transmitida com a câmara virada para o sol */
const STRENGTH = 1.2;
/** largura do embrulho da luz difusa (0 = Lambert puro) */
const WRAP = 0.6;
/** quanto do embrulho se soma (o resto do lado escuro fica como estava) */
const WRAP_GAIN = 0.35;

const f = (v: number) => v.toFixed(3);

/**
 * GLSL a pôr depois de `lights_fragment_end`: soma a luz transmitida à difusa
 * direta (passa pelo tone mapping e pelo nevoeiro como o resto).
 * `edge` (0..1) pesa a espessura da copa: cartões de folhas usam menos (já têm
 * buracos), copas maciças procedimentais usam mais (só a orla deixa passar luz).
 */
function transmissionGLSL(edge: number): string {
  return /* glsl */ `
	#if NUM_DIR_LIGHTS > 0
	{
		// luz através das folhas: o sol é a primeira (e única) luz direcional
		vec3 ltL = directionalLights[ 0 ].direction;
		vec3 ltSun = directionalLights[ 0 ].color;
		vec3 ltV = geometryViewDir;
		float ltNL = dot( normal, ltL );
		// embrulho: um pouco de luz para lá do terminador
		float ltWrap = saturate( ( ltNL + ${f(WRAP)} ) / ${f(1 + WRAP)} ) - saturate( ltNL );
		// dispersão para a frente: câmara a olhar para o sol através da folha
		float ltFwd = smoothstep( 0.15, 0.9, saturate( dot( -ltV, ltL ) ) );
		ltFwd *= ltFwd;
		// espessura: meio da copa visto de frente = grosso; orla e buracos = fino
		float ltThin = 1.0 - abs( dot( normal, ltV ) );
		ltThin = mix( 1.0, ltThin * ltThin * 1.6 + 0.2, ${f(edge)} );
		ltThin *= 1.0 + 0.5 * ( 1.0 - smoothstep( 0.5, 1.0, diffuseColor.a ) );
		// folha vista à contraluz: verde mais saturado e quente
		vec3 ltCol = diffuseColor.rgb * vec3( 1.25, 1.15, 0.45 ) + vec3( 0.05, 0.06, 0.0 );
		vec3 ltDiffuse = BRDF_Lambert( diffuseColor.rgb );
		reflectedLight.directDiffuse += ltSun * (
			ltDiffuse * ltWrap * ${f(WRAP_GAIN)}
			+ RECIPROCAL_PI * ltCol * ltFwd * ltThin * ${f(STRENGTH)}
		);
	}
	#endif
`;
}

/** chave de cache do programa: distinta com o efeito ligado */
export function leafCacheKey(base: string): string {
  return FX.leafTranslucency ? `${base}-lt` : base;
}

/**
 * Acrescenta a translucidez ao shader de folhagem (dentro de `onBeforeCompile`).
 * Não faz nada com o efeito desligado.
 */
export function applyLeafTranslucency(shader: { fragmentShader: string }, edge: number): void {
  if (!FX.leafTranslucency) return;
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${transmissionGLSL(edge)}`);
}
