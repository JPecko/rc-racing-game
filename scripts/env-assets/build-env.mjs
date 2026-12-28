// Pipeline offline: lê os glTF originais (Poly Haven, CC0), gera LODs leves e
// escreve trees.glb e rocks.glb (meshopt + WebP) para public/assets/env/.
// Não faz parte do build do jogo; precisa de dependências próprias, numa pasta à parte:
//   npm i @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer sharp
//   python3 -I fetch-polyhaven.py <dl>   (modelos originais, ~200 MB)
//   node build-env.mjs <dl> <saída> [all|trees|rocks]
// Ver ASSETS.md.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { meshopt, prune, dedup, reorder, quantize } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';

const [DL, OUT] = process.argv.slice(2);
await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

// ---------------------------------------------------------------- utilidades

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function readSrc(name) {
  return io.read(path.join(DL, name, `${name}_1k.gltf`));
}

/** geometria de uma primitiva em arrays simples, já com a transformação do nó */
function primArrays(prim, matrix = null) {
  const P = prim.getAttribute('POSITION');
  const N = prim.getAttribute('NORMAL');
  const T = prim.getAttribute('TEXCOORD_0');
  const n = P.getCount();
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const a = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    P.getElement(i, a);
    pos.set(a, i * 3);
    N.getElement(i, a);
    nrm.set(a, i * 3);
    T.getElement(i, a);
    uv[i * 2] = a[0];
    uv[i * 2 + 1] = a[1];
  }
  if (matrix) {
    const m = matrix;
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      pos[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
      pos[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      pos[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      // só rotação+escala uniforme nos originais: normaliza depois
      const nx = nrm[i * 3], ny = nrm[i * 3 + 1], nz = nrm[i * 3 + 2];
      let ox = m[0] * nx + m[4] * ny + m[8] * nz;
      let oy = m[1] * nx + m[5] * ny + m[9] * nz;
      let oz = m[2] * nx + m[6] * ny + m[10] * nz;
      const l = Math.hypot(ox, oy, oz) || 1;
      nrm[i * 3] = ox / l;
      nrm[i * 3 + 1] = oy / l;
      nrm[i * 3 + 2] = oz / l;
    }
  }
  // KHR_texture_transform da cor base (casca repetida): passa para as próprias UV
  const info = prim.getMaterial()?.getBaseColorTextureInfo();
  const tt = info?.getExtension('KHR_texture_transform');
  if (tt) {
    const [ou, ov] = tt.getOffset();
    const [su, sv] = tt.getScale();
    for (let i = 0; i < n; i++) {
      uv[i * 2] = uv[i * 2] * su + ou;
      uv[i * 2 + 1] = uv[i * 2 + 1] * sv + ov;
    }
  }
  const idx = new Uint32Array(prim.getIndices().getArray());
  return { pos, nrm, uv, idx };
}

function bbox(pos) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], pos[i + k]);
      max[k] = Math.max(max[k], pos[i + k]);
    }
  }
  return { min, max };
}

/** componentes ligadas (pelos índices): lista de triângulos por componente */
function components(g) {
  const n = g.pos.length / 3;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (a) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const ia = g.idx;
  for (let t = 0; t < ia.length; t += 3) {
    const a = find(ia[t]);
    parent[find(ia[t + 1])] = a;
    parent[find(ia[t + 2])] = a;
  }
  const map = new Map();
  for (let t = 0; t < ia.length; t += 3) {
    const r = find(ia[t]);
    let l = map.get(r);
    if (!l) map.set(r, (l = []));
    l.push(t / 3);
  }
  return [...map.values()];
}

