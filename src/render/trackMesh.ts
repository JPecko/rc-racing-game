import * as THREE from 'three';
import type { Track } from '../track/track';
import { buildEnvironment } from './environment';
import { buildGround } from './ground';
import { planEnvironment } from './layout';
import { patchSurfaceMaterial } from './surfaceShader';
import { bannerTexture, canvasTexture, fbm, makeCanvas, mulberry32 } from './textures';
import { buildTrackFeatures } from './trackFeatures';
import { buildCrossings } from './bridge';

const BARRIER_R = 0.07;

/** Constrói toda a cena estática da pista: chão, piso, barreiras, meta e recinto. */
export function buildTrackScene(track: Track): THREE.Group {
  const g = new THREE.Group();
  const plan = planEnvironment(track);
  g.add(buildGround(track, plan, BARRIER_R));
  g.add(buildSurface(track));
  g.add(buildTrackFeatures(track));
  g.add(buildBarrier(track, 1));
  g.add(buildBarrier(track, -1));
  g.add(buildStartLine(track));
  // ponte, rampas e túnel (só pistas com cruzamento em dois níveis)
  if (track.crossings.length) g.add(buildCrossings(track, BARRIER_R));
  g.add(buildEnvironment(track, plan));
  return g;
}

/**
 * Trajetória "natural" por amostra (desvio lateral, + = esquerda): por dentro das
 * curvas no vértice e por fora à entrada e à saída. Serve para pintar o sulco
 * escuro e compactado que os carros cavam no piso.
 */
export function racingLine(track: Track): Float32Array {
  const n = track.count;
  const ds = track.length / n;
  const curv = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    const dtx = track.tx[b] - track.tx[a];
    const dtz = track.tz[b] - track.tz[a];
    curv[i] = (dtx * track.leftX(i) + dtz * track.leftZ(i)) / (2 * ds);
  }
  const smooth = boxBlur(boxBlur(curv, Math.round(1.5 / ds)), Math.round(1.5 / ds));
  const lead = Math.round(3 / ds);
  const A = track.halfWidth - 0.4;
  const t = (i: number) => Math.tanh(smooth[(i + n) % n] * 4);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const here = t(i);
    const free = 1 - Math.abs(here);
    const v = A * here - 0.7 * A * free * (t(i + lead) + t(i - lead)) * 0.5;
    out[i] = Math.max(-A, Math.min(A, v));
  }
  return boxBlur(out, Math.round(1 / ds));
}

function boxBlur(src: Float32Array, r: number): Float32Array {
  const n = src.length;
  const out = new Float32Array(n);
  let acc = 0;
  for (let k = -r; k <= r; k++) acc += src[(k + n) % n];
  for (let i = 0; i < n; i++) {
    out[i] = acc / (2 * r + 1);
    acc += src[(i + r + 1) % n] - src[(i - r + n) % n];
  }
  return out;
}

/**
 * Textura do piso ao longo da pista (u = distância percorrida, v = lado): é um
 * multiplicador de luminosidade — a cor vem do piso de cada amostra (vertex color).
 * Tem o sulco da trajetória com marcas de pneus, gravilha solta junto às
 * barreiras e a sombra de contacto das barreiras.
 */
