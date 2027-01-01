import * as THREE from 'three';
import { applyLeafTranslucency, leafCacheKey } from './fx/leafTranslucency';
import { addWindSway } from './wind';
import { type GrassMask, buildGrassField, buildGrassMask } from './grassField';
import { type Terrain, groundY, terrainFor } from './terrain';
import type { Track, TrackQuery } from '../track/track';
import { FX } from './fx/settings';
import { type EnvPlan, TREE_MODELS, onVenue } from './layout';
import type { StadiumDef } from '../track/track';
import { patchSurfaceMaterial } from './surfaceShader';
import { GD_PITCH } from './ground/groundGlsl';
import { canvasTexture, makeCanvas, mulberry32 } from './textures';

const GRASS = '#4c7a2a';

/**
 * Escala do chão por disciplina: resolução da cozedura, margem à volta da zona
 * pintada, raio do plano e número de quadrados da grelha (~20 m cada). Um
 * kartódromo ocupa ~400 m de lado (com o paddock): com 4096² fica a ~0,1 m/px.
 */
const GROUND = {
  rc: { bakePx: 2048, margin: 80, R: 700, N: 70 },
  kart: { bakePx: 4096, margin: 40, R: 1500, N: 150 },
} as const;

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
  const kart = track.disc.id === 'kart';
  const G = kart ? GROUND.kart : GROUND.rc;
  GD_PITCH.value = plan.stadium ? 1 : 0;
  // terreno ondulado (terrain.ts): a grelha fica mais fina para o seguir
  const terr = terrainFor(track, plan);
  const mat = (tex: THREE.Texture, mask: GrassMask | null) => {
    const m = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.92,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 4,
    });
    // riscas do corte perpendiculares à reta da meta, como num relvado tratado
    patchSurfaceMaterial(m, {
      fine: 0.55,
      mid: 0.35,
      coarse: 0.3,
      fineScale: 2.2,
      bump: 1.2,
      // (estádio: as faixas largas do corte de um relvado de futebol, ao longo do campo)
      stripes: plan.stadium ? { dirX: 1, dirZ: 0, width: (2 * plan.stadium.pitch.halfX) / 18, amount: 0.16 } : { dirX: plan.mainDirX, dirZ: plan.mainDirZ, width: 2.5, amount: 0.07 },
      detail: mask ? { mask: mask.tex, tr: new THREE.Vector3(mask.x0, mask.z0, mask.size), kart } : undefined,
    });
    return m;
  };

  if (kart && plan.near && (plan.areas.length || plan.fencePoly)) {
    // recinto real: duas cozeduras. Perto (pista, paddock, edifícios encostados) a 4096²,
    // ~0,1 m/px; à volta (usos do solo, estradas, edifícios longe) uma grande e grosseira.
    // Os dois planos partilham a grelha de 20 m e o de longe tem um buraco onde está o de
    // perto: sem sobreposição (nada de "z-fighting" ao longe)
    const C = 20;
    const nr = plan.near;
    const nx0 = Math.floor((nr.minX - 30) / C) * C;
    const nz0 = Math.floor((nr.minZ - 30) / C) * C;
    const size = Math.ceil(Math.max(nr.maxX + 30 - nx0, nr.maxZ + 30 - nz0) / C) * C;
    const nearTex = bakeGround(track, plan, nx0, nz0, size, barrierR, G.bakePx, false);
    const mask = needMask() ? buildGrassMask(track, plan, nx0, nz0, size, barrierR) : null;
    g.add(groundGrid(nx0, nz0, nx0 + size, nz0 + size, C, nx0, nz0, size, mat(nearTex, mask), null, terr, terr ? 5 : 1));
    const FAR = 1800;
    const fx0 = Math.round((plan.cx - FAR / 2) / C) * C;
    const fz0 = Math.round((plan.cz - FAR / 2) / C) * C;
    const farTex = bakeFar(track, plan, fx0, fz0, FAR);
    const R = Math.ceil(G.R / C) * C;
    const gx0 = Math.round((plan.cx - R) / C) * C;
    const gz0 = Math.round((plan.cz - R) / C) * C;
    g.add(groundGrid(gx0, gz0, gx0 + 2 * R, gz0 + 2 * R, C, fx0, fz0, FAR, mat(farTex, mask), [nx0, nz0, nx0 + size, nz0 + size], terr, terr ? 2 : 1));
    g.add(buildGrassTufts(track, plan, barrierR));
    addGrassField(g, track, plan, mask, nearTex, nx0, nz0, size);
    return g;
  }

  // kart: a zona pintada cobre o recinto todo (vedação), não só a pista
  const f = plan.fence;
  const size = kart
    ? Math.max(f.maxX - f.minX, f.maxZ - f.minZ) + G.margin
    : Math.max(plan.maxX - plan.minX, plan.maxZ - plan.minZ) + G.margin;
  const x0 = plan.cx - size / 2;
  const z0 = plan.cz - size / 2;
  const tex = bakeGround(track, plan, x0, z0, size, barrierR, G.bakePx, true);
  const mask = needMask() ? buildGrassMask(track, plan, x0, z0, size, barrierR) : null;

  // plano enorme; fora da zona pintada a textura repete o píxel da borda (relva lisa).
  // Em grelha de quadrados de ~20 m e com desvio de profundidade: com dois triângulos de
  // 1,4 km a profundidade interpolada perdia precisão e, com a câmara baixa, a relva
  // (7 mm abaixo) chegava a tapar o piso da pista
  const R = G.R;
  // com terreno: quadrados de ~6,7 m em vez de 20 (o terreno só existe até ~radius + 125 m)
  const N = terr ? G.N * 3 : G.N;
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const x = plan.cx - R + (2 * R * i) / N;
      const z = plan.cz - R + (2 * R * j) / N;
      pos.push(x, -0.005 + groundY(terr, x, z), z);
      uv.push((x - x0) / size, 1 - (z - z0) / size);
      const [ax, ay, az] = terrainNormal(terr, x, z);
      nrm.push(ax, ay, az);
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
  const mesh = new THREE.Mesh(geo, mat(tex, mask));
  mesh.receiveShadow = true;
  g.add(mesh);
  g.add(buildGrassTufts(track, plan, barrierR));
  addGrassField(g, track, plan, mask, tex, x0, z0, size);
  return g;
}

