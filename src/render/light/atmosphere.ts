/**
 * Atmosfera física (sem three, testável em node): dispersão de Rayleigh (ar),
 * Mie (aerossóis, neblina) e absorção do ozono numa atmosfera esférica com
 * densidades exponenciais — os coeficientes de Bruneton/Hillaire.
 *
 * Daqui sai tudo o que é luz natural, para o sol, o céu, os reflexos e a
 * neblina serem a mesma coisa vista de lados diferentes:
 *
 *  - cor e iluminância do sol no chão (espectral, 31 comprimentos de onda,
 *    integrada com as funções do observador CIE 1931 → sRGB linear);
 *  - tabela do céu (radiância por direção, dispersão simples + uma
 *    aproximação barata da múltipla), calculada no CPU em ~10 ms;
 *  - irradiância do céu no chão (para o ressalto da relva e a neblina).
 *
 * Unidades: tudo em "relativo", isto é luminância (cd/m²) ou iluminância (lx)
 * vezes `UNIT` = 1 / (1,2 · 2^EV_BASE). Com EV100 = EV_BASE (a regra do
 * "sunny 16"), o valor 1 é o branco de saturação da câmara: o renderer e o
 * tone mapping trabalham perto de 1 e a meia-precisão (half float) chega.
 */

/** EV100 de referência (dia de sol limpo, regra do sunny 16) */
export const EV_BASE = 15;
/** cd/m² (ou lx) → unidades da cena */
export const UNIT = 1 / (1.2 * Math.pow(2, EV_BASE));
/** iluminância do sol no topo da atmosfera (lx; constante solar luminosa) */
export const SUN_TOA_LUX = 128000;

const EARTH_R = 6360e3;
const ATMO_R = 6460e3;
/** altitude da câmara (m): um recinto perto do nível do mar */
const VIEW_H = 100;

const H_R = 8000;
const H_M = 1200;
/** Rayleigh a 680/550/440 nm (1/m, ao nível do mar) */
const RAYLEIGH_RGB = [5.802e-6, 13.558e-6, 33.1e-6];
/** ozono (1/m no pico, a 25 km) */
const OZONE_RGB = [0.65e-6, 1.881e-6, 0.085e-6];
/** Mie de referência (ar muito limpo; a turbidez multiplica) */
const MIE_SCATTER = 3.996e-6;
const MIE_EXT = 4.44e-6;

export interface AtmosphereParams {
  /** multiplica os aerossóis (1 = ar muito limpo, 3–6 = verão com neblina) */
  turbidity: number;
  /** multiplica o ozono (1 = normal) */
  ozone: number;
  /** anisotropia do Mie (0,76–0,85: halo à volta do sol) */
  mieG: number;
  /** ganho da aproximação da dispersão múltipla (0 = só simples) */
  multiScatter: number;
  /** albedo médio do chão (relva + asfalto + terra) em sRGB linear */
  groundAlbedo: [number, number, number];
}

export const DEFAULT_ATMOSPHERE: AtmosphereParams = {
  turbidity: 3,
  ozone: 1,
  mieG: 0.8,
  multiScatter: 0.5,
  groundAlbedo: [0.09, 0.11, 0.06],
};

type RGB = [number, number, number];

function densities(h: number): [number, number, number] {
  const r = Math.exp(-h / H_R);
  const m = Math.exp(-h / H_M);
  const o = Math.max(0, 1 - Math.abs(h - 25000) / 15000);
  return [r, m, o];
}

/** distância até sair da esfera de raio R, a partir de raio r com cos zenital mu (−1 se não sai) */
function rayExit(r: number, mu: number, R: number): number {
  const b = r * mu;
  const c = r * r - R * R;
  const d = b * b - c;
  if (d < 0) return -1;
  return -b + Math.sqrt(d);
}

