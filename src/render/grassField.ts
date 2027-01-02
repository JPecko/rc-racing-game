import * as THREE from 'three';
import type { Track } from '../track/track';
import { FX } from './fx/settings';
import { type EnvPlan, TREE_MODELS } from './layout';
import { hideFromReflections } from './reflections';
import { makeCanvas, mulberry32 } from './textures';
import { GD_COMMON_GLSL, gdScaleUniform, grassFieldReach } from './ground/groundGlsl';
import type { Terrain } from './terrain';
import { WIND_GLSL, WIND_UNIFORMS } from './wind';
import { GROUND_DAMAGE_GLSL, damageUniforms } from './groundDamage';

/** terreno plano (sem o efeito): uma textura de 1×1 a zero */
const FLAT = (() => {
  const t = new THREE.DataTexture(new Uint16Array([0]), 1, 1, THREE.RedFormat, THREE.HalfFloatType);
  t.needsUpdate = true;
  return t;
})();

/**
 * Relva densa perto da câmara (`FX.grassField`): tufos de lâminas, tudo na GPU.
 *
 * - Dois anéis de tufos instanciados à volta da câmara (perto: células pequenas e
 *   lâminas finas; longe: células maiores), cada um uma grelha fixa no mundo: cada
 *   célula tem sempre o mesmo tufo (posição, altura e rumo por hash), por isso a relva
 *   não "nada" quando a câmara anda. O vertex shader calcula tudo a partir de
 *   `gl_InstanceID` e da posição da câmara; não há trabalho no CPU por imagem.
 * - Um mapa do recinto diz onde há relva e de que altura (`grassMask`):
 *   R = densidade (0 na pista, nos pavimentos, caminhos, terra gasta e boxes; a relva
 *   entra uns centímetros no asfalto, como nas bermas reais), G = relva por cortar
 *   (junto às barreiras, à vedação, às árvores, pneus, postes e paredes).
 * - A cor de cada tufo é a do próprio chão cozido nesse ponto (relva verde, seca, a
 *   faixa regada...): a relva assenta no chão sem costura. Lâminas mais escuras em baixo
 *   (oclusão entre elas) e mais claras e amareladas nas pontas.
 * - O vento (wind.ts) dobra as lâminas; ao longe encolhem até ao chão (sem saltos).
 *
 * As malhas ficam fora da pré-passagem do AO (alphaTest mínimo: essa passagem não corre
 * este vertex shader), dos reflexos e das sombras.
 */

/**
 * mapa do recinto: canto, lado (m) e textura. R densidade da relva, G relva alta,
 * B terra à vista (caminhos, chão pisado, bermas gastas; sem o corte da vedação),
 * A pavimento (pista, paddock, estradas, edifícios). O chão (`FX.groundDetail`) usa B e A
 * para escolher o material; a relva só R e G.
 */
export interface GrassMask {
  x0: number;
  z0: number;
  size: number;
  tex: THREE.DataTexture;
}

/** largura da fita do piso (como em trackMesh.buildSurface) */
function ribbonHalf(track: Track, barrierR: number): number {
  // margem de asfalto: a fita vai até debaixo da barreira mais afastada
  if (track.pavedMargin) return track.barrierHalf + barrierR;
  return track.barrierHalf > track.halfWidth ? track.halfWidth : track.halfWidth + barrierR;
}

