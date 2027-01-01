import * as THREE from 'three';
import type { StadiumDef } from '../../track/track';
import { canvasTexture, makeCanvas, mulberry32 } from '../textures';
import { FacBuilder, type V3 } from './builder';
import { buildCrowd, type Spectator } from './crowd';

/**
 * Estádio de futebol à volta de uma pista de kart (TrackDef.venue.stadium): um anel
 * contínuo de bancadas com cantos redondos, em dois anéis de degraus (o de baixo,
 * encostado ao relvado, e o de cima, por trás de uma banda envidraçada de camarotes),
 * cobertura em consola a toda a volta, quatro arcos de aço tubular que saem dos cantos
 * e seguram a cobertura por tirantes, painéis publicitários LED à frente das bancadas,
 * dois ecrãs gigantes nos topos e o público.
 *
 * O público é uma faixa vertical por fila, com pessoas desenhadas numa textura (cerca
 * de 60 mil lugares): a parte de baixo (costas das cadeiras, troncos) é opaca e as
 * cabeças e os braços no ar recortam-se com `alphaTest`. Barato (~2 triângulos por fila
 * e troço) e, do relvado, lê-se como uma multidão.
 *
 * Tudo é gerado por perfis varridos ao longo do anel: cada ponto do anel tem a posição
 * na frente das bancadas e a normal para fora; um ponto do perfil (d, y) fica a `d` m
 * para fora e `y` m de altura.
 */
