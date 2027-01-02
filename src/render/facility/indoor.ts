import * as THREE from 'three';
import type { Track, TrackQuery } from '../../track/track';
import type { EnvPlan } from '../layout';
import { canvasTexture, makeCanvas, mulberry32 } from '../textures';
import { FacBuilder, type V3 } from './builder';
import { buildCrowd, type Spectator } from './crowd';
import { buildProps, type PropSpot } from './props';
import { SignAtlas } from './signs';
import { attachHallInfo, fullHallInfo, lampMaterial } from '../light/hallLight';
import { crossingOccluders, TUNNEL_LAMP_CDM2, tunnelLightSpots } from '../bridge';
import { MAX_OCC } from '../light/hallGI';

/** caixas do cruzamento para a luz indireta (menos = mais leve; bocados de rampa mais compridos) */
const OCC_BUDGET = Math.min(MAX_OCC - 1, 13);

type Hall = NonNullable<EnvPlan['indoor']>;

/**
 * Pavilhão de um kartódromo coberto (TrackDef.venue.indoor): paredes de bloco pintado
 * em baixo e painel sandwich em cima, pilares e asnas de aço a cada 12 m, madres, a
 * cobertura de chapa com três faixas de clarabóias (o sol entra por elas em riscas no
 * chão), luminárias LED penduradas, faixas publicitárias nas paredes, a varanda do bar
 * (com público) a meio da parede norte e uma zona de boxes com karts nos cavaletes.
 *
 * É de noite e o pavilhão está fechado: as clarabóias são placas de policarbonato escuras
 * (lá fora não há luz) e toda a luz vem das luminárias (light/hallLight.ts, que recebe a
 * descrição do que aqui se constrói em `HallInfo`).
 */