/** subconjunto de triângulos (reindexado) */
function subset(g, tris) {
  const remap = new Map();
  const idx = new Uint32Array(tris.length * 3);
  const pos = [], nrm = [], uv = [];
  let k = 0;
  for (const t of tris) {
    for (let c = 0; c < 3; c++) {
      const v = g.idx[t * 3 + c];
      let r = remap.get(v);
      if (r === undefined) {
        r = remap.size;
        remap.set(v, r);
        pos.push(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]);
        nrm.push(g.nrm[v * 3], g.nrm[v * 3 + 1], g.nrm[v * 3 + 2]);
        uv.push(g.uv[v * 2], g.uv[v * 2 + 1]);
      }
      idx[k++] = r;
    }
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx };
}

/** simplificação meshopt até ~`target` triângulos (mantém UV/normais dos vértices que ficam) */
function simplify(g, target, maxError = 0.05) {
  const tris = g.idx.length / 3;
  if (tris <= target) return g;
  // tenta do mais conservador ao mais agressivo até chegar perto do alvo
  const attempts = [
    () => MeshoptSimplifier.simplify(g.idx, g.pos, 3, target * 3, maxError, ['LockBorder'])[0],
    () => MeshoptSimplifier.simplify(g.idx, g.pos, 3, target * 3, maxError, [])[0],
    () => MeshoptSimplifier.simplify(g.idx, g.pos, 3, target * 3, maxError * 2, ['Permissive'])[0],
    () => MeshoptSimplifier.simplifySloppy(g.idx, g.pos, 3, null, target * 3, maxError * 2)[0],
  ];
  let out = g.idx;
  for (const a of attempts) {
    out = a();
    if (out.length / 3 <= target * 1.3) break;
  }
  return compact({ ...g, idx: out });
}

function compact(g) {
  const tris = [];
  for (let t = 0; t < g.idx.length / 3; t++) tris.push(t);
  return subset(g, tris);
}

function merge(list) {
  let nv = 0, ni = 0;
  for (const g of list) {
    nv += g.pos.length / 3;
    ni += g.idx.length;
  }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const g of list) {
    pos.set(g.pos, ov * 3);
    nrm.set(g.nrm, ov * 3);
    uv.set(g.uv, ov * 2);
    for (let i = 0; i < g.idx.length; i++) idx[oi + i] = g.idx[i] + ov;
    ov += g.pos.length / 3;
    oi += g.idx.length;
  }
  return { pos, nrm, uv, idx };
}

/** ramos: deita fora os raminhos pequenos (as folhas tapam-nos) e simplifica */
function branchesLod(g, minSize, target) {
  const keep = [];
  for (const c of components(g)) {
    const s = subset(g, c);
    const b = bbox(s.pos);
    const d = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    if (d >= minSize) keep.push(...c);
  }
  return simplify(subset(g, keep), target, 0.1);
}

/**
 * Folhagem: cada folha/raminho digitalizado (uma componente ligada) passa a um
 * cartão de 2 triângulos com o mesmo recorte do atlas. Fica só uma fração `keep`
 * das folhas, aumentadas para compensar a área. As normais curvam-se para fora da
 * copa (iluminação suave, sem cartões pretos).
 */
