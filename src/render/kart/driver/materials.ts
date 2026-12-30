import * as THREE from 'three';
import { helmetTextures, leatherTextures, suitTextures } from './textures';
import { addPhysUniforms, bindTuning, PAINT, PHYS_GLSL, tunedUniform, VISOR } from '../../light/materialPhys';

/**
 * Materiais do piloto. O fato e o capacete usam a cor do material (a do
 * jogador, que o KartMesh muda em `setColor`) só onde a máscara (alfa do mapa
 * de cor) é branca; o resto da textura fica com a sua cor. O albedo que daí
 * sai fica dentro dos limites físicos de uma tinta/tecido (light/materialPhys.ts):
 * nem o branco passa de ~0,8 nem o preto desce abaixo de ~0,025.
 */

/** cor do mapa × (cor do material onde a máscara do alfa é 1) */
function tintByMask(m: THREE.Material, key: string): void {
  m.onBeforeCompile = (shader) => {
    addPhysUniforms(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${PHYS_GLSL}`).replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
  vec4 texelTint = texture2D( map, vMapUv );
  diffuseColor.rgb = mix( vec3( 1.0 ), diffuseColor.rgb, texelTint.a ) * texelTint.rgb;
#endif
  diffuseColor.rgb = physPaint( diffuseColor.rgb );`,
    );
  };
  m.customProgramCacheKey = () => key + '-phys';
}

/** fato de tecido: brilho de tecido (sheen) com trama, costuras e pregas no mapa de normais */
export function createSuitMaterial(color: string, ghost: boolean): THREE.MeshStandardMaterial {
  const t = suitTextures();
  const common = { color, map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(1, 1), roughnessMap: t.rough, roughness: 1, metalness: 0 };
  const m = ghost
    ? new THREE.MeshStandardMaterial(common)
    : new THREE.MeshPhysicalMaterial({ ...common, sheen: 0.35, sheenRoughness: 0.8, sheenColor: new THREE.Color('#6a6a70') });
  tintByMask(m, ghost ? 'driver-suit-ghost' : 'driver-suit');
  return m;
}