export function buildIndoorHall(track: Track, hall: Hall): THREE.Group {
  const g = new THREE.Group();
  g.name = 'pavilhao';
  const [x0, z0, x1, z1] = hall.hall;
  const H = hall.height;
  const b = new FacBuilder(60);
  const signs = new SignAtlas();
  const rnd = mulberry32(2024);
  const STEEL = '#35507a';
  const RIDGE = H + 2.4;
  const UP: V3 = [0, 1, 0];

  // --- paredes: bloco pintado até 2,4 m, painel sandwich até ao beiral; face de fora em painel
  const walls: [number, number, number, number, number, number][] = [
    // x0, z0, x1, z1 da face interior, normal para dentro (nx, nz)
    [x0, z0, x1, z0, 0, 1],
    [x1, z0, x1, z1, -1, 0],
    [x1, z1, x0, z1, 0, -1],
    [x0, z1, x0, z0, 1, 0],
  ];
  const T = 0.3;
  for (const [ax, az, bx, bz, nx, nz] of walls) {
    const len = Math.hypot(bx - ax, bz - az);
    const u: V3 = [(bx - ax) / len, 0, (bz - az) / len];
    const P = (x: number, y: number, z: number): V3 => [x, y, z];
    const inner = (y0: number, y1: number, mat: 'block' | 'cladding' | 'paint', col: string, k: [number, number, number, number] = [1, 1, 1, 1]) =>
      b.face(mat, P(ax, y0, az), P(bx, y0, bz), P(bx, y1, bz), P(ax, y1, az), [nx, 0, nz], col, u, UP, P(ax, 0, az), k);
    inner(0, 2.4, 'block', '#2a2d31', [0.75, 0.75, 1, 1]);
    inner(2.4, 2.75, 'paint', '#c3262a');
    inner(2.75, H, 'cladding', '#d8dbde');
    // face de fora e topo
    const ox = -nx * T, oz = -nz * T;
    b.face('cladding', P(ax + ox, 0, az + oz), P(bx + ox, 0, bz + oz), P(bx + ox, RIDGE, bz + oz), P(ax + ox, RIDGE, az + oz), [-nx, 0, -nz], '#c9ccd0', u, UP, P(ax, 0, az));
    b.face('cladding', P(ax, H, az), P(bx, H, bz), P(bx, RIDGE, bz), P(ax, RIDGE, az), [nx, 0, nz], '#d8dbde', u, UP, P(ax, 0, az));
  }

  // --- pilares nas paredes compridas, asnas de aço a atravessar o vão (em z) e madres
  const bays = Math.round((x1 - x0) / 12);
  const span = z1 - z0;
  const panels = Math.round(span / 4);
  for (let k = 0; k <= bays; k++) {
    const x = x0 + ((x1 - x0) * k) / bays;
    for (const [z, s] of [[z0, 1], [z1, -1]] as const) b.box('paint', x, RIDGE / 2, z + s * 0.25, 0.45, RIDGE, 0.35, 0, STEEL);
    if (k === 0 || k === bays) continue;
    // banzos de baixo e de cima, montantes e diagonais
    b.box('paint', x, H, (z0 + z1) / 2, 0.22, 0.22, span, 0, STEEL);
    b.box('paint', x, RIDGE - 0.15, (z0 + z1) / 2, 0.22, 0.22, span, 0, STEEL);
    const h = RIDGE - 0.15 - H;
    for (let p = 0; p < panels; p++) {
      const za = z0 + (span * p) / panels;
      const zb = z0 + (span * (p + 1)) / panels;
      b.box('paint', x, H + h / 2, za, 0.12, h, 0.12, 0, STEEL);
      const d = Math.hypot(zb - za, h);
      const up = p % 2 === 0;
      b.boxR('paint', x, H + h / 2, (za + zb) / 2, 0.1, 0.1, d, (up ? -1 : 1) * Math.atan2(h, zb - za), 0, 0, STEEL);
    }
  }
  for (let p = 0; p <= panels; p++) {
    const z = z0 + (span * p) / panels;
    b.box('paint', (x0 + x1) / 2, RIDGE - 0.02, z, x1 - x0, 0.16, 0.1, 0, '#8d939b');
  }

  // --- cobertura: chapa (por baixo e por cima), inteira; as três faixas de clarabóias são
  // placas de policarbonato alveolar por baixo da chapa, escuras à noite (brilham só com o
  // reflexo das luminárias)
  const skyW = 3.2;
  const skyZ = [0.25, 0.5, 0.75].map((f) => z0 + span * f);
  {
    const y = RIDGE + 0.08;
    b.face('render', [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, -1, 0], '#e6e7e8', [1, 0, 0], [0, 0, 1], [x0, y, z0]);
    b.face('roofSheet', [x0, y + 0.12, z0], [x1, y + 0.12, z0], [x1, y + 0.12, z1], [x0, y + 0.12, z1], UP, '#9ea3a8', [1, 0, 0], [0, 0, 1], [x0, y, z0]);
    const p: number[] = [];
    for (const z of skyZ) {
      const yy = RIDGE + 0.06;
      const a = z - skyW / 2, c = z + skyW / 2;
      p.push(x0, yy, a, x1, yy, c, x1, yy, a, x0, yy, a, x0, yy, c, x1, yy, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#1a2026', roughness: 0.25, metalness: 0, side: THREE.DoubleSide }));
    m.name = 'claraboias';
    g.add(m);
  }

  // --- luminárias: campânulas LED ("UFO", Ø 0,45 m) numa grelha de ~8 m, penduradas das
  // madres a ~0,8 m abaixo do banzo das asnas; a luz delas é a grelha do shader (hallShader.ts)
  const info = fullHallInfo(hall.hall, H);
  const LAMP_Y = info.lattice.y + 0.02;
  const hallLamps = info.lamps;
  const lamps: THREE.Matrix4[] = [];
  for (const l of hallLamps) {
    // corpo (dissipador) e cabo
    b.cyl('paint', l.x, LAMP_Y + 0.1, l.z, 0.24, 0.18, '#25282c', 0, 0, 0, 12, false);
    b.cyl('metal', l.x, LAMP_Y + 0.2 + (H - LAMP_Y) / 2, l.z, 0.012, H - LAMP_Y, '#9da2a8', 0, 0, 0, 6, false);
    lamps.push(new THREE.Matrix4().makeTranslation(l.x, LAMP_Y, l.z));
  }
  {
    const geo = new THREE.CylinderGeometry(0.22, 0.22, 0.02, 20);
    const mat = lampMaterial();
    const im = new THREE.InstancedMesh(geo, mat, lamps.length);
    lamps.forEach((m, i) => im.setMatrixAt(i, m));
    im.userData.noReflection = true;
    im.name = 'luminarias';
    g.add(im);
  }

  // --- faixas publicitárias nas paredes (por cima do bloco, viradas para dentro)
  const ADS: [string, string, string][] = [
    ['KARTÓDROMO INDOOR', '#c3262a', '#ffffff'],
    ['PNEUS PITÃO', '#f2b705', '#151515'],
    ['VELOX KARTING', '#151515', '#ffffff'],
    ['ÓLEOS APEX', '#1d4f91', '#f2b705'],
    ['ENERGIA LUSA', '#0f5fa8', '#ffffff'],
    ['CAPACETE OBRIGATÓRIO', '#f2b705', '#151515'],
  ];
  let ad = 0;
  for (const [ax, az, bx, bz, nx, nz] of walls) {
    const len = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    for (let s = 14; s < len - 10; s += 24) {
      const [t, bg, fg] = ADS[ad++ % ADS.length];
      const x = ax + ux * s + nx * 0.02, z = az + uz * s + nz * 0.02;
      signs.add(t, { bg, fg }, [x, 5.2, z], [ux, 0, uz], [nx, 0, nz], 14, 2.2);
    }
  }

  // --- varanda do bar a meio da parede norte (a câmara "palanque" fica nela), com público
  const stand = track.def.driverStand;
  const bx0 = -24, bx1 = 24, bz1 = z0 + 7;
  const FLOOR = 2.1;
  b.box('concrete', (bx0 + bx1) / 2, FLOOR - 0.15, (z0 + bz1) / 2, bx1 - bx0, 0.3, bz1 - z0, 0, '#bdb9b0');
  for (let x = bx0 + 1; x <= bx1 - 1; x += 7.6) b.box('paint', x, (FLOOR - 0.3) / 2, bz1 - 0.4, 0.3, FLOOR - 0.3, 0.3, 0, STEEL);
  // guarda de vidro com corrimão
  b.box('glass', (bx0 + bx1) / 2, FLOOR + 0.55, bz1 - 0.05, bx1 - bx0, 1.0, 0.04, 0, '#9fb3bf', undefined, false);
  b.box('metal', (bx0 + bx1) / 2, FLOOR + 1.08, bz1 - 0.05, bx1 - bx0, 0.06, 0.08, 0, '#c8ccd0');
  for (const x of [bx0, bx1]) b.box('glass', x, FLOOR + 0.55, (z0 + bz1) / 2, 0.04, 1.0, bz1 - z0, 0, '#9fb3bf', undefined, false);
  // bar por baixo: fachada envidraçada com caixilho, porta
  const fz = bz1 - 1.6;
  b.box('glass', (bx0 + bx1) / 2, 0.95, fz, bx1 - bx0 - 4, 1.7, 0.06, 0, '#46596a');
  for (let x = bx0 + 2; x <= bx1 - 2; x += 2.5) b.box('metal', x, 0.95, fz + 0.04, 0.06, 1.8, 0.08, 0, '#3a3d42');
  b.box('paint', (bx0 + bx1) / 2, 1.85, fz + 0.03, bx1 - bx0 - 4, 0.1, 0.1, 0, '#3a3d42');
  signs.add('BAR · RECEÇÃO', { bg: '#151515', fg: '#f2b705' }, [0, 6.6, z0 + 0.05], [1, 0, 0], [0, 0, 1], 10, 1.4);
  const crowd: Spectator[] = [];
  for (let x = bx0 + 0.8; x < bx1 - 0.6; x += 0.7 + rnd() * 0.9) {
    if (stand && Math.hypot(x - stand[0], bz1 - 0.6 - stand[1]) < 2) continue;
    if (rnd() < 0.3) continue;
    crowd.push({ pos: [x, FLOOR, bz1 - 0.55 - rnd() * 0.3], rot: (rnd() - 0.5) * 0.5, pose: 'stand', kid: rnd() < 0.1 });
  }
  // umas mesas altas mais atrás
  for (let x = bx0 + 3; x < bx1 - 2; x += 6) crowd.push({ pos: [x + rnd(), FLOOR, z0 + 2.5 + rnd()], rot: rnd() * 6, pose: 'stand' });
  g.add(buildCrowd(crowd, mulberry32(8)));

  // --- boxes: karts nos cavaletes ao longo da parede sul, longe da pista
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const clear = (x: number, z: number, r: number) => Math.abs(track.query(x, z, -1, q).lateral) > track.barrierHalf + 0.8 + r;
  const spots: PropSpot[] = [];
  const TEAM = ['#c8302a', '#1d4f91', '#f2b705', '#1f8a4c', '#e8e8e8', '#e86a1c'];
  for (let x = -60; x <= 60; x += 4.2) {
    const z = z1 - 2.6;
    if (!clear(x, z, 1.6)) continue;
    spots.push({ t: 'kartStand', x, z, rot: Math.PI, color: TEAM[Math.floor(rnd() * TEAM.length)] });
    if (rnd() < 0.5) spots.push({ t: 'tyres', x: x + 1.7, z: z - 0.4, rot: 0 });
    if (rnd() < 0.3) spots.push({ t: 'rollcab', x: x - 1.6, z: z + 0.6, rot: Math.PI, color: '#c8302a' });
  }
  for (let x = -70; x <= 70; x += 35) if (clear(x, z0 + 1, 1)) spots.push({ t: 'extinguisher', x, z: z0 + 0.6, rot: 0 });

  g.add(b.build());
  const s = signs.build();
  if (s) g.add(s);
  g.add(buildProps(spots));
  // o túnel debaixo da ponte: as réguas do teto são a luz lá dentro (as do pavilhão ficam tapadas)
  info.extras = tunnelLightSpots(track, track.disc.track.barrierRadius).map((lamp) => ({ lamp, cdm2: TUNNEL_LAMP_CDM2, range: 7 }));
  // volumes que tapam a luz indireta: a varanda do bar (com o bar por baixo) e o cruzamento
  info.occluders = [
    { x: (bx0 + bx1) / 2, y: FLOOR / 2, z: (z0 + bz1) / 2, hx: (bx1 - bx0) / 2, hy: FLOOR / 2, hz: (bz1 - z0) / 2, rot: 0 },
    ...crossingOccluders(track, track.disc.track.barrierRadius, OCC_BUDGET),
  ];
  attachHallInfo(g, info);
  return g;
}

/**
 * Chão do pavilhão: betão afagado com tinta epóxi cinzenta (manchas, juntas de
 * retração a cada 6 m, borracha dos pneus) e as faixas amarelas de circulação junto
 * às paredes. Brilhante (rugosidade ~0,3, com um mapa: manchas, borracha e juntas mates). Um plano em quadrados de 20 m (profundidade estável com a câmara baixa).
 */
/** rugosidade base do chão do pavilhão (epóxi afagado) */
const FLOOR_ROUGH = 0.3;

export function buildIndoorFloor(hall: Hall): THREE.Mesh {
  const [x0, z0, x1, z1] = hall.hall;
  const M = 2;
  const w = x1 - x0 + 2 * M, d = z1 - z0 + 2 * M;
  const N = 4096;
  const k = N / Math.max(w, d);
  const c = makeCanvas(Math.round(w * k), Math.round(d * k));
  const ctx = c.getContext('2d')!;
  // rugosidade (canal G do roughnessMap), mais pequena: epóxi afagado brilhante (~0,3), com
  // manchas mais baças ou mais polidas, borracha e juntas mates — os reflexos das luminárias
  // no chão ficam partidos como num pavilhão a sério
  const kr = 1024 / Math.max(w, d);
  const rc = makeCanvas(Math.round(w * kr), Math.round(d * kr));
  const rctx = rc.getContext('2d')!;
  const R = (r: number) => Math.round(r * 255);
  rctx.fillStyle = `rgb(0,${R(FLOOR_ROUGH)},0)`;
  rctx.fillRect(0, 0, rc.width, rc.height);
  rctx.setTransform(kr, 0, 0, kr, -(x0 - M) * kr, -(z0 - M) * kr);
  const rnd = mulberry32(99);
  ctx.fillStyle = '#7a7873';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.setTransform(k, 0, 0, k, -(x0 - M) * k, -(z0 - M) * k);
  // manchas (afagamento desigual, humidade): as escuras mais polidas, as claras mais baças
  for (let i = 0; i < 900; i++) {
    const r = 0.6 + rnd() * rnd() * 6;
    const dark = rnd() < 0.5;
    const a = 0.03 + rnd() * 0.05;
    const x = x0 + rnd() * (x1 - x0), z = z0 + rnd() * (z1 - z0), e = r * (0.5 + rnd()), ang = rnd() * 3;
    ctx.fillStyle = `rgba(${dark ? '40,42,45' : '150,152,150'},${a})`;
    ctx.beginPath();
    ctx.ellipse(x, z, r, e, ang, 0, Math.PI * 2);
    ctx.fill();
    rctx.fillStyle = `rgba(0,${dark ? R(0.16) : R(0.55)},0,${Math.min(1, a * 6)})`;
    rctx.beginPath();
    rctx.ellipse(x, z, r, e, ang, 0, Math.PI * 2);
    rctx.fill();
  }
  // borracha: riscas escuras de karts a manobrar (mates)
  ctx.lineCap = 'round';
  rctx.lineCap = 'round';
  for (let i = 0; i < 160; i++) {
    const x = x0 + rnd() * (x1 - x0), z = z0 + rnd() * (z1 - z0);
    const a = rnd() * Math.PI * 2, L = 1 + rnd() * 5;
    const al = 0.05 + rnd() * 0.1;
    const lw = 0.12 + rnd() * 0.08;
    const cx = x + Math.cos(a) * L * 0.5 + (rnd() - 0.5), cz = z + Math.sin(a) * L * 0.5 + (rnd() - 0.5);
    for (const [g, style] of [
      [ctx, `rgba(20,20,22,${al})`],
      [rctx, `rgba(0,${R(0.7)},0,${Math.min(1, al * 5)})`],
    ] as const) {
      g.strokeStyle = style;
      g.lineWidth = lw;
      g.beginPath();
      g.moveTo(x, z);
      g.quadraticCurveTo(cx, cz, x + Math.cos(a) * L, z + Math.sin(a) * L);
      g.stroke();
    }
  }
  // juntas de retração (cortadas: ásperas)
  for (const [g, style, lw] of [
    [ctx, 'rgba(35,36,38,0.55)', 0.02],
    [rctx, `rgb(0,${R(0.85)},0)`, 0.04],
  ] as const) {
    g.strokeStyle = style;
    g.lineWidth = lw;
    for (let x = x0; x <= x1; x += 6) {
      g.beginPath();
      g.moveTo(x, z0);
      g.lineTo(x, z1);
      g.stroke();
    }
    for (let z = z0; z <= z1; z += 6) {
      g.beginPath();
      g.moveTo(x0, z);
      g.lineTo(x1, z);
      g.stroke();
    }
  }
  // faixas de circulação (amarelo) a 1,2 m das paredes (tinta de marcação, acetinada)
  ctx.strokeStyle = 'rgba(226,182,34,0.9)';
  ctx.lineWidth = 0.1;
  ctx.strokeRect(x0 + 1.2, z0 + 1.2, x1 - x0 - 2.4, z1 - z0 - 2.4);
  rctx.strokeStyle = `rgb(0,${R(0.45)},0)`;
  rctx.lineWidth = 0.1;
  rctx.strokeRect(x0 + 1.2, z0 + 1.2, x1 - x0 - 2.4, z1 - z0 - 2.4);
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  const geo = new THREE.PlaneGeometry(w, d, Math.ceil(w / 20), Math.ceil(d / 20));
  geo.rotateX(-Math.PI / 2);
  const rough = canvasTexture(rc, false, false);
  rough.wrapS = rough.wrapT = THREE.ClampToEdgeWrapping;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughnessMap: rough, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set((x0 + x1) / 2, -0.005, (z0 + z1) / 2);
  mesh.receiveShadow = true;
  mesh.name = 'chao-pavilhao';
  return mesh;
}
