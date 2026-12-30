import * as THREE from 'three';
import type { Surface } from '../physics/surfaces';
import type { Track } from '../track/track';

/**
 * Estragos persistentes dos pneus no chão (`FX.groundDamage`): relva calcada e
 * arrancada, terra à vista, sulcos e covas, que se acumulam a cada passagem.
 *
 * CONTRATO (base comum aos dois trabalhos em paralelo):
 *  - um mapa em espaço do mundo (`damageUniforms.uDamage`, quadrado com canto e lado
 *    em `uDamageTr` = x0, z0, lado, ligado 0/1) com, por canal:
 *      R relva calcada (0..1, as lâminas deitadas na direção da passagem)
 *      G relva arrancada / terra à vista (0..1)
 *      B profundidade do sulco (0..1 de `DAMAGE_MAX_DEPTH` da disciplina)
 *      A material solto espalhado (terra, gravilha, relva cortada; 0..1)
 *  - os shaders da relva (grassField.ts), do chão (surfaceShader.patchSurfaceMaterial)
 *    e do piso da pista (patchTrackSurfaceMaterial) incluem `GROUND_DAMAGE_GLSL` e chamam
 *    os ganchos abaixo nos sítios marcados `// gancho: estragos`. Quem reescrever esses
 *    shaders mantém as chamadas (com os mesmos significados); o corpo dos ganchos vive
 *    só aqui.
 *  - o jogo chama `update()` a cada imagem com as rodas do jogador (e dos fantasmas, se
 *    fizer sentido) e `setTrack()` quando a pista muda.
 *
 * Esta versão é o esqueleto: o mapa fica a zero e os ganchos não mudam nada.
 */

/** o que os estragos precisam de cada roda */
export interface DamageWheel {
  /** centro da zona de contacto no mundo (m) */
  x: number;
  y: number;
  z: number;
  /** a roda toca no chão (carga > 0) */
  contact: boolean;
  /** carga vertical (N) e carga relativa à estática (1 = parado em plano) */
  load: number;
  loadNorm: number;
  /** velocidade do veículo no chão (m/s, mundo) e rumo do veículo (rad) */
  vx: number;
  vz: number;
  yaw: number;
  /** deslize normalizado (1 = no pico, >1 a patinar); fantasma: 0 */
  slip: number;
  /** largura do pneu (m) */
  width: number;
  /** piso por baixo da roda */
  surface: Surface;
  /** roda do veículo do jogador (os fantasmas não têm física) */
  player: boolean;
}

/** profundidade máxima de um sulco (m) por disciplina, para o canal B */
export const DAMAGE_MAX_DEPTH = { rc: 0.012, kart: 0.06 } as const;

const ZERO = (() => {
  const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
})();

/** uniformes partilhados por todos os materiais que leem os estragos (o mesmo objeto) */
export const damageUniforms = {
  uDamage: { value: ZERO as THREE.Texture },
  /** x0, z0, lado (m), ligado (0/1) */
  uDamageTr: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** profundidade máxima (m) do sulco */
  uDamageDepth: { value: DAMAGE_MAX_DEPTH.rc as number },
};

/**
 * GLSL comum (vertex e fragment). Ganchos:
 *  - `groundDamage(xz)`: o mapa nesse ponto (zero fora dele ou com o efeito desligado)
 *  - `damageGrass(d, xz, t, h, bend)`: altura e dobra de uma lâmina (t = 0 na base, 1 na ponta)
 *  - `damageGrassColor(d, t, col)`: cor da lâmina calcada/arrancada
 *  - `damageAlbedo(d, xz, dirt, albedo)`: cor do chão (dirt = 0 relva, 1 terra)
 *  - `damageRough(d, rough)`: rugosidade
 *  - `damageNormal(d, xz, nW)`: normal em espaço do mundo (sulcos, torrões)
 */
export const GROUND_DAMAGE_GLSL = /* glsl */ `
uniform sampler2D uDamage;
uniform vec4 uDamageTr;
uniform float uDamageDepth;
vec4 groundDamage(vec2 xz) {
  if (uDamageTr.w < 0.5) return vec4(0.0);
  vec2 uv = (xz - uDamageTr.xy) / uDamageTr.z;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  return textureLod(uDamage, uv, 0.0);
}
void damageGrass(vec4 d, vec2 xz, float t, inout float h, inout vec2 bend) {}
void damageGrassColor(vec4 d, float t, inout vec3 col) {}
void damageAlbedo(vec4 d, vec2 xz, float dirt, inout vec3 albedo) {}
void damageRough(vec4 d, inout float rough) {}
void damageNormal(vec4 d, vec2 xz, inout vec3 nW) {}
`;

export class GroundDamage {
  /** a pista mudou: novo mapa, tudo limpo */
  setTrack(track: Track): void {
    damageUniforms.uDamageDepth.value = DAMAGE_MAX_DEPTH[track.disc.id === 'kart' ? 'kart' : 'rc'];
  }

  /** marca o chão por baixo das rodas (dt em s; 0 em pausa) */
  update(_dt: number, _wheels: readonly DamageWheel[], _renderer: THREE.WebGLRenderer): void {}

  /** apaga os estragos (nova sessão na mesma pista) */
  clear(): void {}

  dispose(): void {}
}
