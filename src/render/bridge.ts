import * as THREE from 'three';
import { type Crossing, type Track, type TrackQuery } from '../track/track';
import { canvasTexture, makeCanvas, mulberry32 } from './textures';
import { emitterMaterial, type HallLamp } from './light/hallLight';
import type { HallOccluder } from './light/hallGI';
import { FX } from './fx/settings';

/**
 * Cruzamento em dois níveis (figura de 8): a ponte do troço de cima (tabuleiro
 * por baixo do piso, rampas, guardas e pilares) e o túnel do troço de baixo
 * (paredes, teto, emboques, escuro lá dentro e luzes no teto).
 *
 * O piso de cima é a mesma fita do piso da pista (trackMesh, já à altura certa);
 * aqui só se constrói a estrutura. Tudo junto por material, para poucas
 * chamadas de desenho: betão, interior escuro do túnel, guardas metálicas,
 * sombra do túnel no piso e luzes.
 */

/** medidas da estrutura, por disciplina (RC à escala 1/10; kart: piso de cima de um pavilhão) */
interface BridgeDims {
  /** espessura do tabuleiro da ponte (m), por baixo do piso */
  deck: number;
  /** espessura das paredes do túnel e do teto (m) */
  wall: number;
  roof: number;
  /** altura das guardas da ponte acima do piso; secção das travessas e dos postes */
  railH: number;
  railW: number;
  railT: number;
  post: number;
  postStep: number;
  /** o bordo do tabuleiro sai isto para lá das barreiras */
  curb: number;
  /** guardas só acima desta altura */
  railFrom: number;
  /** pilares: espaçamento, meia secção e altura mínima */
  pillarStep: number;
  pillar: number;
  pillarFrom: number;
  /** rampa maciça (ilhargas até ao chão, sem pilares), fora do túnel */
  solid: boolean;
  /** luzes do túnel: espaçamento e meias medidas */
  lightStep: number;
  lightT: number;
  lightW: number;
  /** testa dos emboques: quanto sai e quanto alarga */
  portalOut: number;
  portalWide: number;
  /** o escuro do túnel esbate-se nesta distância para fora dos emboques */
  shadeFade: number;
}

const DIMS: Record<'rc' | 'kart', BridgeDims> = {
  rc: {
    deck: 0.1, wall: 0.15, roof: 0.08, railH: 0.24, railW: 0.018, railT: 0.014, post: 0.025, postStep: 1.2, curb: 0.12, railFrom: 0.12,
    pillarStep: 2.4, pillar: 0.07, pillarFrom: 0.12, solid: false, lightStep: 1.5, lightT: 0.12, lightW: 0.03, portalOut: 0.06, portalWide: 0.2, shadeFade: 1.6,
  },
  kart: {
    deck: 0.7, wall: 0.4, roof: 0.6, railH: 1.1, railW: 0.06, railT: 0.05, post: 0.05, postStep: 2.4, curb: 0.35, railFrom: 0.4,
    pillarStep: 7.5, pillar: 0.3, pillarFrom: 1, solid: true, lightStep: 3.5, lightT: 0.6, lightW: 0.12, portalOut: 0.15, portalWide: 0.5, shadeFade: 4,
  },
};
let D: BridgeDims = DIMS.rc;

