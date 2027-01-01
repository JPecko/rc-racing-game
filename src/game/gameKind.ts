/**
 * Os dois jogos do mesmo programa: RC Racing (carros telecomandados 1:10, pistas do
 * jogo e do editor) e Kart (karts 125 e elétricos nos kartódromos). Escolhe-se à entrada; cada
 * um tem os seus menus, as suas pistas e a sua competição gravada.
 *
 * O que se grava por jogo usa `gameKey`: o RC fica com as chaves antigas (`rc.…`), o
 * Karting com as mesmas trocadas para `kart.…`. Sem DOM (os testes em Node só veem o RC).
 */
export type GameKind = 'rc' | 'kart';

export interface GameInfo {
  /** placa do logótipo e a palavra ao lado */
  plate: string;
  word: string;
  /** título da janela */
  title: string;
  /** frase do ecrã de entrada */
  tagline: string;
  /** o que tem (ecrã de entrada) */
  features: string[];
  /** frases dos separadores do menu */
  timeAttack: string;
  competition: string;
}

export const GAME_INFO: Record<GameKind, GameInfo> = {
  rc: {
    plate: 'RC',
    word: 'Racing',
    title: 'RC Racing',
    tagline: 'Carros telecomandados 1:10 em pistas de terra, relva e asfalto.',
    features: ['Quinta do Pó, Circuito do Pavilhão, Lameiro do Moinho e Grand Slam', 'Editor para desenhar as tuas pistas', 'Câmara do palanque do piloto'],
    timeAttack: 'Volta lançada, sozinho contra o relógio e o teu fantasma.',
    competition: 'Vários pilotos à vez no mesmo teclado. Cada um corre sozinho contra o relógio e soma pontos em cada manga.',
  },
  kart: {
    plate: 'KART',
    word: 'Racing',
    title: 'Kart',
    tagline: 'Karts em kartódromos a sério: 125 cc ao ar livre, com o relevo e o recinto reais, e elétricos na pista coberta.',
    features: ['Palmela, KIRO (Bombarral), a pista de teste e o Kartódromo Indoor de dois pisos', 'Câmara de bordo, de dentro do kart', 'Pintura do kart a três cores'],
    timeAttack: 'Treino cronometrado no kartódromo: volta lançada contra o relógio e o teu fantasma.',
    competition: 'Uma prova de kart com vários pilotos à vez no mesmo teclado. Cada um corre sozinho e soma pontos em cada manga.',
  },
};

let current: GameKind = 'rc';

export const gameKind = (): GameKind => current;

export function setGameKind(k: GameKind): void {
  current = k;
}

/** chave de gravação do jogo atual: `rc.x` no RC, `kart.x` no Karting */
export function gameKey(base: string): string {
  return current === 'kart' ? base.replace(/^rc\./, 'kart.') : base;
}