export function buildGrassMask(track: Track, plan: EnvPlan, x0: number, z0: number, size: number, barrierR: number): GrassMask {
  const kart = track.disc.id === 'kart';
  const N = kart ? 2048 : 1024;
  const k = N / size;
  const dens = makeCanvas(N, N);
  const tall = makeCanvas(N, N);
  const soil = makeCanvas(N, N);
  const paved = makeCanvas(N, N);
  const dc = dens.getContext('2d', { willReadFrequently: true })!;
  const tc = tall.getContext('2d', { willReadFrequently: true })!;
  const oc = soil.getContext('2d', { willReadFrequently: true })!;
  const pc = paved.getContext('2d', { willReadFrequently: true })!;
  for (const c of [oc, pc]) {
    c.fillStyle = '#000';
    c.fillRect(0, 0, N, N);
  }
  dc.fillStyle = '#fff';
  dc.fillRect(0, 0, N, N);
  tc.fillStyle = '#000';
  tc.fillRect(0, 0, N, N);
  for (const c of [dc, tc, oc, pc]) {
    c.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
    c.lineCap = c.lineJoin = 'round';
  }
  const loop = (c: CanvasRenderingContext2D, lat: (i: number) => number) => {
    c.beginPath();
    for (let i = 0; i <= track.count; i += 2) {
      const j = i % track.count;
      const l = lat(j);
      const x = track.px[j] + track.leftX(j) * l;
      const z = track.pz[j] + track.leftZ(j) * l;
      if (i === 0) c.moveTo(x, z);
      else c.lineTo(x, z);
    }
    c.closePath();
    c.stroke();
  };
  const poly = (c: CanvasRenderingContext2D, pts: [number, number][]) => {
    c.beginPath();
    pts.forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z)));
    c.closePath();
  };
  const disc = (c: CanvasRenderingContext2D, x: number, z: number, r: number) => {
    c.beginPath();
    c.arc(x, z, r, 0, Math.PI * 2);
    c.fill();
  };

  // --- densidade
  dc.strokeStyle = '#000';
  dc.fillStyle = '#000';
  // pista: a relva entra ~3 cm na borda (mais numa pista RC, à escala, não)
  const hw = ribbonHalf(track, barrierR);
  dc.lineWidth = 2 * (hw - (kart ? (FX.groundDetail ? 0.06 : 0.03) : 0.01));
  loop(dc, () => 0);
  // terra gasta junto às pistas de terra (com uma orla rala)
  {
    for (let i = 0; i < track.count; i += 2) {
      const s = track.surfaceAt(i);
      if (s.dust < 0.3) continue;
      dc.globalAlpha = 0.5;
      dc.beginPath();
      dc.arc(track.px[i], track.pz[i], hw + 0.6, 0, Math.PI * 2);
      dc.fill();
      dc.globalAlpha = 1;
    }
  }
  for (const p of plan.paved) {
    poly(dc, p.pts);
    dc.fill();
  }
  for (const b of plan.buildings) {
    poly(dc, b.pts);
    dc.fill();
  }
  for (const l of plan.lanes) {
    dc.lineWidth = l.width + 0.6;
    dc.beginPath();
    l.pts.forEach(([x, z], i) => (i ? dc.lineTo(x, z) : dc.moveTo(x, z)));
    dc.stroke();
  }
  for (const path of plan.paths) {
    dc.globalAlpha = Math.min(1, path.alpha * 1.4);
    dc.lineWidth = path.width;
    dc.beginPath();
    path.pts.forEach(([x, z], i) => (i ? dc.lineTo(x, z) : dc.moveTo(x, z)));
    dc.stroke();
    dc.globalAlpha = 1;
  }
  for (const p of plan.pads) {
    dc.save();
    dc.translate(p.x, p.z);
    dc.rotate(-p.rot);
    dc.globalAlpha = Math.min(1, 0.4 + p.alpha);
    dc.fillRect(-p.w / 2, -p.d / 2, p.w, p.d);
    dc.restore();
  }
  dc.globalAlpha = 1;
  for (const o of plan.keepOut) disc(dc, o.x, o.z, o.r * 0.8);
  // tendas, bancada, torre: chão pisado
  for (const p of plan.kartPits) disc(dc, p.x, p.z, 2.6);
  if (plan.grandstand) {
    const g = plan.grandstand;
    dc.save();
    dc.translate(g.x, g.z);
    dc.rotate(-g.rot);
    dc.fillRect(-g.length / 2 - 1, -3, g.length + 2, 6);
    dc.restore();
  }
  // --- terra à vista e pavimento (para o material do chão)
  oc.strokeStyle = oc.fillStyle = '#fff';
  pc.strokeStyle = pc.fillStyle = '#fff';
  // a borda da fita do kart é recortada no shader (FX.groundDetail): por baixo, chão
  pc.lineWidth = 2 * (hw - (kart ? 0.12 : 0));
  loop(pc, () => 0);
  for (const p of [...plan.paved, ...plan.buildings]) {
    poly(pc, p.pts);
    pc.fill();
    // orla de terra pisada à volta (como na cozedura)
    oc.globalAlpha = 0.45;
    oc.lineWidth = 4;
    poly(oc, p.pts);
    oc.stroke();
    oc.globalAlpha = 1;
  }
  for (const l of plan.lanes) {
    for (const [c, w, al] of [[oc, l.width + 2.5, 0.4], [pc, l.width, 1]] as const) {
      c.globalAlpha = al;
      c.lineWidth = w;
      c.beginPath();
      l.pts.forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z)));
      c.stroke();
    }
  }
  pc.globalAlpha = oc.globalAlpha = 1;
  for (const path of plan.paths) {
    oc.globalAlpha = Math.min(1, path.alpha * 1.3);
    oc.lineWidth = path.width * 1.1;
    oc.beginPath();
    path.pts.forEach(([x, z], i) => (i ? oc.lineTo(x, z) : oc.moveTo(x, z)));
    oc.stroke();
  }
  for (const p of plan.pads) {
    oc.save();
    oc.translate(p.x, p.z);
    oc.rotate(-p.rot);
    oc.globalAlpha = Math.min(1, 0.3 + p.alpha);
    oc.fillRect(-p.w / 2 - 0.3, -p.d / 2 - 0.3, p.w + 0.6, p.d + 0.6);
    oc.restore();
  }
  oc.globalAlpha = 1;
  for (const p of plan.kartPits) disc(oc, p.x, p.z, 2.4);
  // terra gasta junto às pistas de terra
  for (let i = 0; i < track.count; i += 2) {
    const s = track.surfaceAt(i);
    if (s.dust < 0.3) continue;
    oc.globalAlpha = 0.55;
    disc(oc, track.px[i], track.pz[i], hw + 0.5);
    oc.globalAlpha = 1;
    disc(oc, track.px[i], track.pz[i], hw + 0.12);
  }
  // kart: berma gasta junto ao asfalto (as rodas de fora pisam-na), aos bocados
  if (kart && track.barrierHalf > track.halfWidth && !track.pavedMargin) {
    let sd = 3;
    const r2 = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < track.count; i += 1) {
      if (r2() > 0.35) continue;
      const side = r2() < 0.5 ? 1 : -1;
      const off = hw + 0.05 + r2() * 0.25;
      oc.globalAlpha = 0.25 + r2() * 0.4;
      disc(oc, track.px[i] + track.leftX(i) * off * side, track.pz[i] + track.leftZ(i) * off * side, 0.15 + r2() * 0.35);
    }
    oc.globalAlpha = 1;
  }

  // fora da vedação: não (campos, estradas; e ao longe não se vê)
  dc.setTransform(1, 0, 0, 1, 0, 0);
  dc.globalCompositeOperation = 'destination-in';
  dc.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
  const f = plan.fence;
  const fence: [number, number][] = plan.fencePoly ?? [
    [f.minX - 6, f.minZ - 6],
    [f.maxX + 6, f.minZ - 6],
    [f.maxX + 6, f.maxZ + 6],
    [f.minX - 6, f.maxZ + 6],
  ];
  dc.fillStyle = '#fff';
  poly(dc, fence);
  dc.fill();
  dc.globalCompositeOperation = 'source-over';

  // --- relva alta (por cortar) junto ao que o corta-relva não alcança
  tc.strokeStyle = '#fff';
  tc.fillStyle = '#fff';
  const R = barrierR;
  if (track.barrierHalf > track.halfWidth || !kart) {
    tc.lineWidth = kart ? 0.9 : 0.35;
    for (const side of [1, -1]) loop(tc, (j) => side * (track.barrierAt(j, side) + R + (kart ? 0.25 : 0.08)));
  }
  tc.lineWidth = kart ? 1.4 : 0.6;
  poly(tc, fence);
  tc.stroke();
  for (const t of plan.trees) disc(tc, t.x, t.z, 0.9 * t.s * TREE_MODELS[t.model].scale);
  for (const t of plan.tires) disc(tc, t.x, t.z, 0.55);
  for (const fl of [...plan.flags, ...plan.flagPoles]) disc(tc, fl.x, fl.z, 0.35);
  if (plan.windsock) disc(tc, plan.windsock.x, plan.windsock.z, 0.4);
  if (plan.tower) disc(tc, plan.tower.x, plan.tower.z, 1.1);
  for (const r of plan.rocks) disc(tc, r.x, r.z, r.size * 0.75);
  tc.lineWidth = 1.2;
  for (const b of plan.buildings) {
    poly(tc, b.pts);
    tc.stroke();
  }
  // e manchas espalhadas de ervas mais altas
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  tc.globalAlpha = 0.45;
  for (let i = 0; i < (size * size) / 120; i++) disc(tc, x0 + rnd() * size, z0 + rnd() * size, 0.3 + rnd() * 1.2);
  tc.globalAlpha = 1;
  // um só desfoque no fim (com o filtro ligado durante o desenho, cada forma desfocava o canvas todo)
  const soft = makeCanvas(N, N);
  const sc = soft.getContext('2d', { willReadFrequently: true })!;
  sc.filter = `blur(${Math.max(1, Math.round(0.25 * k))}px)`;
  sc.drawImage(tall, 0, 0);
  const softO = makeCanvas(N, N);
  const so = softO.getContext('2d', { willReadFrequently: true })!;
  so.filter = `blur(${Math.max(1, Math.round(0.12 * k))}px)`;
  so.drawImage(soil, 0, 0);

  const dd = dc.getImageData(0, 0, N, N).data;
  const td = sc.getImageData(0, 0, N, N).data;
  const od = so.getImageData(0, 0, N, N).data;
  const pd = pc.getImageData(0, 0, N, N).data;
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    data[i * 4] = dd[i * 4];
    data[i * 4 + 1] = td[i * 4];
    data[i * 4 + 2] = od[i * 4];
    data[i * 4 + 3] = pd[i * 4];
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return { x0, z0, size, tex };
}

