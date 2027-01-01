import * as THREE from 'three';
import { FX } from '../fx/settings';
import { GROUND_TILE, groundMaps } from './groundMaps';

/** raio (m) do último anel da relva densa (tem de condizer com grassField.ts) */
export function grassFieldReach(kart: boolean): number {
  const lite = !FX.ssao;
  return kart ? (lite ? 16 : 22) : lite ? 11 : 14;
}

/**
 * GLSL partilhado pelo chão, pelo piso da pista e pela relva (`FX.groundDetail`):
 * as mesmas funções em espaço do mundo dão a mesma resposta nos três shaders, por isso
 * a relva rareia exatamente onde o chão mostra terra, e o tom da relva condiz com o do
 * chão por baixo (sem costuras).
 *
 *  - `gdGrade`: tira o verde "de plástico" à cor cozida (menos saturada, puxada para o
 *    oliva), como numa relva real à luz do dia
 *  - `gdCover`: cobertura da relva (1 cerrada, 0 clareira de terra), manchas de ~1–4 m
 *  - `gdDry`: secura (0 viçosa/húmida, 1 seca), manchas de ~6–20 m
 *  - `gdClover`: manchas de trevo e ervas de folha larga
 * `uGdScale` encolhe os padrões nas pistas RC (o recinto é real, mas a câmara está mais
 * perto do chão e tudo se vê mais pequeno): kart 1, RC 2,5.
 *
 * Sem o efeito estas funções devolvem o neutro (`GD_ON` = 0) e os shaders ficam como
 * eram.
 */
export const GD_ON = FX.groundDetail;

export const GD_COMMON_GLSL = /* glsl */ `
#define GD_ON ${GD_ON ? 1 : 0}
uniform float uGdScale;
uniform float uGdPitch;
float gdHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float gdNoise(vec2 x) {
  vec2 i = floor(x);
  vec2 f = fract(x);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(gdHash(i), gdHash(i + vec2(1.0, 0.0)), u.x), mix(gdHash(i + vec2(0.0, 1.0)), gdHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
vec3 gdGrade(vec3 c) {
#if GD_ON
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 g = mix(vec3(l), c, 0.74);
  // verde a mais (o canal G acima dos outros) puxa para o oliva/amarelado
  float ge = max(0.0, g.g - max(g.r, g.b));
  g += vec3(0.22, -0.1, 0.0) * ge;
  return g;
#else
  return c;
#endif
}
float gdCover(vec2 xz) {
#if GD_ON
  vec2 p = xz * uGdScale;
  float n = gdNoise(p * 0.33 + 3.1) * 0.62 + gdNoise(p * 1.4 + 7.7) * 0.38;
  return mix(smoothstep(0.13, 0.38, n), 1.0, uGdPitch);
#else
  return 1.0;
#endif
}
float gdDry(vec2 xz) {
#if GD_ON
  vec2 p = xz * uGdScale;
  return smoothstep(0.32, 0.78, gdNoise(p * 0.07 + 11.0) * 0.7 + gdNoise(p * 0.45 + 5.0) * 0.3) * (1.0 - 0.8 * uGdPitch);
#else
  return 0.0;
#endif
}
float gdClover(vec2 xz) {
#if GD_ON
  vec2 p = xz * uGdScale;
  return smoothstep(0.62, 0.8, gdNoise(p * 0.6 + 21.0) * 0.75 + gdNoise(p * 2.1 + 2.0) * 0.25) * (1.0 - uGdPitch);
#else
  return 0.0;
#endif
}
`;

/**
 * Leitura dos mapas PBR do solo (só fragment shaders; precisa de `NO_TILE_GLSL` antes).
 * `gdSoil(xz, ni)` devolve, em espaço do mundo:
 *  - h altura 0..1, alb albedo relativo (1 = neutro), stone máscara de pedra, crack gretas
 *  - g gradiente da altura (dh/dx, dh/dz em m/m) e gc o das gretas
 * `gdParallax(xz, V, depth)` desloca o ponto pelo relevo (dois passos), com V a direção
 * do fragmento para a câmara no mundo.
 */
