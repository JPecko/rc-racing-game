/**
 * Testes do modelo do editor de pistas (sem DOM): cada operação, desfazer /
 * refazer, inverter duas vezes = identidade, mudar a meta mantém o traçado,
 * e os modelos passam na validação.
 *
 *   npx tsx scripts/editor-model-test.ts
 */
import { EditorModel, maxRadiusAt, snap, subtractZone } from '../src/editor/model';
import { History, HISTORY_CAP } from '../src/editor/history';
import { TEMPLATES, fromTemplate } from '../src/editor/templates';
import { defFromCustom, isCustomId, type CustomTrackFile } from '../src/track/customFormat';
import { tryCantos } from '../src/track/defs/shapes';
import { Track } from '../src/track/track';
import { validateCustom } from '../src/track/validate';


let fails = 0;
let count = 0;
function check(name: string, ok: boolean, extra = ''): void {
  count++;
  if (!ok) fails++;
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? `  (${extra})` : ''}`);
}

const json = (f: CustomTrackFile) => JSON.stringify({ ...f, updatedAt: 0 });
const track = (f: CustomTrackFile) => new Track(defFromCustom(f));
/** distância máxima de cada amostra de `a` ao eixo de `b` (m) */
function shapeDiff(a: Track, b: Track): number {
  let worst = 0;
  const q = { index: 0, lateral: 0, distance: 0 };
  for (let i = 0; i < a.count; i += 5) {
    b.query(a.px[i], a.pz[i], -1, q);
    worst = Math.max(worst, Math.abs(q.lateral));
  }
  return worst;
}

// ---------- modelos ----------
for (const t of TEMPLATES) {
  const f = fromTemplate(t.id);
  const r = validateCustom(f, { deep: true });
  const errs = r.issues.filter((i) => i.level === 'error');
  check(`modelo ${t.id} passa na validação`, r.ok && errs.length === 0, errs.map((e) => e.message).join('; ') || `${r.stats?.length.toFixed(0)} m`);
  check(`modelo ${t.id} tem id de utilizador`, isCustomId(f.id), f.id);
  check(`modelo ${t.id}: zonas só de largura toda ou metades`, f.zones.every((z) => (z.latMin ?? 0) === 0 && (z.latMax ?? 0) === 0));
}
check('modelos têm ids diferentes', fromTemplate('oval').id !== fromTemplate('oval').id);

// ---------- vértices ----------
{
  const m = new EditorModel(fromTemplate('oval'));
  const n0 = m.vertices.length;
  check('moveVertex arredonda a 0,1 m', m.moveVertex(2, 31.234, 25.06) && m.vertices[2][0] === 31.2 && m.vertices[2][1] === 25.1);
  check('moveVertex sem mudança devolve false', !m.moveVertex(2, 31.2, 25.1));

  check('insertOnEdge acrescenta e seleciona', m.insertOnEdge(0, 15, 0) && m.vertices.length === n0 + 1 && m.sel?.kind === 'vertex' && m.sel.index === 1);
  check('vértice novo com raio que cabe', m.vertices[1][2] <= maxRadiusAt(m.vertices, 1) + 1e-9 && tryCantos(m.vertices).ok);

  check('deleteVertex apaga', m.deleteVertex(1) && m.vertices.length === n0);
  const m3 = new EditorModel(fromTemplate('oval'));
  m3.deleteVertex(4);
  m3.deleteVertex(3);
  check('deleteVertex deixa pelo menos 3', m3.vertices.length === 3 && !m3.deleteVertex(1) && m3.vertices.length === 3);
  const m0 = new EditorModel(fromTemplate('oval'));
  m0.deleteVertex(0);
  check('apagar a meta: o vértice seguinte passa a meta com raio 0', m0.vertices[0][2] === 0 && m0.vertices[0][0] === 30);

  // raio
  const mr = new EditorModel(fromTemplate('oval'));
  const max = mr.maxRadius(1);
  check('setRadius limita ao máximo que cabe', mr.setRadius(1, 999) && mr.vertices[1][2] === max && tryCantos(mr.vertices).ok, `máx ${max}`);
  check('setRadius 0 permitido', mr.setRadius(1, 0) && mr.vertices[1][2] === 0);
  check('setRadius na meta recusado', !mr.setRadius(0, 3) && mr.vertices[0][2] === 0);
  check('setRadius negativo vira 0', (mr.setRadius(1, 5), mr.setRadius(1, -2)) && mr.vertices[1][2] === 0);
  check('snap a 1 m', snap(3.4) === 3 && snap(-2.6) === -3 && snap(7.2, 5) === 5);
}

// ---------- meta ----------
{
  for (const id of ['oval', 'pista2', 'pista3'] as const) {
    const m = new EditorModel(fromTemplate(id));
    const t0 = track(m.file);
    // o lado mais comprido, a meio
    const v = m.vertices;
    let edge = 0, best = 0;
    for (let i = 1; i < v.length; i++) {
      const a = v[i], b = v[(i + 1) % v.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > best) [best, edge] = [l, i];
    }
    const a = v[edge], b = v[(edge + 1) % v.length];
    const ok = m.setStartOnEdge(edge, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, t0);
    const t1 = track(m.file);
    const diff = Math.max(shapeDiff(t0, t1), shapeDiff(t1, t0));
    check(`setStartOnEdge (${id}) muda a meta`, ok && m.vertices[0][2] === 0 && Math.hypot(t1.px[0] - t0.px[0], t1.pz[0] - t0.pz[0]) > 1);
    // a antiga meta (alinhada) desaparece: o traçado é o mesmo, a volta mede o mesmo
    check(`setStartOnEdge (${id}) mantém o traçado`, diff < 0.25 && Math.abs(t1.length - t0.length) < 0.5, `desvio ${diff.toFixed(2)} m, ${t0.length.toFixed(1)} → ${t1.length.toFixed(1)} m`);
    const r = validateCustom(m.file);
    check(`setStartOnEdge (${id}) continua válida`, r.ok);
    // as zonas rodam com a volta: o piso no mesmo ponto do mundo é o mesmo
    let same = 0, total = 0;
    for (let i = 0; i < t0.count; i += 7) {
      const q = t1.query(t0.px[i], t0.pz[i], -1, { index: 0, lateral: 0, distance: 0 });
      total++;
      if (t1.surfaceAtLateral(q.index, 0.8).id === t0.surfaceAtLateral(i, 0.8).id) same++;
    }
    check(`setStartOnEdge (${id}) roda as zonas`, same / total > 0.98, `${same}/${total}`);
  }
  const m = new EditorModel(fromTemplate('pista2'));
  // o gancho do T1 ([58, 0] → [58, 8], raios 4): o lado é todo curva, recusa
  const v = m.vertices;
  const i = 1;
  const before = json(m.file);
  const a = v[i], b = v[(i + 1) % v.length];
check('setStartOnEdge recusa um lado sem reta', (!m.setStartOnEdge(i, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2) && json(m.file) === before));
}

// ---------- inverter ----------
{
  for (const id of ['oval', 'pista2', 'pista3'] as const) {
    const m = new EditorModel(fromTemplate(id));
    const before = json(m.file);
    const t0 = track(m.file);
    m.reverse();
    const t1 = track(m.file);
    check(`reverse (${id}) mantém a meta e o traçado`, m.vertices[0][0] === t0.def.points[0][0] && shapeDiff(t0, t1) < 0.05 && Math.abs(t0.length - t1.length) < 0.05);
    // piso no mesmo ponto do mundo e do mesmo lado físico
    let same = 0, total = 0;
    for (let k = 0; k < t0.count; k += 7) {
      const q = t1.query(t0.px[k], t0.pz[k], -1, { index: 0, lateral: 0, distance: 0 });
      total++;
      if (t1.surfaceAtLateral(q.index, -0.8).id === t0.surfaceAtLateral(k, 0.8).id) same++;
    }
    check(`reverse (${id}) espelha zonas e lados`, same / total > 0.98, `${same}/${total}`);
    m.reverse();
    check(`reverse (${id}) duas vezes = identidade`, json(m.file) === before);
  }
}

// ---------- pisos ----------
{
  const m = new EditorModel(fromTemplate('oval'));
  check('paintZone acrescenta zona', m.paintZone(0.1, 0.3, 'clay', 'all') && m.file.zones.length === 1 && m.sel?.kind === 'zone');
  check('paintZone por cima corta a anterior', m.paintZone(0.2, 0.25, 'grass', 'all') && m.file.zones.length === 3, JSON.stringify(m.file.zones));
  const covered = m.file.zones.filter((z) => z.surface === 'clay').every((z) => z.to <= 0.2 || z.from >= 0.25);
  check('paintZone: o troço tapado sai da zona de baixo', covered);
  check('paintZone metade esquerda', m.paintZone(0.5, 0.6, 'carpet', 'left') && m.file.zones.at(-1)!.latMin === 0 && m.file.zones.at(-1)!.latMax === undefined);
  check('paintZone metade direita', m.paintZone(0.5, 0.6, 'looseDirt', 'right') && m.file.zones.at(-1)!.latMax === 0);
  const nBefore = m.file.zones.length;
  check('paintZone com o piso base na largura toda só apaga', m.paintZone(0.45, 0.65, 'asphalt', 'all') && m.file.zones.length === nBefore - 2);
  check('paintZone que dá a volta', m.paintZone(0.95, 0.05, 'clay', 'all') && m.file.zones.at(-1)!.from === 0.95 && m.file.zones.at(-1)!.to === 0.05);
  const t = track(m.file);
  check('zona que dá a volta funciona na pista', t.surfaceAt(0).id === 'clay' && t.surfaceAt(Math.floor(t.count * 0.97)).id === 'clay' && t.surfaceAt(Math.floor(t.count * 0.5)).id === 'asphalt');
  const sub = subtractZone({ from: 0.9, to: 0.2, surface: 'clay' }, 0.95, 0.1);
  check('subtractZone com volta', sub.length === 2 && sub.some((z) => z.from === 0.9 && z.to === 0.95) && sub.some((z) => z.from === 0.1 && z.to === 0.2), JSON.stringify(sub));
  const join = subtractZone({ from: 0.8, to: 0.3, surface: 'clay' }, 0.4, 0.5);
  check('subtractZone sem tocar mantém a zona (com volta)', join.length === 1 && join[0].from === 0.8 && join[0].to === 0.3, JSON.stringify(join));
  const zi = m.zoneAt(0.0, 0.5);
  check('zoneAt encontra a zona', zi >= 0 && m.file.zones[zi].surface === 'clay');
  const n = m.file.zones.length;
  check('removeZone', m.removeZone(zi) && m.file.zones.length === n - 1 && m.sel === null);
  check('setDefaultSurface tira zonas iguais ao novo piso base', (m.paintZone(0.3, 0.4, 'grass', 'all'), m.setDefaultSurface('grass')) && !m.file.zones.some((z) => z.surface === 'grass' && z.latMin == null && z.latMax == null));
}

// ---------- propriedades ----------
{
  const m = new EditorModel(fromTemplate('oval'));
  check('setStand', m.setStand([3.14, -9.96]) && m.file.driverStand![0] === 3.1 && m.file.driverStand![1] === -10);
  check('setStand(null) = automático', m.setStand(null) && m.file.driverStand === undefined && !('driverStand' in m.file));
  const w1 = (m.setWidth(9), m.file.width);
  const w2 = (m.setWidth(1), m.file.width);
  check('setWidth limita', w1 === 6 && w2 === 2.8);
  check('setName corta e limpa', m.setName('   Uma pista com um nome muito comprido demais   ') && m.file.name.length <= 32 && m.file.name === m.file.name.trim());
  check('setName vazio dá nome por omissão', m.setName('   ') && m.file.name === 'Pista sem nome');
  check('setKerbs', m.setKerbs('none') && m.file.kerbs === 'none' && !m.setKerbs('none'));
}

// ---------- histórico ----------
{
  const m = new EditorModel(fromTemplate('oval'));
  const h = new History();
  h.reset(m.file);
  const s0 = json(m.file);
  m.moveVertex(1, 32, 0);
  h.commit(m.file);
  const s1 = json(m.file);
  m.setRadius(1, 4);
  h.commit(m.file);
  const s2 = json(m.file);
  check('commit sem mudança não regista', !h.commit(m.file) && h.size === 3);
  m.load(h.undo()!);
  check('undo', json(m.file) === s1);
  m.load(h.undo()!);
  check('undo duas vezes', json(m.file) === s0 && !h.canUndo && h.undo() === null);
  m.load(h.redo()!);
  m.load(h.redo()!);
  check('redo', json(m.file) === s2 && !h.canRedo);
  m.load(h.undo()!);
  m.insertOnEdge(0, 10, 0);
  h.commit(m.file);
  check('editar depois de desfazer corta o refazer', !h.canRedo && h.size === 3);
  for (let i = 0; i < 150; i++) {
    m.moveVertex(2, 30, 24 + (i % 2 ? 1 : 2) + i * 0.1);
    h.commit(m.file);
  }
  check(`histórico limitado a ${HISTORY_CAP}`, h.size === HISTORY_CAP);
  m.sel = { kind: 'vertex', index: 5 };
  const small = fromTemplate('oval');
  m.load(small);
  check('load tira a seleção que já não existe', m.sel === null);
}

// ---------- cópia: o modelo não partilha arrays ----------
{
  const f = fromTemplate('oval');
  const m = new EditorModel(f);
  m.moveVertex(1, 99, 99);
  check('o modelo trabalha numa cópia', f.vertices[1][0] === 30);
}

console.log(`\n${count - fails}/${count} ${fails ? 'FALHARAM ' + fails : 'ok'}`);
process.exit(fails ? 1 : 0);