export function buildCrossings(track: Track, barrierR: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'cruzamentos';
  const concrete = new Builder();
  const dark = new Builder();
  const metal = new Builder();
  const lights = new Builder();
  const shade: THREE.Mesh[] = [];
  D = DIMS[track.disc.id === 'kart' ? 'kart' : 'rc'];
  for (const c of track.crossings) {
    buildDeck(track, c, barrierR, concrete, metal);
    buildTunnel(track, c, barrierR, concrete, dark, lights);
    shade.push(tunnelShade(track, c, barrierR));
  }

  const concreteMat = new THREE.MeshStandardMaterial({ map: concreteTexture(), vertexColors: true, roughness: 0.92 });
  const m1 = concrete.mesh(concreteMat);
  m1.castShadow = m1.receiveShadow = true;
  // interior do túnel: escuro (a luz do céu quase não entra), sem projetar sombras.
  // Sem emissivo (dava sombras artificialmente claras); a pouca abertura para o céu
  // é uma visibilidade do céu no material (~30 %) — o `envMapIntensity` não serve:
  // sem envMap próprio o three.js usa sempre o scene.environmentIntensity
  const darkMat = new THREE.MeshStandardMaterial({ color: '#6a6760', roughness: 0.95 });
  darkMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      // num pavilhão com a GI (light/hallGI.ts) o escuro já vem do teto e das paredes do túnel
      '#include <lights_fragment_end>\n\tfloat tnK = hlInfo[ 0 ].y > 0.5 && hlInfo[ 6 ].y > 0.5 ? 1.0 : 0.3;\n\treflectedLight.indirectDiffuse *= tnK;\n\treflectedLight.indirectSpecular *= tnK;',
    );
  };
  darkMat.customProgramCacheKey = () => 'tunnel-interior';
  const m2 = dark.mesh(darkMat);
  m2.receiveShadow = true;
  // guardas de aço galvanizado: metal (F0 do zinco ~0,6), baço
  const m3 = metal.mesh(new THREE.MeshStandardMaterial({ color: '#bfc2c4', roughness: 0.5, metalness: 1 }));
  m3.castShadow = true;
  // réguas LED com luminância física (num pavilhão iluminam o túnel: light/hallShader.ts)
  const m4 = lights.mesh(emitterMaterial('#fff1c8', TUNNEL_LAMP_CDM2));
  // num pavilhão com sombras das luminárias o túnel já fica escuro de verdade (sem a faixa pintada)
  const realShade = FX.csm && !!track.def.venue?.indoor;
  g.add(m1, m2, m3, m4, ...(realShade ? [] : shade));
  return g;
}

/** luminância das réguas do teto do túnel (cd/m²) */
export const TUNNEL_LAMP_CDM2 = 12000;

/**
 * As réguas do teto dos túneis (as mesmas de `buildTunnel`) como luminárias — num pavilhão
 * são a luz do túnel (a ponte tapa as do pavilhão). Puro.
 */
export function tunnelLightSpots(track: Track, barrierR: number): HallLamp[] {
  void barrierR;
  const d = DIMS[track.disc.id === 'kart' ? 'kart' : 'rc'];
  const n = track.count;
  const out: HallLamp[] = [];
  for (const c of track.crossings) {
    const path: number[] = [];
    for (let i = c.tunnelFrom; i !== c.tunnelTo; i = (i + 1) % n) path.push(i);
    const roofBottom = c.upperY - 0.03 - d.roof;
    const step = Math.max(1, Math.round(d.lightStep / (track.length / n)));
    for (let k = Math.floor(step / 2); k < path.length; k += step) {
      const i = path[k];
      out.push({ x: track.px[i], y: roofBottom - d.lightW * 0.2, z: track.pz[i], sx: 2 * d.lightT, sz: 2 * d.lightW, rot: Math.atan2(-track.tz[i], track.tx[i]), kind: 'tube' });
    }
  }
  return out;
}

/** a amostra i do tabuleiro (meia largura W) fica por cima do túnel? */
function overTunnel(track: Track, c: Crossing, barrierR: number, W: number, d: BridgeDims): (i: number) => boolean {
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const tunnelOuter = track.halfWidth + 2 * barrierR + 0.03 + d.wall;
  return (i: number) => {
    for (const s of [1, -1, 0]) {
      const x = track.px[i] + track.leftX(i) * W * s;
      const z = track.pz[i] + track.leftZ(i) * W * s;
      track.query(x, z, c.lower, q);
      if (Math.abs(q.lateral) < tunnelOuter + 0.35 && Math.abs(track.signedAlong(q.index, c.lower)) < track.disc.track.tunnelLength / 2 + 0.5) return true;
    }
    return false;
  };
}

/**
 * Os volumes dos cruzamentos que tapam a luz indireta de um pavilhão (light/hallGI.ts): o
 * teto e as paredes do túnel e as rampas maciças, aos bocados (caixas rodadas ao longo da
 * pista, com o topo à altura mais baixa do bocado para o piso de cima não ficar dentro).
 * `max` caixas ao todo. Puro.
 */