function surfaceTexture(track: Track, edge: number): THREE.Texture {
  const W = Math.min(4096, Math.ceil((track.length * 16) / 64) * 64);
  const H = 64;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const line = racingLine(track);
  const rnd = mulberry32(9);
  const grain = fbm(256, 16, 3, 4, 0.55);
  const hw = track.halfWidth;
  const g2 = (x: number, s: number) => Math.exp(-(x * x) / (s * s));
  // pequenas variações lentas do sulco (carros diferentes, voltas diferentes)
  const wob = fbm(256, 8, 2, 8, 0.5);
  for (let x = 0; x < W; x++) {
    const f = x / W;
    const i = Math.min(track.count - 1, Math.floor(f * track.count));
    const lr = line[i] + (wob[x % 256] - 0.5) * 0.25;
    const dust = track.surfaceAt(i).dust;
    for (let y = 0; y < H; y++) {
      const L = (y / (H - 1)) * 2 * edge - edge;
      const gn = grain[(y * 4 % 256) * 256 + (x % 256)] - 0.5;
      let v = 0.92 + gn * 0.12;
      const o = L - lr;
      // sulco compactado e mais escuro, com halo
      v -= 0.2 * g2(o, 0.42) + 0.07 * g2(o, 1.0);
      // marcas de pneus dentro do sulco (pares, à largura de via de um 1/10)
      v -= 0.07 * (g2(o - 0.125, 0.035) + g2(o + 0.125, 0.035)) + 0.04 * (g2(o - 0.3, 0.04) + g2(o + 0.05, 0.03));
      // gravilha solta junto às barreiras (mais clara, com pedrinhas)
      const loose = smoothstep(hw - 0.55, hw - 0.1, Math.abs(L)) * Math.min(1, dust * 1.5);
      v += loose * (0.06 + (rnd() < 0.08 ? (rnd() - 0.3) * 0.35 : 0));
      // sombra de contacto e piso por baixo das barreiras
      v -= 0.25 * smoothstep(hw - 0.12, hw + 0.04, Math.abs(L));
      const p = (y * W + x) * 4; // com flipY, a linha 0 é v=1 (lado direito, L = -edge)
      const b = Math.max(0, Math.min(255, v * 255));
      d[p] = d[p + 1] = d[p + 2] = b;
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = canvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function buildSurface(track: Track): THREE.Mesh {
  const n = track.count;
  const hw = track.halfWidth + BARRIER_R; // o piso passa por baixo das barreiras
  const pos = new Float32Array((n + 1) * 2 * 3);
  const uv = new Float32Array((n + 1) * 2 * 2);
  const col = new Float32Array((n + 1) * 2 * 3);
  const nrm = new Float32Array((n + 1) * 2 * 3);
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
      pos[v + 1] = track.py[i] + 0.002;
      pos[v + 2] = track.pz[i] + lz * hw * sign;
      nrm[v + 1] = 1;
      const t = (k * 2 + side) * 2;
      uv[t] = s / track.length;
      uv[t + 1] = side;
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
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  const mat = new THREE.MeshStandardMaterial({
    map: surfaceTexture(track, hw),
    vertexColors: true,
    roughness: 0.95,
    side: THREE.DoubleSide,
  });
  patchSurfaceMaterial(mat, { fine: 0.55, mid: 0.28, coarse: 0.22, fineScale: 2.6, bump: 2.2, roughFromMap: 0.7 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Tubos de borracha que delimitam a pista, às riscas */
function buildBarrier(track: Track, sign: 1 | -1): THREE.Mesh {
  const pts: THREE.Vector3[] = [];
  const off = track.halfWidth + BARRIER_R;
  for (let i = 0; i < track.count; i += 3) {
    pts.push(
      new THREE.Vector3(track.px[i] + track.leftX(i) * off * sign, track.py[i] + BARRIER_R, track.pz[i] + track.leftZ(i) * off * sign),
    );
  }
  const curve = new THREE.CatmullRomCurve3(pts, true);
  const geo = new THREE.TubeGeometry(curve, pts.length * 2, BARRIER_R, 8, true);
  const c = makeCanvas(64, 16);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e4e4e0';
  ctx.fillRect(0, 0, 64, 16);
  ctx.fillStyle = sign > 0 ? '#c8302a' : '#2a58c8';
  ctx.fillRect(0, 0, 32, 16);
  // pó agarrado na metade de baixo do tubo
  const gr = ctx.createLinearGradient(0, 0, 0, 16);
  gr.addColorStop(0, 'rgba(120,90,60,0.35)');
  gr.addColorStop(0.35, 'rgba(120,90,60,0)');
  gr.addColorStop(0.65, 'rgba(120,90,60,0)');
  gr.addColorStop(1, 'rgba(120,90,60,0.35)');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 64, 16);
  const tex = canvasTexture(c, true);
  tex.repeat.set(Math.round(track.length / 1.0), 1);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function buildStartLine(track: Track): THREE.Group {
  const g = new THREE.Group();
  const c = makeCanvas(128, 16);
  const ctx = c.getContext('2d')!;
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 2; y++) {
      ctx.fillStyle = (x + y) % 2 ? '#151515' : '#efefef';
      ctx.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  const tex = canvasTexture(c);
  const w = track.def.width;
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(w, 0.25),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  line.rotation.x = -Math.PI / 2;
  line.rotation.z = track.headingAt(0) + Math.PI / 2;
  const y0 = track.py[0];
  line.position.set(track.px[0], y0 + 0.004, track.pz[0]);
  line.receiveShadow = true;
  g.add(line);

  // pórtico da meta: postes em treliça simplificada e faixa
  const lx = track.leftX(0);
  const lz = track.leftZ(0);
  const postMat = new THREE.MeshStandardMaterial({ color: '#2a2d31', roughness: 0.5, metalness: 0.6 });
  const off = track.halfWidth + 0.35;
  for (const s of [1, -1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.7, 0.1), postMat);
    post.position.set(track.px[0] + lx * off * s, y0 + 0.85, track.pz[0] + lz * off * s);
    post.rotation.y = track.headingAt(0);
    post.castShadow = true;
    g.add(post);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.04, 0.4), postMat);
    foot.position.set(post.position.x, y0 + 0.02, post.position.z);
    foot.rotation.y = track.headingAt(0);
    foot.castShadow = foot.receiveShadow = true;
    g.add(foot);
  }
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(off * 2 + 0.1, 0.32, 0.04),
    new THREE.MeshStandardMaterial({ map: bannerTexture('META · ' + track.def.name.toUpperCase(), '#c8302a'), roughness: 0.7 }),
  );
  banner.position.set(track.px[0], y0 + 1.55, track.pz[0]);
  banner.rotation.y = track.headingAt(0) + Math.PI / 2;
  banner.castShadow = true;
  g.add(banner);
  return g;
}