export function buildStadium(st: StadiumDef, camera?: [number, number]): THREE.Group {
  const g = new THREE.Group();
  g.name = 'estadio';
  const ring = stadiumRing(st);
  const P = profile();
  const b = new FacBuilder();
  const n = ring.length;
  const at = (i: number, d: number, y: number): V3 => {
    const r = ring[i % n];
    return [r.x + r.nx * d, y, r.z + r.nz * d];
  };
  const UPV: V3 = [0, 1, 0];
  /** faixa do perfil entre (d0, y0) e (d1, y1) no troço i → i+1, virada para (para fora × wd, para cima × wy) */
  const band = (i: number, d0: number, y0: number, d1: number, y1: number, mat: Parameters<FacBuilder['quad']>[0], color: string | THREE.Color, wd: number, wy: number, k: [number, number, number, number] = [1, 1, 1, 1]) => {
    const a = at(i, d0, y0), bb = at(i + 1, d0, y0), c = at(i + 1, d1, y1), d = at(i, d1, y1);
    const r0 = ring[i % n], r1 = ring[(i + 1) % n];
    const nx = (r0.nx + r1.nx) / 2, nz = (r0.nz + r1.nz) / 2;
    const want: V3 = [nx * wd, wy, nz * wd];
    const ul = Math.hypot(bb[0] - a[0], bb[2] - a[2]) || 1;
    const u: V3 = [(bb[0] - a[0]) / ul, 0, (bb[2] - a[2]) / ul];
    const vl = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]) || 1;
    const v: V3 = Math.abs(y1 - y0) > Math.abs(d1 - d0) ? UPV : [(d[0] - a[0]) / vl, (d[1] - a[1]) / vl, (d[2] - a[2]) / vl];
    b.face(mat, a, bb, c, d, want, color, u, v, a, k);
  };

  const seat = new THREE.Color(st.seats);
  const seatDark = seat.clone().multiplyScalar(0.62);
  const CONC = '#b9b6ae';
  const CONC_DARK = '#8e8b84';
  // público: quadriláteros com UV próprias (textura de pessoas)
  const crowd = new CrowdStrips();
  const rnd = mulberry32(4242);

  const crowdRnd = mulberry32(919);
  let block: Spectator[] = [];
  const flushBlock = () => {
    if (!block.length) return;
    const grp = buildCrowd(block, crowdRnd);
    // as sombras delas caem na própria bancada, já à sombra da cobertura: não as desenhar
    grp.traverse((o) => (o.castShadow = false));
    g.add(grp);
    block = [];
  };
  for (let i = 0; i < n; i++) {
    const aisle = ring[i].aisle;
    if (aisle) flushBlock();
    // --- muro da frente (relvado → primeira fila), escuro, com o rodapé sujo
    band(i, 0, 0, 0, P.lower[0].y, 'concrete', '#5b5f63', -1, 0, [0.7, 0.7, 1, 1]);
    // --- degraus dos dois anéis
    for (const tier of [P.lower, P.upper]) {
      for (let r = 0; r < tier.length; r++) {
        const row = tier[r];
        const d1 = row.d + row.depth;
        band(i, row.d, row.y, d1, row.y, 'concrete', aisle ? '#c9c6bf' : CONC, 0, 1);
        const next = tier[r + 1];
        if (next) band(i, d1, row.y, d1, next.y, 'concrete', CONC_DARK, -1, 0, [0.72, 0.72, 0.95, 0.95]);
        if (aisle) continue;
        // cadeiras: assento e costas (uma faixa contínua; a textura do público separa os lugares)
        const sb = d1 - 0.1; // costas
        const sf = d1 - 0.52; // frente do assento
        band(i, sf, row.y + 0.3, sf, row.y + 0.45, 'paint', seatDark, -1, 0);
        band(i, sf, row.y + 0.45, sb, row.y + 0.45, 'paint', seat, 0, 1);
        band(i, sb, row.y + 0.45, sb, row.y + 0.9, 'paint', seat, -1, 0, [0.85, 0.85, 1, 1]);
        if (tier === P.lower && r < FRONT_ROWS) {
          // filas da frente (a 10 m da pista): pessoas a sério, animadas (crowd.ts), um grupo por bloco
          const a = at(i, sb - 0.32, row.y), c = at(i + 1, sb - 0.32, row.y);
          const len = Math.hypot(c[0] - a[0], c[2] - a[2]);
          const rot = Math.atan2(-(ring[i].nx + ring[(i + 1) % n].nx), -(ring[i].nz + ring[(i + 1) % n].nz));
          for (let sx = 0.25; sx < len; sx += 0.5) {
            if (rnd() > 0.9) continue;
            const f = sx / len;
            const px = a[0] + (c[0] - a[0]) * f, pz = a[2] + (c[2] - a[2]) * f;
            // lugar da câmara "palanque": vazio à volta
            if (camera && Math.hypot(px - camera[0], pz - camera[1]) < 1.6) continue;
            block.push({ pos: [a[0] + (c[0] - a[0]) * f, row.y, a[2] + (c[2] - a[2]) * f], rot: rot + (rnd() - 0.5) * 0.3, pose: 'sit', kid: rnd() < 0.08 });
          }
          continue;
        }
        // o público desta fila: pessoas desenhadas numa faixa
        crowd.row(at(i, sb - 0.22, 0), at(i + 1, sb - 0.22, 0), row.y, r + (tier === P.upper ? 100 : 0), rnd);
      }
    }
    const L = P.lower[P.lower.length - 1];
    const U0 = P.upper[0];
    const UL = P.upper[P.upper.length - 1];
    const dL = L.d + L.depth;
    // --- corredor por trás do anel de baixo, camarotes envidraçados e a testa do anel de cima
    band(i, dL, L.y, dL, L.y + 0.3, 'concrete', CONC_DARK, -1, 0);
    band(i, dL, L.y + 0.3, P.boxD, L.y + 0.3, 'concrete', '#a9a69e', 0, 1);
    band(i, P.boxD, L.y + 0.3, P.boxD, U0.y - 1.3, 'glass', '#46596a', -1, 0);
    band(i, P.boxD, U0.y - 1.3, P.boxD, U0.y, 'concrete', '#e4e2dc', -1, 0);
    band(i, P.boxD, U0.y, U0.d, U0.y, 'concrete', '#d6d3cc', 0, 1);
    // --- parede de trás do anel de cima e o fecho até à cobertura
    const dU = UL.d + UL.depth;
    band(i, dU, UL.y, dU, P.roofBackY - 1.8, 'concrete', CONC_DARK, -1, 0, [0.8, 0.8, 0.6, 0.6]);
    // --- cobertura: por cima (clara), por baixo (aço) e a testa virada para o relvado
    const R = P.roof;
    band(i, R.d0, R.y0, R.d1, R.y1, 'membrane', '#e9e9e6', 0, 1);
    band(i, R.d0, R.y0 - R.t, R.d1, R.y1 - R.t, 'metal', '#a7acb2', 0, -1, [0.55, 0.55, 0.8, 0.8]);
    band(i, R.d0, R.y0 - R.t, R.d0, R.y0, 'paint', '#dcdcda', -1, 0);
    // faixa de projetores por baixo da testa
    band(i, R.d0 + 0.4, R.y0 - R.t - 0.05, R.d0 + 1.3, R.y0 - R.t - 0.05 + 0.03, 'metal', '#5a5f66', 0, -1);
    // --- fachada: base de betão e pele de painéis até à cobertura
    band(i, R.d1, 0, R.d1, 6, 'concrete', '#c7c3ba', 1, 0, [0.7, 0.7, 1, 1]);
    band(i, R.d1, 6, R.d1, R.y1, 'cladding', '#d2d5d8', 1, 0);
  }

  flushBlock();

  // --- nervuras da cobertura (vigas radiais por baixo), a cada ~8 m da testa
  {
    const R = P.roof;
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const a = ring[i], c = ring[(i + 1) % n];
      acc += Math.hypot(c.x - a.x, c.z - a.z) + (a.corner ? 0.9 : 0);
      if (acc < 9) continue;
      acc = 0;
      // viga de altura constante por baixo da cobertura, da testa até à fachada
      const p0 = at(i, R.d0 + 0.6, R.y0 - R.t), p1 = at(i, R.d1, R.y1 - R.t);
      const h = 1.1;
      const len = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
      b.boxR('metal', (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2 - h / 2, (p0[2] + p1[2]) / 2, 0.4, h, Math.hypot(len, p1[1] - p0[1]), -Math.atan2(p1[1] - p0[1], len), Math.atan2(a.nx, a.nz), 0, '#9ea3a9');
      // pilar por fora da fachada até à cobertura
      const [px, , pz] = at(i, R.d1 + 0.7, 0);
      b.box('concrete', px, R.y1 / 2, pz, 1.1, R.y1, 1.1, Math.atan2(a.nx, a.nz), '#cfcbc3');
    }
  }

  // --- os quatro arcos: um por lado, dos cantos (no chão, por fora da fachada) por cima da cobertura
  buildArches(b, st, P, ring);
  g.add(b.build());
  g.add(crowd.build());
  g.add(buildLedBoards(ring));
  for (const o of buildScreens(st, P)) g.add(o);
  return g;
}

