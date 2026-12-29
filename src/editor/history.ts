/**
 * Desfazer / refazer do editor: fotografias (JSON) do ficheiro da pista,
 * tiradas só quando uma edição acaba (largar o rato, Enter num campo, um
 * botão), nunca a cada movimento do rato.
 */
import type { CustomTrackFile } from '../track/customFormat';

export const HISTORY_CAP = 100;

export class History {
  private stack: string[] = [];
  private pos = -1;

  /** recomeça com este estado (abrir uma pista) */
  reset(f: CustomTrackFile): void {
    this.stack = [snapshot(f)];
    this.pos = 0;
  }

  /** regista o estado atual se mudou desde a última fotografia; devolve true se registou */
  commit(f: CustomTrackFile): boolean {
    const s = snapshot(f);
    if (this.stack[this.pos] === s) return false;
    this.stack.length = this.pos + 1;
    this.stack.push(s);
    if (this.stack.length > HISTORY_CAP) this.stack.splice(0, this.stack.length - HISTORY_CAP);
    this.pos = this.stack.length - 1;
    return true;
  }

  get canUndo(): boolean {
    return this.pos > 0;
  }
  get canRedo(): boolean {
    return this.pos < this.stack.length - 1;
  }
  get size(): number {
    return this.stack.length;
  }

  undo(): CustomTrackFile | null {
    if (!this.canUndo) return null;
    this.pos--;
    return JSON.parse(this.stack[this.pos]) as CustomTrackFile;
  }

  redo(): CustomTrackFile | null {
    if (!this.canRedo) return null;
    this.pos++;
    return JSON.parse(this.stack[this.pos]) as CustomTrackFile;
  }
}

/** as datas não contam como edição */
function snapshot(f: CustomTrackFile): string {
  return JSON.stringify({ ...f, updatedAt: 0 });
}
