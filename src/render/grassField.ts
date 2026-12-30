import * as THREE from 'three';
import type { Track } from '../track/track';
import { FX } from './fx/settings';
import { type EnvPlan, TREE_MODELS } from './layout';
import { hideFromReflections } from './reflections';
import { makeCanvas } from './textures';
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

/** mapa do recinto: canto, lado (m) e textura (R densidade, G relva alta) */
export interface GrassMask {
  x0: number;
  z0: number;
  size: number;
  tex: THREE.DataTexture;
}

/** largura da fita do piso (como em trackMesh.buildSurface) */
function ribbonHalf(track: Track, barrierR: number): number {
  return track.barrierHalf > track.halfWidth ? track.halfWidth : track.halfWidth + barrierR;
}

export function buildGrassMask(track: Track, plan: EnvPlan, x0: number, z0: number, size: number, barrierR: number): GrassMask {
  const kart = track.disc.id === 'kart';
  const N = kart ? 2048 : 1024;
  const k = N / size;
  const dens = makeCanvas(N, N);
  const tall = makeCanvas(N, N);
  const dc = dens.getContext('2d', { willReadFrequently: true })!;
  const tc = tall.getContext('2d', { willReadFrequently: true })!;
  dc.fillStyle = '#fff';
  dc.fillRect(0, 0, N, N);
  tc.fillStyle = '#000';
  tc.fillRect(0, 0, N, N);
  for (const c of [dc, tc]) {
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
  dc.lineWidth = 2 * (hw - (kart ? 0.03 : 0.01));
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

  const dd = dc.getImageData(0, 0, N, N).data;
  const td = sc.getImageData(0, 0, N, N).data;
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    data[i * 4] = dd[i * 4];
    data[i * 4 + 1] = td[i * 4];
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return { x0, z0, size, tex };
}

// ---------------------------------------------------------------------------
// tufos

/** tufo de `blades` lâminas de 2 troços (base, meio, ponta); y = 0..1 ao longo da lâmina */
function clumpGeometry(blades: number, seed: number): THREE.InstancedBufferGeometry {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const pos: number[] = [];
  const nrm: number[] = [];
  const lean: number[] = [];
  const idx: number[] = [];
  for (let b = 0; b < blades; b++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 0.5;
    const cx = Math.cos(a) * r;
    const cz = Math.sin(a) * r;
    // a lâmina vira-se para um lado qualquer e inclina-se para fora do tufo
    const face = rnd() * Math.PI;
    const wx = Math.cos(face) * 0.045;
    const wz = Math.sin(face) * 0.045;
    const nx = -Math.sin(face);
    const nz = Math.cos(face);
    const lx = Math.cos(a) * (0.2 + rnd() * 0.5);
    const lz = Math.sin(a) * (0.2 + rnd() * 0.5);
    const h = 0.6 + rnd() * 0.4;
    const v = pos.length / 3;
    const rows: [number, number][] = [
      [0, 1],
      [0.55, 0.7],
    ];
    for (const [t, w] of rows) {
      pos.push(cx - wx * w, t * h, cz - wz * w, cx + wx * w, t * h, cz + wz * w);
      for (let q = 0; q < 2; q++) {
        nrm.push(nx, 0.3, nz);
        lean.push(lx, lz);
      }
    }
    pos.push(cx, h, cz);
    nrm.push(nx, 0.3, nz);
    lean.push(lx, lz);
    idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2, v + 2, v + 3, v + 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aLean', new THREE.Float32BufferAttribute(lean, 2));
  g.setIndex(idx);
  return g;
}

interface Ring {
  /** lado da célula (m), raio exterior e interior (m) */
  cell: number;
  outer: number;
  inner: number;
  /** largura do tufo (m) e altura da relva cortada (m) */
  width: number;
  height: number;
  blades: number;
  /** fração das células com tufo (onde a densidade é 1) */
  fill: number;
}

function ringMesh(ring: Ring, mask: GrassMask, ground: { tex: THREE.Texture; x0: number; z0: number; size: number }, seed: number, terr: Terrain | null): THREE.Mesh {
  const G = Math.ceil((2 * ring.outer) / ring.cell);
  const geo = clumpGeometry(ring.blades, seed);
  geo.instanceCount = G * G;
  const uniforms = {
    ...WIND_UNIFORMS,
    ...damageUniforms,
    uGrassMask: { value: mask.tex },
    uGrassMaskTr: { value: new THREE.Vector3(mask.x0, mask.z0, mask.size) },
    uGroundMap: { value: ground.tex },
    uGroundTr: { value: new THREE.Vector3(ground.x0, ground.z0, ground.size) },
    uRing: { value: new THREE.Vector4(ring.cell, G, ring.outer, ring.inner) },
    uClump: { value: new THREE.Vector3(ring.width, ring.height, ring.fill) },
    // altura do chão (terrain.ts): grelha de N pontos de CELL m a partir de (x0, z0)
    uTerrain: { value: terr?.tex ?? FLAT },
    uTerrTr: { value: new THREE.Vector4(terr?.x0 ?? 0, terr?.z0 ?? 0, terr ? terr.size / (terr.tex.image.width - 1) : 1, terr?.tex.image.width ?? 1) },
  };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide, alphaTest: 0.01 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${WIND_GLSL}
        ${GROUND_DAMAGE_GLSL}
        // hash sem seno (Hoskins): o fract(sin(...)) com índices de célula grandes perde precisão
        // na GPU e dava 0 em linhas inteiras (tufos no meio da pista)
        float ntHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        attribute vec2 aLean;
        uniform sampler2D uGrassMask;
        uniform vec3 uGrassMaskTr;
        uniform sampler2D uGroundMap;
        uniform vec3 uGroundTr;
        uniform vec4 uRing;
        uniform vec3 uClump;
        uniform sampler2D uTerrain;
        uniform vec4 uTerrTr;
        varying vec3 vGrassCol;
        varying float vGrassT;
        vec3 grassP; vec3 grassN;
        void grassCompute() {
          float id = float(gl_InstanceID);
          float G = uRing.y;
          vec2 cellI = vec2(mod(id, G), floor(id / G));
          vec2 cw = floor(cameraPosition.xz / uRing.x) - floor(G * 0.5) + cellI;
          vec2 xz = (cw + vec2(ntHash(cw), ntHash(cw + 17.3))) * uRing.x;
          float dist = distance(xz, cameraPosition.xz);
          vec4 m = textureLod(uGrassMask, (xz - uGrassMaskTr.xy) / uGrassMaskTr.z, 0.0);
          // relva cortada nem sempre cobre tudo; a alta é cerrada
          // o mapa é grosseiro (~0,2–0,3 m/px): a aresta desenhada fica onde o bilinear passa por 0,5
          float dens = clamp((m.r - 0.5) * 2.5, 0.0, 1.0) * mix(uClump.z, 1.0, m.g);
          float keep = ntHash(cw + 5.1) < dens ? 1.0 : 0.0;
          // encolhe até ao chão no limite do anel (e por dentro, onde começa o anel mais fino)
          float fade = (1.0 - smoothstep(uRing.z * 0.75, uRing.z, dist)) * smoothstep(uRing.w * 0.8, uRing.w, dist);
          float h = uClump.y * (0.7 + 0.6 * ntHash(cw + 9.7)) * (1.0 + 2.6 * m.g) * keep * fade;
          float w = uClump.x * (0.8 + 0.4 * ntHash(cw + 3.3)) * (keep * fade > 0.0 ? 1.0 : 0.0);
          float a = ntHash(cw + 11.9) * 6.2831;
          mat2 R = mat2(cos(a), -sin(a), sin(a), cos(a));
          vec2 lp = R * position.xz * w;
          vec2 ld = R * aLean;
          float t = position.y;
          // vento: dobra mais as pontas (∝ t²), com rajadas que passam pelo campo
          float g = windGust(xz);
          float sway = uWindSpeed * g * 0.05 * (0.7 + 0.3 * sin(uWindTime * (4.0 + 2.0 * g) + dot(xz, vec2(1.7, 2.3))));
          vec2 bend = (ld * 0.35 + uWindDir * sway) * t * t * h;
          // gancho: estragos (relva calcada/arrancada pelos pneus)
          vec4 gDmg = groundDamage(xz);
          damageGrass(gDmg, xz, t, h, bend);
          float gy = textureLod(uTerrain, ((xz - uTerrTr.xy) / uTerrTr.z + 0.5) / uTerrTr.w, 0.0).r;
          grassP = vec3(xz.x + lp.x + bend.x, t * h - 0.004 + gy, xz.y + lp.y + bend.y);
          vec3 bn = normalize(vec3((R * normal.xz), normal.y));
          // normal quase para cima: a relva acende como o chão à volta
          grassN = normalize(mix(bn, vec3(0.0, 1.0, 0.0), 0.8));
          vec2 guv = (xz - uGroundTr.xy) / uGroundTr.z;
          vec3 ground = textureLod(uGroundMap, vec2(guv.x, 1.0 - guv.y), 0.0).rgb;
          float v = 0.85 + 0.3 * ntHash(cw + 21.1);
          vGrassCol = ground * v;
          damageGrassColor(gDmg, t, vGrassCol); // gancho: estragos
          vGrassT = t;
        }`,
      )
      .replace('#include <beginnormal_vertex>', 'grassCompute();\nvec3 objectNormal = grassN;')
      .replace('#include <begin_vertex>', 'vec3 transformed = grassP;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrassCol;\nvarying float vGrassT;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        {
          // escuro em baixo (as lâminas tapam-se umas às outras), claro e amarelado nas pontas
          vec3 c = vGrassCol * mix(0.82, 1.12, vGrassT);
          c = mix(c, c * vec3(1.15, 1.08, 0.7), smoothstep(0.7, 1.0, vGrassT) * 0.5);
          diffuseColor.rgb = c;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'grass-field-v3';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.name = 'grass-field';
  return mesh;
}

/** os anéis de relva densa (null sem o efeito ou sem mapa) */
export function buildGrassField(track: Track, mask: GrassMask, ground: { tex: THREE.Texture; x0: number; z0: number; size: number }, terr: Terrain | null = null): THREE.Group | null {
  if (!FX.grassField) return null;
  const kart = track.disc.id === 'kart';
  // Médio: só metade dos tufos e o anel de longe mais curto
  const lite = !FX.ssao;
  const rings: Ring[] = kart
    ? [
        { cell: lite ? 0.17 : 0.12, outer: 7, inner: 0, width: 0.14, height: 0.055, blades: 10, fill: 0.9 },
        { cell: lite ? 0.36 : 0.28, outer: lite ? 16 : 22, inner: 7, width: 0.26, height: 0.06, blades: 10, fill: 0.85 },
      ]
    : [
        { cell: lite ? 0.085 : 0.06, outer: 3, inner: 0, width: 0.07, height: 0.03, blades: 10, fill: 0.9 },
        { cell: lite ? 0.17 : 0.13, outer: lite ? 7 : 10, inner: 3, width: 0.12, height: 0.035, blades: 10, fill: 0.85 },
      ];
  const g = new THREE.Group();
  g.name = 'grass-field';
  rings.forEach((r, i) => g.add(ringMesh(r, mask, ground, 101 + i * 37, terr)));
  hideFromReflections(g);
  return g;
}
