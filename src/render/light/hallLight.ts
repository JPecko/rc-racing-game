import * as THREE from 'three';
import { tune } from '../kart/tuning';
import type { HallOccluder } from './hallGI';
import { luminance, UNIT, whiteBalanceGains } from './atmosphere';
import type { HallDef } from '../../track/track';
import { hallRotation, hallWorld } from '../../track/hall';

/**
 * Luz artificial dos pavilhões (kart-indoor e o pavilhão parcial do Montijo): o espaço é
 * fechado e, lá dentro, só há luz das luminárias (noite lá fora no kart-indoor; no Montijo
 * o dia só entra pelo portão).
 *
 * Os construtores dos pavilhões (facility/indoor.ts, facility/hallPartial.ts) descrevem aqui
 * o que construíram ({@link HallInfo}: caixa, cobertura, luminárias) e usam os materiais das
 * luminárias deste módulo; a LightRig lê essa descrição e acende tudo nas unidades físicas
 * da cena (as do sol: cd/m² e lx × `UNIT`), com a exposição de uma câmara num pavilhão.
 *
 * Números de referência (docs/plano-iluminacao-indoor.md §2): ~500 lx na pista (EN 12193,
 * treino/competição indoor), LED 4000–5000 K, fluorescente ~5500–6500 K, EV100 ≈ 8–9.
 */

export type LampKind = 'ledBay' | 'ledPanel' | 'tube' | 'flood';

/** uma luminária: centro da face que emite (no mundo), tamanho e rotação em Y */
export interface HallLamp {
  x: number;
  y: number;
  z: number;
  /** comprimento ao longo do eixo x local e largura ao longo do z local (m) */
  sx: number;
  sz: number;
  rot: number;
  kind: LampKind;
}

/** refletâncias difusas médias das superfícies do pavilhão (0–1) */
export interface HallAlbedo {
  floor: number;
  wallLow: number;
  wallHigh: number;
  ceiling: number;
}

/**
 * Luminárias numa grelha regular (as dos dois pavilhões): a lâmpada (i, j) está em
 * origem + i·su·eixo_u + j·sv·eixo_v, com os eixos rodados de `rot` em Y (o x local do
 * three: eixo_u = (cos rot, −sin rot), eixo_v = (sin rot, cos rot)). O shader encontra as
 * vizinhas de cada ponto só com contas (sem texturas).
 */
export interface LampLattice {
  ox: number;
  oz: number;
  rot: number;
  su: number;
  sv: number;
  nu: number;
  nv: number;
  /** altura da face que emite */
  y: number;
  kind: LampKind;
  /** tamanho da face ao longo de u e de v (m) */
  su0: number;
  sv0: number;
}

/** as luminárias de uma grelha, uma a uma (para calibrar e desenhar) */
export function latticeLamps(l: LampLattice): HallLamp[] {
  const c = Math.cos(l.rot), s = Math.sin(l.rot);
  const out: HallLamp[] = [];
  for (let i = 0; i < l.nu; i++) {
    for (let j = 0; j < l.nv; j++) {
      const u = i * l.su, v = j * l.sv;
      out.push({ x: l.ox + u * c + v * s, y: l.y, z: l.oz - u * s + v * c, sx: l.su0, sz: l.sv0, rot: l.rot, kind: l.kind });
    }
  }
  return out;
}

/** o que o construtor do pavilhão construiu (no referencial do pavilhão: u ao longo de x local) */
export interface HallInfo {
  /** pavilhão inteiro (a pista toda dentro) ou parcial (parte da pista lá fora) */
  kind: 'full' | 'partial';
  /** centro da caixa no mundo (x, z) e rotação em Y da caixa */
  cx: number;
  cz: number;
  rot: number;
  /** medidas interiores (m): comprimento (x local), largura (z local) */
  w: number;
  d: number;
  /** altura do beiral (topo das paredes) e da cobertura por dentro */
  eaves: number;
  ridge: number;
  /** altura do piso mais alto por onde se anda (a ponte), para o alcance das luminárias */
  floorTop: number;
  /** altura a que acaba o bloco escuro das paredes */
  wallBand: number;
  /** temperatura de cor das luminárias (K) */
  cct: number;
  albedo: HallAlbedo;
  /** a grelha das luminárias e as mesmas uma a uma */
  lattice: LampLattice;
  lamps: HallLamp[];
  /**
   * luminárias fora da grelha, com luminância própria (cd/m²): as réguas do túnel, por baixo
   * da ponte (sem sombra; no máximo `MAX_EXTRA` — hallShader.ts)
   */
  extras?: { lamp: HallLamp; cdm2: number; range: number }[];
  /** volumes que tapam a luz indireta (hallGI.ts) */
  occluders?: HallOccluder[];
}

