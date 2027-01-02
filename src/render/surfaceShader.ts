import * as THREE from 'three';
import { detailTexture } from './textures';
import { TRACK, tunedUniform } from './light/materialPhys';
import {
  POM_FRAGMENT_COLOR,
  POM_FRAGMENT_DECL,
  POM_FRAGMENT_LIGHT,
  POM_FRAGMENT_MAIN,
  POM_VERTEX_DECL,
  POM_VERTEX_MAIN,
  pomUniforms,
  type PomInputs,
} from './fx/pomShader';
import { NO_TILE_GLSL, textureMean } from './fx/noTile';
import { FX } from './fx/settings';
import { GROUND_DAMAGE_GLSL, damageUniforms } from './groundDamage';
import { GD_COMMON_GLSL, GD_ON, GD_SOIL_GLSL, gdUniforms } from './ground/groundGlsl';

const WEAR_ON = FX.trackWear;

/**
 * Chão em PBR (`FX.groundDetail`) no material do relvado: declarações e a mistura de
 * materiais. O mapa do recinto (lido com a borda deformada por ruído: transições
 * orgânicas) diz onde há terra à vista (B) e pavimento (A); as clareiras da relva
 * (`gdCover`) também mostram terra. A passagem relva → terra faz-se pela altura do
 * solo (as pedras e os torrões aparecem primeiro, a relva fica nas covas). A terra tem
 * pedras acinzentadas, torrões, gravilha e, onde está seco, gretas; a relva perde o
 * verde artificial (o mesmo acerto que as lâminas de grassField.ts) e ganha palha nas
 * zonas secas. Perto da câmara a terra tem parallax (dois passos).
 */
const GROUND_GD_DECL = /* glsl */ `
${GD_COMMON_GLSL}
${GD_SOIL_GLSL}
uniform sampler2D uGdMask;
uniform vec3 uGdMaskTr;
GdSoil gdS;
float gdSoilW = 0.0;
float gdPaved = 0.0;
float gdDryV = 0.0;
float gdNear = 0.0;`;

/**
 * Piso da pista com o chão em PBR (`FX.groundDetail`):
 *  - terra batida e solta com os mapas do solo: pedras acinzentadas (mais na solta),
 *    torrões, gravilha e, na batida seca e fora da trajetória, gretas
 *  - relva sem o verde artificial (o mesmo acerto do relvado e das lâminas)
 *  - borda da fita do kart recortada aos bocados (o chão por baixo aparece nas falhas:
 *    relva e terra a entrar na berma) e uma faixa de pó e terra no asfalto junto à borda
 */
const TRACK_GD_DECL = /* glsl */ `
${GD_COMMON_GLSL}
${GD_SOIL_GLSL}
uniform float uEdgeRag;
GdSoil gdS;
float gdDryV = 0.0;
float gdNear = 1.0;
float gdLine = 0.0;
float gdEdgeDirt = 0.0;`;

const TRACK_GD_ALBEDO = /* glsl */ `
          {
            gdDryV = gdDry(xz);
            gdNear = 1.0 - smoothstep(25.0, 45.0, length(cameraPosition.xz - vSurfXZ));
            gdS = gdSoil(xz, surfNi);
            float dirtW = wClay + wLoose;
            vec3 c = diffuseColor.rgb;
            c *= mix(1.0, gdS.alb, dirtW * 0.85 * gdNear);
            float sl = dot(c, vec3(0.333));
            c = mix(c, vec3(sl) * vec3(1.04, 1.0, 0.95) * 1.25, gdS.stone * (wClay * 0.35 + wLoose * 0.7) * gdNear);
            c *= 1.0 - gdS.crack * gdDryV * wClay * (1.0 - gdLine) * 0.55 * gdNear;
            c *= mix(1.0, 0.8 + 0.5 * gdS.h, dirtW * 0.6 * gdNear);
            c = mix(c, gdGrade(c), wGrass);
            if (uEdgeRag > 0.0) {
              // distância (m) à borda da fita (v vai de 0 a 1 de través)
              vec2 uvE = vMapUv;
              float eD = min(uvE.y, 1.0 - uvE.y) * 2.0 * uTrackGeom.y;
              float n1 = gdNoise(vSurfXZ * 14.0) * 0.6 + gdNoise(vSurfXZ * 47.0) * 0.4;
              if (eD < uEdgeRag * smoothstep(0.25, 0.85, n1)) discard;
              // pó e terra trazidos pelas rodas e pelo vento, a esbater para dentro
              float n2 = gdNoise(vSurfXZ * 3.1 + 4.0) * 0.6 + gdNoise(vSurfXZ * 11.0) * 0.4;
              gdEdgeDirt = (1.0 - smoothstep(0.0, uEdgeRag * (1.5 + 5.0 * n2), eD - uEdgeRag * 0.3)) * smoothstep(0.2, 0.6, n2 + n1 * 0.3) * wAsph;
              c = mix(c, vec3(0.2, 0.16, 0.11) * (0.8 + 0.5 * gdS.alb), gdEdgeDirt * 0.7);
            }
            diffuseColor.rgb = c;
          }`;