/** o mapa do recinto serve a relva densa e o chão em PBR */
const needMask = () => FX.grassField || FX.groundDetail;

/** relva densa perto da câmara (grassField.ts), com o mapa do recinto e a cor do chão cozido */
function addGrassField(g: THREE.Group, track: Track, plan: EnvPlan, mask: GrassMask | null, tex: THREE.Texture, x0: number, z0: number, size: number): void {
  if (!FX.grassField || !mask) return;
  const field = buildGrassField(track, mask, { tex, x0, z0, size }, terrainFor(track, plan));
  if (field) g.add(field);
}

/** normal do chão a partir do gradiente da altura do terreno */
function terrainNormal(t: Terrain | null, x: number, z: number): [number, number, number] {
  if (!t) return [0, 1, 0];
  const e = 1;
  const dx = (t.h(x + e, z) - t.h(x - e, z)) / (2 * e);
  const dz = (t.h(x, z + e) - t.h(x, z - e)) / (2 * e);
  const l = Math.hypot(dx, 1, dz);
  return [-dx / l, 1 / l, -dz / l];
}

/**
 * Plano do chão em quadrados de `C` m de (x0, z0) a (x1, z1), com a textura que
 * cobre o quadrado (tx0, tz0, tsize); `hole` = retângulo sem quadrados.
 */
