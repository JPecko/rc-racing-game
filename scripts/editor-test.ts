/**
 * Testes da parte sem interface do editor de pistas: formato do ficheiro,
 * armazenamento e validação (src/track/customFormat.ts, customTracks.ts,
 * validate.ts).
 *
 *   npm run editor-test
 */
import { cantos, type Vertice } from '../src/track/defs/shapes';
import { PISTA_2, PISTA_2_VERTICES } from '../src/track/defs/pista2';
import { PISTA_3, PISTA_3_VERTICES } from '../src/track/defs/pista3';
import {
  MAX_NAME_LENGTH,
  MAX_VERTICES,
  TRACK_FILE_FORMAT,
  WIDTH_RANGE,
  defFromCustom,
  geometryHash,
  type CustomTrackFile,
} from '../src/track/customFormat';
import {
  CUSTOM_TRACKS_KEY,
  deleteCustomTrack,
  getCustomTrack,
  listCustomTracks,
  newCustomTrackId,
  parseTrackFile,
  saveCustomTrack,
  serializeTrackFile,
} from '../src/track/customTracks';
import { validateCustom, validateTrack, type IssueCode, type ValidationReport } from '../src/track/validate';
import { TRACKS } from '../src/track/tracks';

let failures = 0;
function check(cond: boolean, what: string): void {
  console.log(`  ${cond ? '✓' : '✗'} ${what}`);
  if (!cond) failures++;
}