/** o raio bate no chão? devolve a distância (ou −1) */
function rayGround(r: number, mu: number): number {
  if (mu >= 0) return -1;
  const b = r * mu;
  const d = b * b - (r * r - EARTH_R * EARTH_R);
  if (d < 0) return -1;
  return -b - Math.sqrt(d);
}

/** profundidades óticas integradas (Rayleigh, Mie, ozono) de um ponto (raio r, cos mu) até ao topo */
function opticalDepth(r: number, mu: number, steps = 12): [number, number, number] | null {
  if (rayGround(r, mu) > 0) return null;
  const len = rayExit(r, mu, ATMO_R);
  if (len <= 0) return [0, 0, 0];
  let dr = 0;
  let dm = 0;
  let dz = 0;
  const ds = len / steps;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * ds;
    const h = Math.sqrt(r * r + t * t + 2 * r * mu * t) - EARTH_R;
    const [a, b, c] = densities(h);
    dr += a * ds;
    dm += b * ds;
    dz += c * ds;
  }
  return [dr, dm, dz];
}

function transmittanceRGB(depth: [number, number, number] | null, p: AtmosphereParams): RGB {
  if (!depth) return [0, 0, 0];
  const [dr, dm, dz] = depth;
  const me = MIE_EXT * p.turbidity;
  return [0, 1, 2].map((k) => Math.exp(-(RAYLEIGH_RGB[k] * dr + me * dm + OZONE_RGB[k] * p.ozone * dz))) as RGB;
}

// ── espectral (só para o sol: a cor de que tudo depende) ─────────────────────

const LAMBDAS = Array.from({ length: 31 }, (_, i) => 400 + i * 10);

function g(x: number, mu: number, s1: number, s2: number): number {
  const t = (x - mu) / (x < mu ? s1 : s2);
  return Math.exp(-0.5 * t * t);
}

/** funções do observador CIE 1931 (aproximação de Wyman, Sloan e Shirley 2013) */
function cie(l: number): RGB {
  const x = 1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2);
  const y = 0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1);
  const z = 1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8);
  return [x, y, z];
}

/** corpo negro (forma espectral, sem escala) */
function planck(lnm: number, T: number): number {
  const l = lnm * 1e-9;
  return 1 / (Math.pow(l, 5) * (Math.exp(0.014388 / (l * T)) - 1));
}

function xyzToLinearSRGB([X, Y, Z]: RGB): RGB {
  return [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.204 * Y + 1.057 * Z];
}

/** temperatura de cor correlacionada (McCamy) a partir de XYZ */
export function cctFromXYZ([X, Y, Z]: RGB): number {
  const s = X + Y + Z;
  const x = X / s;
  const y = Y / s;
  const n = (x - 0.332) / (0.1858 - y);
  return 449 * n * n * n + 3525 * n * n + 6823.3 * n + 5520.33;
}

/** temperatura de cor de um RGB linear (sRGB/Rec.709) */
export function cctFromLinearSRGB([r, g2, b]: RGB): number {
  const X = 0.4124 * r + 0.3576 * g2 + 0.1805 * b;
  const Y = 0.2126 * r + 0.7152 * g2 + 0.0722 * b;
  const Z = 0.0193 * r + 0.1192 * g2 + 0.9505 * b;
  return cctFromXYZ([X, Y, Z]);
}

export const luminance = (c: ArrayLike<number>): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Mie (1/m) a um comprimento de onda: Ångström α = 1,3, normalizado a 550 nm */
const mieAt = (l: number) => Math.pow(550 / l, 1.3);
/** Rayleigh ∝ λ^−4 (normalizado aos 33,1e-6 dos 440 nm) */
const rayleighAt = (l: number) => 33.1e-6 * Math.pow(440 / l, 4);
/** banda de Chappuis do ozono (pico ~600 nm) */
const ozoneAt = (l: number) => 1.9e-6 * Math.exp(-Math.pow((l - 595) / 75, 2)) + 0.02e-6;

