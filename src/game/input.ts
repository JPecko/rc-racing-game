import type { CarInput } from '../physics/car';

/** Teclado: setas ou WASD. Ações pontuais (reset, câmara…) por callback. */
export class Keyboard {
  private readonly down = new Set<string>();
  private readonly handlers = new Map<string, () => void>();
  /** false enquanto o jogo está suspenso (editor de pistas aberto): as teclas não contam */
  enabled = true;

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
      if (!e.repeat) this.handlers.get(e.code)?.();
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  /** larga as teclas carregadas (ao suspender: um keyup perdido deixava o carro a acelerar) */
  clear(): void {
    this.down.clear();
  }

  on(codes: string[], fn: () => void): void {
    for (const c of codes) this.handlers.set(c, fn);
  }

  private any(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  read(out: CarInput): CarInput {
    out.throttle = this.any('ArrowUp', 'KeyW') ? 1 : 0;
    out.brake = this.any('ArrowDown', 'KeyS', 'Space') ? 1 : 0;
    const left = this.any('ArrowLeft', 'KeyA') ? 1 : 0;
    const right = this.any('ArrowRight', 'KeyD') ? 1 : 0;
    out.steer = left - right;
    return out;
  }
}
