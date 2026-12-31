import * as THREE from 'three';
import { L } from './kit';
import { dummyNormal, mechTextures, plasticTextures, tyreTextures } from './kartTextures';
import { addPhysUniforms, PAINT, PHYS_GLSL, tunedUniform } from '../light/materialPhys';

/**
 * Materiais do kart v2 (PBR, um programa por classe):
 *
 * - **mecânica** (`createMechMaterial`): todas as peças metálicas, plásticos
 *   pretos, borrachas, banco e escape numa só chamada por grupo. Cada vértice
 *   diz a camada do material (kit.ts) e o shader vai buscar a essa camada da
 *   textura em camadas a normal, a rugosidade, o metal e a máscara de
 *   desgaste (kartTextures.ts). Por cima: sujidade acumulada (por vértice ×
 *   manchas grandes × cavidades), depósitos de borracha e, no escape, as cores
 *   de revenido pelo calor (azul/roxo junto à janela, bronze e palha mais
 *   longe) e a fuligem na saída.
 * - **carenagem** (`createBodyworkMaterial`): polietileno na cor do jogador,
 *   com grão do molde, riscos e raspões esbranquiçados onde os karts se tocam,
 *   marcas de borracha e pó; os autocolantes vêm de um atlas por kart,
 *   projetados por vértice (atributos dA/dB), e ficam riscados e sujos como o
 *   plástico.
 * - **pneus** (`createTyreMaterial`): mapas do pneu (letras em relevo,
 *   granulado e pickup) e deformação no shader de vértices: achatamento no
 *   contacto pela carga, flanco a inchar e o piso a deslocar-se de lado com a
 *   força lateral. Nada é reconstruído por frame: só uniformes.
 *
 * Valores físicos (luz fotorrealista, light/materialPhys.ts): cada camada tem
 * uma classe — metal (metalness 1, a cor é o F0, entre o de um óxido e o da
 * prata), dielétrico (metalness 0, albedo ≥ ~0,025: plásticos e borrachas
 * pretos são cinzentos muito escuros) ou tinta metalizada (metalness ≤ 0,5, a
 * cobertura dos flocos). A metalicidade por vértice dos `Look` só escolhe, nas
 * camadas de metal, entre metal (≥ 0,3) e não-metal (pastilhas, embraiagem);
 * a rugosidade nunca desce do mínimo dos metais polidos.
 *
 * Torção do chassis: as peças presas ao chassis (mecânica do chassis,
 * carenagem, parafusos) passam por `uTwist`, uma rotação à volta do eixo X que
 * cresce de trás para a frente (ver KartMesh.update); a sombra usa um material
 * de profundidade com a mesma torção.
 */

/** torção partilhada por todos os materiais presos ao chassis de um kart */
export interface TwistUniform {
  value: THREE.Vector4; // x: ângulo na frente (rad), y: deslocamento vertical na frente (m), z..w: x onde começa/acaba
}

const TWIST_VERTEX = /* glsl */ `
uniform vec4 uTwist;
vec3 kTwist( vec3 p ) {
  float s = smoothstep( uTwist.z, uTwist.w, p.x );
  float a = uTwist.x * s;
  float c = cos( a );
  float sn = sin( a );
  return vec3( p.x, p.y * c - p.z * sn + uTwist.y * s, p.y * sn + p.z * c );
}
`;

const PROJECT_TWIST = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition.xyz = kTwist( kShake( mvPosition.xyz ) );
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;

/**
 * Vibração da frente do kart (cockpit v3, dash/cockpitShake.ts): deslocamentos
 * (m, referencial do kart) dos tubos da frente do chassis, do nariz e do painel
 * frontal, aplicados no shader de vértices com pesos pela posição (antes da
 * torção). Só a malha mexe; a sombra não (são milímetros).
 */
export interface FrontShake {
  uShakeFrame: { value: THREE.Vector3 };
  uShakeNose: { value: THREE.Vector3 };
  uShakePanel: { value: THREE.Vector3 };
}

export function newFrontShake(): FrontShake {
  return { uShakeFrame: { value: new THREE.Vector3() }, uShakeNose: { value: new THREE.Vector3() }, uShakePanel: { value: new THREE.Vector3() } };
}

