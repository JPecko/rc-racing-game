import * as THREE from 'three';
import { addGlobalUniforms } from './shadowUniforms';
import { LAMP_PHOTOMETRY, lampRange, type HallInfo } from './hallLight';
import { UNIT } from './atmosphere';
import { GI_GLSL, GI_PARS, MAX_OCC, uploadOccluders } from './hallGI';

/**
 * Código partilhado pelos shaders de todos os materiais iluminados para a luz dos
 * pavilhões (hallLight.ts), instalado de uma vez no `ShaderChunk` como o AO e as
 * cascatas (sem mexer em materiais).
 *
 * **Grelha de luminárias.** O three só tem iluminação *forward*: 200 luzes normais
 * entravam todas no shader de todos os materiais. Aqui as luminárias de um pavilhão
 * estão numa grelha regular (`LampLattice`) e cada fragmento encontra as vizinhas só
 * com contas — passa para o referencial da grelha, arredonda para a lâmpada mais perto e
 * soma as de um quadrado de (2k+1)² à volta — sem texturas (o material do asfalto já usa
 * as 16 unidades de textura todas). Cada luminária:
 *  - I(θ) = I0·cos^n θ virada para baixo, inverso do quadrado e uma janela de alcance
 *    suave (não há saltos);
 *  - difusa e especular pelo `RE_Direct` do próprio material (GGX do three);
 *  - fonte com tamanho (Karis, "representative point"): o ponto da esfera — ou do tubo,
 *    nas réguas fluorescentes — mais perto do raio refletido, e a rugosidade alargada pelo
 *    tamanho aparente. Os brilhos na carenagem, no capacete e no volante têm a forma e o
 *    tamanho da luminária e não piscam em superfícies lisas.
 *
 * `HL.info` (vec4 ×8), escrito pela LightRig:
 *  [0] x: escala dos emissivos (0 conta como 1), y: luminárias ligadas (0/1)
 *  [1] xy: origem da grelha (lâmpada 0,0; x, z do mundo), zw: cos, sen da rotação
 *  [2] x, y: passo em u e em v (m), z, w: número de lâmpadas em u e em v
 *  [3] x: altura da face, y: n (cos^n), z: raio da fonte (m), w: meio comprimento do tubo (0 = não é tubo)
 *  [4] rgb: I0 × cor (unidades da cena), a: 1 / alcance
 *  [5] x: tubo ao longo de v (0/1), y, z: vizinhança em u e em v (lâmpadas para cada lado),
 *      w: sombras das luminárias (0/1: as cascatas estão na vertical — fx/csmCascades.ts)
 *  [6] x: número de luminárias extra (fora da grelha: as réguas do túnel),
 *      y: número de caixas que tapam a luz indireta, z: mínimo dela, w: afastamento (hallGI.ts)
 *  [7] caixa (x, z mín., x, z máx.) das luminárias extra com o alcance delas
 * `HL.extra` (vec4 ×3 por luminária extra, até `MAX_EXTRA`): como [1..4] para uma só —
 *  posição + n, I0·cor + raio, eixo do tubo (x, z) + meio comprimento + 1/alcance
 */
export const MAX_EXTRA = 8;
export const HL = {
  info: new Float32Array(32),
  extra: new Float32Array(MAX_EXTRA * 12),
  occ: new Float32Array(MAX_OCC * 8),
  /**
   * caixa do ambiente do pavilhão (box projection): [0] centro x, z, cos, sen da rotação;
   * [1] meia largura, meia profundidade, y do chão, y do teto; [2] ponto da captura, w: ligada
   */
  box: new Float32Array(12),
};

/** a caixa do ambiente do pavilhão (hallEnv.ts) para a projeção dos reflexos; `null` desliga */
export function setHallEnvBox(info: HallInfo | null, eye?: { x: number; y: number; z: number }): void {
  const B = HL.box;
  if (!info || !eye) {
    B[11] = 0;
    return;
  }
  B.set([info.cx, info.cz, Math.cos(info.rot), Math.sin(info.rot), info.w / 2, info.d / 2, 0, (info.eaves + info.ridge) / 2, eye.x, eye.y, eye.z, 1]);
}

let installed = false;