function groundGrid(
  x0: number, z0: number, x1: number, z1: number, C: number,
  tx0: number, tz0: number, tsize: number, material: THREE.Material, hole: [number, number, number, number] | null,
  terr: Terrain | null = null, sub = 1,
): THREE.Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  const nx = Math.round((x1 - x0) / C);
  const nz = Math.round((z1 - z0) / C);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const ax = x0 + i * C, az = z0 + j * C;
      if (hole && ax >= hole[0] - 1e-6 && ax + C <= hole[2] + 1e-6 && az >= hole[1] - 1e-6 && az + C <= hole[3] + 1e-6) continue;
      // cada quadrado em sub × sub (a seguir o terreno)
      const c = C / sub;
      for (let sj = 0; sj < sub; sj++) {
        for (let si = 0; si < sub; si++) {
          const bx = ax + si * c, bz = az + sj * c;
          for (const [x, z] of [[bx, bz], [bx, bz + c], [bx + c, bz], [bx + c, bz], [bx, bz + c], [bx + c, bz + c]]) {
            pos.push(x, -0.005 + groundY(terr, x, z), z);
            uv.push((x - tx0) / tsize, 1 - (z - tz0) / tsize);
            const [nx, ny, nz] = terrainNormal(terr, x, z);
            nrm.push(nx, ny, nz);
          }
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  return mesh;
}

/** cozedura grosseira dos arredores: usos do solo, estradas, pisos e edifícios (sem a pista) */
function bakeFar(track: Track, plan: EnvPlan, x0: number, z0: number, size: number): THREE.Texture {
  const N = 2048;
  const c = makeCanvas(N, N);
  const ctx = c.getContext('2d')!;
  const k = N / size;
  const base = track.def.venue?.ground?.base ?? GRASS;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, N, N);
  ctx.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
  const rnd = mulberry32(13);
  const blob: BlobFn = (x, z, rx, rz, rot, color, alpha) => {
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(-rot);
    ctx.scale(rx, rz);
    ctx.fillStyle = rgba(color, alpha);
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  for (let i = 0; i < 1500; i++) {
    const r = 4 + rnd() * rnd() * 25;
    blob(x0 + rnd() * size, z0 + rnd() * size, r, r * (0.6 + rnd() * 0.8), rnd() * 3, rnd() < 0.5 ? '#8f8a4a' : '#b3a974', 0.12 + rnd() * 0.12);
  }
  paintSurroundings(ctx, plan, rnd);
  paintVenue(ctx, plan, blob);
  for (const t of plan.trees) blob(t.x, t.z, 1.2 * t.s, 1.2 * t.s, 0, '#16220f', 0.25);
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Usos do solo à volta de um recinto real: searas (restolho com os regos da
 * lavoura), vinhas (terra com as filas verdes), montado e prado (relva seca com
 * manchas), central solar (gravilha).
 */
function paintSurroundings(ctx: CanvasRenderingContext2D, plan: EnvPlan, rnd: () => number): void {
  const COL: Record<string, string> = { farmland: '#bba66a', vineyard: '#9c8058', orchard: '#8e8456', grassland: '#a39a62', meadow: '#8f9858', solar: '#a59f8e' };
  for (const a of plan.areas) {
    ctx.save();
    ctx.beginPath();
    a.pts.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
    ctx.closePath();
    ctx.fillStyle = COL[a.kind];
    ctx.fill();
    ctx.clip();
    // regos (searas) ou filas (vinhas) ao longo do lado mais comprido
    const P = a.pts;
    let best = 0, bl = 0;
    for (let i = 0; i < P.length; i++) {
      const l = Math.hypot(P[(i + 1) % P.length][0] - P[i][0], P[(i + 1) % P.length][1] - P[i][1]);
      if (l > bl) [bl, best] = [l, i];
    }
    const dx = (P[(best + 1) % P.length][0] - P[best][0]) / bl;
    const dz = (P[(best + 1) % P.length][1] - P[best][1]) / bl;
    let r = 0;
    for (const [x, z] of P) r = Math.max(r, Math.hypot(x - P[0][0], z - P[0][1]));
    if (a.kind === 'farmland' || a.kind === 'vineyard' || a.kind === 'orchard') {
      const rows = a.kind !== 'farmland';
      const step = a.kind === 'orchard' ? 4.5 : rows ? 2.8 : 3.5;
      ctx.strokeStyle = rows ? rgba(a.kind === 'orchard' ? '#4d6029' : '#55672f', 0.75) : rgba('#8e7a4c', 0.35);
      ctx.lineWidth = a.kind === 'orchard' ? 2.2 : rows ? 1.1 : 1.2;
      for (let v = -r; v <= r; v += step) {
        const cx = P[0][0] - dz * v, cz = P[0][1] + dx * v;
        ctx.beginPath();
        ctx.moveTo(cx - dx * r, cz - dz * r);
        ctx.lineTo(cx + dx * r, cz + dz * r);
        ctx.stroke();
      }
    }
    // manchas
    for (let i = 0; i < r / 3; i++) {
      const x = P[0][0] + (rnd() - 0.5) * 2 * r, z = P[0][1] + (rnd() - 0.5) * 2 * r;
      const rr = 3 + rnd() * 12;
      ctx.fillStyle = rgba(rnd() < 0.5 ? '#7d7a40' : '#c2b383', 0.12);
      ctx.beginPath();
      ctx.ellipse(x, z, rr, rr * 0.7, rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function bakeGround(track: Track, plan: EnvPlan, x0: number, z0: number, size: number, barrierR: number, bakePx: number, fade: boolean): THREE.Texture {
  const N = bakePx;
  // manchas e flores por área: o RC é a referência (o tamanho de uma pista RC + 80 m)
  const kart = track.disc.id === 'kart';
  const density = kart ? Math.min(8, (size * size) / (210 * 210)) : 1;
  const c = makeCanvas(N, N);
  const ctx = c.getContext('2d')!;
  const k = N / size; // píxeis por metro
  const rnd = mulberry32(3);
  // kart com recinto real: o chão pode ser seco (o verão alentejano) e a escapatória regada
  const vg = track.def.venue?.ground;
  const base = vg?.base ?? GRASS;
  ctx.fillStyle = base;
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

  // manchas de relva seca e mais verde/escura (o relvado de um estádio não tem)
  const patches = plan.stadium ? 0 : 1;
  for (let i = 0; i < 260 * density * patches; i++) {
    const x = x0 + rnd() * size;
    const z = z0 + rnd() * size;
    const r = 1.5 + rnd() * rnd() * 9;
    const dry = rnd() < 0.45;
    blob(x, z, r, r * (0.6 + rnd() * 0.8), rnd() * 3, dry ? '#8f9440' : '#355f20', 0.12 + rnd() * 0.16);
  }
  // trevo / flores pequenas
  for (let i = 0; i < 2500 * density * patches; i++) {
    const x = x0 + rnd() * size;
    const z = z0 + rnd() * size;
    blob(x, z, 0.12, 0.12, 0, rnd() < 0.5 ? '#c9cf8a' : '#3b6326', 0.3);
  }

  // faixa regada à volta da pista (relva verde da escapatória), esbatida para o seco
  if (vg) {
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const [extra, a] of [
      [9, 0.15],
      [5, 0.25],
      [2, 0.45],
      [0, 0.8],
    ] as const) {
      ctx.strokeStyle = rgba(vg.runoff, a);
      ctx.lineWidth = 2 * (track.barrierHalf + 1 + extra);
      ctx.beginPath();
      for (let i = 0; i <= track.count; i += 4) {
        const j = i % track.count;
        if (i === 0) ctx.moveTo(track.px[j], track.pz[j]);
        else ctx.lineTo(track.px[j], track.pz[j]);
      }
      ctx.closePath();
      ctx.stroke();
    }
    // manchas de relva mais verde e de terra na faixa regada (não num relvado de estádio)
    for (let i = 0; i < (plan.stadium ? 0 : track.count); i += 6) {
      const side = rnd() < 0.5 ? 1 : -1;
      const off = track.halfWidth + rnd() * (track.barrierAt(i, side) - track.halfWidth);
      const r = 0.8 + rnd() * 2.5;
      blob(track.px[i] + track.leftX(i) * off * side, track.pz[i] + track.leftZ(i) * off * side, r, r * 0.7, rnd() * 3, rnd() < 0.3 ? '#8a7650' : '#3f6a24', 0.12 + rnd() * 0.12);
    }
  }

  // kart: usos do solo, pisos do recinto (paddock, parques, outras pistas, ligações, estradas)
  // e o chão à volta dos edifícios
  if (kart) {
    paintSurroundings(ctx, plan, rnd);
    paintVenue(ctx, plan, blob);
  }
  if (plan.stadium) paintPitch(ctx, plan.stadium, blob, rnd);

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

  // borda: esbate para a relva lisa (a textura "estica" o píxel da borda até ao horizonte);
  // com a cozedura dos arredores à volta (kart, recinto real) não: a borda continua nela
  if (fade) {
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
      gr.addColorStop(0, base);
      gr.addColorStop(0.25, base);
      gr.addColorStop(1, rgba(base, 0));
      ctx.fillStyle = gr;
      ctx.fillRect(x, y, w, h);
    }
  }
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Relvado de um estádio: as linhas do campo de futebol (12 cm de cal), a relva mais
 * gasta nas áreas e no meio-campo, e a faixa de relva à volta até às bancadas.
 */
function paintPitch(ctx: CanvasRenderingContext2D, st: StadiumDef, blob: BlobFn, rnd: () => number): void {
  const [cx, cz] = st.at;
  const { halfX: L, halfZ: W } = st.pitch;
  // desgaste: guarda-redes e meio-campo
  for (const s of [-1, 1]) {
    for (let i = 0; i < 14; i++) blob(cx + s * (L - 3 - rnd() * 8), cz + (rnd() - 0.5) * 12, 1.5 + rnd() * 2.5, 1 + rnd() * 2, rnd() * 3, '#7d7a45', 0.1 + rnd() * 0.08);
  }
  for (let i = 0; i < 20; i++) blob(cx + (rnd() - 0.5) * 24, cz + (rnd() - 0.5) * 30, 2 + rnd() * 3, 1.5 + rnd() * 2, rnd() * 3, '#6f7a3c', 0.07 + rnd() * 0.06);
  ctx.save();
  ctx.translate(cx, cz);
  ctx.strokeStyle = 'rgba(244,244,236,0.92)';
  ctx.fillStyle = 'rgba(244,244,236,0.92)';
  ctx.lineWidth = 0.12;
  ctx.lineCap = 'butt';
  ctx.strokeRect(-L, -W, 2 * L, 2 * W);
  ctx.beginPath();
  ctx.moveTo(0, -W);
  ctx.lineTo(0, W);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 9.15, 0, Math.PI * 2);
  ctx.stroke();
  const spot = (x: number, r: number) => {
    ctx.beginPath();
    ctx.arc(x, 0, r, 0, Math.PI * 2);
    ctx.fill();
  };
  spot(0, 0.15);
  for (const s of [-1, 1]) {
    // grande área (16,5 × 40,32), pequena área (5,5 × 18,32), marca e meia-lua
    ctx.strokeRect(s > 0 ? L - 16.5 : -L, -20.16, 16.5, 40.32);
    ctx.strokeRect(s > 0 ? L - 5.5 : -L, -9.16, 5.5, 18.32);
    const px = s * (L - 11);
    spot(px, 0.12);
    const a = Math.acos(5.5 / 9.15);
    ctx.beginPath();
    if (s > 0) ctx.arc(px, 0, 9.15, Math.PI - a, Math.PI + a);
    else ctx.arc(px, 0, 9.15, -a, a);
    ctx.stroke();
    // cantos
    for (const t of [-1, 1]) {
      ctx.beginPath();
      const ang = Math.atan2(-t, -s);
      ctx.arc(s * L, t * W, 1, ang - Math.PI / 4, ang + Math.PI / 4);
      ctx.stroke();
    }
  }
  ctx.restore();
}

type BlobFn = (x: number, z: number, rx: number, rz: number, rot: number, color: string, alpha: number) => void;

/**
 * Pisos do recinto de um kartódromo, pintados no chão: áreas (paddock, parques)
 * com uma orla de terra pisada, faixas (outras pistas, ligações fechadas, a via
 * das boxes) com a borda um pouco gasta, e o chão de terra e a sombra de
 * contacto à volta dos edifícios.
 */
function paintVenue(ctx: CanvasRenderingContext2D, plan: EnvPlan, blob: BlobFn): void {
  const poly = (pts: [number, number][]) => {
    ctx.beginPath();
    pts.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
    ctx.closePath();
  };
  ctx.lineJoin = ctx.lineCap = 'round';
  // orla de terra pisada à volta de tudo o que é pavimentado ou construído
  for (const p of [...plan.paved, ...plan.buildings]) {
    poly(p.pts);
    ctx.strokeStyle = rgba('#8a7a5a', 0.35);
    ctx.lineWidth = 5;
    ctx.stroke();
  }
  for (const l of plan.lanes) {
    ctx.strokeStyle = rgba('#8a7a5a', 0.3);
    ctx.lineWidth = l.width + 3;
    ctx.beginPath();
    l.pts.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
    ctx.stroke();
  }
  for (const p of plan.paved) {
    poly(p.pts);
    ctx.fillStyle = p.color;
    ctx.fill();
  }
  for (const l of plan.lanes) {
    ctx.strokeStyle = l.color;
    ctx.lineWidth = l.width;
    ctx.beginPath();
    l.pts.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
    ctx.stroke();
  }
  // manchas de óleo e borracha no paddock
  const rnd = mulberry32(41);
  for (const p of plan.paved) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of p.pts) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    ctx.save();
    poly(p.pts);
    ctx.clip();
    for (let i = 0; i < ((x1 - x0) * (z1 - z0)) / 40; i++) {
      blob(x0 + rnd() * (x1 - x0), z0 + rnd() * (z1 - z0), 0.4 + rnd() * 1.6, 0.3 + rnd() * 1.2, rnd() * 3, '#2c2a26', 0.08 + rnd() * 0.1);
    }
    ctx.restore();
  }
  // edifícios: sombra de contacto (o telhado tapa o resto)
  for (const b of plan.buildings) {
    poly(b.pts);
    ctx.strokeStyle = rgba('#16220f', 0.35);
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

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
  if (plan.grandstand) blob(plan.grandstand.x, plan.grandstand.z, plan.grandstand.length / 2, 2.6, plan.grandstand.rot, C, 0.3);
  for (const p of plan.kartPits) blob(p.x, p.z, 2.8, 2.8, p.rot, C, 0.2);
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
  const terr = terrainFor(track, plan);
  const rnd = mulberry32(21);
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const edge = track.halfWidth + barrierR;
  const spots: [number, number, number][] = [];
  const ok = (x: number, z: number) => {
    // relvado de estádio: cortado rente, sem tufos
    if (plan.stadium) return false;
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
  // espalhados pelo resto do recinto (kart: não em cima dos pisos e dos edifícios)
  const f = plan.fence;
  const kart = track.disc.id === 'kart';
  const scattered = kart ? 9000 : 2600;
  for (let n = 0; n < scattered; n++) {
    const x = f.minX - 8 + rnd() * (f.maxX - f.minX + 16);
    const z = f.minZ - 8 + rnd() * (f.maxZ - f.minZ + 16);
    if (ok(x, z) && !(kart && onVenue(plan, x, z, 0.3))) spots.push([x, z, 0.7]);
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
  addWindSway(mat, 'grass');
  // recinto de chão seco: os tufos espalhados (longe da escapatória regada) são de restolho
  const dry = track.def.venue?.ground != null;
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
    m.compose(p.set(x, groundY(terr, x, z), z), quat, sc.set(w, h, w));
    mesh.setMatrixAt(i, m);
    if (dry && big < 1) col.setHSL(0.12 + rnd() * 0.05, 0.3 + rnd() * 0.15, 0.42 + rnd() * 0.12);
    else col.setHSL(0.23 + rnd() * 0.06, 0.45 + rnd() * 0.2, 0.3 + rnd() * 0.14);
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
