import * as THREE from 'three';
import { detailTexture } from './textures';

/**
 * Remendo ("onBeforeCompile") para materiais de chão planos (relva e piso da pista):
 *  - detalhe em espaço do mundo a três escalas (grão, torrões, manchas), sem costuras
 *    nem dependência das UV
 *  - relevo fino: a normal é perturbada pelo gradiente do ruído (chão é horizontal,
 *    por isso basta trabalhar no plano XZ)
 *  - rugosidade a variar com o tom do mapa (trajetória mais escura = terra mais
 *    compactada e ligeiramente brilhante)
 *  - riscas de corte da relva (opcional)
 */
export interface SurfaceShaderOptions {
  /** amplitude do grão fino, médio e das manchas grandes (fração do albedo) */
  fine: number;
  mid: number;
  coarse: number;
  /** escala (repetições por metro) de cada camada */
  fineScale?: number;
  midScale?: number;
  coarseScale?: number;
  /** intensidade do relevo */
  bump: number;
  /** quanto a rugosidade baixa nas zonas escuras do mapa (0 = nada) */
  roughFromMap?: number;
  /** riscas do corte da relva: direção (unitária) e largura (m) */
  stripes?: { dirX: number; dirZ: number; width: number; amount: number };
}

let sharedDetail: THREE.DataTexture | null = null;
export function sharedDetailTexture(): THREE.DataTexture {
  return (sharedDetail ??= detailTexture(256, 11));
}

export function patchSurfaceMaterial(mat: THREE.MeshStandardMaterial, o: SurfaceShaderOptions): void {
  const uniforms = {
    uDetail: { value: sharedDetailTexture() },
    uAmt: { value: new THREE.Vector3(o.fine, o.mid, o.coarse) },
    uScale: { value: new THREE.Vector3(o.fineScale ?? 1.6, o.midScale ?? 0.32, o.coarseScale ?? 0.045) },
    uBump: { value: o.bump },
    uRoughMap: { value: o.roughFromMap ?? 0 },
    uStripe: {
      value: new THREE.Vector4(o.stripes?.dirX ?? 1, o.stripes?.dirZ ?? 0, o.stripes?.width ?? 1, o.stripes?.amount ?? 0),
    },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurfXZ;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvSurfXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec2 vSurfXZ;
        uniform sampler2D uDetail;
        uniform vec3 uAmt;
        uniform vec3 uScale;
        uniform float uBump;
        uniform float uRoughMap;
        uniform vec4 uStripe;
        float surfMapLum = 0.5;`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        #ifdef USE_MAP
          surfMapLum = dot(sampledDiffuseColor.rgb, vec3(0.333));
        #endif
        {
          float dA = texture2D(uDetail, vSurfXZ * uScale.x).r - 0.5;
          float dB = texture2D(uDetail, vSurfXZ * uScale.y + 0.37).g - 0.5;
          float dC = texture2D(uDetail, vSurfXZ * uScale.z + 0.71).b - 0.5;
          diffuseColor.rgb *= max(0.0, 1.0 + dA * uAmt.x + dB * uAmt.y + dC * uAmt.z);
          if (uStripe.w > 0.0) {
            float s = dot(vSurfXZ, uStripe.xy) / uStripe.z;
            float aa = fwidth(s);
            float band = smoothstep(-aa, aa, sin(s * PI)) * 2.0 - 1.0;
            // ao longe as riscas esbatem-se em vez de fazer moiré
            band *= 1.0 - smoothstep(0.15, 0.5, aa);
            diffuseColor.rgb *= 1.0 + band * uStripe.w;
          }
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor - (0.5 - surfMapLum) * uRoughMap, 0.25, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          // gradiente do ruído fino por diferenças finitas (1 texel)
          vec2 uv0 = vSurfXZ * uScale.x;
          float e = 1.0 / 256.0;
          float h0 = texture2D(uDetail, uv0).r;
          float hx = texture2D(uDetail, uv0 + vec2(e, 0.0)).r;
          float hz = texture2D(uDetail, uv0 + vec2(0.0, e)).r;
          vec3 nW = normalize(vec3((h0 - hx) * uBump, 1.0, (h0 - hz) * uBump));
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'surface-v1';
}
