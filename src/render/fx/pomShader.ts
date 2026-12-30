import * as THREE from 'three';
import { textureMean } from './noTile';
import { SUN_DIR } from '../sky';
import { POM_TILE, pomHeightTexture } from './pomMaps';

/**
 * Parallax occlusion mapping do piso da pista (`FX.pom`).
 *
 * A fita do piso é plana; o relevo (pedrinhas, sulcos dos pneus, fissuras…) é
 * uma função de profundidade (m abaixo do topo) que o fragment shader percorre ao
 * longo do raio da câmara — poucos passos e uma interpolação final — e desloca a
 * amostra da cor e do detalhe para onde o raio bate. Depois:
 *  - a normal sai do mesmo campo de alturas (a luz bate certo com o relevo)
 *  - um raio curto para o sol dá sombra própria (pedrinhas a fazer sombra ao lado)
 *  - um pouco de oclusão nas cavidades
 *
 * A profundidade tem duas partes:
 *  - micro, em espaço do mundo (XZ), do mosaico de `pomMaps.ts` à escala de cada piso
 *  - macro, ao longo da pista (mesmas UV do mapa de cor): sulcos da trajetória, marcas
 *    de pneus, terra empurrada para os lados — não se repete
 *
 * Referencial: a malha do piso tem a normal sempre para cima (também na ponte e nas
 * rampas, que são suaves), por isso o espaço tangente é o próprio XZ do mundo; para
 * passar o deslocamento a UV usa-se a tangente da pista em cada vértice (`pomDir`):
 * u corre ao longo da pista (1 = uma volta), v de través (0 = borda esquerda).
 *
 * Custo: só nos píxeis do piso a menos de `POM_FAR` m da câmara e não muito rasantes;
 * 5–14 passos com 2–4 leituras de textura cada (só os pisos presentes no píxel),
 * mais 3 para a normal e 3 para a sombra. Ao longe desliga-se de forma suave.
 */

/** distância (m) a que o relevo começa a esbater-se e a que desaparece */
const POM_NEAR = 6;
const POM_FAR = 14;

/** profundidade máxima (m) do relevo micro de cada piso */
const AMP = { asphalt: 0.003, cracks: 0.005, clay: 0.008, loose: 0.015, grass: 0.009, carpetSeam: 0.002 };

/** profundidade máxima (m) do relevo macro guardado no mapa ao longo da pista */
export const POM_MACRO_MAX = 0.024;
/** profundidade máxima do relevo macro em cada piso (o mapa nunca passa disto) */
export const POM_MACRO = { clay: 0.016, loose: 0.02, asphalt: 0.003, grass: 0.008, carpet: 0 };

/**
 * Ganho do relevo macro no shader: o mapa guarda profundidades "reais" (que condizem
 * com a cor), mas vistas da câmara de perseguição mal se notavam; assim os regos e
 * os montes de terra leem-se sem repintar o mapa.
 */
const MACRO_GAIN = 1.8;

const f = (v: number) => v.toFixed(5);

export interface PomInputs {
  /** profundidade macro ao longo da pista (canal R, 1 = `POM_MACRO_MAX`), nas UV do mapa de cor */
  macro: THREE.Texture;
  /** comprimento da volta e largura da fita do piso (m), para converter metros em UV */
  length: number;
  width: number;
}

export function pomUniforms(p: PomInputs): Record<string, THREE.IUniform> {
  return {
    uPomHeight: { value: pomHeightTexture() },
    uPomMean: { value: textureMean(pomHeightTexture()) },
    uPomMacro: { value: p.macro },
    uPomUvPerM: { value: new THREE.Vector2(1 / p.length, 1 / p.width) },
    uPomSun: { value: SUN_DIR.clone() },
  };
}

export const POM_VERTEX_DECL = /* glsl */ `
attribute vec2 pomDir;
varying vec2 vPomDir;
varying vec3 vPomWorld;`;

export const POM_VERTEX_MAIN = /* glsl */ `
vPomWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vPomDir = pomDir;`;

