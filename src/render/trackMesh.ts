import * as THREE from 'three';
import { buildTyreWall } from './tyreBarrier';
import { SURFACES, type Surface, type SurfaceId } from '../physics/surfaces';
import type { Track } from '../track/track';
import { buildEnvironment } from './environment';
import { buildGround } from './ground';
import { planEnvironment } from './layout';
import { patchTrackSurfaceMaterial } from './surfaceShader';
import { bannerTexture, canvasTexture, clamp255, fbm, makeCanvas, mulberry32 } from './textures';
import { buildTrackFeatures } from './trackFeatures';
import { buildCrossings } from './bridge';
import { buildIndoorFloor } from './facility/indoor';
import { FX } from './fx/settings';
import { POM_MACRO, POM_MACRO_MAX } from './fx/pomShader';
import { buildHistoricMarks, wearProfile } from './trackWear';


/** Constrói toda a cena estática da pista: chão, piso, barreiras, meta e recinto. */
export function buildTrackScene(track: Track): THREE.Group {
  const g = new THREE.Group();
  const plan = planEnvironment(track);
  const BARRIER_R = track.disc.track.barrierRadius;
  // pista coberta: chão de betão do pavilhão em vez da relva
  g.add(plan.indoor ? buildIndoorFloor(plan.indoor) : buildGround(track, plan, BARRIER_R));
  g.add(buildSurface(track));
  const marks = buildHistoricMarks(track, racingLine(track), wearProfile(track, racingLine(track)));
  if (marks) g.add(marks);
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
  // à escala do veículo (RC 1; kart: a janela da curvatura, 4)
  const vs = track.disc.track.curvatureWindow;
  const smooth = boxBlur(boxBlur(curv, Math.round((1.5 * vs) / ds)), Math.round((1.5 * vs) / ds));
  const lead = Math.round((3 * vs) / ds);
  const A = track.halfWidth - 0.4 * (vs > 1 ? 2.5 : 1);
  const t = (i: number) => Math.tanh(smooth[(i + n) % n] * 4 * vs);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const here = t(i);
    const free = 1 - Math.abs(here);
    const v = A * here - 0.7 * A * free * (t(i + lead) + t(i - lead)) * 0.5;
    out[i] = Math.max(-A, Math.min(A, v));
  }
  return boxBlur(out, Math.round((1 * vs) / ds));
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
 * Classes de aspeto do piso (uma por tipo de piso; o corretor tem malha própria
 * por cima, por isso por baixo dele fica a terra batida). A classe 0 (terra
 * batida) é a que sobra no mapa de classes; as outras têm um canal cada.
 */
const Look = { Clay: 0, Loose: 1, Asphalt: 2, Carpet: 3, Grass: 4 } as const;
type Look = (typeof Look)[keyof typeof Look];
const LOOKS = 5;
const LOOK_OF: Record<SurfaceId, Look> = {
  clay: Look.Clay,
  kerb: Look.Clay,
  looseDirt: Look.Loose,
  asphalt: Look.Asphalt,
  carpet: Look.Carpet,
  grass: Look.Grass,
};
/** canal do mapa de classes (R, G, B, A) de cada classe; a terra batida é o resto */
const CLASS_CHANNEL = [-1, 3, 0, 1, 2];

/** cor sRGB 0..1 de '#rrggbb' */
function rgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

/** piso de base num ponto da pista (zonas laterais incluídas, corretores não) */
function baseSurface(track: Track, index: number, lateral: number): Surface {
  const n = track.count;
  const i = ((index % n) + n) % n;
  // margem de asfalto: o piso da escapatória
  if (track.pavedMargin && Math.abs(lateral) > track.halfWidth) return track.surfaceAtLateral(i, lateral);
  for (let k = track.lateralZones.length - 1; k >= 0; k--) {
    const z = track.lateralZones[k];
    const inside = z.from <= z.to ? i >= z.from && i < z.to : i >= z.from || i < z.to;
    if (inside && lateral >= z.latMin && lateral <= z.latMax) return z.surface;
  }
  return track.surfaceAt(i);
}

/** amostra de um mosaico de ruído 256² com `k` píxeis por metro (repete-se sem costuras) */
function tile(t: Float32Array, u: number, v: number, k: number): number {
  const x = Math.floor(u * k) & 255;
  const y = Math.floor(v * k) & 255;
  return t[y * 256 + x];
}

/** desfoque em caixa de raio r, em linhas (com volta) ou colunas (sem volta) */
function blurRows(src: Float32Array, W: number, H: number, r: number): Float32Array {
  const out = new Float32Array(src.length);
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < H; y++) {
    const o = y * W;
    let acc = 0;
    for (let d = -r; d <= r; d++) acc += src[o + ((d + W) % W)];
    for (let x = 0; x < W; x++) {
      out[o + x] = acc * k;
      acc += src[o + ((x + r + 1) % W)] - src[o + ((x - r + W) % W)];
    }
  }
  return out;
}
function blurCols(src: Float32Array, W: number, H: number, r: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) {
      let acc = 0;
      let n = 0;
      for (let d = -r; d <= r; d++) {
        const yy = y + d;
        if (yy < 0 || yy >= H) continue;
        acc += src[yy * W + x];
        n++;
      }
      out[y * W + x] = acc / n;
    }
  }
  return out;
}

