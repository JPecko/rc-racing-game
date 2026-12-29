import type { Vehicle } from './vehicle';
import type { Track } from '../track/track';

/** aceleração da gravidade (m/s²) */
const G = 9.81;

/**
 * Gravidade ao longo do declive (pistas com rampas): a física do carro é plana,
 * por isso a componente do peso paralela ao piso entra aqui como uma aceleração
 * na direção da tangente da pista — mais lento a subir, mais rápido a descer.
 * As pistas não têm inclinação lateral, só longitudinal. Numa pista plana (ou
 * fora das rampas) o declive é 0 e isto não faz nada.
 *
 * Chama-se uma vez por passo, com o índice atual do carro na pista.
 */
export function applySlope(car: Vehicle, track: Track, index: number, dt: number): void {
  if (index < 0) return;
  const g = track.grade[index];
  if (g === 0) return;
  // sin θ do declive, no sentido normal da pista
  const dv = ((-G * g) / Math.sqrt(1 + g * g)) * dt;
  car.vx += dv * track.tx[index];
  car.vz += dv * track.tz[index];
}