export function crossingOccluders(track: Track, barrierR: number, max: number): HallOccluder[] {
  const d = DIMS[track.disc.id === 'kart' ? 'kart' : 'rc'];
  const n = track.count;
  const out: HallOccluder[] = [];
  const W = d.solid ? track.halfWidth + 2 * barrierR + d.curb : track.halfWidth + barrierR + d.curb;
  const Wi = track.halfWidth + 2 * barrierR + 0.03;
  const half = track.disc.track.tunnelLength / 2;
  const ramps: number[][] = [];
  for (const c of track.crossings) {
    // túnel: teto e duas paredes, ao longo da tangente no cruzamento
    const i = c.lower;
    const rot = Math.atan2(-track.tz[i], track.tx[i]);
    const lx = track.leftX(i), lz = track.leftZ(i);
    const roofTop = c.upperY - 0.03;
    const roofBottom = roofTop - d.roof;
    const y0 = c.lowerY;
    // eixo x local = tangente; z local = (sen rot, cos rot) = ± a esquerda
    out.push({ x: track.px[i], y: (roofTop + roofBottom) / 2, z: track.pz[i], hx: half, hy: (roofTop - roofBottom) / 2, hz: Wi + d.wall, rot });
    for (const s of [1, -1]) {
      const o = (Wi + d.wall / 2) * s;
      out.push({ x: track.px[i] + lx * o, y: (y0 + roofBottom) / 2, z: track.pz[i] + lz * o, hx: half, hy: (roofBottom - y0) / 2, hz: d.wall / 2, rot });
    }
    // rampas (maciças até ao chão; as de RC são um tabuleiro fino e não contam)
    if (!d.solid) continue;
    const over = overTunnel(track, c, barrierR, W, d);
    let run: number[] = [];
    for (let k = c.deckFrom; ; k = (k + 1) % n) {
      const ok = track.py[k] > 0.35 && !over(k);
      if (ok) run.push(k);
      if ((!ok || k === c.deckTo) && run.length > 1) {
        ramps.push(run);
        run = [];
      } else if (!ok) run = [];
      if (k === c.deckTo) break;
    }
  }
  // o que sobra do orçamento vai para as rampas, aos bocados de comprimento igual
  const total = ramps.reduce((a, r) => a + r.length, 0);
  const room = Math.max(0, max - out.length);
  if (!total || !room) return out.slice(0, max);
  const per = Math.max(2, Math.ceil(total / Math.max(1, room - ramps.length)));
  for (const r of ramps) {
    for (let a = 0; a < r.length - 1 && out.length < max; a += per) {
      const b = Math.min(r.length - 1, a + per);
      const ia = r[a], ib = r[b];
      const dx = track.px[ib] - track.px[ia], dz = track.pz[ib] - track.pz[ia];
      let top = Infinity;
      for (let k = a; k <= b; k++) top = Math.min(top, track.py[r[k]] - 0.05);
      out.push({
        x: (track.px[ia] + track.px[ib]) / 2,
        y: top / 2,
        z: (track.pz[ia] + track.pz[ib]) / 2,
        hx: -(Math.hypot(dx, dz) / 2 + 0.05), // topos encostados ao bocado seguinte: não contam
        hy: top / 2,
        hz: W,
        rot: Math.atan2(-dz, dx),
      });
    }
  }
  return out.slice(0, max);
}

/* ------------------------------------------------------------------ ponte */