/**
 * Mapas do piso ao longo da pista (u = distância percorrida, v = lado; v = 0 é a
 * borda esquerda), pintados texel a texel com o piso de cada ponto — zonas
 * laterais incluídas — para o piloto ver onde a aderência muda:
 *  - cor (sRGB) e, no alfa, a rugosidade
 *  - classes (RGBA = asfalto, alcatifa, relva, terra solta; o resto é terra batida),
 *    que o shader usa para o detalhe fino e o relevo de cada piso
 * As fronteiras entre pisos são suaves (~5–10 cm) e, entre terra e relva, irregulares;
 * as do asfalto e da alcatifa são direitas e nítidas.
 *
 * Aspeto de cada piso:
 *  - terra batida: sulco compactado e mais escuro na trajetória, com marcas de pneus,
 *    e gravilha solta junto às barreiras
 *  - terra solta: mais clara e amarelada, com pedrinhas e montes de terra empurrada
 *    para os lados; na trajetória vê-se a base compactada
 *  - asfalto: escuro, de grão fino, com a trajetória emborrachada e "marbles" (borracha
 *    e pó) fora dela; linha branca pintada junto às barreiras
 *  - alcatifa: feltro azul com a trajetória gasta (fibra calcada e acinzentada); as
 *    juntas e o tom alternado dos rolos vêm do shader
 *  - relva: cortada às riscas claras/escuras, linhas de cal junto às barreiras para a
 *    pista se distinguir do relvado, e a trajetória gasta a mostrar a terra
 *
 * Com `relief` (relevo do piso, `FX.pom`) pinta também a profundidade macro (m abaixo
 * do topo, 1 = `POM_MACRO_MAX`) a condizer com a cor: sulco da trajetória e regos dos
 * pneus na terra, terra solta empurrada para os lados, trajetória do asfalto um pouco
 * cavada, relva calcada.
 */