function foliageCards(g, { keep, grow, seed, center, radialMix = 0.65, skip = () => false, minAlpha = null }) {
  const rnd = mulberry32(seed);
  const comps = components(g);
  const pos = [], nrm = [], uv = [], idx = [];
  let made = 0;
  for (const c of comps) {
    if (rnd() > keep) continue;
    // vértices da componente
    const vs = new Set();
    for (const t of c) for (let k = 0; k < 3; k++) vs.add(g.idx[t * 3 + k]);
    let cx = 0, cy = 0, cz = 0, cu = 0, cv = 0, nx = 0, ny = 0, nz = 0;
    let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
    for (const v of vs) {
      cx += g.pos[v * 3]; cy += g.pos[v * 3 + 1]; cz += g.pos[v * 3 + 2];
      nx += g.nrm[v * 3]; ny += g.nrm[v * 3 + 1]; nz += g.nrm[v * 3 + 2];
      const u = g.uv[v * 2], w = g.uv[v * 2 + 1];
      cu += u; cv += w;
      umin = Math.min(umin, u); umax = Math.max(umax, u); vmin = Math.min(vmin, w); vmax = Math.max(vmax, w);
    }
    const m = vs.size;
    cx /= m; cy /= m; cz /= m; cu /= m; cv /= m;
    if (skip(cu, cv, umin, umax, vmin, vmax)) continue;
    // ajuste afim p = c + A (uv - uvc) por mínimos quadrados
    let suu = 0, suv = 0, svv = 0;
    const spu = [0, 0, 0], spv = [0, 0, 0];
    for (const v of vs) {
      const du = g.uv[v * 2] - cu, dv = g.uv[v * 2 + 1] - cv;
      const d = [g.pos[v * 3] - cx, g.pos[v * 3 + 1] - cy, g.pos[v * 3 + 2] - cz];
      suu += du * du; suv += du * dv; svv += dv * dv;
      for (let k = 0; k < 3; k++) { spu[k] += d[k] * du; spv[k] += d[k] * dv; }
    }
    const det = suu * svv - suv * suv;
    if (!(det > 1e-14)) continue;
    const iuu = svv / det, iuv = -suv / det, ivv = suu / det;
    const Au = [0, 0, 0], Av = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      Au[k] = spu[k] * iuu + spv[k] * iuv;
      Av[k] = spu[k] * iuv + spv[k] * ivv;
    }
    // margem de 3% à volta do recorte
    const mu = (umax - umin) * 0.03, mv = (vmax - vmin) * 0.03;
    const corners = [
      [umin - mu, vmin - mv],
      [umax + mu, vmin - mv],
      [umax + mu, vmax + mv],
      [umin - mu, vmax + mv],
    ];
    // normal do cartão (orientada como as normais originais) misturada com a radial da copa
    let fn = [Au[1] * Av[2] - Au[2] * Av[1], Au[2] * Av[0] - Au[0] * Av[2], Au[0] * Av[1] - Au[1] * Av[0]];
    const fl = Math.hypot(...fn) || 1;
    fn = fn.map((x) => x / fl);
    if (fn[0] * nx + fn[1] * ny + fn[2] * nz < 0) fn = fn.map((x) => -x);
    let rx = cx - center[0], ry = (cy - center[1]) * 0.8 + 0.25 * Math.hypot(cx - center[0], cz - center[2]), rz = cz - center[2];
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; ry /= rl; rz /= rl;
    let N = [fn[0] * (1 - radialMix) + rx * radialMix, fn[1] * (1 - radialMix) + ry * radialMix, fn[2] * (1 - radialMix) + rz * radialMix];
    const nl = Math.hypot(...N) || 1;
    N = N.map((x) => x / nl);
    const base = pos.length / 3;
    for (const [u, w] of corners) {
      const du = u - cu, dv = w - cv;
      pos.push(cx + (Au[0] * du + Av[0] * dv) * grow, cy + (Au[1] * du + Av[1] * dv) * grow, cz + (Au[2] * du + Av[2] * dv) * grow);
      nrm.push(...N);
      uv.push(u, w);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    made++;
  }
  return { geo: { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx: new Uint32Array(idx) }, cards: made, total: comps.length };
}

