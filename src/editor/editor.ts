/**
 * Editor de pistas (vista de cima, 2D): canvas à esquerda, painel à direita.
 * Liga o modelo (model.ts), o histórico (history.ts), a vista (view.ts) e as
 * ferramentas (tools.ts) ao DOM, ao teclado, ao rascunho no localStorage, a
 * guardar / exportar / importar e ao "Testar" (conduzir a pista no jogo).
 *
 * Enquanto está aberto, o editor fica com as teclas todas (escuta na fase de
 * captura e não as deixa chegar ao jogo), menos quando se escreve num campo.
 */
import type { TrackDef } from '../track/track';
import { SURFACES, type SurfaceId } from '../physics/surfaces';
import {
  EDITOR_TEST_ID,
  MAX_NAME_LENGTH,
  MAX_VERTICES,
  WIDTH_RANGE,
  defFromCustom,
  geometryHash,
  isCustomId,
  type BaseSurfaceId,
  type CustomTrackFile,
} from '../track/customFormat';
import {
  EDITOR_DRAFT_KEY,
  deleteCustomTrack,
  getCustomTrack,
  listCustomTracks,
  newCustomTrackId,
  parseTrackFile,
  saveCustomTrack,
  serializeTrackFile,
} from '../track/customTracks';
import { tryCantos, type Vertice } from '../track/defs/shapes';
import { Track } from '../track/track';
import { validateCustom, type TrackIssue, type ValidationReport } from '../track/validate';
import { clearGhost, loadGhost } from '../game/ghost';
import { courseId } from '../track/direction';
import { esc } from '../ui/html';
import { EditorModel, zoneSide, type ZoneSide } from './model';
import { History } from './history';
import { EditorView, issuePos } from './view';
import { TOOLS, ToolController, type ToolHost, type ToolId } from './tools';
import { TEMPLATES, fromTemplate, isTemplateId } from './templates';

export interface EditorHost {
  /** conduzir a pista do editor (contrarrelógio); Esc volta ao editor (resumeAfterTest) */
  test(def: TrackDef): void;
  /** fechar o editor e voltar ao menu */
  close(): void;
  /**
   * opcional: ids das pistas usadas pela competição gravada por acabar
   * (não se apagam; guardar pede confirmação)
   */
  tracksInUse?(): string[];
}

export interface TrackEditorApi {
  /** id de uma pista do utilizador, ou 'tpl:oval' | 'tpl:pista2' | 'tpl:pista3'; sem nada = rascunho/novo */
  open(target?: string): void;
  resumeAfterTest(): void;
  readonly isOpen: boolean;
}

/** pisos que se podem escolher (o corretor não) */
const BASE_SURFACES: BaseSurfaceId[] = ['asphalt', 'carpet', 'clay', 'looseDirt', 'grass'];
const SIDE_LABELS: Record<ZoneSide, string> = { all: 'Toda', left: 'Esquerda', right: 'Direita' };
const DEEP_DELAY = 400;
const WHEEL_COMMIT_DELAY = 450;

