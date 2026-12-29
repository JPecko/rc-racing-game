/**
 * Shaders da desfocagem de movimento (ver `motionBlur.ts`).
 *
 * O buffer de velocidade (RGBA half float, resolução cheia) guarda por píxel:
 *   rg = deslocamento no ecrã desde o frame anterior (unidades de UV, atual − anterior)
 *   b  = profundidade linear (m, distância ao longo do eixo da câmara)
 *   a  = tipo: 0 cenário fixo, 0.5 fantasma (movimento próprio), 1 carro do jogador (nítido)
 */

/** quadrado de ecrã inteiro com UV (para os dois passes de ecrã) */
export const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * Velocidade do cenário fixo por reprojeção da profundidade: o ponto do mundo
 * reconstruído com a inversa da view-projection atual é projetado com a do
 * frame anterior. As duas matrizes vêm já multiplicadas do CPU (`reproj`, em
 * precisão dupla), o que poupa contas e evita erros de arredondamento no GPU.
 */
export const VELOCITY_FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tDepth;
uniform mat4 reproj;
uniform float cameraNear;
uniform float cameraFar;
varying vec2 vUv;
void main() {
  float d = texture2D(tDepth, vUv).x;
  vec4 prev = reproj * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  // ponto atrás da câmara anterior (passou-se por ele): sem rasto
  vec2 vel = prev.w > 1e-5 ? vUv - (prev.xy / prev.w * 0.5 + 0.5) : vec2(0.0);
  float lin = -perspectiveDepthToViewZ(d, cameraNear, cameraFar);
  gl_FragColor = vec4(vel, lin, 0.0);
}`;

/**
 * Carros desenhados por cima do buffer de velocidade. O jogador escreve
 * velocidade nula com a marca 1 (fica sempre nítido); os fantasmas escrevem o
 * próprio movimento: a posição anterior de cada vértice é a atual levada pela
 * transformação da raiz do frame anterior (`prevFromCur`), o que chega para um
 * carro inteiro (as rodas e a carroçaria mexem-se pouco em relação à raiz).
 */
export const OBJECT_VERT = /* glsl */ `
uniform mat4 prevViewProj;
uniform mat4 prevFromCur;
varying vec4 vCur;
varying vec4 vPrev;
#include <skinning_pars_vertex>
void main() {
  // suspensão do carro (malha com esqueleto)
  vec3 transformed = position;
  #include <skinbase_vertex>
  #include <skinning_vertex>
  vec4 p = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
  #endif
  vec4 world = modelMatrix * p;
  vCur = projectionMatrix * viewMatrix * world;
  vPrev = prevViewProj * (prevFromCur * world);
  gl_Position = vCur;
}`;

/**
 * Teste de oclusão contra a profundidade da cena (o alvo de velocidade não a
 * tem): um carro escondido atrás de um muro não pode marcar os píxeis do muro.
 * Os fantasmas não escrevem profundidade (são translúcidos), por isso a
 * profundidade da cena por trás deles é sempre maior e passam o teste.
 */
export const OBJECT_FRAG = /* glsl */ `
#include <packing>
uniform sampler2D tDepth;
uniform vec2 resolution;
uniform float cameraNear;
uniform float cameraFar;
uniform float kind;
varying vec4 vCur;
varying vec4 vPrev;
void main() {
  float sceneLin = -perspectiveDepthToViewZ(texture2D(tDepth, gl_FragCoord.xy / resolution).x, cameraNear, cameraFar);
  float lin = vCur.w;
  if (lin > sceneLin * 1.02 + 0.03) discard;
  vec2 vel = kind > 0.75 || vPrev.w < 1e-5 ? vec2(0.0) : (vCur.xy / vCur.w - vPrev.xy / vPrev.w) * 0.5;
  gl_FragColor = vec4(vel, lin, kind);
}`;

/**
 * Recolha ao longo da velocidade do píxel (centrada, `SAMPLES` amostras com
 * desfasamento por ruído para esconder o bandeamento). Regras de profundidade
 * (versão simples do McGuire): uma amostra mais próxima que o centro só conta
 * se o seu próprio rasto chegar até aqui (o fundo não puxa a frente para cima
 * dele); amostras do carro do jogador nunca contam fora do carro (sem halo).
 */
export const GATHER_FRAG = /* glsl */ `
#define SAMPLES 10
uniform sampler2D tColor;
uniform sampler2D tVel;
uniform vec2 size;
uniform float scale;
uniform float maxLen;
varying vec2 vUv;

// ruído de gradiente intercalado (Jimenez): barato e sem padrão visível
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  vec4 c0 = texture2D(tColor, vUv);
  vec4 v0 = texture2D(tVel, vUv);
  vec2 vpx = v0.xy * scale * size;
  float len = length(vpx);
  if (v0.a > 0.75 || len < 0.5) { gl_FragColor = c0; return; }
  if (len > maxLen) { vpx *= maxLen / len; len = maxLen; }
  vec2 texel = 1.0 / size;
  float jitter = ign(gl_FragCoord.xy) - 0.5;
  float depthTol = 1.0 / (0.03 * v0.z + 0.03);
  vec3 acc = c0.rgb;
  float wsum = 1.0;
  for (int i = 0; i < SAMPLES; i++) {
    float t = (float(i) + 0.5 + jitter) / float(SAMPLES) - 0.5;
    vec2 suv = vUv + vpx * t * texel;
    vec4 vs = texture2D(tVel, suv);
    float w = vs.a > 0.75 ? 0.0 : 1.0;
    // amostra à frente do centro: só se o rasto dela cobre esta distância
    float front = clamp((v0.z - vs.z) * depthTol, 0.0, 1.0);
    float reach = clamp(length(vs.xy * scale * size) - abs(t) * len + 1.0, 0.0, 1.0);
    w *= mix(1.0, reach, front);
    acc += texture2D(tColor, suv).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(acc / wsum, c0.a);
}`;