// ---------------------------------------------------------------------------
// anel e perfil

interface RingPt {
  x: number;
  z: number;
  /** normal para fora (para as bancadas) */
  nx: number;
  nz: number;
  /** ponto de um canto (os anéis afastados alongam-se aí) */
  corner: boolean;
  /** o troço deste ponto ao seguinte é uma escada (sem cadeiras) */
  aisle: boolean;
}

/**
 * Frente das bancadas, à volta, no sentido de x → z: lados retos com escadas a cada
 * ~14 m e cantos de 5 em 5° com uma escada a meio.
 */
function stadiumRing(st: StadiumDef): RingPt[] {
  const { halfX: hx, halfZ: hz, corner: r } = st;
  const [cx, cz] = st.at;
  const out: RingPt[] = [];
  const AISLE = 1.3;
  const straight = (x0: number, z0: number, x1: number, z1: number, nx: number, nz: number) => {
    const L = Math.hypot(x1 - x0, z1 - z0);
    const nb = Math.max(1, Math.round(L / 15));
    const bl = (L - nb * AISLE) / nb;
    const ts: { t: number; aisle: boolean }[] = [];
    for (let k = 0; k < nb; k++) {
      const s0 = k * (bl + AISLE);
      ts.push({ t: s0, aisle: true });
      const m = Math.max(1, Math.ceil(bl / 6));
      for (let j = 0; j < m; j++) ts.push({ t: s0 + AISLE + (bl * j) / m, aisle: false });
    }
    for (const { t, aisle } of ts) {
      const f = t / L;
      out.push({ x: cx + x0 + (x1 - x0) * f, z: cz + z0 + (z1 - z0) * f, nx, nz, corner: false, aisle });
    }
  };
  const arc = (ox: number, oz: number, a0: number) => {
    const half = Math.PI / 4;
    const da = AISLE / (r + 20);
    const angs: { a: number; aisle: boolean }[] = [];
    const k = 9;
    for (let j = 0; j < k; j++) angs.push({ a: ((half - da / 2) * j) / k, aisle: false });
    angs.push({ a: half - da / 2, aisle: true });
    for (let j = 0; j < k; j++) angs.push({ a: half + da / 2 + ((half - da / 2) * j) / k, aisle: false });
    for (const { a, aisle } of angs) {
      const ang = a0 + a;
      const nx = Math.cos(ang), nz = Math.sin(ang);
      out.push({ x: cx + ox + nx * r, z: cz + oz + nz * r, nx, nz, corner: true, aisle });
    }
  };
  const ix = hx - r, iz = hz - r;
  straight(hx, -iz, hx, iz, 1, 0);
  arc(ix, iz, 0);
  straight(ix, hz, -ix, hz, 0, 1);
  arc(-ix, iz, Math.PI / 2);
  straight(-hx, iz, -hx, -iz, -1, 0);
  arc(-ix, -iz, Math.PI);
  straight(-ix, -hz, ix, -hz, 0, -1);
  arc(ix, -iz, (3 * Math.PI) / 2);
  return out;
}

