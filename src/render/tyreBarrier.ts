import * as THREE from 'three';
import type { Track } from '../track/track';
import { mulberry32 } from './textures';
import { raceSpeed } from './trackWear';

/**
 * Parede de pneus de um kartódromo, pneu a pneu: pneus de automóvel velhos deitados
 * e empilhados três a três (~0,6 m de altura e de fundo), encostados uns aos outros ao
 * longo da barreira, quase todos pretos e com colunas pintadas de branco e vermelho de
 * ~5 em ~5 m. Nas curvas rápidas, do lado de fora, a parede leva à frente uma tela de
 * borracha (correia transportadora velha, aparafusada aos pneus) para o kart
 * deslizar em vez de se prender nos pneus.
 *
 * Ocupa o mesmo volume que a física usa (Track.barrierAt + 2 · barrierRadius de fundo).
 * Os pneus não projetam sombra cada um: um tubo invisível com o volume da parede
 * projeta-a (muito mais barato no mapa de sombras).
 */

/** pneu de 0,6 m: diâmetro, largura (altura deitado) e raio do furo */
const D = 0.6;
const TW = 0.2;
const HOLE = 0.2;

/** perfil (r, y) do pneu deitado: furo, flanco de cima, ombro e piso */
function tyreGeometry(withTop: boolean): THREE.BufferGeometry {
  const R = D / 2;
  const outer: [number, number][] = [
    [R - 0.005, 0.012],
    [R, 0.045],
    [R, TW - 0.045],
    [R - 0.005, TW - 0.012],
  ];
  const top: [number, number][] = [
    [R - 0.02, TW],
    [R - 0.06, TW + 0.004],
    [HOLE + 0.03, TW + 0.002],
    [HOLE, TW - 0.02],
    [HOLE, 0.03],
  ];
  const pts = (withTop ? [...outer, ...top] : outer).map(([r, y]) => new THREE.Vector2(r, y));
  // o perfil vai de baixo para cima por fora e depois para dentro: a Lathe põe as normais para dentro
  const g = new THREE.LatheGeometry(pts.reverse(), 10);
  g.computeVertexNormals();
  return g;
}

/** riscos do piso, letras do flanco (cinzento gasto) e pó na borracha */
function tyreTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 128, 64);
  // v vai de 0 (furo, em cima) a 1 (base do piso): a lathe percorre os pontos invertidos
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  for (let x = 0; x < 128; x += 6) ctx.fillRect(x, 42, 1, 20);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.fillRect(0, 47, 128, 1.5);
  ctx.fillRect(0, 56, 128, 1.5);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  for (let x = 6; x < 128; x += 20) ctx.fillRect(x, 16, 9, 3);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

interface Column {
  x: number;
  z: number;
  /** índice da amostra da pista mais próxima e distância (m) ao longo da parede */
  i: number;
  s: number;
}

/** pontos ao longo do eixo da parede, a cada `step` m medidos nela (não no eixo da pista) */
function wallColumns(track: Track, sign: 1 | -1, step: number): Column[] {
  const R = track.disc.track.barrierRadius;
  const n = track.count;
  const pts: { x: number; z: number; i: number }[] = [];
  for (let i = 0; i < n; i++) {
    const off = (track.barrierAt(i, sign) + R) * sign;
    pts.push({ x: track.px[i] + track.leftX(i) * off, z: track.pz[i] + track.leftZ(i) * off, i });
  }
  const cols: Column[] = [];
  let carry = 0;
  let s = 0;
  for (let k = 0; k < n; k++) {
    const a = pts[k];
    const b = pts[(k + 1) % n];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    // por dentro de uma curva apertada o eixo da parede pode andar para trás: salta
    if (len < 1e-6) continue;
    let t = carry;
    while (t < len) {
      const f = t / len;
      cols.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, i: a.i, s: s + t });
      t += step;
    }
    carry = t - len;
    s += len;
  }
  return cols;
}

/**
 * troços com tela: nas pistas cobertas, a volta toda; nas outras, por fora das curvas rápidas — a velocidade de corrida acima de 60% da
 * máxima da volta e a curva com raio < 80 m para o outro lado —, alargados ±10 m
 */
function beltMask(track: Track, sign: 1 | -1): Uint8Array {
  const n = track.count;
  // pista coberta: tela em toda a volta, dos dois lados (paredes lisas, o kart desliza nelas)
  if (track.def.venue?.indoor) return new Uint8Array(n).fill(1);
  const ds = track.length / n;
  const { line, v } = raceSpeed(track);
  let vmax = 0;
  for (let i = 0; i < n; i++) vmax = Math.max(vmax, v[i]);
  const w = Math.max(1, Math.round(5 / ds));
  const mask = new Uint8Array(n);
  const raw = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = -w; j <= w; j++) c += line.curvature[(i + j + n) % n];
    c /= 2 * w + 1;
    // curva à esquerda (c > 0): a parede de fora é a da direita (sign −1)
    if (-c * sign > 1 / 80 && v[i] > 0.6 * vmax) raw[i] = 1;
  }
  const grow = Math.round(10 / ds);
  for (let i = 0; i < n; i++) {
    if (!raw[i]) continue;
    for (let j = -grow; j <= grow; j++) mask[(i + j + n) % n] = 1;
  }
  return mask;
}