/** retângulos (UV) dos recortes de um atlas com fundo preto, numa região */
async function atlasSprites(file, region, { lo = 14, minArea = 400 } = {}) {
  const S = 512;
  const { data } = await sharp(file).resize(S, S, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const mask = new Uint8Array(S * S);
  for (let i = 0; i < S * S; i++) mask[i] = Math.max(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]) > lo ? 1 : 0;
  const seen = new Uint8Array(S * S);
  const out = [];
  const [u0, v0, u1, v1] = region.map((x) => Math.round(x * S));
  for (let y = v0; y < v1; y++) {
    for (let x = u0; x < u1; x++) {
      const i = y * S + x;
      if (!mask[i] || seen[i]) continue;
      // inundação (8 vizinhos, com uma folga de 2 px para juntar agulhas soltas)
      const stack = [i];
      seen[i] = 1;
      let area = 0, xmin = x, xmax = x, ymin = y, ymax = y;
      while (stack.length) {
        const j = stack.pop();
        const jx = j % S, jy = (j / S) | 0;
        area++;
        xmin = Math.min(xmin, jx); xmax = Math.max(xmax, jx); ymin = Math.min(ymin, jy); ymax = Math.max(ymax, jy);
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nx = jx + dx, ny = jy + dy;
            if (nx < u0 || ny < v0 || nx >= u1 || ny >= v1) continue;
            const k = ny * S + nx;
            if (mask[k] && !seen[k]) {
              seen[k] = 1;
              stack.push(k);
            }
          }
        }
      }
      if (area >= minArea) out.push({ u0: xmin / S, v0: ymin / S, u1: (xmax + 1) / S, v1: (ymax + 1) / S, area });
    }
  }
  return out;
}

/**
 * Copa de conífera com cartões de raminhos fotografados: as agulhas modeladas dão o
 * volume (agrupadas numa grelha de voxels); em cada voxel fica um raminho do atlas,
 * deitado para fora do tronco e um pouco para baixo, como os ramos de um abeto.
 */