interface Row {
  /** frente do degrau (m para fora da frente das bancadas) */
  d: number;
  /** chão do degrau */
  y: number;
  depth: number;
}

interface Profile {
  lower: Row[];
  upper: Row[];
  /** parede dos camarotes */
  boxD: number;
  roofBackY: number;
  /** cobertura: testa (d0, y0) e trás (d1, y1), espessura */
  roof: { d0: number; y0: number; d1: number; y1: number; t: number };
}

/**
 * Perfil das bancadas: anel de baixo com 26 filas a começar 1,6 m acima do relvado
 * (declive a crescer para a linha de vista), corredor e camarotes, anel de cima com
 * 32 filas mais inclinadas; cobertura em consola até por cima das primeiras filas.
 */
function profile(): Profile {
  const lower: Row[] = [];
  for (let i = 0; i < 26; i++) lower.push({ d: i * 0.82, y: 1.6 + 0.3 * i + 0.006 * i * i, depth: 0.82 });
  const L = lower[lower.length - 1];
  const boxD = L.d + L.depth + 1.8;
  const upper: Row[] = [];
  const u0 = L.y + 5.2;
  for (let j = 0; j < 32; j++) upper.push({ d: boxD + 0.2 + j * 0.82, y: u0 + 0.46 * j + 0.0035 * j * j, depth: 0.82 });
  const U = upper[upper.length - 1];
  const d1 = U.d + U.depth;
  const y1 = U.y + 6.5;
  return { lower, upper, boxD, roofBackY: y1, roof: { d0: 7, y0: y1 - 2.6, d1, y1, t: 1.8 } };
}

// ---------------------------------------------------------------------------
// público

/** filas da frente do anel de baixo com o público em 3D (crowd.ts) */
const FRONT_ROWS = 2;

/** pessoas numa textura: 4 faixas de 16 m (32 lugares) com 128 px de altura cada */
const STRIP_M = 16;
const STRIP_H = 1.44;
const STRIP_Y0 = 0.32;

class CrowdStrips {
  private p: number[] = [];
  private uv: number[] = [];
  private nrm: number[] = [];
  private acc = new Map<number, number>();