/** chamar antes de compilar qualquer material (construtor da LightRig) */
export function installHallShader(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  chunks.lights_pars_begin = PARS + chunks.lights_pars_begin;
  // reflexos do ambiente do pavilhão projetados na caixa dele (paralaxe certa das paredes e do chão)
  const env = chunks.envmap_physical_pars_fragment;
  const rv = 'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );';
  if (env.includes(rv)) {
    chunks.envmap_physical_pars_fragment = BOX_PARS + env.replace(rv, rv + '\n\t\t\t#ifndef HL_OWN_ENV\n\t\t\treflectVec = hlBoxProject( reflectVec, roughness );\n\t\t\t#endif');
  } else {
    console.warn('[luz] envmap_physical_pars_fragment inesperado: sem projeção na caixa do pavilhão');
  }
  chunks.lights_fragment_begin = EMIT + chunks.lights_fragment_begin + LAMPS;
  // luz indireta tapada pelos volumes grandes (hallGI.ts): a difusa e os reflexos do ambiente
  const maps = chunks.lights_fragment_maps;
  const irr = 'irradiance += getIBLIrradiance( geometryNormal );';
  const rad = 'vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );';
  if (maps.includes(irr) && maps.includes(rad)) {
    chunks.lights_fragment_maps = GI_GLSL + maps
      .replace(irr, 'irradiance += getIBLIrradiance( geometryNormal ) * hlGIVis;')
      .replace(rad, 'vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) * hlGIVis;');
  } else {
    console.warn('[luz] lights_fragment_maps inesperado: GI do pavilhão desligada');
  }
  HL.info[0] = 1;
  addGlobalUniforms({ hlInfo: { value: HL.info }, hlExtra: { value: HL.extra }, hlOcc: { value: HL.occ }, hlBox: { value: HL.box } });
}

/** resultado do carregamento (para a depuração e os testes) */
export interface LampUpload {
  lamps: number;
  /** vizinhança lida por fragmento: (2ku+1)·(2kv+1) lâmpadas */
  ku: number;
  kv: number;
  range: number;
}

/**
 * Passa as luminárias do pavilhão aos shaders: `lum` = luminância das faces (unidades da
 * cena), `tint` = cor (luminância 1). `null` desliga.
 */
export function uploadHallLamps(info: HallInfo | null, lum = 0, tint: [number, number, number] = [1, 1, 1]): LampUpload | null {
  const I = HL.info;
  if (!info || !info.lattice.nu || !info.lattice.nv) {
    I[1] = 0;
    return null;
  }
  const l = info.lattice;
  const ph = LAMP_PHOTOMETRY[l.kind];
  const range = lampRange(info);
  const I0 = lum * l.su0 * l.sv0;
  // vizinhança: as lâmpadas a menos do alcance na horizontal (contando com o piso mais alto)
  const reach = Math.sqrt(Math.max(range * range - Math.max(0, l.y - info.floorTop) ** 2, 1));
  const ku = Math.min(3, Math.ceil(reach / l.su));
  const kv = Math.min(3, Math.ceil(reach / l.sv));
  I[1] = 1;
  I.set([l.ox, l.oz, Math.cos(l.rot), Math.sin(l.rot)], 4);
  I.set([l.su, l.sv, l.nu, l.nv], 8);
  const tubeAlongV = l.sv0 > l.su0;
  I.set([l.y, ph.n, ph.tube ? Math.min(l.su0, l.sv0) / 2 : ph.radius, ph.tube ? Math.max(l.su0, l.sv0) / 2 : 0], 12);
  I.set([I0 * tint[0], I0 * tint[1], I0 * tint[2], 1 / range], 16);
  I[20] = tubeAlongV ? 1 : 0;
  I[21] = ku;
  I[22] = kv;
  // luminárias extra (túnel), com a luminância delas
  const ex = (info.extras ?? []).slice(0, MAX_EXTRA);
  ex.forEach(({ lamp, cdm2, range: r }, i) => {
    const p = LAMP_PHOTOMETRY[lamp.kind];
    const i0 = cdm2 * UNIT * lamp.sx * lamp.sz;
    const half = p.tube ? Math.max(lamp.sx, lamp.sz) / 2 : 0;
    const ax = lamp.sx >= lamp.sz ? [Math.cos(lamp.rot), -Math.sin(lamp.rot)] : [Math.sin(lamp.rot), Math.cos(lamp.rot)];
    HL.extra.set([lamp.x, lamp.y, lamp.z, p.n, i0 * tint[0], i0 * tint[1], i0 * tint[2], p.tube ? Math.min(lamp.sx, lamp.sz) / 2 : p.radius, ax[0], ax[1], half, 1 / r], i * 12);
  });
  I[24] = ex.length;
  // caixa (x, z) das luminárias extra com o alcance delas
  const bx = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { lamp, range: r } of ex) {
    bx[0] = Math.min(bx[0], lamp.x - r);
    bx[1] = Math.min(bx[1], lamp.z - r);
    bx[2] = Math.max(bx[2], lamp.x + r);
    bx[3] = Math.max(bx[3], lamp.z + r);
  }
  I.set(ex.length ? bx : [0, 0, -1, -1], 28);
  uploadOccluders(info.occluders, I, HL.occ);
  return { lamps: l.nu * l.nv, ku, kv, range };
}