const GROUND_GD_ALBEDO = /* glsl */ `
          {
            vec2 xz = vSurfXZ;
            vec3 Vw = cameraPosition - vec3(xz.x, vSurfY, xz.y);
            float camD = length(Vw);
            Vw /= max(camD, 1e-4);
            // mapa do recinto com a borda deformada (duas escalas de ruído)
            vec2 wv = (vec2(gdNoise(xz * 1.3 * uGdScale), gdNoise(xz * 1.3 * uGdScale + 9.2)) - 0.5) * 0.7
                    + (vec2(gdNoise(xz * 6.0 * uGdScale + 3.0), gdNoise(xz * 6.0 * uGdScale + 5.0)) - 0.5) * 0.16;
            vec2 muv = (xz + wv / uGdScale - uGdMaskTr.xy) / uGdMaskTr.z;
            vec4 m = (muv == clamp(muv, 0.0, 1.0)) ? texture2D(uGdMask, muv) : vec4(1.0, 0.0, 0.0, 0.0);
            gdPaved = smoothstep(0.35, 0.75, m.a);
            float cover = max(gdCover(xz), m.g);
            gdDryV = gdDry(xz);
            gdNear = 1.0 - smoothstep(uGdRelief.y * 0.6, uGdRelief.y, camD);
            // ao longe (mais de ~7× o alcance do parallax) o solo fica neutro: poupa as leituras
            gdS = GdSoil(0.4, 1.0, 0.0, 0.0, vec2(0.0), vec2(0.0));
            if (camD < uGdRelief.y * 7.0) {
              vec2 sxz = xz;
              if (gdNear > 0.0) sxz = gdParallax(xz, Vw, uGdRelief.x * gdNear, surfNi);
              gdS = gdSoil(sxz, surfNi);
            }
            float soilM = m.b;
            float bare = smoothstep(0.75, 0.1, cover);
            float sw = max(soilM, bare * 0.9) * (1.0 - gdPaved);
            gdSoilW = smoothstep(0.0, 1.0, clamp((sw - 0.5) * 2.2 + (gdS.h - 0.38) * 1.8 + 0.5, 0.0, 1.0)) * (1.0 - gdPaved);
            vec3 baked = diffuseColor.rgb;
            // relva: sem o verde de plástico; palha nas zonas secas; covas mais escuras
            vec3 grassC = gdGrade(baked);
            float lumG = dot(grassC, vec3(0.2126, 0.7152, 0.0722));
            grassC = mix(grassC, vec3(1.3, 1.02, 0.45) * lumG * 1.15, gdDryV * 0.3);
            grassC *= mix(1.0, 0.8 + 0.5 * gdS.h, 0.5 * gdNear);
            // por baixo da relva densa (perto da câmara) o chão vê-se entre as lâminas, à
            // sombra delas: mais escuro; esbate onde as lâminas encolhem até ao chão
            if (uGdGrassFar > 0.0) {
              float under = clamp((m.r - 0.5) * 2.5, 0.0, 1.0) * mix(0.3, 1.0, cover) * (1.0 - smoothstep(uGdGrassFar * 0.55, uGdGrassFar * 0.95, camD));
              grassC *= 1.0 - 0.42 * under;
            }
            // terra: a cor pintada (caminhos, bermas) ou, nas clareiras, terra castanha
            vec3 soilC = mix(vec3(0.2, 0.15, 0.095), baked, smoothstep(0.2, 0.8, soilM)) * gdS.alb;
            float sl = dot(soilC, vec3(0.333));
            soilC = mix(soilC, vec3(sl) * vec3(1.04, 1.0, 0.95) * 1.2, gdS.stone * 0.55);
            soilC *= mix(0.74, 1.1, gdDryV);
            float crackW = smoothstep(0.55, 1.0, gdDryV);
            soilC *= 1.0 - gdS.crack * crackW * 0.4;
            soilC *= 0.72 + 0.6 * gdS.h;
            diffuseColor.rgb = mix(mix(grassC, soilC, gdSoilW), baked, gdPaved);
          }`;

