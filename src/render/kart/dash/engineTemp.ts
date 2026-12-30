import { tune } from '../tuning';

/**
 * Temperatura da água do motor (°C) para o painel: um só nó térmico com
 * inércia. Entra calor pela carga do motor (acelerador × rpm, mais um mínimo
 * ao ralenti) e sai pelo radiador, mais depressa com o ar da velocidade:
 *
 *   C·dT/dt = q·(q0 + acelerador·rpm/rpmMax) − (k0 + kv·v)·(T − Tar)
 *
 * Com os valores por omissão: ~42 °C à saída das boxes, 50–58 °C a rodar
 * depressa, constante de tempo de ~1 min (o sensor e a água são lentos).
 */
const P = {
  amb: tune('painel: temperatura', 'ar (°C)', 22, 0, 40, 1),
  start: tune('painel: temperatura', 'inicial (°C)', 42, 15, 70, 1),
  heat: tune('painel: temperatura', 'calor (°C/s a fundo)', 0.8, 0, 3),
  idle: tune('painel: temperatura', 'carga ao ralenti', 0.08, 0, 0.4),
  coolBase: tune('painel: temperatura', 'arrefecimento parado (1/s)', 0.0024, 0, 0.02, 0.0001),
  coolAir: tune('painel: temperatura', 'arrefecimento por m/s', 0.00066, 0, 0.004, 0.00001),
  hot: tune('painel: temperatura', 'alarme quente (°C)', 65, 40, 100, 1),
  cold: tune('painel: temperatura', 'aviso frio (°C)', 40, 0, 60, 1),
};

export class EngineTemp {
  /** °C */
  value = P.start.value;

  update(dt: number, rpm: number, rpmMax: number, throttle: number, speed: number): void {
    if (dt <= 0) return;
    const load = P.idle.value + Math.max(0, Math.min(1, throttle)) * Math.min(1, rpm / rpmMax);
    const k = P.coolBase.value + P.coolAir.value * Math.max(0, speed);
    // passo exato do nó linear (estável com qualquer dt)
    const eq = P.amb.value + (P.heat.value * load) / Math.max(1e-6, k);
    this.value = eq + (this.value - eq) * Math.exp(-k * dt);
  }

  get hot(): boolean {
    return this.value >= P.hot.value;
  }
  get cold(): boolean {
    return this.value < P.cold.value;
  }
}
