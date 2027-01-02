import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { tune, type TuneParam } from '../kart/tuning';
import { SUN_DIR, type SkySystem } from '../sky';
import { buildSkyTable, DEFAULT_ATMOSPHERE, EV_BASE, luminance, sunLight, UNIT, whiteBalanceGains, type AtmosphereParams, type SkyTable } from './atmosphere';
import { CLASSIC_FOG, installAerialPerspective } from './aerial';
import { afternoonHourFor } from './solar';
import { installToneMapping } from './toneMapping';

/**
 * Luz natural toda a partir da mesma atmosfera (atmosphere.ts):
 *
 *  - sol: cor e iluminância pela transmitância do ar à elevação de `SUN_DIR`;
 *  - céu: tabela de radiância (o céu visível e as nuvens);
 *  - IBL: PMREM desse céu (com o chão a refletir sol + céu no hemisfério de
 *    baixo = o ressalto de luz, a aproximação de iluminação global), com
 *    `environmentIntensity` = 1 (as unidades já batem certo: nada de 0,75 à mão);
 *  - neblina: perspetiva aérea com o mesmo sol, o mesmo céu e a extinção do ar;
 *  - câmara: EV100 fixo (sunny 16) + compensação, balanço de brancos "luz do
 *    dia" e tone mapping fílmico (toneMapping.ts).
 *
 * As sombras ficam só com o céu e o ressalto (sem HemisphereLight a somar uma
 * luz ambiente extra por cima do IBL — era o que deixava as sombras claras).
 * A oclusão do céu (AO, agente B) deve multiplicar só a luz indireta
 * (`reflectedLight.indirectDiffuse/indirectSpecular`, como o aomap do three),
 * nunca o sol direto.
 *
 * Os parâmetros estão no painel `?tune` ("luz · sol", "luz · céu", "luz · IBL",
 * "luz · exposição"); mexer neles refaz a tabela e o PMREM (~40 ms) passado
 * um instante. A direção do sol não se afina aqui (`?sun=HH:MM`): as sombras
 * pintadas e as cascatas leem-na no arranque.
 */

const T = {
  sunScale: tune('luz · sol', 'intensidade (× física)', 1, 0.3, 2, 0.01),
  turbidity: tune('luz · céu', 'turbidez (aerossóis)', 2.5, 1, 8, 0.05),
  ozone: tune('luz · céu', 'ozono (×)', 1, 0, 3, 0.05),
  mieG: tune('luz · céu', 'halo do sol (Mie g)', 0.8, 0.5, 0.95, 0.005),
  multi: tune('luz · céu', 'dispersão múltipla', 1.2, 0, 3, 0.05),
  visibility: tune('luz · céu', 'visibilidade (km)', 14, 2, 80, 0.5),
  groundAlbedo: tune('luz · céu', 'albedo do chão', 0.1, 0.03, 0.3, 0.005),
  cloudSun: tune('luz · céu', 'nuvens: luz do sol', 0.12, 0.02, 0.4, 0.005),
  iblIntensity: tune('luz · IBL', 'intensidade (× física)', 1, 0, 2, 0.01),
  ev100: tune('luz · exposição', 'EV100 da câmara', EV_BASE, 12, 17, 0.05),
  compensation: tune('luz · exposição', 'compensação (EV)', 1.15, -2, 2, 0.05),
  whiteBalance: tune('luz · exposição', 'balanço de brancos (0–1)', 0.9, 0, 1, 0.01),
};

/** os parâmetros que obrigam a refazer o céu (os outros leem-se em cada frame) */
/** pista coberta: intensidade do ambiente de sala (RoomEnvironment) nas unidades da cena */
const INDOOR_IBL = tune('luz · IBL', 'pavilhão (ambiente de sala)', 0.08, 0, 1, 0.005);
/**
 * pavilhão parcial: fração do céu que ainda ilumina à porta, quando o ambiente passa do céu
 * para o de sala (a troca faz-se aí, com as duas luzes parecidas)
 */
const DOOR_SKY = tune('luz · IBL', 'pavilhão parcial: céu à porta', 0.3, 0.02, 1, 0.01);

const REBUILD: TuneParam[] = [T.sunScale, T.turbidity, T.ozone, T.mieG, T.multi, T.groundAlbedo, T.cloudSun, T.iblIntensity, T.whiteBalance];

/** intensidade dos mapas de ambiente nos materiais (unidades físicas: 1) */
export const ENV_INTENSITY = 1;

/** resumo para depuração e para a documentação */
export interface LightSummary {
  sunElevationDeg: number;
  solarHour: number;
  sunLux: number;
  sunCct: number;
  skyLux: number;
  zenithCdM2: number;
  exposure: number;
  /** ms para refazer a tabela do céu + o PMREM (CPU) */
  rebuildMs: number;
}