function surfaceMaps(
  track: Track,
  edge: number,
  relief = false,
): { color: THREE.DataTexture; classes: THREE.DataTexture; relief: THREE.DataTexture | null } {
  const W = Math.min(4096, Math.ceil((track.length * 16) / 64) * 64);
  const H = 128;
  const n = track.count;
  const spacing = track.length / n;
  const hw = track.halfWidth;
  const line = racingLine(track);
  // onde se trava, onde se curva e onde se sai largo (trackWear.ts)
  const wear = wearProfile(track, line);
  const rnd = mulberry32(9);
  const grain = fbm(256, 32, 3, 4, 0.55);
  const mottle = fbm(256, 8, 3, 31, 0.5);
  const warpA = fbm(256, 16, 3, 21, 0.55);
  const warpB = fbm(256, 16, 3, 22, 0.55);
  // pequenas variações lentas da trajetória (carros diferentes, voltas diferentes)
  const wob = fbm(256, 8, 2, 8, 0.5);
  const g2 = (x: number, s: number) => Math.exp(-(x * x) / (s * s));
  // largura da faixa emborrachada do asfalto: à escala das vias do veículo (kart ~2,5× o RC)
  const ws = track.disc.track.curvatureWindow > 1 ? 2.5 : 1;
  const latOf = (y: number) => edge * (1 - (2 * (y + 0.5)) / H);

  // 1) classe de cada texel, com a fronteira deformada por ruído (bordas naturais)
  const weights: Float32Array[] = [];
  for (let c = 0; c < LOOKS; c++) weights.push(new Float32Array(W * H));
  for (let x = 0; x < W; x++) {
    const s = ((x + 0.5) / W) * track.length;
    for (let y = 0; y < H; y++) {
      const L = latOf(y);
      const i0 = Math.floor(s / spacing);
      let look = LOOK_OF[baseSurface(track, i0, L).id];
      // terra e relva têm bordas irregulares; asfalto e alcatifa, bordas direitas
      if (look === Look.Clay || look === Look.Loose || look === Look.Grass) {
        const dl = (tile(warpA, s, L, 24) - 0.5) * 0.5;
        const ds = (tile(warpB, s, L, 24) - 0.5) * 1.6;
        const w = LOOK_OF[baseSurface(track, Math.floor((s + ds) / spacing), L + dl).id];
        if (w === Look.Clay || w === Look.Loose || w === Look.Grass) look = w;
      }
      weights[look][y * W + x] = 1;
    }
  }
  // 2) transições suaves na terra e na relva; o asfalto e a alcatifa ficam com a borda
  //    nítida (só a filtragem da textura), por isso no fim normalizam-se os pesos
  const used: number[] = [];
  for (let c = 0; c < LOOKS; c++) {
    if (!weights[c].some((v) => v > 0)) continue;
    used.push(c);
    if (c !== Look.Asphalt && c !== Look.Carpet) weights[c] = blurCols(blurRows(weights[c], W, H, 1), W, H, 2);
  }
  for (let p = 0; p < W * H; p++) {
    let sum = 0;
    for (const c of used) sum += weights[c][p];
    if (sum > 0 && Math.abs(sum - 1) > 1e-4) for (const c of used) weights[c][p] /= sum;
  }

  const clay = rgb(SURFACES.clay.color);
  const loose = rgb('#a27f55');
  const asphalt = rgb(SURFACES.asphalt.color);
  const carpet = rgb(SURFACES.carpet.color);
  const carpetWorn = rgb('#454c55');
  const grass = rgb(SURFACES.grass.color);
  const soil = rgb('#8a7650');
  const paint = rgb('#e2e2dc');
  // pó da pista (borracha moída e terra fina) e terra trazida pelas rodas
  const dust = rgb('#8e897d');
  const dirtOnAsph = rgb('#7d6a4a');
  // giz/cal das linhas: albedo ~0,72 (a cal fresca não passa de ~0,8)
  const chalk = rgb('#dcddd4');
  // margem de asfalto: tinta ciano, vermelha e branca
  const paved = track.pavedMargin;
  const cyan = rgb(MARGIN_CYAN);
  const red = rgb(MARGIN_RED);
  // linha branca: na borda (margem de asfalto) ou junto às barreiras
  const lineAt = hw - (paved ? EDGE_LINE_HALF : 0.2 * ws);
  const lineHalf = paved ? EDGE_LINE_HALF : 0.026 * ws;

  const color = new Uint8Array(W * H * 4);
  const classes = new Uint8Array(W * H * 4);
  const depth = relief ? new Uint8Array(W * H) : null;
  // profundidade macro do piso no texel (m), de cada classe; só com `relief`
  let dep = 0;
  const out = [0, 0, 0];
  let rough = 1;
  const set = (c: [number, number, number], v: number) => {
    out[0] = c[0] * v;
    out[1] = c[1] * v;
    out[2] = c[2] * v;
  };
  const mix = (c: [number, number, number], v: number, t: number) => {
    out[0] += (c[0] * v - out[0]) * t;
    out[1] += (c[1] * v - out[1]) * t;
    out[2] += (c[2] * v - out[2]) * t;
  };
  for (let x = 0; x < W; x++) {
    const f = (x + 0.5) / W;
    const s = f * track.length;
    const i = Math.min(n - 1, Math.floor(f * n));
    const lr = line[i] + (wob[x & 255] - 0.5) * 0.25;
    const wBrake = wear.brake[i];
    const wCorner = wear.corner[i];
    const wExit = wear.exit[i];
    const wExitSide = wear.exitSide[i];
    // riscas do corte da relva, de través (um corta-relva de ~1,5 m)
    const mow = Math.tanh(Math.sin((s / 1.5) * Math.PI) * 4);
    for (let y = 0; y < H; y++) {
      const L = latOf(y);
      const aL = Math.abs(L);
      const o = L - lr;
      const gn = tile(grain, s, L, 32) - 0.5;
      const mt = tile(mottle, s, L, 12) - 0.5;
      const p = y * W + x;
      let r = 0, g = 0, b = 0, ro = 0, de = 0;
      for (const c of used) {
        const w = weights[c][p];
        if (w < 0.004) continue;
        switch (c) {
          case Look.Clay: {
            let v = 0.92 + gn * 0.12;
            // sulco compactado e mais escuro, com halo e marcas de pneus (à largura de via de um 1/10)
            v -= 0.2 * g2(o, 0.42) + 0.07 * g2(o, 1.0);
            v -= 0.07 * (g2(o - 0.125, 0.035) + g2(o + 0.125, 0.035)) + 0.04 * (g2(o - 0.3, 0.04) + g2(o + 0.05, 0.03));
            // gravilha solta junto às barreiras (mais clara, com pedrinhas)
            const gravel = smoothstep(hw - 0.55, hw - 0.1, aL) * 0.9;
            v += gravel * (0.06 + (rnd() < 0.08 ? (rnd() - 0.3) * 0.35 : 0));
            set(clay, v);
            rough = clamp01(0.95 - (0.5 - Math.pow(v, 2.2)) * 0.7);
            if (depth) {
              // sulco compactado e regos dos pneus (mais fundos que a cor deixa ver)
              const rut = g2(o - 0.125, 0.04) + g2(o + 0.125, 0.04) + 0.5 * (g2(o - 0.3, 0.045) + g2(o + 0.05, 0.035));
              dep = 0.004 + 0.003 * g2(o, 0.45) + 0.006 * rut + mt * 0.004 - gravel * 0.002;
              dep = Math.min(POM_MACRO.clay, Math.max(0, dep));
            }
            break;
          }
          case Look.Loose: {
            let v = 1.0 + gn * 0.24 + mt * 0.3;
            // pedrinhas claras e escuras
            if (rnd() < 0.07) v += (rnd() - 0.45) * 0.55;
            // terra empurrada para fora da trajetória
            v += 0.08 * (g2(o - 0.62, 0.2) + g2(o + 0.62, 0.2));
            v -= 0.06 * (g2(o - 0.125, 0.04) + g2(o + 0.125, 0.04));
            set(loose, v);
            // na trajetória vê-se a base compactada, mais escura
            mix(clay, 0.78 + gn * 0.1, 0.5 * g2(o, 0.34));
            rough = 1;
            if (depth) {
              // montes de terra empurrada (mais altos) dos lados da trajetória, cavada ao meio
              const berm = g2(o - 0.62, 0.22) + g2(o + 0.62, 0.22);
              dep = 0.01 - 0.008 * berm + 0.005 * g2(o, 0.36) + 0.004 * (g2(o - 0.125, 0.045) + g2(o + 0.125, 0.045)) + mt * 0.006;
              dep = Math.min(POM_MACRO.loose, Math.max(0, dep));
            }
            break;
          }
          case Look.Asphalt: {
            let v = 1.0 + gn * 0.08 + mt * 0.2;
            // trajetória emborrachada: muito mais nas travagens e nas curvas do que nas retas,
            // e nas travagens espalhada mais para os lados (pilotos a travar em linhas diferentes)
            const zone = 0.65 + 0.55 * Math.max(wBrake, wCorner * 0.8);
            const rub = (0.3 * g2(o, 0.4 * ws) + 0.1 * g2(o, 0.95 * ws)) * zone + 0.07 * wBrake * g2(o, 1.5 * ws);
            v -= rub;
            // borracha e pó ("marbles") fora da trajetória, junto às barreiras
            const edgeBand = smoothstep(hw - 0.75 * ws, hw - 0.2, aL);
            v += 0.14 * edgeBand * (0.5 + rnd());
            set(asphalt, v);
            // pó assente onde ninguém passa: acinzentado e baço
            const dusty = edgeBand * (1 - g2(o, 1.2 * ws)) * (0.6 + mt);
            mix(dust, 1.0 + gn * 0.1, 0.22 * clamp01(dusty));
            rough = 0.84 - rub * 0.7 + 0.06 * dusty;
            // terra arrastada para o asfalto nas saídas largas (as rodas de fora saem da pista)
            if (wExit > 0.02 && Math.sign(L) === wExitSide && !paved) {
              const reach = 0.65 * ws;
              const streak = tile(warpA, s * 0.12, L * 1.6, 8) * 0.7 + tile(grain, s * 0.5, L * 2, 8) * 0.6;
              const dirt = clamp01(wExit * smoothstep(hw - reach, hw - 0.05 * ws, aL) * (streak - 0.1) * 1.6);
              mix(dirtOnAsph, 0.95 + gn * 0.2, dirt * 0.7);
              rough += (0.97 - rough) * dirt * 0.7;
            }
            // trajetória ligeiramente cavada pelo uso
            if (depth) dep = Math.min(POM_MACRO.asphalt, 0.0005 + 0.0025 * g2(o, 0.45 * ws));
            // linha branca pintada
            const ln = smoothstep(lineHalf + 0.008 * ws, lineHalf - 0.008 * ws, Math.abs(aL - lineAt)) * (0.85 + gn * 0.3);
            // com FX.trackWear a linha é desenhada (e gasta) no shader
            if (ln > 0 && !FX.trackWear) {
              mix(paint, 0.92 + gn * 0.15, ln);
              // tinta de estrada: mais lisa do que o asfalto à volta (e um pouco brilhante)
              rough += (0.5 - rough) * ln;
            }
            // pintura da margem (para lá da borda da pista)
            if (paved && aL > hw) {
              const style = track.marginPaintAt(i, L > 0 ? 1 : -1);
              // a tinta começa logo a seguir à linha e esbate ~2 cm
              const inM = smoothstep(hw, hw + 0.02, aL);
              if (style === 'cyan') {
                // gasta onde as rodas de fora passam (junto à borda) e aos bocados
                const worn = clamp01(0.25 * (1 - smoothstep(hw, hw + 0.5, aL)) + (mt + 0.2) * 0.35);
                const a = inM * (0.92 - worn * 0.5);
                mix(cyan, 0.95 + gn * 0.12, a);
                rough += (0.55 - rough) * a;
              } else if (style === 'apron') {
                // corretor pintado e plano: blocos de 1 m, vermelhos e brancos, numa faixa de 0,9 m
                const band = inM * (1 - smoothstep(hw + 0.88, hw + 0.92, aL));
                const blk = Math.floor(s / 1.0) % 2 === 0;
                const a = band * (0.9 - Math.max(0, mt) * 0.3);
                mix(blk ? red : paint, 0.93 + gn * 0.12, a);
                rough += (0.55 - rough) * a;
              }
            }
            break;
          }
          case Look.Carpet: {
            const v = 1.0 + gn * 0.08 + mt * 0.18;
            set(carpet, v);
            // trajetória gasta: fibra calcada, acinzentada pela borracha
            const worn = 0.7 * g2(o, 0.4) + 0.2 * g2(o, 1.0);
            mix(carpetWorn, v * 0.9, worn);
            rough = 1;
            dep = 0;
            break;
          }
          case Look.Grass: {
            let v = (1 + mow * 0.09) * (1 + gn * 0.16 + mt * 0.22);
            if (rnd() < 0.03) v += (rnd() - 0.5) * 0.3;
            set(grass, v);
            // trajetória gasta: relva rala, vê-se a terra
            mix(soil, 0.95 + gn * 0.2, 0.55 * g2(o, 0.3) + 0.15 * g2(o, 0.85));
            rough = 0.88;
            // relva calcada na trajetória, tufos irregulares fora dela
            if (depth) dep = Math.min(POM_MACRO.grass, Math.max(0, 0.002 + 0.004 * g2(o, 0.32) + mt * 0.004));
            // linhas de cal (um pouco falhadas)
            const ln = smoothstep(0.04, 0.022, Math.abs(aL - (hw - 0.15))) * clamp01(0.7 + gn * 1.2);
            if (ln > 0) mix(chalk, 0.95, ln * 0.9);
            break;
          }
        }
        r += out[0] * w;
        g += out[1] * w;
        b += out[2] * w;
        ro += rough * w;
        de += dep * w;
        const ch = CLASS_CHANNEL[c];
        if (ch >= 0) classes[p * 4 + ch] = Math.round(w * 255);
      }
      // sombra de contacto e piso por baixo das barreiras
      const bw = paved ? track.barrierAt(i, L > 0 ? 1 : -1) : hw;
      const sh = 1 - 0.27 * smoothstep(bw - 0.12, bw + 0.04, aL);
      color[p * 4] = clamp255(r * sh * 255);
      color[p * 4 + 1] = clamp255(g * sh * 255);
      color[p * 4 + 2] = clamp255(b * sh * 255);
      color[p * 4 + 3] = clamp255(ro * 255);
      if (depth) depth[p] = clamp255(Math.round((de / POM_MACRO_MAX) * 255));
    }
  }
  const mk = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  let reliefTex: THREE.DataTexture | null = null;
  if (depth) {
    reliefTex = new THREE.DataTexture(depth, W, H, THREE.RedFormat);
    reliefTex.wrapS = THREE.RepeatWrapping;
    reliefTex.wrapT = THREE.ClampToEdgeWrapping;
    reliefTex.magFilter = THREE.LinearFilter;
    reliefTex.minFilter = THREE.LinearMipmapLinearFilter;
    reliefTex.generateMipmaps = true;
    reliefTex.needsUpdate = true;
  }
  return { color: mk(color, true), classes: mk(classes, false), relief: reliefTex };
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Meia largura da fita do piso: até debaixo das barreiras; com escapatória de relva só até à
 * borda (o resto é o chão); com margem de asfalto até debaixo da barreira mais afastada.
 */
export function ribbonEdge(track: Track): number {
  const R = track.disc.track.barrierRadius;
  if (track.pavedMargin) return track.barrierHalf + R;
  return track.barrierHalf > track.halfWidth ? track.halfWidth : track.halfWidth + R;
}

/** meia largura (m) da linha branca da borda numa margem de asfalto (linha de ~13 cm) */
const EDGE_LINE_HALF = 0.065;

/** cores da pintura das margens (sRGB; tinta de chão gasta, nada de cores puras) */
const MARGIN_CYAN = '#3a9fb8';
const MARGIN_RED = '#b8352c';

function buildSurface(track: Track): THREE.Mesh {
  const n = track.count;
  // o piso passa por baixo das barreiras (com escapatória acaba na borda: o resto é o chão;
  // com margem de asfalto vai até debaixo da barreira, que muda de distância ao longo da volta)
  const hw = ribbonEdge(track);
  const paved = track.pavedMargin;
  const pos = new Float32Array((n + 1) * 2 * 3);
  const uv = new Float32Array((n + 1) * 2 * 2);
  const nrm = new Float32Array((n + 1) * 2 * 3);
  // tangente da pista (XZ) por vértice: o relevo (FX.pom) usa-a para passar metros a UV
  const dir = FX.pom ? new Float32Array((n + 1) * 2 * 2) : null;
  for (let k = 0; k <= n; k++) {
    const i = k % n;
    const lx = track.leftX(i);
    const lz = track.leftZ(i);
    const s = k === n ? track.length : track.dist[i];
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? 1 : -1;
      const v = (k * 2 + side) * 3;
      // margem de asfalto: a borda da fita segue a barreira; a textura continua a ir de
      // -hw a +hw, por isso o v é o do lateral do vértice
      const off = paved ? Math.min(hw, track.barrierAt(i, sign) + track.disc.track.barrierRadius) : hw;
      pos[v] = track.px[i] + lx * off * sign;
      pos[v + 1] = track.py[i] + 0.002;
      pos[v + 2] = track.pz[i] + lz * off * sign;
      nrm[v + 1] = 1;
      const t = (k * 2 + side) * 2;
      uv[t] = s / track.length;
      uv[t + 1] = (1 - (off * sign) / hw) / 2;
      if (dir) {
        dir[t] = track.tx[i];
        dir[t + 1] = track.tz[i];
      }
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
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  if (dir) geo.setAttribute('pomDir', new THREE.BufferAttribute(dir, 2));
  geo.setIndex(idx);
  const maps = surfaceMaps(track, hw, FX.pom);
  const mat = new THREE.MeshStandardMaterial({
    map: maps.color,
    roughness: 1,
    side: THREE.DoubleSide,
  });
  patchTrackSurfaceMaterial(
    mat,
    maps.classes,
    maps.relief ? { macro: maps.relief, length: track.length, width: hw * 2 } : undefined,
    {
      length: track.length,
      edge: hw,
      halfWidth: track.halfWidth,
      ws: track.disc.track.curvatureWindow > 1 ? 2.5 : 1,
      kart: track.disc.id === 'kart',
      // borda recortada só onde a fita encosta ao chão (kart com escapatória)
      edgeRag: track.disc.id === 'kart' && track.barrierHalf > track.halfWidth && !paved ? 0.07 : 0,
      // linha branca: na borda da pista com margem de asfalto, um pouco para dentro sem ela
      lineInset: paved ? EDGE_LINE_HALF : undefined,
    },
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Tubos de borracha que delimitam a pista, às riscas */
function buildBarrier(track: Track, sign: 1 | -1): THREE.Object3D {
  const pts: THREE.Vector3[] = [];
  const BARRIER_R = track.disc.track.barrierRadius;
  for (let i = 0; i < track.count; i += 3) {
    // com escapatória a barreira muda de distância ao longo da volta (Track.barrierAt)
    const off = track.barrierAt(i, sign) + BARRIER_R;
    pts.push(
      new THREE.Vector3(track.px[i] + track.leftX(i) * off * sign, track.py[i] + BARRIER_R, track.pz[i] + track.leftZ(i) * off * sign),
    );
  }
  const curve = new THREE.CatmullRomCurve3(pts, true);
  const geo = new THREE.TubeGeometry(curve, pts.length * 2, BARRIER_R, 8, true);
  if (track.disc.id === 'kart') {
    // pneu a pneu (tyreBarrier.ts); sem o efeito, o tubo com a textura de pneus
    if (FX.tyreWall) return buildTyreWall(track, sign, geo);
    return tyreWall(track, geo, sign);
  }
  const c = makeCanvas(64, 16);
  const ctx = c.getContext('2d')!;
  // PVC: branco ~0,75 de albedo, acetinado
  ctx.fillStyle = '#dededa';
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
  tex.repeat.set(Math.round(track.length / (BARRIER_R / 0.07)), 1);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 }));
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
      // tinta: branco ~0,72, preto ~0,025 (nada é preto ou branco puro)
      ctx.fillStyle = (x + y) % 2 ? '#2b2b2b' : '#dcdcdc';
      ctx.fillRect(x * 8, y * 8, 8, 8);
    }
  }
  const tex = canvasTexture(c);
  const w = track.def.width;
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(w, 0.25),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  line.rotation.x = -Math.PI / 2;
  line.rotation.z = track.headingAt(0) + Math.PI / 2;
  const y0 = track.py[0];
  line.position.set(track.px[0], y0 + 0.004, track.pz[0]);
  line.receiveShadow = true;
  g.add(line);

  if (track.disc.id === 'kart') {
    // a faixa fina do RC dá lugar à linha de meta de um kartódromo (xadrez largo) e à grelha pintada
    g.remove(line);
    g.add(kartFinishLine(track));
    g.add(kartGridMarks(track));
    g.add(kartGantry(track));
    return g;
  }
  // pórtico da meta: postes em treliça simplificada e faixa
  const lx = track.leftX(0);
  const lz = track.leftZ(0);
  // aço pintado (tinta = dielétrico; o metal por baixo não se vê)
  const postMat = new THREE.MeshStandardMaterial({ color: '#33363b', roughness: 0.45, metalness: 0 });
  const off = track.barrierHalf + 0.35;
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

