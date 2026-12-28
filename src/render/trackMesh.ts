import * as THREE from 'three';
import type { Track, TrackQuery } from '../track/track';
import { noiseTexture } from './textures';
import { buildTrackFeatures } from './trackFeatures';

const BARRIER_R = 0.07;

/** Constrói toda a cena estática da pista: piso, barreiras, meta e decoração. */
export function buildTrackScene(track: Track): THREE.Group {
  const g = new THREE.Group();
  g.add(buildGround());
  g.add(buildSurface(track));
  g.add(buildTrackFeatures(track));
  g.add(buildBarrier(track, 1));
  g.add(buildBarrier(track, -1));
  g.add(buildStartLine(track));
  g.add(buildDecor(track));
  return g;
}

function buildGround(): THREE.Mesh {
  const tex = noiseTexture('#5d8a42', 26, 256);
  tex.repeat.set(60, 60);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(300, 300),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.set(10, -0.01, 18);
  m.receiveShadow = true;
  return m;
}

function buildSurface(track: Track): THREE.Mesh {
  const n = track.count;
  const hw = track.halfWidth + BARRIER_R; // o piso passa por baixo das barreiras
  const pos = new Float32Array((n + 1) * 2 * 3);
  const uv = new Float32Array((n + 1) * 2 * 2);
  const col = new Float32Array((n + 1) * 2 * 3);
  const c = new THREE.Color();
  for (let k = 0; k <= n; k++) {
    const i = k % n;
    const lx = track.leftX(i);
    const lz = track.leftZ(i);
    const s = k === n ? track.length : track.dist[i];
    c.set(track.surfaceAt(i).color);
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? 1 : -1;
      const v = (k * 2 + side) * 3;
      pos[v] = track.px[i] + lx * hw * sign;
      pos[v + 1] = 0.002;
      pos[v + 2] = track.pz[i] + lz * hw * sign;
      const t = (k * 2 + side) * 2;
      uv[t] = s / 3;
      uv[t + 1] = side * (hw * 2) / 3;
      col[v] = c.r;
      col[v + 1] = c.g;
      col[v + 2] = c.b;
    }
  }
  const idx: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = k * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // a cor vem do piso (vertex color), a textura dá o grão
  const tex = noiseTexture('#d8d8d8', 50, 256, 0.01);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }),
  );
  mesh.receiveShadow = true;
  return mesh;
}

/** Tubos de borracha que delimitam a pista, às riscas */
function buildBarrier(track: Track, sign: 1 | -1): THREE.Mesh {
  const pts: THREE.Vector3[] = [];
  const off = track.halfWidth + BARRIER_R;
  for (let i = 0; i < track.count; i += 3) {
    pts.push(
      new THREE.Vector3(track.px[i] + track.leftX(i) * off * sign, BARRIER_R, track.pz[i] + track.leftZ(i) * off * sign),
    );
  }
  const curve = new THREE.CatmullRomCurve3(pts, true);
  const geo = new THREE.TubeGeometry(curve, pts.length * 2, BARRIER_R, 8, true);
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 4;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = sign > 0 ? '#e8e8e8' : '#f2f2f2';
  ctx.fillRect(0, 0, 64, 4);
  ctx.fillStyle = sign > 0 ? '#d8342c' : '#2b5fd9';
  ctx.fillRect(0, 0, 32, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(Math.round(track.length / 1.0), 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function buildStartLine(track: Track): THREE.Group {
  const g = new THREE.Group();
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 16;
  const ctx = c.getContext('2d')!;
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 2; y++) {
      ctx.fillStyle = (x + y) % 2 ? '#111' : '#f5f5f5';
      ctx.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const w = track.def.width;
  const line = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.25), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
  line.rotation.x = -Math.PI / 2;
  line.rotation.z = track.headingAt(0) + Math.PI / 2;
  line.position.set(track.px[0], 0.004, track.pz[0]);
  line.receiveShadow = true;
  g.add(line);

  // pórtico da meta
  const lx = track.leftX(0);
  const lz = track.leftZ(0);
  const postMat = new THREE.MeshStandardMaterial({ color: '#333' });
  const off = track.halfWidth + 0.35;
  for (const s of [1, -1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6), postMat);
    post.position.set(track.px[0] + lx * off * s, 0.8, track.pz[0] + lz * off * s);
    post.castShadow = true;
    g.add(post);
  }
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(off * 2 + 0.1, 0.3, 0.04),
    new THREE.MeshStandardMaterial({ map: bannerTexture('META'), roughness: 0.7 }),
  );
  banner.position.set(track.px[0], 1.5, track.pz[0]);
  banner.rotation.y = track.headingAt(0) + Math.PI / 2;
  banner.castShadow = true;
  g.add(banner);
  return g;
}

function bannerTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d8342c';
  ctx.fillRect(0, 0, 512, 64);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildDecor(track: Track): THREE.Group {
  const g = new THREE.Group();
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const clear = (x: number, z: number, margin: number) => Math.abs(track.query(x, z, -1, q).lateral) > track.halfWidth + margin;
  const rnd = mulberry32(7);

  // palanque dos pilotos
  if (track.def.driverStand) {
    const [sx, sz] = track.def.driverStand;
    const wood = new THREE.MeshStandardMaterial({ color: '#7a5634', roughness: 0.9 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(8, 0.15, 2), wood);
    deck.position.set(sx, 2, sz);
    deck.castShadow = deck.receiveShadow = true;
    g.add(deck);
    for (const dx of [-3.8, 3.8]) {
      for (const dz of [-0.9, 0.9]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2, 0.12), wood);
        leg.position.set(sx + dx, 1, sz + dz);
        leg.castShadow = true;
        g.add(leg);
      }
    }
    const rail = new THREE.Mesh(new THREE.BoxGeometry(8, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: '#ddd' }));
    rail.position.set(sx, 3, sz + 0.95);
    g.add(rail);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.08, 2.4), new THREE.MeshStandardMaterial({ color: '#2b5fd9' }));
    roof.position.set(sx, 4.2, sz);
    roof.castShadow = true;
    g.add(roof);
  }

  // pilhas de pneus junto às barreiras
  const tireMat = new THREE.MeshStandardMaterial({ color: '#1b1b1b', roughness: 0.8 });
  const tireGeo = new THREE.TorusGeometry(0.22, 0.09, 8, 16);
  for (let i = 0; i < track.count; i += 37) {
    const side = rnd() > 0.5 ? 1 : -1;
    const off = track.halfWidth + 0.7 + rnd() * 0.6;
    const x = track.px[i] + track.leftX(i) * off * side;
    const z = track.pz[i] + track.leftZ(i) * off * side;
    if (!clear(x, z, 0.5)) continue;
    const h = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < h; k++) {
      const t = new THREE.Mesh(tireGeo, tireMat);
      t.rotation.x = Math.PI / 2;
      t.position.set(x, 0.09 + k * 0.17, z);
      t.castShadow = true;
      g.add(t);
    }
  }

  // árvores à volta
  const trunk = new THREE.MeshStandardMaterial({ color: '#5a3d22' });
  const leaves = new THREE.MeshStandardMaterial({ color: '#2f5d2a', roughness: 0.9 });
  for (let k = 0; k < 70; k++) {
    const a = rnd() * Math.PI * 2;
    const r = 34 + rnd() * 40;
    const x = 11 + Math.cos(a) * r;
    const z = 19 + Math.sin(a) * r * 0.85;
    if (!clear(x, z, 5)) continue;
    const s = 0.8 + rnd() * 0.9;
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.15 * s, 0.22 * s, 1.6 * s), trunk);
    tr.position.set(x, 0.8 * s, z);
    tr.castShadow = true;
    const cr = new THREE.Mesh(new THREE.ConeGeometry(1.4 * s, 3.6 * s, 8), leaves);
    cr.position.set(x, 3.2 * s, z);
    cr.castShadow = true;
    g.add(tr, cr);
  }
  return g;
}

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
