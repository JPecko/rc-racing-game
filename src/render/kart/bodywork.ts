import * as THREE from 'three';

/**
 * Carenagem de plástico moldado (polietileno rotomoldado) de um kart CIK
 * moderno: desenho próprio, nas proporções das carenagens de competição atuais
 * (nariz largo com capô central e orelhas, painel frontal envolvente, pontões
 * esculpidos, para-choques traseiro a toda a largura).
 *
 * Cada peça é uma **casca** com espessura: a planta (contorno visto de cima),
 * a superfície de cima (um campo de alturas sobre a planta), o bordo
 * arredondado (raio por ponto do contorno) e a parede que desce até ao lábio
 * de baixo; por dentro, a mesma casca recuada da espessura, e o lábio fecha as
 * duas (o bordo de plástico vê-se de baixo e nas aberturas). Malhas em grelha
 * (topologia limpa, normais suaves), UV em metros ao longo da superfície (sem
 * as costuras do mapeamento por caixa).
 */

export interface EdgeSpec {
  /** raio do bordo de cima (m) */
  r: number;
  /** altura do lábio de baixo (m, ao chão) */
  bottom: number;
  /** quanto a parede avança para fora ao descer (m por m de descida) */
  rake?: number;
  /** aba do lábio para fora (m) */
  lip?: number;
  /** recuo da parede (m) em função da fração da descida f (0 = em cima, 1 = em baixo): frisos e canais */
  inset?: (f: number) => number;
}

export interface ShellSpec {
  /** pontos de controlo do contorno em planta [x, z], fechado, à volta do centro */
  outline: [number, number][];
  /** centro (a planta tem de ser "em estrela" vista daqui) */
  centre: [number, number];
  /** altura da superfície de cima em (x, z) */
  height: (x: number, z: number) => number;
  /** bordo e parede em cada ponto do contorno (p = ponto, n = normal para fora, em planta) */
  edge: (p: THREE.Vector2, n: THREE.Vector2) => EdgeSpec;
  /** pontos à volta do contorno */
  around?: number;
  /** anéis do centro ao bordo */
  rings?: number;
  /** espessura do plástico (m) */
  thickness?: number;
}

const FILLET = 7;
const WALL = 7;

/** casca moldada: planta + campo de alturas + bordo redondo + parede + lábio, com espessura */
export function moldedShell(spec: ShellSpec): THREE.BufferGeometry {
  const NA = spec.around ?? 160;
  const NR = spec.rings ?? 26;
  const t = spec.thickness ?? 0.004;
  const curve = new THREE.CatmullRomCurve3(
    spec.outline.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    true,
    'centripetal',
  );
  const pts = curve.getSpacedPoints(NA).slice(0, NA);
  const c = new THREE.Vector2(spec.centre[0], spec.centre[1]);
  // linhas: [centro] + NR anéis de cima + filete + parede + lábio
  const rows: THREE.Vector3[][] = [];
  const P2 = pts.map((p) => new THREE.Vector2(p.x, p.z));
  const N2 = P2.map((p, j) => {
    const a = P2[(j + NA - 1) % NA];
    const b = P2[(j + 1) % NA];
    const tg = b.clone().sub(a).normalize();
    const n = new THREE.Vector2(tg.y, -tg.x);
    if (n.dot(p.clone().sub(c)) < 0) n.negate();
    return n;
  });
  const E = P2.map((p, j) => spec.edge(p, N2[j]));
  // filete: o topo acaba recuado de r; um quarto de círculo leva-o à parede vertical
  const inner = P2.map((p, j) => p.clone().addScaledVector(N2[j], -E[j].r));
  for (let i = 1; i <= NR; i++) {
    const rho = (i / NR) ** 0.75;
    rows.push(
      inner.map((q) => {
        const x = c.x + (q.x - c.x) * rho;
        const z = c.y + (q.y - c.y) * rho;
        return new THREE.Vector3(x, spec.height(x, z), z);
      }),
    );
  }
  const H = inner.map((q) => spec.height(q.x, q.y));
  for (let k = 1; k <= FILLET; k++) {
    const th = (k / FILLET) * (Math.PI / 2);
    rows.push(
      inner.map((q, j) => {
        const r = E[j].r;
        const n = N2[j];
        const o = r * Math.sin(th);
        return new THREE.Vector3(q.x + n.x * o, H[j] - r + r * Math.cos(th), q.y + n.y * o);
      }),
    );
  }
  for (let k = 1; k <= WALL; k++) {
    const f = k / WALL;
    rows.push(
      P2.map((p, j) => {
        const e = E[j];
        const yTop = H[j] - e.r;
        const yBot = e.bottom + 0.016;
        const y = yTop + (yBot - yTop) * f;
        const o = (e.rake ?? 0) * (yTop - y) - (e.inset?.(f) ?? 0);
        return new THREE.Vector3(p.x + N2[j].x * o, y, p.y + N2[j].y * o);
      }),
    );
  }
  // lábio: aba para fora e para baixo
  for (const [fo, fy] of [
    [0.55, 0.6],
    [1, 0.18],
    [0.92, 0],
  ] as const) {
    rows.push(
      P2.map((p, j) => {
        const e = E[j];
        const yTop = H[j] - e.r;
        const o = (e.rake ?? 0) * (yTop - e.bottom) + (e.lip ?? 0.004) * fo;
        return new THREE.Vector3(p.x + N2[j].x * o, e.bottom + 0.016 * fy, p.y + N2[j].y * o);
      }),
    );
  }
  const centre = new THREE.Vector3(c.x, spec.height(c.x, c.y), c.y);
  return assembleShell(centre, rows, t);
}

