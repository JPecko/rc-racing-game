import * as THREE from 'three';
import type { HallDef, Track, TrackQuery } from '../../track/track';
import { hallDoors, hallRotation, hallWorld, type HallDoor } from '../../track/hall';
import { FacBuilder, type V3 } from './builder';
import { SignAtlas } from './signs';
import { buildProps, type PropSpot } from './props';
import { canvasTexture, makeCanvas, mulberry32 } from '../textures';
import { attachHallInfo, lampMaterial, type HallLamp } from '../light/hallLight';

/**
 * Pavilhão por onde só passa parte da pista (TrackVenue.hall), como no Montijo:
 *  - paredes de bloco escuro até 2,4 m, faixa laranja e painel sandwich até ao beiral; por
 *    fora, chapa clara até à platibanda;
 *  - portas abertas onde a pista atravessa as paredes (com a caixa do portão de enrolar
 *    por cima), e a luz do dia a entrar por elas;
 *  - pilares interiores nas linhas das asnas, só onde não tocam na pista;
 *  - cobertura de chapa com faixas de clarabóias e luminárias penduradas;
 *  - chão de betão (ground.ts pinta-o; aqui só o que está por cima).
 *
 * Tudo se constrói no referencial do pavilhão (u ao longo de `dir`, v à direita) e o grupo
 * roda para o mundo. A luz interior (ambiente de sala) é da LightRig, que a mistura com a
 * do céu conforme a câmara está dentro ou fora (`hallInside`).
 */