/**
 * Parede de pneus de um kartódromo: pneus empilhados e cintados, quase todos
 * pretos, com troços pintados de branco e vermelho de ~5 em ~5 m (e do lado de
 * fora da pista, pó agarrado em baixo).
 */
function tyreWall(track: Track, geo: THREE.TubeGeometry, sign: 1 | -1): THREE.Mesh {
  const c = makeCanvas(256, 32);
  const ctx = c.getContext('2d')!;
  // 8 pneus por repetição da textura, cada um com o piso e o friso da jante
  for (let k = 0; k < 8; k++) {
    const x = k * 32;
    // borracha velha: albedo ~0,035; os pintados ~0,7 (branco) e vermelho de tinta
    const painted = k === 6 ? '#d8d8d2' : k === 7 ? '#b82c26' : null;
    ctx.fillStyle = painted ?? '#333334';
    ctx.fillRect(x, 0, 32, 32);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(x, 0, 2, 32);
    ctx.fillRect(x + 30, 0, 2, 32);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(x + 6, 0, 3, 32);
  }
  // cinta de borracha a meio da altura
  ctx.fillStyle = 'rgba(10,10,10,0.6)';
  ctx.fillRect(0, 13, 256, 6);
  const gr = ctx.createLinearGradient(0, 0, 0, 32);
  gr.addColorStop(0, 'rgba(120,95,65,0.3)');
  gr.addColorStop(0.3, 'rgba(120,95,65,0)');
  gr.addColorStop(0.7, 'rgba(120,95,65,0)');
  gr.addColorStop(1, 'rgba(120,95,65,0.3)');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 256, 32);
  const tex = canvasTexture(c, true);
  // pneus de ~0,62 m de diâmetro: 8 por repetição
  tex.repeat.set(Math.round(track.length / (8 * 0.62)), 1);
  // borracha gasta ao sol: mate (só um brilho largo à luz rasante)
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = sign > 0 ? 'tyre-wall-left' : 'tyre-wall-right';
  return mesh;
}

