/**
 * Luz indireta dos pavilhões (fase 4, docs/plano-iluminacao-indoor.md). O ambiente do
 * pavilhão (hallEnv.ts) é a luz que as paredes, o chão e o teto devolvem, vista do meio do
 * pavilhão. Era igual em todo o lado: debaixo da ponte, no túnel ou encostado à rampa havia
 * tanta luz refletida como no meio da pista.
 *
 * Os volumes grandes que tapam essa luz são caixas (`HallOccluder`): as rampas maciças da
 * ponte aos bocados, o teto e as paredes do túnel, a varanda do bar. Cada ponto perde a
 * fração da luz (ponderada pelo cosseno) que as faces de cada caixa ocupam no hemisfério
 * dele. É o fator de forma EXATO de um polígono visto de um ponto (Lambert), não uma
 * aproximação de AO. Confere com uma referência por raios (Monte Carlo) a ~0,1. As caixas
 * juntam-se por produto: onde se encostam, uma tapa parte da outra.
 *  - Calculado no shader, com contas. Não usa texturas: o material do asfalto já usa as 16
 *    unidades de textura todas. São no máximo `MAX_OCC` caixas, as longe saltam-se.
 *  - Escurece a difusa indireta e os reflexos do ambiente, não a luz direta das luminárias
 *    (essa tem as sombras dela). O GTAO do ecrã continua por cima, para o pormenor.
 *  - Há um mínimo (`HALL_GI.floor`), porque a luz que entra pelos emboques nunca é zero.
 *
 * `giVisibility` é a mesma conta em TypeScript, para o teste.
 */
import { tune } from '../kart/tuning';
import { FX } from '../fx/settings';

export interface HallOccluder {
  /** centro (m) */
  x: number;
  y: number;
  z: number;
  /**
   * meias medidas ao longo dos eixos locais: x = (cos rot, −sen rot), y para cima, z = (sen rot, cos rot);
   * hx negativo: os topos (faces ±x) estão encostados a outras caixas e não tapam
   */
  hx: number;
  hy: number;
  hz: number;
  rot: number;
}

export const MAX_OCC = 24;
/** a partir desta distância (× o maior meio lado da caixa) o fator de forma é o aproximado */
const FAR = 2.5;

export const HALL_GI = {
  on: tune('luz · pavilhão', 'GI: luz indireta tapada pela ponte, túnel e varanda (0/1)', 1, 0, 1, 1),
  floor: tune('luz · pavilhão', 'GI: mínimo da luz indireta', 0.06, 0, 0.5, 0.01),
  offset: tune('luz · pavilhão', 'GI: afastamento ao longo da normal (m)', 0.05, 0, 1, 0.05),
};

/** passa as caixas aos shaders (`HL.occ`, `hlInfo[6].yzw`) */
export function uploadOccluders(occ: readonly HallOccluder[] | undefined, info: Float32Array, out: Float32Array): number {
  const list = FX.hallGI && HALL_GI.on.value > 0.5 ? (occ ?? []).slice(0, MAX_OCC) : [];
  list.forEach((o, k) => out.set([o.x, o.y, o.z, Math.cos(o.rot), o.hx, o.hy, o.hz, Math.sin(o.rot)], k * 8));
  info[25] = list.length;
  info[26] = HALL_GI.floor.value;
  info[27] = HALL_GI.offset.value;
  return list.length;
}

/**
 * Fração da luz (ponderada pelo cosseno) que a caixa tapa, vista do ponto p com a normal n:
 * o fator de forma exato de Lambert das faces da caixa viradas para o ponto,
 * F = 1/(2π)·Σ_arestas ângulo(vi, vj)·n·(vi×vj)/|vi×vj|. As partes abaixo do plano da face
 * descontam (aproximação, sem recortar).
 */
