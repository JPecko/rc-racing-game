import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Frame } from './layout';
import { canvasTexture, makeCanvas, mulberry32 } from './textures';
import { WIND, WIND_GLSL, WIND_UNIFORMS } from './wind';

/**
 * Tecidos ao vento: bandeiras "pena" junto à meta, bandeiras retangulares em
 * mastros e a manga de vento. Tudo animado no vertex shader a partir do vento
 * partilhado (wind.ts), sem simulação no CPU:
 *
 *  - bandeira pena: roda no mastro para ficar a sotavento (com um vaivém), e a vela
 *    ondula com uma onda que corre do mastro para a ponta — mais solta em baixo,
 *    porque a vara do topo a segura em cima
 *  - bandeira de mastro: presa pela tralha (o lado do mastro); com pouco vento a
 *    ponta descai, com vento forte estende e a onda é maior
 *  - manga de vento: aponta para sotavento e, com pouco vento, dobra para baixo e
 *    murcha na ponta (enche por completo ~7 m/s, como as reais de aeródromo)
 *
 * A posição e a normal de cada vértice saem da mesma função (a normal por diferenças
 * finitas), por isso a luz bate certo com as ondas; a sombra usa um material de
 * profundidade com o mesmo código. As malhas ficam na origem do mundo (as posições
 * calculadas no shader já são do mundo).
 */

/** referencial do tecido: ao longo (a partir do mastro, m), altura (m), u, v (0–1) */
const ATTR_CLOTH = 'aCloth';
/** ponto de fixação no mastro (mundo) e fase própria */
const ATTR_ANCHOR = 'aAnchor';

const enum Mode {
  Feather = 0,
  Banner = 1,
  Sock = 2,
}

const CLOTH_GLSL = /* glsl */ `
${WIND_GLSL}
attribute vec4 aCloth;
attribute vec4 aAnchor;
uniform vec2 uClothSize;
vec3 cAlong; vec3 cSide; float cG; float cPh; float cExt;
const vec3 cUp = vec3(0.0, 1.0, 0.0);

void clothFrame() {
  cPh = aAnchor.w;
  cG = windGust(aAnchor.xz);
  // a ponta estende-se a partir de ~0,5 m/s; estendida por completo ~6 m/s
  cExt = smoothstep(0.5, 6.0, uWindSpeed * cG);
  // a bandeira (ou a manga) roda para sotavento, com um vaivém próprio
  float sw = 0.16 * sin(uWindTime * 0.7 + cPh) + 0.07 * sin(uWindTime * 1.9 + cPh * 1.3);
  float c = cos(sw), s = sin(sw);
  vec2 d = vec2(uWindDir.x * c - uWindDir.y * s, uWindDir.x * s + uWindDir.y * c);
  cAlong = vec3(d.x, 0.0, d.y);
  cSide = vec3(-d.y, 0.0, d.x);
}

// onda do tecido (m, para o lado) no ponto (ao longo, altura)
float clothWave(float lx, float ly, float amp, float lambda) {
  float u = lx / uClothSize.x;
  float v = ly / uClothSize.y;
  float k = 6.2831 / lambda;
  float w = 2.5 + 1.4 * uWindSpeed * cG;
  float a = amp * pow(u, 1.3) * min(uWindSpeed, 1.0);
#if CLOTH_MODE == 0
  a *= 0.45 + 0.55 * (1.0 - v);
#endif
  return a * (sin(k * lx - w * uWindTime + cPh + v * 1.2) + 0.35 * sin(2.3 * k * lx - 1.7 * w * uWindTime + cPh * 2.0 + v * 2.0));
}

vec3 clothPos(float lx, float ly) {
#if CLOTH_MODE == 0
  float dz = clothWave(lx, ly, 0.035 + 0.06 * cG, 0.9);
  return aAnchor.xyz + cAlong * lx + cUp * ly + cSide * dz;
#else
  // tralha presa ao mastro; com pouco vento a ponta descai (corte para baixo)
  float droop = (1.0 - cExt) * 0.75;
  float dz = clothWave(lx, ly, 0.05 + 0.12 * cG * (0.3 + 0.7 * cExt), 1.4);
  float u = lx / uClothSize.x;
  return aAnchor.xyz + cAlong * lx * cos(droop * u) + cUp * (ly - lx * sin(droop) * (0.6 + 0.4 * u)) + cSide * dz;
#endif
}

vec3 clothP; vec3 clothN;
void clothCompute() {
  clothFrame();
#if CLOTH_MODE == 2
  // manga: aCloth = (ao longo do eixo, y e z da secção, u)
  float x = aCloth.x, u = aCloth.w;
  float droop = (1.0 - cExt) * 1.25;
  float th = droop * (0.3 + 0.7 * u) + 0.07 * cExt * sin(uWindTime * (3.0 + 2.0 * cG) + cPh - u * 4.0);
  float thm = droop * (0.3 + 0.35 * u);
  vec3 axisM = cAlong * cos(thm) - cUp * sin(thm);
  vec3 b = cUp * cos(th) + cAlong * sin(th);
  // com pouco vento a ponta murcha
  float rs = mix(1.0, mix(0.55, 1.0, cExt), smoothstep(0.2, 1.0, u));
  vec2 cs = aCloth.yz * rs;
  clothP = aAnchor.xyz + axisM * x + b * cs.x + cSide * cs.y;
  clothN = normalize(b * aCloth.y + cSide * aCloth.z);
#else
  float lx = aCloth.x, ly = aCloth.y;
  clothP = clothPos(lx, ly);
  vec3 px = clothPos(lx + 0.02, ly) - clothP;
  vec3 py = clothPos(lx, ly + 0.02) - clothP;
  clothN = normalize(cross(px, py));
#endif
}
`;