export interface SunLight {
  /** cor no chão em sRGB linear, normalizada a luminância 1 */
  color: RGB;
  /** iluminância num plano perpendicular ao sol, no chão (lx) */
  lux: number;
  /** temperatura de cor (K) */
  cct: number;
  /** cor do sol no topo da atmosfera (sRGB linear, luminância 1) */
  toaColor: RGB;
}

/** luz do sol no chão para uma elevação (rad), pelo espectro × transmitância da atmosfera */
export function sunLight(elevation: number, p: AtmosphereParams = DEFAULT_ATMOSPHERE): SunLight {
  const r = EARTH_R + VIEW_H;
  const depth = opticalDepth(r, Math.sin(elevation), 48);
  const toa: RGB = [0, 0, 0];
  const gnd: RGB = [0, 0, 0];
  for (const l of LAMBDAS) {
    const e = planck(l, 5778);
    const t = depth ? Math.exp(-(rayleighAt(l) * depth[0] + MIE_EXT * p.turbidity * mieAt(l) * depth[1] + ozoneAt(l) * p.ozone * depth[2])) : 0;
    const c = cie(l);
    for (let k = 0; k < 3; k++) {
      toa[k] += e * c[k];
      gnd[k] += e * t * c[k];
    }
  }
  const ratio = gnd[1] / toa[1];
  const rgbT = xyzToLinearSRGB(toa);
  const rgbG = xyzToLinearSRGB(gnd);
  const lt = luminance(rgbT);
  const lg = Math.max(1e-9, luminance(rgbG));
  return {
    color: rgbG.map((v) => Math.max(0, v / lg)) as RGB,
    lux: SUN_TOA_LUX * ratio,
    cct: gnd[1] > 0 ? cctFromXYZ(gnd) : 0,
    toaColor: rgbT.map((v) => v / lt) as RGB,
  };
}

// ── tabela do céu ────────────────────────────────────────────────────────────

/** largura (azimute relativo ao sol, 0..π) e altura (elevação −90°..90°, mais fina no horizonte) */
export const SKY_W = 48;
export const SKY_H = 64;

/** elevação (rad) da linha v (0..1) da tabela; o horizonte fica a meio e tem mais linhas */
export function skyRowElevation(v: number): number {
  const s = 2 * v - 1;
  return Math.sign(s) * s * s * (Math.PI / 2);
}

export interface SkyTable {
  /** Rayleigh (com fase) + dispersão múltipla + chão, RGB por texel (unidades da cena) */
  rayleigh: Float32Array;
  /** Mie sem a fase (o shader aplica-a: o halo do sol fica nítido) */
  mie: Float32Array;
  /** radiância no zénite (unidades da cena), com a fase do Mie */
  zenith: RGB;
  /** irradiância do céu num plano horizontal (unidades da cena) */
  skyIrradiance: RGB;
  /** iluminância do sol direto num plano horizontal (unidades da cena, RGB) */
  sunIrradiance: RGB;
  /** radiância média do céu à altura do horizonte (sem a fase do Mie: isotrópica) */
  horizonAmbient: RGB;
  /** Mie à altura do horizonte, sem fase (média no azimute) */
  horizonMie: RGB;
}

export function phaseRayleigh(mu: number): number {
  return (3 / (16 * Math.PI)) * (1 + mu * mu);
}

/** Cornette-Shanks (Henyey-Greenstein corrigida), como no shader */
export function phaseMie(mu: number, gg: number): number {
  const g2 = gg * gg;
  const k = (3 / (8 * Math.PI)) * ((1 - g2) / (2 + g2));
  return (k * (1 + mu * mu)) / Math.pow(1 + g2 - 2 * gg * mu, 1.5);
}

/**
 * Calcula a tabela do céu para a direção do sol `sun` (unitária, y para cima)
 * já multiplicada por `wb` (balanço de brancos da câmara, RGB) e por `UNIT`.
 */