  /** uma fila, do ponto a ao ponto b (chão y), a olhar para o relvado */
  row(a: V3, b: V3, y: number, key: number, rnd: () => number): void {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    let u0 = this.acc.get(key);
    if (u0 === undefined) u0 = rnd() * 4;
    const u1 = u0 + len / STRIP_M;
    this.acc.set(key, u1);
    const v = (key * 7 + 3) % 4;
    const v0 = 1 - (v + 1) / 4, v1 = 1 - v / 4;
    const y0 = y + STRIP_Y0, y1 = y + STRIP_Y0 + STRIP_H;
    // normal para dentro (para o relvado): perpendicular a a→b, lado do centro
    const tx = (b[0] - a[0]) / (len || 1), tz = (b[2] - a[2]) / (len || 1);
    const nx = -tz, nz = tx;
    const quad: [number, number, number, number, number][] = [
      [a[0], y0, a[2], u0, v0],
      [b[0], y0, b[2], u1, v0],
      [b[0], y1, b[2], u1, v1],
      [a[0], y1, a[2], u0, v1],
    ];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [x, yy, z, u, vv] = quad[k];
      this.p.push(x, yy, z);
      this.uv.push(u, vv);
      this.nrm.push(nx, 0.25, nz);
    }
  }

  build(): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    const n = new THREE.Float32BufferAttribute(this.nrm, 3);
    n.normalized = false;
    geo.setAttribute('normal', n);
    geo.normalizeNormals();
    geo.computeBoundingSphere();
    const tex = crowdTexture();
    const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.45, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'publico-estadio';
    mesh.receiveShadow = true;
    return mesh;
  }
}

/**
 * Textura do público: cadeiras vermelhas (opacas até às costas) e, em ~88 % dos
 * lugares, uma pessoa: tronco com a camisola (muito vermelho, algum branco e preto),
 * cabeça e cabelo; umas de pé, outras de braços no ar ou com o cachecol esticado.
 */
