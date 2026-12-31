import * as THREE from 'three';

/**
 * Vento do recinto, partilhado por tudo o que mexe com ele: bandeiras, manga de
 * vento, copas das árvores, tufos de relva e o pó.
 *
 * - direção média fixa (de onde vem o pó desde sempre), com um vaivém lento de
 *   ±20° (o vento real nunca sopra sempre do mesmo sítio)
 * - velocidade média ~4 m/s (brisa moderada, escala de Beaufort 3) e rajadas: uma soma
 *   de senos lentos, entre ~15% e 100% da força
 * - as rajadas andam pelo recinto à velocidade do vento: o shader avalia a mesma
 *   função com o tempo atrasado pela distância ao longo da direção do vento, por isso
 *   uma rajada vê-se a passar pelas árvores umas a seguir às outras e chega às
 *   bandeiras depois (e não é tudo a abanar em uníssono)
 *
 * O CPU (`windGustAt`, `WIND.gust`) e o GPU (`WIND_GLSL`) usam a mesma função.
 * `updateWind(dt)` uma vez por imagem; os materiais ligam-se aos uniforms partilhados
 * de `WIND_UNIFORMS` (os mesmos objetos: basta atualizar aqui).
 *
 * `?wind=0` desliga (tudo parado), `?wind=<m/s>` muda a velocidade média.
 */

/** direção média (de onde o pó sempre derivou: +X e um pouco +Z), normalizada */
const BASE_DIR = new THREE.Vector2(0.32, 0.14).normalize();

function urlSpeed(): number {
  if (typeof location === 'undefined') return 4;
  const v = new URLSearchParams(location.search).get('wind');
  if (v == null) return 4;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 15) : 4;
}

/** força relativa da rajada (0,12–1) no instante t (s); igual ao `windGustAt` do GLSL */
export function windGustAt(t: number): number {
  const g = 0.55 + 0.25 * Math.sin(0.37 * t) + 0.15 * Math.sin(1.13 * t + 1) + 0.08 * Math.sin(2.9 * t + 2);
  return Math.min(1, Math.max(0.12, g));
}

/** ângulo (rad) do vaivém da direção no instante t */
function dirWobble(t: number): number {
  return 0.22 * Math.sin(0.11 * t) + 0.12 * Math.sin(0.43 * t + 2);
}

/** estado atual (para o CPU: pó, som, ...) */
export const WIND = {
  /** velocidade média (m/s) */
  speed: urlSpeed(),
  /** tempo do vento (s), corre sempre (também em pausa: o recinto não congela) */
  time: 0,
  /** direção atual (para onde sopra), normalizada, no plano XZ */
  dir: BASE_DIR.clone(),
  /** força da rajada aqui e agora (0,12–1) */
  gust: windGustAt(0),
};

export const WIND_UNIFORMS = {
  uWindTime: { value: 0 },
  uWindDir: { value: BASE_DIR.clone() },
  uWindSpeed: { value: WIND.speed },
};

/** avança o vento (uma vez por imagem) */
export function updateWind(dt: number): void {
  WIND.time += Math.min(dt, 0.1);
  const a = dirWobble(WIND.time);
  const c = Math.cos(a);
  const s = Math.sin(a);
  WIND.dir.set(BASE_DIR.x * c - BASE_DIR.y * s, BASE_DIR.x * s + BASE_DIR.y * c);
  WIND.gust = windGustAt(WIND.time);
  WIND_UNIFORMS.uWindTime.value = WIND.time;
  WIND_UNIFORMS.uWindDir.value.copy(WIND.dir);
  WIND_UNIFORMS.uWindSpeed.value = WIND.speed;
}

/** velocidade do vento (m/s, mundo XZ) aqui e agora, com a rajada */
export function windVelocity(out: { x: number; z: number }): { x: number; z: number } {
  const v = WIND.speed * WIND.gust;
  out.x = WIND.dir.x * v;
  out.z = WIND.dir.y * v;
  return out;
}

/** declarações GLSL (vertex shader): uniforms e a rajada num ponto do mundo */
export const WIND_GLSL = /* glsl */ `
uniform float uWindTime;
uniform vec2 uWindDir;
uniform float uWindSpeed;
float windGustAt(float t) {
  return clamp(0.55 + 0.25 * sin(0.37 * t) + 0.15 * sin(1.13 * t + 1.0) + 0.08 * sin(2.9 * t + 2.0), 0.12, 1.0);
}
// a rajada chega a cada ponto à velocidade do vento (frentes perpendiculares à direção)
float windGust(vec2 xz) {
  return windGustAt(uWindTime - dot(xz, uWindDir) / max(uWindSpeed, 1.0));
}
float windHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`;

