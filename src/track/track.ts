import type { Surface, SurfaceId } from '../physics/surfaces';
import { RC, disciplineOf, type Discipline, type DisciplineId } from '../discipline';
import { hallLocal } from './hall';

/**
 * Definição de uma pista, em dados puros (serializável) — é este o formato
 * que um futuro editor de pistas irá produzir.
 *
 * Coordenadas em metros no plano XZ do mundo. A pista é um circuito fechado
 * definido por pontos de controlo de uma spline Catmull-Rom.
 * O sentido de corrida é o da ordem dos pontos; a meta fica no primeiro ponto.
 */
export interface TrackDef {
  id: string;
  name: string;
  /** disciplina (escala do veículo e regras); em falta = RC */
  discipline?: DisciplineId;
  /**
   * kart: o veículo da pista ('electric' = kart elétrico de pista coberta; 'rental' = kart
   * elétrico de aluguer, como no Montijo; em falta = 125)
   */
  kart?: 'electric' | 'rental';
  points: [number, number][];
  /** largura da pista em metros (RC: de barreira a barreira; com escapatória: do asfalto) */
  width: number;
  /**
   * Escapatória (kart): faixa de cada lado entre a borda da pista e a barreira,
   * com o seu piso (relva). Os corretores ficam na borda da pista, do lado de
   * dentro. Sem este campo a barreira fica encostada à borda, como no RC.
   *
   * `width` é a largura máxima: onde dois troços passam perto um do outro a
   * escapatória encolhe e fica uma parede de pneus a meio (como num kartódromo
   * a sério), e no interior das curvas apertadas a barreira não passa do centro
   * da curva (ver `Track.barrierAt`).
   */
  runoff?: {
    width: number;
    surface: SurfaceId;
    /**
     * Pintura da margem (só com escapatória de asfalto, `surface: 'asphalt'`): a fita do
     * piso vai até à barreira e a linha branca marca a borda da pista. Predefinição 'none'.
     */
    paint?: MarginPaint;
    /**
     * Troços com outra largura e/ou outra pintura (frações da volta, como os corretores;
     * `from > to` dá a volta pela meta). Sem `side` vale para os dois lados. O último
     * troço que cobre uma amostra ganha.
     */
    spans?: RunoffSpan[];
  };
  /**
   * Distância mínima entre as bordas do asfalto de dois troços não adjacentes (m), no lugar
   * da regra da disciplina (`rules.sectionGap`, 6 m no kart: relva e parede de pneus).
   * Pistas cobertas com os troços separados só por margem e barreira usam menos.
   */
  sectionGap?: number;
  /** recinto (kart): edifícios, pisos pavimentados, bancada e paddock, em coordenadas do mundo */
  venue?: TrackVenue;
  defaultSurface: SurfaceId;
  /**
   * Zonas de piso diferente, em fração da volta (0..1). Opcionalmente só numa
   * faixa lateral (`latMin`..`latMax`, metros a partir do eixo, + = esquerda),
   * para pistas com partes mistas lado a lado.
   */
  zones?: TrackZone[];
  /**
   * Corretores ("kerbs") no lado de dentro das curvas. 'auto' coloca-os onde
   * o raio do eixo for menor do que `KERB_AUTO_RADIUS`; também se podem dar
   * à mão, em fração da volta, com o lado (1 = esquerda, -1 = direita).
   */
  kerbs?: 'auto' | { from: number; to: number; side: 1 | -1 }[];
  /** onde fica o palanque dos pilotos (para a câmara "palanque") */
  driverStand?: [number, number];
  /**
   * Perfil de altura ao longo da volta (pistas com ponte e túnel). Pontos-chave
   * em fração da volta (por ordem crescente de `at`), com a altura do piso em
   * metros; entre dois pontos a altura segue meia onda de cosseno (declive
   * nulo em cada ponto-chave, portanto sem "quinas" no início e no fim das
   * rampas). Depois do último ponto volta ao primeiro, dando a volta. Sem este
   * campo a pista é plana (altura 0 em todo o lado), exatamente como antes.
   */
  elevation?: ElevationKey[];
  /** competição: os pontos de uma manga nesta pista multiplicam-se por isto (Grand Slam: 2); em falta = 1 */
  pointsMultiplier?: number;
}

/**
 * Recinto de uma pista real, em dados (o resto do cenário continua a ser
 * gerado a partir da pista). Polígonos e linhas em metros [x, z] do mundo.
 */