// ---------------------------------------------------------------------------
// lâminas

/**
 * Tufo de `blades` lâminas finas, cada uma com `segs` troços (dois vértices por linha
 * e um na ponta). A forma (curvatura, afunilar, vento, LOD) monta-se no vertex shader;
 * a geometria só leva o que é fixo de cada lâmina:
 *  - position: raiz no tufo (x, z; diâmetro 1) e y = t (0 na base, 1 na ponta)
 *  - aBlade: rumo da face (rad), lado (-1 esquerda, 1 direita, 0 ponta), altura relativa,
 *    curvatura (quanto se deita com o próprio peso)
 *  - aBlade2: rumo para onde se deita (rad, para fora do tufo), cor (0..1), largura
 *    relativa, ordem (0..1; ao longe as de ordem alta saem primeiro)
 */
function bladeClump(blades: number, segs: number, seed: number): THREE.InstancedBufferGeometry {
  const rnd = mulberry32(seed);
  const pos: number[] = [];
  const a1: number[] = [];
  const a2: number[] = [];
  const idx: number[] = [];
  // ordem baralhada: ao rarear com a distância saem lâminas espalhadas por todo o tufo
  const order = Array.from({ length: blades }, (_, i) => i);
  for (let i = blades - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (let b = 0; b < blades; b++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 0.5;
    const cx = Math.cos(a) * r;
    const cz = Math.sin(a) * r;
    const face = rnd() * Math.PI;
    const hf = 0.5 + rnd() * 0.6;
    // a maioria quase direita, algumas bem deitadas
    const curl = 0.08 + rnd() * rnd() * 0.85;
    const lean = a + (rnd() - 0.5) * 1.4;
    const col = rnd();
    const wf = 0.7 + rnd() * 0.6;
    const rank = (order[b] + 0.5) / blades;
    const v0 = pos.length / 3;
    const push = (t: number, side: number) => {
      pos.push(cx, t, cz);
      a1.push(face, side, hf, curl);
      a2.push(lean, col, wf, rank);
    };
    for (let k = 0; k < segs; k++) {
      // linhas mais juntas perto da ponta (é aí que a lâmina mais dobra)
      const t = 1 - Math.pow(1 - k / segs, 1.25);
      push(t, -1);
      push(t, 1);
    }
    push(1, 0);
    for (let k = 0; k < segs - 1; k++) {
      const q = v0 + k * 2;
      idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
    }
    const q = v0 + (segs - 1) * 2;
    idx.push(q, q + 1, q + 2);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(a1, 4));
  g.setAttribute('aBlade2', new THREE.Float32BufferAttribute(a2, 4));
  g.setIndex(idx);
  return g;
}

interface Ring {
  /** lado da célula (m), raio interior e exterior (m) */
  cell: number;
  inner: number;
  outer: number;
  /** diâmetro do tufo (m), altura da relva cortada (m) e largura de uma lâmina (m) */
  spread: number;
  height: number;
  blade: number;
  blades: number;
  segs: number;
  /** fração das células com tufo (onde a densidade é 1) */
  fill: number;
}

const _v = new THREE.Vector3();
const _px = new THREE.Vector2();

/**
 * Caixa (x0, z0, x1, z1) do chão que a câmara pode ver dentro do raio R: o setor entre
 * os rumos (no plano XZ) dos quatro cantos do ecrã. Com a câmara a olhar muito para
 * baixo (ou para trás de si própria) fica o quadrado todo.
 */
function visibleBox(cam: THREE.Camera, R: number, m: number, out: number[]): void {
  const e = cam.matrixWorld.elements;
  const px = e[12], py = e[13], pz = e[14];
  let full = !(cam as THREE.PerspectiveCamera).isPerspectiveCamera;
  let a0 = 0, dmin = 0, dmax = 0;
  const dirOf = (sx: number, sy: number): number | null => {
    _v.set(sx, sy, 0.5).unproject(cam);
    const dx = _v.x - px, dy = _v.y - py, dz = _v.z - pz;
    const l = Math.hypot(dx, dz);
    return l < 0.15 * Math.hypot(dx, dy, dz) ? null : Math.atan2(dz, dx);
  };
  if (!full) {
    const c = dirOf(0, 0);
    if (c == null) full = true;
    else {
      a0 = c;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const a = dirOf(sx, sy);
        if (a == null) { full = true; break; }
        let d = a - a0;
        d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
        dmin = Math.min(dmin, d);
        dmax = Math.max(dmax, d);
      }
      if (dmax - dmin > 2.7) full = true;
    }
  }
  if (full) {
    out[0] = px - R; out[1] = pz - R; out[2] = px + R; out[3] = pz + R;
    return;
  }
  let x0 = px - m, x1 = px + m, z0 = pz - m, z1 = pz + m;
  const add = (a: number) => {
    const x = px + Math.cos(a) * R, z = pz + Math.sin(a) * R;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  };
  add(a0 + dmin - 0.06);
  add(a0 + dmax + 0.06);
  for (let k = 0; k < 4; k++) {
    let d = (k * Math.PI) / 2 - a0;
    d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
    if (d > dmin && d < dmax) add(a0 + d);
  }
  out[0] = Math.max(x0, px - R); out[1] = Math.max(z0, pz - R);
  out[2] = Math.min(x1, px + R); out[3] = Math.min(z1, pz + R);
}

