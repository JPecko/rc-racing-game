import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../track/track';
import { applyLeafTranslucency, leafCacheKey } from './fx/leafTranslucency';
import { addWindSway } from './wind';
import { buildFeatherFlags, buildFlagPoles, buildWindsock, type PoleSink } from './flags';
import { FX } from './fx/settings';
import { type EnvPlan, type Frame, toWorld } from './layout';
import { canvasTexture, fbm, makeCanvas, mulberry32 } from './textures';
import { buildRocks, buildScannedTrees } from './vegetation';
import { cachedTerrain, groundY, liftToTerrain } from './terrain';

/**
 * Recinto do clube: palanque com pilotos, boxes com tendas, contentor, torre de
 * cronometragem, bandeiras, vedação com faixas, pilhas de pneus, árvores e
 * colinas ao longe. Os objetos são agrupados por material e fundidos (poucas
 * chamadas de desenho); árvores, pedras e pneus são instanciados.
 *
 * Árvores e pedras vêm de modelos digitalizados (vegetation.ts) quando estes
 * carregaram; senão ficam as árvores procedimentais e pedras simples.
 */
export function buildEnvironment(track: Track, plan: EnvPlan): THREE.Group {
  const g = new THREE.Group();
  const b = new Batch();
  const rnd = mulberry32(17);
  // pistas em encosta: o que se constrói em chão plano pousa depois no terreno
  const flat: THREE.Object3D[] = [];
  const addFlat = (o: THREE.Object3D) => {
    g.add(o);
    flat.push(o);
  };

  if (plan.stand) buildStand(b, plan.stand, rnd);
  for (const p of plan.pits) buildPit(b, p, p.color, rnd);
  // kart: bancada, tendas do paddock e edifícios do recinto
  if (plan.grandstand) buildGrandstand(b, plan.grandstand, plan.grandstand.length, rnd);
  for (const p of plan.kartPits) buildKartTent(b, p, p.color, rnd);
  if (plan.buildings.length) addFlat(buildBuildings(plan));
  if (plan.vineRows.length) addFlat(buildVines(plan));
  if (plan.solarRows.length) addFlat(buildSolar(plan));
  if (plan.container) addFlat(buildContainer(plan.container));
  if (plan.tower) addFlat(buildTower(b, plan.tower, track.def.name));
  // tecidos ao vento (flags.ts); os mastros ficam no lote, fixos
  const pole: PoleSink = (x, z, h, d) => b.add(CYL.clone().scale(d, h, d), '#cfcfcf', { x: 0, z: 0, rot: 0 }, x, h / 2, z, 'metal', 0, 0, 0, true);
  const label = track.disc.id === 'kart' ? 'KARTING' : 'RC CLUBE';
  addFlat(buildFeatherFlags(plan.flags, label, pole));
  addFlat(buildFlagPoles(plan.flagPoles, track.def.name.toUpperCase(), pole));
  addFlat(buildWindsock(plan.windsock, pole));
  if (plan.marshals.length || plan.brakeBoards.length) addFlat(buildTrackside(b, plan, rnd));
  addFlat(buildFence(b, plan, rnd, track));
  g.add(buildTires(plan));
  g.add(buildScannedTrees(plan) ?? buildTrees(plan));
  g.add(buildRocks(plan));
  g.add(buildHills(plan));
  addFlat(b.build());
  const terr = cachedTerrain(plan);
  for (const o of flat) liftToTerrain(o, terr);
  return g;
}

// ---------------------------------------------------------------------------
// Fusão de geometrias por tipo de material, com cor por vértice

type Kind = 'matte' | 'metal' | 'fabric' | 'wood' | 'plastic';
const KIND_PARAMS: Record<Kind, THREE.MeshStandardMaterialParameters> = {
  matte: { roughness: 0.85 },
  metal: { roughness: 0.38, metalness: 0.75 },
  fabric: { roughness: 0.95, side: THREE.DoubleSide },
  wood: { roughness: 0.9 },
  plastic: { roughness: 0.45 },
};

class Batch {
  private readonly parts = new Map<string, THREE.BufferGeometry[]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3(1, 1, 1);
  private readonly c = new THREE.Color();

  /** junta `geo` (já com a transformação local) colocado no referencial `f` */
  add(geo: THREE.BufferGeometry, color: string, f: Frame, lx: number, ly: number, lz: number, kind: Kind = 'matte', rx = 0, ry = 0, rz = 0, shadow = false): void {
    const g = geo.index ? geo.clone() : geo.clone();
    const [x, z] = toWorld(f, lx, lz);
    this.e.set(rx, f.rot + ry, rz, 'YXZ');
    this.q.setFromEuler(this.e);
    this.m.compose(this.v.set(x, ly, z), this.q, this.s);
    g.applyMatrix4(this.m);
    this.c.set(color);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col[i * 3] = this.c.r;
      col[i * 3 + 1] = this.c.g;
      col[i * 3 + 2] = this.c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const key = kind + (shadow ? ':s' : '');
    if (!this.parts.has(key)) this.parts.set(key, []);
    this.parts.get(key)!.push(g.index ? g : g);
  }

  box(w: number, h: number, d: number, color: string, f: Frame, lx: number, ly: number, lz: number, kind: Kind = 'matte', ry = 0, shadow = false): void {
    this.add(BOX.clone().scale(w, h, d), color, f, lx, ly, lz, kind, 0, ry, 0, shadow);
  }

  build(): THREE.Group {
    const g = new THREE.Group();
    for (const [key, geos] of this.parts) {
      const [kind, sh] = key.split(':') as [Kind, string | undefined];
      const merged = mergeGeometries(geos.map((x) => (x.index ? x.toNonIndexed() : x)), false);
      geos.forEach((x) => x.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ ...KIND_PARAMS[kind], vertexColors: true }));
      mesh.receiveShadow = true;
      mesh.castShadow = sh === 's';
      g.add(mesh);
    }
    return g;
  }
}