function crowdTexture(): THREE.Texture {
  const W = 2048, SH = 128;
  const c = makeCanvas(W, SH * 4);
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(77);
  const pxm = W / STRIP_M; // px por metro (horizontal)
  const pym = SH / STRIP_H; // px por metro (vertical)
  const SHIRTS = ['#c3161c', '#c3161c', '#b0121a', '#d42a2a', '#c3161c', '#f1f1ee', '#e6e4de', '#1c1c1e', '#2a2a2e', '#a8141b', '#253d6b', '#5d6168', '#d8d2c4', '#c3161c', '#8a1016'];
  const SKIN = ['#e7b99a', '#d9a27f', '#c58a66', '#9c6646', '#6e4430', '#f0c8aa'];
  const HAIR = ['#1d1612', '#2e2119', '#4a3323', '#6b4a2e', '#8f8a82', '#c9b27a', '#15110e'];
  for (let s = 0; s < 4; s++) {
    const top = s * SH;
    // y (m acima do chão do degrau) → px
    const Y = (m: number) => top + SH - (m - STRIP_Y0) * pym;
    // costas das cadeiras (opacas) — a faixa inteira por baixo
    ctx.fillStyle = '#9d1217';
    ctx.fillRect(0, Y(0.9), W, Y(STRIP_Y0) - Y(0.9));
    const seats = Math.round(STRIP_M / 0.5);
    for (let k = 0; k < seats; k++) {
      const cxp = (k + 0.5) * 0.5 * pxm;
      // separação entre cadeiras
      ctx.fillStyle = 'rgba(40,6,8,0.55)';
      ctx.fillRect(cxp - 0.25 * pxm, Y(0.9), 2, Y(STRIP_Y0) - Y(0.9));
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(cxp - 0.2 * pxm, Y(0.9), 0.4 * pxm, 3);
    }
    // pessoas, das de trás (pé) às da frente não interessa: todas na mesma fila
    for (let k = 0; k < seats; k++) {
      if (rnd() > 0.88) continue;
      const cxp = ((k + 0.5) * 0.5 + (rnd() - 0.5) * 0.08) * pxm;
      const standing = rnd() < 0.14;
      const lift = standing ? 0.42 : 0;
      const shirt = SHIRTS[Math.floor(rnd() * SHIRTS.length)];
      const skin = SKIN[Math.floor(rnd() * SKIN.length)];
      const hair = HAIR[Math.floor(rnd() * HAIR.length)];
      const wide = (0.36 + rnd() * 0.1) * pxm;
      const t0 = 0.48 + lift, t1 = 1.02 + lift + (rnd() - 0.5) * 0.06;
      // tronco (com ombros arredondados) e sombra de lado
      const gr = ctx.createLinearGradient(0, Y(t1), 0, Y(t0));
      gr.addColorStop(0, shirt);
      gr.addColorStop(1, shade(shirt, 0.55));
      ctx.fillStyle = gr;
      roundRect(ctx, cxp - wide / 2, Y(t1), wide, Y(t0) - Y(t1), wide * 0.28);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(cxp + wide * 0.22, Y(t1) + 4, wide * 0.28, Y(t0) - Y(t1) - 4);
      // pescoço, cabeça, cabelo
      const hr = (0.1 + rnd() * 0.015) * pym;
      const hy = Y(t1 + 0.16);
      ctx.fillStyle = shade(skin, 0.8);
      ctx.fillRect(cxp - hr * 0.35, hy, hr * 0.7, Y(t1) - hy + 2);
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.ellipse(cxp, hy, hr * 0.82 * (pxm / pym), hr, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hair;
      const cap = rnd() < 0.12;
      if (cap) ctx.fillStyle = rnd() < 0.6 ? '#c3161c' : '#f0f0ec';
      ctx.beginPath();
      ctx.ellipse(cxp, hy - hr * (cap ? 0.35 : 0.3), hr * 0.86 * (pxm / pym), hr * (cap ? 0.7 : 0.75), 0, Math.PI, Math.PI * 2);
      ctx.fill();
      // braços no ar (palmas) ou cachecol esticado por cima da cabeça
      const pose = rnd();
      const sx = wide / 2 - 2;
      ctx.lineCap = 'round';
      if (pose < 0.07) {
        const scarf = rnd() < 0.75 ? ['#c3161c', '#f4f4f0'] : ['#f4f4f0', '#1c1c1e'];
        ctx.strokeStyle = skin;
        ctx.lineWidth = 0.08 * pxm;
        for (const s2 of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(cxp + s2 * sx, Y(t1 - 0.06));
          ctx.lineTo(cxp + s2 * 0.3 * pxm, Y(t1 + 0.42));
          ctx.stroke();
        }
        const sw = 0.62 * pxm, shh = 0.11 * pym;
        for (let q = 0; q < 6; q++) {
          ctx.fillStyle = scarf[q % 2];
          ctx.fillRect(cxp - sw / 2 + (sw * q) / 6, Y(t1 + 0.5), sw / 6 + 1, shh);
        }
      } else if (pose < 0.16) {
        ctx.strokeStyle = shirt;
        ctx.lineWidth = 0.09 * pxm;
        for (const s2 of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(cxp + s2 * sx, Y(t1 - 0.06));
          ctx.lineTo(cxp + s2 * (0.16 + rnd() * 0.1) * pxm, Y(t1 + 0.36 + rnd() * 0.1));
          ctx.stroke();
          ctx.fillStyle = skin;
          ctx.beginPath();
          ctx.arc(cxp + s2 * (0.18 + rnd() * 0.06) * pxm, Y(t1 + 0.46), 0.05 * pxm, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  const tex = canvasTexture(c, true);
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function shade(hex: string, k: number): string {
  const c = new THREE.Color(hex).multiplyScalar(k);
  return `#${c.getHexString()}`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
}

// ---------------------------------------------------------------------------
// arcos, painéis LED e ecrãs

/**
 * Quatro arcos de aço tubular, um por cada lado, num plano vertical paralelo ao lado:
 * nascem no chão por fora da fachada, nos cantos, atravessam o anel de cima (por baixo
 * das filas, escondidos) e sobem por cima da cobertura; tirantes verticais seguram a
 * cobertura no meio do vão.
 */
function buildArches(b: FacBuilder, st: StadiumDef, P: Profile, ring: RingPt[]): void {
  void ring;
  const [cx, cz] = st.at;
  const R = P.roof;
  const ix = st.halfX - st.corner, iz = st.halfZ - st.corner;
  const foot = st.corner + R.d1 + 6; // raio do pé do arco, a partir do centro do canto
  const k = Math.SQRT1_2;
  const WHITE = '#eceeee';
  const roofY = (x: number, z: number) => {
    // altura do topo da cobertura em (x, z) (d a partir da frente das bancadas)
    const dx = Math.abs(x - cx) - ix, dz = Math.abs(z - cz) - iz;
    const out = Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0) - st.corner;
    if (out < R.d0 || out > R.d1) return -1;
    return R.y0 + ((out - R.d0) / (R.d1 - R.d0)) * (R.y1 - R.y0);
  };
  for (const side of [0, 1, 2, 3]) {
    // 0: lado z−, 1: lado z+, 2: lado x−, 3: lado x+
    const alongX = side < 2;
    const sgn = side % 2 === 0 ? -1 : 1;
    const half = (alongX ? ix : iz) + foot * k;
    const off = (alongX ? iz : ix) + foot * k;
    const H = alongX ? R.y1 + 34 : R.y1 + 26;
    const pts: THREE.Vector3[] = [];
    const N = 48;
    for (let j = 0; j <= N; j++) {
      const t = -1 + (2 * j) / N;
      const y = H * (1 - t * t);
      const a = t * half;
      pts.push(alongX ? new THREE.Vector3(cx + a, y, cz + sgn * off) : new THREE.Vector3(cx + sgn * off, y, cz + a));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.TubeGeometry(curve, 96, 1.5, 12, false);
    b.geo('paint', tube, [1, 1, 1], new THREE.Matrix4(), WHITE);
    tube.dispose();
    // tubo secundário por baixo, ligado por diagonais (treliça), só na parte acima da cobertura
    const low: THREE.Vector3[] = pts.map((p) => p.clone().setY(p.y - 4.2));
    const curve2 = new THREE.CatmullRomCurve3(low);
    const tube2 = new THREE.TubeGeometry(curve2, 96, 0.7, 8, false);
    b.geo('paint', tube2, [1, 1, 1], new THREE.Matrix4(), WHITE);
    tube2.dispose();
    for (let j = 4; j < N - 4; j++) {
      const p = pts[j], q = low[j + 1];
      if (p.y < R.y1 + 2) continue;
      const mid = p.clone().add(q).multiplyScalar(0.5);
      const dir = q.clone().sub(p);
      const len = dir.length();
      const hl = Math.hypot(dir.x, dir.z);
      b.boxR('paint', mid.x, mid.y, mid.z, 0.35, 0.35, len, -Math.atan2(dir.y, hl), Math.atan2(dir.x, dir.z), 0, WHITE);
      // tirante até à cobertura
      const ry = roofY(p.x, p.z);
      if (ry > 0 && low[j].y - ry > 2 && j % 2 === 0) {
        const h = low[j].y - ry;
        b.cyl('metal', p.x, ry + h / 2, p.z, 0.09, h, '#cfd3d6', 0, 0, 0, 6);
      }
    }
  }
}

/** painéis publicitários LED à frente das bancadas, a toda a volta */
function buildLedBoards(ring: RingPt[]): THREE.Mesh {
  const D = -1.6;
  const H = 0.95;
  const p: number[] = [];
  const uv: number[] = [];
  const nr: number[] = [];
  const n = ring.length;
  let s = 0;
  const M = 48; // metros por volta da textura
  for (let i = 0; i < n; i++) {
    const a = ring[i], c = ring[(i + 1) % n];
    const ax = a.x + a.nx * D, az = a.z + a.nz * D;
    const bx = c.x + c.nx * D, bz = c.z + c.nz * D;
    const len = Math.hypot(bx - ax, bz - az);
    const u0 = s / M, u1 = (s + len) / M;
    s += len;
    const nx = -(a.nx + c.nx) / 2, nz = -(a.nz + c.nz) / 2;
    const q: [number, number, number, number, number][] = [
      [ax, 0.05, az, u0, 0],
      [bx, 0.05, bz, u1, 0],
      [bx, H, bz, u1, 1],
      [ax, H, az, u0, 1],
    ];
    for (const k of [0, 2, 1, 0, 3, 2]) {
      const [x, y, z, u, v] = q[k];
      p.push(x, y, z);
      uv.push(u, v);
      nr.push(nx, 0, nz);
    }
    // costas e topo (cinzento escuro)
    const back: [number, number, number, number, number][] = [
      [ax + a.nx * 0.25, 0.05, az + a.nz * 0.25, 0, 0.02],
      [bx + c.nx * 0.25, 0.05, bz + c.nz * 0.25, 0, 0.02],
      [bx + c.nx * 0.25, H, bz + c.nz * 0.25, 0, 0.02],
      [ax + a.nx * 0.25, H, az + a.nz * 0.25, 0, 0.02],
    ];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z, u, v] = back[k];
      p.push(x, y, z);
      uv.push(u + 0.001, v);
      nr.push(-nx, 0, -nz);
    }
    const top: [number, number, number][] = [
      [ax, H, az],
      [bx, H, bz],
      [bx + c.nx * 0.25, H, bz + c.nz * 0.25],
      [ax + a.nx * 0.25, H, az + a.nz * 0.25],
    ];
    for (const k of [0, 2, 1, 0, 3, 2]) {
      const [x, y, z] = top[k];
      p.push(x, y, z);
      uv.push(0.001, 0.02);
      nr.push(0, 1, 0);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nr, 3));
  geo.computeBoundingSphere();
  const tex = ledTexture();
  const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.85, roughness: 0.35, metalness: 0, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'paineis-led';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

const ADS: [string, string, string][] = [
  ['PNEUS PITÃO', '#f2b705', '#151515'],
  ['VELOX KARTING', '#c8302a', '#ffffff'],
  ['ÓLEOS APEX', '#151515', '#f2b705'],
  ['KART 125', '#ffffff', '#c3161c'],
  ['ENERGIA LUSA', '#0f5fa8', '#ffffff'],
  ['CAFÉ DA PRAÇA', '#2a1a12', '#f0d9b0'],
];

/** 48 m de painéis (6 anúncios de 8 m), a repetir; a coluna da esquerda é o cinzento das costas */
function ledTexture(): THREE.Texture {
  const W = 4096, H = 96;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d')!;
  const per = W / ADS.length;
  ADS.forEach(([t, bg, fg], k) => {
    const x = k * per;
    ctx.fillStyle = bg;
    ctx.fillRect(x, 0, per, H);
    ctx.fillStyle = fg;
    ctx.font = `bold ${Math.round(H * 0.62)}px Arial, Helvetica, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t, x + per / 2, H * 0.54, per * 0.9);
  });
  // grelha de LEDs
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  for (let x = 0; x < W; x += 4) ctx.fillRect(x, 0, 1, H);
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
  // costas (u ≈ 0, v ≈ 0): cinzento escuro
  ctx.fillStyle = '#26282b';
  ctx.fillRect(0, H - 6, 12, 6);
  const tex = canvasTexture(c, true);
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** ecrãs gigantes nos dois topos, pendurados da cobertura */
function buildScreens(st: StadiumDef, P: Profile): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const W = 18, H = 8;
  const c = makeCanvas(1024, 456);
  const ctx = c.getContext('2d')!;
  const gr = ctx.createLinearGradient(0, 0, 0, 456);
  gr.addColorStop(0, '#7a0b10');
  gr.addColorStop(1, '#2a0406');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 1024, 456);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 92px Arial, Helvetica, sans-serif';
  ctx.fillText(st.name, 512, 170, 960);
  ctx.font = 'bold 64px Arial, Helvetica, sans-serif';
  ctx.fillStyle = '#f2b705';
  ctx.fillText('KART 125 · CORRIDA', 512, 300, 960);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  for (let y = 0; y < 456; y += 3) ctx.fillRect(0, y, 1024, 1);
  const tex = canvasTexture(c);
  const face = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 1.1, roughness: 0.4 });
  const frame = new THREE.MeshStandardMaterial({ color: '#2b2e33', roughness: 0.6, metalness: 0.5 });
  const y = P.roof.y0 - P.roof.t - H / 2 - 1.2;
  for (const s of [-1, 1]) {
    const grp = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(W + 0.8, H + 0.8, 1.2), frame);
    box.castShadow = true;
    grp.add(box);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(W, H), face);
    scr.position.z = 0.61;
    grp.add(scr);
    // tirantes até à cobertura
    for (const dx of [-W / 2 + 1, W / 2 - 1]) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.2 + 0.4, 6), frame);
      rod.position.set(dx, H / 2 + 0.4 + 0.8, 0);
      grp.add(rod);
    }
    grp.position.set(st.at[0] + s * (st.halfX + P.roof.d0 + 2), y, st.at[1]);
    grp.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    out.push(grp);
  }
  return out;
}