export interface TrackVenue {
  /** edifícios: planta (polígono), altura (m) e cor do telhado */
  buildings?: { pts: [number, number][]; height: number; roof?: string; wall?: string; kind?: BuildingKind; tower?: boolean; name?: string }[];
  /** áreas pavimentadas pintadas no chão (paddock, parques): polígono e cor */
  paved?: { pts: [number, number][]; color: string; kind?: PavedKind }[];
  /** faixas pavimentadas pintadas no chão (outras pistas, ligações, caminhos): linha, largura e cor; `closed` fecha a linha */
  lanes?: { pts: [number, number][]; width: number; color: string; closed?: boolean }[];
  /** bancada de espetadores: centro, comprimento (m) e o ponto para onde está virada */
  grandstand?: { at: [number, number]; length: number; facing: [number, number] };
  /** paddock: retângulo (centro, largura × fundo, rotação em Y) onde ficam as tendas das equipas */
  paddock?: { at: [number, number]; w: number; d: number; rot: number; tents: number };
  /** árvores reais (centro e raio da copa, m) */
  trees?: [number, number, number][];
  /**
   * Cores do chão: `base` no recinto todo (ex.: restolho seco do verão) e
   * `runoff` na faixa regada das escapatórias, à volta da pista
   */
  ground?: { base: string; runoff: string };
  /** retângulo [x0, z0, x1, z1] onde `trees` são as árvores reais; fora dele o montado é gerado */
  treesCover?: [number, number, number, number];
  /** vedação do recinto (polígono); sem ela é um retângulo à volta da pista */
  boundary?: [number, number][];
  /** usos do solo à volta, pintados no chão (e vinhas com as filas de cepas, montado com sobreiros) */
  areas?: { kind: VenueAreaKind; pts: [number, number][] }[];
  /** filas de painéis solares: cada uma um retângulo (planta) */
  solarRows?: [number, number][][];
  /**
   * Relevo real do terreno (pistas em encosta): grelha quadrada de `n`×`n` alturas (m),
   * de `step` em `step` m a partir de (`x0`, `z0`), por linhas de z. As alturas são
   * relativas às da pista (`elevation`); o chão, a relva e o recinto assentam nelas
   * (render/terrain.ts) e, junto à pista, juntam-se à altura do piso.
   */
  relief?: { x0: number; z0: number; step: number; n: number; h: number[] };
  /**
   * Pista coberta (render/facility/indoor.ts): pavilhão com planta retangular
   * [x0, z0, x1, z1] e altura livre (m). Chão de betão em vez de relva, sem vedação,
   * árvores, colinas nem relevo.
   */
  indoor?: { hall: [number, number, number, number]; height: number };
  /**
   * Pavilhão por onde só passa parte da pista (render/facility/hallPartial.ts), como no
   * Montijo: retângulo de `w` × `d` m a partir do canto `at`, com o lado `w` na direção
   * `dir` (unitária) e o `d` 90° à direita dela. Altura livre `height` (m). O cenário de
   * fora continua; dentro o chão é de betão e a luz a de um pavilhão. As portas abrem-se
   * sozinhas onde a pista atravessa as paredes.
   */
  hall?: HallDef;
  /**
   * Barreiras (render/tyreBarrier.ts): `tyres: 'redWhite'` pinta as colunas de pneus
   * alternadamente de vermelho e branco (em vez de quase todas pretas); `belt: 'all'` põe a
   * tela de borracha à frente dos pneus na volta toda. Dentro de `hall` as barreiras são
   * blocos de PVC laranja e cinzentos com uma fita de LED azul em cima.
   */
  barriers?: { tyres?: 'redWhite'; belt?: 'all' };
}

export interface HallDef {
  at: [number, number];
  dir: [number, number];
  w: number;
  d: number;
  height: number;
}

/**
 * Arquitetura de um edifício do recinto (render/facility): boxes com portas de enrolar,
 * secretariado, direção de prova (último piso envidraçado), torre, bar, pavilhão de
 * chapa, armazém, alpendre aberto, casa de campo. Sem ele adivinha-se pela planta.
 */
export type BuildingKind = 'boxes' | 'office' | 'control' | 'tower' | 'restaurant' | 'pavilion' | 'shed' | 'canopy' | 'house';

/** uso de uma área pavimentada: parque de estacionamento (lugares pintados, carros) ou paddock (reboques, carrinhas) */
export type PavedKind = 'parking' | 'paddock';

/** usos do solo do recinto: seara (restolho), vinha, pomar (filas de árvores de fruto), montado (relva seca com sobreiros), prado, central solar */
export type VenueAreaKind = 'farmland' | 'vineyard' | 'orchard' | 'grassland' | 'meadow' | 'solar';

