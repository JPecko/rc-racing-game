import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../track/track';
import { applyLeafTranslucency, leafCacheKey } from './fx/leafTranslucency';
import { FX } from './fx/settings';
import { type EnvPlan, type Frame, toWorld } from './layout';
import { canvasTexture, fbm, makeCanvas, mulberry32 } from './textures';
import { buildRocks, buildScannedTrees } from './vegetation';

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

  if (plan.stand) buildStand(b, plan.stand, rnd);
  for (const p of plan.pits) buildPit(b, p, p.color, rnd);
  if (plan.container) g.add(buildContainer(plan.container));
  if (plan.tower) g.add(buildTower(b, plan.tower, track.def.name));
  g.add(buildFlags(b, plan.flags));
  g.add(buildFence(b, plan, rnd, track));
  g.add(buildTires(plan));
  g.add(buildScannedTrees(plan) ?? buildTrees(plan));
  g.add(buildRocks(plan));
  g.add(buildHills(plan));
  g.add(b.build());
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

function buildFlags(b: Batch, flags: Frame[]): THREE.Object3D {
  if (flags.length === 0) return new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const W = 0.55;
  const H = 1.9;
  for (const f of flags) {
    b.add(CYL.clone().scale(0.025, 2.6, 0.025), '#cfcfcf', f, 0, 1.3, 0, 'metal', 0, 0, 0, true);
    // vela curvada pelo vento
    const geo = new THREE.PlaneGeometry(W, H, 6, 1);
    geo.translate(W / 2, 0, 0);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) / W;
      p.setZ(i, Math.sin(u * Math.PI) * 0.12 * u);
    }
    geo.computeVertexNormals();
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(f.x, 0.62 + H / 2, f.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, f.rot, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    geo.applyMatrix4(m);
    geos.push(geo);
  }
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
  ctx.fillText('RC CLUBE', 0, 0, 330);
  ctx.restore();
  const tex = canvasTexture(c);
  const mesh = new THREE.Mesh(
    mergeGeometries(geos)!,
    new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8 }),
  );
  mesh.castShadow = true;
  return mesh;
}

/** vedação de rede à volta da pista, com faixas publicitárias (fictícias) */
function buildFence(b: Batch, plan: EnvPlan, rnd: () => number, track: Track): THREE.Group {
  const g = new THREE.Group();
  const f = plan.fence;
  const H = 1.0;
  const STEP = 2.5;
  const corners: [number, number][] = [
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
  for (let s = 0; s < 4; s++) {
    const [ax, az] = corners[s];
    const [bx, bz] = corners[(s + 1) % 4];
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
        const bg = new THREE.BoxGeometry(seg - 0.12, 0.55, 0.012);
        const uv = bg.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setY(i, (row + uv.getY(i)) / BANNER_ROWS);
        bg.applyMatrix4(
          new THREE.Matrix4().compose(
            new THREE.Vector3((x0 + x1) / 2, 0.55, (z0 + z1) / 2),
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
      m.compose(new THREE.Vector3(t.x + (rnd() - 0.5) * 0.04, 0.085 + k * 0.165, t.z + (rnd() - 0.5) * 0.04), q.setFromEuler(e), new THREE.Vector3(1, 1, 1));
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
  const pineMesh = new THREE.InstancedMesh(pineGeo, crownMat, pines.length);
  const leafyMesh = new THREE.InstancedMesh(leafyGeo, crownMat, leafy.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  const place = (mesh: THREE.InstancedMesh, list: typeof plan.trees, base: string, offset: number) => {
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, t.rot);
      m.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + t.tint * 0.3), t.s));
      mesh.setMatrixAt(i, m);
      col.set(base).offsetHSL((t.tint - 0.5) * 0.05, (t.tint - 0.5) * 0.15, (t.tint - 0.5) * 0.08);
      mesh.setColorAt(i, col);
      const tm = new THREE.Matrix4().compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s, t.s * (t.pine ? 2.2 : 2.0), t.s));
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