/** luvas, botas e colar: cor/PBR por vértice, com o grão do couro (normais e rugosidade que repetem) */
export function createGearMaterial(): THREE.MeshStandardMaterial {
  const t = leatherTextures();
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(0.7, 0.7), roughnessMap: t.rough, roughness: 1, metalness: 1 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 pbr;\nvarying vec2 vPbr;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = pbr;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPbr;')
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness * vPbr.x;
#ifdef USE_ROUGHNESSMAP
  roughnessFactor *= mix( 1.0, texture2D( roughnessMap, vRoughnessMapUv ).g / 0.85, 0.6 );
#endif
  roughnessFactor = clamp( roughnessFactor, 0.04, 1.0 );`,
      )
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vPbr.y;');
  };
  m.customProgramCacheKey = () => 'driver-gear';
  return m;
}

/**
 * casca do capacete: pintura com verniz (clearcoat), casca de laranja e riscos.
 * Base dielétrica (~0,4) e verniz liso (~0,05; a média do mapa de rugosidade é
 * ~0,35, por isso os fatores dividem-se por ela); o Fresnel vem do verniz.
 */
export function createHelmetMaterial(color: string, ghost: boolean, design: number): THREE.MeshStandardMaterial {
  const t = helmetTextures(design);
  if (ghost) {
    const g = new THREE.MeshStandardMaterial({ color, map: t.map, roughness: 0.3 });
    tintByMask(g, 'driver-helmet-ghost');
    return g;
  }
  const m = new THREE.MeshPhysicalMaterial({
    color,
    map: t.map,
    normalMap: t.normal,
    normalScale: new THREE.Vector2(0.5, 0.5),
    roughnessMap: t.rough,
    roughness: 1.13,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.14,
    clearcoatRoughnessMap: t.rough,
    clearcoatNormalMap: t.normal,
    clearcoatNormalScale: new THREE.Vector2(0.35, 0.35),
  });
  bindTuning(m, (h) => {
    h.roughness = PAINT.helmetBaseRough.value / HELMET_ROUGH_MEAN;
    h.clearcoatRoughness = PAINT.helmetCoatRough.value / HELMET_ROUGH_MEAN;
  });
  tintByMask(m, 'driver-helmet');
  return m;
}

/** média do canal G do mapa de rugosidade do capacete (90/255) */
const HELMET_ROUGH_MEAN = 0.353;

/**
 * Viseira: policarbonato fino (ior 1,58, F0 ≈ 0,05), fumado ou com espelhado
 * (iridium: uma película metálica fina, F0 ~0,3 tingido de azul ou dourado).
 * Modelo de lâmina fina sem passagem extra da cena: o shader devolve só a luz
 * refletida (sem difusa: o que entra atravessa ou é absorvido) e, no alfa, o que
 * a viseira tapa: 1 − T·(1 − F)². A mistura é "pré-multiplicada" (1, 1 − α), por
 * isso o fundo aparece escurecido pela transmissão T e o reflexo soma-se por
 * cima sem ser atenuado — de frente vê-se a cara às escuras, de lado (Fresnel
 * de Schlick a subir) quase só o reflexo, como uma viseira a sério e não um
 * espelho. Pó fino, manchas e micro-riscos sobem a rugosidade aqui e ali.
 */
export function createVisorMaterial(kind: number, ghost: boolean): THREE.MeshStandardMaterial {
  const tint = ['#121518', '#1c3d8f', '#a86a12'][kind] ?? '#121518';
  if (ghost) return new THREE.MeshStandardMaterial({ color: tint, roughness: 0.1, metalness: 0.5 });
  const mirror = kind > 0;
  // F0 do espelhado: a cor da película normalizada (máx. 1) × F0; specularColor multiplica o F0 do ior
  // (a película reflete um pouco de todo o espetro: a cor fica menos saturada do que a tinta)
  const film = new THREE.Color(tint);
  film.multiplyScalar(1 / Math.max(film.r, film.g, film.b));
  film.lerp(new THREE.Color(1, 1, 1), 0.3);
  const F0_PC = ((1.58 - 1) / (1.58 + 1)) ** 2;
  const m = new THREE.MeshPhysicalMaterial({
    color: '#000000',
    roughness: VISOR.rough.value,
    metalness: 0,
    ior: 1.58,
    specularIntensity: 1,
    specularColor: mirror ? film.clone().multiplyScalar(VISOR.mirrorF0.value / F0_PC) : new THREE.Color('#ffffff'),
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const uniforms = {
    uVisorT: tunedUniform(mirror ? VISOR.mirrorTransmission : VISOR.transmission),
    uVisorDust: tunedUniform(VISOR.dust),
  };
  bindTuning(m, (v) => {
    v.roughness = VISOR.rough.value;
    if (mirror) v.specularColor.copy(film).multiplyScalar(VISOR.mirrorF0.value / F0_PC);
  });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vVisorP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvVisorP = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${VISOR_PARS}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${VISOR_ROUGH}`)
      .replace('#include <opaque_fragment>', `${VISOR_ALPHA}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => (mirror ? 'driver-visor-mirror-v2' : 'driver-visor-v2');
  return m;
}

const VISOR_PARS = /* glsl */ `
uniform float uVisorT;
uniform float uVisorDust;
varying vec3 vVisorP;
float visorHash( vec3 p ) {
  p = fract( p * 0.3183099 + 0.1 );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float visorNoise( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( visorHash( i ), visorHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( visorHash( i + vec3( 0, 1, 0 ) ), visorHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( visorHash( i + vec3( 0, 0, 1 ) ), visorHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( visorHash( i + vec3( 0, 1, 1 ) ), visorHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
float visorDust;
`;

/** manchas largas (dedadas, secagem da chuva: ~2 cm), pó fino (~1 mm) e riscos horizontais do pano */
const VISOR_ROUGH = /* glsl */ `
{
  vec3 q = vVisorP;
  float smear = smoothstep( 0.55, 0.85, visorNoise( q * 45.0 ) );
  float fine = smoothstep( 0.72, 0.95, visorNoise( q * 900.0 ) );
  float wipe = smoothstep( 0.8, 0.98, visorNoise( vec3( q.x * 60.0, q.y * 1400.0, q.z * 60.0 ) ) );
  visorDust = uVisorDust * ( fine * 0.6 + smear * 0.3 );
  roughnessFactor = clamp( roughnessFactor + uVisorDust * ( smear * 0.12 + fine * 0.18 + wipe * 0.1 ), 0.02, 1.0 );
  diffuseColor.rgb = vec3( 0.35 ) * clamp( visorDust * 0.08, 0.0, 0.2 );
}
`;

/** pó: um véu difuso claro (albedo ~0,35) que tapa um pouco; o resto é lâmina fina */
const VISOR_ALPHA = /* glsl */ `
{
  vec3 vn = normalize( vViewPosition );
  float ndv = saturate( abs( dot( normal, vn ) ) );
  vec3 sc = material.specularColor;
  float f0 = max( max( sc.r, sc.g ), sc.b );
  float F = f0 + ( 1.0 - f0 ) * pow( 1.0 - ndv, 5.0 );
  float c = clamp( visorDust * 0.08, 0.0, 0.2 );
  diffuseColor.a = 1.0 - ( 1.0 - c ) * uVisorT * ( 1.0 - F ) * ( 1.0 - F );
}
`;