export function buildPartialHall(track: Track, h: HallDef): THREE.Group {
  const g = new THREE.Group();
  g.name = 'pavilhao-parcial';
  const { w: W, d: D, height: H } = h;
  const RIDGE = H + 1.6;
  const b = new FacBuilder(60);
  const signs = new SignAtlas();
  const rnd = mulberry32(2017);
  const STEEL = '#3c4148';
  const ORANGE = '#e8782a';
  const UP: V3 = [0, 1, 0];
  const DOOR_H = 4.4;
  const doors = hallDoors(h, track);

  // a pista no referencial local, para pôr pilares e luminárias fora dela
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const clearOfTrack = (u: number, v: number, r: number) => {
    const [x, z] = hallWorld(h, u, v);
    track.query(x, z, -1, q);
    return Math.abs(q.lateral) > track.barrierAt(q.index, q.lateral > 0 ? 1 : -1) + 2 * track.disc.track.barrierRadius + r;
  };

  // --- paredes: 0 norte (v = 0), 1 leste (u = W), 2 sul (v = D), 3 oeste (u = 0)
  const walls: { a: [number, number]; c: [number, number]; n: [number, number] }[] = [
    { a: [0, 0], c: [W, 0], n: [0, 1] },
    { a: [W, 0], c: [W, D], n: [-1, 0] },
    { a: [0, D], c: [W, D], n: [0, -1] },
    { a: [0, 0], c: [0, D], n: [1, 0] },
  ];
  const T = 0.3;
  walls.forEach((wl, wi) => {
    const len = Math.hypot(wl.c[0] - wl.a[0], wl.c[1] - wl.a[1]);
    const du = (wl.c[0] - wl.a[0]) / len;
    const dv = (wl.c[1] - wl.a[1]) / len;
    const ax: V3 = [du, 0, dv];
    const at = (t: number, y: number, off = 0): V3 => [wl.a[0] + du * t - wl.n[0] * off, y, wl.a[1] + dv * t - wl.n[1] * off];
    const mine = doors.filter((d: HallDoor) => d.wall === wi).sort((p, r) => p.t0 - r.t0);
    // troços de parede inteira e aberturas
    const cuts: [number, number, boolean][] = [];
    let t = 0;
    for (const d of mine) {
      const t0 = Math.max(0, d.t0), t1 = Math.min(len, d.t1);
      if (t0 > t) cuts.push([t, t0, false]);
      cuts.push([t0, t1, true]);
      t = t1;
    }
    if (t < len) cuts.push([t, len, false]);
    const nIn: V3 = [wl.n[0], 0, wl.n[1]];
    const nOut: V3 = [-wl.n[0], 0, -wl.n[1]];
    const band = (t0: number, t1: number, y0: number, y1: number, mat: 'block' | 'cladding' | 'paint', col: string) =>
      b.face(mat, at(t0, y0), at(t1, y0), at(t1, y1), at(t0, y1), nIn, col, ax, UP, at(0, 0));
    for (const [t0, t1, open] of cuts) {
      const yb = open ? DOOR_H : 0;
      if (!open) {
        band(t0, t1, 0, 2.4, 'block', '#2b2d30');
        band(t0, t1, 2.4, 2.8, 'paint', ORANGE);
      }
      band(t0, t1, Math.max(yb, open ? DOOR_H : 2.8), H, 'cladding', '#d9dcdf');
      band(t0, t1, H, RIDGE, 'cladding', '#d9dcdf');
      // por fora
      b.face('cladding', at(t0, yb, T), at(t1, yb, T), at(t1, RIDGE, T), at(t0, RIDGE, T), nOut, '#cfd2d5', ax, UP, at(0, 0, T));
      if (open) {
        // ombreiras, padieira e a caixa do portão de enrolar (por dentro, em cima)
        for (const tt of [t0, t1]) {
          const s = tt === t0 ? 1 : -1;
          b.face('paint', at(tt, 0, 0), at(tt, 0, T), at(tt, DOOR_H, T), at(tt, DOOR_H, 0), [du * s, 0, dv * s], '#8d939b', nIn, UP, at(tt, 0));
        }
        b.face('paint', at(t0, DOOR_H, 0), at(t1, DOOR_H, 0), at(t1, DOOR_H, T), at(t0, DOOR_H, T), [0, -1, 0], '#8d939b', ax, nIn, at(0, DOOR_H));
        const [mx, , mz] = at((t0 + t1) / 2, 0, -0.35);
        b.box('paint', mx, DOOR_H + 0.35, mz, Math.abs(du) * (t1 - t0) + Math.abs(dv) * 0.5, 0.7, Math.abs(dv) * (t1 - t0) + Math.abs(du) * 0.5, 0, '#5b6068');
        // faixas amarelas e pretas nas ombreiras (aviso de portão)
        for (const tt of [t0 + 0.12, t1 - 0.12]) {
          const [px, , pz] = at(tt, 0, -0.12);
          for (let k = 0; k < 6; k++) b.box('paint', px, 0.15 + k * 0.3, pz, 0.22, 0.3, 0.22, 0, k % 2 ? '#1c1c1c' : '#e2b622');
        }
      }
    }
    // pilares na parede a cada ~12 m
    const bays = Math.round(len / 12);
    for (let k = 0; k <= bays; k++) {
      const tk = (len * k) / bays;
      if (mine.some((d) => tk > d.t0 - 0.4 && tk < d.t1 + 0.4)) continue;
      const [px, , pz] = at(tk, 0, -0.22);
      b.box('paint', px, RIDGE / 2, pz, 0.4, RIDGE, 0.4, 0, STEEL);
    }
  });

  // --- asnas ao longo de u (vão em v) a cada ~12 m, com pilares interiores fora da pista
  const bays = Math.round(W / 12);
  const span = D;
  const panels = Math.round(span / 4);
  for (let k = 1; k < bays; k++) {
    const u = (W * k) / bays;
    b.box('paint', u, H, span / 2, 0.22, 0.22, span, 0, STEEL);
    b.box('paint', u, RIDGE - 0.15, span / 2, 0.22, 0.22, span, 0, STEEL);
    const hh = RIDGE - 0.15 - H;
    for (let p = 0; p < panels; p++) {
      const va = (span * p) / panels;
      const vb = (span * (p + 1)) / panels;
      b.box('paint', u, H + hh / 2, va, 0.1, hh, 0.1, 0, STEEL);
      const dd = Math.hypot(vb - va, hh);
      b.boxR('paint', u, H + hh / 2, (va + vb) / 2, 0.08, 0.08, dd, (p % 2 ? 1 : -1) * Math.atan2(hh, vb - va), 0, 0, STEEL);
    }
    // pilares a cada ~24 m no vão, onde não há pista (o mapa tem-nos entre os troços)
    for (let v = 24; v < span - 6; v += 24) {
      for (const dv of [0, -4, 4, -8, 8]) {
        if (!clearOfTrack(u, v + dv, 0.5)) continue;
        b.box('paint', u, H / 2, v + dv, 0.35, H, 0.35, 0, STEEL);
        // proteção de espuma laranja à volta do pilar (fotos de 2022)
        b.box('paint', u, 0.9, v + dv, 0.8, 1.8, 0.8, 0, ORANGE);
        b.box('paint', u, 1.82, v + dv, 0.82, 0.05, 0.82, 0, '#1c1c1c');
        break;
      }
    }
  }
  for (let p = 0; p <= panels; p++) b.box('paint', W / 2, RIDGE - 0.02, (span * p) / panels, W, 0.14, 0.1, 0, '#8d939b');

  // --- cobertura: chapa inteira; as faixas de clarabóias são placas escuras por baixo dela
  // (o pavilhão é fechado: dentro só há luz artificial e a do dia que entra pelos portões)
  const skyW = 2.6;
  const skyV = [0.22, 0.5, 0.78].map((f) => span * f);
  {
    const y = RIDGE + 0.08;
    b.face('render', [0, y, 0], [W, y, 0], [W, y, span], [0, y, span], [0, -1, 0], '#e4e5e6', [1, 0, 0], [0, 0, 1], [0, y, 0]);
    b.face('roofSheet', [0, y + 0.12, 0], [W, y + 0.12, 0], [W, y + 0.12, span], [0, y + 0.12, span], UP, '#c8cbce', [1, 0, 0], [0, 0, 1], [0, y, 0]);
    const p: number[] = [];
    for (const v of skyV) {
      const yy = RIDGE + 0.06;
      const a = v - skyW / 2, c = v + skyW / 2;
      p.push(0, yy, a, W, yy, c, W, yy, a, 0, yy, a, 0, yy, c, W, yy, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#2a3036', roughness: 0.3, side: THREE.DoubleSide }));
    m.name = 'claraboias';
    g.add(m);
  }

  // --- luminárias (réguas fluorescentes, luz fria) em filas ao longo de u
  const lamps: THREE.Matrix4[] = [];
  const hallLamps: HallLamp[] = [];
  const rotY = hallRotation(h);
  for (let k = 0; k < bays; k++) {
    const u = (W * (k + 0.5)) / bays;
    for (let v = 6; v < span - 3; v += 8) {
      if (skyV.some((sv) => Math.abs(sv - v) < skyW)) continue;
      b.box('paint', u, H - 0.5, v, 1.6, 0.1, 0.35, 0, '#2d3034', undefined, false);
      b.cyl('metal', u, H - 0.22, v, 0.012, 0.45, '#9da2a8', 0, 0, 0, 6, false);
      lamps.push(new THREE.Matrix4().makeTranslation(u, H - 0.56, v));
      const [wx, wz] = hallWorld(h, u, v);
      hallLamps.push({ x: wx, y: H - 0.57, z: wz, sx: 1.5, sz: 0.28, rot: rotY, kind: 'tube' });
    }
  }
  {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 0.02, 0.28), lampMaterial(), lamps.length);
    lamps.forEach((m, i) => im.setMatrixAt(i, m));
    im.name = 'luminarias';
    g.add(im);
  }

  // --- faixas publicitárias por cima do bloco, viradas para dentro (marcas inventadas)
  const ADS: [string, string, string][] = [
    ['KARTÓDROMO MONTIJO', ORANGE, '#151515'],
    ['CAPACETE OBRIGATÓRIO', '#f2b705', '#151515'],
    ['TEJO PNEUS', '#151515', '#ffffff'],
    ['VOLTA RÁPIDA', '#1d4f91', '#ffffff'],
    ['ÓLEOS ESTUÁRIO', '#151515', ORANGE],
  ];
  let ad = 0;
  walls.forEach((wl, wi) => {
    const len = Math.hypot(wl.c[0] - wl.a[0], wl.c[1] - wl.a[1]);
    const du = (wl.c[0] - wl.a[0]) / len, dv = (wl.c[1] - wl.a[1]) / len;
    for (let s = 10; s < len - 8; s += 20) {
      if (doors.some((d) => d.wall === wi && s + 7 > d.t0 && s - 7 < d.t1)) continue;
      const [t, bg, fg] = ADS[ad++ % ADS.length];
      signs.add(t, { bg, fg }, [wl.a[0] + du * s + wl.n[0] * 0.03, 4.6, wl.a[1] + dv * s + wl.n[1] * 0.03], [du, 0, dv], [wl.n[0], 0, wl.n[1]], 12, 1.8);
    }
  });

  // --- boxes: faixa pintada de ciano entre a reta da meta e a parede norte, com karts
  //     parados de frente para a pista (os de aluguer, todos iguais)
  const spots: PropSpot[] = [];
  {
    let u0 = -1;
    const strip = (ua: number, ub: number) => {
      if (ub - ua < 6) return;
      b.face('paint', [ua, 0.012, 1.2], [ub, 0.012, 1.2], [ub, 0.012, 5.4], [ua, 0.012, 5.4], UP, '#3a9fb8', [1, 0, 0], [0, 0, 1], [ua, 0, 1.2], [1, 1, 1, 1], [0, 0, 0, 0], false);
      for (let u = ua + 1.5; u < ub - 1; u += 2.1) {
        const [x, z] = hallWorld(h, u, 3.3);
        spots.push({ t: 'kartStand', x, z, rot: hallRotation(h), color: rnd() < 0.5 ? '#c8302a' : '#1c1c1c' });
      }
    };
    for (let u = 2; u <= W - 2; u += 1) {
      const ok = clearOfTrack(u, 3.3, 1.0) && clearOfTrack(u, 5.4, 0.2);
      if (ok && u0 < 0) u0 = u;
      if ((!ok || u >= W - 2) && u0 >= 0) {
        strip(u0, u - 1);
        u0 = -1;
      }
    }
  }

  // --- faixa leste (sem pista grande): a pista Kids e o bar com varanda no canto nordeste
  {
    let uMin = W;
    for (let u = W - 2; u > W / 2; u -= 0.5) {
      let free = true;
      for (let v = 2; v < D - 2 && free; v += 2) free = clearOfTrack(u, v, 1.5);
      if (!free) break;
      uMin = u;
    }
    if (W - uMin > 16) {
      // pista Kids: um estádio de 4 m de largura pintado no chão, com linhas brancas e pneus
      const cu = (uMin + W) / 2, cv = D * 0.55;
      const ru = (W - uMin) / 2 - 4.5, len = D * 0.55;
      const ring = (r0: number, r1: number, col: string) => {
        const N = 48;
        const pt = (k: number, r: number): V3 => {
          // meia-volta em cima, reta, meia-volta em baixo, reta
          const t = (k / N) * 2 * Math.PI;
          const half = len / 2 - ru;
          const sgn = Math.sin(t) >= 0 ? 1 : -1;
          return [cu + Math.cos(t) * r, 0.012, cv + Math.sin(t) * r + sgn * half];
        };
        for (let k = 0; k < N; k++) b.face('paint', pt(k, r0), pt(k + 1, r0), pt(k + 1, r1), pt(k, r1), UP, col, [1, 0, 0], [0, 0, 1], [cu, 0, cv], [1, 1, 1, 1], [0, 0, 0, 0], false);
      };
      ring(ru - 2, ru + 2, '#3b3d40');
      ring(ru - 2.1, ru - 2, '#d9d9d4');
      ring(ru + 2, ru + 2.1, '#d9d9d4');
      // bar: balcão e varanda por cima (mezanino) no canto nordeste, com guarda de vidro
      const bu0 = uMin + 1, bu1 = W - 0.4, bv1 = 9;
      b.box('concrete', (bu0 + bu1) / 2, 3.0, bv1 / 2, bu1 - bu0, 0.3, bv1, 0, '#bdb9b0');
      for (let u = bu0 + 0.5; u <= bu1; u += 5) b.box('paint', u, 1.45, bv1 - 0.3, 0.3, 2.9, 0.3, 0, STEEL);
      b.box('glass', (bu0 + bu1) / 2, 3.7, bv1, bu1 - bu0, 1.0, 0.04, 0, '#9fb3bf', undefined, false);
      b.box('metal', (bu0 + bu1) / 2, 4.22, bv1, bu1 - bu0, 0.06, 0.08, 0, '#c8ccd0');
      b.box('paint', (bu0 + bu1) / 2, 0.55, bv1 - 2.2, bu1 - bu0 - 4, 1.1, 0.6, 0, '#e8782a');
      b.box('paint', (bu0 + bu1) / 2, 1.12, bv1 - 2.2, bu1 - bu0 - 3.8, 0.05, 0.75, 0, '#1c1c1c');
      signs.add('BAR · RECEÇÃO', { bg: '#151515', fg: ORANGE }, [(bu0 + bu1) / 2, 2.4, bv1 - 0.45], [1, 0, 0], [0, 0, 1], 8, 0.9);
      // pódio de 5 degraus (1 ao meio, 2 e 3 de cada lado, 4 e 5 nas pontas) com o painel por trás
      {
        const pu = (bu0 + bu1) / 2, pv = bv1 + 3.5;
        const steps: [number, number][] = [[4, 0.15], [2, 0.5], [1, 0.75], [3, 0.35], [5, 0.1]];
        steps.forEach(([place, hgt], k) => {
          const u = pu + (k - 2) * 1.25;
          b.box('paint', u, hgt / 2, pv, 1.2, hgt, 1.1, 0, place === 1 ? ORANGE : '#e9e9e6');
          signs.add(String(place), { bg: place === 1 ? ORANGE : '#e9e9e6', fg: '#151515' }, [u, hgt * 0.5, pv + 0.56], [1, 0, 0], [0, 0, 1], 0.5, Math.min(0.4, hgt * 0.8 + 0.08));
        });
        b.box('paint', pu, 1.6, pv - 0.9, 7.2, 3.2, 0.1, 0, '#151515');
        signs.add('KARTÓDROMO MONTIJO', { bg: ORANGE, fg: '#151515' }, [pu, 2.5, pv - 0.84], [1, 0, 0], [0, 0, 1], 6.8, 1.1);
      }
      signs.add('PISTA KIDS', { bg: ORANGE, fg: '#ffffff' }, [W - 0.03, 6.8, cv], [0, 0, 1], [-1, 0, 0], 10, 1.6);
    }
  }

  // --- por fora: faixa grande com o nome na fachada leste (a que dá para a reta de fora) e
  //     na sul, por cima do portão, e uma pala sobre a entrada das boxes
  signs.add('KARTÓDROMO MONTIJO', { bg: '#151515', fg: ORANGE }, [W + T + 0.04, H - 0.6, D * 0.45], [0, 0, -1], [1, 0, 0], 26, 3.2);
  signs.add('KARTÓDROMO MONTIJO', { bg: ORANGE, fg: '#151515' }, [W * 0.3, H - 0.4, D + T + 0.04], [1, 0, 0], [0, 0, 1], 22, 2.6);
  b.box('paint', W * 0.3, 3.4, D + T + 1.5, 14, 0.18, 3, 0, '#2b2d30');
  for (const du of [-6.5, 6.5]) b.box('metal', W * 0.3 + du, 1.7, D + T + 2.8, 0.12, 3.4, 0.12, 0, '#9da2a8');

  g.add(b.build());
  const s = signs.build();
  if (s) g.add(s);
  g.add(doorLight(doors, walls, DOOR_H));
  g.position.set(h.at[0], 0, h.at[1]);
  g.rotation.y = hallRotation(h);
  // os adereços ficam em coordenadas do mundo (escondem-se longe da câmara pela posição)
  const out = new THREE.Group();
  out.name = 'pavilhao-parcial';
  out.add(g);
  if (spots.length) out.add(buildProps(spots));
  const [cx, cz] = hallWorld(h, W / 2, D / 2);
  attachHallInfo(out, {
    kind: 'partial',
    cx,
    cz,
    rot: rotY,
    w: W,
    d: D,
    eaves: H,
    ridge: RIDGE,
    wallBand: 2.4,
    cct: 5800,
    albedo: { floor: 0.16, wallLow: 0.05, wallHigh: 0.6, ceiling: 0.7 },
    lamps: hallLamps,
  });
  return out;
}