export interface ElevationKey {
  /** posição na volta (0..1, como as zonas) */
  at: number;
  /** altura do piso (m) */
  height: number;
}

export interface TrackZone {
  from: number;
  to: number;
  surface: SurfaceId;
  latMin?: number;
  latMax?: number;
}

/** troço de corretor, em índices de amostra (to exclusivo, pode dar a volta) */
export interface KerbSpan {
  from: number;
  to: number;
  /** 1 = lado esquerdo do sentido de corrida, -1 = direito */
  side: 1 | -1;
}

export interface LateralZone {
  /** índices de amostra (to exclusivo, pode dar a volta) */
  from: number;
  to: number;
  latMin: number;
  latMax: number;
  surface: Surface;
}

/** RC: largura dos corretores (m), medida da barreira para dentro (por pista: `track.disc.track.kerbWidth`) */
export const KERB_WIDTH = RC.track.kerbWidth;
/** RC: raio (m) abaixo do qual a geração automática põe corretor no interior */
export const KERB_AUTO_RADIUS = RC.track.kerbAutoRadius;

export interface TrackQuery {
  index: number;
  /** distância lateral ao eixo, positiva para a esquerda do sentido de corrida */
  lateral: number;
  /** distância percorrida ao longo da volta (m) */
  distance: number;
}


/**
 * Diferença de altura mínima (m) para dois troços se poderem sobrepor no plano
 * (cruzamento ponte/túnel): o piso de cima tem de passar por cima do carro e
 * da câmara do troço de baixo, com a laje da ponte pelo meio.
 */
export const CROSSING_CLEARANCE = RC.track.crossingClearance;
/** RC: comprimento (m) do túnel do troço de baixo, centrado no cruzamento (por pista: `track.disc.track.tunnelLength`) */
export const TUNNEL_LENGTH = RC.track.tunnelLength;

/**
 * Cruzamento em dois níveis (figura de 8): o troço de cima passa numa ponte
 * por cima do troço de baixo, que vai num túnel curto. Índices de amostra.
 */
export interface Crossing {
  /** amostras dos dois troços onde os eixos se cruzam */
  upper: number;
  lower: number;
  /** ponto do cruzamento (no plano) */
  x: number;
  z: number;
  /** altura do piso de cima e do de baixo no cruzamento */
  upperY: number;
  lowerY: number;
  /** troço coberto do piso de baixo (túnel), to exclusivo, pode dar a volta */
  tunnelFrom: number;
  tunnelTo: number;
  /** troço elevado do piso de cima (rampas + tabuleiro, onde a altura > 0), to exclusivo */
  deckFrom: number;
  deckTo: number;
}

/**
 * Pintura de uma margem de asfalto:
 *  - 'none': asfalto à vista até à barreira
 *  - 'cyan': toda a margem pintada de ciano (pistas cobertas, como o Montijo)
 *  - 'apron': faixa junto à borda com blocos vermelhos e brancos (corretor pintado, plano)
 */
export type MarginPaint = 'none' | 'cyan' | 'apron';

export interface RunoffSpan {
  from: number;
  to: number;
  /** lado (1 = esquerda, -1 = direita); sem ele, os dois */
  side?: 1 | -1;
  /** largura da margem (m); sem ela, `runoff.width` */
  width?: number;
  paint?: MarginPaint;
}

