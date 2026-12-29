import type { Track, TrackDef } from './track';

/**
 * Sentido de corrida. A pista é a mesma nos dois sentidos (traçado, pisos,
 * corretores, barreiras e cenário não mudam); no sentido invertido a meta fica
 * no mesmo sítio e a volta faz-se ao contrário. Só a cronometragem, os setores,
 * a grelha, o delta e o aviso de sentido errado precisam de saber o sentido:
 * fazem as contas num "progresso" que cresce sempre no sentido de corrida.
 *
 * Índice de amostra da pista `i` (0 = meta, cresce no sentido normal) e
 * progresso `p` (0 = meta, cresce no sentido de corrida): no sentido invertido
 * p = (n − i) mod n.
 */

export const DIRECTION_LABELS = { normal: 'Normal', reversed: 'Invertido' } as const;

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** progresso (em amostras) no sentido de corrida, a partir do índice da pista */
export function progressIndex(count: number, index: number, reversed: boolean): number {
  return reversed ? mod(count - index, count) : index;
}

/** índice da pista que fica `progress` amostras depois da meta no sentido de corrida (negativo = antes da meta) */
export function indexAtProgress(count: number, progress: number, reversed: boolean): number {
  return mod(reversed ? -progress : progress, count);
}

/**
 * Distância (m) desde a meta no sentido de corrida, a partir de uma consulta à
 * pista (Track.query: amostra mais próxima + distância no sentido normal).
 * Junto à meta (amostra 0) a distância pode ser ligeiramente negativa, como no
 * sentido normal: assim a volta muda no mesmo instante em que a cronometragem
 * (por índices) dá a passagem pela meta.
 */
export function progressDistance(length: number, q: { index: number; distance: number }, reversed: boolean): number {
  if (!reversed) return q.distance;
  return q.index === 0 ? -q.distance : length - q.distance;
}

/** rumo do sentido de corrida no índice `i` */
export function raceHeading(track: Pick<Track, 'headingAt'>, i: number, reversed: boolean): number {
  return track.headingAt(i) + (reversed ? Math.PI : 0);
}

/** sinal do sentido de corrida em relação à tangente da pista (+1 normal, −1 invertido) */
export function directionSign(reversed: boolean): 1 | -1 {
  return reversed ? -1 : 1;
}

/**
 * Identificador do "percurso" (pista + sentido): melhores voltas e fantasmas
 * guardam-se à parte para cada sentido. `flip`: manga que inverte o sentido a
 * meio (`reversed` é o sentido da primeira metade).
 */
export function courseId(trackId: string, reversed: boolean, flip = false): string {
  return `${trackId}${reversed ? '~inv' : ''}${flip ? '~mix' : ''}`;
}

/** volta depois da qual uma manga com inversão a meio muda de sentido (a 1.ª metade fica com a volta a mais) */
export function flipLap(laps: number): number {
  return laps >= 2 ? Math.ceil(laps / 2) : 0;
}

/**
 * A mesma pista definida ao contrário (só para testes: o jogo usa a pista
 * normal com `reversed`). Mantém a meta no primeiro ponto, inverte a ordem dos
 * restantes, espelha as zonas na volta e troca os lados das faixas laterais.
 */
export function reverseTrackDef(def: TrackDef): TrackDef {
  const [first, ...rest] = def.points;
  return {
    ...def,
    id: courseId(def.id, true),
    points: [first, ...rest.reverse()],
    zones: def.zones?.map((z) => ({
      ...z,
      from: 1 - z.to,
      to: 1 - z.from,
      latMin: z.latMax != null ? -z.latMax : undefined,
      latMax: z.latMin != null ? -z.latMin : undefined,
    })),
    kerbs: Array.isArray(def.kerbs) ? def.kerbs.map((k) => ({ from: 1 - k.to, to: 1 - k.from, side: (-k.side) as 1 | -1 })) : def.kerbs,
    // perfil de altura espelhado na volta (a meta, no ponto 0, não muda)
    elevation: def.elevation?.map((k) => ({ at: k.at === 0 ? 0 : 1 - k.at, height: k.height })),
  };
}
