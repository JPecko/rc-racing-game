import * as THREE from 'three';
import type { Surface } from '../physics/surfaces';
import type { Track } from '../track/track';
import { DamageField, CH, type Ejecta, type Tile } from './damage/field';
import { FX } from './fx/settings';

/**
 * Estragos persistentes dos pneus no chão (`FX.groundDamage`): relva calcada e
 * arrancada, terra à vista, sulcos e covas, que se acumulam a cada passagem.
 *
 * CONTRATO (base comum aos dois trabalhos em paralelo):
 *  - um mapa em espaço do mundo, lido sempre por `groundDamage(xz)` (GLSL), com, por canal:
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
 * Como está feito:
 *  - o mapa é esparso: ladrilhos de N×N texels (kart 5 m a 3,9 cm/px, RC 1,6 m a
 *    1,25 cm/px) que só existem onde já houve estragos, num atlas na GPU
 *    (`uDamage`, RGBA8, e `uDamageDir`, RG8 com a direção das passagens), com uma
 *    textura de indireção (`uDamageInd`: por ladrilho da grelha, a casa no atlas).
 *    `uDamageTr` = x0, z0, lado do ladrilho (m), ligado; `uDamageGrid` = ladrilhos em
 *    x e z, N, lado do atlas (px).
 *  - o carimbo corre no CPU (`damage/field.ts`, lógica pura e testada) e só os
 *    retângulos mudados sobem para a GPU (texSubImage2D); nunca se lê a GPU.
 *  - os ganchos GLSL fazem o resto: relva deitada na direção das passagens e
 *    arrancada, terra à vista com borda irregular, sulcos e montinhos de terra no
 *    relevo (normal), material solto, rugosidade. `damageHeight(d)` dá o
 *    deslocamento (m) para quem quiser mexer nos vértices de uma malha densa.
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

/** tamanho dos ladrilhos por disciplina: lado (m), texels por lado */
const LAYOUT = { kart: { tile: 5, res: 128, margin: 40 }, rc: { tile: 1.6, res: 128, margin: 12 } } as const;
/** casas no atlas por lado (15² = 225 ladrilhos: kart ~5600 m², RC ~575 m² de chão estragado) */
const SLOTS = 15;

const ZERO = (() => {
  const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
})();