/** quadrilátero pintado no piso: centro a `d` m antes da meta (no sentido normal), `lat` m à esquerda, `w` (lateral) × `l` (ao longo) */
function paintQuad(track: Track, pos: number[], uv: number[], d: number, lat: number, w: number, l: number): void {
  const n = track.count;
  const i = (n - Math.round(d / (track.length / n)) + n * 4) % n;
  const tx = track.tx[i], tz = track.tz[i], lx = track.leftX(i), lz = track.leftZ(i);
  const cx = track.px[i] + lx * lat, cz = track.pz[i] + lz * lat, y = track.py[i] + 0.0045;
  const c = (a: number, b: number): [number, number, number] => [cx + tx * a + lx * b, y, cz + tz * a + lz * b];
  // cantos: trás-direita, frente-direita, frente-esquerda, trás-esquerda (frente = sentido da corrida)
  const q = [c(-l / 2, -w / 2), c(l / 2, -w / 2), c(l / 2, w / 2), c(-l / 2, w / 2)];
  const uvq = [[0, 0], [0, 1], [1, 1], [1, 0]];
  // frente dos triângulos para cima
  for (const k of [0, 1, 2, 0, 2, 3]) {
    pos.push(...q[k]);
    uv.push(...uvq[k]);
  }
}

/** tinta de estrada: branco ~0,72, acetinada (mais lisa que o asfalto), sem sombras próprias */
function roadPaint(map?: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: map ? '#ffffff' : '#d9d8d2',
    map: map ?? null,
    transparent: !!map,
    roughness: 0.5,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
}