export function buildSkyTable(sun: { x: number; y: number; z: number }, p: AtmosphereParams, wb: RGB = [1, 1, 1]): SkyTable {
  const r0 = EARTH_R + VIEW_H;
  const sunMuZ = sun.y;
  const sunHorizLen = Math.hypot(sun.x, sun.z);
  const sl = sunLight(Math.asin(Math.max(-1, Math.min(1, sun.y))), p);
  const E0: RGB = [0, 1, 2].map((k) => SUN_TOA_LUX * UNIT * sl.toaColor[k] * wb[k]) as RGB;
  const ms = MIE_SCATTER * p.turbidity;
  const me = MIE_EXT * p.turbidity;
  const rayleigh = new Float32Array(SKY_W * SKY_H * 3);
  const mie = new Float32Array(SKY_W * SKY_H * 3);
  const STEPS = 28;
  // sol no chão (para o reflexo do chão nas linhas de baixo)
  const tSunGround = transmittanceRGB(opticalDepth(r0, sunMuZ, 24), p);
  const sunIrr: RGB = [0, 1, 2].map((k) => E0[k] * tSunGround[k] * Math.max(0, sunMuZ)) as RGB;

  const march = (dir: [number, number, number], groundIrr: RGB | null, outR: number[], outM: number[]) => {
    const mu = dir[1];
    const tg = rayGround(r0, mu);
    const len = tg > 0 ? tg : rayExit(r0, mu, ATMO_R);
    const cosSun = dir[0] * sun.x + dir[1] * sun.y + dir[2] * sun.z;
    const pr = phaseRayleigh(cosSun);
    const accR = [0, 0, 0];
    const accM = [0, 0, 0];
    let dR = 0;
    let dM = 0;
    let dO = 0;
    let tPrev = 0;
    for (let i = 0; i < STEPS; i++) {
      // passos mais curtos perto da câmara (o ar é mais denso em baixo)
      const f = (i + 1) / STEPS;
      const t = len * f * f;
      const ds = t - tPrev;
      const tm = (t + tPrev) / 2;
      tPrev = t;
      const px = dir[0] * tm;
      const py = r0 + dir[1] * tm;
      const pz = dir[2] * tm;
      const rr = Math.sqrt(px * px + py * py + pz * pz);
      const h = rr - EARTH_R;
      const [a, b, c] = densities(h);
      dR += a * ds;
      dM += b * ds;
      dO += c * ds;
      // sol visto deste ponto: cos zenital local
      const muS = (px * sun.x + py * sun.y + pz * sun.z) / rr;
      const ts = transmittanceRGB(opticalDepth(rr, muS, 8), p);
      for (let k = 0; k < 3; k++) {
        const tv = Math.exp(-(RAYLEIGH_RGB[k] * dR + me * dM + OZONE_RGB[k] * p.ozone * dO));
        const light = E0[k] * ts[k] * tv * ds;
        // múltipla (aproximação): fonte isotrópica proporcional à luz que chega ao ponto
        const msTerm = (p.multiScatter / (4 * Math.PI)) * (RAYLEIGH_RGB[k] * a + ms * b);
        accR[k] += light * (RAYLEIGH_RGB[k] * a * pr + msTerm);
        accM[k] += light * ms * b;
      }
    }
    if (tg > 0 && groundIrr) {
      // chão lambertiano no fim do raio
      for (let k = 0; k < 3; k++) {
        const tv = Math.exp(-(RAYLEIGH_RGB[k] * dR + me * dM + OZONE_RGB[k] * p.ozone * dO));
        accR[k] += ((tv * p.groundAlbedo[k]) / Math.PI) * groundIrr[k];
      }
    }
    for (let k = 0; k < 3; k++) {
      outR[k] = accR[k];
      outM[k] = accM[k];
    }
  };

  // eixo do azimute 0 = para o sol (no plano horizontal)
  const ax = sunHorizLen > 1e-5 ? sun.x / sunHorizLen : 1;
  const az = sunHorizLen > 1e-5 ? sun.z / sunHorizLen : 0;
  const bx = -az;
  const bz = ax;
  const oR = [0, 0, 0];
  const oM = [0, 0, 0];
  const dirOf = (i: number, j: number): [number, number, number] => {
    const phi = (i / (SKY_W - 1)) * Math.PI;
    const el = skyRowElevation((j + 0.5) / SKY_H);
    const ce = Math.cos(el);
    return [ce * (Math.cos(phi) * ax + Math.sin(phi) * bx), Math.sin(el), ce * (Math.cos(phi) * az + Math.sin(phi) * bz)];
  };
  // 1.º passo: metade de cima (o céu)
  const half = SKY_H / 2;
  for (let j = half; j < SKY_H; j++) {
    for (let i = 0; i < SKY_W; i++) {
      march(dirOf(i, j), null, oR, oM);
      const o = (j * SKY_W + i) * 3;
      for (let k = 0; k < 3; k++) {
        rayleigh[o + k] = oR[k];
        mie[o + k] = oM[k];
      }
    }
  }
  // irradiância do céu no plano horizontal (integral do hemisfério de cima)
  const skyIrr: RGB = [0, 0, 0];
  const horizonAmbient: RGB = [0, 0, 0];
  const horizonMie: RGB = [0, 0, 0];
  for (let j = half; j < SKY_H; j++) {
    const v0 = (j - half) / half;
    const v1 = (j + 1 - half) / half;
    const e0 = v0 * v0 * (Math.PI / 2);
    const e1 = v1 * v1 * (Math.PI / 2);
    // ∫cos(zén) dΩ da faixa, repartido pelas colunas (cada coluna cobre 2·Δφ: os dois lados do sol)
    const band = (Math.sin(e1) ** 2 - Math.sin(e0) ** 2) * Math.PI;
    for (let i = 0; i < SKY_W; i++) {
      const w = (i === 0 || i === SKY_W - 1 ? 0.5 : 1) / (SKY_W - 1);
      const d = dirOf(i, j);
      const pm = phaseMie(d[0] * sun.x + d[1] * sun.y + d[2] * sun.z, p.mieG);
      const o = (j * SKY_W + i) * 3;
      for (let k = 0; k < 3; k++) {
        skyIrr[k] += band * w * (rayleigh[o + k] + mie[o + k] * pm);
        if (j === half) {
          horizonAmbient[k] += w * rayleigh[o + k];
          horizonMie[k] += w * mie[o + k];
        }
      }
    }
  }
  // 2.º passo: metade de baixo (ar até ao chão + chão iluminado pelo sol e pelo céu)
  const groundIrr: RGB = [0, 1, 2].map((k) => sunIrr[k] + skyIrr[k]) as RGB;
  for (let j = 0; j < half; j++) {
    for (let i = 0; i < SKY_W; i++) {
      march(dirOf(i, j), groundIrr, oR, oM);
      const o = (j * SKY_W + i) * 3;
      for (let k = 0; k < 3; k++) {
        rayleigh[o + k] = oR[k];
        mie[o + k] = oM[k];
      }
    }
  }
  const zd: [number, number, number] = [0, 1, 0];
  march(zd, null, oR, oM);
  const pmz = phaseMie(sun.y, p.mieG);
  const zenith: RGB = [0, 1, 2].map((k) => oR[k] + oM[k] * pmz) as RGB;
  return { rayleigh, mie, zenith, skyIrradiance: skyIrr, sunIrradiance: sunIrr, horizonAmbient, horizonMie };
}

/** balanço de brancos: ganhos RGB que tornam `light` neutro, misturados com 1 por `amount` (0..1) */
export function whiteBalanceGains(light: RGB, amount: number): RGB {
  const l = luminance(light);
  return light.map((c) => {
    const full = l / Math.max(1e-6, c);
    return Math.pow(full, amount);
  }) as RGB;
}