export const GD_SOIL_GLSL = /* glsl */ `
uniform sampler2D uGdA;
uniform sampler2D uGdN;
uniform vec4 uGdMeanA;
uniform vec4 uGdMeanN;
uniform vec2 uGdRelief;
uniform float uGdGrassFar;
struct GdSoil { float h; float alb; float stone; float crack; vec2 g; vec2 gc; };
GdSoil gdSoil(vec2 xz, float ni) {
  vec2 uv = xz * (uGdScale / ${GROUND_TILE.toFixed(3)});
  vec4 a = ntSample(uGdA, uv, ni, uGdMeanA);
  vec4 n = ntSample(uGdN, uv, ni, uGdMeanN);
  // segunda escala (3,7× maior, rodada): ondulação e torrões grandes, e parte a repetição
  vec2 uv2 = mat2(0.8, -0.6, 0.6, 0.8) * uv * 0.27 + 0.31;
  vec4 a2 = texture2D(uGdA, uv2);
  vec4 n2 = texture2D(uGdN, uv2);
  GdSoil s;
  s.h = a.r * 0.75 + a2.r * 0.25;
  s.alb = (a.g * 0.8 + a2.g * 0.2) * 2.0;
  s.stone = a.a;
  s.crack = a.b;
  // gradiente (já com o sinal da normal: -dh/dx, -dh/dz): o mapa guarda 6·dh por texel;
  // uGdRelief.x = profundidade (m) do relevo
  float k = uGdRelief.x * ${(512 / GROUND_TILE).toFixed(2)} * uGdScale / 6.0;
  s.g = ((n.rg - 0.5) * 0.9 + (n2.rg - 0.5) * 0.27 * 0.6) * k * 1.3;
  s.gc = (n.ba - 0.5) * k * 2.4 * 1.3;
  return s;
}
vec2 gdParallax(vec2 xz, vec3 V, float depth, float ni) {
  vec2 uv0 = xz * (uGdScale / ${GROUND_TILE.toFixed(3)});
  vec2 off = -V.xz / max(V.y, 0.25) * depth;
  float h1 = textureGrad(uGdA, uv0, dFdx(uv0), dFdy(uv0)).r;
  vec2 p = xz + off * (0.5 - h1);
  vec2 uv1 = p * (uGdScale / ${GROUND_TILE.toFixed(3)});
  float h2 = textureGrad(uGdA, uv1, dFdx(uv0), dFdy(uv0)).r;
  return xz + off * (0.5 - (h1 + h2) * 0.5);
}
`;

/** uniformes dos mapas do solo (os objetos partilhados por todos os materiais) */
let shared: Record<string, THREE.IUniform> | null = null;
/**
 * Relvado de estádio (1) ou relva de recinto (0): no relvado não há clareiras de terra,
 * manchas secas nem trevo. Partilhado por todos os materiais; o chão acerta-o por pista.
 */
export const GD_PITCH: THREE.IUniform<number> = { value: 0 };

export function gdUniforms(kart: boolean): Record<string, THREE.IUniform> {
  if (!shared) {
    const m = groundMaps();
    shared = {
      uGdA: { value: m.a },
      uGdN: { value: m.n },
      uGdMeanA: { value: m.meanA },
      uGdMeanN: { value: m.meanN },
    };
  }
  return {
    ...shared,
    uGdScale: { value: kart ? 1 : 2.5 },
    uGdPitch: GD_PITCH,
    // profundidade do relevo (m) e alcance do parallax (m)
    uGdRelief: { value: new THREE.Vector2(kart ? 0.03 : 0.012, kart ? 9 : 4) },
    // alcance (m) da relva densa (grassField.ts, último anel; 0 sem o efeito): por baixo
    // das lâminas o chão fica à sombra delas
    uGdGrassFar: { value: FX.grassField ? grassFieldReach(kart) : 0 },
  };
}

/** só a escala (para a relva, que não lê os mapas) */
export function gdScaleUniform(kart: boolean): Record<string, THREE.IUniform> {
  return { uGdScale: { value: kart ? 1 : 2.5 }, uGdPitch: GD_PITCH };
}