function patchCloth(shader: Parameters<THREE.Material['onBeforeCompile']>[0], mode: Mode, size: [number, number], depth: boolean): void {
  Object.assign(shader.uniforms, WIND_UNIFORMS, { uClothSize: { value: new THREE.Vector2(size[0], size[1]) } });
  shader.vertexShader = `#define CLOTH_MODE ${mode}\n` + shader.vertexShader.replace('#include <common>', '#include <common>\n' + CLOTH_GLSL);
  if (depth) {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', 'clothCompute();\nvec3 transformed = clothP;');
  } else {
    shader.vertexShader = shader.vertexShader
      .replace('#include <beginnormal_vertex>', 'clothCompute();\nvec3 objectNormal = clothN;')
      .replace('#include <begin_vertex>', 'vec3 transformed = clothP;');
  }
}

function clothMesh(
  geo: THREE.BufferGeometry,
  params: THREE.MeshStandardMaterialParameters,
  mode: Mode,
  size: [number, number],
): THREE.Mesh {
  const mat = new THREE.MeshStandardMaterial(params);
  mat.onBeforeCompile = (s) => patchCloth(s, mode, size, false);
  mat.customProgramCacheKey = () => `cloth-${mode}`;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: params.map ?? null, alphaTest: params.map ? 0.5 : 0 });
  depth.onBeforeCompile = (s) => patchCloth(s, mode, size, true);
  depth.customProgramCacheKey = () => `cloth-depth-${mode}`;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.customDepthMaterial = depth;
  // as posições são calculadas no shader: a caixa da geometria não conta
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** direção de repouso (sem vento a mexer): a direção média do vento */
function restAxes(): { ax: number; az: number } {
  return { ax: WIND.dir.x, az: WIND.dir.y };
}

/**
 * Tecido plano (W × H, subdividido) preso pelo lado esquerdo em `anchor` (o ponto de
 * baixo da tralha), com os atributos do shader. A posição de repouso já fica no
 * mundo (útil para as passagens que não correm o shader do tecido).
 */
function clothSheet(W: number, H: number, sx: number, sy: number, anchor: [number, number, number], phase: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(W, H, sx, sy);
  geo.translate(W / 2, H / 2, 0);
  const p = geo.attributes.position;
  const cloth = new Float32Array(p.count * 4);
  const anc = new Float32Array(p.count * 4);
  const { ax, az } = restAxes();
  for (let i = 0; i < p.count; i++) {
    const lx = p.getX(i);
    const ly = p.getY(i);
    cloth.set([lx, ly, lx / W, ly / H], i * 4);
    anc.set([anchor[0], anchor[1], anchor[2], phase], i * 4);
    p.setXYZ(i, anchor[0] + ax * lx, anchor[1] + ly, anchor[2] + az * lx);
  }
  geo.setAttribute(ATTR_CLOTH, new THREE.BufferAttribute(cloth, 4));
  geo.setAttribute(ATTR_ANCHOR, new THREE.BufferAttribute(anc, 4));
  geo.computeVertexNormals();
  return geo;
}

/** as peças estáticas (mastros) vão para o lote do recinto, por quem chama */
export type PoleSink = (x: number, z: number, height: number, diameter: number) => void;

// ---------------------------------------------------------------------------
// bandeiras "pena" junto à meta

const FEATHER_W = 0.55;
const FEATHER_H = 1.9;
const FEATHER_Y0 = 0.62;

export function buildFeatherFlags(flags: Frame[], label: string, pole: PoleSink): THREE.Object3D {
  if (flags.length === 0) return new THREE.Group();
  const rnd = mulberry32(53);
  const geos = flags.map((f) => {
    pole(f.x, f.z, 2.6, 0.025);
    return clothSheet(FEATHER_W, FEATHER_H, 12, 10, [f.x, FEATHER_Y0, f.z], rnd() * 6.283);
  });
  // desenho da bandeira tipo "pena": topo curvo, cor viva e texto vertical
  const c = makeCanvas(128, 512);
  const ctx = c.getContext('2d')!;
  ctx.beginPath();
  ctx.moveTo(0, 512);
  ctx.lineTo(0, 30);
  ctx.quadraticCurveTo(10, 0, 70, 6);
  ctx.quadraticCurveTo(128, 30, 128, 160);
  ctx.lineTo(118, 512);
  ctx.closePath();
  ctx.fillStyle = '#d8342c';
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = '#f2b705';
  ctx.fillRect(0, 430, 128, 82);
  ctx.translate(70, 290);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 58px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, 0, 330);
  ctx.restore();
  // poliéster fino: mate, quase sem brilho
  return clothMesh(mergeGeometries(geos)!, { map: canvasTexture(c), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8 }, Mode.Feather, [FEATHER_W, FEATHER_H]);
}