const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
const SPHERE = new THREE.SphereGeometry(0.5, 12, 8);

// ---------------------------------------------------------------------------

function buildStand(b: Batch, f: Frame, rnd: () => number): void {
  const wood = '#8a6a44';
  const steel = '#6a6f76';
  const white = '#dcdcdc';
  const top = 2;
  b.box(8, 0.12, 2.2, wood, f, 0, top - 0.06, 0, 'wood');
  // pernas e travessas
  for (const x of [-3.9, 0, 3.9]) {
    for (const z of [-1, 1]) {
      if (x === 0 && z > 0) continue;
      b.box(0.12, top - 0.12, 0.12, steel, f, x, (top - 0.12) / 2, z, 'metal');
    }
  }
  b.box(7.8, 0.08, 0.08, steel, f, 0, 0.7, -1, 'metal');
  // corrimão da frente e das partes laterais, rodapé
  b.box(8, 0.03, 0.03, white, f, 0, top + 0.92, 1.08, 'metal');
  b.box(8, 0.025, 0.025, white, f, 0, top + 0.46, 1.08, 'metal');
  b.box(8, 0.22, 0.03, wood, f, 0, top + 0.11, 1.08, 'wood');
  for (const x of [-4, 4]) b.box(0.04, 0.92, 0.04, white, f, x, top + 0.46, 1.06, 'metal');
  for (const x of [-4, 4]) b.box(0.035, 0.035, 2.1, white, f, x, top + 0.92, 0, 'metal');
  // cobertura em consola, só com postes atrás (à frente tapavam a vista do palanque)
  for (const x of [-3.95, 0, 3.95]) b.box(0.08, 2.4, 0.08, steel, f, x, top + 1.2, -1.05, 'metal');
  for (const x of [-3.95, 3.95]) b.add(BOX.clone().scale(0.06, 0.06, 2.6), steel, f, x, top + 2.3, 0.1, 'metal', 0.08, 0, 0);
  b.add(BOX.clone().scale(8.6, 0.06, 2.9), '#2b5fd9', f, 0, top + 2.38, 0, 'fabric', 0.08, 0, 0);
  b.box(8.6, 0.28, 0.03, '#2b5fd9', f, 0, top + 2.22, 1.45, 'fabric');
  // escada nas traseiras
  for (let k = 0; k < 8; k++) {
    b.box(0.9, 0.05, 0.3, wood, f, 3.3, top - 0.25 * (k + 1), -1.25 - 0.3 * k, 'wood');
  }
  for (const x of [2.85, 3.75]) b.add(BOX.clone().scale(0.05, 0.08, 2.9), steel, f, x, 1.0, -2.3, 'metal', -0.73, 0, 0);
  // pilotos
  const shirts = ['#1d4f91', '#c8302a', '#2f2f2f', '#e5c21e', '#3c8a3c'];
  // atrás da câmara do palanque (que fica no centro), para não taparem a vista
  for (const x of [-2.6, 2.4, -3.5]) buildDriver(b, f, x, top, -0.65, shirts[Math.floor(rnd() * shirts.length)], rnd);
}

/** figura simples de um piloto RC de rádio na mão */
function buildDriver(b: Batch, f: Frame, x: number, y: number, z: number, shirt: string, rnd: () => number): void {
  const jeans = '#2c3a55';
  const skin = rnd() < 0.5 ? '#d9a37e' : '#a8754f';
  const turn = (rnd() - 0.5) * 0.5;
  const at = (lx: number, lz: number): [number, number] => [x + lx * Math.cos(turn) + lz * Math.sin(turn), z - lx * Math.sin(turn) + lz * Math.cos(turn)];
  for (const s of [-1, 1]) {
    const [px, pz] = at(s * 0.1, 0);
    b.box(0.15, 0.82, 0.18, jeans, f, px, y + 0.41, pz, 'matte', turn);
    const [sx, sz] = at(s * 0.1, 0.05);
    b.box(0.14, 0.08, 0.28, '#222', f, sx, y + 0.04, sz, 'matte', turn);
  }
  const [tx, tz] = at(0, 0);
  b.box(0.44, 0.62, 0.25, shirt, f, tx, y + 1.13, tz, 'matte', turn);
  for (const s of [-1, 1]) {
    // braços dobrados à frente, a segurar o rádio
    const [ux, uz] = at(s * 0.26, 0.02);
    b.box(0.1, 0.34, 0.12, shirt, f, ux, y + 1.25, uz, 'matte', turn);
    const [fx, fz] = at(s * 0.16, 0.2);
    b.add(BOX.clone().scale(0.09, 0.09, 0.32), skin, f, fx, y + 1.05, fz, 'matte', 0.4, turn, 0);
  }
  const [rx, rz] = at(0, 0.34);
  b.box(0.16, 0.12, 0.2, '#1a1a1a', f, rx, y + 1.02, rz, 'plastic', turn);
  b.add(CYL.clone().scale(0.012, 0.3, 0.012), '#888', f, rx + 0.05, y + 1.2, rz, 'metal', 0, turn, 0);
  const [hx, hz] = at(0, 0.0);
  b.add(SPHERE.clone().scale(0.22, 0.25, 0.23), skin, f, hx, y + 1.6, hz, 'matte');
  b.add(SPHERE.clone().scale(0.24, 0.12, 0.25), shirt, f, hx, y + 1.69, hz, 'matte');
  const [cx, cz] = at(0, 0.13);
  b.box(0.2, 0.03, 0.14, shirt, f, cx, y + 1.67, cz, 'matte', turn);
}