function paintMesh(pos: number[], uv: number[], mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

/**
 * Linha de meta de um kartódromo: faixa xadrez com a largura toda da pista (com as
 * bermas pintadas), ~0,8 m de fundo, em duas filas de quadrados de 0,4 m, tinta gasta
 * onde passam as rodas.
 */
function kartFinishLine(track: Track): THREE.Mesh {
  const W = track.halfWidth * 2;
  const cols = Math.max(2, Math.round(W / 0.4));
  const c = makeCanvas(cols * 16, 32);
  const ctx = c.getContext('2d')!;
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < 2; y++) {
      ctx.fillStyle = (x + y) % 2 ? '#262626' : '#dcdcd6';
      ctx.fillRect(x * 16, y * 16, 16, 16);
    }
  }
  // borracha por cima onde as rodas passam mais (perto do centro e da trajetória)
  const rnd = mulberry32(9);
  for (let k = 0; k < 260; k++) {
    ctx.fillStyle = `rgba(20,20,20,${0.05 + rnd() * 0.12})`;
    const x = (0.25 + rnd() * 0.5) * cols * 16;
    ctx.fillRect(x, rnd() * 32, 2 + rnd() * 10, 1 + rnd() * 2);
  }
  const pos: number[] = [];
  const uv: number[] = [];
  paintQuad(track, pos, uv, 0, 0, W, 0.8);
  const tex = canvasTexture(c);
  tex.anisotropy = 8;
  const mat = roadPaint(tex);
  mat.transparent = false;
  return paintMesh(pos, uv, mat);
}

