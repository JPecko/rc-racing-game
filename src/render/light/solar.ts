/**
 * Posição do sol a partir da hora, do dia do ano e da latitude (fórmulas da
 * NOAA simplificadas; hora solar local, sem equação do tempo nem fuso).
 *
 * Convenção do mundo do jogo (y para cima): o norte é −z e o este é −x — assim
 * o sol de série (`SUN_DIR` em sky.ts, ~48° de elevação) fica a sudoeste, como
 * sempre se disse. Sem `?sun=` a direção de série não muda (as sombras pintadas
 * e o resto ficam como estavam); `?sun=HH:MM[&lat=38.6&day=200]` muda-a no
 * arranque, antes de qualquer módulo a ler.
 */

/** Palmela (latitude dos recintos) */
export const DEFAULT_LAT = 38.6;
/** fim de julho */
export const DEFAULT_DAY = 205;

export interface SolarPosition {
  /** elevação acima do horizonte (rad) */
  elevation: number;
  /** azimute a partir do norte, no sentido dos ponteiros (rad) */
  azimuth: number;
}

export function solarPosition(hour: number, day = DEFAULT_DAY, lat = DEFAULT_LAT): SolarPosition {
  const g = ((2 * Math.PI) / 365) * (day - 1 + (hour - 12) / 24);
  const decl =
    0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const ha = ((hour - 12) * 15 * Math.PI) / 180;
  const phi = (lat * Math.PI) / 180;
  const sinEl = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha);
  const elevation = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const cosAz = (Math.sin(decl) - Math.sin(elevation) * Math.sin(phi)) / (Math.cos(elevation) * Math.cos(phi));
  let azimuth = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (ha > 0) azimuth = 2 * Math.PI - azimuth;
  return { elevation, azimuth };
}

/** direção unitária para o sol no mundo do jogo (−z norte, −x este) */
export function solarDirection(p: SolarPosition): { x: number; y: number; z: number } {
  const c = Math.cos(p.elevation);
  const east = c * Math.sin(p.azimuth);
  const north = c * Math.cos(p.azimuth);
  return { x: -east, y: Math.sin(p.elevation), z: -north };
}

/** posição (elevação, azimute) de uma direção do mundo do jogo */
export function positionOf(d: { x: number; y: number; z: number }): SolarPosition {
  const az = Math.atan2(-d.x, -d.z);
  return { elevation: Math.asin(Math.max(-1, Math.min(1, d.y))), azimuth: az < 0 ? az + 2 * Math.PI : az };
}

/** hora solar (tarde) a que o sol tem esta elevação no dia/latitude de série — só para mostrar */
export function afternoonHourFor(elevation: number, day = DEFAULT_DAY, lat = DEFAULT_LAT): number {
  let lo = 12;
  let hi = 21;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (solarPosition(m, day, lat).elevation > elevation) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** `?sun=HH:MM` (e `lat`, `day`) → direção, ou null sem o parâmetro */
export function sunFromUrl(search: string): { x: number; y: number; z: number } | null {
  const q = new URLSearchParams(search);
  const s = q.get('sun');
  if (!s) return null;
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(s);
  if (!m) return null;
  const hour = Number(m[1]) + Number(m[2] ?? 0) / 60;
  const lat = Number(q.get('lat') ?? DEFAULT_LAT);
  const day = Number(q.get('day') ?? DEFAULT_DAY);
  const p = solarPosition(hour, Number.isFinite(day) ? day : DEFAULT_DAY, Number.isFinite(lat) ? lat : DEFAULT_LAT);
  // nunca abaixo de 2° (sem noite: as sombras e o céu não estão feitos para isso)
  p.elevation = Math.max(p.elevation, (2 * Math.PI) / 180);
  return solarDirection(p);
}