/** tabuleiro (ilhargas, fundo e bordo por fora das barreiras), guardas e pilares do troço elevado */
function buildDeck(track: Track, c: Crossing, barrierR: number, concrete: Builder, metal: Builder): void {
  const n = track.count;
  const inner = track.halfWidth + barrierR; // onde acaba a fita do piso
  // bordo exterior do tabuleiro (kart: para lá da parede de pneus inteira)
  const W = D.solid ? track.halfWidth + 2 * barrierR + D.curb : inner + D.curb;
  const path: number[] = [];
  for (let i = c.deckFrom; i !== c.deckTo; i = (i + 1) % n) path.push(i);
  path.push(c.deckTo);
  const top = (i: number) => track.py[i] + 0.002;
  const bottom = (i: number) => Math.max(-0.005, track.py[i] - D.deck);
  // por cima do troço de baixo (túnel): aí a rampa maciça não desce até ao chão
  const overTunnelAt = overTunnel(track, c, barrierR, W, D);
  const tone = { side: 0.86, bottom: 0.62, curb: 1.02 };
  for (const s of [1, -1] as const) {
    // bordo (por fora da fita, por baixo das guardas)
    concrete.extrude(track, path, (i) => [inner * s, top(i)], (i) => [W * s, top(i)], [0, 1], tone.curb);
    // ilharga exterior (rampa maciça: até ao chão, menos por cima do túnel)
    concrete.extrude(track, path, (i) => [W * s, top(i)], (i) => [W * s, D.solid && !overTunnelAt(i) ? -0.005 : bottom(i)], [s, 0], tone.side);
  }
  // fundo do tabuleiro (só se vê onde fica acima do chão; na rampa maciça só por cima do túnel)
  const under = D.solid ? path.filter((i) => overTunnelAt(i)) : path;
  if (under.length > 1) concrete.extrude(track, under, (i) => [W, bottom(i)], (i) => [-W, bottom(i)], [0, -1], tone.bottom);

  // guardas: postes e duas travessas, só onde a ponte já vai alta
  const railLat = W - D.post * 1.6;
  const high = path.filter((i) => track.py[i] > D.railFrom);
  const step = Math.max(1, Math.round(D.postStep / (track.length / n)));
  for (const s of [1, -1] as const) {
    for (const h of [D.railH, D.railH * 0.55]) {
      const a = (i: number) => track.py[i] + h;
      metal.tube(track, high, (i) => [railLat * s, a(i)], D.railW, D.railT);
    }
    for (let k = 0; k < high.length; k += step) {
      const i = high[k];
      metal.box(track, i, railLat * s, track.py[i] + D.railH / 2, D.post, D.railH / 2, D.post);
    }
    const last = high[high.length - 1];
    if (last != null) metal.box(track, last, railLat * s, track.py[last] + D.railH / 2, D.post, D.railH / 2, D.post);
  }

  // pilares (aos pares, com travessa) onde o tabuleiro vai alto e não está por cima do túnel
  if (D.solid) return;
  const pstep = Math.max(1, Math.round(D.pillarStep / (track.length / n)));
  for (let k = pstep; k < path.length - 1; k += pstep) {
    const i = path[k];
    const b = bottom(i);
    if (b < D.pillarFrom) continue;
    if (overTunnelAt(i)) continue;
    for (const s of [1, -1]) concrete.box(track, i, (W - 0.1) * s, b / 2, D.pillar, b / 2, D.pillar, 0.8);
    concrete.box(track, i, 0, b - 0.025, D.pillar * 0.85, 0.025, W - 0.03, 0.7);
  }
}

/* ------------------------------------------------------------------ túnel */

function buildTunnel(track: Track, c: Crossing, barrierR: number, concrete: Builder, dark: Builder, lights: Builder): void {
  const n = track.count;
  const path: number[] = [];
  for (let i = c.tunnelFrom; i !== c.tunnelTo; i = (i + 1) % n) path.push(i);
  const y0 = c.lowerY - 0.005;
  const roofTop = c.upperY - 0.03;
  const roofBottom = roofTop - D.roof;
  const Wi = track.halfWidth + 2 * barrierR + 0.03; // face interior das paredes
  const Wo = Wi + D.wall;
  for (const s of [1, -1] as const) {
    // paredes: face interior escura, exterior de betão
    dark.extrude(track, path, (_i) => [Wi * s, roofBottom], (_i) => [Wi * s, y0], [-s, 0]);
    concrete.extrude(track, path, (_i) => [Wo * s, y0], (_i) => [Wo * s, roofTop], [s, 0], 0.88);
  }
  // teto: por baixo escuro, por cima betão
  dark.extrude(track, path, (_i) => [-Wi, roofBottom], (_i) => [Wi, roofBottom], [0, -1]);
  concrete.extrude(track, path, (_i) => [Wo, roofTop], (_i) => [-Wo, roofTop], [0, 1], 0.95);

  // emboques: testa com pilares e lintel um pouco salientes, nas duas pontas
  const ends = [path[0], path[path.length - 1]];
  ends.forEach((i, e) => {
    const dir = e === 0 ? -1 : 1; // para fora do túnel, ao longo da tangente
    const o = D.portalOut;
    const t = o * dir; // a testa sai um pouco do túnel
    const pierW = (Wo + D.portalWide - Wi) / 2;
    for (const s of [1, -1]) concrete.box(track, i, (Wi + pierW) * s, (roofTop + o + y0) / 2, o, (roofTop + o - y0) / 2, pierW, 1.0, t);
    concrete.box(track, i, 0, (roofTop + o + roofBottom) / 2, o, (roofTop + o - roofBottom) / 2, Wo + D.portalWide, 1.0, t);
  });

  // luzes no teto
  const step = Math.max(1, Math.round(D.lightStep / (track.length / n)));
  for (let k = Math.floor(step / 2); k < path.length; k += step) {
    lights.box(track, path[k], 0, roofBottom - D.lightW * 0.2, D.lightT, D.lightW * 0.2, D.lightW);
  }
}