const SHAKE_NONE = /* glsl */ `vec3 kShake( vec3 p ) { return p; }`;
/** chassis: os tubos da frente (do banco para a frente) */
const SHAKE_CHASSIS = /* glsl */ `
uniform vec3 uShakeFrame;
vec3 kShake( vec3 p ) { return p + uShakeFrame * smoothstep( 0.15, 0.6, p.x ); }
`;
/** carenagem: nariz (à frente das rodas) e painel frontal (à frente das canelas) */
const SHAKE_BODY = /* glsl */ `
uniform vec3 uShakeNose;
uniform vec3 uShakePanel;
vec3 kShake( vec3 p ) {
  float nose = smoothstep( 0.7, 0.98, p.x );
  float panel = smoothstep( 0.36, 0.44, p.x ) * ( 1.0 - smoothstep( 0.56, 0.64, p.x ) ) * smoothstep( 0.1, 0.18, p.y ) * ( 1.0 - smoothstep( 0.26, 0.34, abs( p.z ) ) );
  return p + uShakeNose * nose + uShakePanel * panel;
}
`;

function addTwist(shader: THREE.WebGLProgramParametersWithUniforms, twist: TwistUniform, shake: FrontShake | null = null, body = false): void {
  shader.uniforms.uTwist = twist;
  let code = SHAKE_NONE;
  if (shake) {
    Object.assign(shader.uniforms, shake);
    code = body ? SHAKE_BODY : SHAKE_CHASSIS;
  }
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${TWIST_VERTEX}\n${code}`).replace('#include <project_vertex>', PROJECT_TWIST);
}

/** material de profundidade (sombras) com a torção do chassis */
export function createTwistDepthMaterial(twist: TwistUniform): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (s) => addTwist(s, twist);
  m.customProgramCacheKey = () => 'kart-twist-depth';
  return m;
}

export function newTwist(): TwistUniform {
  return { value: new THREE.Vector4(0, 0, -0.05, 0.55) };
}

// ---------------------------------------------------------------------------
// mecânica

/** camurça dos punhos: ciclos da textura por metro (o volante põe uma volta do tubo = um ciclo em v) */
export const SUEDE_CYCLES = 25;

/** classe física de cada camada (uLayer.w) */
const DIEL = 0;
const METAL = 1;
const MPAINT = 2;

/** por camada: (ciclos da textura por metro, força da normal, máscara: 0 = destapa o metal / 1 = esbranquiça, classe) */
const LAYER_PARAMS: [number, number, number, number][] = [];
LAYER_PARAMS[L.PAINT] = [8.3, 1, 0, MPAINT];
LAYER_PARAMS[L.ZINC] = [20, 0.8, 0, METAL];
LAYER_PARAMS[L.CAST] = [10, 1, 0, METAL];
LAYER_PARAMS[L.MACHINED] = [25, 1, 0, METAL];
LAYER_PARAMS[L.ANOD] = [12, 1, 0, METAL];
// plástico rotomoldado: grão fino e baixo (a 16 ciclos/m e força 1 parecia couro visto do banco)
LAYER_PARAMS[L.PLASTIC] = [40, 0.16, 1, DIEL];
LAYER_PARAMS[L.RUBBER] = [20, 1, 1, DIEL];
LAYER_PARAMS[L.EXHAUST] = [6.7, 1, 0, METAL];
LAYER_PARAMS[L.DISC] = [16, 1, 0, METAL];
LAYER_PARAMS[L.GLASS] = [10, 1, 1, DIEL];
LAYER_PARAMS[L.RAD] = [6.25, 1, 1, MPAINT]; // alhetas de alumínio pintadas de preto
LAYER_PARAMS[L.CHAIN] = [33, 1, 0, METAL];
LAYER_PARAMS[L.WELD] = [24, 1, 0, METAL];
LAYER_PARAMS[L.CRINKLE] = [12, 1, 0, DIEL]; // tinta enrugada: dielétrico
LAYER_PARAMS[L.BRUSHED] = [8, 1, 0, METAL];
LAYER_PARAMS[L.GRIME] = [2.2, 0, 0, DIEL];
LAYER_PARAMS[L.SUEDE] = [SUEDE_CYCLES, 1, 1, DIEL];

const KART_VERTEX_PARS = /* glsl */ `
attribute vec4 kpbr;
attribute vec3 kfx;
varying vec4 vKpbr;
varying vec3 vKfx;
varying vec2 vKuv;
`;

const MECH_FRAGMENT_PARS = /* glsl */ `
${PHYS_GLSL}
precision highp sampler2DArray;
uniform sampler2DArray uMechA;
uniform sampler2DArray uMechB;
uniform vec4 uLayer[ 17 ];
uniform vec3 uDirt;
varying vec4 vKpbr;
varying vec3 vKfx;
varying vec2 vKuv;

// cores de revenido do aço (calor 0 = aço, 1 = junto à janela do escape)
vec3 kTemper( float h ) {
  vec3 c = vec3( 0.36, 0.36, 0.37 );
  c = mix( c, vec3( 0.46, 0.36, 0.15 ), smoothstep( 0.06, 0.2, h ) );
  c = mix( c, vec3( 0.34, 0.17, 0.05 ), smoothstep( 0.2, 0.36, h ) );
  c = mix( c, vec3( 0.2, 0.075, 0.06 ), smoothstep( 0.36, 0.5, h ) );
  c = mix( c, vec3( 0.16, 0.06, 0.2 ), smoothstep( 0.5, 0.62, h ) );
  c = mix( c, vec3( 0.04, 0.08, 0.26 ), smoothstep( 0.62, 0.76, h ) );
  c = mix( c, vec3( 0.05, 0.055, 0.07 ), smoothstep( 0.8, 0.97, h ) );
  return c;
}
`;

const MECH_FRAGMENT = /* glsl */ `
  int kL = int( vKpbr.z + 0.5 );
  vec4 kLp = uLayer[ kL ];
  vec2 kSt = vKuv * kLp.x;
  vec4 kA = texture( uMechA, vec3( kSt, float( kL ) ) );
  vec4 kB = texture( uMechB, vec3( kSt, float( kL ) ) );
  vec4 kG = texture( uMechA, vec3( vKuv * 2.2, 15.0 ) );
  vec3 kAlb = vColor.rgb * kA.r * 1.5;
  float kRough = clamp( vKpbr.x + ( kA.g - 0.5 ), uMetalRoughMin, 1.0 );
  float kMetal = clamp( vKpbr.y * kA.b * 2.0, 0.0, 1.0 );
  // classe física da camada: metal (F0 plausível, sem difusa), dielétrico ou tinta metalizada
  if ( kLp.w > 1.5 ) {
    kMetal = min( kMetal, 0.5 );
    kAlb = physDiel( kAlb );
  } else if ( kLp.w > 0.5 ) {
    float isMetal = step( 0.3, vKpbr.y );
    kMetal = isMetal * clamp( 0.75 + kA.b * 0.5, 0.0, 1.0 );
    kAlb = mix( physDiel( kAlb ), physMetal( kAlb ), isMetal );
  } else {
    kMetal = 0.0;
    kAlb = physDiel( kAlb );
  }
  vec2 kNxy = ( kB.xy * 2.0 - 1.0 ) * kLp.y;
  float kWear = kA.a * vKfx.z;
  if ( kL == 7 && vKpbr.w > 0.001 ) {
    // revenido: o calor com variações (manchas, soldaduras)
    float h = clamp( vKpbr.w + ( kG.r - 0.5 ) * 0.22 + ( kA.r * 1.5 - 1.0 ) * 0.4, 0.0, 1.0 );
    kAlb = kTemper( h ) * ( 0.85 + kA.r * 0.3 );
    // a camada de óxido: mais áspera e menos metálica (vê-se a cor, não só o reflexo do céu)
    kRough = mix( kRough, kRough + 0.25, smoothstep( 0.1, 0.6, h ) );
    kMetal = mix( kMetal, 0.55, smoothstep( 0.15, 0.5, h ) );
  }
  if ( kLp.z < 0.5 ) {
    kAlb = mix( kAlb, vec3( 0.42, 0.43, 0.45 ), kWear );
    kMetal = mix( kMetal, 1.0, kWear );
    kRough = mix( kRough, 0.3, kWear );
  } else {
    kAlb = mix( kAlb, kAlb * 0.7 + vec3( 0.16 ), kWear );
    kRough = mix( kRough, min( 1.0, kRough + 0.2 ), kWear );
  }
  if ( kL == 7 || kL == 14 ) {
    // fuligem (na saída do escape): mancha escura contínua
    float soot = vKfx.y * ( 0.55 + 0.45 * kG.r );
    kAlb = mix( kAlb, vec3( 0.025, 0.022, 0.02 ), soot );
    kRough = mix( kRough, 0.9, soot );
    kMetal = mix( kMetal, 0.15, soot );
  } else {
    // depósitos de borracha: pontos e manchas
    float kRub = vKfx.y * smoothstep( 0.3, 0.75, kG.b + kG.r * 0.45 );
    kAlb = mix( kAlb, vec3( 0.02, 0.019, 0.018 ), kRub );
    kRough = mix( kRough, 0.72, kRub );
    kMetal = mix( kMetal, 0.0, kRub );
  }
  // pó: sujidade do vértice × manchas grandes × cavidades
  float kCav = 1.0 - kB.b;
  float kD = vKfx.x * ( 0.4 + 0.9 * kG.r + kCav * 0.45 + ( kG.g - 0.5 ) * 0.4 );
  float kDirt = smoothstep( 0.3, 0.95, kD );
  kAlb = mix( kAlb, uDirt * ( 0.75 + 0.5 * kG.a ), kDirt * 0.92 );
  kRough = mix( kRough, 0.95, kDirt );
  kMetal = mix( kMetal, 0.0, kDirt );
  kNxy *= 1.0 - kDirt * 0.6;
  diffuseColor.rgb *= kAlb;
`;

/** `twist`: peças presas ao chassis (null = peças noutros grupos: rodas, motor, direção) */
export function createMechMaterial(twist: TwistUniform | null, shake: FrontShake | null = null): THREE.MeshStandardMaterial {
  const tex = mechTextures();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, normalMap: dummyNormal() });
  const layers = [];
  for (let i = 0; i < 17; i++) {
    const p = LAYER_PARAMS[i] ?? [10, 1, 0, DIEL];
    layers.push(new THREE.Vector4(p[0], p[1], p[2], p[3]));
  }
  const uniforms = {
    uMechA: { value: tex.a },
    uMechB: { value: tex.b },
    uLayer: { value: layers },
    uDirt: { value: new THREE.Color('#6e6456') },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    addPhysUniforms(shader);
    if (twist) addTwist(shader, twist, shake);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${KART_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKpbr = kpbr; vKfx = kfx; vKuv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${MECH_FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', MECH_FRAGMENT)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = kRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = kMetal;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize( tbn * vec3( kNxy, 1.0 ) );');
  };
  mat.customProgramCacheKey = () => (twist ? (shake ? 'kart-mech-twist-shake-v2' : 'kart-mech-twist-v2') : 'kart-mech-v2');
  return mat;
}

// ---------------------------------------------------------------------------
// carenagem

const BODY_VERTEX_PARS = /* glsl */ `
attribute vec3 kfx;
attribute vec4 dA;
attribute vec4 dB;
attribute vec4 kpbr;
varying float vBlack;
varying vec3 vKfx;
varying vec2 vKuv;
varying vec4 vDA;
varying vec4 vDB;
`;

const BODY_FRAGMENT_PARS = /* glsl */ `
${PHYS_GLSL}
uniform float uBodyRough;
precision highp sampler2DArray;
uniform sampler2DArray uMechA;
uniform sampler2D uPlA;
uniform sampler2D uPlB;
uniform sampler2D uDecals;
uniform vec4 uDecalRect[ 8 ];
uniform vec3 uDirt;
varying float vBlack;
varying vec3 vKfx;
varying vec2 vKuv;
varying vec4 vDA;
varying vec4 vDB;

vec4 kDecal( vec4 d ) {
  if ( d.z < -0.5 ) return vec4( 0.0 );
  vec4 r = uDecalRect[ int( d.z + 0.5 ) ];
  float inside = step( 0.0, d.x ) * step( d.x, 1.0 ) * step( 0.0, d.y ) * step( d.y, 1.0 );
  vec4 c = texture2D( uDecals, r.xy + clamp( d.xy, 0.0, 1.0 ) * r.zw );
  return c * inside * smoothstep( 0.2, 0.5, d.w );
}
`;

const BODY_FRAGMENT = /* glsl */ `
  vec2 pSt = vKuv / 0.3;
  vec4 pA = texture2D( uPlA, pSt );
  vec4 pB = texture2D( uPlB, pSt );
  vec4 kG = texture( uMechA, vec3( vKuv * 2.2, 15.0 ) );
  // polietileno colorido na massa: albedo limitado (light/materialPhys.ts), F0 0,04
  vec3 kAlb = physPaint( diffuseColor.rgb * vColor.rgb ) * ( pA.r + 0.06 );
  // zonas de plástico preto (não pintado, kpbr.w por vértice): linha nítida a meio do valor interpolado
  float kBlack = smoothstep( 0.42, 0.58, vBlack );
  kAlb = mix( kAlb, vec3( 0.014, 0.0145, 0.015 ) * ( pA.r + 0.06 ) * 1.6, kBlack );
  float kRough = clamp( uBodyRough + ( pA.g - 0.5 ) * 0.3, 0.12, 1.0 );
  // preto acetinado: mais liso e regular (um rugoso largo espalha o céu num véu cinzento)
  kRough = mix( kRough, 0.34 + ( pA.g - 0.5 ) * 0.1, kBlack );
  // autocolantes (vinil: mais liso)
  vec4 d1 = kDecal( vDA );
  vec4 d2 = kDecal( vDB );
  kAlb = mix( kAlb, d1.rgb, d1.a );
  kAlb = mix( kAlb, d2.rgb, d2.a );
  float kVinyl = max( d1.a, d2.a );
  kRough = mix( kRough, 0.22, kVinyl );
  // riscos e raspões (esbranquiçado do polietileno; nos autocolantes destapam o plástico)
  float kScr = pA.a * vKfx.z;
  float kScuff = pA.b * vKfx.z;
  // no plástico preto os riscos quase não clareiam (o preto vai na massa) e ficam mais finos
  vec3 kWhite = kAlb * 0.55 + vec3( 0.2 - 0.15 * kBlack );
  kAlb = mix( kAlb, kWhite, clamp( kScr * 0.9 + kScuff * 0.6, 0.0, 1.0 ) * ( 1.0 - 0.45 * kBlack ) );
  kRough = mix( kRough, 0.7, clamp( kScr + kScuff * 0.8, 0.0, 1.0 ) );
  // marcas de borracha (riscas escuras ao longo do kart)
  float kRub = vKfx.y * smoothstep( 0.42, 0.8, kG.g * 0.75 + kG.b * 0.45 + kG.r * 0.2 );
  kAlb = mix( kAlb, vec3( 0.025, 0.024, 0.023 ), kRub * 0.9 );
  kRough = mix( kRough, 0.6, kRub );
  // pó
  float kD = vKfx.x * ( 0.4 + 0.9 * kG.r + ( 1.0 - pB.b ) * 0.4 + ( kG.g - 0.5 ) * 0.4 );
  // no preto o pó nota-se menos (o pó é claro; fica um véu, não uma camada)
  float kDirt = smoothstep( 0.3, 0.95, kD ) * ( 1.0 - 0.6 * kBlack );
  kAlb = mix( kAlb, uDirt * ( 0.75 + 0.5 * kG.a ), kDirt * 0.85 );
  kRough = mix( kRough, 0.92, kDirt );
  vec2 kNxy = ( pB.xy * 2.0 - 1.0 ) * ( 1.0 - kVinyl * 0.7 ) * ( 1.0 - kDirt * 0.5 );
  diffuseColor.rgb = kAlb;
`;

export interface DecalAtlas {
  texture: THREE.Texture;
  /** retângulos das regiões no atlas (x, y, largura, altura em 0..1) */
  rects: THREE.Vector4[];
}

export function createBodyworkMaterial(color: string, twist: TwistUniform, decals: DecalAtlas, shake: FrontShake | null = null): THREE.MeshStandardMaterial {
  const tex = mechTextures();
  const pl = plasticTextures();
  const mat = new THREE.MeshStandardMaterial({ color, vertexColors: true, roughness: 1, metalness: 0, normalMap: dummyNormal() });
  const rects = decals.rects.slice(0, 8);
  while (rects.length < 8) rects.push(new THREE.Vector4());
  const uniforms = {
    uMechA: { value: tex.a },
    uPlA: { value: pl.a },
    uPlB: { value: pl.b },
    uDecals: { value: decals.texture },
    uDecalRect: { value: rects },
    uDirt: { value: new THREE.Color('#6e6456') },
    uBodyRough: tunedUniform(PAINT.bodyRough),
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    addPhysUniforms(shader);
    addTwist(shader, twist, shake, true);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${BODY_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKfx = kfx; vKuv = uv; vDA = dA; vDB = dB; vBlack = kpbr.w;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${BODY_FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', BODY_FRAGMENT)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = kRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.0;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize( tbn * vec3( kNxy, 1.0 ) );');
  };
  mat.customProgramCacheKey = () => (shake ? 'kart-bodywork-shake-v4' : 'kart-bodywork-v4');
  return mat;
}

// ---------------------------------------------------------------------------
// pneus

/** estado de um pneu para o shader (atualizado por frame) */
export interface TyreUniforms {
  /** x: ângulo da roda (rotation.z do grupo que gira), y: espelho (±1), z: distância do centro ao chão, w: raio sem carga */
  uTyre: { value: THREE.Vector4 };
  /** xyz: "baixo" no referencial do pivô da roda, w: deslocamento lateral do piso (m, +z) */
  uTyreDown: { value: THREE.Vector4 };
  /** x: raio da jante, y: inchaço do flanco por m de compressão, z: desvio de u (variação entre pneus) */
  uTyreShape: { value: THREE.Vector3 };
}

const TYRE_VERTEX = /* glsl */ `
uniform vec4 uTyre;
uniform vec4 uTyreDown;
uniform vec3 uTyreShape;
vec3 kTyre( vec3 p0 ) {
  vec3 p = vec3( p0.xy, p0.z * uTyre.y );
  float ca = cos( uTyre.x );
  float sa = sin( uTyre.x );
  vec3 q = vec3( ca * p.x - sa * p.y, sa * p.x + ca * p.y, p.z );
  vec3 dn = uTyreDown.xyz;
  float d = uTyre.z;
  float Ru = uTyre.w;
  float rimR = uTyreShape.x;
  float r = length( q.xy );
  float wf = clamp( ( r - rimR ) / max( Ru - rimR, 1e-3 ), 0.0, 1.0 );
  float comp = max( 0.0, Ru - d );
  float cdn = dot( q.xy / max( r, 1e-4 ), normalize( dn.xy + vec2( 1e-5 ) ) );
  float nearC = smoothstep( 0.55, 1.0, cdn );
  // achatamento: mínimo suave entre a profundidade e o plano do chão
  float depth = dot( q, dn );
  float k = 0.012;
  float h = clamp( 0.5 + 0.5 * ( d - depth ) / k, 0.0, 1.0 );
  float sm = mix( d, depth, h ) - k * h * ( 1.0 - h );
  q += dn * ( ( sm - depth ) * wf );
  // flanco a inchar junto ao contacto
  float bulge = comp * uTyreShape.y * sin( 3.14159 * wf ) * nearC;
  q.z += sign( q.z ) * bulge;
  // piso deslocado de lado pela força lateral (o aro fica, o contacto vai)
  q.z += uTyreDown.w * nearC * wf * wf;
  vec3 o = vec3( ca * q.x + sa * q.y, -sa * q.x + ca * q.y, q.z );
  o.z *= uTyre.y;
  return o;
}
`;

export function createTyreMaterial(): { material: THREE.MeshStandardMaterial; uniforms: TyreUniforms } {
  const t = tyreTextures();
  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: t.map,
    normalMap: t.normal,
    roughnessMap: t.rough,
    roughness: 1,
    metalness: 0,
    normalScale: new THREE.Vector2(1, 1),
  });
  const uniforms: TyreUniforms = {
    uTyre: { value: new THREE.Vector4(0, 1, 1, 1) },
    uTyreDown: { value: new THREE.Vector4(0, -1, 0, 0) },
    uTyreShape: { value: new THREE.Vector3(0.0635, 0.6, 0) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${TYRE_VERTEX}`)
      .replace('#include <begin_vertex>', 'vec3 transformed = kTyre( position );')
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        // espelho (rodas da direita): o u inverte-se para as letras não ficarem ao contrário
        vMapUv.x = vMapUv.x * uTyre.y + uTyreShape.z; vNormalMapUv.x = vNormalMapUv.x * uTyre.y + uTyreShape.z; vRoughnessMapUv.x = vRoughnessMapUv.x * uTyre.y + uTyreShape.z;`,
      );
  };
  mat.customProgramCacheKey = () => 'kart-tyre';
  return { material: mat, uniforms };
}