/** declarações do fragment shader (depois de `uDetail`, que a relva usa) */
export const POM_FRAGMENT_DECL = /* glsl */ `
varying vec2 vPomDir;
varying vec3 vPomWorld;
uniform sampler2D uPomHeight;
uniform vec4 uPomMean;
uniform sampler2D uPomMacro;
uniform vec2 uPomUvPerM;
uniform vec3 uPomSun;
// resultado do relevo: onde o raio bateu (mundo e UV), normal, sombra própria e cavidade
vec2 pomXZ;
vec2 pomUv;
vec2 pomGrad = vec2(0.0);
float pomShadow = 1.0;
float pomFade = 0.0;
float pomCavity = 0.0;
// derivadas do píxel (as leituras dentro dos ciclos usam textureGrad)
vec2 pomGx, pomGy, pomUgx, pomUgy;
float pomSeamFade = 1.0;
// pesos dos pisos: asfalto, terra batida, terra solta, relva; e alcatifa
vec4 pomW = vec4(0.0);
float pomWCarp = 0.0;
const mat2 POM_ROT = mat2(0.8, -0.6, 0.6, 0.8);

/** profundidade do piso (m abaixo do topo) num ponto do mundo / das UV da pista */
float pomDepth(vec2 xz, vec2 uv) {
  float d = textureGrad(uPomMacro, uv, pomUgx, pomUgy).r * ${f(POM_MACRO_MAX * MACRO_GAIN)};
  // cada zona do mundo lê os mosaicos com outro desvio (fx/noTile.ts): sem padrão a repetir
  float ni = ntIndex(xz);
  if (pomW.x > 0.003) {
    const float sA = ${f(1 / POM_TILE.asphalt)};
    const float sK = ${f(1 / POM_TILE.cracks)};
    float a = ntSampleGrad(uPomHeight, xz * sA, pomGx * sA, pomGy * sA, ni, uPomMean).r;
    // fissuras num mosaico maior e rodado, para a repetição não alinhar com a brita
    float k = ntSampleGrad(uPomHeight, POM_ROT * xz * sK + 0.37, POM_ROT * pomGx * sK, POM_ROT * pomGy * sK, ni, uPomMean).a;
    d += pomW.x * ((1.0 - a) * ${f(AMP.asphalt)} + (1.0 - k) * ${f(AMP.cracks)});
  }
  if (pomW.y > 0.003) {
    const float sC = ${f(1 / POM_TILE.clay)};
    d += pomW.y * (1.0 - ntSampleGrad(uPomHeight, xz * sC, pomGx * sC, pomGy * sC, ni, uPomMean).g) * ${f(AMP.clay)};
  }
  if (pomW.z > 0.003) {
    const float sL = ${f(1 / POM_TILE.loose)};
    d += pomW.z * (1.0 - ntSampleGrad(uPomHeight, xz * sL, pomGx * sL, pomGy * sL, ni, uPomMean).b) * ${f(AMP.loose)};
  }
  if (pomW.w > 0.003) {
    // relva: o mesmo ruído das folhas que o detalhe de cor usa (tufos macios)
    d += pomW.w * (1.0 - ntSampleGrad(uDetail, xz * 2.6, pomGx * 2.6, pomGy * 2.6, ni, uDetailMean).r) * ${f(AMP.grass)};
  }
  if (pomWCarp > 0.003) {
    // alcatifa: quase lisa, só o rego das juntas dos rolos de 2 m
    float sd = abs(fract(xz.x / 2.0) - 0.5) * 2.0;
    d += pomWCarp * smoothstep(0.996, 1.0, sd) * pomSeamFade * ${f(AMP.carpetSeam)};
  }
  return d;
}`;

/**
 * Início do main (antes da cor): pesos dos pisos, ray march, normal e sombra.
 * Deixa `pomXZ` / `pomUv` prontos a usar em vez de `vSurfXZ` / `vMapUv`.
 */
