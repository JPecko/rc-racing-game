import type { Vehicle } from './vehicle';

/**
 * Passagem pelos corretores: a física do carro é plana, isto junta-lhe o pouco que
 * um corretor faz de verdade (para pilotos que os usam a cada volta, quase nada):
 *
 *  - o chassis segue as alturas das quatro rodas (subida, inclinação lateral e
 *    longitudinal) como uma massa sobre molas rígidas — no kart são os próprios pneus,
 *    ~9 Hz e pouco amortecidos — e só empurrada para cima: se a rampa o atira, sobe e
 *    cai com a gravidade (o pequeno salto ao atacar o corretor depressa)
 *  - cada roda que sobe gasta um pouco de velocidade (o choque com a aresta)
 *  - uma roda que fica momentaneamente descarregada (o chassis acima dela, ao cair do
 *    corretor ou no salto) agarra menos: `gripScale` vai para o piso dessa roda no
 *    passo seguinte
 *
 * A atitude (heave, roll, pitch) é para a malha e para a câmara de bordo.
 */
export interface KerbRideParams {
  /** frequência própria da subida e da inclinação (Hz) e amortecimento relativo */
  freq: number;
  zeta: number;
  /** deflexão estática do pneu (m): abaixo disto a roda perde carga e aderência */
  tyreDeflection: number;
  /** fração da velocidade perdida por metro de subida de cada roda */
  scrub: number;
}

export const KART_KERB_RIDE: KerbRideParams = { freq: 9, zeta: 0.25, tyreDeflection: 0.008, scrub: 0.08 };
export const RC_KERB_RIDE: KerbRideParams = { freq: 12, zeta: 0.3, tyreDeflection: 0.003, scrub: 0.08 };

const G = 9.81;

export class KerbRide {
  /** subida do chassis (m), inclinação lateral (rad, + = esquerda para cima) e longitudinal (rad, + = frente para cima) */
  heave = 0;
  roll = 0;
  pitch = 0;
  private vHeave = 0;
  private vRoll = 0;
  private vPitch = 0;
  /** aderência relativa de cada roda (FL, FR, RL, RR) para o passo seguinte */
  readonly gripScale = [1, 1, 1, 1];
  private readonly prev = [0, 0, 0, 0];
  private started = false;

  constructor(private readonly p: KerbRideParams) {}

  reset(): void {
    this.heave = this.roll = this.pitch = 0;
    this.vHeave = this.vRoll = this.vPitch = 0;
    this.gripScale.fill(1);
    this.prev.fill(0);
    this.started = false;
  }

  /** `h`: altura do chão debaixo de cada roda acima do asfalto (m): FL, FR, RL, RR */
  step(dt: number, car: Vehicle, h: readonly number[]): void {
    const X = car.wheelX;
    const Y = car.wheelY;
    // plano que melhor assenta nas quatro rodas
    const tf = Y[0] - Y[1];
    const tr = Y[2] - Y[3];
    const wb = (X[0] + X[1]) / 2 - (X[2] + X[3]) / 2;
    const heaveT = (h[0] + h[1] + h[2] + h[3]) / 4;
    const rollT = ((h[0] - h[1]) / tf + (h[2] - h[3]) / tr) / 2;
    const pitchT = ((h[0] + h[1]) / 2 - (h[2] + h[3]) / 2) / wb;
    const w = 2 * Math.PI * this.p.freq;
    const k = w * w;
    const c = 2 * this.p.zeta * w;
    // os pneus só empurram: acima do ponto de contacto o chassis está em queda livre
    const aH = Math.max(k * (heaveT - this.heave) - c * this.vHeave, -G);
    this.vHeave += aH * dt;
    this.heave += this.vHeave * dt;
    this.vRoll += (k * (rollT - this.roll) - c * this.vRoll) * dt;
    this.roll += this.vRoll * dt;
    this.vPitch += (k * (pitchT - this.pitch) - c * this.vPitch) * dt;
    this.pitch += this.vPitch * dt;

    let keep = 1;
    for (let i = 0; i < 4; i++) {
      // compressão do pneu em relação ao chassis: negativa = a roda descarrega
      const body = this.heave + this.roll * Y[i] + this.pitch * X[i];
      const comp = h[i] - body;
      // (o chassis é rígido: com uma só roda no corretor a roda em diagonal alivia um pouco)
      this.gripScale[i] = Math.min(1, Math.max(0.6, 1 + comp / (2 * this.p.tyreDeflection)));
      const up = this.started ? h[i] - this.prev[i] : 0;
      if (up > 0) keep *= 1 - this.p.scrub * up;
      this.prev[i] = h[i];
    }
    this.started = true;
    if (keep < 1) {
      car.vx *= keep;
      car.vz *= keep;
    }
  }
}