/** a projeção na caixa (antes do `envmap_physical_pars_fragment`, que vem antes das luzes) */
const BOX_PARS = /* glsl */ `
#define HL_BOXP
uniform vec4 hlBox[ 3 ];
// posição do fragmento no mundo (escrita no início de lights_fragment_maps, para a projeção na caixa)
vec3 hlBoxP = vec3( 0.0 );
// direção refletida (mundo) → direção do ponto da captura até onde o raio bate na caixa do pavilhão
vec3 hlBoxProject( vec3 r, float rough ) {
	if ( hlBox[ 2 ].w < 0.5 ) return r;
	vec2 cs = hlBox[ 0 ].zw;
	vec3 p = hlBoxP - vec3( hlBox[ 0 ].x, 0.0, hlBox[ 0 ].y );
	vec3 pl = vec3( p.x * cs.x - p.z * cs.y, p.y, p.x * cs.y + p.z * cs.x );
	vec3 bmax = vec3( hlBox[ 1 ].x, hlBox[ 1 ].w, hlBox[ 1 ].y );
	vec3 bmin = vec3( - hlBox[ 1 ].x, hlBox[ 1 ].z, - hlBox[ 1 ].y );
	if ( any( greaterThan( pl, bmax ) ) || any( lessThan( pl, bmin ) ) ) return r;
	vec3 rl = vec3( r.x * cs.x - r.z * cs.y, r.y, r.x * cs.y + r.z * cs.x );
	rl = ( vec3( greaterThanEqual( rl, vec3( 0.0 ) ) ) * 2.0 - 1.0 ) * max( abs( rl ), vec3( 1e-5 ) );
	vec3 tf = max( ( bmax - pl ) / rl, ( bmin - pl ) / rl );
	float t = min( min( tf.x, tf.y ), tf.z );
	vec3 e = hlBox[ 2 ].xyz - vec3( hlBox[ 0 ].x, 0.0, hlBox[ 0 ].y );
	vec3 el = vec3( e.x * cs.x - e.z * cs.y, e.y, e.x * cs.y + e.z * cs.x );
	vec3 dl = normalize( pl + rl * t - el );
	vec3 dw = vec3( dl.x * cs.x + dl.z * cs.y, dl.y, - dl.x * cs.y + dl.z * cs.x );
	return normalize( mix( dw, r, rough * rough ) );
}
`;

const PARS = /* glsl */ `
uniform vec4 hlInfo[ 8 ];
uniform vec4 hlExtra[ ${MAX_EXTRA * 3} ];
uniform vec4 hlOcc[ ${MAX_OCC * 2} ];
${GI_PARS}`;

/** emissivos com a escala da exposição (no início do bloco da luz: o emissivo já está calculado) */
const EMIT = /* glsl */ `
	{
		float hlEmit = hlInfo[ 0 ].x;
		totalEmissiveRadiance *= hlEmit > 0.0 ? hlEmit : 1.0;
	}
`;

/** a grelha de luminárias (no fim do bloco das luzes diretas do three) */
/**
 * Uma luminária (no meio do bloco das luzes: usa as variáveis do three — material,
 * geometryNormal, reflectedLight — por isso é uma macro e não uma função)
 *  toL: do ponto à luminária (mundo), I0C: I0·cor, NEXP: n, INVR: 1/alcance, RAD: raio da
 *  fonte, TUBE: meio eixo do tubo (mundo; 0 = não é tubo), VIS: visibilidade (sombra)
 */