export function createTrackEditor(root: HTMLElement, host: EditorHost): TrackEditorApi {
  root.classList.add('editor');
  root.innerHTML = template();
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector(sel) as T;

  const canvas = q<HTMLCanvasElement>('.ed-canvas');
  const view = new EditorView(canvas);
  const history = new History();
  const model = new EditorModel(fromTemplate('oval'));

  let track: Track | null = null;
  let polyError: { message: string; edge: number } | null = null;
  let report: ValidationReport | null = null;
  let deepPending = false;
  let geomDirty = true;
  let drawQueued = false;
  let dragging = false;
  let rev = 0;
  let deepTimer = 0;
  let wheelTimer = 0;
  let statusTimer = 0;
  let focusIssue: TrackIssue | null = null;
  let opened = false;
  let testing = false;
  let spaceDown = false;
  let pan: { sx: number; sy: number } | null = null;
  let cursorWorld: [number, number] | null = null;
  let zonesKey = '';
  let needFit = false;

  const th: ToolHost = {
    model,
    view,
    track: () => track,
    paintSurface: 'clay',
    paintSide: 'all',
    changed: (kind) => {
      if (kind === 'drag') {
        dragging = true;
        geomDirty = true;
      } else if (kind === 'commit') commit();
      else if (kind === 'select') updatePanel();
      requestDraw();
    },
    status,
  };
  const tools = new ToolController(th);

  // ---------- desenho e validação ----------

  function rebuild(): void {
    geomDirty = false;
    const v = model.file.vertices.map((p, i) => [p[0], p[1], i === 0 ? 0 : p[2]] as Vertice);
    const r = tryCantos(v);
    if (!r.ok) {
      track = null;
      polyError = {
        edge: r.edge,
        message:
          v.length < 3
            ? 'São precisos pelo menos 3 vértices.'
            : `As curvas dos vértices ${r.edge} e ${(r.edge + 1) % v.length} não cabem neste lado: diminui o raio ou afasta os vértices.`,
      };
      return;
    }
    polyError = null;
    try {
      track = new Track(defFromCustom(model.file));
    } catch (e) {
      track = null;
      polyError = { edge: 0, message: String((e as Error).message ?? e) };
    }
  }

  /** validação rápida (agora) e completa (daqui a pouco, se nada mudar entretanto) */
  function validate(): void {
    const myRev = ++rev;
    try {
      report = validateCustom(model.file);
    } catch (e) {
      report = { ok: false, issues: [{ level: 'error', code: 'sections-close', message: String(e) }], stats: null, track: null };
    }
    if (report.track) {
      track = report.track;
      geomDirty = false;
    }
    focusIssue = null;
    window.clearTimeout(deepTimer);
    deepPending = true;
    deepTimer = window.setTimeout(() => {
      if (myRev !== rev) return;
      deepPending = false;
      try {
        report = validateCustom(model.file, { deep: true });
        if (report.track) track = report.track;
      } catch {
        /* fica a validação rápida */
      }
      updatePanel();
      requestDraw();
    }, DEEP_DELAY);
  }

  function deepNow(): ValidationReport {
    window.clearTimeout(deepTimer);
    deepPending = false;
    rev++;
    try {
      report = validateCustom(model.file, { deep: true });
    } catch (e) {
      report = { ok: false, issues: [{ level: 'error', code: 'sections-close', message: String(e) }], stats: null, track: null };
    }
    if (report.track) track = report.track;
    updatePanel();
    requestDraw();
    return report;
  }

  /** uma edição acabou: histórico, rascunho, validação */
  function commit(): void {
    dragging = false;
    geomDirty = true;
    rebuild();
    history.commit(model.file);
    saveDraft();
    validate();
    updatePanel();
    requestDraw();
  }

  function requestDraw(): void {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(frame);
  }

  function frame(): void {
    drawQueued = false;
    if (!opened || testing) return;
    view.resize();
    if (geomDirty) rebuild();
    if (needFit) {
      needFit = false;
      fit();
    }
    const sel = model.sel;
    const o = tools.overlay;
    view.draw({
      file: model.file,
      track,
      error: polyError,
      report: dragging ? null : report,
      selVertex: sel?.kind === 'vertex' ? sel.index : -1,
      selZone: sel?.kind === 'zone' ? sel.index : -1,
      hoverVertex: o.hoverVertex,
      hoverEdge: o.hoverEdge,
      edgeMode: o.edgeMode,
      paint: o.paint,
      focusIssue,
    });
    canvas.style.cursor = pan ? 'grabbing' : spaceDown ? 'grab' : tools.cursor();
    if (dragging) updatePanel();
  }

  function fit(): void {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    const add = (x: number, z: number) => {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
    };
    for (const v of model.file.vertices) add(v[0], v[1]);
    if (model.file.driverStand) add(...model.file.driverStand);
    const m = model.file.width;
    view.fit(x0 - m, z0 - m, x1 + m, z1 + m);
    requestDraw();
  }

  // ---------- rascunho, abrir ----------

  function saveDraft(): void {
    try {
      localStorage.setItem(EDITOR_DRAFT_KEY, serializeTrackFile(model.file));
    } catch {
      /* sem espaço: o rascunho perde-se, a pista não */
    }
  }

  function loadDraft(): CustomTrackFile | null {
    try {
      const raw = localStorage.getItem(EDITOR_DRAFT_KEY);
      if (!raw) return null;
      const r = parseTrackFile(raw);
      return r.ok ? r.file : null;
    } catch {
      return null;
    }
  }

  function loadFile(f: CustomTrackFile): void {
    model.load(f);
    model.sel = null;
    tools.cancel();
    history.reset(model.file);
    geomDirty = true;
    rebuild();
    saveDraft();
    validate();
    needFit = true;
    updatePanel();
    requestDraw();
  }

  function isDirty(): boolean {
    const saved = getCustomTrack(model.file.id);
    if (!saved) return true;
    return JSON.stringify({ ...saved, updatedAt: 0, createdAt: 0 }) !== JSON.stringify({ ...model.file, updatedAt: 0, createdAt: 0 });
  }

  // ---------- ações ----------

  function hasErrors(r: ValidationReport): boolean {
    return !r.ok || r.issues.some((i) => i.level === 'error');
  }

  function inUse(id: string): boolean {
    try {
      return host.tracksInUse?.().includes(id) ?? false;
    } catch {
      return false;
    }
  }

  function save(): boolean {
    commit();
    const r = deepNow();
    if (hasErrors(r)) {
      status('Corrige os erros (a vermelho) antes de guardar.', true);
      return false;
    }
    const f = model.file;
    const existing = getCustomTrack(f.id);
    const geomChanged = !!existing && geometryHash(existing) !== geometryHash(f);
    const rev_ = courseId(f.id, true);
    if (geomChanged && (loadGhost(f.id) || loadGhost(rev_))) {
      if (!confirm('O traçado mudou: a melhor volta e o fantasma desta pista (nos dois sentidos) vão ser apagados. Guardar?')) return false;
    }
    if (existing && inUse(f.id)) {
      if (!confirm('Esta pista faz parte da competição gravada (por acabar). Guardar as alterações na mesma?')) return false;
    }
    try {
      saveCustomTrack(f);
    } catch {
      status('Não deu para guardar (sem espaço no navegador?).', true);
      return false;
    }
    if (geomChanged) {
      clearGhost(f.id);
      clearGhost(rev_);
    }
    status(`Pista "${f.name}" guardada.`);
    updatePanel();
    return true;
  }

  /**
   * Guardar pelo botão ou Ctrl+S. Se o nome mudou em relação à pista guardada
   * com o mesmo id, pergunta: pista nova ou substituir a antiga? (assim uma pista
   * desenhada por cima de outra já guardada não a apaga sem aviso)
   */
  function requestSave(): void {
    commit();
    const f = model.file;
    const existing = getCustomTrack(f.id);
    if (!existing || existing.name.trim() === f.name.trim()) {
      save();
      return;
    }
    showDialog(
      `<h2>Guardar pista</h2>
       <p class="sub">Mudaste o nome de <strong>${esc(existing.name)}</strong> para <strong>${esc(f.name)}</strong>. É uma pista nova, ou queres substituir a <strong>${esc(existing.name)}</strong>?</p>
       <div class="buttons">
         <button data-sv="new" class="primary">Guardar como pista nova</button>
         <button data-sv="replace">Substituir «${esc(existing.name)}»</button>
         <button data-sv="cancel">Cancelar</button>
       </div>`,
      (btn) => {
        const k = btn.dataset.sv;
        if (!k) return;
        hideDialog();
        if (k === 'new') saveAsNew();
        else if (k === 'replace') save();
      },
    );
  }

  /** guarda a pista aberta como pista nova (id novo); a original, se estava guardada, fica como estava */
  function saveAsNew(): void {
    commit();
    const f = structuredClone(model.file);
    const original = getCustomTrack(f.id);
    f.id = newCustomTrackId();
    f.createdAt = Date.now();
    // mesmo nome da original: distingue-a na lista
    if (original && original.name.trim() === f.name.trim()) f.name = `${f.name} (cópia)`.slice(0, MAX_NAME_LENGTH);
    loadFile(f);
    if (save()) status(`Guardada como pista nova: "${f.name}"${original ? ` (a "${original.name}" ficou como estava)` : ''}.`);
  }

  function test(): void {
    commit();
    const r = deepNow();
    if (hasErrors(r)) {
      status('Corrige os erros (a vermelho) antes de testar.', true);
      return;
    }
    let def: TrackDef;
    try {
      def = defFromCustom(model.file, EDITOR_TEST_ID);
    } catch (e) {
      status(String((e as Error).message ?? e), true);
      return;
    }
    saveDraft();
    testing = true;
    tools.cancel();
    pan = null;
    spaceDown = false;
    detachKeys();
    root.hidden = true;
    host.test(def);
  }

  function exportFile(): void {
    const f = model.file;
    const blob = new Blob([serializeTrackFile(f)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug(f.name)}.rcpista.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status(`Exportada para ${a.download}.`);
  }

  const fileInput = q<HTMLInputElement>('.ed-file');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    let text = '';
    try {
      text = await file.text();
    } catch {
      status('Não deu para ler o ficheiro.', true);
      return;
    }
    const r = parseTrackFile(text);
    if (!r.ok) {
      status(r.error, true);
      return;
    }
    const f = r.file;
    if (!isCustomId(f.id)) f.id = newCustomTrackId();
    const existing = getCustomTrack(f.id);
    if (existing) {
      showDialog(
        `<h2>Importar pista</h2>
         <p class="sub">Já tens uma pista com este id: <strong>${esc(existing.name)}</strong>.</p>
         <div class="buttons">
           <button data-imp="replace" class="primary">Substituir</button>
           <button data-imp="copy">Importar como cópia</button>
           <button data-imp="cancel">Cancelar</button>
         </div>`,
        (btn) => {
          const k = btn.dataset.imp;
          if (!k) return;
          hideDialog();
          if (k === 'cancel') return;
          if (k === 'copy') {
            f.id = newCustomTrackId();
            f.name = `${f.name} (cópia)`.slice(0, 32);
          }
          importLoaded(f);
        },
      );
      return;
    }
    importLoaded(f);
  });

  function importLoaded(f: CustomTrackFile): void {
    loadFile(f);
    if (save()) status(`Importada e guardada: "${f.name}".`);
    else status('Importada para o editor (ainda por guardar).');
  }

  function close(): void {
    saveDraft();
    hideDialog();
    opened = false;
    detachKeys();
    root.hidden = true;
    host.close();
  }

  function undo(): void {
    const f = history.undo();
    if (!f) return;
    model.load(f);
    afterHistory();
  }

  function redo(): void {
    const f = history.redo();
    if (!f) return;
    model.load(f);
    afterHistory();
  }

  function afterHistory(): void {
    tools.cancel();
    geomDirty = true;
    rebuild();
    saveDraft();
    validate();
    updatePanel();
    requestDraw();
  }

  function deleteSelection(): void {
    const s = model.sel;
    if (!s) return;
    if (s.kind === 'vertex') {
      if (!model.deleteVertex(s.index)) status('Uma pista precisa de pelo menos 3 vértices.', true);
      else commit();
    } else if (model.removeZone(s.index)) commit();
  }

  function radiusStep(d: number, soon = false): void {
    const s = model.sel;
    if (s?.kind !== 'vertex' || s.index === 0) return;
    const v = model.file.vertices[s.index];
    if (!model.setRadius(s.index, v[2] + d)) {
      if (d > 0) status(`Raio máximo neste vértice: ${model.maxRadius(s.index).toFixed(1)} m.`);
      return;
    }
    if (soon) {
      dragging = true;
      geomDirty = true;
      requestDraw();
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(commit, WHEEL_COMMIT_DELAY);
    } else commit();
  }

  function setTool(t: ToolId): void {
    tools.tool = t;
    tools.cancel();
    tools.overlay.hoverEdge = -1;
    tools.overlay.hoverVertex = -1;
    tools.overlay.edgeMode = null;
    updatePanel();
    requestDraw();
  }

  function status(msg: string, bad = false): void {
    const el = q('.ed-msg');
    el.textContent = msg;
    el.classList.toggle('bad', bad);
    el.classList.add('show');
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => el.classList.remove('show'), bad ? 6000 : 3500);
  }

  // ---------- diálogo (abrir, importar) ----------

  const dialog = q('.ed-dialog');
  let dialogClick: ((b: HTMLElement) => void) | null = null;
  dialog.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLElement | null;
    if (b && dialogClick) dialogClick(b);
    else if (e.target === dialog) hideDialog();
  });

  function showDialog(html: string, onClick: (b: HTMLElement) => void): void {
    q('.ed-dialog-card').innerHTML = html;
    dialogClick = onClick;
    dialog.hidden = false;
    (dialog.querySelector('button') as HTMLButtonElement | null)?.focus();
  }

  function hideDialog(): void {
    dialog.hidden = true;
    dialogClick = null;
  }

  function openDialog(note = ''): void {
    const saved = listCustomTracks().sort((a, b) => b.updatedAt - a.updatedAt);
    const tpl = TEMPLATES.map(
      (t) => `<button class="ed-tpl" data-tpl="${t.id}"><strong>${esc(t.label)}</strong><small>${esc(t.note)}</small></button>`,
    ).join('');
    const list = saved.length
      ? saved
          .map((f) => {
            const locked = inUse(f.id);
            const date = new Date(f.updatedAt).toLocaleDateString('pt-PT');
            return `<li${f.id === model.file.id ? ' class="current"' : ''}>
              <span class="ed-saved-name"><strong>${esc(f.name)}</strong><small>${f.vertices.length} vértices · ${esc(SURFACES[f.defaultSurface]?.name ?? '')} · ${date}</small></span>
              <button data-open="${esc(f.id)}">Abrir</button>
              <button data-del="${esc(f.id)}" ${locked ? 'disabled title="Está na competição gravada (por acabar)"' : ''}>Apagar</button>
            </li>`;
          })
          .join('')
      : '<li class="empty">Ainda não guardaste nenhuma pista.</li>';
    showDialog(
      `<h2>Abrir pista</h2>
       ${note ? `<p class="sub">${esc(note)}</p>` : ''}
       <h3>Nova a partir de</h3>
       <div class="ed-tpls">${tpl}</div>
       <h3>As tuas pistas</h3>
       <ul class="ed-saved">${list}</ul>
       <p class="ed-dialog-msg" aria-live="polite"></p>
       <div class="buttons row"><button data-close>Continuar a editar</button></div>`,
      (b) => {
        const msg = dialog.querySelector('.ed-dialog-msg') as HTMLElement;
        const dirtyOk = () => !isDirty() || confirm('A pista atual tem alterações por guardar. Abrir outra na mesma?');
        if (b.dataset.close != null) hideDialog();
        else if (b.dataset.tpl && isTemplateId(b.dataset.tpl)) {
          if (!dirtyOk()) return;
          hideDialog();
          loadFile(fromTemplate(b.dataset.tpl));
          status('Pista nova: muda o nome no painel e carrega em Guardar.');
        } else if (b.dataset.open) {
          const f = getCustomTrack(b.dataset.open);
          if (!f) return;
          if (f.id !== model.file.id && !dirtyOk()) return;
          hideDialog();
          loadFile(f);
        } else if (b.dataset.del) {
          const id = b.dataset.del;
          const f = getCustomTrack(id);
          if (!f) return;
          if (inUse(id)) {
            msg.textContent = 'Esta pista está na competição gravada (por acabar): não se pode apagar.';
            return;
          }
          if (!confirm(`Apagar a pista "${f.name}"? A melhor volta e o fantasma também se apagam.`)) return;
          deleteCustomTrack(id);
          clearGhost(id);
          clearGhost(courseId(id, true));
          openDialog(id === model.file.id ? 'Apagada. A pista continua aberta no editor, por guardar.' : 'Pista apagada.');
          updatePanel();
        }
      },
    );
  }

  // ---------- painel ----------

  const nameInput = q<HTMLInputElement>('.ed-name');
  const widthInput = q<HTMLInputElement>('.ed-width');
  const baseSel = q<HTMLSelectElement>('.ed-base');
  const kerbSel = q<HTMLSelectElement>('.ed-kerbs');
  const vx = q<HTMLInputElement>('.ed-vx');
  const vz = q<HTMLInputElement>('.ed-vz');
  const vr = q<HTMLInputElement>('.ed-vr');
  const paintSel = q<HTMLSelectElement>('.ed-paint');

  baseSel.innerHTML = BASE_SURFACES.map((s) => `<option value="${s}">${esc(SURFACES[s].name)}</option>`).join('');
  paintSel.innerHTML = BASE_SURFACES.map((s) => `<option value="${s}">${esc(SURFACES[s].name)}</option>`).join('');
  paintSel.value = th.paintSurface;
  widthInput.min = String(WIDTH_RANGE[0]);
  widthInput.max = String(WIDTH_RANGE[1]);

  nameInput.addEventListener('change', () => {
    if (model.setName(nameInput.value)) commit();
    nameInput.value = model.file.name;
  });
  widthInput.addEventListener('change', () => {
    if (model.setWidth(parseFloat(widthInput.value))) commit();
    widthInput.value = model.file.width.toFixed(1);
  });
  baseSel.addEventListener('change', () => {
    if (model.setDefaultSurface(baseSel.value as BaseSurfaceId)) commit();
  });
  kerbSel.addEventListener('change', () => {
    if (model.setKerbs(kerbSel.value === 'none' ? 'none' : 'auto')) commit();
  });
  const vertexInput = () => {
    const s = model.sel;
    if (s?.kind !== 'vertex') return;
    const x = parseFloat(vx.value), z = parseFloat(vz.value), r = parseFloat(vr.value);
    let ch = false;
    if (Number.isFinite(x) && Number.isFinite(z)) ch = model.moveVertex(s.index, x, z) || ch;
    if (Number.isFinite(r)) ch = model.setRadius(s.index, r) || ch;
    if (ch) commit();
    else updatePanel(true);
  };
  for (const el of [vx, vz, vr]) el.addEventListener('change', vertexInput);
  paintSel.addEventListener('change', () => {
    th.paintSurface = paintSel.value as SurfaceId;
    updatePanel();
  });

  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('[data-act],[data-tool],[data-side],[data-zone],[data-issue]') as HTMLElement | null;
    if (!b || dialog.contains(b)) return;
    if (b.dataset.tool) setTool(b.dataset.tool as ToolId);
    else if (b.dataset.side) {
      th.paintSide = b.dataset.side as ZoneSide;
      updatePanel();
    } else if (b.dataset.zone != null) {
      const i = Number(b.dataset.zone);
      if ((e.target as HTMLElement).closest('.ed-zone-del')) {
        if (model.removeZone(i)) commit();
      } else {
        model.sel = { kind: 'zone', index: i };
        updatePanel();
        requestDraw();
      }
    } else if (b.dataset.issue != null) {
      const is = report?.issues[Number(b.dataset.issue)];
      if (!is) return;
      focusIssue = is;
      const at = issuePos(is, model.file.vertices);
      if (at) view.centerOn(at[0], at[1]);
      if (is.vertex != null && model.file.vertices[is.vertex]) model.sel = { kind: 'vertex', index: is.vertex };
      updatePanel();
      requestDraw();
    } else {
      switch (b.dataset.act) {
        case 'test':
          test();
          break;
        case 'save':
          requestSave();
          break;
        case 'save-new':
          saveAsNew();
          break;
        case 'open':
          openDialog();
          break;
        case 'export':
          exportFile();
          break;
        case 'import':
          fileInput.click();
          break;
        case 'exit':
          close();
          break;
        case 'undo':
          undo();
          break;
        case 'redo':
          redo();
          break;
        case 'fit':
          fit();
          break;
        case 'reverse':
          model.reverse();
          commit();
          status('Sentido invertido (a meta fica no mesmo sítio).');
          break;
        case 'del-vertex':
          deleteSelection();
          break;
        case 'stand-auto':
          if (model.setStand(null)) commit();
          break;
      }
    }
    // os botões não ficam com o foco (Espaço/Enter são do editor)
    if (b instanceof HTMLButtonElement) b.blur();
  });

  /** acerta o painel ao estado (barato: só escreve o que mudou) */
  function updatePanel(force = false): void {
    const f = model.file;
    const sel = model.sel;
    const active = document.activeElement;
    const setVal = (el: HTMLInputElement | HTMLSelectElement, v: string) => {
      if ((force || active !== el) && el.value !== v) el.value = v;
    };
    setVal(nameInput, f.name);
    setVal(widthInput, f.width.toFixed(1));
    setVal(baseSel, f.defaultSurface);
    setVal(kerbSel, f.kerbs);
    q('.ed-dirty').textContent = isDirty() ? (getCustomTrack(f.id) ? '· alterações por guardar' : '· ainda não guardada') : '· guardada';

    // ferramentas
    root.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tools.tool));
    root.querySelectorAll<HTMLElement>('.ed-tool-section').forEach((s) => (s.hidden = s.dataset.for !== tools.tool));
    q('.ed-tool-hint').textContent = TOOLS.find((t) => t.id === tools.tool)?.hint ?? '';
    (q('[data-act="undo"]') as HTMLButtonElement).disabled = !history.canUndo;
    (q('[data-act="redo"]') as HTMLButtonElement).disabled = !history.canRedo;

    // traçado: vértice escolhido
    const vi = sel?.kind === 'vertex' ? sel.index : -1;
    const vbox = q('.ed-vertex');
    vbox.hidden = vi < 0;
    q('.ed-novertex').hidden = vi >= 0;
    if (vi >= 0) {
      const v = f.vertices[vi];
      q('.ed-vtitle').textContent = vi === 0 ? 'Vértice 0 · meta' : `Vértice ${vi}`;
      setVal(vx, v[0].toFixed(1));
      setVal(vz, v[1].toFixed(1));
      setVal(vr, v[2].toFixed(1));
      vr.disabled = vi === 0;
      q('.ed-vmax').textContent = vi === 0 ? 'a meta fica numa reta' : `máx. ${model.maxRadius(vi).toFixed(1)} m`;
      (q('[data-act="del-vertex"]') as HTMLButtonElement).disabled = f.vertices.length <= 3;
    }
    q('.ed-vcount').textContent = `${f.vertices.length} / ${MAX_VERTICES} vértices`;

    // pisos
    setVal(paintSel, th.paintSurface);
    root.querySelectorAll<HTMLElement>('[data-side]').forEach((b) => b.classList.toggle('active', b.dataset.side === th.paintSide));
    const L = track?.length ?? 0;
    const key = JSON.stringify([f.zones, sel, Math.round(L * 10)]);
    if (key !== zonesKey) {
      zonesKey = key;
      const m = (fr: number) => (L ? `${Math.round(fr * L)} m` : `${Math.round(fr * 100)}%`);
      q('.ed-zones').innerHTML = f.zones.length
        ? f.zones
            .map(
              (z, i) => `<li data-zone="${i}" class="${sel?.kind === 'zone' && sel.index === i ? 'active' : ''}">
                <i style="background:${SURFACES[z.surface]?.color ?? '#888'}"></i>
                <span>${esc(SURFACES[z.surface]?.name ?? z.surface)}</span>
                <small>${m(z.from)}–${m(z.to)} · ${SIDE_LABELS[zoneSide(z)]}</small>
                <button class="ed-zone-del" title="Apagar zona" aria-label="Apagar zona">×</button>
              </li>`,
            )
            .join('')
        : '<li class="empty">Sem zonas: a pista é toda do piso base.</li>';
    }

    // palanque
    q('.ed-stand-pos').textContent = f.driverStand ? `x ${f.driverStand[0].toFixed(1)} · z ${f.driverStand[1].toFixed(1)}` : 'Automático (o jogo escolhe)';
    (q('[data-act="stand-auto"]') as HTMLButtonElement).disabled = !f.driverStand;

    // números
    const st = report?.stats;
    const stats: [string, string][] = [
      ['Comprimento', track ? `${track.length.toFixed(0)} m` : '—'],
      ['Curvas', st ? String(st.corners.length) : '—'],
      ['Raio mínimo', st && Number.isFinite(st.minRadius) ? `${st.minRadius.toFixed(1)} m` : '—'],
      ['Área', st ? `${st.area[0].toFixed(0)} × ${st.area[1].toFixed(0)} m` : '—'],
    ];
    q('.ed-stats').innerHTML = stats.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

    // validação
    const issues = report?.issues ?? [];
    const ul = q('.ed-issues');
    if (polyError) {
      ul.innerHTML = `<li class="error">${esc(polyError.message)}</li>`;
    } else if (issues.length === 0) {
      ul.innerHTML = `<li class="ok">${deepPending ? 'A verificar…' : 'Sem problemas: pronta a testar.'}</li>`;
    } else {
      const sorted = issues.map((is, i) => ({ is, i })).sort((a, b) => (a.is.level === b.is.level ? 0 : a.is.level === 'error' ? -1 : 1));
      ul.innerHTML =
        sorted
          .map(
            ({ is, i }) =>
              `<li class="${is.level}${focusIssue === is ? ' focus' : ''}" data-issue="${i}" title="${issuePos(is, f.vertices) ? 'Mostrar no mapa' : ''}">${esc(is.message)}</li>`,
          )
          .join('') + (deepPending ? '<li class="pending">A verificar…</li>' : '');
    }
    const blocked = !!polyError || (report ? hasErrors(report) : true);
    (q('[data-act="test"]') as HTMLButtonElement).classList.toggle('blocked', blocked);
    (q('[data-act="save"]') as HTMLButtonElement).classList.toggle('blocked', blocked);
  }

  // ---------- rato ----------

  const local = (e: PointerEvent | WheelEvent | MouseEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    if (testing) return;
    const [sx, sy] = local(e);
    canvas.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && spaceDown)) {
      e.preventDefault();
      pan = { sx, sy };
      requestDraw();
      return;
    }
    if (e.button !== 0) return;
    focusIssue = null;
    tools.down(e, sx, sy);
    updatePanel();
    requestDraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    const [sx, sy] = local(e);
    cursorWorld = view.toWorld(sx, sy);
    if (pan) {
      view.pan(sx - pan.sx, sy - pan.sy);
      pan = { sx, sy };
      requestDraw();
    } else tools.move(e, sx, sy);
    updateCoords();
  });
  const up = (e: PointerEvent) => {
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (pan) {
      pan = null;
      requestDraw();
      return;
    }
    if (tools.busy) tools.up();
    dragging = false;
    requestDraw();
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => {
    cursorWorld = null;
    updateCoords();
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const [sx, sy] = local(e);
      const s = model.sel;
      if (tools.tool === 'path' && s?.kind === 'vertex' && s.index > 0 && tools.vertexAt(sx, sy) === s.index) {
        radiusStep(e.deltaY < 0 ? 0.5 : -0.5, true);
        return;
      }
      view.zoomAt(sx, sy, Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.002));
      requestDraw();
    },
    { passive: false },
  );

  function updateCoords(): void {
    q('.ed-coords').textContent = cursorWorld ? `x ${cursorWorld[0].toFixed(1)} · z ${cursorWorld[1].toFixed(1)} m` : '';
  }

  // ---------- teclado (fase de captura: o jogo não as vê) ----------

  function onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null;
    const tag = t?.tagName;
    e.stopImmediatePropagation();
    if (!dialog.hidden) {
      if (e.key === 'Escape') hideDialog();
      return;
    }
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      if (e.key === 'Escape' || (e.key === 'Enter' && tag === 'INPUT')) (t as HTMLInputElement).blur();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        // guardar a partir de um campo: o valor entra primeiro (change no blur)
        e.preventDefault();
        (t as HTMLInputElement).blur();
        requestSave();
      }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod) {
      if (k === 'z' && !e.shiftKey) undo();
      else if ((k === 'z' && e.shiftKey) || k === 'y') redo();
      else if (k === 's') requestSave();
      else return; // outros atalhos do navegador (copiar, recarregar…)
      e.preventDefault();
      return;
    }
    if (e.altKey) return;
    const tool = TOOLS.find((x) => e.code === `Digit${x.key}` || e.code === `Numpad${x.key}`);
    if (tool) setTool(tool.id);
    else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelection();
    else if (e.key === '[' || e.key === '-') radiusStep(-0.5);
    else if (e.key === ']' || e.key === '+') radiusStep(0.5);
    else if (k === 'f') fit();
    else if (k === 't' && !e.repeat) test();
    else if (e.code === 'Space') {
      spaceDown = true;
      requestDraw();
    } else if (e.key === 'Escape') {
      if (model.sel) {
        model.sel = null;
        updatePanel();
        requestDraw();
      }
    } else if (e.key.startsWith('Arrow') && model.sel?.kind === 'vertex') {
      const i = model.sel.index;
      const d = e.shiftKey ? 0.1 : 1;
      const v = model.file.vertices[i];
      const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
      const dz = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
      if (model.moveVertex(i, v[0] + dx, v[1] + dz)) commit();
    } else return;
    e.preventDefault();
  }

  function onKeyUp(e: KeyboardEvent): void {
    e.stopImmediatePropagation();
    if (e.code === 'Space') {
      spaceDown = false;
      requestDraw();
    }
  }

  const onBlur = () => {
    spaceDown = false;
    pan = null;
  };
  const ro = new ResizeObserver(() => requestDraw());
  let keysOn = false;

  function attachKeys(): void {
    if (keysOn) return;
    keysOn = true;
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    ro.observe(canvas);
  }

  function detachKeys(): void {
    if (!keysOn) return;
    keysOn = false;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('blur', onBlur);
    ro.disconnect();
  }

  // ---------- API ----------

  function show(): void {
    opened = true;
    testing = false;
    root.hidden = false;
    attachKeys();
    updatePanel(true);
    requestDraw();
  }

  return {
    open(target?: string) {
      let f: CustomTrackFile | null = null;
      let showOpen = false;
      if (target?.startsWith('tpl:')) {
        const id = target.slice(4);
        f = fromTemplate(isTemplateId(id) ? id : 'oval');
      } else if (target) {
        f = getCustomTrack(target) ?? null;
      }
      if (!f) {
        f = loadDraft();
        if (!f) {
          f = fromTemplate('oval');
          showOpen = true;
        }
      }
      show();
      loadFile(f);
      if (showOpen) openDialog('Escolhe por onde começar, ou continua com a oval.');
    },
    resumeAfterTest() {
      show();
      status('De volta ao editor.');
    },
    get isOpen() {
      return opened && !testing;
    },
  };
}