/** uniformes partilhados por todos os materiais que leem os estragos (o mesmo objeto; mudar só `.value`) */
export const damageUniforms = {
  /** atlas RGBA: relva calcada, arrancada, sulco, material solto */
  uDamage: { value: ZERO as THREE.Texture },
  /** atlas RG: direção média das passagens (x, z em 0..1) */
  uDamageDir: { value: ZERO as THREE.Texture },
  /** indireção: casa do atlas (R, G) de cada ladrilho; B = existe */
  uDamageInd: { value: ZERO as THREE.Texture },
  /** x0, z0, lado do ladrilho (m), ligado (0/1) */
  uDamageTr: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** ladrilhos em x e z, texels por lado (N), lado do atlas (px) */
  uDamageGrid: { value: new THREE.Vector4(1, 1, 1, 1) },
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
 *  - `damageHeight(d)`: deslocamento vertical (m): sulco para baixo, terra empurrada para cima
 */
export const GROUND_DAMAGE_GLSL = /* glsl */ `
uniform sampler2D uDamage;
uniform sampler2D uDamageDir;
uniform sampler2D uDamageInd;
uniform vec4 uDamageTr;
uniform vec4 uDamageGrid;
uniform float uDamageDepth;
// uv no atlas de um ponto do mundo (x < 0: sem estragos aí)
vec2 damageAtlasUV(vec2 xz) {
  if (uDamageTr.w < 0.5) return vec2(-1.0);
  vec2 g = (xz - uDamageTr.xy) / uDamageTr.z;
  vec2 ti = floor(g);
  if (ti.x < 0.0 || ti.y < 0.0 || ti.x >= uDamageGrid.x || ti.y >= uDamageGrid.y) return vec2(-1.0);
  vec4 ind = texelFetch(uDamageInd, ivec2(ti), 0);
  if (ind.b < 0.5) return vec2(-1.0);
  // cada casa tem N + 2 px (um de margem de cada lado, cópia dos vizinhos)
  vec2 px = floor(ind.rg * 255.0 + 0.5) * (uDamageGrid.z + 2.0) + 1.0 + (g - ti) * uDamageGrid.z;
  return px / uDamageGrid.w;
}
vec4 groundDamage(vec2 xz) {
  vec2 uv = damageAtlasUV(xz);
  return uv.x < 0.0 ? vec4(0.0) : textureLod(uDamage, uv, 0.0);
}
// direção média das passagens (comprimento < 1 onde se cruzam passagens)
vec2 damageDir(vec2 xz) {
  vec2 uv = damageAtlasUV(xz);
  return uv.x < 0.0 ? vec2(0.0) : textureLod(uDamageDir, uv, 0.0).rg * 2.0 - 1.0;
}
#define GROUND_DAMAGE_HEIGHT
float damageHeight(vec4 d) { return (d.a * 0.3 - d.b) * uDamageDepth; }
float damageTexel() { return uDamageTr.z / uDamageGrid.z; }
float dmgHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
// ruído de valor com derivadas (valor, d/dx, d/dy)
vec3 dmgNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = dmgHash(i);
  float b = dmgHash(i + vec2(1.0, 0.0));
  float c = dmgHash(i + vec2(0.0, 1.0));
  float e = dmgHash(i + vec2(1.0, 1.0));
  float k1 = b - a;
  float k2 = c - a;
  float k4 = a - b - c + e;
  return vec3(a + k1 * u.x + k2 * u.y + k4 * u.x * u.y, du * vec2(k1 + k4 * u.y, k2 + k4 * u.x));
}
void damageGrass(vec4 d, vec2 xz, float t, inout float h, inout vec2 bend) {
  if (d.r + d.g < 0.01) return;
  float r = dmgHash(xz * 37.0);
  // arrancada: fica o restolho (cada lâmina tem o seu limiar: a borda não é uma linha)
  float keep = 1.0 - smoothstep(0.2 + 0.4 * r, 0.6 + 0.35 * r, d.g);
  h *= mix(0.05, 1.0, keep);
  // calcada: deitada na direção das passagens (com alguma desordem), dobrada junto à base
  vec2 dir = damageDir(xz);
  vec2 jit = vec2(dmgHash(xz * 13.1 + 3.7), dmgHash(xz * 7.3 + 1.9)) - 0.5;
  dir = normalize(dir + jit * 0.8 + vec2(1e-4, 0.0));
  float f = clamp(d.r * (0.7 + 0.6 * r), 0.0, 1.0);
  float ang = f * 1.4;
  float L = h;
  h = L * cos(ang);
  bend = bend * cos(ang) + dir * (L * sin(ang) * t * (0.5 + 0.5 * t));
}
void damageGrassColor(vec4 d, float t, inout vec3 col) {
  // calcada: mais clara e menos saturada (vê-se o verso das lâminas, como as riscas do corte)
  col *= mix(vec3(1.0), vec3(1.16, 1.12, 0.94), d.r * 0.6);
  // arrancada: restolho pisado, a amarelar
  col *= mix(vec3(1.0), vec3(0.8, 0.68, 0.42), clamp(d.g, 0.0, 1.0) * 0.7);
  // terra atirada para cima das lâminas, mais junto à base
  col *= mix(vec3(1.0), vec3(0.62, 0.5, 0.36), clamp(d.a * (1.1 - t), 0.0, 1.0) * 0.7);
}
void damageAlbedo(vec4 d, vec2 xz, float dirt, inout vec3 albedo) {
  if (d.r + d.g + d.b + d.a < 0.003) return;
  float tx = damageTexel();
  float n1 = dmgNoise(xz / (tx * 2.5)).x;
  float n2 = dmgNoise(xz / (tx * 0.9) + 17.3).x;
  float n3 = dmgNoise(xz / (tx * 1.6) + 41.1).x;
  // solo por baixo da relva: castanho escuro e húmido (linear)
  vec3 soil = vec3(0.098, 0.064, 0.038) * (0.75 + 0.5 * n1);
  // relva: calcada fica mais clara; arrancada mostra a terra, com borda irregular e restos de relva
  vec3 g = albedo * mix(vec3(1.0), vec3(1.1, 1.08, 0.9), d.r * 0.55);
  float torn = smoothstep(0.25, 0.7, d.g + (n1 - 0.5) * 0.5 + (n2 - 0.5) * 0.25);
  vec3 bits = albedo * vec3(0.8, 0.72, 0.45);
  g = mix(g, mix(soil, bits, smoothstep(0.62, 0.8, n2) * (1.0 - d.b) * 0.7), torn);
  // terra: revolvida fica mais escura (húmida, fresca) e grumosa
  float dist = smoothstep(0.03, 0.6, d.g);
  vec3 e = albedo * mix(1.0, 0.58 + 0.25 * n2, dist);
  // rasto compactado na terra: mais escuro e liso logo à primeira passagem
  e *= 1.0 - 0.2 * smoothstep(0.0, 0.06, d.b) - 0.12 * smoothstep(0.06, 0.4, d.b);
  vec3 col = mix(g, e, dirt);
  // fundo do sulco compactado e húmido: mais escuro
  col *= 1.0 - 0.3 * smoothstep(0.0, 0.6, d.b);
  // material solto: torrões e relva cortada espalhados (cobertura pelo ruído, sem cintilar)
  float cov = smoothstep(0.62, 0.78, n3 + d.a * 0.55) * min(1.0, d.a * 3.0);
  vec3 looseG = mix(soil * 1.3, albedo * vec3(0.75, 0.85, 0.5), step(0.55, n2) * 0.6);
  vec3 looseE = albedo * (1.2 + 0.25 * n2);
  col = mix(col, mix(looseG, looseE, dirt), cov * 0.85);
  albedo = col;
}
void damageRough(vec4 d, inout float rough) {
  // terra revolvida e material solto: baços; fundo compactado do sulco: um pouco mais liso
  rough = mix(rough, 0.97, clamp(d.g * 0.6 + d.a * 0.5, 0.0, 1.0));
  rough = mix(rough, 0.76, smoothstep(0.2, 1.0, d.b) * 0.5 * (1.0 - d.a));
}
void damageNormal(vec4 d, vec2 xz, inout vec3 nW) {
  float sum = d.r + d.g + d.b + d.a;
  if (sum < 0.003) return;
  float tx = damageTexel();
  // quem chama pode ter atenuado o mapa (piso da pista: só relva e terra marcam): a mesma fração no relevo
  float m = clamp((sum + 1e-4) / (dot(groundDamage(xz), vec4(1.0)) + 1e-4), 0.0, 1.0);
  float e = tx * 1.2;
  float hx = damageHeight(groundDamage(xz + vec2(e, 0.0))) - damageHeight(groundDamage(xz - vec2(e, 0.0)));
  float hz = damageHeight(groundDamage(xz + vec2(0.0, e))) - damageHeight(groundDamage(xz - vec2(0.0, e)));
  vec2 grad = vec2(hx, hz) / (2.0 * e);
  // torrões e grumos onde a terra está revolvida ou há material solto
  float s = tx * 2.5;
  vec3 n1 = dmgNoise(xz / s);
  vec3 n2 = dmgNoise(xz / (s * 0.45) + 9.1);
  grad += (n1.yz / s + n2.yz / (s * 0.45) * 0.5) * uDamageDepth * 0.06 * clamp(d.g * 0.8 + d.a * 1.2, 0.0, 1.0);
  grad *= m;
  float gl = length(grad);
  if (gl > 2.5) grad *= 2.5 / gl;
  nW = normalize(vec3(nW.x - grad.x, nW.y, nW.z - grad.y));
}
`;

/** estragos que uma roda levantou nesta imagem (para as partículas) */
export type { Ejecta };

export class GroundDamage {
  private field: DamageField | null = null;
  private atlas: THREE.WebGLRenderTarget | null = null;
  private atlasDir: THREE.WebGLRenderTarget | null = null;
  private ind: THREE.DataTexture | null = null;
  private stage: THREE.DataTexture | null = null;
  private stageDir: THREE.DataTexture | null = null;
  private readonly box = new THREE.Box2();
  private readonly at = new THREE.Vector2();
  private size = 0;
  /** o que cada roda do jogador levantou nesta imagem (índice das rodas) */
  readonly ejecta: Ejecta[] = [0, 1, 2, 3].map(() => ({ grass: 0, soil: 0 }));

  /** a pista mudou: novo mapa, tudo limpo */
  setTrack(track: Track): void {
    const kart = track.disc.id === 'kart';
    damageUniforms.uDamageDepth.value = DAMAGE_MAX_DEPTH[kart ? 'kart' : 'rc'];
    damageUniforms.uDamageTr.value.w = 0;
    if (!FX.groundDamage) return;
    const L = LAYOUT[kart ? 'kart' : 'rc'];
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < track.count; i++) {
      minX = Math.min(minX, track.px[i]);
      maxX = Math.max(maxX, track.px[i]);
      minZ = Math.min(minZ, track.pz[i]);
      maxZ = Math.max(maxZ, track.pz[i]);
    }
    const m = L.margin + track.barrierHalf;
    const x0 = Math.floor((minX - m) / L.tile) * L.tile;
    const z0 = Math.floor((minZ - m) / L.tile) * L.tile;
    const tilesX = Math.min(255, Math.ceil((maxX + m - x0) / L.tile));
    const tilesZ = Math.min(255, Math.ceil((maxZ + m - z0) / L.tile));
    this.field = new DamageField({ x0, z0, tilesX, tilesZ, res: L.res, tile: L.tile, maxTiles: SLOTS * SLOTS });
    const S = L.res + 2;
    // texturas novas se o tamanho mudou (kart ↔ RC têm o mesmo N: normalmente reaproveita)
    if (!this.atlas || this.size !== SLOTS * S) {
      this.disposeTextures();
      this.size = SLOTS * S;
      const opt = { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false };
      this.atlas = new THREE.WebGLRenderTarget(this.size, this.size, { ...opt, format: THREE.RGBAFormat });
      this.atlasDir = new THREE.WebGLRenderTarget(this.size, this.size, { ...opt, format: THREE.RGFormat });
      this.atlasDir.texture.unpackAlignment = 1;
      this.stage = new THREE.DataTexture(new Uint8Array(S * S * 4), S, S, THREE.RGBAFormat);
      this.stageDir = new THREE.DataTexture(new Uint8Array(S * S * 2), S, S, THREE.RGFormat);
      this.stageDir.unpackAlignment = 1;
    }
    this.ind?.dispose();
    this.ind = new THREE.DataTexture(new Uint8Array(tilesX * tilesZ * 4), tilesX, tilesZ, THREE.RGBAFormat);
    this.ind.magFilter = this.ind.minFilter = THREE.NearestFilter;
    this.ind.needsUpdate = true;
    damageUniforms.uDamage.value = this.atlas!.texture;
    damageUniforms.uDamageDir.value = this.atlasDir!.texture;
    damageUniforms.uDamageInd.value = this.ind;
    damageUniforms.uDamageTr.value.set(x0, z0, L.tile, 0);
    damageUniforms.uDamageGrid.value.set(tilesX, tilesZ, L.res, this.size);
    this.prepared = false;
  }

  private prepared = false;

  /** marca o chão por baixo das rodas (dt em s; 0 em pausa) */
  update(dt: number, wheels: readonly DamageWheel[], renderer: THREE.WebGLRenderer): void {
    for (const e of this.ejecta) e.grass = e.soil = 0;
    const f = this.field;
    if (!f || !FX.groundDamage) return;
    if (dt > 0) {
      f.tick(dt);
      for (let i = 0; i < wheels.length; i++) {
        const e = f.stampWheel(i, wheels[i], dt);
        if (i < 4) {
          this.ejecta[i].grass = e.grass;
          this.ejecta[i].soil = e.soil;
        }
      }
    }
    this.upload(renderer);
  }

  /**
   * Rodas sem física (fantasmas): só a passagem (calcam e compactam, sem deslize).
   * `key` distingue cada roda entre imagens (≥ 100).
   */
  stampGhost(key: number, w: DamageWheel, dt: number): void {
    if (!this.field || !FX.groundDamage || dt <= 0) return;
    this.field.stampWheel(key, w, dt);
  }

  /** esquece onde estavam as rodas (carro reposto): a próxima imagem não liga os pontos */
  resetWheels(): void {
    if (!this.field) return;
    for (let i = 0; i < 4; i++) this.field.resetWheel(i);
  }

  /** envia para a GPU só o que mudou */
  private upload(renderer: THREE.WebGLRenderer): void {
    const f = this.field!;
    if (!this.prepared) {
      renderer.initRenderTarget(this.atlas!);
      renderer.initRenderTarget(this.atlasDir!);
      this.prepared = true;
    }
    if (f.indexDirty) {
      const data = this.ind!.image.data as Uint8Array;
      data.fill(0);
      for (let k = 0; k < f.index.length; k++) {
        const ti = f.index[k];
        if (ti < 0) continue;
        const slot = f.tiles[ti].slot;
        data[k * 4] = slot % SLOTS;
        data[k * 4 + 1] = Math.floor(slot / SLOTS);
        data[k * 4 + 2] = 255;
      }
      this.ind!.needsUpdate = true;
      f.indexDirty = false;
      damageUniforms.uDamageTr.value.w = f.tiles.length > 0 ? 1 : 0;
    }
    const S = f.S;
    for (const t of f.tiles) {
      if (t.minX > t.maxX && !t.fresh) continue;
      const x0 = t.fresh ? 0 : t.minX;
      const y0 = t.fresh ? 0 : t.minY;
      const x1 = t.fresh ? S - 1 : t.maxX;
      const y1 = t.fresh ? S - 1 : t.maxY;
      this.copy(renderer, t, x0, y0, x1, y1);
      DamageField.clean(t);
    }
  }

  private copy(renderer: THREE.WebGLRenderer, t: Tile, x0: number, y0: number, x1: number, y1: number): void {
    const S = this.field!.S;
    const src = t.data;
    const rgba = this.stage!.image.data as Uint8Array;
    const rg = this.stageDir!.image.data as Uint8Array;
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const k = j * S + i;
        const o = k * CH;
        rgba[k * 4] = src[o] * 255 + 0.5;
        rgba[k * 4 + 1] = src[o + 1] * 255 + 0.5;
        rgba[k * 4 + 2] = src[o + 2] * 255 + 0.5;
        rgba[k * 4 + 3] = src[o + 3] * 255 + 0.5;
        rg[k * 2] = (src[o + 4] * 0.5 + 0.5) * 255 + 0.5;
        rg[k * 2 + 1] = (src[o + 5] * 0.5 + 0.5) * 255 + 0.5;
      }
    }
    this.box.min.set(x0, y0);
    this.box.max.set(x1 + 1, y1 + 1);
    this.at.set((t.slot % SLOTS) * S + x0, Math.floor(t.slot / SLOTS) * S + y0);
    renderer.copyTextureToTexture(this.stage!, this.atlas!.texture, this.box, this.at);
    renderer.copyTextureToTexture(this.stageDir!, this.atlasDir!.texture, this.box, this.at);
  }

  /** apaga os estragos (nova sessão na mesma pista) */
  clear(): void {
    this.field?.clear();
    damageUniforms.uDamageTr.value.w = 0;
  }

  private disposeTextures(): void {
    this.atlas?.dispose();
    this.atlasDir?.dispose();
    this.stage?.dispose();
    this.stageDir?.dispose();
    this.atlas = this.atlasDir = null;
    this.stage = this.stageDir = null;
  }

  dispose(): void {
    this.disposeTextures();
    this.ind?.dispose();
    this.ind = null;
    this.field = null;
    damageUniforms.uDamage.value = damageUniforms.uDamageDir.value = damageUniforms.uDamageInd.value = ZERO;
    damageUniforms.uDamageTr.value.w = 0;
  }
}
