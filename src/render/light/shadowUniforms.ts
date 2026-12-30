import * as THREE from 'three';

/**
 * Uniforms globais da luz (sombras, AO, contacto, SSR), partilhados por TODOS os
 * materiais do three (standard/physical, lambert, phong, toon, basic) sem tocar
 * em nenhum material.
 *
 * Como funciona: os materiais do three não guardam uniforms próprios — no
 * momento de compilar, o renderer clona `ShaderLib[id].uniforms`. O clone copia
 * vetores, cores e texturas, mas passa por referência um `Float32Array` (não é
 * um "objeto do three") e uma textura cujo `clone()` devolva ela própria. Assim,
 * juntando aqui um uniform com um destes valores, todos os materiais compilados
 * depois ficam a ler o MESMO array/textura: mudar o array uma vez por frame chega.
 *
 * O three volta a enviar os uniforms do material no primeiro desenho de cada
 * material em cada `renderer.render()`, por isso uma mudança vale a partir do
 * render seguinte (é o que permite ligar o AO/SSR só no render principal e
 * desligá-los nos reflexos e nas sombras).
 *
 * Tem de correr antes de compilar qualquer material (construtores do SunShadows
 * e do pipeline, antes do primeiro render). Materiais `ShaderMaterial` com
 * `lights: true` que incluam os mesmos chunks ficam com estes uniforms a zero
 * (o código trata zero como "desligado").
 */
const SHADER_IDS = ['physical', 'lambert', 'phong', 'toon', 'basic'] as const;

export function addGlobalUniforms(uniforms: Record<string, THREE.IUniform>): void {
  const lib = THREE.ShaderLib as unknown as Record<string, { uniforms: Record<string, THREE.IUniform> }>;
  for (const id of SHADER_IDS) {
    const target = lib[id]?.uniforms;
    if (!target) continue;
    for (const [k, u] of Object.entries(uniforms)) target[k] = u;
  }
}

/**
 * Textura partilhada por todos os materiais: envolve a textura WebGL de um
 * render target (o three não deixa clonar texturas de render targets para os
 * uniforms). `clone()` devolve a própria, para o clone dos uniforms não a
 * duplicar; `bind()` aponta-a para a textura atual do alvo (repetir depois de
 * mudar o tamanho do alvo).
 */
export class SharedTexture extends THREE.ExternalTexture {
  clone(): this {
    return this;
  }

  bind(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null): void {
    if (!target) {
      this.sourceTexture = null;
      return;
    }
    renderer.initRenderTarget(target);
    const props = renderer.properties.get(target.texture) as { __webglTexture?: WebGLTexture };
    this.sourceTexture = props.__webglTexture ?? null;
  }
}