/**
 * Desgaste do asfalto no shader (FX.trackWear), nítido a qualquer distância:
 *  - remendos: retângulos de asfalto de outra idade, alinhados com a pista (cortados à
 *    serra), em coordenadas da pista (metros ao longo da volta e de través, das UV da
 *    fita). Um em cada ~3 troços de 14 m: meia faixa ou um retângulo de 0,7–2,5 m. Os
 *    novos são mais escuros e lisos; os velhos mais claros, oxidados e baços. A junta
 *    à volta é selada com betume (1,2 cm, preto e um pouco brilhante)
 *  - fissuras seladas ("tar snakes"): linhas de betume sinuosas, as curvas de nível de
 *    um ruído deformado em espaço do mundo, só em manchas (~25 m) da pista
 * As linhas são antisserrilhadas com fwidth e, quando ficam mais finas que um píxel,
 *  esbatem-se para a cobertura média (sem cintilação ao longe).
 */
function wearCode(UV: string, XZ: string): string {
  return /* glsl */ `
          if (wAsph > 0.01) {
            vec2 uvT = ${UV};
            float sM = uvT.x * uTrackGeom.x;
            float lat = uTrackGeom.y * (1.0 - 2.0 * uvT.y);
            float hwT = uTrackGeom.z;
            // remendos
            const float CELL = 14.0;
            float ci = floor(sM / CELL);
            float hA = ntHash(vec2(ci, 3.7));
            if (hA < 0.32) {
              float hB = ntHash(vec2(ci, 9.1)), hC = ntHash(vec2(ci, 15.3)), hD = ntHash(vec2(ci, 21.9));
              float len = 1.6 + hC * 3.9;
              float s0 = ci * CELL + 0.5 + hB * (CELL - 1.0 - len);
              float l0, l1;
              if (hD < 0.45) {
                // meia faixa (reparação de uma via inteira)
                if (hD < 0.225) { l0 = -0.15; l1 = hwT - 0.25; } else { l0 = -hwT + 0.25; l1 = 0.15; }
              } else {
                float w = 0.7 + fract(hD * 13.1) * 1.8;
                float c = (fract(hD * 7.3) - 0.5) * 2.0 * max(0.0, hwT - w * 0.5 - 0.3);
                l0 = c - w * 0.5;
                l1 = c + w * 0.5;
              }
              vec2 dd = vec2(abs(sM - (s0 + len * 0.5)) - len * 0.5, abs(lat - (l0 + l1) * 0.5) - (l1 - l0) * 0.5);
              float sd = length(max(dd, 0.0)) + min(max(dd.x, dd.y), 0.0);
              float aa = fwidth(sd) + 1e-4;
              float inside = 1.0 - smoothstep(-aa, aa, sd);
              const float SEAM = 0.012;
              float seam = (1.0 - smoothstep(SEAM - aa, SEAM + aa, abs(sd))) * min(1.0, SEAM * 2.0 / aa);
              bool fresh = fract(hA * 31.7) < 0.5;
              diffuseColor.rgb *= 1.0 + inside * wAsph * (fresh ? -0.28 : 0.14);
              // o velho, oxidado, fica também mais cinzento (menos betume à vista)
              if (!fresh) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.333))), inside * wAsph * 0.4);
              wearRoughAdd += inside * wAsph * (fresh ? -0.08 : 0.06);
              diffuseColor.rgb *= 1.0 - seam * wAsph * 0.6;
              wearSeal = max(wearSeal, seam * wAsph);
            }
            // linha branca junto às barreiras (no mapa só sem este efeito): tinta gasta, com
            // falhas onde se vê o asfalto e borracha por cima
            {
              float ws = uTrackGeom.w;
              float dl = abs(abs(lat) - (hwT - (uLineInset >= 0.0 ? uLineInset : 0.2 * ws)));
              float lhw = 0.026 * ws;
              float la = fwidth(dl) + 1e-4;
              float paint = (1.0 - smoothstep(lhw - la, lhw + la, dl)) * min(1.0, lhw * 2.0 / la) * wAsph;
              if (paint > 0.001) {
                vec2 xzL = ${XZ};
                float pn = ntNoise(xzL * 9.0) * 0.6 + ntNoise(xzL * 31.0) * 0.4;
                float pa = fwidth(pn) + 1e-4;
                float gone = 0.28 + 0.25 * ntNoise(xzL * 0.3 + 5.0);
                paint *= smoothstep(gone - pa, gone + pa, pn);
                float grime = 0.15 + 0.25 * ntNoise(xzL * 0.8 + 2.0);
                vec3 paintCol = vec3(0.74, 0.74, 0.70) * (1.0 - grime);
                diffuseColor.rgb = mix(diffuseColor.rgb, paintCol, paint);
                wearRoughAdd += paint * (0.5 - 0.84);
              }
            }
            // fissuras seladas: largura em metros (distância à curva de nível pelo gradiente)
            vec2 xzS = ${XZ};
            float dens = smoothstep(0.6, 0.78, ntNoise(xzS * 0.035 + 7.0));
            if (dens > 0.0) {
              float f0 = wearSnake(xzS);
              const float E = 0.04;
              vec2 gr = vec2(wearSnake(xzS + vec2(E, 0.0)) - f0, wearSnake(xzS + vec2(0.0, E)) - f0) / E;
              float dm = abs(f0 - 0.5) / max(length(gr), 1e-3);
              float hwS = 0.012 + 0.01 * ntNoise(xzS * 0.5);
              float pw = length(fwidth(xzS)) + 1e-5;
              float ln = (1.0 - smoothstep(hwS - pw, hwS + pw, dm)) * min(1.0, hwS * 2.0 / pw);
              ln *= dens * wAsph;
              diffuseColor.rgb *= 1.0 - ln * 0.55;
              wearSeal = max(wearSeal, ln);
            }
          }`;
}