export function buildTyreWall(track: Track, sign: 1 | -1, shadowGeo: THREE.BufferGeometry): THREE.Group {
  const g = new THREE.Group();
  g.name = sign > 0 ? 'tyre-wall-left' : 'tyre-wall-right';
  const rnd = mulberry32(sign > 0 ? 71 : 73);
  // encostados: um pouco menos que o diâmetro (os pneus deformam-se e ficam apertados)
  const cols = wallColumns(track, sign, D * 0.97);
  const LEVELS = 3;
  const tex = tyreTexture();
  // borracha velha ao sol: albedo ~0,035, mate; a tinta (branco ~0,7, vermelho) um pouco menos rugosa
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, side: THREE.DoubleSide });
  const lower = new THREE.InstancedMesh(tyreGeometry(false), mat, cols.length * (LEVELS - 1));
  const upper = new THREE.InstancedMesh(tyreGeometry(true), mat, cols.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  const black = new THREE.Color('#2d2d2e');
  const white = new THREE.Color('#d2d1cb');
  const red = new THREE.Color('#b22b25');
  const dust = new THREE.Color('#6d6252');
  let li = 0;
  cols.forEach((c, k) => {
    // colunas pintadas: 6 pretas, uma branca, uma vermelha (como a textura antiga, ~4,8 m)
    const p = k % 8;
    const base = p === 6 ? white : p === 7 ? red : black;
    const y0 = track.py[c.i];
    let y = y0;
    for (let lv = 0; lv < LEVELS; lv++) {
      const h = TW * (0.92 + rnd() * 0.16);
      const jx = (rnd() - 0.5) * 0.03;
      const jz = (rnd() - 0.5) * 0.03;
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      m.compose(new THREE.Vector3(c.x + jx, y, c.z + jz), q, new THREE.Vector3(1 + (rnd() - 0.5) * 0.05, h / TW, 1 + (rnd() - 0.5) * 0.05));
      // tinta gasta e pó agarrado em baixo; borracha com tons ligeiramente diferentes
      col.copy(base).multiplyScalar(0.85 + rnd() * 0.25);
      if (base !== black) col.lerp(black, rnd() * 0.25);
      if (lv === 0) col.lerp(dust, 0.2 + rnd() * 0.15);
      if (lv < LEVELS - 1) {
        lower.setMatrixAt(li, m);
        lower.setColorAt(li++, col);
      } else {
        upper.setMatrixAt(k, m);
        upper.setColorAt(k, col);
      }
      y += h;
    }
  });
  for (const im of [lower, upper]) {
    im.castShadow = false;
    im.receiveShadow = true;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    g.add(im);
  }

  // sombra: o tubo com o volume da parede, invisível
  const shadow = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
  shadow.castShadow = true;
  shadow.receiveShadow = false;
  g.add(shadow);

  const belt = buildBelt(track, sign);
  if (belt) g.add(belt);
  return g;
}

/**
 * Tela de borracha à frente dos pneus nos troços de `beltMask`: uma fita vertical encostada à
 * face da parede do lado da pista (onde a física põe a barreira), dos 3 aos 58 cm, com as
 * emendas das correias e duas filas de parafusos.
 */
function buildBelt(track: Track, sign: 1 | -1): THREE.Mesh | null {
  const mask = beltMask(track, sign);
  const n = track.count;
  if (!mask.some((v) => v)) return null;
  // volta inteira com tela: fecha o anel no ponto de partida
  const all = mask.every((v) => v);
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const Y0 = 0.03;
  const Y1 = 0.58;
  // começa onde a máscara passa de 0 a 1 (se toda a volta tiver tela, em 0)
  let start = 0;
  for (let i = 0; i < n; i++) if (mask[i] && !mask[(i - 1 + n) % n]) { start = i; break; }
  let run = -1;
  let s = 0;
  let px = 0;
  let pz = 0;
  for (let k = 0; k <= n; k++) {
    const i = (start + k) % n;
    if (!mask[i] || (k === n && !all)) {
      run = -1;
      continue;
    }
    // ligeiramente à frente da face dos pneus (a tela fica por cima deles)
    const off = (track.barrierAt(i, sign) + 0.012) * sign;
    const x = track.px[i] + track.leftX(i) * off;
    const z = track.pz[i] + track.leftZ(i) * off;
    const y = track.py[i];
    if (run < 0) s = 0;
    else s += Math.hypot(x - px, z - pz);
    px = x;
    pz = z;
    const v = pos.length / 3;
    pos.push(x, y + Y0, z, x, y + Y1, z);
    uv.push(s, 0, s, 1);
    // normal para a pista
    const nx = -track.leftX(i) * sign;
    const nz = -track.leftZ(i) * sign;
    nrm.push(nx, 0, nz, nx, 0, nz);
    if (run >= 0) {
      if (sign > 0) idx.push(v - 2, v, v - 1, v - 1, v, v + 1);
      else idx.push(v - 2, v - 1, v, v - 1, v + 1, v);
    }
    run = v;
  }
  if (idx.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setIndex(idx);

  // textura: 2,4 m de correia por repetição (u em metros), emenda, parafusos, riscos de pneus
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#262626';
  ctx.fillRect(0, 0, 512, 64);
  const r = mulberry32(5);
  for (let k = 0; k < 220; k++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '90,90,90'},${0.08 + r() * 0.12})`;
    ctx.fillRect(r() * 512, r() * 64, 10 + r() * 60, 1 + r() * 2);
  }
  // marcas claras de raspões (pneus de kart e carenagens) a meia altura
  for (let k = 0; k < 40; k++) {
    ctx.fillStyle = `rgba(150,140,130,${0.06 + r() * 0.1})`;
    ctx.fillRect(r() * 512, 18 + r() * 30, 20 + r() * 80, 1 + r() * 2);
  }
  // emenda (sobreposição) e parafusos com anilha
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(0, 0, 4, 64);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(4, 0, 2, 64);
  for (let x = 16; x < 512; x += 64) {
    for (const y of [12, 52]) {
      ctx.fillStyle = '#5b5a57';
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2c2b29';
      ctx.beginPath();
      ctx.arc(x, y, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.repeat.set(1 / 2.4, 1);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'tyre-wall-belt';
  return mesh;
}
