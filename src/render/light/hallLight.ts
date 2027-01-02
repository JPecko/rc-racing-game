import * as THREE from 'three';
import { tune } from '../kart/tuning';
import { luminance, UNIT, whiteBalanceGains } from './atmosphere';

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
  /** altura a que acaba o bloco escuro das paredes */
  wallBand: number;
  /** temperatura de cor das luminárias (K) */
  cct: number;
  albedo: HallAlbedo;
  lamps: HallLamp[];
}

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

/** área de cada tipo de luminária que emite (m²) — para a luminância a partir do fluxo */
export function lampArea(l: HallLamp): number {
  return l.sx * l.sz;
}

/**
 * Luminância das luminárias (cd/m²) para que a iluminância média no chão seja `lux`: soma
 * da luz direta de todas em pontos de uma grelha sobre o chão do pavilhão (faces lambertianas
 * viradas para baixo), mais a luz do teto e das paredes (estimada).
 */
export function lampLuminanceFor(info: HallInfo, lux: number): number {
  if (!info.lamps.length) return 0;
  const c = Math.cos(info.rot), s = Math.sin(info.rot);
  let sum = 0;
  let n = 0;
  const N = 12;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      // só o meio do pavilhão (onde anda a pista), longe dos cantos
      const u = (((i + 0.5) / N) - 0.5) * info.w * 0.8;
      const v = (((j + 0.5) / N) - 0.5) * info.d * 0.8;
      const x = info.cx + u * c + v * s;
      const z = info.cz - u * s + v * c;
      let e = 0;
      for (const l of info.lamps) {
        const dx = l.x - x, dy = l.y - 0.3, dz = l.z - z;
        const r2 = dx * dx + dy * dy + dz * dz;
        const cos = dy / Math.sqrt(r2);
        e += (lampArea(l) * cos * cos) / r2;
      }
      sum += e;
      n++;
    }
  }
  const perLum = sum / n;
  // o teto e as paredes (claros) devolvem uma parte: o direto só tem de dar o resto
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