export class Track {
  readonly def: TrackDef;
  /** disciplina da pista: escala do veículo, pisos, barreiras, regras */
  readonly disc: Discipline;
  readonly halfWidth: number;
  /** distância do eixo à barreira (m): halfWidth + escapatória (a máxima; por amostra, `barrierAt`) */
  readonly barrierHalf: number;
  /**
   * Distância do eixo à barreira por amostra, à esquerda e à direita (só com
   * escapatória; sem ela a barreira está sempre a `barrierHalf`).
   */
  readonly barrierLeft: Float64Array | null = null;
  readonly barrierRight: Float64Array | null = null;
  /** piso da escapatória (null = sem escapatória) */
  private readonly runoffSurface: Surface | null;
  /**
   * Margem de asfalto até à barreira (escapatória com `surface: 'asphalt'`): a fita do
   * piso cobre a margem e a linha branca fica na borda da pista.
   */
  readonly pavedMargin: boolean;
  /** largura pedida da margem por amostra, à esquerda e à direita (antes de encolher) */
  private readonly runoffWant: [Float64Array, Float64Array] | null = null;
  /** pintura da margem por amostra, à esquerda e à direita */
  private readonly marginPaint: [MarginPaint[], MarginPaint[]] | null = null;
  /** amostras do eixo, espaçadas uniformemente */
  readonly px: Float64Array;
  readonly pz: Float64Array;
  /** tangente unitária no sentido de corrida */
  readonly tx: Float64Array;
  readonly tz: Float64Array;
  readonly dist: Float64Array;
  readonly count: number;
  readonly length: number;
  /** curvatura com sinal (1/m), positiva = curva à esquerda */
  readonly curvature: Float64Array;
  /** corretores, para física e para o renderer */
  readonly kerbs: KerbSpan[];
  private readonly surfaceIdx: Surface[];
  /** lado do corretor por amostra: 0 = nenhum, 1 = esquerda, -1 = direita */
  /** lado do corretor em cada amostra (+1 esquerda, -1 direita, 0 nenhum) */
  readonly kerbSide: Int8Array;
  /** zonas com faixa lateral, em índices de amostra (tratadas por ponto em surfaceAtPoint; o renderer desenha-as) */
  readonly lateralZones: LateralZone[] = [];
  /** altura do piso no eixo, por amostra (tudo 0 numa pista plana) */
  readonly py: Float64Array;
  /** declive (dh/ds, no sentido normal da pista) por amostra */
  readonly grade: Float64Array;
  /** a pista tem desníveis (perfil de altura não nulo) */
  readonly hasElevation: boolean;
  /** cruzamentos em dois níveis (ponte por cima, túnel por baixo) */
  readonly crossings: Crossing[] = [];
  private readonly elevKeys: { s: number; h: number }[];
  private readonly sq: TrackQuery = { index: 0, lateral: 0, distance: 0 };

  constructor(def: TrackDef) {
    this.def = def;
    this.disc = disciplineOf(def);
    const sc = this.disc.track;
    const SURFACES = this.disc.surfaces;
    this.halfWidth = def.width / 2;
    const ro = def.runoff && def.runoff.width > 0 ? def.runoff : null;
    const widest = ro ? Math.max(ro.width, ...(ro.spans ?? []).map((sp) => sp.width ?? 0)) : 0;
    this.barrierHalf = this.halfWidth + widest;
    this.runoffSurface = ro ? SURFACES[ro.surface] : null;
    this.pavedMargin = !!ro && ro.surface === 'asphalt';

    // 1) amostragem densa da spline
    const dense = sampleCatmullRom(def.points, 40);
    // 2) reamostragem com espaçamento constante
    const cum: number[] = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1];
      const b = dense[i % dense.length];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = cum[cum.length - 1];
    const n = Math.round(total / sc.sampleSpacing);
    const step = total / n;
    this.count = n;
    this.length = total;
    this.px = new Float64Array(n);
    this.pz = new Float64Array(n);
    this.tx = new Float64Array(n);
    this.tz = new Float64Array(n);
    this.dist = new Float64Array(n);
    let seg = 0;
    for (let i = 0; i < n; i++) {
      const s = i * step;
      while (cum[seg + 1] < s) seg++;
      const a = dense[seg];
      const b = dense[(seg + 1) % dense.length];
      const f = (s - cum[seg]) / (cum[seg + 1] - cum[seg] || 1);
      this.px[i] = a[0] + (b[0] - a[0]) * f;
      this.pz[i] = a[1] + (b[1] - a[1]) * f;
      this.dist[i] = s;
    }
    for (let i = 0; i < n; i++) {
      const p = (i - 1 + n) % n;
      const q = (i + 1) % n;
      const dx = this.px[q] - this.px[p];
      const dz = this.pz[q] - this.pz[p];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l;
      this.tz[i] = dz / l;
    }

    // 3) curvatura com sinal (ângulo entre tangentes a ±curvatureWindow; RC: ±1 m / 2 m)
    this.curvature = new Float64Array(n);
    const w = Math.max(1, Math.round(sc.curvatureWindow / step));
    for (let i = 0; i < n; i++) {
      const a = (i - w + n) % n;
      const b = (i + w) % n;
      const cross = this.tx[a] * this.tz[b] - this.tz[a] * this.tx[b];
      const dot = this.tx[a] * this.tx[b] + this.tz[a] * this.tz[b];
      // esquerda = (tz, -tx): rodar para a esquerda faz cross < 0
      this.curvature[i] = -Math.atan2(cross, dot) / (2 * w * step);
    }

