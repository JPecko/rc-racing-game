import * as THREE from 'three';
import { tune, tuneEnabled } from '../kart/tuning';

/**
 * Materiais fisicamente plausíveis (luz fotorrealista, parte C): valores de
 * referência por classe de material, parâmetros afináveis com `?tune` e os
 * bocados de GLSL partilhados pelos shaders dos veículos e da pista.
 *
 * Regras (o que o resto do código assume):
 *  - albedo em espaço linear: asfalto 0,05–0,12, relva 0,1–0,25, tinta branca
 *    ~0,75, borracha de pneu 0,03–0,05; nenhum dielétrico abaixo de ~0,02 nem
 *    acima de ~0,85 (só a neve e o giz fresco passam disso)
 *  - metais: metalness 1, a "cor" é o F0 (alumínio ~#d6d8db, aço mais escuro);
 *    sem difusa. Tintas metalizadas: metalness = cobertura média dos flocos (~0,2)
 *  - dielétricos: F0 ≈ 0,04 (ior 1,5); vidro e policarbonato ~0,05
 *  - rugosidade nunca 0 (o mínimo dos metais polidos é ~0,05): nada de espelhos
 *  - emissivo só no que emite luz (LED, LCD, lâmpadas acesas)
 *  - sem `envMapIntensity` à mão: com `envMap` nulo o three.js usa sempre o
 *    `scene.environmentIntensity`; a sonda dos reflexos segue esse valor
 */

/** pinturas: carroçaria do RC, carenagem do kart, casca do capacete, fato */
export const PAINT = {
  albedoMax: tune('materiais · pintura', 'albedo máximo (linear)', 0.8, 0.5, 1),
  albedoMin: tune('materiais · pintura', 'albedo mínimo (linear)', 0.025, 0, 0.1),
  baseRough: tune('materiais · pintura', 'base: rugosidade', 0.4, 0.15, 0.8),
  metallic: tune('materiais · pintura', 'metalizado (cobertura dos flocos)', 0.2, 0, 0.8),
  flakes: tune('materiais · pintura', 'flocos visíveis', 1, 0, 1),
  coatRough: tune('materiais · pintura', 'verniz: rugosidade', 0.045, 0.01, 0.3),
  helmetCoatRough: tune('materiais · pintura', 'capacete: verniz', 0.05, 0.01, 0.3),
  helmetBaseRough: tune('materiais · pintura', 'capacete: base', 0.4, 0.15, 0.9),
  bodyRough: tune('materiais · pintura', 'carenagem PE: rugosidade', 0.38, 0.15, 0.8),
};

/** metais e dielétricos escuros das peças (uber-material do kart, peças do RC) */
export const METAL = {
  roughMin: tune('materiais · metal', 'rugosidade mínima', 0.06, 0.02, 0.3),
  f0Min: tune('materiais · metal', 'F0 mínimo (óxido/anodizado preto)', 0.045, 0.02, 0.2),
  f0Max: tune('materiais · metal', 'F0 máximo', 0.95, 0.6, 1),
  darkMin: tune('materiais · metal', 'plástico/borracha: albedo mínimo', 0.025, 0, 0.08),
};

/** viseira do capacete (policarbonato fumado / espelhado) e vidro do painel */
export const VISOR = {
  transmission: tune('materiais · viseira', 'transmissão (fumado)', 0.22, 0.02, 0.9),
  mirrorTransmission: tune('materiais · viseira', 'transmissão (espelhado)', 0.14, 0.02, 0.9),
  mirrorF0: tune('materiais · viseira', 'F0 do espelhado (iridium)', 0.32, 0.05, 0.8),
  rough: tune('materiais · viseira', 'rugosidade', 0.035, 0.01, 0.3),
  dust: tune('materiais · viseira', 'pó e riscos', 0.6, 0, 1.5),
};