export function boxFormFactor(o: HallOccluder, p: readonly number[], n: readonly number[]): number {
  const c = Math.cos(o.rot), s = Math.sin(o.rot);
  const rx = p[0] - o.x, ry = p[1] - o.y, rz = p[2] - o.z;
  const L = [rx * c - rz * s, ry, rx * s + rz * c];
  const N = [n[0] * c - n[2] * s, n[1], n[0] * s + n[2] * c];
  const H = [Math.abs(o.hx), o.hy, o.hz];
  // longe da caixa (mais de 5× o tamanho dela) já não tapa nada que se veja
  const dv = [0, 1, 2].map((k) => Math.max(Math.abs(L[k]) - H[k], 0));
  const m = Math.max(...H);
  if (dv[0] ** 2 + dv[1] ** 2 + dv[2] ** 2 > 25 * m * m) return 0;
  // a caixa toda atrás do plano da superfície não se vê
  if (Math.abs(N[0]) * H[0] + Math.abs(N[1]) * H[1] + Math.abs(N[2]) * H[2] - (L[0] * N[0] + L[1] * N[1] + L[2] * N[2]) < 0) return 0;
  // longe (mais de FAR × o tamanho): cada face como uma fonte pontual no centro dela
  // (A·cos θ_face·cos θ_n / π d²), umas 15 contas em vez das 12 arestas exatas
  const far = dv[0] ** 2 + dv[1] ** 2 + dv[2] ** 2 > FAR * FAR * m * m;
  let F = 0;
  for (let k = 0; k < 3; k++) {
    if (!far) continue;
    if (Math.abs(L[k]) <= H[k] || (k === 0 && o.hx < 0)) continue;
    const a = (k + 1) % 3, b = (k + 2) % 3;
    const w = [0, 0, 0];
    w[k] = Math.sign(L[k]) * H[k] - L[k];
    w[a] = -L[a];
    w[b] = -L[b];
    const d2 = w[0] ** 2 + w[1] ** 2 + w[2] ** 2;
    const d = Math.sqrt(d2);
    const cn = Math.max(0, (N[0] * w[0] + N[1] * w[1] + N[2] * w[2]) / d);
    F += (4 * H[a] * H[b] * (Math.abs(w[k]) / d) * cn) / (Math.PI * d2);
  }
  if (far) return clamp(F, 0, 1);
  for (let k = 0; k < 3; k++) {
    // hx < 0: os topos (faces ±x) estão encostados a outra caixa e não contam (bocados de rampa)
    if (Math.abs(L[k]) <= H[k] || (k === 0 && o.hx < 0)) continue;
    const sg = Math.sign(L[k]);
    const a = (k + 1) % 3, b = (k + 2) % 3;
    // cantos da face (a, b) = (−,−), (+,−), (+,+), (−,+), relativos ao ponto, normalizados
    const v: number[][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([ua, ub]) => {
      const w = [0, 0, 0];
      w[k] = sg * H[k] - L[k];
      w[a] = ua * H[a] - L[a];
      w[b] = ub * H[b] - L[b];
      const l = Math.hypot(w[0], w[1], w[2]);
      return [w[0] / l, w[1] / l, w[2] / l];
    });
    let f = 0;
    for (let e = 0; e < 4; e++) {
      const vi = v[e], vj = v[(e + 1) % 4];
      const cx = vi[1] * vj[2] - vi[2] * vj[1], cy = vi[2] * vj[0] - vi[0] * vj[2], cz = vi[0] * vj[1] - vi[1] * vj[0];
      const cl = Math.hypot(cx, cy, cz);
      if (cl < 1e-9) continue;
      const ang = Math.acos(clamp(vi[0] * vj[0] + vi[1] * vj[1] + vi[2] * vj[2], -1, 1));
      f += (ang * (N[0] * cx + N[1] * cy + N[2] * cz)) / cl;
    }
    F += Math.max(0, (-sg * f) / (2 * Math.PI));
  }
  return clamp(F, 0, 1);
}

/** visibilidade (0–1) da luz indireta no ponto p com a normal n (mesmas contas do GLSL) */
export function giVisibility(occ: readonly HallOccluder[], p: [number, number, number], n: [number, number, number]): number {
  const off = HALL_GI.offset.value;
  const q = [p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off];
  // produto: onde duas caixas se encostam (rampa e túnel) uma tapa parte da outra
  let vis = 1;
  for (const o of occ.slice(0, MAX_OCC)) vis *= 1 - boxFormFactor(o, q, n);
  return Math.max(vis, HALL_GI.floor.value);
}

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