    // 4) piso por amostra (zonas sem faixa lateral)
    const def0 = SURFACES[def.defaultSurface];
    this.surfaceIdx = new Array(n).fill(def0);
    for (const z of def.zones ?? []) {
      if (z.latMin != null || z.latMax != null) {
        this.lateralZones.push({
          from: Math.floor(z.from * n),
          to: Math.floor(z.to * n),
          latMin: z.latMin ?? -Infinity,
          latMax: z.latMax ?? Infinity,
          surface: SURFACES[z.surface],
        });
        continue;
      }
      for (let i = 0; i < n; i++) {
        const f = i / n;
        const inside = z.from <= z.to ? f >= z.from && f < z.to : f >= z.from || f < z.to;
        if (inside) this.surfaceIdx[i] = SURFACES[z.surface];
      }
    }

    // 5) corretores
    this.kerbs = def.kerbs === 'auto' ? this.autoKerbs() : (def.kerbs ?? []).map((k) => ({ from: Math.floor(k.from * n), to: Math.floor(k.to * n), side: k.side }));
    this.kerbSide = new Int8Array(n);
    for (const k of this.kerbs) {
      for (let i = k.from; i !== k.to; i = (i + 1) % n) this.kerbSide[i] = k.side;
    }

    // 6) barreiras: a escapatória encolhe onde outro troço passa perto e no interior das curvas apertadas
    if (ro) {
      const want: [Float64Array, Float64Array] = [new Float64Array(n).fill(ro.width), new Float64Array(n).fill(ro.width)];
      const paint: [MarginPaint[], MarginPaint[]] = [new Array(n).fill(ro.paint ?? 'none'), new Array(n).fill(ro.paint ?? 'none')];
      for (const sp of ro.spans ?? []) {
        const a = Math.floor(sp.from * n) % n;
        const b = Math.floor(sp.to * n) % n;
        for (let i = a; i !== b; i = (i + 1) % n) {
          for (let k = 0; k < 2; k++) {
            if (sp.side && sp.side !== (k === 0 ? 1 : -1)) continue;
            if (sp.width !== undefined) want[k][i] = sp.width;
            if (sp.paint) paint[k][i] = sp.paint;
          }
        }
      }
      this.runoffWant = want;
      this.marginPaint = paint;
      this.barrierLeft = this.runoffBarrier(1);
      this.barrierRight = this.runoffBarrier(-1);
    }