function scaleTable(t: SkyTable, wb: [number, number, number]): SkyTable {
  const sc = (a: Float32Array) => a.map((v, i) => v * wb[i % 3]);
  const s3 = (c: [number, number, number]) => c.map((v, k) => v * wb[k]) as [number, number, number];
  return {
    rayleigh: sc(t.rayleigh),
    mie: sc(t.mie),
    zenith: s3(t.zenith),
    skyIrradiance: s3(t.skyIrradiance),
    sunIrradiance: s3(t.sunIrradiance),
    horizonAmbient: s3(t.horizonAmbient),
    horizonMie: s3(t.horizonMie),
  };
}

export class LightRig {
  private signature = '';
  private pendingAt = -1;
  private table: SkyTable | null = null;
  summary: LightSummary | null = null;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly sky: SkySystem,
    private readonly sun: THREE.DirectionalLight,
  ) {
    renderer.toneMapping = installToneMapping();
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.rebuild(true);
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('lightdebug')) {
      console.log('LUZ', JSON.stringify(this.summary));
    }
  }

  private params(): AtmosphereParams {
    const a = T.groundAlbedo.value;
    // relva + asfalto + terra: um pouco mais de verde
    return { ...DEFAULT_ATMOSPHERE, turbidity: T.turbidity.value, ozone: T.ozone.value, mieG: T.mieG.value, multiScatter: T.multi.value, groundAlbedo: [a * 0.9, a * 1.1, a * 0.6] };
  }

  /** recalcula o sol, o céu, o PMREM e a neblina (no arranque e quando os parâmetros mudam) */
  private rebuild(first = false): void {
    const t0 = performance.now();
    this.signature = REBUILD.map((p) => p.value).join(',');
    const p = this.params();
    const elevation = Math.asin(Math.max(-1, Math.min(1, SUN_DIR.y)));
    const sl = sunLight(elevation, p);
    // 1.º sem balanço de brancos, para saber a cor da luz global (sol + céu num plano horizontal)
    const raw = buildSkyTable(SUN_DIR, p);
    const global: [number, number, number] = [0, 1, 2].map((k) => raw.sunIrradiance[k] + raw.skyIrradiance[k]) as [number, number, number];
    const wb = whiteBalanceGains(global, T.whiteBalance.value);
    // a tabela é linear na luz do sol, canal a canal: o balanço de brancos é só uma escala
    const table = scaleTable(raw, wb);
    this.table = table;

    // sol: iluminância normal ao sol (lx → unidades da cena), cor física × balanço de brancos
    const sunE = sl.lux * UNIT * T.sunScale.value;
    const sc = sl.color.map((c, k) => c * wb[k]);
    const sl2 = luminance(sc);
    this.sun.color.setRGB(sc[0] / sl2, sc[1] / sl2, sc[2] / sl2, THREE.LinearSRGBColorSpace);
    this.sun.intensity = sunE;

    // céu visível: disco do sol (E/Ω, limitado) e luz das nuvens
    const omega = Math.PI * 0.0093 * 0.0093;
    const disc = new THREE.Vector3(sc[0], sc[1], sc[2]).multiplyScalar((Math.min(sunE / omega, 20000) / sl2) / 1.27);
    const cloudSun = new THREE.Vector3(sc[0], sc[1], sc[2]).multiplyScalar((sunE / sl2) * T.cloudSun.value);
    this.sky.setTable(table, p.mieG, disc, cloudSun);
    this.sky.applyEnvironment(this.renderer, this.scene, T.iblIntensity.value);
    this.skyEnv = this.scene.environment;
    if (this.indoor && this.roomEnv) {
      this.scene.environment = this.roomEnv.texture;
      this.scene.environmentIntensity = INDOOR_IBL.value;
    } else if (this.mix > 0) this.applyMix();

    // neblina física (perspetiva aérea)
    if (first) {
      installAerialPerspective({
        sunDir: SUN_DIR.clone(),
        sunTint: [sc[0] / sl2, sc[1] / sl2, sc[2] / sl2],
        betaR: [5.802e-6, 13.558e-6, 33.1e-6].map((b) => b * Math.exp(-100 / 8000)) as [number, number, number],
        mieG: p.mieG,
      });
      this.scene.fog = CLASSIC_FOG ? new THREE.Fog('#c4d3df', 70, 480) : new THREE.Fog(0xffffff, 0, 0);
    }
    this.applyFog();

    const hour = afternoonHourFor(elevation);
    this.summary = {
      sunElevationDeg: (elevation * 180) / Math.PI,
      solarHour: Math.round(hour * 100) / 100,
      sunLux: Math.round(sl.lux * T.sunScale.value),
      sunCct: Math.round(sl.cct),
      skyLux: Math.round(luminance(raw.skyIrradiance) / UNIT),
      zenithCdM2: Math.round(luminance(raw.zenith) / UNIT),
      exposure: this.exposure(),
      rebuildMs: Math.round(performance.now() - t0),
    };
  }

  /** atualiza os uniforms da neblina (reaproveitados do THREE.Fog — ver aerial.ts) */
  private applyFog(): void {
    const fog = this.scene.fog;
    if (!(fog instanceof THREE.Fog) || CLASSIC_FOG || !this.table) return;
    const t = this.table;
    // β total a 550 nm pela visibilidade (Koschmieder: 3,912 / V), sem o Rayleigh
    const beta = Math.max(0, 3.912 / (T.visibility.value * 1000) - 13.558e-6);
    // luz do céu dispersa (isotrópica): média da esfera = metade céu (E/π) e metade chão (ρ·E/π)
    const a = (k: number) => 0.5 * (t.skyIrradiance[k] / Math.PI) + (0.5 * T.groundAlbedo.value * (t.sunIrradiance[k] + t.skyIrradiance[k])) / Math.PI;
    fog.color.setRGB(a(0), a(1), a(2), THREE.LinearSRGBColorSpace);
    fog.near = beta;
    fog.far = this.sun.intensity;
  }

  /** exposição da câmara: EV100 fixo (as unidades da cena já estão em EV_BASE) + compensação */
  private exposure(): number {
    return Math.pow(2, EV_BASE - T.ev100.value + T.compensation.value);
  }

  /**
   * Pista coberta: a luz ambiente (IBL) passa a ser a de uma sala (RoomEnvironment: paredes
   * claras e painéis de luz por cima) em vez do céu com o chão verde — dentro de um pavilhão,
   * as faces viradas para baixo não apanham o verde da relva nem o chão o azul do céu. O sol
   * continua (entra pelas clarabóias); a exposição automática compensa a luz mais fraca.
   */
  setIndoor(on: boolean): void {
    if (on === this.indoor) return;
    this.indoor = on;
    if (!on) {
      this.roomEnv?.dispose();
      this.roomEnv = null;
      this.mix = 0;
      this.sky.applyEnvironment(this.renderer, this.scene, T.iblIntensity.value);
      this.skyEnv = this.scene.environment;
      return;
    }
    this.buildRoomEnv();
    this.scene.environment = this.roomEnv!.texture;
    this.scene.environmentIntensity = INDOOR_IBL.value;
  }

  /**
   * Pavilhão parcial (TrackVenue.hall): 0 = fora (céu), 1 = dentro (ambiente de sala). Até
   * meio o céu vai-se atenuando (as paredes e a cobertura tapam-no); daí para dentro é a sala.
   * A adaptação do olho (post/eyeAdaptation) trata da exposição.
   */
  setIndoorMix(f: number): void {
    if (this.indoor) return;
    const v = Math.max(0, Math.min(1, f));
    if (Math.abs(v - this.mix) < 1e-3 && !(v === 0 && this.mix !== 0)) return;
    this.mix = v;
    this.applyMix();
  }

  private applyMix(): void {
    const f = this.mix;
    if (f >= 0.5) {
      if (!this.roomEnv) this.buildRoomEnv();
      this.scene.environment = this.roomEnv!.texture;
      // à porta, a sala recebe ainda um pouco mais de luz (a que entra pela abertura)
      this.scene.environmentIntensity = INDOOR_IBL.value * (1 + (1 - f) * 2 * 0.6);
    } else {
      this.scene.environment = this.skyEnv;
      this.scene.environmentIntensity = T.iblIntensity.value * (1 + (DOOR_SKY.value - 1) * f * 2);
    }
  }

  private buildRoomEnv(): void {
    if (this.roomEnv) return;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    // as paredes da sala são MeshLambertMaterial: sem o AO/SSR do gancho de luz (aoHook.ts), que
    // usa vViewPosition e o Lambert deste three não declara (o shader não compilava)
    room.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) {
        m.defines = { ...m.defines, LB_NO_AO: '' };
        m.needsUpdate = true;
      }
    });
    this.roomEnv = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
  }
  private indoor = false;
  /** pavilhão parcial: quanto a câmara está dentro (0–1) */
  private mix = 0;
  private skyEnv: THREE.Texture | null = null;
  private roomEnv: THREE.WebGLRenderTarget | null = null;

  /** em cada frame: exposição e neblina ao vivo; o céu refaz-se se os parâmetros mudaram */
  update(): void {
    this.renderer.toneMappingExposure = this.exposure();
    this.applyFog();
    const sig = REBUILD.map((p) => p.value).join(',');
    if (sig !== this.signature) {
      const now = performance.now();
      if (this.pendingAt < 0) this.pendingAt = now + 250;
      else if (now >= this.pendingAt) {
        this.pendingAt = -1;
        this.rebuild();
      }
    }
  }
}