const LAMP_MACRO = [
  '#define HL_LAMP( toL0, I0C, NEXP, INVR, RAD, TUBE, VIS ) {',
  '	vec3 toL = toL0;',
  '	if ( toL.y > 0.0 ) {',
  '		float d2 = dot( toL, toL );',
  '		float d = sqrt( d2 );',
  '		float q = d * ( INVR );',
  '		float win = saturate( 1.0 - q * q * q * q );',
  '		win *= win;',
  '		if ( win > 0.0 ) {',
  '			float cosE = toL.y / d;',
  '			vec3 col = ( I0C ) * ( pow( cosE, NEXP ) * win * ( VIS ) / max( d2, 0.25 ) );',
  '			vec3 Lr = toL;',
  '			vec3 tb = TUBE;',
  '			if ( dot( tb, tb ) > 0.0 ) {',
  '				vec3 L0 = toL - tb;',
  '				vec3 Ld = 2.0 * tb;',
  '				float rl0 = dot( hlR, L0 ), rld = dot( hlR, Ld ), l0ld = dot( L0, Ld ), ld2 = dot( Ld, Ld );',
  '				float tt = ( rl0 * rld - l0ld ) / max( ld2 - rld * rld, 1e-4 );',
  '				Lr = L0 + Ld * saturate( tt );',
  '			}',
  '			vec3 ctr = dot( Lr, hlR ) * hlR - Lr;',
  '			Lr += ctr * saturate( ( RAD ) / max( length( ctr ), 1e-4 ) );',
  '			float dr = length( Lr );',
  '			IncidentLight hlLight;',
  '			hlLight.color = col;',
  '			hlLight.visible = true;',
  '			hlLight.direction = normalize( ( viewMatrix * vec4( Lr / dr, 0.0 ) ).xyz );',
  '			if ( dot( hlR, Lr ) > hlSpecCut * dr ) { HL_DIRECT( hlLight, ( RAD ) / ( 2.0 * dr ) ); }',
  '			else { reflectedLight.directDiffuse += saturate( dot( geometryNormal, hlLight.direction ) ) * col * BRDF_Lambert( material.diffuseColor ); }',
  '		}',
  '	}',
  '}',
].join(' \\\n');