/**
 * Grelha de partida pintada: dois a dois, com a pole do lado direito (como no KIP), a
 * primeira fila a `gridBack` m da linha e filas de 6 m. Cada lugar é um "⊓" de tinta
 * branca (barra à frente do kart e duas pernas para trás) com o número ao lado, do
 * lado de dentro da faixa.
 */
function kartGridMarks(track: Track): THREE.Group {
  const g = new THREE.Group();
  const ROWS = 10;
  const ROW = 6;
  const first = track.disc.gridBack;
  const lane = track.halfWidth * 0.5;
  const pos: number[] = [];
  const uv: number[] = [];
  const nums: { d: number; lat: number; n: number }[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (const [k, side] of [
      [1, -1],
      [2, 1],
    ] as const) {
      // pole (ímpares) à direita (lateral negativa); a fila da esquerda meia fila atrás não: lado a lado
      const lat = side * lane;
      // a barra fica à frente do nariz do kart (o kart está centrado a `first + r·ROW` m)
      const front = first + r * ROW - 1.05;
      paintQuad(track, pos, uv, front, lat, 1.5, 0.1);
      paintQuad(track, pos, uv, front + 0.35, lat - 0.72, 0.1, 0.6);
      paintQuad(track, pos, uv, front + 0.35, lat + 0.72, 0.1, 0.6);
      nums.push({ d: front - 0.7, lat: lat + side * 1.35, n: r * 2 + k });
    }
  }
  g.add(paintMesh(pos, uv, roadPaint()));
  // números: um atlas de 1–20, um quadrado por número
  const N = ROWS * 2;
  const c = makeCanvas(64 * N, 64);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#dcdcd6';
  ctx.font = "800 50px 'Archivo Variable', Arial, sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let k = 0; k < N; k++) ctx.fillText(String(k + 1), 64 * k + 32, 35);
  const tex = canvasTexture(c);
  tex.anisotropy = 8;
  const npos: number[] = [];
  const nuv: number[] = [];
  for (const { d, lat, n } of nums) {
    const before = nuv.length;
    paintQuad(track, npos, nuv, d, lat, 0.85, 0.85);
    // o número lê-se de quem chega à grelha: u ao longo da linha do atlas
    for (let j = before; j < nuv.length; j += 2) {
      const u = nuv[j], v = nuv[j + 1];
      nuv[j] = (n - 1 + (1 - u)) / N;
      nuv[j + 1] = v;
    }
  }
  const nm = paintMesh(npos, nuv, roadPaint(tex));
  g.add(nm);
  return g;
}