export type SwayKind = 'tree' | 'leaves' | 'grass';

/**
 * Código do vertex shader (depois de `begin_vertex`) que dobra a geometria com o
 * vento, em espaço do mundo, e devolve o deslocamento ao espaço do objeto (assim a
 * normal, a sombra e o resto do three ficam coerentes).
 *  - tree: o tronco e a copa dobram como uma viga (∝ altura²), com balanço lento;
 *    a base não se mexe
 *  - leaves: o mesmo, mais o tremor das folhas (alta frequência, por vértice)
 *  - grass: tufos baixos, dobram ∝ altura², mais depressa e com mais folga
 * A altura conta a partir de y = 0 (o chão do recinto é plano).
 */
function swayCode(kind: SwayKind): string {
  const tree = kind !== 'grass';
  return /* glsl */ `
  {
    mat4 wM = modelMatrix;
    #ifdef USE_INSTANCING
    wM = modelMatrix * instanceMatrix;
    #endif
    vec3 wP = (wM * vec4(transformed, 1.0)).xyz;
    vec3 org3 = (wM * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vec2 org = org3.xz;
    // fase contínua no espaço: as partes de uma árvore (e os níveis de detalhe, com a
    // origem uns palmos ao lado) ficam quase em fase; árvores a metros umas das outras, não
    float ph = dot(org, vec2(0.61, 0.83));
    // altura acima da base do objeto (não do mundo: em encosta o chão não está em y = 0)
    float h = max(0.0, wP.y - max(org3.y, 0.0));
    float g = windGust(org);
    vec2 side = vec2(-uWindDir.y, uWindDir.x);
    vec3 d = vec3(0.0);
    ${
      tree
        ? `// viga: ~0,3 m no topo de uma árvore de 12 m numa rajada forte; balanço ~0,5 Hz
    float bend = uWindSpeed * h * h * 0.00055 * (0.45 * g + 0.2 * g * sin(uWindTime * 1.6 + ph));
    float sway = uWindSpeed * h * h * 0.00018 * g * sin(uWindTime * 1.1 + ph * 1.7);
    d.xz = uWindDir * bend + side * sway;
    d.y = -0.4 * bend * bend / max(h, 1.0);`
        : `// erva: ~2 cm no topo de um tufo de 15 cm, a abanar a 1–2 Hz
    float bend = uWindSpeed * h * h * 0.22 * g * (0.65 + 0.35 * sin(uWindTime * (5.0 + 3.0 * g) + ph + dot(wP.xz, uWindDir) * 2.0));
    d.xz = uWindDir * bend + side * bend * 0.35 * sin(uWindTime * 3.3 + ph * 2.3);`
    }
    ${
      kind === 'leaves'
        ? `// tremor das folhas: pequeno, rápido e diferente em cada vértice (cresce com a altura)
    vec3 q = wP * vec3(3.1, 2.3, 4.7);
    float lf = uWindSpeed * g * 0.004 * min(h, 8.0);
    d += lf * vec3(sin(uWindTime * 8.0 + q.x + q.y), sin(uWindTime * 9.7 + q.y + q.z) * 0.6, sin(uWindTime * 7.3 + q.z + q.x));`
        : ''
    }
    transformed += inverse(mat3(wM)) * d;
  }`;
}

/** aplica o balanço a um shader (num `onBeforeCompile`, antes ou depois de outros remendos) */
export function applyWindSway(shader: { uniforms: Record<string, THREE.IUniform>; vertexShader: string }, kind: SwayKind): void {
  if (WIND.speed <= 0) return;
  Object.assign(shader.uniforms, WIND_UNIFORMS);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + WIND_GLSL)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + swayCode(kind));
}

/** junta o balanço ao `onBeforeCompile` que o material já tenha (e à chave do programa) */
export function addWindSway(mat: THREE.Material, kind: SwayKind): void {
  if (WIND.speed <= 0) return;
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  const own = prevKey !== THREE.Material.prototype.customProgramCacheKey;
  const key0 = own ? '' : prev.toString();
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    applyWindSway(shader, kind);
  };
  mat.customProgramCacheKey = () => `${own ? prevKey.call(mat) : key0}|wind-${kind}`;
}