/**
 * Escuro do túnel no piso (a sombra do sol só existe perto do carro): faixa
 * negra translúcida, mais escura no meio e a esbater-se para fora dos emboques.
 */
function tunnelShade(track: Track, c: Crossing, barrierR: number): THREE.Mesh {
  const n = track.count;
  const spacing = track.length / n;
  const half = track.disc.track.tunnelLength / 2;
  const fade = D.shadeFade;
  const reach = Math.round((half + fade) / spacing);
  const hw = track.halfWidth + barrierR * 2;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let k = -reach; k <= reach; k++) {
    const i = (c.lower + k + n) % n;
    const s = Math.abs(k * spacing);
    // escuro lá dentro, mais ainda a meio; nada a 1,6 m dos emboques
    const a = s < half ? 0.5 + 0.2 * (1 - s / half) : 0.5 * (1 - smoothstep(half, half + fade, s));
    for (const side of [1, -1]) {
      pos.push(track.px[i] + track.leftX(i) * hw * side, track.py[i] + 0.005, track.pz[i] + track.leftZ(i) * hw * side);
      col.push(0, 0, 0, a);
    }
    const v = (k + reach) * 2;
    if (k > -reach) idx.push(v - 2, v - 1, v, v - 1, v + 1, v);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 1;
  return mesh;
}

/* ------------------------------------------------------------- utilitários */