/** funções do fator de forma (no início do shader, com os uniformes) */
export const GI_PARS = /* glsl */ `
// ângulo da aresta × a normal dela, sem acos: o ajuste de θ/sen θ de Heitz et al. (LTC, 2016)
float hlEdge( vec3 a, vec3 b, vec3 N ) {
	float x = dot( a, b );
	float y = abs( x );
	float v = ( 0.8543985 + ( 0.4965155 + 0.0145206 * y ) * y ) / ( 3.4175940 + ( 4.1616724 + y ) * y );
	float ts = x > 0.0 ? v : 0.5 * inversesqrt( max( 1.0 - x * x, 1e-7 ) ) - v;
	return dot( N, cross( a, b ) ) * ts;
}
// a face da caixa (meias medidas H) em ±H.x, com o ponto L do lado de fora (referencial local, permutado)
float hlFace( vec3 L, vec3 H, vec3 N ) {
	float sg = L.x > 0.0 ? 1.0 : - 1.0;
	float wx = sg * H.x - L.x;
	vec3 v0 = normalize( vec3( wx, - H.y - L.y, - H.z - L.z ) );
	vec3 v1 = normalize( vec3( wx, H.y - L.y, - H.z - L.z ) );
	vec3 v2 = normalize( vec3( wx, H.y - L.y, H.z - L.z ) );
	vec3 v3 = normalize( vec3( wx, - H.y - L.y, H.z - L.z ) );
	float f = hlEdge( v0, v1, N ) + hlEdge( v1, v2, N ) + hlEdge( v2, v3, N ) + hlEdge( v3, v0, N );
	return max( 0.0, - sg * f ) * 0.15915494;
}
// a mesma face vista de longe: fonte pontual no centro dela (A·cos θ_face·cos θ_n / π d²)
float hlFaceFar( vec3 L, vec3 H, vec3 N ) {
	vec3 w = vec3( ( L.x > 0.0 ? H.x : - H.x ) - L.x, - L.y, - L.z );
	float d2 = dot( w, w );
	float id = inversesqrt( d2 );
	return 4.0 * H.y * H.z * abs( w.x ) * id * max( 0.0, dot( N, w ) * id ) / ( 3.14159265 * d2 );
}
`;

/** a mesma conta em GLSL (no início de `lights_fragment_maps`); define `float hlGIVis` (1 fora dos pavilhões) */
export const GI_GLSL = /* glsl */ `
	float hlGIVis = 1.0;
	#ifdef HL_BOXP
	hlBoxP = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
	#endif
	#if ( defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG ) ) && ! defined( HL_NO_LAMPS )
	if ( hlInfo[ 0 ].y > 0.5 && hlInfo[ 6 ].y > 0.5 ) {
		vec3 gN = normalize( ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz );
		vec3 gQ = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz + gN * hlInfo[ 6 ].w;
		int gNo = int( hlInfo[ 6 ].y );
		for ( int k = 0; k < ${MAX_OCC}; k ++ ) {
			if ( k >= gNo ) break;
			vec4 ga = hlOcc[ k * 2 ];
			vec4 gb = hlOcc[ k * 2 + 1 ];
			vec3 H = vec3( abs( gb.x ), gb.yz );
			vec3 r = gQ - ga.xyz;
			vec3 L = vec3( r.x * ga.w - r.z * gb.w, r.y, r.x * gb.w + r.z * ga.w );
			// longe da caixa (mais de 5× o tamanho dela) já não tapa nada que se veja
			vec3 dv = max( abs( L ) - H, 0.0 );
			float m = max( H.x, max( H.y, H.z ) );
			if ( dot( dv, dv ) > 25.0 * m * m ) continue;
			vec3 N = vec3( gN.x * ga.w - gN.z * gb.w, gN.y, gN.x * gb.w + gN.z * ga.w );
			// a caixa toda atrás do plano da superfície não se vê
			if ( dot( abs( N ), H ) - dot( L, N ) < 0.0 ) continue;
			float F = 0.0;
			if ( dot( dv, dv ) > ${(FAR * FAR).toFixed(2)} * m * m ) {
				// longe: cada face como fonte pontual no centro dela
				if ( abs( L.x ) > H.x && gb.x >= 0.0 ) F += hlFaceFar( L, H, N );
				if ( abs( L.y ) > H.y ) F += hlFaceFar( L.yzx, H.yzx, N.yzx );
				if ( abs( L.z ) > H.z ) F += hlFaceFar( L.zxy, H.zxy, N.zxy );
			} else {
				if ( abs( L.x ) > H.x && gb.x >= 0.0 ) F += hlFace( L, H, N );
				if ( abs( L.y ) > H.y ) F += hlFace( L.yzx, H.yzx, N.yzx );
				if ( abs( L.z ) > H.z ) F += hlFace( L.zxy, H.zxy, N.zxy );
			}
			hlGIVis *= 1.0 - saturate( F );
			if ( hlGIVis <= hlInfo[ 6 ].z ) break;
		}
		hlGIVis = max( hlGIVis, hlInfo[ 6 ].z );
	}
	#endif
`;