function ringMesh(ring: Ring, last: boolean, kart: boolean, mask: GrassMask, ground: { tex: THREE.Texture; x0: number; z0: number; size: number }, seed: number, terr: Terrain | null): THREE.Mesh {
  const geo = bladeClump(ring.blades, ring.segs, seed);
  geo.instanceCount = 0;
  const uniforms = {
    ...WIND_UNIFORMS,
    ...damageUniforms,
    ...gdScaleUniform(kart),
    uGrassMask: { value: mask.tex },
    uGrassMaskTr: { value: new THREE.Vector3(mask.x0, mask.z0, mask.size) },
    uGroundMap: { value: ground.tex },
    uGroundTr: { value: new THREE.Vector3(ground.x0, ground.z0, ground.size) },
    uRing: { value: new THREE.Vector4(ring.cell, ring.outer, ring.inner, last ? 1 : 0) },
    uGrid: { value: new THREE.Vector3(0, 0, 1) },
    uClump: { value: new THREE.Vector4(ring.spread, ring.height, ring.fill, ring.blade) },
    uPx: { value: 0.001 },
    // altura do chão (terrain.ts): grelha de N pontos de CELL m a partir de (x0, z0)
    uTerrain: { value: terr?.tex ?? FLAT },
    uTerrTr: { value: new THREE.Vector4(terr?.x0 ?? 0, terr?.z0 ?? 0, terr ? terr.size / (terr.tex.image.width - 1) : 1, terr?.tex.image.width ?? 1) },
  };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide, alphaTest: 0.01 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${WIND_GLSL}
        ${GROUND_DAMAGE_GLSL}
        ${GD_COMMON_GLSL}
        // hash sem seno (Hoskins): o fract(sin(...)) com índices de célula grandes perde precisão
        // na GPU e dava 0 em linhas inteiras (tufos no meio da pista)
        float ntHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        attribute vec4 aBlade;
        attribute vec4 aBlade2;
        uniform sampler2D uGrassMask;
        uniform vec3 uGrassMaskTr;
        uniform sampler2D uGroundMap;
        uniform vec3 uGroundTr;
        uniform vec4 uRing;
        uniform vec3 uGrid;
        uniform vec4 uClump;
        uniform float uPx;
        uniform sampler2D uTerrain;
        uniform vec4 uTerrTr;
        varying vec3 vGrassCol;
        varying float vGrassT;
        varying float vGrassAo;
        vec3 grassP; vec3 grassN;
        void grassCompute() {
          // por omissão: tufo/lâmina fora (todos os vértices no mesmo ponto: triângulos sem área)
          grassP = vec3(0.0, -1000.0, 0.0);
          grassN = vec3(0.0, 1.0, 0.0);
          vGrassCol = vec3(0.0); vGrassT = 0.0; vGrassAo = 1.0;
          float id = float(gl_InstanceID);
          vec2 cw = uGrid.xy + vec2(mod(id, uGrid.z), floor(id / uGrid.z));
          vec2 xz = (cw + vec2(ntHash(cw), ntHash(cw + 17.3))) * uRing.x;
          float dist = distance(xz, cameraPosition.xz);
          // troca entre anéis: na faixa comum, o de dentro perde tufos ao acaso e o de fora
          // ganha-os (sem degrau de altura); o último encolhe até ao chão
          float fin = uRing.z > 0.0 ? smoothstep(uRing.z * 0.8, uRing.z, dist) : 1.0;
          float fout = 1.0 - smoothstep(uRing.y * (uRing.w > 0.5 ? 0.6 : 0.8), uRing.y, dist);
          if (ntHash(cw + 41.3) >= fin * fout) return;
          float gy = textureLod(uTerrain, ((xz - uTerrTr.xy) / uTerrTr.z + 0.5) / uTerrTr.w, 0.0).r;
          // fora do ecrã (a caixa do CPU é larga): nada
          {
            vec3 vc = (viewMatrix * vec4(xz.x, gy + uClump.y, xz.y, 1.0)).xyz;
            float rad = uClump.x * 0.7 + uClump.y * 3.5 + 0.03;
            float tx = 1.0 / projectionMatrix[0][0];
            float ty = 1.0 / projectionMatrix[1][1];
            float zf = -vc.z;
            if (zf < -rad || abs(vc.x) > zf * tx + rad * sqrt(1.0 + tx * tx) || abs(vc.y) > zf * ty + rad * sqrt(1.0 + ty * ty)) return;
          }
          vec4 m = textureLod(uGrassMask, (xz - uGrassMaskTr.xy) / uGrassMaskTr.z, 0.0);
          float tall = m.g;
          // clareiras (gdCover): poucas lâminas, e mais baixas; junto às barreiras não
          float cover = max(gdCover(xz), tall);
          // o mapa é grosseiro (~0,2–0,3 m/px): a aresta desenhada fica onde o bilinear passa por 0,5
          float dens = clamp((m.r - 0.5) * 2.5, 0.0, 1.0) * mix(uClump.z, 1.0, tall) * mix(0.1, 1.0, cover);
          if (ntHash(cw + 5.1) >= dens) return;
          float hmul = uRing.w > 0.5 ? mix(0.25, 1.0, fout) : 1.0;
          float h = uClump.y * (0.7 + 0.6 * ntHash(cw + 9.7)) * (1.0 + 2.6 * tall) * mix(0.55, 1.0, cover) * hmul;
          float spread = uClump.x * (0.8 + 0.4 * ntHash(cw + 3.3));
          float a = ntHash(cw + 11.9) * 6.2831;
          bool clover = ntHash(cw + 31.7) < 0.4 * gdClover(xz) * (1.0 - tall);

          // --- a lâmina
          float t = position.y;
          float side = aBlade.y;
          // LOD: lâminas mais finas que ~0,8 píxel ficam mais largas e menos (a mesma cobertura)
          float bw = uClump.w * aBlade2.z * (clover ? 4.0 : 1.0) * (1.0 + 0.4 * tall);
          float widen = clamp(0.8 * dist * uPx / bw, 1.0, 4.0);
          if (aBlade2.w * widen > 1.0) return;
          bw *= widen;
          float H = h * aBlade.z * (clover ? 0.4 : 1.0);
          mat2 R = mat2(cos(a), -sin(a), sin(a), cos(a));
          vec2 root = R * position.xz * spread;
          float fa = aBlade.x + a;
          vec2 wd = vec2(cos(fa), sin(fa));
          float la = aBlade2.x + a;
          vec2 ld = vec2(cos(la), sin(la));
          float curl = clover ? 0.95 : aBlade.w;
          // vento: rajadas que passam pelo campo, balanço de cada lâmina e um tremor fino
          float g = windGust(xz);
          float ph = aBlade2.y * 6.2831 + dot(xz, vec2(1.7, 2.3));
          float sway = uWindSpeed * g * (0.028 + 0.018 * sin(uWindTime * (3.2 + 2.0 * g) + ph));
          float flut = uWindSpeed * 0.005 * sin(uWindTime * (8.0 + 3.0 * aBlade2.y) + ph * 3.0);
          vec2 tip = (ld * curl * 0.62 + uWindDir * sway + vec2(-uWindDir.y, uWindDir.x) * flut) * H;
          vec2 bend = tip * t * t;
          float bh = H;
          // gancho: estragos (relva calcada/arrancada pelos pneus)
          vec4 gDmg = groundDamage(xz);
          damageGrass(gDmg, xz, t, bh, bend);
          // arco com o comprimento (quase) constante: quanto mais se deita, mais baixa
          float r = length(bend) / max(t * bh, 1e-4);
          float y = t * bh * sqrt(max(0.06, 1.0 - 0.7 * r * r));
          // largura: afunila até à ponta; o trevo é uma folha redonda
          float wp = clover ? pow(max(sin(3.1416 * t), 0.0), 0.6) + 0.15 * (1.0 - t) : sqrt(1.0 - t) * (0.8 + 0.2 * smoothstep(0.0, 0.2, t));
          vec2 off = root + wd * side * bw * 0.5 * wp + bend;
          grassP = vec3(xz.x + off.x, gy + y - 0.003, xz.y + off.y);
          #ifdef GROUND_DAMAGE_HEIGHT
          // gancho: estragos (a lâmina inteira desce com o sulco / sobe com a terra empurrada)
          grassP.y += damageHeight(gDmg);
          #endif
          // normal: perpendicular à face, arredondada de través (a lâmina tem nervura)
          vec3 T = normalize(vec3(2.0 * bend.x / max(t, 0.05), max(bh, 1e-4), 2.0 * bend.y / max(t, 0.05)));
          vec3 W = vec3(wd.x, 0.0, wd.y);
          vec3 Nf = normalize(cross(W, T));
          grassN = normalize(Nf + W * side * 0.6);

          // --- cor: a do chão cozido (com o mesmo acerto do chão), variada por lâmina
          vec2 guv = (xz - uGroundTr.xy) / uGroundTr.z;
          vec3 ground = gdGrade(textureLod(uGroundMap, vec2(guv.x, 1.0 - guv.y), 0.0).rgb);
          float cc = fract(aBlade2.y + ntHash(cw + 21.1) * 0.618);
          float dry = gdDry(xz);
          float lum = dot(ground, vec3(0.2126, 0.7152, 0.0722));
          vec3 col = ground * (0.78 + 0.44 * fract(cc * 13.7));
          float pDead = 0.02 + 0.06 * dry;
          float pDry = 0.06 + 0.3 * dry + 0.15 * tall;
          if (cc < pDead) {
            // folha morta, castanha
            col = vec3(1.45, 0.92, 0.45) * lum * (0.6 + 0.35 * fract(cc * 31.0));
          } else if (cc < pDead + pDry) {
            // palha: amarelada e mais clara
            col = mix(col, vec3(1.3, 1.02, 0.45) * lum * 1.25, 0.45 + 0.4 * fract(cc * 7.3));
          } else if (fract(cc * 5.1) > 0.7) {
            // verde mais azulado e escuro (lâminas novas)
            col *= vec3(0.82, 0.97, 0.9);
          }
          if (clover) col = ground * vec3(0.7, 0.98, 0.82) * (0.8 + 0.3 * cc);
          vGrassCol = col;
          damageGrassColor(gDmg, t, vGrassCol); // gancho: estragos
          vGrassT = t;
          // oclusão entre lâminas: a base de um tufo cerrado (ou de erva alta) fica escura
          vGrassAo = mix(0.5, 0.3, max(tall, dens * 0.6));
        }`,
      )
      .replace('#include <beginnormal_vertex>', 'grassCompute();\nvec3 objectNormal = grassN;')
      .replace('#include <begin_vertex>', 'vec3 transformed = grassP;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrassCol;\nvarying float vGrassT;\nvarying float vGrassAo;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        {
          // escuro em baixo (as lâminas tapam-se umas às outras), pontas mais claras e secas
          float ao = mix(vGrassAo, 1.0, smoothstep(0.0, 0.85, vGrassT));
          vec3 c = vGrassCol * ao;
          c = mix(c, c * vec3(1.12, 1.05, 0.72), smoothstep(0.78, 1.0, vGrassT) * 0.4);
          diffuseColor.rgb = c;
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        // as duas faces com a normal puxada para cima: a relva acende como o chão à volta
        // (a de trás já vem virada pelo DoubleSide)
        normal = normalize(mix(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz), 0.45));`,
      )
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        {
          // translucidez: o sol atravessa as lâminas (mais nas pontas, finas) quando a
          // câmara olha para ele; à sombra não (a sombra mede-se pela própria luz direta
          // que chegou, assim serve qualquer mapa de sombras)
          vec3 gL = directionalLights[0].direction;
          vec3 gC = directionalLights[0].color;
          vec3 expect = gC * saturate(dot(normal, gL)) * BRDF_Lambert(diffuseColor.rgb);
          float es = expect.r + expect.g + expect.b;
          vec3 dd = reflectedLight.directDiffuse;
          float sh = es > 1e-4 ? clamp((dd.r + dd.g + dd.b) / es, 0.0, 1.0) : 1.0;
          float back = saturate(dot(-geometryViewDir, gL));
          float fwd = back * back * (0.3 + 0.7 * back * back);
          float thin = 0.3 + 0.7 * vGrassT;
          vec3 tc = diffuseColor.rgb * vec3(1.2, 1.25, 0.5) + vec3(0.015, 0.025, 0.0);
          reflectedLight.directDiffuse += gC * RECIPROCAL_PI * tc * (fwd * 1.7 + 0.1) * thin * sh;
        }
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => 'grass-field-v4';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.name = 'grass-field';
  // a cada desenho: só as células que a câmara pode ver (caixa do setor visível)
  const box = [0, 0, 0, 0];
  const margin = ring.spread + ring.height * 3 + 0.2;
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    visibleBox(camera, ring.outer + margin, margin, box);
    const c = ring.cell;
    const i0 = Math.floor(box[0] / c), j0 = Math.floor(box[1] / c);
    const gx = Math.max(0, Math.floor(box[2] / c) - i0 + 1);
    const gz = Math.max(0, Math.floor(box[3] / c) - j0 + 1);
    uniforms.uGrid.value.set(i0, j0, Math.max(1, gx));
    geo.instanceCount = gx * gz;
    const pc = camera as THREE.PerspectiveCamera;
    renderer.getDrawingBufferSize(_px);
    uniforms.uPx.value = pc.isPerspectiveCamera ? (2 * Math.tan(THREE.MathUtils.degToRad(pc.fov) / 2)) / (pc.zoom * Math.max(1, _px.y)) : 0;
  };
  return mesh;
}

