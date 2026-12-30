/**
 * Estragos dos pneus: a lógica pura (sem three.js nem GPU, testável em Node com
 * `npm run ground-damage-test`).
 *
 * O chão é uma grelha de texels em espaço do mundo (lado `texel` m), guardada em
 * ladrilhos de N×N que só existem onde já houve estragos (um kartódromo inteiro a
 * 4 cm/px não cabia numa textura só). Cada ladrilho tem mais um texel à volta (a
 * "margem", cópia dos vizinhos) para a filtragem bilinear não fazer costuras no
 * atlas da GPU. Por texel:
 *   R relva calcada (0..1)            G relva arrancada / terra revolvida (0..1)
 *   B profundidade do sulco (0..1)    A material solto espalhado (0..1)
 *   dx, dz direção (média) das passagens, para deitar as lâminas
 *
 * Carimbo, por roda e por imagem (ver `stampWheel`):
 *  - cada passagem varre o retângulo que a zona de contacto percorreu desde a imagem
 *    anterior (sem tampas: os troços encadeiam-se sem contar duas vezes o mesmo
 *    sítio, por isso o resultado não depende da taxa de imagens). A largura varrida é
 *    a do pneu projetada na direção do movimento: de lado (pião, derrapagem) a zona
 *    de contacto varre largura + comprimento.
 *  - carga relativa (p): calca a relva (R) e compacta o solo (B ∝ p²).
 *  - deslize (s): a partir de perto do pico o pneu corta e arranca a relva (G) e
 *    lavra o solo (B), mais com velocidade; o material sai para os lados (A), mais
 *    para o lado para onde o carro escorrega.
 *  - roda a patinar quase parada: cava no mesmo sítio, por tempo (burnout).
 *  - piso: relva (turfa resiste até ser arrancada), terra batida (dura: pouco sulco),
 *    terra solta (sulcos fundos e muito material solto); asfalto, alcatifa e
 *    corretores não marcam.
 *  - passagens repetidas acumulam (com saturação); só a relva calcada volta a
 *    levantar-se, muito devagar e nunca por inteiro. Nada mais recupera na sessão.
 */

export type DamageMaterialId = 'grass' | 'clay' | 'looseDirt';

/** como cada piso reage aos pneus */
export interface DamageMaterial {
  /** tem relva por cima (calca-se e arranca-se) */
  turf: boolean;
  /** quanto o solo cede (sulco) */
  soft: number;
  /** quanto revolve/arranca a deslizar */
  tear: number;
  /** quanto revolve só a rolar (terra solta: o pneu enterra-se sempre um pouco) */
  rollTear: number;
  /** quanto material solto atira para os lados */
  loose: number;
}

export const DAMAGE_MATERIALS: Record<DamageMaterialId, DamageMaterial> = {
  grass: { turf: true, soft: 0.55, tear: 0.7, rollTear: 0, loose: 0.8 },
  clay: { turf: false, soft: 0.3, tear: 0.45, rollTear: 0.03, loose: 0.55 },
  looseDirt: { turf: false, soft: 1.0, tear: 0.8, rollTear: 0.18, loose: 1.2 },
};

/** piso que se deixa marcar (null: asfalto, alcatifa, corretor) */
export function damageMaterial(surfaceId: string): DamageMaterial | null {
  return (DAMAGE_MATERIALS as Record<string, DamageMaterial | undefined>)[surfaceId] ?? null;
}

/** o que o carimbo precisa de cada roda (um subconjunto de `DamageWheel`) */
export interface StampWheel {
  x: number;
  z: number;
  contact: boolean;
  loadNorm: number;
  vx: number;
  vz: number;
  yaw: number;
  slip: number;
  width: number;
  surface: { id: string };
}

/** o que uma roda levantou nesta imagem (para as partículas), em m² equivalentes */
export interface Ejecta {
  /** relva cortada */
  grass: number;
  /** terra arrancada / lavrada */
  soil: number;
}

export interface FieldConfig {
  /** canto da grelha (m) */
  x0: number;
  z0: number;
  /** ladrilhos em x e z */
  tilesX: number;
  tilesZ: number;
  /** texels por lado de cada ladrilho (sem margem) */
  res: number;
  /** lado de um ladrilho (m) */
  tile: number;
  /** ladrilhos guardados ao mesmo tempo (o resto recicla-se, o mais antigo primeiro) */
  maxTiles: number;
}

export const CH = 6;

