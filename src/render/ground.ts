import * as THREE from 'three';
import { applyLeafTranslucency, leafCacheKey } from './fx/leafTranslucency';
import type { Track, TrackQuery } from '../track/track';
import { FX } from './fx/settings';
import { type EnvPlan, TREE_MODELS } from './layout';
import { patchSurfaceMaterial } from './surfaceShader';
import { canvasTexture, makeCanvas, mulberry32 } from './textures';

const GRASS = '#4c7a2a';
const BAKE_PX = 2048;

/**
 * Relva à volta da pista. Numa textura grande (2048², ~5 cm/píxel) ficam pintados:
 * manchas de relva seca/escura, a terra gasta e espalhada junto às bermas (com a cor
 * do piso de cada troço), o chão pisado das boxes e do palanque, e as sombras de
 * contacto dos objetos estáticos (árvores, tendas, palanque) — assim estes não
 * precisam de projetar sombras em tempo real (com `FX.csm` projetam, e fica só o
 * escurecer de contacto). O detalhe fino e as riscas de corte
 * vêm do shader, em espaço do mundo.
 */
export function buildGround(track: Track, plan: EnvPlan, barrierR: number): THREE.Group {
  const g = new THREE.Group();
  const size = Math.max(plan.maxX - plan.minX, plan.maxZ - plan.minZ) + 80;
  const x0 = plan.cx - size / 2;
  const z0 = plan.cz - size / 2;
  const tex = bakeGround(track, plan, x0, z0, size, barrierR);

  // plano enorme; fora da zona pintada a textura repete o píxel da borda (relva lisa).
  // Em grelha de quadrados de ~20 m e com desvio de profundidade: com dois triângulos de
  // 1,4 km a profundidade interpolada perdia precisão e, com a câmara baixa, a relva
  // (7 mm abaixo) chegava a tapar o piso da pista
  const R = 700;
  const N = 70;
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const x = plan.cx - R + (2 * R * i) / N;
      const z = plan.cz - R + (2 * R * j) / N;
      pos.push(x, -0.005, z);
      uv.push((x - x0) / size, 1 - (z - z0) / size);
      nrm.push(0, 1, 0);
    }
  }
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i;
      const b = a + 1;
      const c = a + N + 1;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.92,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 4,
  });
  // riscas do corte perpendiculares à reta da meta, como num relvado tratado
  patchSurfaceMaterial(mat, {
    fine: 0.55,
    mid: 0.35,
    coarse: 0.3,
    fineScale: 2.2,
    bump: 1.2,
    stripes: { dirX: plan.mainDirX, dirZ: plan.mainDirZ, width: 2.5, amount: 0.07 },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  g.add(mesh);
  g.add(buildGrassTufts(track, plan, barrierR));
  return g;
}

function bakeGround(track: Track, plan: EnvPlan, x0: number, z0: number, size: number, barrierR: number): THREE.Texture {
  const N = BAKE_PX;
  const c = makeCanvas(N, N);
  const ctx = c.getContext('2d')!;
  const k = N / size; // píxeis por metro
  const rnd = mulberry32(3);
  ctx.fillStyle = GRASS;
  ctx.fillRect(0, 0, N, N);
  // desenha em metros, coordenadas do mundo (x → x, z → y)
  ctx.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);

  const blob = (x: number, z: number, rx: number, rz: number, rot: number, color: string, alpha: number) => {
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(-rot);
    ctx.scale(rx, rz);
    const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gr.addColorStop(0, rgba(color, alpha));
    gr.addColorStop(0.55, rgba(color, alpha * 0.7));
    gr.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // manchas de relva seca e mais verde/escura
  for (let i = 0; i < 260; i++) {
    const x = x0 + rnd() * size;
    const z = z0 + rnd() * size;
    const r = 1.5 + rnd() * rnd() * 9;
    const dry = rnd() < 0.45;
    blob(x, z, r, r * (0.6 + rnd() * 0.8), rnd() * 3, dry ? '#8f9440' : '#355f20', 0.12 + rnd() * 0.16);
  }
  // trevo / flores pequenas
  for (let i = 0; i < 2500; i++) {
    const x = x0 + rnd() * size;
    const z = z0 + rnd() * size;
    blob(x, z, 0.12, 0.12, 0, rnd() < 0.5 ? '#c9cf8a' : '#3b6326', 0.3);
  }

  // chão pisado das boxes/palanque e caminhos
  for (const p of plan.pads) {
    ctx.save();
    ctx.translate(p.x, p.z);
    ctx.rotate(-p.rot);
    for (let s = 0; s < 4; s++) {
      const grow = s * 0.6;
      ctx.fillStyle = rgba(p.color, p.alpha * (s === 0 ? 0.6 : 0.18));
      roundRect(ctx, -p.w / 2 - grow, -p.d / 2 - grow, p.w + grow * 2, p.d + grow * 2, 0.8 + grow);
    }
    ctx.restore();
  }
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const path of plan.paths) {
    for (const [w, a] of [
      [path.width * 1.8, 0.25],
      [path.width, 0.6],
    ]) {
      ctx.strokeStyle = rgba('#8a7a5a', path.alpha * a);
      ctx.lineWidth = w;
      ctx.beginPath();
      path.pts.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
      ctx.stroke();
    }
  }

  // terra gasta e espalhada junto às bermas: troços com a cor do respetivo piso
  const edge = track.halfWidth + barrierR;
  const runs = surfaceRuns(track);
  const passes: [number, number][] = [
    [2.2, 0.07],
    [1.4, 0.1],
    [0.8, 0.16],
    [0.4, 0.28],
    [0.15, 0.5],
  ];
  for (const [extra, alpha] of passes) {
    for (const run of runs) {
      const s = run.surface;
      // só a terra se espalha para fora (asfalto, alcatifa e relva não sujam a berma)
      if (s.dust < 0.3) continue;
      const a = alpha * (0.25 + 0.75 * Math.min(1, s.dust * 1.4));
      ctx.strokeStyle = rgba(s.color, a);
      ctx.lineWidth = (edge + extra) * 2;
      ctx.beginPath();
      for (let i = run.from; i <= run.to; i++) {
        const j = i % track.count;
        if (i === run.from) ctx.moveTo(track.px[j], track.pz[j]);
        else ctx.lineTo(track.px[j], track.pz[j]);
      }
      ctx.stroke();
    }
  }
  // torrões e pedrinhas atirados pelos carros para fora da pista
  for (let i = 0; i < track.count; i++) {
    const s = track.surfaceAt(i);
    if (s.dust < 0.3) continue;
    for (let n = 0; n < 3; n++) {
      const side = rnd() < 0.5 ? 1 : -1;
      const off = edge + 0.05 + rnd() * rnd() * 1.6;
      const x = track.px[i] + track.leftX(i) * off * side + (rnd() - 0.5) * 0.2;
      const z = track.pz[i] + track.leftZ(i) * off * side + (rnd() - 0.5) * 0.2;
      blob(x, z, 0.04 + rnd() * 0.08, 0.04 + rnd() * 0.06, rnd() * 3, s.color, 0.5);
    }
  }

  // sombras de contacto dos objetos estáticos
  if (FX.csm) paintContactOnly(plan, blob);
  else for (const b of plan.blobs) blob(b.x, b.z, b.rx, b.rz, b.rot, '#16220f', b.alpha);

  // borda: esbate para a relva lisa (a textura "estica" o píxel da borda até ao horizonte)
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const m = N * 0.06;
  const sides: [number, number, number, number, number, number, number, number][] = [
    [0, 0, N, m, 0, 0, 0, m],
    [0, N - m, N, m, 0, N, 0, N - m],
    [0, 0, m, N, 0, 0, m, 0],
    [N - m, 0, m, N, N, 0, N - m, 0],
  ];
  for (const [x, y, w, h, gx0, gy0, gx1, gy1] of sides) {
    const gr = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
    gr.addColorStop(0, GRASS);
    gr.addColorStop(0.25, GRASS);
    gr.addColorStop(1, rgba(GRASS, 0));
    ctx.fillStyle = gr;
    ctx.fillRect(x, y, w, h);
  }
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

type BlobFn = (x: number, z: number, rx: number, rz: number, rot: number, color: string, alpha: number) => void;

/**
 * Com sombras em cascata (`FX.csm`) as árvores, o palanque, as boxes, o contentor,
 * a torre, a ponte e o túnel já projetam sombra a sério: as sombras pintadas e
 * deslocadas na direção do sol (layout.ts) ficavam a dobrar. Fica só o escurecer
 * de contacto (oclusão de ambiente) que um mapa de sombras não dá: centrado em
 * cada objeto, mais pequeno e mais leve. As pedras não projetam, por isso
 * mantêm a sombra de contacto de sempre.
 */
function paintContactOnly(plan: EnvPlan, blob: BlobFn): void {
  const C = '#16220f';
  for (const t of plan.trees) {
    const sc = t.s * TREE_MODELS[t.model].scale;
    blob(t.x, t.z, 0.9 * sc, 0.9 * sc, 0, C, 0.3);
  }
  if (plan.stand) blob(plan.stand.x, plan.stand.z, 4.6, 1.6, plan.stand.rot, C, 0.3);
  for (const p of plan.pits) blob(p.x, p.z, 1.8, 1.8, p.rot, C, 0.22);
  if (plan.container) blob(plan.container.x, plan.container.z, 1.5, 3.3, plan.container.rot, C, 0.35);
  if (plan.tower) blob(plan.tower.x, plan.tower.z, 0.8, 0.8, 0, C, 0.3);
  for (const r of plan.rocks) blob(r.x, r.z, r.size * 0.62, r.size * 0.55, r.rot, C, 0.55);
}

/** troços consecutivos da pista com o mesmo piso */
export function surfaceRuns(track: Track): { from: number; to: number; surface: ReturnType<Track['surfaceAt']> }[] {
  const runs: { from: number; to: number; surface: ReturnType<Track['surfaceAt']> }[] = [];
  let start = 0;
  for (let i = 1; i <= track.count; i++) {
    if (i === track.count || track.surfaceAt(i) !== track.surfaceAt(start)) {
      runs.push({ from: start, to: Math.min(i + 1, track.count), surface: track.surfaceAt(start) });
      start = i;
    }
  }
  return runs;
}

/** Tufos de relva (instanciados) nas bermas e espalhados pelo recinto. */
function buildGrassTufts(track: Track, plan: EnvPlan, barrierR: number): THREE.InstancedMesh {
  const rnd = mulberry32(21);
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const edge = track.halfWidth + barrierR;
  const spots: [number, number, number][] = [];
  const ok = (x: number, z: number) => {
    if (Math.abs(track.query(x, z, -1, q).lateral) < edge + 0.06) return false;
    return !plan.keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r);
  };
  // densos junto às barreiras, onde ninguém corta a relva
  for (let i = 0; i < track.count; i += 2) {
    for (let n = 0; n < 3; n++) {
      const side = rnd() < 0.5 ? 1 : -1;
      const off = edge + 0.08 + rnd() * rnd() * 2.2;
      const x = track.px[i] + track.leftX(i) * off * side + (rnd() - 0.5) * 0.3;
      const z = track.pz[i] + track.leftZ(i) * off * side + (rnd() - 0.5) * 0.3;
      if (ok(x, z)) spots.push([x, z, 1]);
    }
  }
  // espalhados pelo resto do recinto
  const f = plan.fence;
  for (let n = 0; n < 2600; n++) {
    const x = f.minX - 8 + rnd() * (f.maxX - f.minX + 16);
    const z = f.minZ - 8 + rnd() * (f.maxZ - f.minZ + 16);
    if (ok(x, z)) spots.push([x, z, 0.7]);
  }

  // dois planos cruzados com folhas desenhadas em canvas
  const geo = new THREE.BufferGeometry();
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  for (let p = 0; p < 3; p++) {
    const a = (p / 3) * Math.PI;
    const cx = Math.cos(a) * 0.5;
    const cz = Math.sin(a) * 0.5;
    const b = pos.length / 3;
    pos.push(-cx, 0, -cz, cx, 0, cz, cx, 1, cz, -cx, 1, -cz);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    // normais para cima: os tufos ficam iluminados como o chão (sem faces negras)
    for (let v = 0; v < 4; v++) nrm.push(0, 1, 0);
    // as duas faces com a normal para cima (com DoubleSide a de trás ficaria escura)
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3, b, b + 2, b + 1, b, b + 3, b + 2);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setIndex(idx);

  const mat = new THREE.MeshStandardMaterial({
    map: grassBladeTexture(),
    alphaTest: 0.45,
    roughness: 0.9,
  });
  // luz do sol através das folhas de erva (só com o efeito ligado)
  if (FX.leafTranslucency) {
    mat.onBeforeCompile = (shader) => applyLeafTranslucency(shader, 0.3);
    mat.customProgramCacheKey = () => leafCacheKey('grass-tuft');
  }
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
  const m = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const sc = new THREE.Vector3();
  const p = new THREE.Vector3();
  const col = new THREE.Color();
  spots.forEach(([x, z, big], i) => {
    const w = (0.12 + rnd() * 0.2) * big;
    const h = (0.05 + rnd() * rnd() * 0.12) * big;
    quat.setFromAxisAngle(up, rnd() * Math.PI);
    m.compose(p.set(x, 0, z), quat, sc.set(w, h, w));
    mesh.setMatrixAt(i, m);
    col.setHSL(0.23 + rnd() * 0.06, 0.45 + rnd() * 0.2, 0.3 + rnd() * 0.14);
    mesh.setColorAt(i, col);
  });
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

/**
 * Folhas de relva em tons de cinzento claro (a cor vem de cada instância). Passa por
 * DataTexture para os píxeis transparentes terem cor clara e não preta — senão a
 * filtragem/mipmaps deixam uma orla escura à volta de cada folha.
 */
function grassBladeTexture(): THREE.Texture {
  const W = 128;
  const H = 64;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(5);
  for (let i = 0; i < 46; i++) {
    const x = 6 + rnd() * (W - 12);
    const h = H * (0.35 + rnd() * 0.65);
    const lean = (rnd() - 0.5) * 22;
    const w = 1.5 + rnd() * 2.5;
    const l = 62 + rnd() * 38;
    ctx.fillStyle = `hsl(80, 20%, ${l}%)`;
    ctx.beginPath();
    ctx.moveTo(x - w, H);
    ctx.quadraticCurveTo(x + lean * 0.3, H - h * 0.5, x + lean, H - h);
    ctx.quadraticCurveTo(x + lean * 0.3 + w * 0.5, H - h * 0.5, x + w, H);
    ctx.fill();
  }
  const src = ctx.getImageData(0, 0, W, H).data;
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const s = ((H - 1 - y) * W + x) * 4; // DataTexture começa pela linha de baixo
      const d = (y * W + x) * 4;
      const a = src[s + 3];
      // base das folhas mais escura (sombra dentro do tufo)
      const shade = 0.55 + 0.45 * (y / H);
      for (let k = 0; k < 3; k++) data[d + k] = a > 0 ? src[s + k] * shade : 190;
      data[d + 3] = a;
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

/** '#rrggbb' + alfa → 'rgba(...)' */
export function rgba(hex: string, a: number): string {
  // canvas trabalha em sRGB: lê o hexadecimal diretamente (sem conversão para linear)
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${Math.max(0, Math.min(1, a))})`;
}