/** placa com texto (números dos postos e das travagens): tinta preta sobre branco, com orla */
function labelTexture(text: string, w: number, h: number, bg: string, fg: string): THREE.Texture {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = fg;
  ctx.lineWidth = h * 0.06;
  ctx.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12);
  ctx.fillStyle = fg;
  ctx.font = `800 ${Math.round(h * 0.62)}px 'Archivo Variable', Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h * 0.54);
  // sujidade e sol: um véu amarelado e pó em baixo
  const gr = ctx.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, 'rgba(160,140,90,0.06)');
  gr.addColorStop(1, 'rgba(110,90,60,0.22)');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, w, h);
  return canvasTexture(c);
}

/**
 * Kart: postos de comissários (laje, abrigo com telhado de chapa, parapeito branco com a
 * faixa laranja e o número, caixa das bandeiras, extintor e um comissário de colete
 * laranja com rádio) e placas de distância antes das travagens.
 */
function buildTrackside(b: Batch, plan: EnvPlan, rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  const steel = '#8d9196';
  const concrete = '#9c9990';
  const sheet = '#cfd0cc';
  const labels = new Map<string, THREE.MeshStandardMaterial>();
  const labelMat = (text: string, w: number, h: number, bg: string, fg: string) => {
    const key = `${text}|${bg}`;
    if (!labels.has(key)) labels.set(key, new THREE.MeshStandardMaterial({ map: labelTexture(text, w, h, bg, fg), roughness: 0.6 }));
    return labels.get(key)!;
  };
  const panel = (f: Frame, w: number, h: number, lx: number, y: number, lz: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    const [x, z] = toWorld(f, lx, lz);
    m.position.set(x, y, z);
    m.rotation.y = f.rot;
    m.castShadow = false;
    m.receiveShadow = true;
    g.add(m);
  };
  for (const f of plan.marshals) {
    b.box(2.4, 0.12, 1.8, concrete, f, 0, 0.06, 0, 'matte', 0, true);
    // abrigo: postes (mais altos à frente) e telhado de chapa a escorrer para trás
    for (const [x, z, h] of [
      [-1.08, 0.78, 2.35],
      [1.08, 0.78, 2.35],
      [-1.08, -0.78, 2.1],
      [1.08, -0.78, 2.1],
    ] as const) {
      b.box(0.06, h, 0.06, steel, f, x, 0.12 + h / 2, z, 'metal', 0, true);
    }
    b.add(BOX.clone().scale(2.5, 0.035, 1.95), sheet, f, 0, 2.36, 0, 'metal', -0.135, 0, 0, true);
    // parapeito da frente com a faixa laranja; o número numa placa por cima da faixa
    b.box(2.2, 0.95, 0.04, '#e4e3de', f, 0, 0.12 + 0.475, 0.8, 'plastic', 0, true);
    b.box(2.2, 0.13, 0.045, '#e46b12', f, 0, 0.9, 0.802, 'plastic');
    panel(f, 0.62, 0.34, 0, 0.5, 0.825, labelMat(String(f.num), 128, 70, '#f2f1ec', '#151515'));
    // caixa das bandeiras (amarela) presa ao parapeito, extintor à esquerda
    b.box(0.46, 0.32, 0.22, '#e0b21c', f, 0.72, 1.18, 0.7, 'plastic');
    b.add(CYL.clone().scale(0.15, 0.48, 0.15), '#b8221b', f, -1.42, 0.36, 0.55, 'plastic');
    b.add(CYL.clone().scale(0.06, 0.08, 0.06), '#222', f, -1.42, 0.64, 0.55, 'plastic');
    // comissário de colete laranja, a olhar para a pista
    buildDriver(b, f, -0.25, 0.12, 0.15, '#ee7417', rnd);
  }
  for (const f of plan.brakeBoards) {
    // dois prumos galvanizados e a placa (as duas faces: atrás fica branca lisa)
    for (const x of [-0.28, 0.28]) b.box(0.05, 1.25, 0.05, '#a3a7ab', f, x, 0.625, -0.03, 'metal', 0, true);
    b.box(0.76, 0.56, 0.025, '#d9d8d2', f, 0, 0.98, -0.005, 'plastic', 0, true);
    panel(f, 0.72, 0.52, 0, 0.98, 0.0095, labelMat(f.label, 144, 104, '#f0efe9', '#141414'));
  }
  return g;
}

function buildPit(b: Batch, f: Frame, color: string, rnd: () => number): void {
  const steel = '#b8bcc2';
  for (const x of [-1.45, 1.45]) {
    for (const z of [-1.45, 1.45]) b.add(CYL.clone().scale(0.045, 2.2, 0.045), steel, f, x, 1.1, z, 'metal');
  }
  // lona: pirâmide baixa + abas
  const roof = new THREE.ConeGeometry(2.15, 0.55, 4, 1, true);
  roof.rotateY(Math.PI / 4);
  b.add(roof, color, f, 0, 2.47, 0, 'fabric');
  for (const [w, d, x, z] of [
    [3.04, 0.02, 0, 1.51],
    [3.04, 0.02, 0, -1.51],
    [0.02, 3.04, 1.51, 0],
    [0.02, 3.04, -1.51, 0],
  ]) {
    b.box(w, 0.24, d, color, f, x, 2.08, z, 'fabric');
  }
  // mesa de trabalho com caixas, carros e baterias
  const tz = 0.4;
  b.box(1.8, 0.04, 0.75, '#d6d6d2', f, 0, 0.74, tz, 'plastic');
  for (const x of [-0.82, 0.82]) {
    for (const z of [-0.3, 0.3]) b.add(CYL.clone().scale(0.03, 0.72, 0.03), '#888', f, x, 0.36, tz + z, 'metal');
  }
  const stuff = ['#c8302a', '#1d4f91', '#222', '#e5c21e', '#ddd', '#2f8a4f'];
  for (let k = 0; k < 3; k++) {
    const w = 0.15 + rnd() * 0.3;
    const h = 0.06 + rnd() * 0.18;
    b.box(w, h, 0.12 + rnd() * 0.2, stuff[Math.floor(rnd() * stuff.length)], f, -0.7 + k * 0.6 + rnd() * 0.2, 0.76 + h / 2, tz + (rnd() - 0.5) * 0.3, 'plastic', rnd());
  }
  // um buggy em cima do suporte
  b.box(0.42, 0.1, 0.24, color, f, 0.45, 0.86, tz - 0.1, 'plastic', rnd());
  // cadeira dobrável
  const ch = '#2a2a2a';
  b.box(0.45, 0.04, 0.42, ch, f, -0.4, 0.45, tz - 0.75, 'fabric');
  b.add(BOX.clone().scale(0.45, 0.45, 0.03), ch, f, -0.4, 0.68, tz - 0.98, 'fabric', -0.15, 0, 0);
  for (const x of [-0.6, -0.2]) b.add(CYL.clone().scale(0.02, 0.48, 0.02), '#888', f, x, 0.24, tz - 0.75, 'metal');
  // geladeira
  b.box(0.5, 0.35, 0.32, rnd() < 0.5 ? '#2a68c8' : '#c8302a', f, 1.1, 0.17, -0.8, 'plastic', rnd() * 0.4);
}

/**
 * Bancada de espetadores de um kartódromo: degraus de betão com bancos de
 * plástico, guarda à frente, cobertura em consola e alguns espetadores. O +Z
 * local aponta para a pista; a frente fica em z = +2.
 */
function buildGrandstand(b: Batch, f: Frame, length: number, rnd: () => number): void {
  const concrete = '#b9b5ac';
  const steel = '#6a6f76';
  const ROWS = 5;
  const DEPTH = 0.85;
  const RISE = 0.45;
  const front = 2;
  for (let r = 0; r < ROWS; r++) {
    const z = front - DEPTH * (r + 0.5);
    const top = 0.4 + RISE * r;
    b.box(length, top, DEPTH, concrete, f, 0, top / 2, z, 'matte', 0, true);
    // bancos (em blocos de cor, como as cadeiras de plástico)
    const seats = ['#1d4f91', '#c8302a', '#f2b705'];
    for (let x = -length / 2 + 0.3; x < length / 2 - 0.3; x += 2) {
      b.box(1.85, 0.08, 0.38, seats[(r + Math.floor((x + length) / 6)) % seats.length], f, x + 0.95, top + 0.04, z - 0.1, 'plastic');
    }
  }
  const back = front - DEPTH * ROWS;
  const topY = 0.4 + RISE * (ROWS - 1);
  b.box(length, topY + 2.6, 0.2, concrete, f, 0, (topY + 2.6) / 2, back - 0.1, 'matte', 0, true);
  // guarda da frente e das pontas
  b.box(length, 1.0, 0.08, '#d0d0cc', f, 0, 0.5, front + 0.04, 'matte');
  for (const x of [-length / 2, length / 2]) b.box(0.15, topY + 1.1, DEPTH * ROWS, concrete, f, x, (topY + 1.1) / 2, front - (DEPTH * ROWS) / 2, 'matte', 0, true);
  // cobertura em consola, presa à parede de trás
  for (let x = -length / 2 + 0.5; x <= length / 2 - 0.4; x += length / Math.max(1, Math.round(length / 6))) {
    b.box(0.14, 0.14, DEPTH * ROWS + 0.6, steel, f, x, topY + 2.7, back + (DEPTH * ROWS) / 2 + 0.2, 'metal', 0, true);
  }
  b.add(BOX.clone().scale(length + 0.6, 0.08, DEPTH * ROWS + 1), '#e4e4e0', f, 0, topY + 2.82, back + (DEPTH * ROWS) / 2 + 0.3, 'metal', -0.06, 0, 0, true);
  // espetadores: só alguns lugares ocupados
  const shirts = ['#1d4f91', '#c8302a', '#2f2f2f', '#e5c21e', '#3c8a3c', '#e8e8e8', '#7a2a8c'];
  for (let r = 0; r < ROWS; r++) {
    for (let x = -length / 2 + 0.6; x < length / 2 - 0.4; x += 0.7) {
      if (rnd() > 0.32) continue;
      const z = front - DEPTH * (r + 0.5) - 0.05;
      const y = 0.4 + RISE * r + 0.08;
      const shirt = shirts[Math.floor(rnd() * shirts.length)];
      const skin = rnd() < 0.5 ? '#d9a37e' : '#a8754f';
      b.box(0.4, 0.55, 0.26, shirt, f, x, y + 0.3, z, 'matte');
      b.box(0.36, 0.14, 0.42, '#2c3a55', f, x, y + 0.07, z + 0.12, 'matte');
      b.add(SPHERE.clone().scale(0.21, 0.24, 0.22), skin, f, x, y + 0.72, z, 'matte');
    }
  }
}

/**
 * Tenda de uma equipa no paddock (5 × 5 m): estrutura de alumínio, lona com
 * aba, um kart no cavalete, caixa de ferramentas, pneus e cadeiras. O +Z local
 * aponta para a pista (a frente da tenda, aberta).
 */
function buildKartTent(b: Batch, f: Frame, color: string, rnd: () => number): void {
  const steel = '#c4c8cc';
  const S = 2.45;
  const H = 2.5;
  for (const x of [-S, S]) for (const z of [-S, S]) b.add(CYL.clone().scale(0.05, H, 0.05), steel, f, x, H / 2, z, 'metal');
  const roof = new THREE.ConeGeometry(S * Math.SQRT2 + 0.1, 0.9, 4, 1, true);
  roof.rotateY(Math.PI / 4);
  b.add(roof, color, f, 0, H + 0.45, 0, 'fabric', 0, 0, 0, true);
  for (const [w, d, x, z] of [
    [S * 2 + 0.08, 0.02, 0, S + 0.02],
    [S * 2 + 0.08, 0.02, 0, -S - 0.02],
    [0.02, S * 2 + 0.08, S + 0.02, 0],
    [0.02, S * 2 + 0.08, -S - 0.02, 0],
  ]) {
    b.box(w, 0.3, d, color, f, x, H - 0.13, z, 'fabric');
  }
  // parede de trás em lona
  b.box(S * 2, H - 0.3, 0.03, color, f, 0, (H - 0.3) / 2, -S, 'fabric');
  // kart no cavalete
  const kx = (rnd() - 0.5) * 1.2;
  b.box(0.5, 0.45, 0.9, '#3a3d42', f, kx, 0.22, 0.6, 'metal');
  const body = ['#c8302a', '#1d4f91', '#f2b705', '#1f8a4c', '#e8e8e8'][Math.floor(rnd() * 5)];
  b.box(1.3, 0.08, 1.95, '#2a2d31', f, kx, 0.52, 0.6, 'metal');
  b.box(1.05, 0.22, 0.6, body, f, kx, 0.66, 1.35, 'plastic');
  for (const sx of [-0.62, 0.62]) b.box(0.18, 0.2, 0.9, body, f, kx + sx, 0.66, 0.5, 'plastic');
  b.box(0.45, 0.55, 0.12, '#222', f, kx, 0.82, 0.0, 'plastic');
  for (const sx of [-0.66, 0.66]) {
    for (const [sz, r, w] of [
      [1.3, 0.13, 0.14],
      [-0.1, 0.14, 0.2],
    ]) b.add(CYL.clone().scale(r * 2, w, r * 2), '#151515', f, kx + sx, 0.56, 0.6 + sz - 0.6, 'plastic', 0, 0, Math.PI / 2);
  }
  // caixa de ferramentas, pneus empilhados e cadeiras
  b.box(0.7, 0.9, 0.45, '#c8302a', f, -1.7, 0.45, -1.9, 'metal');
  for (let k = 0; k < 3; k++) b.add(CYL.clone().scale(0.27, 0.13, 0.27), '#151515', f, 1.8, 0.07 + k * 0.14, -1.8, 'plastic');
  b.box(1.6, 0.04, 0.7, '#d6d6d2', f, 0.6, 0.74, -1.9, 'plastic');
  for (const x of [-0.1, 1.3]) for (const z of [-2.15, -1.65]) b.add(CYL.clone().scale(0.03, 0.72, 0.03), '#888', f, x, 0.36, z, 'metal');
  for (const x of [-1.2, 2.0]) {
    b.box(0.45, 0.04, 0.42, '#2a2a2a', f, x, 0.45, 1.6, 'fabric');
    b.add(BOX.clone().scale(0.45, 0.45, 0.03), '#2a2a2a', f, x, 0.68, 1.39, 'fabric', -0.15, 0, 0);
  }
}

/**
 * Edifícios do recinto (plantas do OSM): paredes e telhado plano, extrudidos e
 * fundidos num só objeto com cor por vértice (telhado e paredes).
 */
function buildBuildings(plan: EnvPlan): THREE.Mesh {
  const geos: THREE.BufferGeometry[] = [];
  const roof = new THREE.Color();
  const wall = new THREE.Color();
  for (const bd of plan.buildings) {
    // forma no plano XY com y = −z do mundo; depois a extrusão (+Z) passa a ser a altura
    const shape = new THREE.Shape(bd.pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: bd.height, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    roof.set(bd.roof);
    wall.set(bd.wall);
    // grupo 0 = tampas (telhado e chão), grupo 1 = paredes; as paredes escurecem junto ao chão
    const pos = geo.attributes.position;
    for (const gr of geo.groups) {
      for (let i = gr.start; i < gr.start + gr.count; i++) {
        const v = geo.index ? geo.index.getX(i) : i;
        const c = gr.materialIndex === 0 ? roof : wall;
        const k = gr.materialIndex === 0 ? 1 : 0.78 + 0.22 * Math.min(1, pos.getY(v) / 1.5);
        col[v * 3] = c.r * k;
        col[v * 3 + 1] = c.g * k;
        col[v * 3 + 2] = c.b * k;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.clearGroups();
    geos.push(geo.index ? geo.toNonIndexed() : geo);
  }
  const merged = mergeGeometries(geos)!;
  geos.forEach((x) => x.dispose());
  merged.computeVertexNormals();
  const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** filas de cepas das vinhas: uma sebe baixa por fila (instanciada) */
function buildVines(plan: EnvPlan): THREE.InstancedMesh {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95 }), plan.vineRows.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  const rnd = mulberry32(57);
  plan.vineRows.forEach((r, i) => {
    q.setFromAxisAngle(up, r.rot);
    // pomar (pera-rocha): sebes de árvores mais altas e largas, de um verde mais escuro
    const tall = r.orchard ? 2.4 + rnd() * 0.5 : 1.1 + rnd() * 0.2;
    m.compose(new THREE.Vector3(r.x, 0, r.z), q, new THREE.Vector3(r.len, tall, r.orchard ? 1.8 : 0.7));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, col.set(r.orchard ? '#5a7631' : '#738f3a').offsetHSL((rnd() - 0.5) * 0.03, 0, (rnd() - 0.5) * 0.06));
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** central solar: as filas de painéis inclinados para sul, em cima de postes (instanciadas) */
function buildSolar(plan: EnvPlan): THREE.Group {
  const g = new THREE.Group();
  const rows = plan.solarRows;
  const panel = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 0.06, 1),
    new THREE.MeshStandardMaterial({ color: '#1b2741', roughness: 0.25, metalness: 0.5 }),
    rows.length,
  );
  const legs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 0.1), new THREE.MeshStandardMaterial({ color: '#8d939b', roughness: 0.5, metalness: 0.6 }), rows.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  rows.forEach((r, i) => {
    // inclinação de 25° a virar o lado de sul (+z) para o sol
    const tilt = (25 * Math.PI) / 180;
    const sign = Math.cos(r.rot) >= 0 ? 1 : -1;
    e.set(sign * tilt, r.rot, 0, 'YXZ');
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(r.x, 1.5, r.z), q, new THREE.Vector3(r.len, 1, r.w));
    panel.setMatrixAt(i, m);
    e.set(0, r.rot, 0, 'YXZ');
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(r.x, 0.6, r.z), q, new THREE.Vector3(r.len * 0.98, 1.2, 1));
    legs.setMatrixAt(i, m);
  });
  panel.castShadow = legs.castShadow = true;
  panel.receiveShadow = true;
  g.add(panel, legs);
  return g;
}

function buildContainer(f: Frame): THREE.Mesh {
  const c = makeCanvas(256, 64);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#356f8c';
  ctx.fillRect(0, 0, 256, 64);
  for (let x = 0; x < 256; x += 8) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x, 0, 2, 64);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x + 4, 0, 2, 64);
  }
  ctx.fillStyle = 'rgba(80,40,20,0.25)';
  ctx.fillRect(0, 54, 256, 10);
  const tex = canvasTexture(c);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(6.06, 2.6, 2.44), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0.3 }));
  mesh.position.set(f.x, 1.3, f.z);
  mesh.rotation.y = f.rot;
  mesh.receiveShadow = true;
  return mesh;
}

function buildTower(b: Batch, f: Frame, name: string): THREE.Mesh {
  const steel = '#3a3e44';
  for (const x of [-0.45, 0.45]) {
    for (const z of [-0.35, 0.35]) b.box(0.08, 2.4, 0.08, steel, f, x, 1.2, z, 'metal', 0, true);
  }
  b.box(1.0, 0.06, 0.8, steel, f, 0, 0.9, 0, 'metal', 0, true);
  b.box(1.9, 0.08, 0.5, '#222', f, 0, 3.3, 0, 'metal', 0, true);
  // painel: nome da pista + relógio (com emissão, como um painel de LEDs)
  const c = makeCanvas(512, 192);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0c0c0c';
  ctx.fillRect(0, 0, 512, 192);
  ctx.fillStyle = '#f5f5f5';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(name.toUpperCase(), 256, 56, 480);
  ctx.fillStyle = '#ffb21e';
  ctx.font = 'bold 92px ui-monospace, Menlo, monospace';
  ctx.fillText('00:00.000', 256, 160, 480);
  const tex = canvasTexture(c);
  const panel = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 0.68, 0.18),
    new THREE.MeshStandardMaterial({ color: '#111', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.9, roughness: 0.4 }),
  );
  panel.position.set(f.x, 2.85, f.z);
  panel.rotation.y = f.rot;
  panel.castShadow = true;
  return panel;
}

/** vedação de rede à volta da pista, com faixas publicitárias (fictícias) */
function buildFence(b: Batch, plan: EnvPlan, rnd: () => number, track: Track): THREE.Group {
  const g = new THREE.Group();
  const f = plan.fence;
  const H = plan.fenceHeight;
  const STEP = 2.5;
  // faixas: 0,55 m de altura na vedação de 1 m do RC, ~0,9 m na de 2 m do kart
  const BH = H > 1.5 ? 0.9 : 0.55;
  // retângulo à volta da pista, ou o limite do recinto real
  const corners: [number, number][] = plan.fencePoly ?? [
    [f.minX, f.minZ],
    [f.maxX, f.minZ],
    [f.maxX, f.maxZ],
    [f.minX, f.maxZ],
  ];
  const inGap = (x: number, z: number) => f.gaps.some((gp) => Math.hypot(x - gp.x, z - gp.z) < gp.r);
  const net: number[] = [];
  const netUv: number[] = [];
  const banners: THREE.BufferGeometry[] = [];
  const origin: Frame = { x: 0, z: 0, rot: 0 };
  for (let s = 0; s < corners.length; s++) {
    const [ax, az] = corners[s];
    const [bx, bz] = corners[(s + 1) % corners.length];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / STEP));
    const dx = (bx - ax) / n;
    const dz = (bz - az) / n;
    const rot = Math.atan2(-dz, dx); // +x local ao longo do lado
    for (let k = 0; k < n; k++) {
      const x0 = ax + dx * k;
      const z0 = az + dz * k;
      const x1 = x0 + dx;
      const z1 = z0 + dz;
      const p0 = !inGap(x0, z0);
      const p1 = !inGap(x1, z1);
      if (p0) b.add(CYL.clone().scale(0.04, H + 0.1, 0.04), '#8d939b', origin, x0, (H + 0.1) / 2, z0, 'metal');
      if (!p0 || !p1) continue;
      const seg = Math.hypot(dx, dz);
      // rede (quad) e tubo de cima
      net.push(x0, 0, z0, x1, 0, z1, x1, H, z1, x0, 0, z0, x1, H, z1, x0, H, z0);
      const u = seg / 0.35;
      const v = H / 0.35;
      netUv.push(0, 0, u, 0, u, v, 0, 0, u, v, 0, v);
      b.add(CYL.clone().scale(0.025, seg, 0.025), '#8d939b', { x: (x0 + x1) / 2, z: (z0 + z1) / 2, rot }, 0, H, 0, 'metal', 0, 0, Math.PI / 2);
      // faixas em ~1/3 dos troços
      if (rnd() < 0.34) {
        const row = Math.floor(rnd() * BANNER_ROWS);
        const bg = new THREE.BoxGeometry(seg - 0.12, BH, 0.012);
        const uv = bg.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setY(i, (row + uv.getY(i)) / BANNER_ROWS);
        bg.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3((x0 + x1) / 2, H > 1.5 ? 0.75 : 0.55, (z0 + z1) / 2),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rot, 0)),
            new THREE.Vector3(1, 1, 1),
          ),
        );
        banners.push(bg);
      }
    }
  }
  if (net.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(net, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(netUv, 2));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        map: chainLinkTexture(),
        alphaTest: 0.35,
        alphaToCoverage: true,
        side: THREE.DoubleSide,
        roughness: 0.55,
        metalness: 0.3,
      }),
    );
    g.add(mesh);
  }
  if (banners.length) {
    const mesh = new THREE.Mesh(mergeGeometries(banners)!, new THREE.MeshStandardMaterial({ map: bannerAtlas(track), roughness: 0.75 }));
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  return g;
}

/** número de faixas diferentes na vedação (linhas do atlas) */
const BANNER_ROWS = 4;

/**
 * Faixas da vedação, a condizer com a pista: o nome do clube vem do nome da
 * pista e a modalidade/campeonato do piso que domina a volta.
 */
function bannersFor(track: Track): [string, string, string, string?][] {
  if (track.disc.id === 'kart') {
    return [
      [track.def.name.toUpperCase(), '#1d4f91', '#ffffff', 'kart 125 · 2 tempos'],
      ['PNEUS PITÃO', '#f2b705', '#151515', 'slicks e pneus de chuva para kart'],
      ['OFICINA DO ZÉ', '#c8302a', '#ffffff', 'motores · chassis · afinações'],
      ['TROFÉU KART 125', '#222222', '#ffb21e', 'campeonato regional'],
    ];
  }
  const count = new Map<string, { name: string; n: number }>();
  for (let i = 0; i < track.count; i++) {
    const s = track.surfaceAt(i);
    const e = count.get(s.id) ?? { name: s.name, n: 0 };
    e.n++;
    count.set(s.id, e);
  }
  const [mainId, main] = [...count.entries()].sort((a, b) => b[1].n - a[1].n)[0];
  const mixed = main.n < track.count * 0.6;
  const onRoad = mainId === 'asphalt' || mainId === 'carpet';
  const discipline = mixed ? 'TODOS OS PISOS 1/10' : onRoad ? 'ESTRADA 1/10' : 'TODO-O-TERRENO 1/10';
  const championship = mixed ? 'TODOS OS PISOS' : main.name.toUpperCase();
  return [
    [`RC CLUBE ${track.def.name.toUpperCase()}`, '#1d4f91', '#ffffff', discipline],
    ['PNEUS PITÃO', '#f2b705', '#151515', onRoad && !mixed ? 'aderência em qualquer piso' : 'aderência em qualquer terra'],
    ['OFICINA DO ZÉ', '#c8302a', '#ffffff', 'motores · baterias · afinações'],
    [championship, '#222222', '#ffb21e', 'campeonato regional'],
  ];
}

function bannerAtlas(track: Track): THREE.Texture {
  const BANNERS = bannersFor(track);
  const W = 1024;
  const RH = 128;
  const c = makeCanvas(W, RH * BANNER_ROWS);
  const ctx = c.getContext('2d')!;
  BANNERS.forEach(([text, bg, fg, sub], i) => {
    // linha 0 da textura (v=0) fica em baixo por causa do flipY
    const y = (BANNER_ROWS - 1 - i) * RH;
    ctx.fillStyle = bg;
    ctx.fillRect(0, y, W, RH);
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 64px system-ui, sans-serif';
    ctx.fillText(text, W / 2, y + RH * 0.4, W * 0.92);
    if (sub) {
      ctx.font = '30px system-ui, sans-serif';
      ctx.fillText(sub, W / 2, y + RH * 0.8, W * 0.92);
    }
  });
  return canvasTexture(c);
}

function chainLinkTexture(): THREE.Texture {
  const S = 64;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = '#a4aab0';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, S / 2);
  ctx.lineTo(S / 2, 0);
  ctx.lineTo(S, S / 2);
  ctx.lineTo(S / 2, S);
  ctx.closePath();
  ctx.stroke();
  for (const [x, y] of [
    [0, 0],
    [S, 0],
    [0, S],
    [S, S],
  ]) {
    ctx.beginPath();
    ctx.arc(x, y, 2, 0, Math.PI * 2);
    ctx.stroke();
  }
  return canvasTexture(c, true);
}

function buildTires(plan: EnvPlan): THREE.Object3D {
  const terr = cachedTerrain(plan);
  const total = plan.tires.reduce((a, t) => a + t.h, 0);
  if (total === 0) return new THREE.Group();
  const geo = new THREE.TorusGeometry(0.2, 0.085, 8, 18);
  geo.rotateX(Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.85 }), total);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const col = new THREE.Color();
  const rnd = mulberry32(31);
  let i = 0;
  for (const t of plan.tires) {
    const painted = rnd() < 0.3;
    for (let k = 0; k < t.h; k++) {
      e.set((rnd() - 0.5) * 0.08, t.rot + k * 0.7, (rnd() - 0.5) * 0.08);
      m.compose(new THREE.Vector3(t.x + (rnd() - 0.5) * 0.04, 0.085 + k * 0.165 + groundY(terr, t.x, t.z), t.z + (rnd() - 0.5) * 0.04), q.setFromEuler(e), new THREE.Vector3(1, 1, 1));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, col.set(painted ? (k % 2 ? '#d8d8d8' : '#c8302a') : '#1c1c1c'));
      i++;
    }
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** árvores procedimentais (recurso se o modelo digitalizado não carregar): pinheiros (cones) e folhosas */
function buildTrees(plan: EnvPlan): THREE.Group {
  const terr = cachedTerrain(plan);
  const g = new THREE.Group();
  const pines = plan.trees.filter((t) => t.pine);
  const leafy = plan.trees.filter((t) => !t.pine);

  const trunkGeo = new THREE.CylinderGeometry(0.11, 0.2, 1, 6).translate(0, 0.5, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: '#5a4130', roughness: 0.95 }), plan.trees.length);

  // pinheiro: três cones empilhados, com ruído nos vértices
  const pineGeo = mergeGeometries(
    [0, 1, 2].map((k) => jitter(new THREE.ConeGeometry(1.35 - k * 0.32, 2.1 - k * 0.3, 9, 2).translate(0, 1.9 + k * 1.05, 0).toNonIndexed(), 0.12, k)),
  )!;
  aoGradient(pineGeo, 0.9, 4.6);
  const leafyGeo = mergeGeometries(
    [
      [0, 3.2, 0, 1.6],
      [0.75, 2.75, 0.3, 1.15],
      [-0.6, 2.9, -0.45, 1.2],
      [0.1, 4.1, -0.1, 1.05],
    ].map(([x, y, z, r], k) => jitter(new THREE.IcosahedronGeometry(r, 1).translate(x, y, z), 0.22, k + 5)),
  )!;
  aoGradient(leafyGeo, 1.6, 5.2);
  const crownMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  if (FX.leafTranslucency) {
    // copa maciça: só a orla deixa passar a luz do sol
    crownMat.onBeforeCompile = (shader) => applyLeafTranslucency(shader, 1);
    crownMat.customProgramCacheKey = () => leafCacheKey('crown');
  }
  addWindSway(crownMat, 'leaves');
  addWindSway(trunks.material as THREE.Material, 'tree');
  const pineMesh = new THREE.InstancedMesh(pineGeo, crownMat, pines.length);
  const leafyMesh = new THREE.InstancedMesh(leafyGeo, crownMat, leafy.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  const place = (mesh: THREE.InstancedMesh, list: typeof plan.trees, base: string, offset: number) => {
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, t.rot);
      m.compose(new THREE.Vector3(t.x, groundY(terr, t.x, t.z), t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + t.tint * 0.3), t.s));
      mesh.setMatrixAt(i, m);
      col.set(base).offsetHSL((t.tint - 0.5) * 0.05, (t.tint - 0.5) * 0.15, (t.tint - 0.5) * 0.08);
      mesh.setColorAt(i, col);
      const tm = new THREE.Matrix4().compose(new THREE.Vector3(t.x, groundY(terr, t.x, t.z), t.z), q, new THREE.Vector3(t.s, t.s * (t.pine ? 2.2 : 2.0), t.s));
      trunks.setMatrixAt(offset + i, tm);
    });
  };
  place(pineMesh, pines, '#3a6838', 0);
  place(leafyMesh, leafy, '#4a7a2e', pines.length);
  g.add(trunks, pineMesh, leafyMesh);
  return g;
}

function jitter(geo: THREE.BufferGeometry, amount: number, seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(100 + seed);
  const p = geo.attributes.position;
  // o mesmo ponto (vértices duplicados) leva o mesmo deslocamento: sem rachas
  const cache = new Map<string, [number, number, number]>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let d = cache.get(key);
    if (!d) {
      d = [(rnd() - 0.5) * amount, (rnd() - 0.5) * amount, (rnd() - 0.5) * amount];
      cache.set(key, d);
    }
    p.setXYZ(i, p.getX(i) + d[0], p.getY(i) + d[1], p.getZ(i) + d[2]);
  }
  geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  // junta os vértices repetidos para as normais ficarem suaves (copa arredondada)
  const smooth = mergeVertices(geo, 1e-4);
  smooth.computeVertexNormals();
  return smooth.toNonIndexed();
}

/** escurece a base da copa (oclusão ambiente barata, em cor por vértice) */
function aoGradient(geo: THREE.BufferGeometry, y0: number, y1: number): void {
  const p = geo.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = Math.max(0, Math.min(1, (p.getY(i) - y0) / (y1 - y0)));
    // ruído por vértice quebra a uniformidade da copa (tufos de folhas mais claros/escuros)
    const n = 0.85 + 0.3 * hash3(p.getX(i), p.getY(i), p.getZ(i));
    const v = (0.5 + 0.5 * Math.sqrt(t)) * n;
    col[i * 3] = v * 0.97;
    col[i * 3 + 1] = v;
    col[i * 3 + 2] = v * 0.9;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

function hash3(x: number, y: number, z: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return h - Math.floor(h);
}

/** colinas baixas ao longe, num anel; o nevoeiro dá-lhes a perspetiva aérea */
function buildHills(plan: EnvPlan): THREE.Mesh {
  const A = 160;
  const R = 6;
  const r0 = plan.radius + 120;
  const r1 = plan.radius + 300;
  const noise = fbm(256, 4, 4, 77, 0.5);
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const near = new THREE.Color('#4d7038');
  const far = new THREE.Color('#5f7d63');
  const c = new THREE.Color();
  for (let a = 0; a <= A; a++) {
    const ang = (a / A) * Math.PI * 2;
    for (let r = 0; r <= R; r++) {
      const f = r / R;
      const rad = r0 + (r1 - r0) * f;
      const n = noise[(Math.floor(f * 60) % 256) * 256 + Math.floor((a / A) * 255)];
      const h = Math.max(0, (n - 0.35) * 2) * 55 * Math.sin(f * Math.PI * 0.9) + f * 12;
      pos.push(plan.cx + Math.cos(ang) * rad, h - 1, plan.cz + Math.sin(ang) * rad);
      c.copy(near).lerp(far, f);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let a = 0; a < A; a++) {
    for (let r = 0; r < R; r++) {
      const i = a * (R + 1) + r;
      const j = (a + 1) * (R + 1) + r;
      idx.push(i, j, i + 1, j, j + 1, i + 1); // normais para cima
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
}