    // 7) altura e declive (perfil ao longo da volta) e cruzamentos em dois níveis
    this.elevKeys = (def.elevation ?? []).map((k) => ({ s: k.at * total, h: k.height })).sort((a, b) => a.s - b.s);
    this.hasElevation = this.elevKeys.some((k) => k.h !== 0);
    this.py = new Float64Array(n);
    this.grade = new Float64Array(n);
    if (this.hasElevation) {
      for (let i = 0; i < n; i++) {
        this.py[i] = this.heightAtDistance(this.dist[i]);
        this.grade[i] = this.gradeAtDistance(this.dist[i]);
      }
      this.findCrossings();
    }
  }

  /**
   * Altura do piso (m) à distância `d` ao longo da volta (no sentido normal;
   * dá a volta). Contínua e com declive contínuo: serve para o carro, as
   * rodas, os fantasmas e a câmara.
   */
  heightAtDistance(d: number): number {
    const seg = this.elevSegment(d);
    if (!seg) return 0;
    const [h0, h1, t] = seg;
    return h0 + (h1 - h0) * 0.5 * (1 - Math.cos(Math.PI * t));
  }

  /** declive (dh/ds) à distância `d` ao longo da volta, no sentido normal */
  gradeAtDistance(d: number): number {
    const seg = this.elevSegment(d);
    if (!seg) return 0;
    const [h0, h1, t, len] = seg;
    return ((h1 - h0) * 0.5 * Math.PI * Math.sin(Math.PI * t)) / len;
  }

  /** altura do piso na amostra `index` */
  heightAt(index: number): number {
    return this.py[((index % this.count) + this.count) % this.count];
  }

  /** troço do perfil onde cai `d`: [altura inicial, final, fração 0..1, comprimento] */
  private elevSegment(d: number): [number, number, number, number] | null {
    const keys = this.elevKeys;
    if (!this.hasElevation) return null;
    const L = this.length;
    const s = ((d % L) + L) % L;
    const m = keys.length;
    if (m === 1) return [keys[0].h, keys[0].h, 0, 1];
    // último ponto-chave antes de s (o último da lista se s está antes do primeiro)
    let k = m - 1;
    for (let j = 0; j < m; j++) {
      if (keys[j].s <= s) k = j;
      else break;
    }
    const a = keys[k];
    const b = keys[(k + 1) % m];
    let len = b.s - a.s;
    if (len <= 0) len += L;
    let off = s - a.s;
    if (off < 0) off += L;
    return [a.h, b.h, Math.min(1, off / len), len];
  }

  /**
   * Procura troços que se sobrepõem no plano a alturas diferentes (ponte e
   * túnel). Os troços têm de estar longe ao longo da volta — com a janela de
   * `query` (±12 m) o carro nunca salta de um para o outro.
   */
  private findCrossings(): void {
    const n = this.count;
    const L = this.length;
    const near = this.def.width + this.disc.track.overlapMargin;
    // par mais próximo (no plano) de cada grupo de amostras sobrepostas
    const found: { i: number; j: number; d: number }[] = [];
    for (let i = 0; i < n; i += 2) {
      for (let j = i + 1; j < n; j += 2) {
        const ds = Math.abs(this.dist[i] - this.dist[j]);
        if (Math.min(ds, L - ds) < 15) continue;
        if (Math.abs(this.py[i] - this.py[j]) < this.disc.track.crossingClearance) continue;
        const d = Math.hypot(this.px[i] - this.px[j], this.pz[i] - this.pz[j]);
        if (d >= near) continue;
        const g = found.find((f) => this.along(f.i, i) < 20 && this.along(f.j, j) < 20);
        if (!g) found.push({ i, j, d });
        else if (d < g.d) Object.assign(g, { i, j, d });
      }
    }
    const step = L / n;
    for (const f of found) {
      // afinar com todas as amostras à volta do par
      let bi = f.i, bj = f.j, bd = f.d;
      for (let a = -4; a <= 4; a++) {
        for (let b = -4; b <= 4; b++) {
          const i = (f.i + a + n) % n;
          const j = (f.j + b + n) % n;
          const d = Math.hypot(this.px[i] - this.px[j], this.pz[i] - this.pz[j]);
          if (d < bd) [bi, bj, bd] = [i, j, d];
        }
      }
      const [upper, lower] = this.py[bi] > this.py[bj] ? [bi, bj] : [bj, bi];
      const half = Math.round(this.disc.track.tunnelLength / 2 / step);
      // troço elevado: daqui para os dois lados enquanto a altura não for ~0
      let a = upper;
      while (this.py[(a - 1 + n) % n] > 0.002 && this.along(a, upper) < L / 4) a = (a - 1 + n) % n;
      let b = upper;
      while (this.py[b] > 0.002 && this.along(b, upper) < L / 4) b = (b + 1) % n;
      this.crossings.push({
        upper,
        lower,
        x: (this.px[upper] + this.px[lower]) / 2,
        z: (this.pz[upper] + this.pz[lower]) / 2,
        upperY: this.py[upper],
        lowerY: this.py[lower],
        tunnelFrom: (lower - half + n) % n,
        tunnelTo: (lower + half + 1) % n,
        deckFrom: a,
        deckTo: b,
      });
    }
  }

  /** distância (m) ao longo da volta entre duas amostras, pelo caminho mais curto */
  along(i: number, j: number): number {
    const ds = Math.abs(this.dist[i] - this.dist[j]);
    return Math.min(ds, this.length - ds);
  }

  /**
   * Distância (m) com sinal da amostra `i` à amostra `j`, no sentido normal
   * (positiva se `i` está depois de `j`), entre −L/2 e L/2.
   */
  signedAlong(i: number, j: number): number {
    const L = this.length;
    let d = this.dist[i] - this.dist[j];
    if (d > L / 2) d -= L;
    if (d < -L / 2) d += L;
    return d;
  }

  /** piso da faixa central na amostra `index` (ignora corretores e zonas laterais) */
  surfaceAt(index: number): Surface {
    return this.surfaceIdx[((index % this.count) + this.count) % this.count];
  }

  /**
   * Piso num ponto qualquer do mundo (ex.: debaixo de uma roda). Considera
   * zonas laterais e corretores. `hint` como em `query`; devolve também a
   * consulta feita em `out`, se for dada, para reaproveitar.
   */
  surfaceAtPoint(x: number, z: number, hint: number, out: TrackQuery = this.sq): Surface {
    const q = this.query(x, z, hint, out);
    return this.surfaceAtLateral(q.index, q.lateral);
  }

  /** piso na amostra `index`, a `lateral` metros do eixo (+ = esquerda) */
  surfaceAtLateral(index: number, lateral: number): Surface {
    const n = this.count;
    const i = ((index % n) + n) % n;
    const side = this.kerbSide[i];
    if (this.runoffSurface && Math.abs(lateral) > this.halfWidth) return this.runoffSurface;
    if (side !== 0 && lateral * side > this.halfWidth - this.disc.track.kerbWidth) return this.disc.surfaces.kerb;
    for (let k = this.lateralZones.length - 1; k >= 0; k--) {
      const z = this.lateralZones[k];
      const inside = z.from <= z.to ? i >= z.from && i < z.to : i >= z.from || i < z.to;
      if (inside && lateral >= z.latMin && lateral <= z.latMax) return z.surface;
    }
    return this.surfaceIdx[i];
  }

  /**
   * Distância (m) do eixo à barreira na amostra `index`, do lado `side`
   * (1 = esquerda, -1 = direita). Sem escapatória é sempre `barrierHalf`.
   */
  /** pintura da margem na amostra `index`, do lado `side` ('none' sem escapatória) */
  marginPaintAt(index: number, side: number): MarginPaint {
    if (!this.marginPaint) return 'none';
    return this.marginPaint[side > 0 ? 0 : 1][((index % this.count) + this.count) % this.count];
  }

  barrierAt(index: number, side: number): number {
    const arr = side > 0 ? this.barrierLeft : this.barrierRight;
    if (!arr) return this.barrierHalf;
    return arr[((index % this.count) + this.count) % this.count];
  }

  /**
   * Barreira de um lado com escapatória: `barrierHalf`, a não ser que
   *  - outro troço passe perto (num cone de 45° para esse lado): a parede fica a
   *    meio, com folga para a parede do outro troço (as duas encostadas, costas
   *    com costas);
   *  - seja o interior de uma curva apertada: não passa de 75% do raio (a
   *    barreira de dentro de um gancho não chega ao centro da curva).
   * Depois um mínimo móvel (±4 m) e uma média (±3 m) para a parede não
   * ziguezaguear; nunca a menos de 0,5 m da borda do asfalto.
   */
  private runoffBarrier(side: 1 | -1): Float64Array {
    const n = this.count;
    const step = this.length / n;
    const hw = this.halfWidth;
    const base = this.barrierHalf;
    const wall = this.disc.track.barrierRadius;
    const want = this.runoffWant![side > 0 ? 0 : 1];
    const lim = new Float64Array(n);
    for (let i = 0; i < n; i++) lim[i] = hw + want[i];
    // pavilhão parcial: nos troços de fora a barreira não entra no pavilhão (fica encostada
    // à fachada, com as paredes de 0,3 m e uma folga)
    const hall = this.def.venue?.hall;
    if (hall) {
      const inHall = (x: number, z: number, m: number) => {
        const [u, v] = hallLocal(hall, x, z);
        return u > -m && u < hall.w + m && v > -m && v < hall.d + m;
      };
      for (let i = 0; i < n; i++) {
        if (inHall(this.px[i], this.pz[i], 0)) continue;
        const lx = this.leftX(i) * side;
        const lz = this.leftZ(i) * side;
        while (lim[i] > hw + 0.5) {
          const o = lim[i] + 2 * wall;
          if (!inHall(this.px[i] + lx * o, this.pz[i] + lz * o, 0.45)) break;
          lim[i] -= 0.05;
        }
      }
    }
    const stride = Math.max(1, Math.round(1 / step));
    for (let i = 0; i < n; i++) {
      const k = this.curvature[i] * side;
      if (k > 0) lim[i] = Math.min(lim[i], 0.75 / k);
      const lx = this.leftX(i) * side;
      const lz = this.leftZ(i) * side;
      const xi = this.px[i];
      const zi = this.pz[i];
      for (let j = 0; j < n; j += stride) {
        if (this.along(i, j) < 2 * base) continue;
        const dx = this.px[j] - xi;
        const dz = this.pz[j] - zi;
        const l = dx * lx + dz * lz;
        if (l <= 0 || l > 2 * base + 2 * wall) continue;
        const f = dx * this.tx[i] + dz * this.tz[i];
        if (Math.abs(f) > l) continue;
        lim[i] = Math.min(lim[i], Math.hypot(dx, dz) / 2 - 2 * wall);
      }
    }
    const rMin = Math.round(4 / step);
    const mn = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let m = lim[i];
      for (let d = -rMin; d <= rMin; d++) m = Math.min(m, lim[(i + d + n) % n]);
      mn[i] = m;
    }
    const rAvg = Math.round(3 / step);
    const out = new Float64Array(n);
    let acc = 0;
    for (let d = -rAvg; d <= rAvg; d++) acc += mn[(d + n) % n];
    for (let i = 0; i < n; i++) {
      out[i] = Math.max(hw + 0.5, acc / (2 * rAvg + 1));
      acc += mn[(i + rAvg + 1) % n] - mn[(i - rAvg + n) % n];
    }
    return out;
  }

  /** lado do corretor na amostra (0 = sem corretor) */
  kerbSideAt(index: number): -1 | 0 | 1 {
    return this.kerbSide[((index % this.count) + this.count) % this.count] as -1 | 0 | 1;
  }

  /** corretores no interior das curvas apertadas, com um pouco de folga antes e depois */
  private autoKerbs(): KerbSpan[] {
    const n = this.count;
    const step = this.length / n;
    const kMin = 1 / this.disc.track.kerbAutoRadius;
    const side = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      const k = this.curvature[i];
      if (Math.abs(k) >= kMin) side[i] = k > 0 ? 1 : -1;
    }
    // estender (RC: 0,6 m) para cada lado
    const ext = Math.round(this.disc.track.kerbExtend / step);
    const grown = new Int8Array(side);
    for (let i = 0; i < n; i++) {
      if (side[i] === 0) continue;
      for (let d = -ext; d <= ext; d++) {
        const j = (i + d + n) % n;
        if (grown[j] === 0) grown[j] = side[i];
      }
    }
    // agrupar em troços
    const spans: KerbSpan[] = [];
    let s0 = 0;
    while (s0 < n && grown[s0] !== 0) s0++; // começar fora de um corretor
    if (s0 === n) return [];
    for (let k = 0; k < n; k++) {
      const i = (s0 + k) % n;
      if (grown[i] === 0) continue;
      const sd = grown[i] as 1 | -1;
      let len = 0;
      while (len < n && grown[(i + len) % n] === sd) len++;
      if (len * step >= 1) spans.push({ from: i, to: (i + len) % n, side: sd });
      k += len - 1;
    }
    return spans;
  }

  /** vetor "esquerda" da pista na amostra i (perpendicular à tangente) */
  leftX(i: number): number {
    return this.tz[i];
  }
  leftZ(i: number): number {
    return -this.tx[i];
  }

  /**
   * Ponto do eixo mais próximo de (x, z). Com `hint` >= 0 procura só numa
   * janela à volta dessa amostra (evita saltar para outra parte da pista
   * quando duas secções passam perto uma da outra — e, num cruzamento em dois
   * níveis, mantém o carro no seu nível: os dois troços estão longe ao longo
   * da volta, fora da janela).
   *
   * Sem `hint` (< 0) a procura é em toda a pista, só no plano — serve para o
   * cenário (que tem de evitar os dois níveis). Para pôr um carro na pista
   * sem índice conhecido numa pista com desníveis, dá-se a altura `y` do
   * carro: a diferença de altura também conta, e o carro fica no seu nível.
   */
  query(x: number, z: number, hint: number, out: TrackQuery, y?: number): TrackQuery {
    const n = this.count;
    let best = -1;
    let bestD = Infinity;
    if (hint >= 0) {
      const w = this.disc.track.queryWindow; // RC: ±12 m
      for (let k = -w; k <= w; k++) {
        const i = (hint + k + n) % n;
        const dx = x - this.px[i];
        const dz = z - this.pz[i];
        const d = dx * dx + dz * dz;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    } else {
      const wy = y != null && this.hasElevation ? 6 : 0;
      for (let i = 0; i < n; i++) {
        const dx = x - this.px[i];
        const dz = z - this.pz[i];
        const dy = wy * ((y ?? 0) - this.py[i]);
        const d = dx * dx + dz * dz + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    const dx = x - this.px[best];
    const dz = z - this.pz[best];
    out.index = best;
    out.lateral = dx * this.leftX(best) + dz * this.leftZ(best);
    out.distance = this.dist[best] + dx * this.tx[best] + dz * this.tz[best];
    return out;
  }

  /** ângulo de orientação (yaw, convenção do carro) da pista na amostra i */
  headingAt(i: number): number {
    // frente do carro = (cos ψ, -sin ψ)
    return Math.atan2(-this.tz[i], this.tx[i]);
  }
}

/** Catmull-Rom uniforme, circuito fechado */
function sampleCatmullRom(pts: [number, number][], perSegment: number): [number, number][] {
  const out: [number, number][] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let k = 0; k < perSegment; k++) {
      const t = k / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const c = (a: number, b: number, c_: number, d: number) =>
        0.5 * (2 * b + (-a + c_) * t + (2 * a - 5 * b + 4 * c_ - d) * t2 + (-a + 3 * b - 3 * c_ + d) * t3);
      out.push([c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  return out;
}
