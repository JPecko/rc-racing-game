import * as THREE from 'three';
import { fbm, makeCanvas, mulberry32 } from '../../textures';
import { GLOVE_ATLAS } from './glove';

/**
 * Luva de competição (texturas procedimentais, geradas uma vez e partilhadas
 * por todos os pilotos): atlas de 1024² com
 *  - costas: microfibra preta (fibra fina), painel almofadado com pesponto,
 *    nervuras de silicone sobre os nós dos dedos, bordado "VELOX" em linha
 *    prateada; perfurações nas costas dos dedos
 *  - palma: camurça cinzenta (pelo macio), reforço cosido por cima com pontos
 *    de silicone, gasta e mais lisa onde o aro roda na mão; tiras de silicone
 *    nas polpas dos dedos e nas pontas, com pó
 *  - costuras laterais (sulco + pesponto dos dois lados) em todas as peças
 *  - punho de neopreno com debrum, bordado e canelado no pulso; tira de velcro
 *    (branca: a tinta do vértice dá-lhe a cor de destaque) com texto bordado
 * Mapas: cor (sRGB), normais (da altura) e rugosidade (canal G).
 *
 * O material junta-lhes, por shader: as rugas dos nós dos dedos (só onde o
 * atributo `glove.x` marca vincos, com a força pelo fecho da mão: `uCurl`),
 * a oclusão de contacto (`glove.z`: entre os dedos e contra o aro) e brilho de
 * tecido (sheen).
 */

export interface GloveMaps {
  map: THREE.DataTexture;
  normal: THREE.DataTexture;
  rough: THREE.DataTexture;
}

const S = 1024;
let cache: GloveMaps | null = null;

