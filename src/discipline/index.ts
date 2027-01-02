import { RC } from './rc';
import { KART, KART_E, KART_R } from './kart';
import type { Discipline, DisciplineId } from './types';

export type { Discipline, DisciplineId } from './types';
export { RC } from './rc';
export { KART, KART_E, KART_R } from './kart';

/** disciplinas registadas */
const REGISTRY: Partial<Record<DisciplineId, Discipline>> = { rc: RC, kart: KART };

export const DISCIPLINE_IDS: readonly DisciplineId[] = ['rc', 'kart'];

export function isDisciplineId(s: unknown): s is DisciplineId {
  return typeof s === 'string' && (DISCIPLINE_IDS as readonly string[]).includes(s);
}

/** a disciplina já existe no jogo (o id pode ser conhecido e ainda não estar feito) */
export function isAvailableDiscipline(s: unknown): s is DisciplineId {
  return isDisciplineId(s) && REGISTRY[s] != null;
}

/** a disciplina com este id; sem id (pistas antigas) é o RC */
export function disciplineById(id: DisciplineId | undefined): Discipline {
  const d = REGISTRY[id ?? 'rc'];
  if (!d) throw new Error(`Disciplina ainda não disponível: ${id}`);
  return d;
}

/** a disciplina de uma pista (campo `discipline` em falta = RC) */
export function disciplineOf(def: { discipline?: DisciplineId; kart?: 'electric' | 'rental' }): Discipline {
  // a variante do veículo (kart elétrico nas pistas cobertas) é a mesma disciplina com outro kart
  if (def.discipline === 'kart' && def.kart === 'electric') return KART_E;
  if (def.discipline === 'kart' && def.kart === 'rental') return KART_R;
  return disciplineById(def.discipline);
}
