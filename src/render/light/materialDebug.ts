import * as THREE from 'three';

/**
 * `?matdebug=albedo|roughness|metal`: vista de depuração dos materiais PBR. Cada
 * MeshStandardMaterial/MeshPhysicalMaterial da cena passa a escrever, no fim do
 * shader (depois de todos os onBeforeCompile próprios: camadas do kart, flocos,
 * piso), o valor que entra na iluminação:
 *  - albedo: a cor de base (nos metais é o F0), em linear — no ecrã fica em sRGB
 *  - roughness / metal: o valor (0..1) como cinzento no ecrã
 * Serve para confirmar à vista os intervalos físicos (asfalto 0,05–0,12, borracha
 * ~0,04, nada a 0 de rugosidade, metais a 1 e o resto a 0). O pós-processamento
 * continua por cima (o tone mapping desvia um pouco os cinzentos).
 * Custa só uma troca de programas; sem o parâmetro não faz nada.
 */
export type MaterialDebugMode = 'albedo' | 'roughness' | 'metal';

export const materialDebugMode: MaterialDebugMode | null = (() => {
  if (typeof location === 'undefined') return null;
  const v = new URLSearchParams(location.search).get('matdebug');
  return v === 'albedo' || v === 'roughness' || v === 'metal' ? v : null;
})();

const OUT: Record<MaterialDebugMode, string> = {
  albedo: 'gl_FragColor = vec4( diffuseColor.rgb, 1.0 );',
  // o valor como cinzento sRGB no ecrã (a saída é linear)
  roughness: 'gl_FragColor = vec4( vec3( pow( clamp( roughnessFactor, 0.0, 1.0 ), 2.2 ) ), 1.0 );',
  metal: 'gl_FragColor = vec4( vec3( pow( clamp( metalnessFactor, 0.0, 1.0 ), 2.2 ) ), 1.0 );',
};

const done = new WeakSet<THREE.Material>();

/** troca os materiais PBR ainda não trocados (chamar de vez em quando: há malhas novas) */
export function applyMaterialDebug(root: THREE.Object3D): void {
  const mode = materialDebugMode;
  if (!mode) return;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.material) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial || done.has(m)) continue;
      done.add(m);
      const prev = m.onBeforeCompile;
      const prevKey = m.customProgramCacheKey;
      // a chave por omissão é o texto do onBeforeCompile: guarda-se a de antes da troca
      const key0 = prevKey.call(m);
      const own = prevKey !== THREE.Material.prototype.customProgramCacheKey;
      m.onBeforeCompile = (shader, renderer) => {
        prev.call(m, shader, renderer);
        shader.fragmentShader = shader.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${OUT[mode]}`);
      };
      m.customProgramCacheKey = () => `${own ? prevKey.call(m) : key0}|matdebug-${mode}`;
      m.needsUpdate = true;
    }
  });
}
