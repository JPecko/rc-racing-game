/**
 * Editor de pistas (vista de cima, 2D). STUB da base comum: a interface a
 * sério vem do agente A.
 */
import type { TrackDef } from '../track/track';

export interface EditorHost {
  /** conduzir a pista do editor (contrarrelógio); Esc volta ao editor (resumeAfterTest) */
  test(def: TrackDef): void;
  /** fechar o editor e voltar ao menu */
  close(): void;
}

export interface TrackEditorApi {
  /** id de uma pista do utilizador, ou 'tpl:oval' | 'tpl:pista2' | 'tpl:pista3'; sem nada = rascunho/novo */
  open(target?: string): void;
  resumeAfterTest(): void;
  readonly isOpen: boolean;
}

export function createTrackEditor(root: HTMLElement, host: EditorHost): TrackEditorApi {
  let open = false;
  return {
    open() {
      open = true;
      root.hidden = false;
    },
    resumeAfterTest() {
      root.hidden = false;
    },
    get isOpen() {
      return open && !!host;
    },
  };
}