function dataTex(data: Uint8Array, srgb: boolean): THREE.DataTexture {
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const hexRGB = (h: string): [number, number, number] => {
  const c = new THREE.Color(h);
  return [c.r * 255, c.g * 255, c.b * 255];
};

const MICRO = hexRGB('#1b1c20');
const MICRO_PANEL = hexRGB('#232429');
const SUEDE = hexRGB('#4c4e54');
const SUEDE_PATCH = hexRGB('#3b3d42');
const SILICONE = hexRGB('#18191c');
const THREAD = hexRGB('#7d8086');
const THREAD_DARK = hexRGB('#26272b');
const EMBROIDERY = hexRGB('#d6d8dc');
const DUST = hexRGB('#8a7a62');
const NEOPRENE = hexRGB('#1f2024');

/** região do atlas em que o píxel cai, e (u, v) dentro dela */
type Region = 'palm' | 'finger' | 'thumb' | 'cuff' | 'strap' | null;
function regionOf(px: number, py: number, out: { u: number; v: number; idx: number }): Region {
  const x = px / S;
  const y = py / S;
  const test = (r: [number, number, number, number]) => {
    // a margem do atlas recebe a cor da borda (mipmaps)
    const m = 0.006;
    if (x < r[0] - m || x > r[2] + m || y < r[1] - m || y > r[3] + m) return false;
    out.u = Math.min(1, Math.max(0, (x - r[0]) / (r[2] - r[0])));
    out.v = Math.min(1, Math.max(0, (y - r[1]) / (r[3] - r[1])));
    return true;
  };
  if (test(GLOVE_ATLAS.palm)) return 'palm';
  for (let f = 0; f < 4; f++) {
    if (test(GLOVE_ATLAS.finger[f])) {
      out.idx = f;
      return 'finger';
    }
  }
  if (test(GLOVE_ATLAS.thumb)) return 'thumb';
  if (test(GLOVE_ATLAS.cuff)) return 'cuff';
  if (test(GLOVE_ATLAS.strap)) return 'strap';
  return null;
}

/** largura (px) de um retângulo do atlas em u e v */
const regW = (r: [number, number, number, number]) => (r[2] - r[0]) * S;
const regH = (r: [number, number, number, number]) => (r[3] - r[1]) * S;

/** texto bordado: máscara (0..1) desenhada num canvas do tamanho do atlas */
function embroideryMask(): Float32Array {
  const c = makeCanvas(S, S).getContext('2d', { willReadFrequently: true })!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, S, S);
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const put = (r: [number, number, number, number], u: number, v: number, text: string, size: number, mirror = false, spacing = 2) => {
    c.save();
    c.translate((r[0] + (r[2] - r[0]) * u) * S, (r[1] + (r[3] - r[1]) * v) * S);
    if (mirror) c.scale(-1, 1);
    c.font = `italic 900 ${size}px Archivo, "Arial Black", sans-serif`;
    (c as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${spacing}px`;
    c.fillText(text, 0, 0);
    c.restore();
  };
  // costas da mão (u 0,25 = meio das costas; o v cresce para os nós dos dedos)
  put(GLOVE_ATLAS.palm, 0.25, 0.47, 'VELOX', 40, true, 3);
  // punho: no meio das costas (u 0,5)
  put(GLOVE_ATLAS.cuff, 0.5, 0.5, 'VELOX', 30, false, 3);
  put(GLOVE_ATLAS.cuff, 0.5, 0.78, 'KART · 125', 12, false, 2);
  // tira: o texto dá a volta
  for (const u of [0.25, 0.75]) put(GLOVE_ATLAS.strap, u, 0.52, 'VELOX  RACING', 26, false, 2);
  const d = c.getImageData(0, 0, S, S).data;
  const out = new Float32Array(S * S);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4] / 255;
  return out;
}

function heightToNormal(h: Float32Array, k: number): Uint8Array {
  const out = new Uint8Array(S * S * 4);
  const at = (x: number, y: number) => h[Math.min(S - 1, Math.max(0, y)) * S + Math.min(S - 1, Math.max(0, x))];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * k;
      const dy = (at(x, y + 1) - at(x, y - 1)) * k;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * S + x) * 4;
      out[i] = Math.round((-dx / l) * 127.5 + 127.5);
      out[i + 1] = Math.round((-dy / l) * 127.5 + 127.5);
      out[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
      out[i + 3] = 255;
    }
  }
  return out;
}

export function gloveTextures(): GloveMaps {
  if (cache) return cache;
  const fine = fbm(S, 256, 2, 501, 0.6); // fibra
  const nap = fbm(S, 64, 3, 502, 0.55); // pelo da camurça
  const blot = fbm(S, 8, 3, 503, 0.5); // manchas de uso
  const emb = embroideryMask();
  const rnd = mulberry32(504);
  const speck = new Float32Array(S * S);
  for (let n = 0; n < 9000; n++) speck[Math.floor(rnd() * S * S)] = 0.5 + 0.5 * rnd();

  const H = new Float32Array(S * S);
  const map = new Uint8Array(S * S * 4);
  const rough = new Uint8Array(S * S * 4);
  const reg = { u: 0, v: 0, idx: 0 };

  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const i = py * S + px;
      const r = regionOf(px, py, reg);
      const { u, v } = reg;
      let col = MICRO;
      let h = 128;
      let ro = 190;
      let dust = 0;
      let wear = 0;
      /** costura ao longo de v em u = us (px de meia largura do sulco), pesponto a ±off */
      const seam = (us: number, wpx: number, thread: [number, number, number]) => {
        let du = Math.abs(u - us);
        du = Math.min(du, 1 - du);
        const dpx = du * wpx;
        if (dpx < 1.6) h -= 34 * (1 - dpx / 1.6);
        const st = Math.abs(dpx - 4.5);
        if (st < 1.3) {
          const along = (v * 512) % 6;
          if (along < 4) {
            h += 26;
            col = thread;
            ro = 165;
          }
        }
      };
      /** pesponto a contornar um retângulo arredondado (u0, v0, u1, v1) em px */
      const outline = (u0: number, v0: number, u1: number, v1: number, wpx: number, hpx: number, thread: [number, number, number], step: number) => {
        const x = u * wpx;
        const y = v * hpx;
        const dx = Math.max(u0 * wpx - x, 0, x - u1 * wpx);
        const dy = Math.max(v0 * hpx - y, 0, y - v1 * hpx);
        const inside = dx === 0 && dy === 0;
        const edge = inside ? Math.min(x - u0 * wpx, u1 * wpx - x, y - v0 * hpx, v1 * hpx - y) : -Math.hypot(dx, dy);
        return { inside, edge, stitch: inside && Math.abs(edge - 3.5) < 1.1 && (x + y) % step < step * 0.62, thread };
      };

      if (r === 'palm') {
        const wpx = regW(GLOVE_ATLAS.palm);
        const hpx = regH(GLOVE_ATLAS.palm);
        // u: 0 polegar, 0,25 costas, 0,5 mindinho, 0,75 palma
        const back = u > 0.02 && u < 0.48;
        if (back) {
          col = MICRO;
          h += (fine[i] - 0.5) * 14;
          ro = 188 + (fine[i] - 0.5) * 30;
          // painel almofadado com pesponto
          const o = outline(0.06, 0.1, 0.44, 0.72, wpx, hpx, THREAD, 7);
          if (o.inside) {
            col = MICRO_PANEL;
            h += 10 * sstep(0, 6, o.edge);
          }
          if (o.stitch) {
            h += 22;
            col = THREAD;
            ro = 165;
          }
          // nervuras de silicone sobre os nós dos dedos
          const kv = (v - 0.79) / 0.14;
          if (kv > 0 && kv < 1 && u > 0.05 && u < 0.45) {
            const ridge = Math.sin(kv * Math.PI * 3);
            if (ridge > 0) {
              h += 48 * Math.sqrt(ridge);
              col = SILICONE;
              ro = 105;
            }
          }
        } else {
          col = SUEDE;
          h += (nap[i] - 0.5) * 22 + (fine[i] - 0.5) * 6;
          ro = 238 + (nap[i] - 0.5) * 20;
          // reforço da palma cosido por cima, com pontos de silicone
          const o = outline(0.56, 0.18, 0.95, 0.93, wpx, hpx, THREAD_DARK, 6);
          if (o.inside) {
            col = SUEDE_PATCH;
            h += 16 * sstep(0, 3, o.edge);
            const gx = (u * wpx) % 13;
            const gy = (v * hpx + (Math.floor((u * wpx) / 13) % 2) * 6.5) % 13;
            const dd = Math.hypot(gx - 6.5, gy - 6.5);
            if (dd < 3.2) {
              h += 40 * Math.sqrt(1 - dd / 3.2);
              col = SILICONE;
              ro = 110;
            }
            // gasta onde o aro roda na mão (mais clara e mais lisa)
            wear = sstep(0.45, 0.85, v) * (1 - sstep(0.2, 0.45, Math.abs(u - 0.76) / 0.2)) * (0.6 + 0.8 * (blot[i] - 0.5));
          }
          if (o.stitch) {
            h += 20;
            col = THREAD_DARK;
            ro = 175;
          }
          dust = 0.35 * sstep(0.85, 1, v) + 0.15 * (1 - sstep(0, 0.12, v));
        }
        seam(0.0, wpx, THREAD);
        seam(0.5, wpx, THREAD);
        // bordado
        const e = emb[i];
        if (e > 0.1 && back) {
          col = EMBROIDERY.map((c, k) => c * e + col[k] * (1 - e)) as [number, number, number];
          h += 26 * e + (Math.sin(px * 1.9 + py * 0.6) > 0.2 ? 6 : 0) * e;
          ro = ro * (1 - e) + 145 * e;
        }
      } else if (r === 'finger' || r === 'thumb') {
        const rect = r === 'thumb' ? GLOVE_ATLAS.thumb : GLOVE_ATLAS.finger[reg.idx];
        const wpx = regW(rect);
        const hpx = regH(rect);
        // u: 0 lado do polegar, 0,25 costas, 0,5 outro lado, 0,75 palma
        const back = u > 0.02 && u < 0.48;
        if (back) {
          col = MICRO;
          h += (fine[i] - 0.5) * 14;
          ro = 188 + (fine[i] - 0.5) * 30;
          // perfurações (ventilação) nas costas da falange do meio
          if (r === 'finger' && v > 0.42 && v < 0.62) {
            const gx = (u * wpx) % 7;
            const gy = (v * hpx) % 7;
            const dd = Math.hypot(gx - 3.5, gy - 3.5);
            if (Math.abs(u - 0.25) < 0.12 && dd < 1.3) {
              h -= 45;
              col = [8, 8, 9];
            }
          }
        } else {
          col = SUEDE;
          h += (nap[i] - 0.5) * 22 + (fine[i] - 0.5) * 6;
          ro = 236 + (nap[i] - 0.5) * 20;
          // tiras de silicone nas polpas (através do dedo), mais juntas na ponta
          const pad = v > 0.2;
          if (pad && Math.abs(u - 0.75) < 0.17) {
            const pitch = v > 0.78 ? 7 : 10;
            const s = (v * hpx) % pitch;
            if (s < 2.6) {
              h += 34;
              col = SILICONE;
              ro = 112;
            }
          }
          wear = sstep(0.25, 0.7, v) * 0.5 * (0.6 + 0.8 * (blot[i] - 0.5));
          dust = 0.55 * sstep(0.82, 1, v);
        }
        // ponta reforçada: costura em U por cima da ponta
        if (v > 0.86 && v < 0.885) {
          h -= 18;
        }
        seam(0.0, wpx, THREAD);
        seam(0.5, wpx, THREAD);
      } else if (r === 'cuff') {
        const wpx = regW(GLOVE_ATLAS.cuff);
        const hpx = regH(GLOVE_ATLAS.cuff);
        col = NEOPRENE;
        h += (fine[i] - 0.5) * 10 + (nap[i] - 0.5) * 8;
        ro = 200 + (fine[i] - 0.5) * 20;
        // debrum na boca do punho
        if (v < 0.07) {
          h += 20 * Math.sin((v / 0.07) * Math.PI);
          col = MICRO_PANEL;
          ro = 175;
        }
        if (Math.abs(v - 0.085) * hpx < 1.2 && (u * wpx) % 6 < 4) {
          h += 20;
          col = THREAD;
        }
        // canelado elástico no pulso
        if (v > 0.86) {
          h += 14 * Math.sin(u * wpx * 1.1);
          ro = 215;
        }
        seam(0.0, wpx, THREAD);
        const e = emb[i];
        if (e > 0.1) {
          col = EMBROIDERY.map((c, k) => c * e + col[k] * (1 - e)) as [number, number, number];
          h += 24 * e;
          ro = ro * (1 - e) + 145 * e;
        }
        dust = 0.25 * (1 - sstep(0, 0.2, v));
      } else if (r === 'strap') {
        const hpx = regH(GLOVE_ATLAS.strap);
        // branco: a tinta do vértice dá a cor de destaque do piloto
        col = [236, 236, 236];
        h += (fine[i] - 0.5) * 10;
        ro = 175;
        // pesponto das bordas da tira
        for (const vs of [0.12, 0.88]) {
          if (Math.abs(v - vs) * hpx < 1.2 && (u * 512) % 6 < 4) {
            h += 20;
            col = [60, 60, 64];
          }
        }
        if (v < 0.05 || v > 0.95) h -= 20;
        const e = emb[i];
        if (e > 0.1) {
          col = [30, 31, 35].map((c, k) => c * e + col[k] * (1 - e)) as [number, number, number];
          h += 22 * e;
          ro = ro * (1 - e) + 150 * e;
        }
      } else {
        col = MICRO;
      }

      // uso: camurça mais clara e mais lisa; pó nos sítios de contacto
      let cr = col[0];
      let cg = col[1];
      let cb = col[2];
      if (wear > 0) {
        const w = Math.min(1, wear);
        cr += 22 * w;
        cg += 22 * w;
        cb += 21 * w;
        ro -= 40 * w;
        h -= 6 * w * (nap[i] - 0.5);
      }
      const dd = dust * (0.35 + 0.65 * blot[i]) + speck[i] * dust;
      if (dd > 0) {
        const k = Math.min(0.55, dd * 0.5);
        cr = cr * (1 - k) + DUST[0] * k;
        cg = cg * (1 - k) + DUST[1] * k;
        cb = cb * (1 - k) + DUST[2] * k;
        ro += 25 * k;
      }
      const j = i * 4;
      map[j] = Math.max(0, Math.min(255, cr));
      map[j + 1] = Math.max(0, Math.min(255, cg));
      map[j + 2] = Math.max(0, Math.min(255, cb));
      map[j + 3] = 255;
      rough[j + 1] = Math.max(0, Math.min(255, ro));
      rough[j + 3] = 255;
      H[i] = h;
    }
  }
  const normal = heightToNormal(H, 0.045);
  cache = { map: dataTex(map, true), normal: dataTex(normal, false), rough: dataTex(rough, false) };
  return cache;
}

/** uniformes por piloto: fecho de cada mão (0..1) e força das rugas */
export interface GloveUniforms {
  uCurl: { value: THREE.Vector2 };
  uWrinkle: { value: number };
}

export function createGloveMaterial(ghost: boolean): { material: THREE.MeshStandardMaterial; uniforms: GloveUniforms } {
  const t = gloveTextures();
  const common = {
    vertexColors: true,
    map: t.map,
    normalMap: t.normal,
    normalScale: new THREE.Vector2(1, 1),
    roughnessMap: t.rough,
    roughness: 1,
    metalness: 0,
  };
  const m = ghost
    ? new THREE.MeshStandardMaterial(common)
    : new THREE.MeshPhysicalMaterial({ ...common, sheen: 0.55, sheenRoughness: 0.55, sheenColor: new THREE.Color('#5a5c62') });
  const uniforms: GloveUniforms = { uCurl: { value: new THREE.Vector2(0.3, 0.3) }, uWrinkle: { value: 1 } };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uCurl = uniforms.uCurl;
    shader.uniforms.uWrinkle = uniforms.uWrinkle;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 glove;\nvarying vec3 vGlove;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlove = glove;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGlove;\nuniform vec2 uCurl;\nuniform float uWrinkle;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
  // oclusão de contacto: entre os dedos e contra o aro
  diffuseColor.rgb *= mix( 0.45, 1.0, vGlove.z );`,
      )
      .replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  {
    // rugas do tecido nos vincos, pelo fecho da mão (cristas através do v, onduladas em u)
    float gCurl = vGlove.y > 0.5 ? uCurl.y : uCurl.x;
    float gw = vGlove.x * gCurl * uWrinkle;
    if ( gw > 0.002 ) {
      vec2 wuv = vNormalMapUv;
      float ph = wuv.y * 380.0 + sin( wuv.x * 210.0 ) * 1.6 + sin( wuv.x * 77.0 + wuv.y * 160.0 ) * 1.1;
      float ridge = sin( ph );
      mapN.y += cos( ph ) * gw * 1.1;
      mapN.x += sin( ph * 0.5 + wuv.x * 90.0 ) * gw * 0.3;
      diffuseColor.rgb *= 1.0 - 0.22 * gw * ( 0.5 - 0.5 * ridge );
    }
  }`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
  reflectedLight.indirectDiffuse *= vGlove.z;
  reflectedLight.indirectSpecular *= mix( 0.35, 1.0, vGlove.z );`,
      );
  };
  m.customProgramCacheKey = () => (ghost ? 'driver-glove-ghost' : 'driver-glove');
  return { material: m, uniforms };
}
