import * as THREE from 'three';
import { fbm, mulberry32 } from '../textures';

/**
 * Materiais PBR dos edifícios e do equipamento do recinto.
 *
 * Cada material é um mosaico procedimental sem costuras (cor base em tons de
 * cinzento, mapa de normais e rugosidade) com UV em metros: a cor final vem da
 * cor por vértice (tinta da parede, telhado...), que também traz a oclusão de
 * ambiente cozida (junto ao chão, nos vãos, debaixo dos beirais). Por cima, um
 * desgaste em espaço do mundo (manchas grandes, escorrências verticais debaixo
 * das janelas e do beiral, sujidade junto ao chão) tira a repetição e a cor de
 * "acabado de pintar". As texturas são geradas uma vez e partilhadas entre pistas.
 */
export type FacMat =
  | 'render' // reboco pintado
  | 'cladding' // chapa perfilada (paredes de pavilhões e boxes)
  | 'block' // bloco de betão à vista
  | 'brick' // tijolo à vista
  | 'roofSheet' // chapa ondulada de cobertura
  | 'tiles' // telha lusa
  | 'shutter' // estore / porta de enrolar
  | 'concrete' // betão (soco, passeios, degraus)
  | 'membrane' // cobertura plana (tela com godo)
  | 'glass'
  | 'metal' // alumínio, aço galvanizado
  | 'paint' // aço pintado, plásticos rígidos
  | 'rubber' // borracha, plásticos foscos
  | 'wood'
  | 'fabric'; // lona das tendas (dupla face)

interface MatSpec {
  /** metros por mosaico */
  tile: number;
  size: number;
  roughness: number;
  metalness: number;
  /** intensidade do relevo do mapa de normais */
  bump: number;
  /** quanto o desgaste (escorrências e sujidade) aparece */
  weather: number;
  gen?: (s: number, rnd: () => number) => { h: Float32Array; a: Float32Array; r: Float32Array };
}

const SPECS: Record<FacMat, MatSpec> = {
  render: { tile: 2.5, size: 256, roughness: 0.92, metalness: 0, bump: 1.6, weather: 1, gen: genRender },
  cladding: { tile: 1.0, size: 256, roughness: 0.5, metalness: 0.35, bump: 6, weather: 0.7, gen: genCladding },
  block: { tile: 1.2, size: 256, roughness: 0.95, metalness: 0, bump: 3, weather: 1, gen: genBlock },
  brick: { tile: 0.96, size: 256, roughness: 0.9, metalness: 0, bump: 3, weather: 0.8, gen: genBrick },
  roofSheet: { tile: 1.0, size: 256, roughness: 0.55, metalness: 0.45, bump: 7, weather: 0.6, gen: genRoofSheet },
  tiles: { tile: 1.2, size: 256, roughness: 0.8, metalness: 0, bump: 8, weather: 0.6, gen: genTiles },
  shutter: { tile: 1.0, size: 128, roughness: 0.45, metalness: 0.4, bump: 5, weather: 0.6, gen: genShutter },
  concrete: { tile: 3.0, size: 256, roughness: 0.93, metalness: 0, bump: 1.5, weather: 0.9, gen: genConcrete },
  membrane: { tile: 2.0, size: 256, roughness: 0.97, metalness: 0, bump: 2.5, weather: 0.3, gen: genMembrane },
  glass: { tile: 1, size: 0, roughness: 0.04, metalness: 0.85, bump: 0, weather: 0.25 },
  metal: { tile: 1, size: 0, roughness: 0.35, metalness: 0.85, bump: 0, weather: 0.4 },
  paint: { tile: 1, size: 0, roughness: 0.5, metalness: 0.1, bump: 0, weather: 0.5 },
  rubber: { tile: 1, size: 0, roughness: 0.9, metalness: 0, bump: 0, weather: 0.2 },
  fabric: { tile: 0.5, size: 128, roughness: 0.88, metalness: 0, bump: 1.2, weather: 0.35, gen: genFabric },
  wood: { tile: 1.5, size: 128, roughness: 0.85, metalness: 0, bump: 2, weather: 0.8, gen: genWood },
};

export const FAC_MATS = Object.keys(SPECS) as FacMat[];

const cache = new Map<FacMat, THREE.MeshStandardMaterial>();