/**
 * Pórtico da partida de um kartódromo: dois postes em treliça por fora das
 * paredes de pneus, uma viga a ~5 m por cima da pista com a faixa e a caixa
 * das luzes de partida (cinco pares de luzes vermelhas, viradas para a grelha).
 */
function kartGantry(track: Track): THREE.Group {
  const g = new THREE.Group();
  const lx = track.leftX(0);
  const lz = track.leftZ(0);
  const y0 = track.py[0];
  const heading = track.headingAt(0);
  const H = 5.2;
  // treliça de aço pintado (dielétrico)
  const steel = new THREE.MeshStandardMaterial({ color: '#33363b', roughness: 0.45, metalness: 0 });
  const offL = track.barrierAt(0, 1) + 2 * track.disc.track.barrierRadius + 0.5;
  const offR = track.barrierAt(0, -1) + 2 * track.disc.track.barrierRadius + 0.5;
  const at = (lat: number, y: number) => new THREE.Vector3(track.px[0] + lx * lat, y0 + y, track.pz[0] + lz * lat);
  for (const lat of [offL, -offR]) {
    // poste em treliça: 4 tubos e travessas
    for (const [a, b] of [
      [-0.25, -0.25],
      [0.25, -0.25],
      [-0.25, 0.25],
      [0.25, 0.25],
    ]) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, H, 6), steel);
      const p = at(lat + a, H / 2);
      tube.position.set(p.x + track.tx[0] * b, p.y, p.z + track.tz[0] * b);
      tube.castShadow = true;
      g.add(tube);
    }
    for (let y = 0.5; y < H; y += 0.9) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.5), steel);
      bar.position.copy(at(lat, y));
      bar.rotation.y = heading;
      g.add(bar);
    }
    const foot = new THREE.Mesh(new THREE.BoxGeometry(1, 0.3, 1), new THREE.MeshStandardMaterial({ color: '#9a978f', roughness: 0.9 }));
    foot.position.copy(at(lat, 0.15));
    foot.rotation.y = heading;
    foot.castShadow = foot.receiveShadow = true;
    g.add(foot);
  }
  const span = offL + offR;
  const mid = (offL - offR) / 2;
  // viga em treliça: duas cordas e a faixa à frente
  for (const y of [H - 0.05, H - 0.75]) {
    const chord = new THREE.Mesh(new THREE.BoxGeometry(span + 0.5, 0.08, 0.08), steel);
    chord.position.copy(at(mid, y));
    chord.rotation.y = heading + Math.PI / 2;
    chord.castShadow = true;
    g.add(chord);
  }
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(span - 1, 0.8, 0.05),
    new THREE.MeshStandardMaterial({ map: bannerTexture('PARTIDA · ' + track.def.name.toUpperCase(), '#c8302a'), roughness: 0.7 }),
  );
  banner.position.copy(at(mid, H - 0.4));
  banner.rotation.y = heading + Math.PI / 2;
  banner.castShadow = true;
  g.add(banner);
  // luzes de partida: caixa preta a meio, virada para trás (para a grelha)
  const box = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 0.3), new THREE.MeshStandardMaterial({ color: '#262626', roughness: 0.5 }));
  const bp = at(0, H - 1.15);
  box.position.set(bp.x - track.tx[0] * 0.1, bp.y, bp.z - track.tz[0] * 0.1);
  box.rotation.y = heading + Math.PI / 2;
  box.castShadow = true;
  g.add(box);
  // luzes apagadas: lente de vidro vermelho (lisa, F0 0,04), nada de emissivo enquanto não acendem
  const lamp = new THREE.MeshStandardMaterial({ color: '#3a0605', roughness: 0.08, metalness: 0 });
  for (let k = 0; k < 5; k++) {
    for (const dy of [0.12, -0.12]) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 12), lamp);
      const p = at(-0.84 + k * 0.42, H - 1.15 + dy);
      l.position.set(p.x - track.tx[0] * 0.27, p.y, p.z - track.tz[0] * 0.27);
      l.rotation.set(0, heading, Math.PI / 2, 'YXZ');
      g.add(l);
    }
  }
  return g;
}