function sprayCards(g, sprites, { voxel, minCount, len, seed, radialMix = 0.5 }) {
  const rnd = mulberry32(seed);
  const cells = new Map();
  for (let i = 0; i < g.pos.length; i += 3) {
    const x = g.pos[i], y = g.pos[i + 1], z = g.pos[i + 2];
    const key = `${Math.floor(x / voxel)},${Math.floor(y / voxel)},${Math.floor(z / voxel)}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = [0, 0, 0, 0]));
    c[0] += x; c[1] += y; c[2] += z; c[3]++;
  }
  const b = bbox(g.pos);
  const H = b.max[1];
  const pos = [], nrm = [], uv = [], idx = [];
  for (const [, c] of cells) {
    if (c[3] < minCount) continue;
    const cx = c[0] / c[3], cy = c[1] / c[3], cz = c[2] / c[3];
    let ox = cx, oz = cz;
    const r = Math.hypot(ox, oz);
    if (r < 1e-3) {
      const a = rnd() * Math.PI * 2;
      ox = Math.cos(a); oz = Math.sin(a);
    } else {
      ox /= r; oz /= r;
    }
    // desvio aleatório em azimute e inclinação para baixo
    const yaw = (rnd() - 0.5) * 0.9;
    const cy0 = Math.cos(yaw), sy0 = Math.sin(yaw);
    const dx = ox * cy0 - oz * sy0, dz = ox * sy0 + oz * cy0;
    const pitch = -0.15 - rnd() * 0.35;
    const dir = [dx * Math.cos(pitch), Math.sin(pitch), dz * Math.cos(pitch)];
    // lado (horizontal, perpendicular) rodado em torno de dir
    let side = [-dz, 0, dx];
    const roll = (rnd() - 0.5) * 0.9;
    const up = [dir[1] * side[2] - dir[2] * side[1], dir[2] * side[0] - dir[0] * side[2], dir[0] * side[1] - dir[1] * side[0]];
    side = side.map((v, k) => v * Math.cos(roll) + up[k] * Math.sin(roll));
    const sp = sprites[Math.floor(rnd() * sprites.length)];
    const aspect = (sp.u1 - sp.u0) / (sp.v1 - sp.v0);
    // raminhos mais curtos no topo (a copa afunila)
    const L = len * (0.75 + rnd() * 0.5) * (1 - 0.45 * (cy / H));
    const W = L * aspect;
    const base = [cx - dir[0] * L * 0.4, cy - dir[1] * L * 0.4, cz - dir[2] * L * 0.4];
    const corner = (s, t) => [base[0] + side[0] * s * W + dir[0] * t * L, base[1] + side[1] * s * W + dir[1] * t * L, base[2] + side[2] * s * W + dir[2] * t * L];
    // normal do cartão misturada com a radial (para fora do tronco e para cima)
    let n = [side[1] * dir[2] - side[2] * dir[1], side[2] * dir[0] - side[0] * dir[2], side[0] * dir[1] - side[1] * dir[0]];
    if (n[1] < 0) n = n.map((v) => -v);
    const rad = [ox * 0.8, 0.6, oz * 0.8];
    let N = n.map((v, k) => v * (1 - radialMix) + rad[k] * radialMix);
    const nl = Math.hypot(...N);
    N = N.map((v) => v / nl);
    const i0 = pos.length / 3;
    // base do raminho = fundo do recorte (v1), ponta = topo (v0)
    for (const [s, t, u, v] of [
      [-0.5, 0, sp.u0, sp.v1],
      [0.5, 0, sp.u1, sp.v1],
      [0.5, 1, sp.u1, sp.v0],
      [-0.5, 1, sp.u0, sp.v0],
    ]) {
      pos.push(...corner(s, t));
      nrm.push(...N);
      uv.push(u, v);
    }
    idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx: new Uint32Array(idx) };
}

// ---------------------------------------------------------------- texturas

async function webp(file, size, { quality = 82, alpha = false } = {}) {
  let img = sharp(file).resize(size, size, { fit: 'fill' });
  if (!alpha) img = img.removeAlpha();
  return img.webp({ quality, alphaQuality: 90, effort: 6 }).toBuffer();
}

/** atlas de folhas com fundo preto → RGBA: alfa pela luminância, cor do fundo = cor média das folhas */
async function cutoutAtlas(file, size, { lo = 14, hi = 42, quality = 85 } = {}) {
  const { data, info } = await sharp(file).resize(size, size, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height;
  const out = Buffer.alloc(n * 4);
  let sr = 0, sg = 0, sb = 0, sc = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
    const mx = Math.max(r, g, b);
    let a = (mx - lo) / (hi - lo);
    a = Math.max(0, Math.min(1, a));
    a = a * a * (3 - 2 * a);
    out[i * 4 + 3] = Math.round(a * 255);
    if (a > 0.95) {
      sr += r; sg += g; sb += b; sc++;
    }
  }
  const mr = sr / sc, mg = sg / sc, mb = sb / sc;
  // pinta o fundo com a cor média e "dilata" a cor das folhas para a orla (sem halo escuro)
  for (let i = 0; i < n; i++) {
    const a = out[i * 4 + 3] / 255;
    const k = a > 0.5 ? 1 : a * 2;
    const boost = a > 0 && a < 0.9 ? 1 / Math.max(0.35, a) : 1;
    out[i * 4] = Math.min(255, Math.round(data[i * 3] * boost * k + mr * (1 - k)));
    out[i * 4 + 1] = Math.min(255, Math.round(data[i * 3 + 1] * boost * k + mg * (1 - k)));
    out[i * 4 + 2] = Math.min(255, Math.round(data[i * 3 + 2] * boost * k + mb * (1 - k)));
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).webp({ quality, alphaQuality: 95, effort: 6 }).toBuffer();
}

// ---------------------------------------------------------------- documento de saída

class Out {
  constructor() {
    this.doc = new Document();
    this.buf = this.doc.createBuffer();
    this.scene = this.doc.createScene('env');
    this.doc.getRoot().setDefaultScene(this.scene);
    this.doc.createExtension(EXTTextureWebP).setRequired(true);
    this.texCache = new Map();
  }
  tex(name, data) {
    const t = this.doc.createTexture(name).setImage(data).setMimeType('image/webp').setURI(name + '.webp');
    return t;
  }
  material(name, { map, normal, orm, rough = 1, alpha = false, doubleSided = false, color = [1, 1, 1, 1] }) {
    const m = this.doc.createMaterial(name).setBaseColorFactor(color).setMetallicFactor(0).setRoughnessFactor(rough).setDoubleSided(doubleSided);
    if (map) m.setBaseColorTexture(map);
    if (normal) m.setNormalTexture(normal);
    if (orm) {
      m.setMetallicRoughnessTexture(orm);
      m.setOcclusionTexture(orm);
    }
    if (alpha) m.setAlphaMode('MASK').setAlphaCutoff(0.45);
    return m;
  }
  prim(g, material) {
    const d = this.doc;
    const p = d.createPrimitive()
      .setAttribute('POSITION', d.createAccessor().setType('VEC3').setArray(g.pos).setBuffer(this.buf))
      .setAttribute('NORMAL', d.createAccessor().setType('VEC3').setArray(g.nrm).setBuffer(this.buf))
      .setAttribute('TEXCOORD_0', d.createAccessor().setType('VEC2').setArray(g.uv).setBuffer(this.buf))
      .setIndices(d.createAccessor().setType('SCALAR').setArray(g.pos.length / 3 > 65535 ? g.idx : new Uint16Array(g.idx)).setBuffer(this.buf))
      .setMaterial(material);
    return p;
  }
  mesh(name, parts) {
    const mesh = this.doc.createMesh(name);
    let tris = 0;
    for (const [g, mat] of parts) {
      if (g.idx.length === 0) continue;
      mesh.addPrimitive(this.prim(g, mat));
      tris += g.idx.length / 3;
    }
    this.scene.addChild(this.doc.createNode(name).setMesh(mesh));
    console.log(`  ${name}: ${tris} triângulos`);
    return mesh;
  }
  async write(file) {
    await this.doc.transform(dedup(), prune(), reorder({ encoder: MeshoptEncoder }), quantize({ quantizeNormal: 10, quantizeTexcoord: 14, quantizePosition: 14 }), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
    await io.write(file, this.doc);
    console.log(file, (fs.statSync(file).size / 1024).toFixed(0), 'KB');
  }
}

const T = (name, f) => path.join(DL, name, 'textures', f);

// ---------------------------------------------------------------- árvores

async function buildTrees() {
  const out = new Out();
  // casca dos ramos e folhas: os dois "island_tree" partilham as mesmas texturas
  const barkMat = out.material('bark_branches', {
    map: out.tex('bark_branches_diff', await webp(T('island_tree_01', 'island_tree_01_branches_diff_1k.jpg'), 256)),
    normal: out.tex('bark_branches_nor', await webp(T('island_tree_01', 'island_tree_01_branches_nor_gl_1k.jpg'), 256)),
    rough: 0.95,
  });
  const leafMat = out.material('olive_leaves', {
    map: out.tex('olive_leaves', await cutoutAtlas(T('island_tree_01', 'island_tree_01_leaves_diff_1k.jpg'), 512)),
    alpha: true,
    doubleSided: true,
    rough: 0.8,
    color: [0.95, 1.0, 0.8, 1],
  });

  for (const [name, id, lod0Leaves, lod1Leaves, lod2Leaves] of [
    ['olive_a', 'island_tree_01', 6800, 1600, 450],
    ['olive_b', 'island_tree_02', 5200, 1300, 380],
  ]) {
    console.log(name);
    const src = await readSrc(id);
    const prims = src.getRoot().listMeshes()[0].listPrimitives();
    const trunk = primArrays(prims[0]);
    const leaves = primArrays(prims[1]);
    const branches = primArrays(prims[2]);
    const trunkMat = out.material(`${name}_trunk`, {
      map: out.tex(`${name}_trunk_diff`, await webp(T(id, `${id}_diff_1k.jpg`), 512)),
      normal: out.tex(`${name}_trunk_nor`, await webp(T(id, `${id}_nor_gl_1k.jpg`), 512)),
      orm: out.tex(`${name}_trunk_arm`, await webp(T(id, `${id}_arm_1k.jpg`), 256)),
    });
    const lb = bbox(leaves.pos);
    const center = [(lb.min[0] + lb.max[0]) / 2, lb.min[1] + (lb.max[1] - lb.min[1]) * 0.35, (lb.min[2] + lb.max[2]) / 2];
    const total = components(leaves).length;
    const f0 = foliageCards(leaves, { keep: lod0Leaves / total, grow: Math.sqrt(total / lod0Leaves) * 1.15, seed: 1, center });
    const f1 = foliageCards(leaves, { keep: lod1Leaves / total, grow: Math.sqrt(total / lod1Leaves) * 1.15, seed: 2, center });
    const f2 = foliageCards(leaves, { keep: lod2Leaves / total, grow: Math.sqrt(total / lod2Leaves) * 1.1, seed: 5, center });
    console.log(`  folhas: ${f0.total} → ${f0.cards} / ${f1.cards} cartões; copa`, lb.min.map((v) => v.toFixed(2)), lb.max.map((v) => v.toFixed(2)));
    out.mesh(`${name}_lod0`, [
      [simplify(trunk, 3000), trunkMat],
      [branchesLod(branches, 0.35, 3500), barkMat],
      [f0.geo, leafMat],
    ]);
    out.mesh(`${name}_lod1`, [
      [simplify(trunk, 700, 0.2), trunkMat],
      [branchesLod(branches, 0.7, 700), barkMat],
      [f1.geo, leafMat],
    ]);
    out.mesh(`${name}_lod2`, [
      [simplify(trunk, 200, 0.4), trunkMat],
      [branchesLod(branches, 1.6, 120), barkMat],
      [f2.geo, leafMat],
    ]);
  }

  // abeto: tronco/ramos modelados + raminhos com agulhas (fotografados)
  {
    const id = 'fir_sapling_medium';
    const src = await readSrc(id);
    const firBark = out.material('fir_bark', {
      map: out.tex('fir_bark_diff', await webp(T(id, `${id}_branches_diff_1k.jpg`), 256)),
      normal: out.tex('fir_bark_nor', await webp(T(id, `${id}_branches_nor_gl_1k.jpg`), 256)),
      rough: 0.95,
    });
    const twigMat = out.material('fir_twigs', {
      map: out.tex('fir_twigs', await cutoutAtlas(T(id, `${id}_twigs_diff_1k.jpg`), 512, { lo: 10, hi: 34 })),
      alpha: true,
      doubleSided: true,
      rough: 0.85,
      color: [0.95, 1.12, 0.7, 1],
    });
    const nodes = src.getRoot().listScenes()[0].listChildren();
    // recortes dos raminhos (à direita da faixa de casca, acima dos paus)
    const sprites = (await atlasSprites(T(id, `${id}_twigs_diff_1k.jpg`), [0.17, 0.0, 1.0, 0.86], { lo: 12, minArea: 900 }));
    console.log('  recortes de raminhos:', sprites.length, sprites.map((s) => `${s.u0.toFixed(2)},${s.v0.toFixed(2)}-${s.u1.toFixed(2)},${s.v1.toFixed(2)}`).join(' '));
    for (const [k, name] of [
      [0, 'fir_a'],
      [2, 'fir_b'],
    ]) {
      console.log(name);
      const prims = nodes[k].getMesh().listPrimitives();
      const stem = primArrays(prims[0]);
      const twigs = primArrays(prims[1]);
      const lb = bbox(twigs.pos);
      const c0 = sprayCards(twigs, sprites, { voxel: 0.24, minCount: 10, len: 0.95, seed: 3 });
      const c1 = sprayCards(twigs, sprites, { voxel: 0.45, minCount: 20, len: 1.4, seed: 4 });
      const c2 = sprayCards(twigs, sprites, { voxel: 0.85, minCount: 40, len: 2.4, seed: 6 });
      console.log(`  raminhos: ${c0.idx.length / 6} / ${c1.idx.length / 6} cartões; altura`, lb.max[1].toFixed(2));
      out.mesh(`${name}_lod0`, [
        [simplify(stem, 2500), firBark],
        [c0, twigMat],
      ]);
      out.mesh(`${name}_lod1`, [
        [simplify(stem, 400, 0.2), firBark],
        [c1, twigMat],
      ]);
      out.mesh(`${name}_lod2`, [
        [simplify(stem, 120, 0.5), firBark],
        [c2, twigMat],
      ]);
    }
  }
  await out.write(path.join(OUT, 'trees.glb'));
}

// ---------------------------------------------------------------- rochas

/** centra em XZ e assenta a base em y = 0 */
function grounded(g) {
  const b = bbox(g.pos);
  const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
  const pos = g.pos.slice();
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] -= cx;
    pos[i + 1] -= b.min[1];
    pos[i + 2] -= cz;
  }
  return { ...g, pos };
}

function nodeMatrix(node) {
  return node.getWorldMatrix();
}

async function buildRocks() {
  const out = new Out();
  const mats = {};
  for (const [id, rough] of [
    ['boulder_01', false],
    ['rock_07', false],
    ['rock_moss_set_01', true],
    ['rock_moss_set_02', true],
  ]) {
    const res = id === 'rock_07' ? 512 : 1024;
    const orm = rough ? null : out.tex(`${id}_arm`, await webp(T(id, `${id}_arm_1k.jpg`), 256));
    mats[id] = out.material(id, {
      map: out.tex(`${id}_diff`, await webp(T(id, `${id}_diff_1k.jpg`), res, { quality: 80 })),
      normal: out.tex(`${id}_nor`, await webp(T(id, `${id}_nor_gl_1k.jpg`), res, { quality: 80 })),
      orm,
      rough: rough ? 0.9 : 1,
    });
  }
  const rocks = [
    ['boulder_01', 0, 'boulder', 3000],
    ['rock_07', 0, 'rock_07', 1500],
    ['rock_moss_set_01', 0, 'moss_a', 1500],
    ['rock_moss_set_01', 2, 'moss_b', 1200],
    ['rock_moss_set_01', 4, 'moss_c', 1500],
    ['rock_moss_set_02', 1, 'moss_d', 1200],
    ['rock_moss_set_02', 3, 'moss_e', 1200],
    ['rock_moss_set_02', 5, 'moss_f', 1200],
  ];
  const cache = new Map();
  for (const [id, k, name, target] of rocks) {
    if (!cache.has(id)) cache.set(id, await readSrc(id));
    const node = cache.get(id).getRoot().listScenes()[0].listChildren()[k];
    const prim = node.getMesh().listPrimitives()[0];
    // só rotação/escala do nó (a posição no conjunto não interessa)
    const m = nodeMatrix(node).slice();
    m[12] = m[13] = m[14] = 0;
    const g = grounded(primArrays(prim, m));
    const b = bbox(g.pos);
    console.log(name, 'dim', b.max.map((v, i) => (v - b.min[i]).toFixed(2)).join(' x '));
    out.mesh(`${name}_lod0`, [[simplify(g, target, 0.02), mats[id]]]);
    // versão leve para as pedras pequenas das bermas
    out.mesh(`${name}_lod1`, [[simplify(g, 320, 0.08), mats[id]]]);
  }
  await out.write(path.join(OUT, 'rocks.glb'));
}

fs.mkdirSync(OUT, { recursive: true });
const what = process.argv[4] ?? 'all';
if (what === 'all' || what === 'rocks') await buildRocks();
if (what === 'all' || what === 'trees') await buildTrees();