/** quanto a câmara está dentro de um pavilhão (0–1), posto pela LightRig em cada frame: os efeitos do sol (brilho na viseira, raios de sol) apagam-se lá dentro */
export const INDOOR = { mix: 0 };

export const HALL = {
  lux: tune('luz · pavilhão', 'iluminância na pista (lx)', 500, 100, 1500, 10),
  cct: tune('luz · pavilhão', 'temperatura de cor (K, 0 = da pista)', 0, 0, 8000, 50),
  whiteBalance: tune('luz · pavilhão', 'balanço de brancos (0–1)', 0.85, 0, 1, 0.01),
  ev100: tune('luz · pavilhão', 'EV100 da câmara dentro', 8.6, 5, 12, 0.05),
  visibility: tune('luz · pavilhão', 'neblina: visibilidade (km)', 3, 0.2, 20, 0.05),
  /** luz que chega às paredes e ao teto em fração da do chão (só para o ambiente, até haver GI) */
  wallFrac: tune('luz · pavilhão', 'paredes: luz (× chão)', 0.35, 0.05, 1, 0.01),
  ceilFrac: tune('luz · pavilhão', 'teto: luz (× chão × albedo do chão)', 0.6, 0.1, 2, 0.01),
};

/** parâmetros que obrigam a refazer o ambiente do pavilhão */
export const HALL_REBUILD = [HALL.lux, HALL.cct, HALL.whiteBalance, HALL.wallFrac, HALL.ceilFrac];

/** cor de um corpo negro a `kelvin` (RGB linear sRGB, luminância 1) — aproximação de Tanner Helland */
export function cctColor(kelvin: number): [number, number, number] {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
  const s = (v: number) => Math.max(0, Math.min(255, v)) / 255;
  const r = t <= 66 ? 1 : s(329.698727446 * Math.pow(t - 60, -0.1332047592));
  const g = t <= 66 ? s(99.4708025861 * Math.log(t) - 161.1195681661) : s(288.1221695283 * Math.pow(t - 60, -0.0755148492));
  const b = t >= 66 ? 1 : t <= 19 ? 0 : s(138.5177312231 * Math.log(t - 10) - 305.0447927307);
  // a fórmula dá sRGB com gama: para linear
  const lin = [r, g, b].map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))) as [number, number, number];
  const l = luminance(lin);
  return lin.map((c) => c / l) as [number, number, number];
}

/** cor da luz das luminárias com o balanço de brancos da câmara (luminância 1) */
export function lampTint(info: HallInfo): [number, number, number] {
  const k = HALL.cct.value > 0 ? HALL.cct.value : info.cct;
  const c = cctColor(k);
  const wb = whiteBalanceGains(c, HALL.whiteBalance.value);
  const t = c.map((v, i) => v * wb[i]) as [number, number, number];
  const l = luminance(t);
  return t.map((v) => v / l) as [number, number, number];
}

// ---------------------------------------------------------------------------
// materiais das faces que emitem (a LightRig põe-lhes a luminância certa)

const lampMats = new Set<THREE.MeshBasicMaterial>();

/** material da face acesa de uma luminária; a cor fica em unidades físicas quando a LightRig a acende */
export function lampMaterial(): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: '#fff8e6' });
  // sem AO nem SSR do ecrã (é uma fonte de luz)
  m.defines = { ...m.defines, LB_NO_AO: '', LB_NO_SSR: '' };
  m.name = 'luminaria';
  lampMats.add(m);
  m.addEventListener('dispose', () => lampMats.delete(m));
  return m;
}