/**
 * Remendo ("onBeforeCompile") para materiais de chão planos (o relvado à volta da pista):
 *  - detalhe em espaço do mundo a três escalas (grão, torrões, manchas), sem costuras
 *    nem dependência das UV
 *  - relevo fino: a normal é perturbada pelo gradiente do ruído (chão é horizontal,
 *    por isso basta trabalhar no plano XZ)
 *  - rugosidade a variar com o tom do mapa (trajetória mais escura = terra mais
 *    compactada e ligeiramente brilhante)
 *  - riscas de corte da relva (opcional)
 * O piso da pista usa `patchTrackSurfaceMaterial` (detalhe diferente por piso).
 */
export interface SurfaceShaderOptions {
  /** amplitude do grão fino, médio e das manchas grandes (fração do albedo) */
  fine: number;
  mid: number;
  coarse: number;
  /** escala (repetições por metro) de cada camada */
  fineScale?: number;
  midScale?: number;
  coarseScale?: number;
  /** intensidade do relevo */
  bump: number;
  /** quanto a rugosidade baixa nas zonas escuras do mapa (0 = nada) */
  roughFromMap?: number;
  /** riscas do corte da relva: direção (unitária) e largura (m) */
  stripes?: { dirX: number; dirZ: number; width: number; amount: number };
  /**
   * chão em PBR (`FX.groundDetail`): o mapa do recinto (grassField.buildGrassMask: B terra,
   * A pavimento), o seu canto e lado (x0, z0, lado) e a disciplina (escala dos padrões)
   */
  detail?: { mask: THREE.Texture; tr: THREE.Vector3; kart: boolean };
}

let sharedDetail: THREE.DataTexture | null = null;
export function sharedDetailTexture(): THREE.DataTexture {
  return (sharedDetail ??= detailTexture(256, 11));
}