/** a grelha de luminárias e as extra (no fim do bloco das luzes diretas do three) */
const LAMPS = /* glsl */ `
#if defined( RE_Direct ) && ( defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG ) ) && ! defined( HL_NO_LAMPS )
	#ifdef STANDARD
		// rugosidade alargada pelo tamanho aparente da fonte (energia de uma fonte pequena)
		// (hlMat: o material com a rugosidade alargada uma vez por fragmento, pela luminária mais perto)
		#define HL_DIRECT( L, WIDEN ) RE_Direct( L, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, hlMat, reflectedLight );
	#else
		#define HL_DIRECT( L, WIDEN ) RE_Direct( L, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	#endif
	${LAMP_MACRO}
	if ( hlInfo[ 0 ].y > 0.5 ) {
		vec3 hlP = cameraPosition + ( vec4( geometryPosition, 0.0 ) * viewMatrix ).xyz;
		vec3 hlN = ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz;
		vec3 hlV = ( vec4( geometryViewDir, 0.0 ) * viewMatrix ).xyz;
		vec3 hlR = reflect( - hlV, hlN );
		vec2 hlCS = hlInfo[ 1 ].zw;
		vec3 hlAu = vec3( hlCS.x, 0.0, - hlCS.y );
		vec3 hlAv = vec3( hlCS.y, 0.0, hlCS.x );
		vec2 hlRel = hlP.xz - hlInfo[ 1 ].xy;
		vec2 hlUV = vec2( dot( hlRel, hlAu.xz ), dot( hlRel, hlAv.xz ) ) / hlInfo[ 2 ].xy;
		ivec2 hlC = ivec2( floor( hlUV + 0.5 ) );
		ivec2 hlMax = ivec2( hlInfo[ 2 ].zw ) - 1;
		int hlKu = int( hlInfo[ 5 ].y );
		int hlKv = int( hlInfo[ 5 ].z );
		float hlY = hlInfo[ 3 ].x;
		vec3 hlTube = ( hlInfo[ 5 ].x > 0.5 ? hlAv : hlAu ) * hlInfo[ 3 ].w;
		// sombra: a visibilidade das cascatas verticais (já calculada no ciclo do "sol", que lá
		// dentro não ilumina); a penumbra larga é a do conjunto das luminárias
		float hlVis = 1.0;
		#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS >= 3
			if ( hlInfo[ 5 ].w > 0.5 ) hlVis = csmLastVis;
		#endif
		#ifdef STANDARD
			// rugosidade alargada pelo tamanho aparente da fonte (energia de uma fonte pequena):
			// uma vez por fragmento, à distância da luminária mais perto (copiar o material por
			// luminária pesava)
			PhysicalMaterial hlMat = material;
			hlMat.roughness = sqrt( saturate( hlMat.roughness * hlMat.roughness + hlInfo[ 3 ].z / ( 2.0 * max( hlY - hlP.y, 1.0 ) ) ) );
			// GGX completo só nas luminárias dentro do lobo especular (~2,5 α à volta do raio
			// refletido); as outras só com a difusa de Lambert, que é o que delas se vê
			float hlSpecCut = cos( min( 1.5, 2.5 * hlMat.roughness * hlMat.roughness + 0.1 ) );
		#else
			float hlSpecCut = - 2.0;
		#endif
		// só as lâmpadas a menos do alcance na horizontal, à altura deste fragmento (o chão
		// precisa de menos do que a ponte); limites por fragmento: o ciclo não se desenrola
		float hlDy = hlY - hlP.y;
		float hlReach = sqrt( max( 1.0 / ( hlInfo[ 4 ].a * hlInfo[ 4 ].a ) - hlDy * hlDy, 0.0 ) );
		int hlI0 = max( max( int( ceil( hlUV.x - hlReach / hlInfo[ 2 ].x ) ), hlC.x - hlKu ), 0 );
		int hlI1 = min( min( int( floor( hlUV.x + hlReach / hlInfo[ 2 ].x ) ), hlC.x + hlKu ), hlMax.x );
		int hlJ0 = max( max( int( ceil( hlUV.y - hlReach / hlInfo[ 2 ].y ) ), hlC.y - hlKv ), 0 );
		int hlJ1 = min( min( int( floor( hlUV.y + hlReach / hlInfo[ 2 ].y ) ), hlC.y + hlKv ), hlMax.y );
		if ( hlVis > 0.0 && hlDy > 0.0 ) {
			for ( int ii = hlI0; ii <= hlI1; ii ++ ) {
				for ( int jj = hlJ0; jj <= hlJ1; jj ++ ) {
					vec2 lxz = hlInfo[ 1 ].xy + float( ii ) * hlInfo[ 2 ].x * hlAu.xz + float( jj ) * hlInfo[ 2 ].y * hlAv.xz;
					HL_LAMP( vec3( lxz.x, hlY, lxz.y ) - hlP, hlInfo[ 4 ].rgb, hlInfo[ 3 ].y, hlInfo[ 4 ].a, hlInfo[ 3 ].z, hlTube, hlVis )
				}
			}
		}
		// luminárias extra (o túnel: por baixo da ponte, sem a sombra das cascatas verticais)
		// só dentro da caixa que as contém com o alcance delas (não em todo o pavilhão)
		int hlNx = all( greaterThanEqual( hlP.xz, hlInfo[ 7 ].xy ) ) && all( lessThanEqual( hlP.xz, hlInfo[ 7 ].zw ) ) ? int( hlInfo[ 6 ].x ) : 0;
		for ( int e = 0; e < ${MAX_EXTRA}; e ++ ) {
			if ( e >= hlNx ) break;
			vec4 ea = hlExtra[ e * 3 ];
			vec4 eb = hlExtra[ e * 3 + 1 ];
			vec4 ec = hlExtra[ e * 3 + 2 ];
			HL_LAMP( ea.xyz - hlP, eb.rgb, ea.w, ec.w, eb.w, vec3( ec.x, 0.0, ec.y ) * ec.z, 1.0 )
		}
	}
	#undef HL_LAMP
	#undef HL_DIRECT
#endif
`;