/** material de um emissor de luminância fixa (fita LED, sinal aceso): cor sRGB e cd/m² */
export function emitterMaterial(color: string, cdm2: number): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial();
  const c = new THREE.Color(color);
  const l = luminance([c.r, c.g, c.b]);
  c.multiplyScalar((cdm2 * UNIT) / Math.max(1e-6, l));
  m.color.copy(c);
  m.defines = { ...m.defines, LB_NO_AO: '', LB_NO_SSR: '' };
  return m;
}

/** acende todas as luminárias: luminância (unidades da cena) e cor */
export function setLampRadiance(lum: number, tint: [number, number, number]): void {
  for (const m of lampMats) m.color.setRGB(tint[0] * lum, tint[1] * lum, tint[2] * lum, THREE.LinearSRGBColorSpace);
}

// ---------------------------------------------------------------------------
// descrição do pavilhão na cena

const KEY = 'hallInfo';

export function attachHallInfo(obj: THREE.Object3D, info: HallInfo): void {
  obj.userData[KEY] = info;
}

/** a descrição do pavilhão da pista (ou null numa pista ao ar livre) */
export function findHallInfo(root: THREE.Object3D): HallInfo | null {
  let found: HallInfo | null = null;
  root.traverse((o) => {
    if (!found && o.userData[KEY]) found = o.userData[KEY] as HallInfo;
  });
  return found;
}

// ---------------------------------------------------------------------------
// luz média (até haver GI pré-calculada): quanto ilumina cada superfície

/** área de cada luminária que emite (m²) — intensidade no eixo I0 = L·A */
export function lampArea(l: HallLamp): number {
  return l.sx * l.sz;
}

/**
 * Fotometria de cada tipo de luminária:
 *  - n: distribuição I(θ) = I0·cos^n θ (1 = lambertiana; mais = feixe mais apertado)
 *  - radius: raio da fonte para os brilhos (m): o brilho numa superfície lisa tem o tamanho dela
 *  - tube: fonte linear ao longo do eixo x local (réguas fluorescentes)
 */
export const LAMP_PHOTOMETRY: Record<LampKind, { n: number; radius: number; tube: boolean }> = {
  ledBay: { n: 1.6, radius: 0.22, tube: false },
  ledPanel: { n: 1, radius: 0.35, tube: false },
  tube: { n: 1, radius: 0.08, tube: true },
  flood: { n: 6, radius: 0.2, tube: false },
};

/** alcance das luminárias (m): a luz vai a zero suavemente até aí (o shader só lê as que chegam) */
export function lampRange(info: HallInfo): number {
  return Math.max(12, info.eaves * 1.45);
}

/** janela de alcance (a mesma do shader): 1 perto, 0 a `range` */
export function rangeWindow(d: number, range: number): number {
  const q = d / range;
  const w = Math.max(0, 1 - q * q * q * q);
  return w * w;
}

/**
 * Iluminância no chão (lx por cd/m² de luminância das luminárias) no ponto (x, y, z), pelas
 * luminárias todas, com a distribuição e a janela de alcance do shader.
 */
export function directPerLuminance(info: HallInfo, x: number, y: number, z: number, range = lampRange(info)): number {
  let e = 0;
  for (const l of info.lamps) {
    const dx = l.x - x, dy = l.y - y, dz = l.z - z;
    if (dy <= 0) continue;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const w = rangeWindow(d, range);
    if (w <= 0) continue;
    const cos = dy / d;
    e += (lampArea(l) * Math.pow(cos, LAMP_PHOTOMETRY[l.kind].n) * cos * w) / Math.max(0.25, d * d);
  }
  return e;
}

/** pontos de amostra no meio do pavilhão (onde anda a pista), longe dos cantos */
export function hallSamples(info: HallInfo, n = 12, y = 0.3): [number, number, number][] {
  const c = Math.cos(info.rot), s = Math.sin(info.rot);
  const out: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const u = ((i + 0.5) / n - 0.5) * info.w * 0.8;
      const v = ((j + 0.5) / n - 0.5) * info.d * 0.8;
      out.push([info.cx + u * c + v * s, y, info.cz - u * s + v * c]);
    }
  }
  return out;
}

/**
 * Luminância das luminárias (cd/m²) para que a luz direta média no chão dê `lux` menos o que
 * o teto e as paredes (claros) devolvem.
 */