export function patchSurfaceMaterial(mat: THREE.MeshStandardMaterial, o: SurfaceShaderOptions): void {
  const gd = GD_ON && !!o.detail;
  const uniforms = {
    uDetail: { value: sharedDetailTexture() },
    uDetailMean: { value: textureMean(sharedDetailTexture()) },
    uAmt: { value: new THREE.Vector3(o.fine, o.mid, o.coarse) },
    uScale: { value: new THREE.Vector3(o.fineScale ?? 1.6, o.midScale ?? 0.32, o.coarseScale ?? 0.045) },
    uBump: { value: o.bump },
    uRoughMap: { value: o.roughFromMap ?? 0 },
    uStripe: {
      value: new THREE.Vector4(o.stripes?.dirX ?? 1, o.stripes?.dirZ ?? 0, o.stripes?.width ?? 1, o.stripes?.amount ?? 0),
    },
    ...damageUniforms,
    ...(gd ? { ...gdUniforms(o.detail!.kart), uGdMask: { value: o.detail!.mask }, uGdMaskTr: { value: o.detail!.tr } } : {}),
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurfXZ;\nvarying float vSurfY;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvec3 surfW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSurfXZ = surfW.xz;\nvSurfY = surfW.y;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec2 vSurfXZ;
        varying float vSurfY;
        uniform sampler2D uDetail;
        uniform vec4 uDetailMean;
        uniform vec3 uAmt;
        uniform vec3 uScale;
        uniform float uBump;
        uniform float uRoughMap;
        uniform vec4 uStripe;
        float surfMapLum = 0.5;
        float surfNi = 0.0;
        vec4 gDmg = vec4(0.0);
        ${NO_TILE_GLSL}
        ${GROUND_DAMAGE_GLSL}${gd ? GROUND_GD_DECL : ''}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        #ifdef USE_MAP
          surfMapLum = dot(sampledDiffuseColor.rgb, vec3(0.333));
        #endif
        {
          surfNi = ntIndex(vSurfXZ);
          float dA = ntSample(uDetail, vSurfXZ * uScale.x, surfNi, uDetailMean).r - 0.5;
          float dB = ntSample(uDetail, vSurfXZ * uScale.y + 0.37, surfNi, uDetailMean).g - 0.5;
          float dC = texture2D(uDetail, vSurfXZ * uScale.z + 0.71).b - 0.5;
          diffuseColor.rgb *= max(0.0, 1.0 + dA * uAmt.x + dB * uAmt.y + dC * uAmt.z);
          // manchas grandes: relva mais viçosa / mais seca e amarelada
          float mac = ntMacro(vSurfXZ);
          diffuseColor.rgb *= 1.0 + mac * 0.09;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.1, 1.0, 0.72), clamp(mac, 0.0, 1.0) * 0.3);
          if (uStripe.w > 0.0) {
            float s = dot(vSurfXZ, uStripe.xy) / uStripe.z;
            float aa = fwidth(s);
            float band = smoothstep(-aa, aa, sin(s * PI)) * 2.0 - 1.0;
            // ao longe as riscas esbatem-se em vez de fazer moiré
            band *= 1.0 - smoothstep(0.15, 0.5, aa);
            diffuseColor.rgb *= 1.0 + band * uStripe.w;
          }
          ${gd ? GROUND_GD_ALBEDO : ''}
          // gancho: estragos (chão de relva; com o chão em PBR, a terra conta como terra)
          gDmg = groundDamage(vSurfXZ);
          damageAlbedo(gDmg, vSurfXZ, ${gd ? 'gdSoilW' : '0.0'}, diffuseColor.rgb);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor - (0.5 - surfMapLum) * uRoughMap, 0.25, 1.0);${
          gd
            ? `
        // terra: baça, as pedras mais lisas, a compactada e húmida um pouco menos baça
        roughnessFactor = mix(roughnessFactor, mix(0.97 - (1.0 - gdDryV) * 0.1, 0.68, gdS.stone), gdSoilW);`
            : ''
        }
        damageRough(gDmg, roughnessFactor); // gancho: estragos`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          // gradiente do ruído fino por diferenças finitas (1 texel)
          vec2 uv0 = vSurfXZ * uScale.x;
          float e = 1.0 / 256.0;
          float h0 = ntSample(uDetail, uv0, surfNi, uDetailMean).r;
          float hx = ntSample(uDetail, uv0 + vec2(e, 0.0), surfNi, uDetailMean).r;
          float hz = ntSample(uDetail, uv0 + vec2(0.0, e), surfNi, uDetailMean).r;
          vec2 gN = vec2(h0 - hx, h0 - hz) * uBump;${
            gd
              ? `
          // relva: um pouco do relevo do solo por baixo; terra: pedras, torrões e, no seco,
          // as gretas; pavimento quase liso
          gN = mix(gN + gdS.g * 0.3 * gdNear, gdS.g + gdS.gc * smoothstep(0.55, 1.0, gdDryV) * 0.6, gdSoilW) * (1.0 - 0.75 * gdPaved);`
              : ''
          }
          vec3 nW = normalize(vec3(gN.x, 1.0, gN.y));
          damageNormal(gDmg, vSurfXZ, nW); // gancho: estragos
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        }`,
      );
  };
  mat.customProgramCacheKey = () => (gd ? 'surface-v4-gd' : 'surface-v3');
}

/**
 * Remendo do material do piso da pista. A cor (e, no alfa, a rugosidade) vem do
 * mapa pintado ao longo da pista; `classMap` (mesmas UV) diz que piso há em cada
 * ponto — RGBA = asfalto, alcatifa, relva, terra solta, o resto é terra batida — e
 * o detalhe fino em espaço do mundo muda com ele:
 *  - terra batida: grão e torrões, relevo marcado
 *  - terra solta: grão mais forte e pedrinhas maiores, o relevo mais áspero
 *  - asfalto: agregado fino (~5 mm), pouco relevo
 *  - alcatifa: fibra muito fina e quase lisa, rolos de 2 m (eixo X do mundo) com juntas
 *  - relva: folhas (ruído fino e contrastado) e tufos
 * Com `pom` (relevo do piso, `FX.pom`, ver fx/pomShader.ts) o piso ganha relevo por
 * parallax occlusion mapping: a cor, o detalhe e a normal passam a ler-se no ponto
 * onde o raio da câmara bate no relevo. Sem `pom` o shader fica como era.
 */
/** geometria da fita do piso, para o desgaste em coordenadas da pista (remendos) */
export interface TrackGeom {
  /** comprimento da volta (m) */
  length: number;
  /** meia largura da fita (m, da linha do meio à borda da textura) */
  edge: number;
  /** meia largura da pista (m) */
  halfWidth: number;
  /** escala do veículo nas medidas pintadas (RC 1, kart 2,5; como em trackMesh.ts) */
  ws: number;
  /** disciplina kart (escala dos padrões do chão em PBR) */
  kart?: boolean;
  /**
   * largura máxima (m) do recorte irregular da borda da fita (`FX.groundDetail`): só
   * quando a borda da fita encosta ao chão (kart com escapatória); 0 = borda direita
   */
  edgeRag?: number;
  /**
   * distância (m) do eixo da linha branca à borda da pista; sem ela 0,2 · ws (linha junto
   * às barreiras); numa margem de asfalto a linha fica na própria borda
   */
  lineInset?: number;
}

export function patchTrackSurfaceMaterial(mat: THREE.MeshStandardMaterial, classMap: THREE.Texture, pom?: PomInputs, geom?: TrackGeom): void {
  const gd = GD_ON;
  const uniforms = {
    uDetail: { value: sharedDetailTexture() },
    uDetailMean: { value: textureMean(sharedDetailTexture()) },
    uClassMap: { value: classMap },
    uAsphMicro: tunedUniform(TRACK.asphaltMicro),
    uAsphAlb: tunedUniform(TRACK.asphaltAlbedo),
    uSurfRoughMin: tunedUniform(TRACK.roughMin),
    uTrackGeom: { value: new THREE.Vector4(geom?.length ?? 1, geom?.edge ?? 1, geom?.halfWidth ?? 1, geom?.ws ?? 1) },
    uLineInset: { value: geom?.lineInset ?? -1 },
    ...damageUniforms,
    ...(pom ? pomUniforms(pom) : {}),
    ...(gd ? { ...gdUniforms(!!geom?.kart), uEdgeRag: { value: geom?.edgeRag ?? 0 } } : {}),
  };
  // com relevo (FX.pom) a cor, o detalhe e a normal leem-se onde o raio bateu no relevo
  const XZ = pom ? 'pomXZ' : 'vSurfXZ';
  const UV = pom ? 'pomUv' : 'vMapUv';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurfXZ;' + (pom ? POM_VERTEX_DECL : ''))
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvSurfXZ = (modelMatrix * vec4(transformed, 1.0)).xz;' + (pom ? POM_VERTEX_MAIN : ''),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec2 vSurfXZ;
        uniform sampler2D uDetail;
        uniform vec4 uDetailMean;
        uniform sampler2D uClassMap;
        float surfRough = 1.0;
        float surfBump = 2.2;
        // grão fino do asfalto (agregado ~5 mm): faz variar a rugosidade (pedrinhas polidas
        // pelos pneus brilham, o betume à volta é mais baço)
        float surfMicro = 0.0;
        uniform float uAsphMicro;
        uniform float uAsphAlb;
        uniform float uSurfRoughMin;
        // pesos: terra batida, terra solta, asfalto, alcatifa, relva
        float wClay = 1.0, wLoose = 0.0, wAsph = 0.0, wCarp = 0.0, wGrass = 0.0;
        // variação da rugosidade em grande escala (asfalto mais oxidado = mais claro e baço)
        float surfMacroR = 0.0;
        float surfNi = 0.0;
        // desgaste do asfalto (FX.trackWear): rugosidade dos remendos e betume das juntas e fissuras
        uniform vec4 uTrackGeom;
        uniform float uLineInset;
        float wearRoughAdd = 0.0;
        float wearSeal = 0.0;
        vec4 gDmg = vec4(0.0);
        ${NO_TILE_GLSL}
        ${GROUND_DAMAGE_GLSL}
        ${gd ? TRACK_GD_DECL : ''}
        float wearSnake(vec2 xz) {
          vec2 wp = xz * 0.3 + (vec2(ntNoise(xz * 0.8), ntNoise(xz * 0.8 + 4.1)) - 0.5) * 0.3;
          return ntNoise(wp) * 0.7 + ntNoise(wp * 2.3 + 1.7) * 0.3;
        }${pom ? POM_FRAGMENT_DECL : ''}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `${
          pom
            ? `${POM_FRAGMENT_MAIN}
        vec4 sampledDiffuseColor = texture2D(map, pomUv);
        diffuseColor *= sampledDiffuseColor;${POM_FRAGMENT_COLOR}`
            : '#include <map_fragment>'
        }
        #ifdef USE_MAP
        {
          surfRough = sampledDiffuseColor.a;
          vec4 cls = texture2D(uClassMap, ${UV});
          wAsph = cls.r; wCarp = cls.g; wGrass = cls.b; wLoose = cls.a;
          wClay = max(0.0, 1.0 - cls.r - cls.g - cls.b - cls.a);
        }
        #endif
        {
          vec2 xz = ${XZ};
          surfNi = ntIndex(xz);
          float dA = ntSample(uDetail, xz * 2.6, surfNi, uDetailMean).r - 0.5;
          float dB = ntSample(uDetail, xz * 0.32 + 0.37, surfNi, uDetailMean).g - 0.5;
          float dC = texture2D(uDetail, xz * 0.045 + 0.71).b - 0.5;
          float dF = ntSample(uDetail, xz * 6.0 + 0.13, surfNi, uDetailMean).r - 0.5;
          float dS = ntSample(uDetail, xz * 1.1 + 0.53, surfNi, uDetailMean).r - 0.5;
          float k = wClay * (dA * 0.55 + dB * 0.28 + dC * 0.22)
                  + wLoose * (dA * 0.7 + dS * 0.6 + dB * 0.3 + dC * 0.2)
                  + wAsph * (dF * 0.5 + dA * 0.12 + dB * 0.06 + dC * 0.1) * uAsphAlb
                  + wCarp * (dF * 0.3 + dA * 0.2 + dB * 0.06 + dC * 0.06)
                  + wGrass * (dF * 0.5 + dA * 0.35 + dB * 0.2 + dC * 0.15);
          // alcatifa: rolos de 2 m com a fibra deitada em sentidos alternados (tom
          // ligeiramente diferente) e juntas finas entre eles
          float roll = ${XZ}.x / 2.0;
          float seamD = abs(fract(roll) - 0.5) * 2.0; // 1 na junta
          float seamW = fwidth(roll) * 2.0;
          float seam = smoothstep(1.0 - max(0.006, seamW), 1.0, seamD) * (1.0 - smoothstep(0.02, 0.08, seamW));
          k += wCarp * ((mod(floor(roll), 2.0) * 2.0 - 1.0) * 0.05 - seam * 0.35);
          // manchas grandes em espaço do mundo (nenhum piso é da mesma cor de ponta a ponta)
          float mac = ntMacro(xz);
          k += mac * (wAsph * 0.07 + (wClay + wLoose) * 0.07 + wGrass * 0.07 + wCarp * 0.02);
          surfMacroR = mac * (wAsph * 0.05 + (wClay + wLoose) * 0.03);
          diffuseColor.rgb *= max(0.0, 1.0 + k);
          ${WEAR_ON ? wearCode(UV, XZ) : ''}
          surfMicro = wAsph * dF;
          surfBump = wClay * 2.2 + wLoose * 3.2 + wAsph * 1.3 + wCarp * 0.35 + wGrass * 1.5;
          ${gd ? TRACK_GD_ALBEDO : ''}
          // gancho: estragos (só nos pisos que se deixam marcar: relva e terra)
          gDmg = groundDamage(xz) * (1.0 - wAsph - wCarp);
          damageAlbedo(gDmg, xz, wClay + wLoose, diffuseColor.rgb);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor = mix(clamp(surfRough + surfMicro * uAsphMicro + surfMacroR + wearRoughAdd, uSurfRoughMin, 1.0), 0.32, wearSeal * 0.8);${
          gd
            ? `
        // pedras da terra mais lisas; pó e terra na borda do asfalto, baços
        roughnessFactor = mix(roughnessFactor, 0.7, gdS.stone * (wClay * 0.5 + wLoose) * 0.6);
        roughnessFactor = mix(roughnessFactor, 0.96, gdEdgeDirt);`
            : ''
        }
        damageRough(gDmg, roughnessFactor); // gancho: estragos`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          // gradiente do ruído por diferenças finitas (1 texel), à escala de cada piso
          float e = 1.0 / 256.0;
          vec2 uA = ${XZ} * 2.6;
          float a0 = ntSample(uDetail, uA, surfNi, uDetailMean).r;
          vec2 gA = vec2(a0 - ntSample(uDetail, uA + vec2(e, 0.0), surfNi, uDetailMean).r, a0 - ntSample(uDetail, uA + vec2(0.0, e), surfNi, uDetailMean).r);
          vec2 uF = ${XZ} * 6.0 + 0.13;
          float f0 = ntSample(uDetail, uF, surfNi, uDetailMean).r;
          vec2 gF = vec2(f0 - ntSample(uDetail, uF + vec2(e, 0.0), surfNi, uDetailMean).r, f0 - ntSample(uDetail, uF + vec2(0.0, e), surfNi, uDetailMean).r);
          float coarse = wClay + wLoose + wGrass * 0.5;
          vec2 g = (gA * coarse + gF * (1.0 - coarse)) * surfBump;${
            gd
              ? `
          // terra: pedras, torrões e gretas dos mapas do solo (com o relevo do POM fica a metade)
          g += (gdS.g * (wClay * 0.6 + wLoose) + gdS.gc * gdDryV * wClay * (1.0 - gdLine)) * ${pom ? '0.5' : '1.0'} * gdNear;`
              : ''
          }${
            pom
              ? `
          // o relevo grande vem do campo de alturas; o grão fino do detalhe fica por cima
          g = g * (1.0 - 0.5 * pomFade) + pomGrad;`
              : ''
          }
          vec3 nW = normalize(vec3(g.x, 1.0, g.y));
          damageNormal(gDmg, ${XZ}, nW); // gancho: estragos
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        }`,
      );
    if (pom) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>' + POM_FRAGMENT_LIGHT);
  };
  mat.customProgramCacheKey = () => (pom ? 'track-surface-v6-pom' : 'track-surface-v6') + (gd ? '-gd' : '');
}