/** material partilhado (não o descartar: é reutilizado entre pistas) */
export function facMaterial(m: FacMat): THREE.MeshStandardMaterial {
  let mat = cache.get(m);
  if (mat) return mat;
  const s = SPECS[m];
  mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: s.roughness, metalness: s.metalness });
  if (m === 'fabric') mat.side = THREE.DoubleSide;
  if (m === 'glass') {
    mat.envMapIntensity = 1.4;
  }
  if (s.gen && typeof document !== 'undefined') {
    const { h, a, r } = s.gen(s.size, mulberry32(FAC_MATS.indexOf(m) * 31 + 7));
    const rep = 1 / s.tile;
    mat.map = dataTex(grey(a, s.size), s.size, rep, true);
    mat.normalMap = dataTex(heightToNormal(h, s.size, s.bump), s.size, rep, false);
    mat.roughnessMap = dataTex(grey(r, s.size), s.size, rep, false);
  }
  addWeathering(mat, s.weather);
  mat.userData.shared = true;
  cache.set(m, mat);
  return mat;
}

/** desgaste em espaço do mundo, no fim do cálculo da cor base e da rugosidade */
function addWeathering(mat: THREE.MeshStandardMaterial, amount: number): void {
  if (amount <= 0) return;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWeather = { value: amount };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSplash;\nvarying vec3 vFacW;\nvarying vec3 vFacN;\nvarying float vSplash;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
  {
    vec4 fw = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      fw = instanceMatrix * fw;
    #endif
    vFacW = (modelMatrix * fw).xyz;
    vFacN = normalize(mat3(modelMatrix) * objectNormal);
    vSplash = aSplash;
  }`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vFacW;
varying vec3 vFacN;
varying float vSplash;
uniform float uWeather;
float facHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float facNoise(vec2 x) {
  vec2 i = floor(x); vec2 f = fract(x); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(facHash(i), facHash(i + vec2(1.0, 0.0)), u.x), mix(facHash(i + vec2(0.0, 1.0)), facHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float facGrime = 0.0;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  {
    // coordenada horizontal ao longo da superfície (paredes viradas a x ou a z)
    float hz = abs(vFacN.x) > abs(vFacN.z) ? vFacW.z : vFacW.x;
    float vert = 1.0 - abs(vFacN.y);
    // manchas grandes (tom) e escorrências verticais (paredes)
    float macro = facNoise(vFacW.xz * 0.07 + vFacW.y * 0.05) * 0.6 + facNoise(vFacW.xz * 0.31 + vFacW.y * 0.2) * 0.4;
    float streak = facNoise(vec2(hz * 2.3, vFacW.y * 0.18)) * facNoise(vec2(hz * 7.1, vFacW.y * 0.6 + 3.0));
    streak = smoothstep(0.24, 0.6, streak) * vert;
    // sujidade junto ao chão (salpicos da chuva)
    float splash = vSplash * (0.6 + 0.4 * facNoise(vec2(hz * 5.0, vFacW.y * 9.0)));
    facGrime = clamp((streak * 0.45 + splash * 0.55 + (macro - 0.5) * 0.35) * uWeather, -0.25, 1.0);
    vec3 dirt = vec3(0.33, 0.30, 0.26) * dot(diffuseColor.rgb, vec3(0.333));
    diffuseColor.rgb = mix(diffuseColor.rgb, dirt, clamp(facGrime, 0.0, 1.0) * 0.32);
    diffuseColor.rgb *= 1.0 - clamp(-facGrime, 0.0, 1.0) * 0.25 + (macro - 0.5) * 0.08 * uWeather;
  }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor + facGrime * 0.25, 0.02, 1.0);`,
      );
  };
  mat.customProgramCacheKey = () => `fac-weather-${amount}`;
}

// ---------------------------------------------------------------------------
// geração dos mosaicos: h = altura (relevo), a = cor base (0..1), r = rugosidade

function genRender(s: number, rnd: () => number) {
  const fine = fbm(s, 64, 2, rnd() * 1e6, 0.6);
  const mid = fbm(s, 8, 4, rnd() * 1e6, 0.55);
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  for (let i = 0; i < s * s; i++) {
    const grain = fine[i] - 0.5;
    // reboco "areado": grão fino com pequenas crateras
    const pit = rnd() < 0.01 ? -0.6 : 0;
    h[i] = grain * 0.6 + pit * 0.4 + (mid[i] - 0.5) * 0.3;
    a[i] = 0.97 + grain * 0.08 + (mid[i] - 0.5) * 0.1 + pit * 0.06;
    r[i] = 0.9 + grain * 0.1;
  }
  return { h, a, r };
}