export function lampLuminanceFor(info: HallInfo, lux: number): number {
  if (!info.lamps.length) return 0;
  const pts = hallSamples(info);
  let sum = 0;
  for (const [x, y, z] of pts) sum += directPerLuminance(info, x, y, z);
  const perLum = sum / pts.length;
  const bounce = HALL.ceilFrac.value * info.albedo.floor * info.albedo.ceiling + 0.15 * HALL.wallFrac.value * info.albedo.wallHigh;
  return (lux * (1 - Math.min(0.5, bounce))) / Math.max(1e-6, perLum);
}

/**
 * Radiância média de cada superfície do pavilhão (unidades da cena, sem cor): a luz que
 * recebe × albedo / π.
 */
export function surfaceRadiance(info: HallInfo, lux: number): HallAlbedo {
  const a = info.albedo;
  const eWall = lux * HALL.wallFrac.value;
  const eCeil = lux * a.floor * HALL.ceilFrac.value;
  const k = UNIT / Math.PI;
  return { floor: lux * a.floor * k, wallLow: eWall * a.wallLow * k, wallHigh: eWall * a.wallHigh * k, ceiling: eCeil * a.ceiling * k };
}

// ---------------------------------------------------------------------------
// os pavilhões das pistas (puro: os construtores e os testes usam o mesmo)

/**
 * Pavilhão inteiro (TrackVenue.indoor, kart-indoor): campânulas LED ("UFO", Ø 0,45 m) numa
 * grelha de ~8 m, a 0,8 m abaixo do banzo das asnas; a cumeeira fica 2,4 m acima do beiral.
 */
export function fullHallInfo(hall: [number, number, number, number], height: number): HallInfo {
  const [x0, z0, x1, z1] = hall;
  const nx = Math.round((x1 - x0) / 8);
  const nz = Math.round((z1 - z0) / 8);
  const lattice: LampLattice = {
    ox: x0 + (x1 - x0) / nx / 2,
    oz: z0 + (z1 - z0) / nz / 2,
    rot: 0,
    su: (x1 - x0) / nx,
    sv: (z1 - z0) / nz,
    nu: nx,
    nv: nz,
    y: height - 0.82,
    kind: 'ledBay',
    su0: 0.4,
    sv0: 0.4,
  };
  return {
    kind: 'full',
    cx: (x0 + x1) / 2,
    cz: (z0 + z1) / 2,
    rot: 0,
    w: x1 - x0,
    d: z1 - z0,
    eaves: height,
    ridge: height + 2.4,
    wallBand: 2.4,
    floorTop: 5,
    cct: 4500,
    albedo: { floor: 0.14, wallLow: 0.05, wallHigh: 0.65, ceiling: 0.7 },
    lattice,
    lamps: latticeLamps(lattice),
  };
}


/**
 * Pavilhão parcial (TrackVenue.hall, Montijo): réguas fluorescentes de 1,5 m numa grelha de
 * ~6 m (ao longo do pavilhão) × 4 m, penduradas 0,57 m abaixo do beiral.
 */
export function partialHallInfo(h: HallDef): HallInfo {
  const W = h.w, D = h.d, H = h.height;
  const rot = hallRotation(h);
  // filas centradas no vão (a primeira e a última a meio passo das paredes)
  const nu = Math.max(1, Math.round(W / 6));
  const nv = Math.max(1, Math.round(D / 4));
  const [ox, oz] = hallWorld(h, W / nu / 2, D / nv / 2);
  const lattice: LampLattice = { ox, oz, rot, su: W / nu, sv: D / nv, nu, nv, y: H - 0.57, kind: 'tube', su0: 1.5, sv0: 0.28 };
  const [cx, cz] = hallWorld(h, W / 2, D / 2);
  return {
    kind: 'partial',
    cx,
    cz,
    rot,
    w: W,
    d: D,
    eaves: H,
    ridge: H + 1.6,
    wallBand: 2.4,
    floorTop: 0,
    cct: 5800,
    albedo: { floor: 0.16, wallLow: 0.05, wallHigh: 0.6, ceiling: 0.7 },
    lattice,
    lamps: latticeLamps(lattice),
  };
}