/** nome de ficheiro a partir do nome da pista */
function slug(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'pista';
}

function template(): string {
  const toolBtns = TOOLS.map(
    (t) => `<button data-tool="${t.id}" title="${esc(t.hint)}"><kbd>${t.key}</kbd>${esc(t.label)}</button>`,
  ).join('');
  const sides = (['all', 'left', 'right'] as ZoneSide[]).map((s) => `<button data-side="${s}">${SIDE_LABELS[s]}</button>`).join('');
  return `
  <div class="ed-main">
    <canvas class="ed-canvas"></canvas>
    <div class="ed-toolbar">
      <div class="ed-seg">${toolBtns}</div>
      <div class="ed-seg">
        <button data-act="undo" title="Desfazer (Ctrl+Z)">↶</button>
        <button data-act="redo" title="Refazer (Ctrl+Shift+Z)">↷</button>
        <button data-act="fit" title="Enquadrar (F)">Enquadrar</button>
      </div>
    </div>
    <div class="ed-statusbar"><span class="ed-coords"></span><span class="ed-msg" aria-live="polite"></span></div>
  </div>
  <aside class="ed-panel">
    <header class="ed-head">
      <small>Editor de pistas <span class="ed-dirty"></span></small>
      <input class="ed-name" maxlength="32" aria-label="Nome da pista" spellcheck="false" />
    </header>
    <div class="ed-actions">
      <button data-act="test" class="primary" title="Conduzir a pista (T); Esc volta ao editor">Testar</button>
      <button data-act="save" title="Guardar (Ctrl+S)">Guardar</button>
    </div>
    <div class="ed-actions small">
      <button data-act="save-new" title="Guardar com outro id, sem mexer na pista guardada">Guardar como nova</button>
      <button data-act="open">Abrir…</button>
      <button data-act="export" title="Descarregar o ficheiro .rcpista.json">Exportar</button>
      <button data-act="import" title="Abrir um ficheiro .rcpista.json">Importar</button>
      <button data-act="exit">Sair</button>
    </div>

    <section class="ed-sec">
      <p class="ed-tool-hint"></p>
      <div class="ed-tool-section" data-for="path">
        <div class="ed-vertex" hidden>
          <h4 class="ed-vtitle"></h4>
          <div class="ed-grid3">
            <label>X <input class="ed-vx" type="number" step="0.5" /></label>
            <label>Z <input class="ed-vz" type="number" step="0.5" /></label>
            <label>Raio <input class="ed-vr" type="number" step="0.5" min="0" /></label>
          </div>
          <div class="ed-row"><small class="ed-vmax"></small><button data-act="del-vertex" class="ed-small">Apagar vértice</button></div>
        </div>
        <p class="ed-novertex ed-muted">Nenhum vértice escolhido.</p>
        <small class="ed-vcount ed-muted"></small>
      </div>
      <div class="ed-tool-section" data-for="surface" hidden>
        <label class="ed-field">Piso <select class="ed-paint"></select></label>
        <div class="ed-seg ed-sides">${sides}</div>
        <ul class="ed-zones"></ul>
      </div>
      <div class="ed-tool-section" data-for="start" hidden>
        <p class="ed-muted">A meta é sempre o vértice 0 (quadrado). A seta mostra o sentido de corrida.</p>
      </div>
      <div class="ed-tool-section" data-for="stand" hidden>
        <div class="ed-row"><small class="ed-stand-pos"></small><button data-act="stand-auto" class="ed-small">Automático</button></div>
      </div>
    </section>

    <section class="ed-sec">
      <dl class="ed-stats"></dl>
      <h4>Validação</h4>
      <ul class="ed-issues"></ul>
    </section>

    <section class="ed-sec">
      <h4>Pista</h4>
      <label class="ed-field">Largura (m) <input class="ed-width" type="number" step="0.1" /></label>
      <label class="ed-field">Piso base <select class="ed-base"></select></label>
      <label class="ed-field">Corretores
        <select class="ed-kerbs"><option value="auto">Automáticos</option><option value="none">Sem corretores</option></select>
      </label>
      <button data-act="reverse" class="ed-wide">Inverter sentido</button>
    </section>
    <div class="ed-grow"></div>


    <footer class="ed-keys">Roda: zoom · botão direito/Espaço: arrastar a vista · Shift: sem grelha · Ctrl+Z / Ctrl+Shift+Z · F enquadrar · T testar</footer>
  </aside>
  <div class="ed-dialog" hidden><div class="card ed-dialog-card"></div></div>
  <input class="ed-file" type="file" accept=".json,.rcpista.json,application/json" hidden />
  `;
}
