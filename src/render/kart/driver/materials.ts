import * as THREE from 'three';
import { helmetTextures, leatherTextures, suitTextures } from './textures';

/**
 * Materiais do piloto. O fato e o capacete usam a cor do material (a do
 * jogador, que o KartMesh muda em `setColor`) só onde a máscara (alfa do mapa
 * de cor) é branca; o resto da textura fica com a sua cor.
 */

/** cor do mapa × (cor do material onde a máscara do alfa é 1) */
function tintByMask(m: THREE.Material, key: string): void {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
  vec4 texelTint = texture2D( map, vMapUv );
  diffuseColor.rgb = mix( vec3( 1.0 ), diffuseColor.rgb, texelTint.a ) * texelTint.rgb;
#endif`,
    );
  };
  m.customProgramCacheKey = () => key;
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

/** casca do capacete: pintura com verniz (clearcoat), casca de laranja e riscos */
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
    roughness: 0.9,
    metalness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    clearcoatRoughnessMap: t.rough,
    clearcoatNormalMap: t.normal,
    clearcoatNormalScale: new THREE.Vector2(0.35, 0.35),
  });
  tintByMask(m, 'driver-helmet');
  return m;
}

/**
 * Viseira: policarbonato fino, fumado ou espelhado. Em vez de transmissão (uma
 * passagem extra da cena), transparência com Fresnel: de frente vê-se o
 * interior escuro, de lado fica quase um espelho do ambiente.
 */
export function createVisorMaterial(kind: number, ghost: boolean): THREE.MeshStandardMaterial {
  const tint = ['#121518', '#1c3d8f', '#a86a12'][kind] ?? '#121518';
  if (ghost) return new THREE.MeshStandardMaterial({ color: tint, roughness: 0.1, metalness: 0.5 });
  const mirror = kind > 0;
  const m = new THREE.MeshPhysicalMaterial({
    color: tint,
    roughness: 0.04,
    metalness: mirror ? 0.85 : 0.1,
    ior: 1.58,
    specularIntensity: 1,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    transparent: true,
    opacity: mirror ? 0.88 : 0.62,
    depthWrite: false,
  });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float visorF = pow( 1.0 - saturate( dot( normalize( vViewPosition ), normal ) ), 3.0 );
diffuseColor.a = mix( diffuseColor.a, 1.0, visorF * 0.85 );
#include <opaque_fragment>`,
    );
  };
  m.customProgramCacheKey = () => (mirror ? 'driver-visor-mirror' : 'driver-visor');
  return m;
}