export interface Tile {
  tx: number;
  tz: number;
  /** S×S×CH (S = res + 2) */
  data: Float32Array;
  /** retângulo por enviar à GPU (em texels do ladrilho, com margem); minX > maxX = limpo */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** o ladrilho é novo (ou reciclado): enviar inteiro */
  fresh: boolean;
  /** lugar no atlas */
  slot: number;
  /** último carimbo (tempo da sessão), para reciclar */
  used: number;
  /** última recuperação da relva calcada */
  recovered: number;
}

/** quanto a relva calcada se levanta: até este fundo, com esta constante de tempo (s) */
const RECOVER_FLOOR = 0.3;
const RECOVER_TAU = 240;
const RECOVER_EVERY = 0.25;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class DamageField {
  readonly cfg: FieldConfig;
  readonly S: number;
  /** lado de um texel (m) */
  readonly texel: number;
  /** índice do ladrilho em `tiles` por posição da grelha (-1: não existe) */
  readonly index: Int32Array;
  readonly tiles: Tile[] = [];
  /** a grelha de ladrilhos mudou (indireção por enviar) */
  indexDirty = true;
  private readonly freeSlots: number[] = [];
  private time = 0;
  private recoverAcc = 0;
  private recoverNext = 0;
  /** posição da zona de contacto de cada roda na imagem anterior */
  private readonly last = new Map<number, { x: number; z: number; ok: boolean }>();
  private readonly eject: Ejecta = { grass: 0, soil: 0 };

  constructor(cfg: FieldConfig) {
    this.cfg = cfg;
    this.S = cfg.res + 2;
    this.texel = cfg.tile / cfg.res;
    this.index = new Int32Array(cfg.tilesX * cfg.tilesZ).fill(-1);
    for (let i = cfg.maxTiles - 1; i >= 0; i--) this.freeSlots.push(i);
  }

  /** apaga tudo (nova sessão / pista) */
  clear(): void {
    this.index.fill(-1);
    this.freeSlots.length = 0;
    for (let i = this.cfg.maxTiles - 1; i >= 0; i--) this.freeSlots.push(i);
    this.tiles.length = 0;
    this.last.clear();
    this.indexDirty = true;
  }

  /** avança o relógio da sessão e levanta (devagar) a relva calcada, um ladrilho de cada vez */
  tick(dt: number): void {
    if (dt <= 0) return;
    this.time += dt;
    this.recoverAcc += dt;
    if (this.recoverAcc < RECOVER_EVERY || this.tiles.length === 0) return;
    this.recoverAcc = 0;
    const t = this.tiles[this.recoverNext++ % this.tiles.length];
    const el = this.time - t.recovered;
    t.recovered = this.time;
    const k = 1 - Math.exp(-el / RECOVER_TAU);
    const d = t.data;
    let changed = false;
    for (let i = 0; i < d.length; i += CH) {
      const r = d[i];
      if (r <= RECOVER_FLOOR) continue;
      d[i] = r - (r - RECOVER_FLOOR) * k;
      changed = true;
    }
    if (changed) this.markAll(t);
  }

  /** valor de um canal num ponto do mundo (o texel mais próximo; 0 sem estragos) */
  sample(x: number, z: number, ch = 0): number {
    const gi = Math.floor((x - this.cfg.x0) / this.texel);
    const gj = Math.floor((z - this.cfg.z0) / this.texel);
    const N = this.cfg.res;
    const tx = Math.floor(gi / N);
    const tz = Math.floor(gj / N);
    if (tx < 0 || tz < 0 || tx >= this.cfg.tilesX || tz >= this.cfg.tilesZ) return 0;
    const ti = this.index[tz * this.cfg.tilesX + tx];
    if (ti < 0) return 0;
    const i = gi - tx * N + 1;
    const j = gj - tz * N + 1;
    return this.tiles[ti].data[(j * this.S + i) * CH + ch];
  }

  /** esquece a posição anterior de uma roda (carro reposto, salto) */
  resetWheel(key: number): void {
    this.last.delete(key);
  }

  /**
   * Marca o chão por baixo de uma roda nesta imagem. `key` identifica a roda entre
   * imagens (as do jogador 0..3, as dos fantasmas outras). Devolve o que a roda
   * levantou (objeto reutilizado).
   */
  stampWheel(key: number, w: StampWheel, dt: number): Ejecta {
    const ej = this.eject;
    ej.grass = ej.soil = 0;
    let prev = this.last.get(key);
    if (!prev) {
      prev = { x: w.x, z: w.z, ok: false };
      this.last.set(key, prev);
    }
    const mat = damageMaterial(w.surface.id);
    if (!w.contact || !mat || dt <= 0) {
      prev.ok = false;
      return ej;
    }
    let dx = w.x - prev.x;
    let dz = w.z - prev.z;
    let L = Math.hypot(dx, dz);
    if (!prev.ok || L > Math.max(1, w.width * 8)) {
      // primeira imagem em contacto ou salto: começa aqui
      dx = dz = L = 0;
    }
    const p0x = prev.x;
    const p0z = prev.z;
    prev.x = w.x;
    prev.z = w.z;
    prev.ok = true;

    const speed = Math.hypot(w.vx, w.vz);
    const p = Math.min(3, Math.max(0, w.loadNorm));
    const fx = Math.cos(w.yaw);
    const fz = -Math.sin(w.yaw);
    // direção do movimento (sem velocidade: a do kart)
    const mx = speed > 0.05 ? w.vx / speed : fx;
    const mz = speed > 0.05 ? w.vz / speed : fz;
    // de lado: a zona de contacto (largura × comprimento) varre mais largura
    const sinA = Math.abs(mx * fz - mz * fx);
    const cosA = Math.sqrt(Math.max(0, 1 - sinA * sinA));
    const patch = w.width * 0.6;
    const hw = Math.max(this.texel * 0.75, (w.width * cosA + patch * sinA) / 2);
    // para que lado escorrega (o material vai para esse lado): sinal na normal à esquerda do movimento
    const nx = -mz;
    const nz = mx;
    // o nariz aponta para dentro da curva; a terra sai para o lado de fora da derrapagem
    const slideSide = speed > 0.5 ? -Math.sign(fx * nx + fz * nz) * Math.min(1, sinA * 2) : 0;

    // corte/arranque por passagem: perto do pico do deslize, mais com carga e velocidade
    const shear = smooth(0.75, 1.8, w.slip);
    const tearPass = Math.min(1, (mat.tear * shear * (0.45 + 0.55 * Math.min(1, speed / 8)) + mat.rollTear) * p);
    const ctx: PassCtx = { mat, p, tearPass, mx, mz, side: slideSide, grass: 0, soil: 0 };

    if (L > 1e-5) {
      const ux = dx / L;
      const uz = dz / L;
      this.sweep(p0x, p0z, ux, uz, L, hw, ctx, 1);
    }
    // a patinar quase parado: cava no sítio, por tempo
    const spin = Math.max(0, w.slip - 1.2) * (1 - smooth(1, 4, speed));
    if (spin > 0) {
      ctx.tearPass = Math.min(1, mat.tear * 0.9 * spin * p + mat.rollTear);
      const half = patch / 2;
      this.sweep(w.x - fx * half, w.z - fz * half, fx, fz, patch, Math.max(this.texel * 0.75, w.width / 2), ctx, Math.min(1, spin * dt * 2.5));
    }
    ej.grass = ctx.grass;
    ej.soil = ctx.soil;
    return ej;
  }

  /**
   * Retângulo de `p0` ao longo de `u` (comprimento L, meia largura hw): o rasto e,
   * à volta, a faixa onde cai o material atirado. `k` escala a passagem (1 = uma
   * passagem inteira; o burnout usa a fração desta imagem).
   */
  private sweep(p0x: number, p0z: number, ux: number, uz: number, L: number, hw: number, c: PassCtx, k: number): void {
    const vx = -uz; // normal (esquerda)
    const vz = ux;
    const band = hw * 2.4; // até onde cai o material atirado
    const ex = Math.abs(vx) * band;
    const ez = Math.abs(vz) * band;
    const ax = p0x + ux * L;
    const az = p0z + uz * L;
    const minX = Math.min(p0x, ax) - ex;
    const maxX = Math.max(p0x, ax) + ex;
    const minZ = Math.min(p0z, az) - ez;
    const maxZ = Math.max(p0z, az) + ez;
    const s = this.texel;
    const x0 = this.cfg.x0;
    const z0 = this.cfg.z0;
    const gi0 = Math.floor((minX - x0) / s - 0.5);
    const gi1 = Math.ceil((maxX - x0) / s - 0.5);
    const gj0 = Math.floor((minZ - z0) / s - 0.5);
    const gj1 = Math.ceil((maxZ - z0) / s - 0.5);
    const area = s * s;
    const { mat, p } = c;
    for (let gj = gj0; gj <= gj1; gj++) {
      const cz = z0 + (gj + 0.5) * s - p0z;
      for (let gi = gi0; gi <= gi1; gi++) {
        const cx = x0 + (gi + 0.5) * s - p0x;
        const t = cx * ux + cz * uz;
        if (t < 0 || t >= L) continue;
        const u = cx * vx + cz * vz;
        const au = Math.abs(u) / hw;
        if (au >= 2.4) continue;
        const inside = au < 1;
        // perfil do pneu (cheio ao meio, a cair nos ombros) ou, ao lado, o material atirado
        let wt = 0;
        let dep = 0;
        if (inside) {
          wt = (1 - smooth(0.55, 1.0, au)) * k;
          if (wt <= 0) continue;
        } else {
          const bias = 1 + 0.8 * (u > 0 ? 1 : -1) * c.side;
          const bell = Math.exp(-((au - 1.45) * (au - 1.45)) / 0.18);
          dep = (c.tearPass * 0.5 + mat.soft * 0.03 * p * p) * mat.loose * bell * bias * k * 0.5;
          if (dep <= 0.0005) continue;
        }
        const o = this.ref(gi, gj, inside || dep > 0.01);
        if (o < 0) continue;
        const d = this.cur!.data;
        let R = d[o];
        let G = d[o + 1];
        let B = d[o + 2];
        let A = d[o + 3];
        if (inside) {
          const tr = c.tearPass * wt;
          let dG: number;
          if (mat.turf) {
            // calca (a carga deita as lâminas) e, com passagens repetidas, gasta a relva
            R += (1 - R) * Math.min(1, 0.55 * p) * wt;
            dG = (1 - G) * Math.min(1, tr + 0.02 * p * R * wt);
          } else {
            dG = (1 - G) * tr;
          }
          G += dG;
          // sulco: compactação (∝ p², a turfa intacta resiste) mais o solo lavrado
          const comp = 0.035 * p * p * (mat.turf ? 0.3 + 0.7 * G : 1);
          const dB = (1 - B) * Math.min(1, mat.soft * (comp + 0.12 * tr) * wt);
          B += dB;
          // o pneu empurra o material solto para fora do rasto; arrancar deixa bocados
          A = A * (1 - 0.25 * wt * Math.min(1, p)) + (1 - A) * 0.15 * tr * mat.loose;
          // direção das passagens (média pesada)
          const kd = Math.min(1, 0.6 * wt);
          d[o + 4] += (c.mx - d[o + 4]) * kd;
          d[o + 5] += (c.mz - d[o + 5]) * kd;
          // relva cortada; a terra só sai a sério depois de a relva sair (dG·G) ou da terra lavrada
          if (mat.turf) c.grass += dG * area;
          c.soil += (dB * 4 + (mat.turf ? dG * G : dG)) * area;
        } else {
          A += (1 - A) * Math.min(1, dep);
        }
        d[o] = R;
        d[o + 1] = G;
        d[o + 2] = B;
        d[o + 3] = A;
        this.replicate(gi, gj, o);
      }
    }
  }

  /** ladrilho do último `ref` */
  private cur: Tile | null = null;
  private curI = 0;
  private curJ = 0;

  /**
   * O texel global (gi, gj) no seu ladrilho (criado se `create`); devolve o deslocamento
   * em `cur.data`, ou -1 fora da grelha / sem ladrilho.
   */
  private ref(gi: number, gj: number, create: boolean): number {
    const N = this.cfg.res;
    const tx = Math.floor(gi / N);
    const tz = Math.floor(gj / N);
    if (tx < 0 || tz < 0 || tx >= this.cfg.tilesX || tz >= this.cfg.tilesZ) return -1;
    let ti = this.index[tz * this.cfg.tilesX + tx];
    if (ti < 0) {
      if (!create) return -1;
      ti = this.allocate(tx, tz);
    }
    const t = this.tiles[ti];
    t.used = this.time;
    this.cur = t;
    this.curI = gi - tx * N + 1;
    this.curJ = gj - tz * N + 1;
    this.mark(t, this.curI, this.curJ);
    return (this.curJ * this.S + this.curI) * CH;
  }

  /** copia o texel acabado de escrever para as margens dos vizinhos que existam */
  private replicate(gi: number, gj: number, o: number): void {
    const N = this.cfg.res;
    const i = this.curI;
    const j = this.curJ;
    const di = i === 1 ? -1 : i === N ? 1 : 0;
    const dj = j === 1 ? -1 : j === N ? 1 : 0;
    if (di === 0 && dj === 0) return;
    const src = this.cur!.data;
    const tx = Math.floor(gi / N);
    const tz = Math.floor(gj / N);
    for (let b = dj === 0 ? 0 : Math.min(0, dj); b <= Math.max(0, dj); b++) {
      for (let a = di === 0 ? 0 : Math.min(0, di); a <= Math.max(0, di); a++) {
        if (a === 0 && b === 0) continue;
        const nx = tx + a;
        const nz = tz + b;
        if (nx < 0 || nz < 0 || nx >= this.cfg.tilesX || nz >= this.cfg.tilesZ) continue;
        const ti = this.index[nz * this.cfg.tilesX + nx];
        if (ti < 0) continue;
        const t = this.tiles[ti];
        const ii = i - a * N;
        const jj = j - b * N;
        const q = (jj * this.S + ii) * CH;
        for (let c = 0; c < CH; c++) t.data[q + c] = src[o + c];
        this.mark(t, ii, jj);
      }
    }
  }

  private allocate(tx: number, tz: number): number {
    let slot: number;
    let ti: number;
    if (this.freeSlots.length > 0) {
      slot = this.freeSlots.pop()!;
      ti = this.tiles.length;
      this.tiles.push({ tx, tz, data: new Float32Array(this.S * this.S * CH), minX: 1, minY: 1, maxX: 0, maxY: 0, fresh: true, slot, used: this.time, recovered: this.time });
    } else {
      // cheio: recicla o ladrilho marcado há mais tempo
      ti = 0;
      for (let k = 1; k < this.tiles.length; k++) if (this.tiles[k].used < this.tiles[ti].used) ti = k;
      const t = this.tiles[ti];
      this.index[t.tz * this.cfg.tilesX + t.tx] = -1;
      t.tx = tx;
      t.tz = tz;
      t.data.fill(0);
      t.fresh = true;
      t.used = t.recovered = this.time;
    }
    this.index[tz * this.cfg.tilesX + tx] = ti;
    this.indexDirty = true;
    // margens: cópia do que os vizinhos já têm (e o que eles têm da nossa área é zero)
    const t = this.tiles[ti];
    const N = this.cfg.res;
    const S = this.S;
    for (let b = -1; b <= 1; b++) {
      for (let a = -1; a <= 1; a++) {
        if (a === 0 && b === 0) continue;
        const nx = tx + a;
        const nz = tz + b;
        if (nx < 0 || nz < 0 || nx >= this.cfg.tilesX || nz >= this.cfg.tilesZ) continue;
        const ni = this.index[nz * this.cfg.tilesX + nx];
        if (ni < 0) continue;
        const n = this.tiles[ni];
        for (let j = 0; j < S; j++) {
          const jj = j - b * N;
          if (jj < 0 || jj >= S) continue;
          for (let i = 0; i < S; i++) {
            const ii = i - a * N;
            if (ii < 0 || ii >= S) continue;
            const isGutter = i === 0 || j === 0 || i === S - 1 || j === S - 1;
            if (!isGutter) continue;
            const q = (j * S + i) * CH;
            const r = (jj * S + ii) * CH;
            for (let c = 0; c < CH; c++) t.data[q + c] = n.data[r + c];
          }
        }
      }
    }
    this.markAll(t);
    return ti;
  }

  private mark(t: Tile, i: number, j: number): void {
    if (i < t.minX) t.minX = i;
    if (i > t.maxX) t.maxX = i;
    if (j < t.minY) t.minY = j;
    if (j > t.maxY) t.maxY = j;
  }

  private markAll(t: Tile): void {
    t.minX = t.minY = 0;
    t.maxX = t.maxY = this.S - 1;
  }

  /** a GPU já tem o ladrilho em dia */
  static clean(t: Tile): void {
    t.minX = t.minY = 1;
    t.maxX = t.maxY = 0;
    t.fresh = false;
  }
}

interface PassCtx {
  mat: DamageMaterial;
  p: number;
  tearPass: number;
  mx: number;
  mz: number;
  /** -1..1: para que lado (da normal à esquerda do movimento) escorrega */
  side: number;
  grass: number;
  soil: number;
}