/** junta a casca de fora, a de dentro (recuada de t) e o bordo de baixo; UV em metros */
function assembleShell(centre: THREE.Vector3, rows: THREE.Vector3[][], t: number): THREE.BufferGeometry {
  const NA = rows[0].length;
  const NRow = rows.length;
  // ---- de fora
  const outer = gridGeometry(centre, rows, false);
  const on = outer.attributes.normal;
  // ---- de dentro: cada vértice recuado pela normal de fora
  const pos = outer.attributes.position;
  const innerRows: THREE.Vector3[][] = [];
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < NRow; i++) {
    const row: THREE.Vector3[] = [];
    for (let j = 0; j <= NA; j++) {
      const idx = 1 + i * (NA + 1) + j;
      v.fromBufferAttribute(pos, idx);
      n.fromBufferAttribute(on, idx);
      row.push(v.clone().addScaledVector(n, -t));
    }
    innerRows.push(row.slice(0, NA));
  }
  n.fromBufferAttribute(on, 0);
  const inner = gridGeometry(centre.clone().addScaledVector(n, -t), innerRows, true);
  // ---- bordo de baixo (meia cana entre a última linha de fora e a de dentro)
  const last = rows[NRow - 1];
  const lastIn = innerRows[NRow - 1];
  const rim: THREE.Vector3[][] = [last, ...[0.33, 0.66].map((f) => last.map((p, j) => p.clone().lerp(lastIn[j], f).add(new THREE.Vector3(0, -t * 0.45, 0)))), lastIn];
  const rimG = stripGeometry(rim);
  const parts = [outer, inner, rimG];
  // concatena (todas com posição, normal, uv; índices)
  let nv = 0;
  let ni = 0;
  for (const g of parts) {
    nv += g.attributes.position.count;
    ni += g.index!.count;
  }
  const P = new Float32Array(nv * 3);
  const Nn = new Float32Array(nv * 3);
  const U = new Float32Array(nv * 2);
  const I = new Uint32Array(ni);
  let ov = 0;
  let oi = 0;
  for (const g of parts) {
    P.set(g.attributes.position.array as Float32Array, ov * 3);
    Nn.set(g.attributes.normal.array as Float32Array, ov * 3);
    U.set(g.attributes.uv.array as Float32Array, ov * 2);
    const gi = g.index!.array;
    for (let k = 0; k < gi.length; k++) I[oi + k] = gi[k] + ov;
    ov += g.attributes.position.count;
    oi += gi.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(Nn, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  out.setIndex(new THREE.BufferAttribute(I, 1));
  return out;
}

/**
 * grelha em leque: o vértice 0 é o centro; cada linha tem NA+1 vértices (o
 * último repete o primeiro com outro u, costura do UV; as normais somam-se
 * dos dois lados para não se ver a costura)
 */
function gridGeometry(centre: THREE.Vector3, rows: THREE.Vector3[][], flip: boolean): THREE.BufferGeometry {
  const NA = rows[0].length;
  const NRow = rows.length;
  const nv = 1 + NRow * (NA + 1);
  const P = new Float32Array(nv * 3);
  const U = new Float32Array(nv * 2);
  P.set([centre.x, centre.y, centre.z], 0);
  // u: comprimento ao longo da linha (média das linhas de fora), v: distância desde o centro
  const vAcc = new Float32Array(NA).fill(0);
  const uLen = (row: THREE.Vector3[]) => {
    const acc = [0];
    for (let j = 1; j <= NA; j++) acc.push(acc[j - 1] + row[j % NA].distanceTo(row[j - 1]));
    return acc;
  };
  const uRef = uLen(rows[Math.min(NRow - 1, Math.floor(NRow * 0.55))]);
  for (let i = 0; i < NRow; i++) {
    const row = rows[i];
    const prev = i === 0 ? null : rows[i - 1];
    for (let j = 0; j <= NA; j++) {
      const p = row[j % NA];
      const idx = 1 + i * (NA + 1) + j;
      P.set([p.x, p.y, p.z], idx * 3);
      if (j < NA) vAcc[j] += prev ? p.distanceTo(prev[j]) : p.distanceTo(centre);
      U[idx * 2] = uRef[j];
      U[idx * 2 + 1] = vAcc[j % NA];
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < NA; j++) {
    const a = 1 + j;
    const b = 1 + j + 1;
    if (flip) idx.push(0, a, b);
    else idx.push(0, b, a);
  }
  for (let i = 0; i < NRow - 1; i++) {
    for (let j = 0; j < NA; j++) {
      const a = 1 + i * (NA + 1) + j;
      const b = a + 1;
      const c = a + NA + 1;
      const d = c + 1;
      if (flip) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  seamNormals(g, NRow, NA);
  fixOrientation(g, flip);
  return g;
}

/** soma as normais dos dois vértices da costura do UV */
function seamNormals(g: THREE.BufferGeometry, NRow: number, NA: number): void {
  const n = g.attributes.normal;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i < NRow; i++) {
    const i0 = 1 + i * (NA + 1);
    const i1 = i0 + NA;
    a.fromBufferAttribute(n, i0);
    b.fromBufferAttribute(n, i1);
    a.add(b).normalize();
    n.setXYZ(i0, a.x, a.y, a.z);
    n.setXYZ(i1, a.x, a.y, a.z);
  }
}

/** a casca de fora tem de ter as normais para fora (o centro de cima aponta para cima) */
function fixOrientation(g: THREE.BufferGeometry, inner: boolean): void {
  const ny = g.attributes.normal.getY(0);
  if ((ny < 0) !== inner) {
    const ix = g.index!.array as Uint32Array | Uint16Array;
    for (let k = 0; k < ix.length; k += 3) {
      const tmp = ix[k + 1];
      ix[k + 1] = ix[k + 2];
      ix[k + 2] = tmp;
    }
    g.index!.needsUpdate = true;
    g.computeVertexNormals();
  }
}

/** faixa entre linhas fechadas (o lábio de baixo) */
function stripGeometry(rows: THREE.Vector3[][]): THREE.BufferGeometry {
  const NA = rows[0].length;
  const P: number[] = [];
  const U: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    let acc = 0;
    for (let j = 0; j <= NA; j++) {
      const p = rows[i][j % NA];
      if (j > 0) acc += p.distanceTo(rows[i][j - 1]);
      P.push(p.x, p.y, p.z);
      U.push(acc, i * 0.002);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < NA; j++) {
      const a = i * (NA + 1) + j;
      const b = a + 1;
      const c = a + NA + 1;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // o lábio olha para baixo: se a normal média sobe, vira
  let sy = 0;
  const n = g.attributes.normal;
  for (let k = 0; k < n.count; k++) sy += n.getY(k);
  if (sy > 0) {
    const ix = g.index!.array as Uint32Array | Uint16Array;
    for (let k = 0; k < ix.length; k += 3) {
      const tmp = ix[k + 1];
      ix[k + 1] = ix[k + 2];
      ix[k + 2] = tmp;
    }
    g.computeVertexNormals();
  }
  return g;
}

// ---------------------------------------------------------------------------
// funções de forma

const sm = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const mirror = (half: [number, number][]): [number, number][] => {
  // half: de z = 0 à frente, à volta pelo lado +z, até z = 0 atrás (sem os pontos em z = 0 repetidos)
  const other = half
    .slice(1, -1)
    .reverse()
    .map(([x, z]) => [x, -z] as [number, number]);
  return [...half, ...other];
};

// ---------------------------------------------------------------------------
// nariz (spoiler da frente): base preta em chevron, duas asas e a espinha central

/** zona preta de cada peça (1 = plástico preto, 0 = cor do kart), pela posição local */
export type BlackFn = (p: THREE.Vector3) => number;

/** aresta da frente do nariz em planta (chevron): x da frente em função de |z| */
const noseFrontX = (az: number): number => 1.05 - 0.29 * az;
/** altura do cimo da base do nariz */
export const noseBaseH = (x: number, z: number): number => 0.086 + 0.006 * sm(0.9, 0.78, x) - 0.004 * sm(0.45, 0.58, Math.abs(z));

/**
 * Base do nariz (preta): lâmina baixa e larga, em seta vista de cima (ponta ao
 * centro, lados a recuar até aos cantos), face da frente inclinada com lábio.
 * As asas e a espinha assentam nela.
 */
export function noseBaseShell(): THREE.BufferGeometry {
  const half: [number, number][] = [
    [noseFrontX(0), 0],
    [noseFrontX(0.2), 0.2],
    [noseFrontX(0.4), 0.4],
    [noseFrontX(0.55) - 0.006, 0.553],
    [0.875, 0.578],
    [0.81, 0.583],
    [0.782, 0.56],
    [0.777, 0.45],
    [0.778, 0.3],
    [0.768, 0.18],
    [0.752, 0],
  ];
  return moldedShell({
    outline: mirror(half),
    centre: [0.88, 0],
    around: 176,
    rings: 18,
    height: noseBaseH,
    edge: (_p, n) => {
      const front = sm(0.2, 0.7, n.x);
      return { r: 0.008 + 0.014 * front, bottom: 0.04, rake: 0.3 * front, lip: 0.004 + 0.01 * front };
    },
  });
}

/** asa do nariz (s = +1 esquerda), à frente da roda: cimo a subir para fora e para trás, placa de fora preta */
export function noseWingShell(s: number): THREE.BufferGeometry {
  const fx = (az: number) => noseFrontX(az) - 0.04;
  const half: [number, number][] = [
    [fx(0.24), 0.24],
    [fx(0.4), 0.4],
    [fx(0.548) - 0.004, 0.548],
    [0.85, 0.562],
    [0.8, 0.566],
    [0.786, 0.545],
    [0.785, 0.45],
    [0.79, 0.32],
    [0.8, 0.252],
    [0.83, 0.236],
  ];
  const outline = half.map(([x, z]) => [x, s * z] as [number, number]);
  return moldedShell({
    outline,
    centre: [0.85, s * 0.42],
    around: 120,
    rings: 18,
    height: (x, z) => {
      const az = Math.abs(z);
      const zz = (az - 0.24) / 0.32;
      const xn = (x - 0.785) / 0.17;
      // cimo inclinado: sobe para fora e para trás; aresta de fora levantada (placa)
      return 0.118 + 0.045 * zz + 0.022 * (1 - Math.min(1, Math.max(0, xn))) + 0.012 * sm(0.5, 0.56, az);
    },
    edge: (_p, n) => {
      const front = sm(0.2, 0.75, n.x);
      return { r: 0.007 + 0.006 * front, bottom: 0.07, rake: 0.18 * front, lip: 0.003 };
    },
  });
}
export const noseWingBlack: BlackFn = (p) => (Math.abs(p.z) > 0.546 || p.y < 0.098 ? 1 : 0);

/** meia largura da espinha em x */
const spineHW = (x: number): number => 0.028 + 0.05 * Math.min(1, Math.max(0, (1.08 - x) / 0.54)) ** 0.9;
/** altura da crista da espinha em x: baixa na ponta, sobe até ao painel */
const spineH = (x: number): number => 0.09 + 0.152 * Math.min(1, Math.max(0, (1.08 - x) / 0.56)) ** 0.8;

/**
 * Espinha central: estreita em V, da ponta do nariz até à base do painel
 * frontal (sobe por cima das pontas dos pés); crista redonda, flancos pretos.
 */
export function noseSpineShell(): THREE.BufferGeometry {
  const xs = [1.08, 1.04, 0.98, 0.9, 0.8, 0.7, 0.62, 0.56];
  // atrás entra no painel frontal (que fica a x ≈ 0,485 a esta altura): a junta fica escondida pela chapa
  const half: [number, number][] = [[1.095, 0], ...xs.slice(1).map((x) => [x, spineHW(x)] as [number, number]), [0.5, spineHW(0.5)], [0.47, spineHW(0.5) * 0.9], [0.46, 0]];
  return moldedShell({
    outline: mirror(half),
    centre: [0.8, 0],
    around: 128,
    rings: 18,
    height: (x, z) => {
      const hw = spineHW(Math.min(1.08, Math.max(0.46, x)));
      const u = Math.min(1, Math.abs(z) / hw);
      return spineH(x) - 0.022 * u * u;
    },
    edge: (p) => {
      // à frente assenta na base; atrás fica no ar (os pés passam por baixo)
      const bottom = 0.075 + 0.1 * sm(0.8, 0.6, p.x);
      return { r: 0.012, bottom, rake: -0.05, lip: 0.002 };
    },
  });
}
export const noseSpineBlack: BlackFn = (p) => (p.y < spineH(p.x) - 0.02 ? 1 : 0);

// ---------------------------------------------------------------------------
// pontões

/** cota do degrau entre a saia preta e o corpo do pontão (m) */
export const POD_STEP = 0.137;

/** altura do cimo do pontão: cunha a direito da frente baixa à traseira alta, a cair para fora */
const podH = (x: number, z: number): number => {
  const az = Math.abs(z);
  const xn = Math.min(1, Math.max(0, (x + 0.27) / 0.71)); // 0 atrás, 1 à frente
  const wedge = 0.292 - 0.148 * xn + 0.012 * (1 - sm(0, 0.08, xn));
  const fall = -0.03 * sm(0.5, 0.72, az);
  // friso ao longo do cimo (aresta viva da cunha, a 2/3 para fora)
  const crease = 0.004 * Math.exp(-(((az - 0.6) / 0.014) ** 2)) * sm(0.05, 0.3, xn);
  return wedge + fall + crease;
};

/**
 * Pontão lateral em cunha (s = +1 esquerda, −1 direita): bico à frente com a
 * aresta em diagonal (a fugir do pneu da frente), largo atrás; cimo a subir a
 * direito até à traseira; saia preta larga em baixo, saliente, com o degrau
 * sempre à mesma cota (POD_STEP); traseira quase vertical.
 */
export function podShell(s: number): THREE.BufferGeometry {
  const half: [number, number][] = [
    [0.445, 0.435],
    [0.41, 0.49],
    [0.33, 0.585],
    [0.235, 0.69],
    [0.15, 0.712],
    [-0.1, 0.718],
    [-0.235, 0.716],
    [-0.264, 0.69],
    [-0.272, 0.56],
    [-0.264, 0.44],
    [-0.235, 0.418],
    [0.1, 0.416],
    [0.38, 0.418],
    [0.43, 0.424],
  ];
  const outline = half.map(([x, z]) => [x, s * z] as [number, number]);
  return moldedShell({
    outline,
    centre: [0.02, s * 0.57],
    around: 144,
    rings: 22,
    height: podH,
    edge: (p, n) => {
      const out = sm(0.35, 0.85, n.y * s); // face de fora (n.y é o z em planta)
      const front = sm(0.2, 0.8, n.x);
      const back = sm(0.4, 0.9, -n.x);
      const r = 0.012 + 0.008 * front + 0.006 * out;
      const yTop = podH(p.x, p.y) - r;
      const bottom = 0.074;
      // fração da descida onde fica o degrau (a cota é fixa, a parede muda de altura)
      const fb = Math.min(0.9, Math.max(0.1, (yTop - POD_STEP) / Math.max(0.02, yTop - bottom - 0.016)));
      const side = Math.max(out, 0.8 * front);
      return {
        r,
        bottom,
        rake: 0.06 * out,
        lip: 0.004 + 0.008 * side * (1 - back),
        // a saia (abaixo do degrau) sai para fora: inset negativo
        inset: (f) => -0.022 * side * (1 - back) * sm(fb - 0.02, fb + 0.1, f),
      };
    },
  });
}

// ---------------------------------------------------------------------------
// para-choques traseiro

/** cota do degrau entre a saia preta e o corpo do para-choques (m) */
export const REAR_STEP = 0.12;

/** altura do cimo do para-choques: centro baixo com nervuras, barbatanas altas atrás dos pneus a subir para trás */
export const rearH = (x: number, z: number): number => {
  const az = Math.abs(z);
  const xb = Math.min(1, Math.max(0, (-0.6 - x) / 0.24)); // 0 à frente, 1 atrás
  // barbatanas: sobem a direito para trás, como a cunha dos pontões
  const fin = sm(0.48, 0.6, az) * (0.03 + 0.045 * xb) - 0.01 * sm(0.75, 0.79, az);
  // nervuras transversais (a cada 11 cm) no meio
  const ribs = 0.006 * Math.pow(Math.max(0, Math.cos((z / 0.11) * Math.PI)), 6) * (1 - sm(0.36, 0.44, az));
  // a frente desce para o eixo
  return 0.196 + fin + ribs - 0.016 * sm(-0.64, -0.59, x);
};

/**
 * Para-choques traseiro obrigatório (CIK): a toda a largura das rodas de trás,
 * por trás delas; centro baixo com nervuras de reforço, barbatanas altas em
 * cunha atrás de cada pneu, e a mesma saia preta saliente dos pontões com o
 * degrau a cota fixa (REAR_STEP) atrás e dos lados.
 */
export function rearBumperShell(): THREE.BufferGeometry {
  const half: [number, number][] = [
    [-0.845, 0],
    [-0.843, 0.3],
    [-0.836, 0.6],
    [-0.822, 0.72],
    [-0.795, 0.775],
    [-0.745, 0.792],
    [-0.67, 0.795],
    [-0.615, 0.778],
    [-0.6, 0.72],
    [-0.605, 0.6],
    [-0.6, 0.5],
    [-0.585, 0.4],
    [-0.585, 0],
  ];
  return moldedShell({
    outline: mirror(half),
    centre: [-0.71, 0],
    around: 192,
    rings: 22,
    height: rearH,
    edge: (p, n) => {
      const back = sm(0.3, 0.85, -n.x);
      const side = sm(0.5, 0.9, Math.abs(n.y));
      const front = sm(0.4, 0.9, n.x);
      const r = 0.01 + 0.008 * back + 0.008 * side;
      const yTop = rearH(p.x, p.y) - r;
      const bottom = 0.055;
      const fb = Math.min(0.9, Math.max(0.1, (yTop - REAR_STEP) / Math.max(0.02, yTop - bottom - 0.016)));
      const out = Math.max(back, side) * (1 - front);
      return {
        r,
        bottom,
        rake: 0.08 * back,
        lip: 0.004 + 0.006 * out,
        // a saia (abaixo do degrau) sai para fora
        inset: (f) => -0.02 * out * sm(fb - 0.02, fb + 0.1, f),
      };
    },
  });
}

// ---------------------------------------------------------------------------
// painel frontal (Nassau)

/**
 * Painel frontal envolvente (no referencial da chapa: x à largura, y à altura,
 * +z para a frente): estreito em baixo, largo em cima com abas nos cantos,
 * curvado em planta (os lados recolhem para o piloto), nervura vertical ao
 * centro, bordo de cima enrolado para trás; plástico de 4 mm com os bordos
 * redondos.
 */
/** altura da chapa do painel frontal (referencial do painel) */
export const PANEL_H = 0.27;

/** z da face da frente do painel (referencial do painel) em x (largura) e v = y / PANEL_H, sem o bordo enrolado */
export const panelZ = (x: number, v: number): number => {
  let z = -1.5 * x * x - 0.9 * Math.pow(Math.abs(x), 3);
  // nervura vertical ao centro e dois vincos nas abas
  z += 0.007 * Math.exp(-((x / 0.028) ** 2)) * (1 - 0.6 * v);
  z -= 0.004 * Math.exp(-(((Math.abs(x) - 0.13) / 0.02) ** 2)) * sm(0.55, 0.8, v);
  // em baixo ao centro a chapa avança e abraça a crista da espinha (uma peça só à vista)
  z += 0.022 * (1 - sm(0, 0.3, v)) * Math.exp(-((x / 0.06) ** 2));
  return z;
};

export function nassauPanel(): THREE.BufferGeometry {
  const NU = 56;
  const NV = 40;
  const H = PANEL_H;
  const t = 0.004;
  const grid: THREE.Vector3[][] = [];
  for (let iv = 0; iv <= NV; iv++) {
    const v = iv / NV;
    const row: THREE.Vector3[] = [];
    // meia largura: 10 cm em baixo, 18 cm em cima, abas nos cantos de cima
    // em baixo tem a largura da espinha (que entra aqui), abre em cima
    const hw = 0.084 + 0.086 * sm(0.0, 0.75, v) + 0.022 * sm(0.72, 0.92, v) - 0.03 * sm(0.94, 1, v);
    for (let iu = 0; iu <= NU; iu++) {
      const u = (iu / NU) * 2 - 1;
      const x = u * hw;
      let y = v * H;
      // envolvente: os lados recolhem (para trás, −z)
      let z = panelZ(x, v);
      // bordo de cima enrolado para trás
      const curl = sm(0.84, 1, v);
      z -= 0.04 * curl * curl;
      y -= 0.012 * curl * curl;
      row.push(new THREE.Vector3(x, y, z));
    }
    grid.push(row);
  }
  return thickPatch(grid, t);
}

/** chapa com espessura a partir de uma grelha aberta (linhas × colunas): frente, costas e bordo redondo */
function thickPatch(grid: THREE.Vector3[][], t: number): THREE.BufferGeometry {
  const NV = grid.length;
  const NU = grid[0].length;
  const front = patchGeometry(grid, false);
  const fn = front.attributes.normal;
  const back: THREE.Vector3[][] = grid.map((row, i) => row.map((p, j) => p.clone().addScaledVector(new THREE.Vector3().fromBufferAttribute(fn, i * NU + j), -t)));
  const backG = patchGeometry(back, true);
  // contorno (ordem à volta) da frente e das costas
  const loop = (g: THREE.Vector3[][]): THREE.Vector3[] => {
    const out: THREE.Vector3[] = [];
    for (let j = 0; j < NU; j++) out.push(g[0][j]);
    for (let i = 1; i < NV; i++) out.push(g[i][NU - 1]);
    for (let j = NU - 2; j >= 0; j--) out.push(g[NV - 1][j]);
    for (let i = NV - 2; i > 0; i--) out.push(g[i][0]);
    return out;
  };
  const lf = loop(grid);
  const lb = loop(back);
  // meia cana: o meio sai para fora do contorno
  const cen = new THREE.Vector3();
  for (const p of lf) cen.add(p);
  cen.divideScalar(lf.length);
  const mid = (f: number) =>
    lf.map((p, k) => {
      const m = p.clone().lerp(lb[k], f);
      const out = m.clone().sub(cen);
      out.z = 0;
      return m.addScaledVector(out.normalize(), t * 0.45 * Math.sin(f * Math.PI));
    });
  const rim = stripGeometry([lf, mid(0.33), mid(0.66), lb]);
  // a faixa do bordo é fechada; as normais dela apontam para fora se a ordem for a certa: verifica pelo meio
  const rn = rim.attributes.normal;
  const rp = rim.attributes.position;
  let dot = 0;
  for (let k = 0; k < rn.count; k++) {
    const d = new THREE.Vector3().fromBufferAttribute(rp, k).sub(cen);
    d.z = 0;
    dot += d.x * rn.getX(k) + d.y * rn.getY(k);
  }
  if (dot < 0) {
    const ix = rim.index!.array as Uint32Array | Uint16Array;
    for (let k = 0; k < ix.length; k += 3) {
      const tmp = ix[k + 1];
      ix[k + 1] = ix[k + 2];
      ix[k + 2] = tmp;
    }
    rim.computeVertexNormals();
  }
  const parts = [front, backG, rim];
  let nv = 0;
  let ni = 0;
  for (const g of parts) {
    nv += g.attributes.position.count;
    ni += g.index!.count;
  }
  const P = new Float32Array(nv * 3);
  const N = new Float32Array(nv * 3);
  const U = new Float32Array(nv * 2);
  const I = new Uint32Array(ni);
  let ov = 0;
  let oi = 0;
  for (const g of parts) {
    P.set(g.attributes.position.array as Float32Array, ov * 3);
    N.set(g.attributes.normal.array as Float32Array, ov * 3);
    U.set(g.attributes.uv.array as Float32Array, ov * 2);
    const gi = g.index!.array;
    for (let k = 0; k < gi.length; k++) I[oi + k] = gi[k] + ov;
    ov += g.attributes.position.count;
    oi += gi.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  out.setIndex(new THREE.BufferAttribute(I, 1));
  return out;
}

/** grelha aberta; a frente olha para +z */
function patchGeometry(grid: THREE.Vector3[][], flip: boolean): THREE.BufferGeometry {
  const NV = grid.length;
  const NU = grid[0].length;
  const P: number[] = [];
  const U: number[] = [];
  for (let i = 0; i < NV; i++) for (let j = 0; j < NU; j++) {
    const p = grid[i][j];
    P.push(p.x, p.y, p.z);
    U.push(p.x, p.y);
  }
  const idx: number[] = [];
  for (let i = 0; i < NV - 1; i++)
    for (let j = 0; j < NU - 1; j++) {
      const a = i * NU + j;
      const b = a + 1;
      const c = a + NU;
      const d = c + 1;
      if (flip) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // frente para +z
  const nz = g.attributes.normal.getZ(Math.floor(NV / 2) * NU + Math.floor(NU / 2));
  if ((nz < 0) !== flip) {
    const ix = g.index!.array as Uint32Array | Uint16Array;
    for (let k = 0; k < ix.length; k += 3) {
      const tmp = ix[k + 1];
      ix[k + 1] = ix[k + 2];
      ix[k + 2] = tmp;
    }
    g.computeVertexNormals();
  }
  return g;
}

/** painel: abas de fora pretas */
// abas dos lados e, em baixo, os flancos em triângulo que continuam os flancos pretos da espinha
export const panelBlack: BlackFn = (p) => ((Math.abs(p.x) > 0.128 && p.y > 0.09) || Math.abs(p.x) > 0.05 + 0.75 * p.y ? 1 : 0);
/** pontão: saia de baixo e traseira pretas */
export const podBlack: BlackFn = (p) => (p.y < POD_STEP - 0.004 || p.x < -0.245 ? 1 : 0);
/** para-choques: metade de baixo preta */
export const rearBlack: BlackFn = (p) => (p.y < REAR_STEP - 0.004 ? 1 : 0);