function genCladding(s: number) {
  // chapa trapezoidal: 4 nervuras por metro, u ao longo da parede
  const mid = fbm(s, 4, 3, 11, 0.5);
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const p = ((x / s) * 4) % 1;
      // trapézio: crista 0.25, flancos 0.15
      const t = p < 0.3 ? 0 : p < 0.42 ? (p - 0.3) / 0.12 : p < 0.66 ? 1 : p < 0.78 ? 1 - (p - 0.66) / 0.12 : 0;
      const micro = ((x / s) * 32) % 1 < 0.5 ? 0.04 : 0;
      h[i] = t + micro;
      a[i] = 0.92 + (mid[i] - 0.5) * 0.08 - (t > 0 && t < 1 ? 0.04 : 0);
      r[i] = 0.45 + (mid[i] - 0.5) * 0.2;
    }
  }
  return { h, a, r };
}

function genBlock(s: number, rnd: () => number) {
  // blocos 0,4 × 0,2 m em fiadas desencontradas: 3 × 6 num mosaico de 1,2 m
  const fine = fbm(s, 48, 3, rnd() * 1e6, 0.6);
  const tone = new Float32Array(18).map(() => rnd());
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  const bw = s / 3;
  const bh = s / 6;
  for (let y = 0; y < s; y++) {
    const row = Math.floor(y / bh);
    const off = row % 2 ? bw / 2 : 0;
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const xx = (x + off) % s;
      const col = Math.floor(xx / bw);
      const jx = Math.min(xx % bw, bw - (xx % bw));
      const jy = Math.min(y % bh, bh - (y % bh));
      const joint = Math.min(jx, jy) < 2.2 ? 1 : 0;
      const g = fine[i] - 0.5;
      h[i] = joint ? -0.6 : g * 0.5;
      a[i] = joint ? 0.72 : 0.82 + g * 0.2 + (tone[(row * 3 + col) % 18] - 0.5) * 0.08;
      r[i] = 0.95;
    }
  }
  return { h, a, r };
}

function genBrick(s: number, rnd: () => number) {
  // tijolo 0,24 × 0,075 m (com junta): 4 × 12 num mosaico de 0,96 m
  const fine = fbm(s, 64, 3, rnd() * 1e6, 0.6);
  const tone = new Float32Array(48).map(() => rnd());
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  const bw = s / 4;
  const bh = s / 12;
  for (let y = 0; y < s; y++) {
    const row = Math.floor(y / bh);
    const off = row % 2 ? bw / 2 : 0;
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const xx = (x + off) % s;
      const col = Math.floor(xx / bw);
      const jx = Math.min(xx % bw, bw - (xx % bw));
      const jy = Math.min(y % bh, bh - (y % bh));
      const joint = Math.min(jx, jy) < 1.6;
      const g = fine[i] - 0.5;
      h[i] = joint ? -0.7 : g * 0.6;
      a[i] = joint ? 1.05 : 0.78 + g * 0.25 + (tone[(row * 4 + col) % 48] - 0.5) * 0.28;
      r[i] = joint ? 0.98 : 0.86 + g * 0.1;
    }
  }
  return { h, a, r };
}

function genRoofSheet(s: number) {
  // chapa ondulada: 13 ondas por metro... (76 mm): 13 no mosaico; u na largura da chapa
  const mid = fbm(s, 4, 3, 23, 0.5);
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const w = Math.sin((x / s) * Math.PI * 2 * 8);
      h[i] = w * 0.5 + 0.5;
      const lap = Math.abs(((y / s) * 1) % 1 - 0.5) > 0.495 ? -0.05 : 0;
      a[i] = 0.9 + w * 0.03 + (mid[i] - 0.5) * 0.12 + lap;
      r[i] = 0.5 + (mid[i] - 0.5) * 0.3;
    }
  }
  return { h, a, r };
}

function genTiles(s: number, rnd: () => number) {
  // telha lusa: canudos de 0,2 m, fiadas de 0,4 m (6 × 3 no mosaico de 1,2 m)
  const fine = fbm(s, 32, 3, rnd() * 1e6, 0.6);
  const tone = new Float32Array(18).map(() => rnd());
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  const tw = s / 6;
  const th = s / 3;
  for (let y = 0; y < s; y++) {
    const row = Math.floor(y / th);
    const fy = (y % th) / th;
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const col = Math.floor(x / tw);
      const fx = (x % tw) / tw;
      const wave = Math.sin(fx * Math.PI);
      // cada telha cobre a de baixo: degrau no fundo da fiada
      const step = fy * 0.35;
      const g = fine[i] - 0.5;
      h[i] = wave * 0.8 + step + g * 0.1;
      const t = tone[(row * 6 + col) % 18];
      a[i] = 0.72 + wave * 0.2 + (t - 0.5) * 0.3 + g * 0.1 - (fy < 0.06 ? 0.25 : 0);
      r[i] = 0.75 + g * 0.2;
    }
  }
  return { h, a, r };
}