/** os anéis de relva densa (null sem o efeito ou sem mapa) */
export function buildGrassField(track: Track, mask: GrassMask, ground: { tex: THREE.Texture; x0: number; z0: number; size: number }, terr: Terrain | null = null): THREE.Group | null {
  if (!FX.grassField) return null;
  const kart = track.disc.id === 'kart';
  // Médio: menos lâminas, menos troços e o anel de longe mais curto
  const lite = !FX.ssao;
  // perto da câmara de bordo: lâminas finas (4–6 mm) de 5 troços; depois cada anel tem
  // células maiores, lâminas mais largas e menos troços
  const rings: Ring[] = kart
    ? [
        { cell: lite ? 0.11 : 0.085, inner: 0, outer: 3.5, spread: 0.14, height: 0.068, blade: 0.0055, blades: lite ? 14 : 20, segs: lite ? 4 : 5, fill: 0.95 },
        { cell: lite ? 0.19 : 0.15, inner: 3.5, outer: 9, spread: 0.24, height: 0.07, blade: 0.0075, blades: lite ? 12 : 16, segs: 3, fill: 0.92 },
        { cell: lite ? 0.38 : 0.3, inner: 9, outer: grassFieldReach(true), spread: 0.45, height: 0.07, blade: 0.012, blades: 14, segs: 2, fill: 0.9 },
      ]
    : [
        { cell: lite ? 0.065 : 0.05, inner: 0, outer: 3, spread: 0.08, height: 0.04, blade: 0.0034, blades: lite ? 12 : 16, segs: lite ? 3 : 4, fill: 0.95 },
        { cell: lite ? 0.12 : 0.095, inner: 3, outer: 7, spread: 0.15, height: 0.042, blade: 0.0048, blades: lite ? 10 : 14, segs: 3, fill: 0.92 },
        { cell: lite ? 0.24 : 0.19, inner: 7, outer: grassFieldReach(false), spread: 0.28, height: 0.044, blade: 0.0075, blades: 12, segs: 2, fill: 0.9 },
      ];
  const g = new THREE.Group();
  g.name = 'grass-field';
  rings.forEach((r, i) => g.add(ringMesh(r, i === rings.length - 1, kart, mask, ground, 101 + i * 37, terr)));
  hideFromReflections(g);
  return g;
}