function file(vertices: Vertice[], extra: Partial<CustomTrackFile> = {}): CustomTrackFile {
  return {
    format: TRACK_FILE_FORMAT,
    version: 1,
    id: 'u-test0001',
    name: 'Teste',
    width: 3.4,
    defaultSurface: 'clay',
    vertices,
    zones: [],
    kerbs: 'auto',
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

const codes = (r: ValidationReport, level: 'error' | 'warning') => r.issues.filter((i) => i.level === level).map((i) => i.code);
const describe = (r: ValidationReport) => r.issues.map((i) => `${i.level === 'error' ? '✗' : '!'} ${i.code}`).join(', ') || 'sem problemas';

function mustFail(name: string, f: CustomTrackFile, code: IssueCode): void {
  const r = validateCustom(f, { deep: true });
  check(!r.ok && codes(r, 'error').includes(code), `${name}: erro ${code} (${describe(r)})`);
  const is = r.issues.find((i) => i.code === code);
  check(!!is && (is.at != null || is.vertex != null), `${name}: o erro diz onde está`);
}

function mustWarn(name: string, f: CustomTrackFile, code: IssueCode): void {
  const r = validateCustom(f, { deep: true });
  check(r.ok && codes(r, 'warning').includes(code), `${name}: válida com aviso ${code} (${describe(r)})`);
  const is = r.issues.find((i) => i.code === code);
  check(!!is && is.at != null && is.vertex != null, `${name}: o aviso diz onde está`);
}

/** oval simples (o modelo "Oval" do editor é deste tipo) */
const OVAL: Vertice[] = [
  [0, 0, 0],
  [30, 0, 10],
  [30, 20, 10],
  [-30, 20, 10],
  [-30, 0, 10],
];

console.log('Formato do ficheiro');
{
  const f = file(PISTA_2_VERTICES, { zones: [{ from: 0.1, to: 0.3, surface: 'carpet' }, { from: 0.5, to: 0.6, surface: 'grass', latMin: 0 }], driverStand: [36, 26] });
  const back = parseTrackFile(serializeTrackFile(f));
  check(back.ok && JSON.stringify(back.file) === JSON.stringify(f), 'serializar → ler devolve o mesmo ficheiro');
  const h = geometryHash(f);
  check(geometryHash({ ...f, name: 'Outro nome', updatedAt: 99 }) === h, 'geometryHash não muda com o nome');
  const moved = structuredClone(f);
  moved.vertices[3][0] += 0.1;
  check(geometryHash(moved) !== h, 'geometryHash muda ao mexer num vértice');
  check(geometryHash({ ...f, width: 3.6 }) !== h, 'geometryHash muda com a largura');
  check(geometryHash({ ...f, zones: [] }) !== h, 'geometryHash muda com as zonas');

  const bad = (json: string, what: string, re?: RegExp) => {
    const r = parseTrackFile(json);
    check(!r.ok && (!re || re.test(r.error)), `${what} → recusado${r.ok ? '' : ` ("${r.error}")`}`);
  };
  const j = (patch: Record<string, unknown>) => JSON.stringify({ ...f, ...patch });
  bad('{nada', 'JSON estragado', /JSON/);
  bad(JSON.stringify([1, 2]), 'lista em vez de objeto');
  bad(j({ format: 'outra-coisa' }), 'formato errado', /Não é um ficheiro/);
  bad(j({ version: 2 }), 'versão 2', /versão mais recente/);
  bad(j({ version: 0 }), 'versão 0');
  bad(j({ id: 'quinta-do-po' }), 'id de uma pista do jogo');
  bad(j({ id: 'u-ABCDEFGH' }), 'id com maiúsculas');
  bad(j({ id: 'u-abc~inv1' }), "id com '~'");
  bad(j({ defaultSurface: 'kerb' }), "piso 'kerb'");
  bad(j({ defaultSurface: 'lava' }), 'piso desconhecido');
  bad(j({ width: 'larga' }), 'largura não numérica');
  bad(j({ vertices: [[0, 0, 0], [10, 0, 1]] }), '2 vértices');
  bad(j({ vertices: Array.from({ length: MAX_VERTICES + 1 }, (_, i) => [Math.cos(i / 10) * 50, Math.sin(i / 10) * 50, 0]) }), `${MAX_VERTICES + 1} vértices`);
  bad(serializeTrackFile(f).replace('"width": 3.4', '"width": 1e999'), 'largura infinita');
  bad(j({ vertices: [[0, 0, 0], [10, 0, null], [10, 10, 1]] }), 'raio em falta');
  bad(j({ vertices: [[0, 0, 0], [10, 0, 1], [10, '10', 1]] }), 'coordenada em texto');

  const fix = parseTrackFile(
    j({
      width: 10,
      name: '   ' + 'x'.repeat(80) + '  ',
      vertices: [[0, 0, 3], [40, 0.04, -2], [40, 20, 5], [0, 20, 5]],
      kerbs: 'qualquer',
      zones: [
        { from: 0.1, to: 0.2, surface: 'grass' },
        { from: 0.2, to: 0.3, surface: 'kerb' },
        { from: 0.3, to: 0.4, surface: 'lava' },
        { from: 0.4, to: 0.5, surface: 'carpet', latMin: 1 },
        { from: 0.5, to: 0.6, surface: 'carpet', latMax: 0 },
        { from: -1, to: 2, surface: 'asphalt' },
        { from: 0.7, to: 'x', surface: 'asphalt' },
        'lixo',
      ],
      extra: 'campo a mais',
      driverStand: [1, 'a'],
    }),
  );
  check(fix.ok, 'ficheiro com valores fora dos limites é aceite e corrigido');
  if (fix.ok) {
    const g = fix.file;
    check(g.width === WIDTH_RANGE[1], `largura 10 → ${g.width} m`);
    check(g.name.length === MAX_NAME_LENGTH && g.name === 'x'.repeat(MAX_NAME_LENGTH), `nome cortado a ${MAX_NAME_LENGTH} carateres`);
    check(g.vertices[0][2] === 0 && g.vertices[1][2] === 0 && g.vertices[1][1] === 0, 'raio da meta = 0, raio negativo → 0, coordenadas a 0,1 m');
    check(g.kerbs === 'auto', "corretores desconhecidos → 'auto'");
    check(
      JSON.stringify(g.zones) === JSON.stringify([{ from: 0.1, to: 0.2, surface: 'grass' }, { from: 0.5, to: 0.6, surface: 'carpet', latMax: 0 }, { from: 0, to: 1, surface: 'asphalt' }]),
      `zonas limpas: ${JSON.stringify(g.zones)}`,
    );
    check(!('extra' in g) && g.driverStand === undefined, 'campos a mais e palanque estragado saem');
  }
}

console.log('Modelos e pistas do jogo');
{
  check(JSON.stringify(cantos(PISTA_2_VERTICES)) === JSON.stringify(PISTA_2.points), 'cantos(PISTA_2_VERTICES) = PISTA_2.points');
  check(JSON.stringify(cantos(PISTA_3_VERTICES)) === JSON.stringify(PISTA_3.points), 'cantos(PISTA_3_VERTICES) = PISTA_3.points');
  for (const [name, verts, def] of [
    ['Pista 2', PISTA_2_VERTICES, PISTA_2],
    ['Lameiro do Moinho', PISTA_3_VERTICES, PISTA_3],
  ] as const) {
    const f = file(verts.map((v) => [...v] as Vertice), { width: def.width, defaultSurface: def.defaultSurface === 'kerb' ? 'clay' : def.defaultSurface, driverStand: def.driverStand });
    check(JSON.stringify(defFromCustom(f).points) === JSON.stringify(def.points), `${name}: defFromCustom dá os mesmos pontos`);
    const r = validateCustom(f, { deep: true });
    check(r.ok, `${name} como pista do editor é válida (${describe(r)})`);
  }
  for (const def of TRACKS) {
    const r = validateTrack(def);
    check(r.ok, `${def.name}: sem erros (${describe(r)})`);
  }
  const r = validateCustom(file(OVAL), { deep: true });
  check(r.ok, `oval simples é válida (${describe(r)})`);
  check(r.stats != null && r.stats.corners.length === 2 && r.stats.corners.every((c) => c.turnDeg > 150), 'oval: 2 curvas (T1, T2) de ~180°');
  check(r.stats != null && r.stats.length > 130 && r.stats.length < 200, `oval: ${r.stats?.length.toFixed(1)} m`);
}

console.log('Pistas que têm de falhar');
mustFail('curvas que não cabem no lado', file([[0, 0, 0], [20, 0, 8], [20, 10, 8], [-20, 10, 8], [-20, 0, 8]]), 'fillets-overlap');
mustFail('oito no plano', file([[0, 0, 0], [30, 0, 4], [-30, 40, 4], [30, 40, 4], [-30, 0, 4]]), 'sections-close');
mustFail('curvas apertadas demais', file([[0, 0, 0], [30, 0, 1.5], [30, 20, 1.5], [-30, 20, 1.5], [-30, 0, 1.5]]), 'too-tight');
mustFail('meta numa curva', file([[0, 0, 0], [40, 0, 5], [40, 30, 5], [0, 30, 5]]), 'start-not-straight');
mustFail('entalhe a tocar na reta da meta', file([[0, 0, 0], [30, 0, 4], [30, 30, 4], [6, 30, 3], [6, 4, 3], [-6, 4, 3], [-6, 30, 3], [-30, 30, 4], [-30, 0, 4]]), 'sections-close');
mustFail('pista curta', file([[0, 0, 0], [10, 0, 4], [10, 10, 4], [-10, 10, 4], [-10, 0, 4]]), 'length-range');
mustFail('recinto grande demais', file([[0, 0, 0], [100, 0, 10], [100, 60, 10], [-100, 60, 10], [-100, 0, 10]]), 'area-too-big');
mustFail('palanque em cima da pista', file(OVAL, { driverStand: [10, 0.5] }), 'stand-too-close');
check(validateCustom(file([[0, 0, 0], [10, 0, 1]])).issues[0]?.code === 'few-vertices', 'menos de 3 vértices: few-vertices');
check(validateCustom(file([[0, 0, 0], [30, 0, 4], [30, 0, 4], [0, 20, 4]])).issues[0]?.code === 'few-vertices', 'vértices repetidos: few-vertices');
{
  const r = validateCustom(file([[0, 0, 0], [20, 0, 8], [20, 10, 8], [-20, 10, 8], [-20, 0, 8]]));
  const is = r.issues[0];
  check(is?.vertex === 1 && /vértices 2 e 3/.test(is.message), `curvas que não cabem: aponta o lado certo ("${is?.message}")`);
}

console.log('Pistas que têm de avisar');
mustWarn('gancho largo', file([[0, 0, 0], [30, 0, 6], [30, 12, 6], [-30, 12, 6], [-30, 0, 6]]), 'hairpin-wide');
{
  // hexágono de 30 m de lado: retas de ~24 m a acabar em curvas de 60°
  const hex: Vertice[] = [[0, 0, 0], [15, 0, 5], [30, 26, 5], [15, 52, 5], [-15, 52, 5], [-30, 26, 5], [-15, 0, 5]];
  mustWarn('reta comprida a acabar numa curva de 60°', file(hex), 'straight-into-fast-corner');
}
{
  // oval enorme de raios largos: trava-se pouco
  const r = validateCustom(file([[0, 0, 0], [50, 0, 25], [50, 50, 25], [-50, 50, 25], [-50, 0, 25]]), { deep: true });
  check(r.ok && codes(r, 'warning').includes('low-braking'), `oval de raios largos: aviso low-braking (${describe(r)}, ${((r.stats?.brakingFraction ?? 0) * 100).toFixed(0)}% a travar)`);
}

console.log('Armazenamento');
{
  // sem localStorage (Node): lista em memória
  const a = file(OVAL, { id: newCustomTrackId(), name: 'A' });
  check(/^u-[a-z0-9]{8}$/.test(a.id), `id novo: ${a.id}`);
  check(saveCustomTrack(a).geometryChanged === true, 'guardar pista nova: geometryChanged');
  check(saveCustomTrack({ ...a, name: 'A2' }).geometryChanged === false, 'mudar só o nome: sem geometryChanged');
  check(getCustomTrack(a.id)?.name === 'A2', 'getCustomTrack devolve a versão guardada');
  const moved = structuredClone(a);
  moved.vertices[1][2] = 8;
  check(saveCustomTrack(moved).geometryChanged === true, 'mudar um raio: geometryChanged');
  check(saveCustomTrack({ ...a, id: 'mau-id' }).error != null, 'id inválido não se guarda');
  deleteCustomTrack(a.id);
  check(listCustomTracks().length === 0, 'apagar tira a pista da lista');

  // com um localStorage falso: fantasmas apagados e falta de espaço
  const store = new Map<string, string>();
  let full = false;
  const fake = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error('QuotaExceededError');
      store.set(k, v);
    },
    removeItem: (k: string) => void store.delete(k),
  };
  (globalThis as { localStorage?: unknown }).localStorage = fake;
  try {
    const b = file(OVAL, { id: 'u-bbbbbbbb' });
    saveCustomTrack(b);
    store.set('rc.ghost.u-bbbbbbbb', '{}');
    store.set('rc.ghost.u-bbbbbbbb~inv', '{}');
    saveCustomTrack({ ...b, name: 'Outro' });
    check(store.has('rc.ghost.u-bbbbbbbb') && store.has('rc.ghost.u-bbbbbbbb~inv'), 'só o nome mudou: os fantasmas ficam');
    saveCustomTrack({ ...b, width: 3.8 });
    check(!store.has('rc.ghost.u-bbbbbbbb') && !store.has('rc.ghost.u-bbbbbbbb~inv'), 'o traçado mudou: fantasmas dos dois sentidos apagados');
    full = true;
    const res = saveCustomTrack(file(OVAL, { id: 'u-cccccccc' }));
    check(res.error != null && /espaço/.test(res.error) && listCustomTracks().length === 1, `sem espaço: erro ("${res.error}") e a lista fica como estava`);
    full = false;
    store.set('rc.ghost.u-bbbbbbbb', '{}');
    deleteCustomTrack('u-bbbbbbbb');
    check(listCustomTracks().length === 0 && !store.has('rc.ghost.u-bbbbbbbb'), 'apagar apaga também o fantasma');
    store.set(CUSTOM_TRACKS_KEY, JSON.stringify([file(OVAL, { id: 'u-dddddddd' }), { format: 'x' }, file(OVAL, { id: 'u-dddddddd' }), 7]));
    check(listCustomTracks().length === 1, 'localStorage mexido à mão: só entram ficheiros válidos, sem ids repetidos');
    store.set(CUSTOM_TRACKS_KEY, '{lixo');
    check(listCustomTracks().length === 0, 'localStorage estragado: lista vazia');
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

console.log('Tempo da validação');
{
  const time = (f: CustomTrackFile, deep: boolean) => {
    for (let k = 0; k < 3; k++) validateCustom(f, { deep });
    const N = 20;
    const t0 = performance.now();
    for (let k = 0; k < N; k++) validateCustom(f, { deep });
    return (performance.now() - t0) / N;
  };
  const f200 = file(PISTA_2_VERTICES);
  // ~400 m: a Pista 2 com o dobro do tamanho
  const f400 = file(PISTA_2_VERTICES.map(([x, z, r]) => [x * 2, z * 2, r * 2] as Vertice));
  for (const [name, f] of [
    ['~200 m', f200],
    ['~400 m', f400],
  ] as const) {
    const len = validateCustom(f).stats?.length ?? 0;
    const fast = time(f, false);
    const deep = time(f, true);
    console.log(`  ${name} (${len.toFixed(0)} m): ${fast.toFixed(1)} ms; com deep ${deep.toFixed(1)} ms`);
    check(fast < 30, `${name}: validação rápida o bastante para cada edição`);
  }
}

console.log(failures === 0 ? '✓ editor: tudo certo' : `✗ editor: ${failures} falha(s)`);
if (failures) process.exit(1);