function genShutter(s: number) {
  // lâminas de 8 cm, horizontais: 12,5 por metro
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  for (let y = 0; y < s; y++) {
    const p = ((y / s) * 12.5) % 1;
    const prof = Math.sin(p * Math.PI);
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      h[i] = prof;
      a[i] = 0.88 + prof * 0.1 - (p < 0.08 ? 0.3 : 0);
      r[i] = 0.42;
    }
  }
  return { h, a, r };
}

function genConcrete(s: number, rnd: () => number) {
  const fine = fbm(s, 64, 2, rnd() * 1e6, 0.6);
  const mid = fbm(s, 6, 4, rnd() * 1e6, 0.55);
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  for (let i = 0; i < s * s; i++) {
    const pore = rnd() < 0.004 ? -1 : 0;
    const g = fine[i] - 0.5;
    h[i] = g * 0.4 + pore * 0.6 + (mid[i] - 0.5) * 0.2;
    a[i] = 0.86 + g * 0.08 + (mid[i] - 0.5) * 0.2 + pore * 0.15;
    r[i] = 0.92 - (mid[i] - 0.5) * 0.1;
  }
  return { h, a, r };
}

function genMembrane(s: number, rnd: () => number) {
  // godo (seixo) sobre a tela: pedrinhas claras e escuras
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  const mid = fbm(s, 8, 3, rnd() * 1e6, 0.5);
  for (let i = 0; i < s * s; i++) {
    const g = rnd();
    h[i] = g * 0.8;
    a[i] = 0.7 + (g - 0.5) * 0.5 + (mid[i] - 0.5) * 0.15;
    r[i] = 0.97;
  }
  return { h, a, r };
}

function genFabric(s: number, rnd: () => number) {
  // poliéster entrançado: trama fina em xadrez, com vincos suaves
  const mid = fbm(s, 4, 3, rnd() * 1e6, 0.5);
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const wx = Math.sin((x / s) * Math.PI * 2 * 48);
      const wy = Math.sin((y / s) * Math.PI * 2 * 48);
      const weave = (x >> 1) % 2 === (y >> 1) % 2 ? wx : wy;
      h[i] = weave * 0.15 + (mid[i] - 0.5) * 0.8;
      a[i] = 0.92 + weave * 0.03 + (mid[i] - 0.5) * 0.1;
      r[i] = 0.85;
    }
  }
  return { h, a, r };
}

function genWood(s: number, rnd: () => number) {
  const fine = fbm(s, 8, 4, rnd() * 1e6, 0.6);
  const h = new Float32Array(s * s);
  const a = new Float32Array(s * s);
  const r = new Float32Array(s * s);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      // tábuas de 0,15 m ao longo de u, veios ao longo de u
      const board = ((y / s) * 10) % 1;
      const gap = board < 0.05 ? 1 : 0;
      const grain = Math.sin((y / s) * 160 + fine[i] * 12) * 0.5 + 0.5;
      h[i] = gap ? -0.8 : grain * 0.2;
      a[i] = gap ? 0.4 : 0.78 + grain * 0.15 + (fine[i] - 0.5) * 0.2;
      r[i] = 0.85;
    }
  }
  return { h, a, r };
}

// ---------------------------------------------------------------------------

function grey(v: Float32Array, s: number): Uint8Array {
  const out = new Uint8Array(s * s * 4);
  for (let i = 0; i < s * s; i++) {
    const c = Math.max(0, Math.min(255, v[i] * 255));
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = c;
    out[i * 4 + 3] = 255;
  }
  return out;
}

function heightToNormal(h: Float32Array, s: number, k: number): Uint8Array {
  const out = new Uint8Array(s * s * 4);
  const at = (x: number, y: number) => h[((y + s) % s) * s + ((x + s) % s)];
  // k em "unidades de altura por pixel", escalado ao tamanho
  const kk = (k * s) / 256;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * kk * 0.5;
      const dy = (at(x, y + 1) - at(x, y - 1)) * kk * 0.5;
      // v cresce para cima na textura (flipY = false: linha 0 = v 0)
      const nx = -dx;
      const ny = -dy;
      const nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * s + x) * 4;
      out[i] = ((nx / l) * 0.5 + 0.5) * 255;
      out[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      out[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

function dataTex(data: Uint8Array, s: number, rep: number, srgb: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(data, s, s, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rep, rep);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
