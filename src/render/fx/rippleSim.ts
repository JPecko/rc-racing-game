/**
 * Ondulação de uma poça: equação de onda discreta numa grelha pequena (N×N),
 * no CPU. Com 64×64 são 4096 células por passo — dezenas de microssegundos —
 * e só se simulam as poças perto do carro ou que ainda têm ondas; o resultado
 * vai para uma DataTexture (ver puddles.ts). Mais barato e simples do que um
 * ping-pong de render targets na GPU para um punhado de poças pequenas.
 *
 * As células fora de água ficam presas a 0 (parede): as ondas refletem na
 * borda da poça (com inversão, como numa margem fixa) e vão-se apagando com o
 * amortecimento.
 */
export class RippleSim {
  /** altura atual (m) por célula */
  cur: Float32Array;
  private prev: Float32Array;
  /** 1 = água, 0 = margem (parede) */
  private readonly wet: Uint8Array;
  /** maior |altura| no último passo (para saber quando a poça acalmou) */
  energy = 0;

  /**
   * @param N lado da grelha
   * @param field campo da forma (> 0 = água), N×N
   */
  constructor(
    readonly N: number,
    field: Float32Array,
  ) {
    this.cur = new Float32Array(N * N);
    this.prev = new Float32Array(N * N);
    this.wet = new Uint8Array(N * N);
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) this.wet[j * N + i] = field[j * N + i] > 0 ? 1 : 0;
  }

  /** a água na célula (i, j)? */
  isWet(i: number, j: number): boolean {
    return i >= 0 && j >= 0 && i < this.N && j < this.N && this.wet[j * this.N + i] === 1;
  }

  /**
   * Empurra a água para baixo à volta de (u, v) (coordenadas 0..1 da grelha),
   * com um pincel gaussiano de ~`radius` células: uma roda a passar, uma gota
   * a cair. `amount` em metros (negativo = cova).
   */
  disturb(u: number, v: number, amount: number, radius = 1.4): void {
    const N = this.N;
    const ci = u * N - 0.5;
    const cj = v * N - 0.5;
    const r = Math.ceil(radius * 2);
    const i0 = Math.max(1, Math.floor(ci) - r), i1 = Math.min(N - 2, Math.ceil(ci) + r);
    const j0 = Math.max(1, Math.floor(cj) - r), j1 = Math.min(N - 2, Math.ceil(cj) + r);
    const k2 = 1 / (radius * radius);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * N + i;
        if (!this.wet[k]) continue;
        const d2 = (i - ci) * (i - ci) + (j - cj) * (j - cj);
        const h = this.cur[k] + amount * Math.exp(-d2 * k2);
        this.cur[k] = h < -0.02 ? -0.02 : h > 0.02 ? 0.02 : h;
      }
    }
    this.energy = Math.max(this.energy, Math.abs(amount));
  }

  /**
   * Um passo da equação de onda: h' = (2h − h₋ + c²·∇²h)·amortecimento.
   * `c2` = (c·dt/dx)², estável até 0,5.
   */
  step(c2: number, damping: number): void {
    const N = this.N;
    const cur = this.cur;
    const nxt = this.prev; // reaproveita o buffer do passo anterior
    const wet = this.wet;
    let e = 0;
    for (let j = 1; j < N - 1; j++) {
      let k = j * N + 1;
      for (let i = 1; i < N - 1; i++, k++) {
        if (!wet[k]) {
          nxt[k] = 0;
          continue;
        }
        const c = cur[k];
        const lap = cur[k - 1] + cur[k + 1] + cur[k - N] + cur[k + N] - 4 * c;
        const h = (2 * c - nxt[k] + c2 * lap) * damping;
        nxt[k] = h;
        const a = h < 0 ? -h : h;
        if (a > e) e = a;
      }
    }
    this.prev = cur;
    this.cur = nxt;
    this.energy = e;
  }

  /** água parada outra vez */
  reset(): void {
    this.cur.fill(0);
    this.prev.fill(0);
    this.energy = 0;
  }
}