// ---------------------------------------------------------------------------
// bandeiras de mastro (kart: junto à torre de cronometragem)

const BANNER_W = 1.5;
const BANNER_H = 1.0;
export const FLAGPOLE_H = 7;

/** desenhos fictícios: xadrez, o do clube e um amarelo/vermelho com o nome */
function bannerArt(kind: number, label: string): HTMLCanvasElement {
  const c = makeCanvas(256, 172);
  const ctx = c.getContext('2d')!;
  if (kind === 0) {
    const n = 8;
    const s = 256 / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < Math.ceil(172 / s); j++) {
      ctx.fillStyle = (i + j) % 2 ? '#f4f4f2' : '#141414';
      ctx.fillRect(i * s, j * s, s, s);
    }
  } else if (kind === 1) {
    ctx.fillStyle = '#1f4fa8';
    ctx.fillRect(0, 0, 256, 172);
    ctx.fillStyle = '#f4f4f2';
    ctx.fillRect(0, 62, 256, 48);
    ctx.beginPath();
    ctx.arc(90, 86, 44, 0, Math.PI * 2);
    ctx.fillStyle = '#f2b705';
    ctx.fill();
    ctx.fillStyle = '#1f4fa8';
    ctx.font = 'bold 40px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('K', 90, 88);
  } else {
    ctx.fillStyle = '#f2b705';
    ctx.fillRect(0, 0, 256, 172);
    ctx.fillStyle = '#d8342c';
    ctx.fillRect(0, 0, 256, 40);
    ctx.fillRect(0, 132, 256, 40);
    ctx.fillStyle = '#1a1a1a';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 88, 236);
  }
  return c;
}

export function buildFlagPoles(poles: Frame[], label: string, pole: PoleSink): THREE.Object3D {
  const g = new THREE.Group();
  if (poles.length === 0) return g;
  const rnd = mulberry32(71);
  poles.forEach((f, i) => {
    pole(f.x, f.z, FLAGPOLE_H, 0.09);
    const geo = clothSheet(BANNER_W, BANNER_H, 16, 8, [f.x, FLAGPOLE_H - 0.12 - BANNER_H, f.z], rnd() * 6.283);
    const tex = canvasTexture(bannerArt(i % 3, label));
    g.add(clothMesh(geo, { map: tex, side: THREE.DoubleSide, roughness: 0.78 }, Mode.Banner, [BANNER_W, BANNER_H]));
  });
  return g;
}

// ---------------------------------------------------------------------------
// manga de vento

const SOCK_L = 1.4;
const SOCK_R0 = 0.22;
const SOCK_R1 = 0.1;
export const SOCK_POLE_H = 4.5;

export function buildWindsock(f: Frame | null, pole: PoleSink): THREE.Object3D {
  if (!f) return new THREE.Group();
  pole(f.x, f.z, SOCK_POLE_H + 0.1, 0.07);
  // cilindro aberto ao longo de Y → eixo da manga (0 na boca, em baixo; L na ponta)
  const geo = new THREE.CylinderGeometry(SOCK_R1, SOCK_R0, SOCK_L, 16, 10, true);
  const p = geo.attributes.position;
  const cloth = new Float32Array(p.count * 4);
  const anc = new Float32Array(p.count * 4);
  const col = new Float32Array(p.count * 3);
  const orange = new THREE.Color('#e8561c');
  const white = new THREE.Color('#eeeeea');
  const ax = new THREE.Vector3(0, SOCK_POLE_H - 0.05, 0).add(new THREE.Vector3(f.x, 0, f.z));
  const { ax: dx, az: dz } = restAxes();
  for (let i = 0; i < p.count; i++) {
    const along = p.getY(i) + SOCK_L / 2;
    const u = along / SOCK_L;
    // secção: y (para cima) e z (para o lado) do cilindro
    const cy = p.getZ(i);
    const cz = p.getX(i);
    cloth.set([along, cy, cz, u], i * 4);
    anc.set([ax.x, ax.y, ax.z, 1.7], i * 4);
    // cinco faixas, laranja na boca
    (Math.floor(u * 5 - 1e-4) % 2 === 0 ? orange : white).toArray(col, i * 3);
    p.setXYZ(i, ax.x + dx * along - dz * cz, ax.y + cy, ax.z + dz * along + dx * cz);
  }
  geo.setAttribute(ATTR_CLOTH, new THREE.BufferAttribute(cloth, 4));
  geo.setAttribute(ATTR_ANCHOR, new THREE.BufferAttribute(anc, 4));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // alphaTest mínimo: fica fora da pré-passagem do AO (que desenharia a posição de
  // repouso, sem o shader do tecido) sem cortar nada
  const mesh = clothMesh(geo, { vertexColors: true, side: THREE.DoubleSide, roughness: 0.75, alphaTest: 0.01 }, Mode.Sock, [SOCK_L, SOCK_R0]);
  return mesh;
}
