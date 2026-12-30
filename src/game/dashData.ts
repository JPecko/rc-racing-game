/**
 * Telemetria para o painel do volante do kart (objeto 3D, não HUD). O HUD
 * preenche-o nos mesmos sítios onde atualiza o ecrã (é a mesma fonte de
 * verdade) e a malha do kart lê-o a cada frame. Valores em SI (s, m/s, rpm).
 */
export interface DashData {
  /** tempo da volta atual (s) e se o cronómetro está a contar */
  lapTime: number;
  running: boolean;
  /** volta inválida (corte, reposição) */
  valid: boolean;
  /** última e melhor volta (s; null = ainda não há) */
  lastLap: number | null;
  bestLap: number | null;
  /** delta para a referência (s; − = mais rápido; null = sem referência) */
  delta: number | null;
  /** volta atual e total (total 0 = sem limite, contrarrelógio) */
  lap: number;
  laps: number;
  /** m/s */
  speed: number;
}

export function createDashData(): DashData {
  return { lapTime: 0, running: false, valid: true, lastLap: null, bestLap: null, delta: null, lap: 0, laps: 0, speed: 0 };
}