/** textura de betão (manchas e juntas de cofragem), em espaço de UV ≈ metros */
function concreteTexture(): THREE.Texture {
  const N = 128;
  const cv = makeCanvas(N, N);
  const ctx = cv.getContext('2d')!;
  const rnd = mulberry32(17);
  const img = ctx.createImageData(N, N);
  for (let p = 0; p < N * N; p++) {
    const v = 168 + (rnd() - 0.5) * 22;
    img.data[p * 4] = v;
    img.data[p * 4 + 1] = v * 0.98;
    img.data[p * 4 + 2] = v * 0.93;
    img.data[p * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // manchas
  for (let k = 0; k < 40; k++) {
    ctx.fillStyle = `rgba(${rnd() < 0.5 ? '90,85,78' : '220,215,205'},${0.04 + rnd() * 0.06})`;
    ctx.beginPath();
    ctx.arc(rnd() * N, rnd() * N, 4 + rnd() * 18, 0, Math.PI * 2);
    ctx.fill();
  }
  // juntas da cofragem
  ctx.fillStyle = 'rgba(60,58,54,0.35)';
  ctx.fillRect(0, 0, N, 1);
  ctx.fillRect(0, 0, 1, N);
  const tex = canvasTexture(cv, true);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Juntador de geometria: quads com normal plana, cor por vértice (tom) e UV
 * em metros (para a textura de betão). Uma malha por material no fim.
 */
class Builder {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly e1 = new THREE.Vector3();
  private readonly e2 = new THREE.Vector3();

  /** quad a-b-c-d; a normal aponta para o lado de `out` (troca a ordem se for preciso) */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, out: THREE.Vector3, tone = 1, u0 = 0, u1 = 1, v0 = 0, v1 = 1): void {
    this.e1.subVectors(b, a);
    this.e2.subVectors(d, a);
    const nn = this.n.crossVectors(this.e1, this.e2);
    if (nn.lengthSq() < 1e-14) {
      // degenerado (ex.: rampa a chegar ao chão): tenta pela outra diagonal
      this.e1.subVectors(c, b);
      this.e2.subVectors(a, b);
      nn.crossVectors(this.e1, this.e2);
      if (nn.lengthSq() < 1e-14) return;
    }
    nn.normalize();
    let verts = [a, b, c, d];
    let uvs = [u0, v0, u1, v0, u1, v1, u0, v1];
    if (nn.dot(out) < 0) {
      nn.negate();
      verts = [a, d, c, b];
      uvs = [u0, v0, u0, v1, u1, v1, u1, v0];
    }
    const order = [0, 1, 2, 0, 2, 3];
    for (const k of order) {
      const v = verts[k];
      this.pos.push(v.x, v.y, v.z);
      this.nrm.push(nn.x, nn.y, nn.z);
      this.col.push(tone, tone, tone);
      this.uv.push(uvs[k * 2], uvs[k * 2 + 1]);
    }
  }

  /**
   * Face extrudida ao longo de amostras da pista: o segmento p0→p1 da secção
   * (lateral, altura) em cada amostra. `out` é a normal na secção (lateral, y).
   */
  extrude(
    track: Track,
    path: number[],
    p0: (i: number) => [number, number],
    p1: (i: number) => [number, number],
    out: [number, number],
    tone = 1,
  ): void {
    const o = new THREE.Vector3();
    let along = 0;
    for (let k = 0; k + 1 < path.length; k++) {
      const i = path[k];
      const j = path[k + 1];
      const step = Math.hypot(track.px[j] - track.px[i], track.pz[j] - track.pz[i]);
      this.at(track, i, p0(i), this.a);
      this.at(track, i, p1(i), this.b);
      this.at(track, j, p1(j), this.c);
      this.at(track, j, p0(j), this.d);
      o.set(track.leftX(i) * out[0], out[1], track.leftZ(i) * out[0]);
      const h = Math.hypot(p1(i)[0] - p0(i)[0], p1(i)[1] - p0(i)[1]);
      this.quad(this.a, this.b, this.c, this.d, o, tone, 0, h, along, along + step);
      along += step;
    }
  }

  /** travessa de secção retangular (largura w, altura h) ao longo das amostras */
  tube(track: Track, path: number[], p: (i: number) => [number, number], w: number, h: number): void {
    const [x, y] = [w / 2, h / 2];
    const off = (dl: number, dy: number) => (i: number): [number, number] => {
      const [l, yy] = p(i);
      return [l + dl, yy + dy];
    };
    this.extrude(track, path, off(-x, y), off(x, y), [0, 1]);
    this.extrude(track, path, off(-x, -y), off(x, -y), [0, -1]);
    this.extrude(track, path, off(x, -y), off(x, y), [1, 0]);
    this.extrude(track, path, off(-x, -y), off(-x, y), [-1, 0]);
  }

  /**
   * Caixa alinhada com a pista na amostra i: centro a `lat` m do eixo e à
   * altura `y`, meias-medidas ao longo da pista (ht), em altura (hy) e de lado
   * (hl); `shift` desloca-a ao longo da tangente.
   */
  box(track: Track, i: number, lat: number, y: number, ht: number, hy: number, hl: number, tone = 1, shift = 0): void {
    const tx = track.tx[i];
    const tz = track.tz[i];
    const lx = track.leftX(i);
    const lz = track.leftZ(i);
    const cx = track.px[i] + lx * lat + tx * shift;
    const cz = track.pz[i] + lz * lat + tz * shift;
    const P = (st: number, sy: number, sl: number) =>
      new THREE.Vector3(cx + tx * ht * st + lx * hl * sl, y + hy * sy, cz + tz * ht * st + lz * hl * sl);
    const o = new THREE.Vector3();
    for (const s of [1, -1]) {
      // frente/trás (ao longo da tangente), cima/baixo, lados
      o.set(tx * s, 0, tz * s);
      this.quad(P(s, -1, -1), P(s, 1, -1), P(s, 1, 1), P(s, -1, 1), o, tone, 0, hy * 2, 0, hl * 2);
      o.set(0, s, 0);
      this.quad(P(-1, s, -1), P(1, s, -1), P(1, s, 1), P(-1, s, 1), o, tone, 0, ht * 2, 0, hl * 2);
      o.set(lx * s, 0, lz * s);
      this.quad(P(-1, -1, s), P(1, -1, s), P(1, 1, s), P(-1, 1, s), o, tone, 0, ht * 2, 0, hy * 2);
    }
  }

  /** ponto da secção (lateral, altura) na amostra i, no mundo */
  private at(track: Track, i: number, p: [number, number], out: THREE.Vector3): THREE.Vector3 {
    return out.set(track.px[i] + track.leftX(i) * p[0], p[1], track.pz[i] + track.leftZ(i) * p[0]);
  }

  mesh(mat: THREE.Material): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.computeBoundingSphere();
    return new THREE.Mesh(geo, mat);
  }
}