/**
 * Luz do dia a entrar pelas portas: um leque claro e suave no chão, por dentro (o
 * ressalto do sol lá fora). Aditivo, sem sombra.
 */
function doorLight(doors: HallDoor[], walls: { a: [number, number]; c: [number, number]; n: [number, number] }[], doorH: number): THREE.Group {
  const g = new THREE.Group();
  const c = makeCanvas(64, 64);
  const ctx = c.getContext('2d')!;
  const gr = ctx.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, 'rgba(255,248,232,0.55)');
  gr.addColorStop(1, 'rgba(255,248,232,0)');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 64, 64);
  const tex = canvasTexture(c);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.35, polygonOffset: true, polygonOffsetFactor: -4 });
  for (const d of doors) {
    const wl = walls[d.wall];
    const len = Math.hypot(wl.c[0] - wl.a[0], wl.c[1] - wl.a[1]);
    const du = (wl.c[0] - wl.a[0]) / len, dv = (wl.c[1] - wl.a[1]) / len;
    const wDoor = d.t1 - d.t0;
    const reach = doorH * 2.2;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(wDoor, reach), mat);
    const tm = (d.t0 + d.t1) / 2;
    m.rotation.order = 'YXZ';
    m.rotation.y = Math.atan2(wl.n[0], wl.n[1]);
    m.rotation.x = -Math.PI / 2;
    m.position.set(wl.a[0] + du * tm + wl.n[0] * (reach / 2), 0.03, wl.a[1] + dv * tm + wl.n[1] * (reach / 2));
    g.add(m);
  }
  return g;
}
