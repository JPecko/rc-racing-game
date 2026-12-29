/**
 * Ajudas para desenhar traçados como dados.
 *
 * `cantos` constrói o eixo de uma pista a partir de um polígono: cada vértice
 * leva o raio da curva que o arredonda (0 = o eixo passa pelo vértice, para
 * marcar a meta a meio de uma reta, por exemplo). Entre curvas fica uma reta
 * com pontos de ~`passo` metros, para a spline não "inchar". Curvas à direita
 * ou à esquerda saem do próprio polígono (vértices côncavos dão curvas à
 * esquerda num circuito no sentido dos ponteiros do relógio).
 */
export type Vertice = [x: number, z: number, raio: number];

/**
 * Resultado de `tryCantos`: os pontos do eixo, ou o erro e o lado (índice do
 * vértice onde começa) onde as curvas não cabem. Atenção: as pistas do editor
 * guardam só os vértices e voltam a passar por aqui — mudar este algoritmo muda
 * as pistas guardadas (subir TRACK_FILE_VERSION em customFormat.ts).
 */
export type CantosResult = { ok: true; points: [number, number][] } | { ok: false; error: string; edge: number };

export function cantos(v: Vertice[], passo = 6): [number, number][] {
  const r = tryCantos(v, passo);
  if (!r.ok) throw new Error(r.error);
  return r.points;
}

export function tryCantos(v: Vertice[], passo = 6): CantosResult {
  const n = v.length;
  if (n < 3) return { ok: false, error: 'cantos: são precisos pelo menos 3 vértices', edge: 0 };
  // pontos de entrada e saída de cada curva
  const arcos = v.map(([x, z, r], i) => {
    const [px, pz] = v[(i - 1 + n) % n];
    const [nx, nz] = v[(i + 1) % n];
    const l1 = Math.hypot(x - px, z - pz);
    const l2 = Math.hypot(nx - x, nz - z);
    const d1x = (x - px) / l1, d1z = (z - pz) / l1;
    const d2x = (nx - x) / l2, d2z = (nz - z) / l2;
    // ângulo de viragem, positivo = à direita (no plano XZ, como `arco`)
    const vira = Math.atan2(d1x * d2z - d1z * d2x, d1x * d2x + d1z * d2z);
    const t = r > 0 ? r * Math.tan(Math.abs(vira) / 2) : 0;
    return { x, z, r, vira, t, d1x, d1z, d2x, d2z };
  });
  const out: [number, number][] = [];
  const push = (x: number, z: number) => {
    // duas curvas encostadas: o fim de uma é o início da outra
    const last = out[out.length - 1];
    if (last && Math.hypot(last[0] - x, last[1] - z) < 0.3) return;
    out.push([+x.toFixed(2), +z.toFixed(2)]);
  };
  for (let i = 0; i < n; i++) {
    const a = arcos[i];
    const b = arcos[(i + 1) % n];
    const lado = Math.hypot(b.x - a.x, b.z - a.z);
    if (a.t + b.t > lado + 1e-6) {
      return {
        ok: false,
        error: `cantos: curvas em (${a.x}, ${a.z}) e (${b.x}, ${b.z}) não cabem no lado (${(a.t + b.t).toFixed(1)} > ${lado.toFixed(1)} m)`,
        edge: i,
      };
    }
    // curva no vértice i
    if (a.t === 0) {
      push(a.x, a.z);
    } else {
      const ex = a.x - a.d1x * a.t, ez = a.z - a.d1z * a.t;
      const s = Math.sign(a.vira);
      const cx = ex - a.d1z * a.r * s, cz = ez + a.d1x * a.r * s;
      const a0 = Math.atan2(ez - cz, ex - cx);
      const k = Math.max(2, Math.round(Math.abs(a.vira) / (Math.PI / 8)));
      for (let j = 0; j <= k; j++) {
        const ang = a0 + (a.vira * j) / k;
        push(cx + a.r * Math.cos(ang), cz + a.r * Math.sin(ang));
      }
    }
    // reta até à curva seguinte
    const sx = a.x + a.d2x * a.t, sz = a.z + a.d2z * a.t;
    const fx = b.x - b.d1x * b.t, fz = b.z - b.d1z * b.t;
    const len = Math.hypot(fx - sx, fz - sz);
    const m = Math.floor(len / passo);
    for (let j = 1; j <= m; j++) {
      const f = j / (m + 1);
      push(sx + (fx - sx) * f, sz + (fz - sz) * f);
    }
  }
  return { ok: true, points: out };
}
