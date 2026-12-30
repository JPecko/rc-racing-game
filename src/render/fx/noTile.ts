import * as THREE from 'three';
import { FX } from './settings';

/**
 * Texturas sem repetição e variação em grande escala (`FX.noTile`).
 *
 * Os mosaicos do detalhe (256², de 0,2 a 3 m) e do relevo do piso (2–6 m) repetem-se
 * sem costuras, mas o olho apanha o padrão ao longe e numa reta comprida (as mesmas
 * fissuras de 6 em 6 m). Aqui:
 *
 *  - `ntSample` / `ntSampleGrad`: cada zona do mundo lê o mosaico com um desvio
 *    diferente (oito desvios, escolhidos por um ruído suave de ~10 m), e entre duas
 *    zonas mistura as duas leituras ("texture variation" de I. Quilez). A mistura
 *    perde contraste (a média de dois ruídos é mais lisa): corrige-se a variância à
 *    volta da média de cada canal (`textureMean`), como no "histogram-preserving
 *    blending" de Heitz e Neyret, por isso as zonas de transição não ficam manchas
 *    desbotadas (nem fissuras exageradas, num canal quase todo a 1). Fora das transições só há
 *    uma leitura (o custo extra é só nas faixas de mistura).
 *  - `ntMacro`: ruído suave em espaço do mundo (~45 m e ~13 m, -1…1) para variar o tom e a
 *    rugosidade em grande escala: nenhum chão real é da mesma cor de ponta a ponta.
 *
 * Tudo analítico (sem texturas novas). Com o efeito desligado as funções leem o mosaico
 * como antes e `ntMacro` dá 0, por isso o nível Baixo fica igual ao que era.
 */
export const NO_TILE_GLSL = /* glsl */ `
#define NT_ON ${FX.noTile ? 1 : 0}
float ntHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float ntNoise(vec2 x) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(ntHash(i), ntHash(i + vec2(1.0, 0.0)), u.x), mix(ntHash(i + vec2(0.0, 1.0)), ntHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// índice da zona (0–1) num ponto do mundo: muda a cada ~10 m
float ntIndex(vec2 xz) {
#if NT_ON
  return ntNoise(xz * 0.11);
#else
  return 0.0;
#endif
}
// leitura sem repetição, com as derivadas dadas (dentro de ciclos / depois de mexer nas UV)
vec4 ntSampleGrad(sampler2D s, vec2 uv, vec2 gx, vec2 gy, float idx, vec4 mean) {
#if NT_ON
  float l = idx * 8.0;
  float ia = floor(l);
  float w = smoothstep(0.3, 0.7, fract(l));
  vec2 oa = sin(vec2(3.0, 7.0) * ia);
  if (w < 0.001) return textureGrad(s, uv + oa, gx, gy);
  vec2 ob = sin(vec2(3.0, 7.0) * (ia + 1.0));
  if (w > 0.999) return textureGrad(s, uv + ob, gx, gy);
  vec4 m = mix(textureGrad(s, uv + oa, gx, gy), textureGrad(s, uv + ob, gx, gy), w);
  // a média de dois ruídos tem menos contraste: repõe a variância à volta da média
  return clamp(mean + (m - mean) * inversesqrt(w * w + (1.0 - w) * (1.0 - w)), 0.0, 1.0);
#else
  return textureGrad(s, uv, gx, gy);
#endif
}
vec4 ntSample(sampler2D s, vec2 uv, float idx, vec4 mean) {
  return ntSampleGrad(s, uv, dFdx(uv), dFdy(uv), idx, mean);
}
// variação em grande escala (-1…1): manchas de ~45 m com outras de ~13 m por cima
float ntMacro(vec2 xz) {
#if NT_ON
  return (ntNoise(xz * 0.022 + 17.0) - 0.5) * 1.4 + (ntNoise(xz * 0.077 + 3.0) - 0.5) * 0.6;
#else
  return 0.0;
#endif
}
`;

/** média de cada canal (0–1) de uma textura RGBA de 8 bits, guardada em `tex.userData.mean` */
export function textureMean(tex: THREE.DataTexture): THREE.Vector4 {
  const cached = tex.userData.mean as THREE.Vector4 | undefined;
  if (cached) return cached;
  const d = tex.image.data as Uint8Array;
  const m = [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 4; c++) m[c] += d[i + c];
  const n = (d.length / 4) * 255;
  return (tex.userData.mean = new THREE.Vector4(m[0] / n, m[1] / n, m[2] / n, m[3] / n));
}