/** pista e recinto */
export const TRACK = {
  asphaltMicro: tune('materiais · pista', 'asfalto: microrrugosidade', 0.2, 0, 0.5),
  asphaltAlbedo: tune('materiais · pista', 'asfalto: variação do albedo', 1, 0, 2),
  roughMin: tune('materiais · pista', 'rugosidade mínima', 0.3, 0.1, 0.8),
  kerbRough: tune('materiais · pista', 'corretores: rugosidade', 0.42, 0.15, 0.9),
};

/** uniforme que lê sempre o valor atual de um parâmetro (o three.js lê `.value` a cada desenho) */
export function tunedUniform(p: { value: number }): THREE.IUniform<number> {
  return {
    get value() {
      return p.value;
    },
    set value(_v: number) {
      /* só de leitura: muda-se no painel */
    },
  };
}

/** uniformes partilhados pelos shaders que usam {@link PHYS_GLSL} */
export const physUniforms = {
  uAlbMax: tunedUniform(PAINT.albedoMax),
  uAlbMin: tunedUniform(PAINT.albedoMin),
  uF0Min: tunedUniform(METAL.f0Min),
  uF0Max: tunedUniform(METAL.f0Max),
  uDarkMin: tunedUniform(METAL.darkMin),
  uMetalRoughMin: tunedUniform(METAL.roughMin),
};

/**
 * Funções GLSL (pôr depois de `#include <common>`):
 *  - physPaint: limita o albedo de uma tinta/pigmento sem mudar o tom (cores
 *    saturadas como #ff0000 dariam albedo 1 no vermelho: nenhuma tinta reflete tudo)
 *  - physDiel / physMetal: albedo de um dielétrico (≥ mínimo) e F0 de um metal (entre o
 *    mínimo de um óxido e o máximo da prata)
 */
export const PHYS_GLSL = /* glsl */ `
uniform float uAlbMax;
uniform float uAlbMin;
uniform float uF0Min;
uniform float uF0Max;
uniform float uDarkMin;
uniform float uMetalRoughMin;
vec3 physPaint( vec3 c ) {
  float m = max( max( c.r, c.g ), max( c.b, 1e-4 ) );
  return max( c * min( 1.0, uAlbMax / m ), vec3( uAlbMin ) );
}
vec3 physDiel( vec3 c ) {
  float m = max( max( c.r, c.g ), max( c.b, 1e-4 ) );
  return max( c * min( 1.0, uAlbMax / m ), vec3( uDarkMin ) );
}
vec3 physMetal( vec3 c ) {
  float m = max( max( c.r, c.g ), max( c.b, 1e-4 ) );
  return clamp( c * min( 1.0, uF0Max / m ), vec3( uF0Min ), vec3( 1.0 ) );
}
`;

/** junta {@link physUniforms} aos uniformes de um shader */
export function addPhysUniforms(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, physUniforms);
}

// ---------------------------------------------------------------------------
// afinação dos parâmetros embutidos do three.js (rugosidade, verniz, ...)

type Binder = { ref: WeakRef<THREE.Material>; apply: (m: THREE.Material) => void };
const binders: Binder[] = [];

/**
 * Liga propriedades de um material a parâmetros afináveis: `apply` corre já e,
 * com `?tune`, a cada frame ({@link updateMaterialTuning}). Sem `?tune` não guarda nada.
 */
export function bindTuning<M extends THREE.Material>(m: M, apply: (m: M) => void): M {
  apply(m);
  if (tuneEnabled) binders.push({ ref: new WeakRef(m), apply: apply as (m: THREE.Material) => void });
  return m;
}

/** com `?tune`: aplica os valores dos deslizadores aos materiais ligados (chamar uma vez por frame) */
export function updateMaterialTuning(): void {
  if (!tuneEnabled) return;
  for (let i = binders.length - 1; i >= 0; i--) {
    const m = binders[i].ref.deref();
    if (!m) binders.splice(i, 1);
    else binders[i].apply(m);
  }
}

/** sRGB (0..1) → linear, para escrever valores físicos em texturas sRGB e cores */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** linear → sRGB (0..1) */
export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}