export const POM_FRAGMENT_MAIN = /* glsl */ `
pomXZ = vSurfXZ;
pomUv = vMapUv;
{
  vec4 c0 = texture2D(uClassMap, vMapUv);
  pomW = vec4(c0.r, max(0.0, 1.0 - c0.r - c0.g - c0.b - c0.a), c0.a, c0.b);
  pomWCarp = c0.g;
  pomGx = dFdx(vSurfXZ);
  pomGy = dFdy(vSurfXZ);
  pomUgx = dFdx(vMapUv);
  pomUgy = dFdy(vMapUv);
  pomSeamFade = 1.0 - smoothstep(0.02, 0.08, fwidth(vSurfXZ.x / 2.0) * 2.0);
  vec3 toCam = cameraPosition - vPomWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  // esbate-se ao longe e com a vista rasante (onde só daria cintilação e custo)
  pomFade = (1.0 - smoothstep(${f(POM_NEAR)}, ${f(POM_FAR)}, dist)) * smoothstep(0.03, 0.14, V.y);
  float dMax = dot(pomW, vec4(${f(AMP.asphalt + AMP.cracks + POM_MACRO.asphalt * MACRO_GAIN)}, ${f(AMP.clay + POM_MACRO.clay * MACRO_GAIN)},
      ${f(AMP.loose + POM_MACRO.loose * MACRO_GAIN)}, ${f(AMP.grass + POM_MACRO.grass * MACRO_GAIN)})) + pomWCarp * ${f(AMP.carpetSeam)};
  dMax *= pomFade;
  if (gl_FrontFacing && pomFade > 0.01 && dMax > 1e-5) {
    vec2 tg = normalize(vPomDir);
    vec2 lf = vec2(tg.y, -tg.x);
    // de metros no plano para UV (u ao longo da pista, v de través a partir da esquerda)
    #define POM_TO_UV(o) vec2(dot(o, tg) * uPomUvPerM.x, -dot(o, lf) * uPomUvPerM.y)
    // deslocamento no plano por metro de profundidade (o raio entra no piso)
    vec2 dirXZ = -V.xz / max(V.y, 0.12);
    vec2 dirUv = POM_TO_UV(dirXZ);
    float n = floor(mix(5.0, 14.0, 1.0 - V.y) * mix(0.6, 1.0, pomFade));
    float layer = dMax / n;
    float rayD = 0.0;
    float surfD = pomDepth(vSurfXZ, vMapUv) * pomFade;
    float prevRay = 0.0;
    float prevSurf = surfD;
    for (int i = 0; i < 14; i++) {
      if (rayD >= surfD || float(i) >= n) break;
      prevRay = rayD;
      prevSurf = surfD;
      rayD += layer;
      surfD = pomDepth(vSurfXZ + dirXZ * rayD, vMapUv + dirUv * rayD) * pomFade;
    }
    float hitD = rayD;
    if (rayD >= surfD && rayD > 0.0) {
      // interseção entre os dois últimos passos (as duas retas cruzam-se)
      float a = rayD - surfD;
      float b = prevSurf - prevRay;
      hitD = mix(prevRay, rayD, b / max(a + b, 1e-7));
    }
    pomXZ = vSurfXZ + dirXZ * hitD;
    pomUv = vMapUv + dirUv * hitD;

    // normal do campo de alturas (diferenças finitas à escala do píxel)
    float e = clamp(max(length(pomGx), length(pomGy)), 0.0015, 0.02);
    float d0 = pomDepth(pomXZ, pomUv) * pomFade;
    float dx = pomDepth(pomXZ + vec2(e, 0.0), pomUv + POM_TO_UV(vec2(e, 0.0))) * pomFade;
    float dz = pomDepth(pomXZ + vec2(0.0, e), pomUv + POM_TO_UV(vec2(0.0, e))) * pomFade;
    pomGrad = vec2(dx - d0, dz - d0) / e;
    pomCavity = d0 / max(dMax, 1e-6);

    // sombra própria: raio curto do ponto de impacto para o sol
    if (uPomSun.y > 0.05 && d0 > 1e-5) {
      vec2 sXZ = uPomSun.xz / uPomSun.y;
      vec2 sUv = POM_TO_UV(sXZ);
      float occ = 0.0;
      for (int j = 1; j <= 3; j++) {
        float up = d0 * float(j) / 4.0;
        float sd = pomDepth(pomXZ + sXZ * up, pomUv + sUv * up) * pomFade;
        occ = max(occ, (d0 - up) - sd);
      }
      pomShadow = 1.0 - clamp(occ / max(dMax * 0.2, 1e-6), 0.0, 1.0) * 0.7;
    }
    #undef POM_TO_UV
  }
}`;

/** depois da cor: um pouco mais escuro no fundo das cavidades */
export const POM_FRAGMENT_COLOR = /* glsl */ `
diffuseColor.rgb *= 1.0 - pomCavity * 0.2;`;

/** depois das luzes: a sombra própria tira só luz direta do sol */
export const POM_FRAGMENT_LIGHT = /* glsl */ `
reflectedLight.directDiffuse *= pomShadow;
reflectedLight.directSpecular *= pomShadow;`;
