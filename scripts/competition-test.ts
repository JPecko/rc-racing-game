/**
 * Lógica do modo Competição (sem gráficos): pontos por manga ao estilo RC,
 * empates, DNF, ordem de saída, classificação geral e fantasmas.
 *
 *   npm run competition-test
 */
import {
  addRaceGhost,
  createCompetition,
  currentPlayer,
  emptyGhosts,
  ghostsForRun,
  heatClassification,
  heatComplete,
  heatCourseId,
  heatFlipAt,
  heatFlips,
  heatTrack,
  singleTrack,
  heatReversed,
  isFinished,
  migrateGhosts,
  shuffled,
  pointsFor,
  pointsScale,
  heatMultiplier,
  recordRun,
  standings,
  provisionalStandings,
  type Competition,
  type RunResult,
} from '../src/game/competition';
import type { GhostLap } from '../src/game/ghost';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'OK  ' : 'FALHA'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const run = (time: number | null, laps: number[] = []): RunResult => ({
  time,
  laps,
  bestLap: laps.length ? Math.min(...laps) : null,
});

const players = ['Ana', 'Bruno', 'Carla', 'Duarte'].map((name, id) => ({ id, name, color: '#ffffff' }));
const make = (heats = 3, ghosts: 'all' | 'best' | 'off' = 'all'): Competition =>
  createCompetition({ trackId: 't', trackName: 'Pista', players, laps: 3, heats, ghosts });

// pontos ao estilo RC
check('pontos: 1.º de 4 = 4', pointsFor(1, 4, false) === 4);
check('pontos: 4.º de 4 = 1', pointsFor(4, 4, false) === 1);
check('pontos: DNF = 0', pointsFor(2, 4, true) === 0);

// manga 1: ordem da configuração
const c = make();
check('manga 1 começa pela Ana', currentPlayer(c)?.name === 'Ana');
recordRun(c, run(62.1, [21, 20.5, 20.6])); // Ana
recordRun(c, run(60.0, [20, 20, 20])); // Bruno
check('manga 1 ainda não acabou', !heatComplete(c, 0) && c.heat === 0);
recordRun(c, run(null)); // Carla desiste
recordRun(c, run(61.0004, [20.3, 20.4, 20.3])); // Duarte
check('manga 1 acabou', heatComplete(c, 0) && c.heat === 1);

const h1 = heatClassification(c, 0);
check(
  'classificação da manga 1',
  h1.map((e) => `${e.player.name}:${e.position}:${e.points}`).join(' ') === 'Bruno:1:4 Duarte:2:3 Ana:3:2 Carla:4:0',
  h1.map((e) => `${e.player.name}:${e.position}:${e.points}`).join(' '),
);

// manga 2: o líder sai em último (ordem inversa da geral)
check('manga 2: ordem inversa da geral', c.order.map((id) => players[id].name).join(',') === 'Carla,Ana,Duarte,Bruno', c.order.join(','));

// empate ao milésimo na manga 2: Ana e Duarte partilham o 1.º lugar
recordRun(c, run(63)); // Carla
recordRun(c, run(59.5004, [19.8, 19.9, 19.8])); // Ana
recordRun(c, run(59.5001, [19.8, 19.9, 19.8])); // Duarte
recordRun(c, run(61)); // Bruno
const h2 = heatClassification(c, 1);
check(
  'empate ao milésimo partilha o lugar e os pontos',
  h2.map((e) => `${e.player.name}:${e.position}:${e.points}`).join(' ') === 'Ana:1:4 Duarte:1:4 Bruno:3:2 Carla:4:1',
  h2.map((e) => `${e.player.name}:${e.position}:${e.points}`).join(' '),
);

// geral depois de 2 mangas: Duarte 7, Bruno 6, Ana 6, Carla 1; Bruno e Ana empatam a 6, Bruno ganhou uma, Ana também → 2.ºs: nenhum; 3.ºs: Bruno 1, Ana 1; melhor tempo: Ana 59.5 < Bruno 60
const g = standings(c);
check(
  'geral com desempates',
  g.map((s) => `${s.player.name}:${s.position}:${s.points}`).join(' ') === 'Duarte:1:7 Ana:2:6 Bruno:3:6 Carla:4:1',
  g.map((s) => `${s.player.name}:${s.position}:${s.points}`).join(' '),
);
check('vitórias contadas', g.find((s) => s.player.name === 'Ana')?.wins === 1 && g.find((s) => s.player.name === 'Duarte')?.wins === 1);
check('melhor volta da Ana', g.find((s) => s.player.name === 'Ana')?.bestLap === 19.8);

// desistência não conta como lugar no desempate: Rui desiste sozinho numa manga (fica "1.º" na tabela, 0 pontos)
const solo = createCompetition({ trackId: 't', trackName: 'P', players: players.slice(0, 2), laps: 1, heats: 2, ghosts: 'off' });
recordRun(solo, run(null)); // Ana desiste
recordRun(solo, run(null)); // Bruno desiste
recordRun(solo, run(null)); // (manga 2: ordem inversa) Bruno desiste
recordRun(solo, run(null)); // Ana desiste
const sg = standings(solo);
check('só desistências: ninguém tem lugares nem vitórias', sg.every((s) => s.positions.every((p) => p == null) && s.wins === 0));
check('só desistências: empatados em 1.º', sg.every((s) => s.position === 1), sg.map((s) => s.position).join());

// manga 3 e fim
for (let k = 0; k < 4; k++) recordRun(c, run(60 + k));
check('competição acabou', isFinished(c) && currentPlayer(c) == null);
recordRun(c, run(1));
check('depois do fim não grava mais nada', c.results.length === 3 && c.heat === 3);
check('JSON ida e volta', JSON.stringify(JSON.parse(JSON.stringify(c))) === JSON.stringify(c));

// limites e nomes vazios
const odd = createCompetition({ trackId: 't', trackName: 'P', players: [{ id: 9, name: '  ', color: '' }], laps: 0, heats: 99, ghosts: 'off' });
check('nome vazio fica "Piloto 1"', odd.config.players[0].name === 'Piloto 1' && odd.config.players[0].id === 0);
check('voltas/mangas dentro dos limites', odd.config.laps === 1 && odd.config.heats === 10);
recordRun(odd, run(10));
check('um só piloto: passa à manga 2', odd.heat === 1 && currentPlayer(odd)?.id === 0);

// fantasmas
const ghost = (name: string, time: number): GhostLap => ({ trackId: 't', carName: name, color: '#fff', time, sectors: [], frames: [] });
const gs = emptyGhosts();
addRaceGhost(gs, 0, ghost('Ana', 62));
addRaceGhost(gs, 1, ghost('Bruno', 60));
addRaceGhost(gs, 0, ghost('Ana', 59));
const all = make(2, 'all');
check('modo todos: os outros pilotos, não o próprio', ghostsForRun(all, gs, 0).map((x) => x.carName).join() === 'Bruno');
check('modo todos: a última da Ana para o Bruno', ghostsForRun(all, gs, 1)[0]?.time === 59);
check('modo melhor: só o mais rápido', ghostsForRun(make(2, 'best'), gs, 1).map((x) => x.time).join() === '59');
check('modo desligado', ghostsForRun(make(2, 'off'), gs, 1).length === 0);

// ordem de saída
{
  const mk = (startOrder?: 'leaderFirst' | 'leaderLast' | 'fixed') => {
    const x = createCompetition({ trackId: 't', trackName: 'P', players, laps: 1, heats: 2, ghosts: 'off', startOrder });
    for (const t of [62, 60, null, 61]) recordRun(x, run(t)); // Ana, Bruno, Carla (DNF), Duarte
    return x.order.map((id) => players[id].name).join(',');
  };
  check('ordem: líder primeiro', mk('leaderFirst') === 'Bruno,Duarte,Ana,Carla', mk('leaderFirst'));
  check('ordem: líder em último', mk('leaderLast') === 'Carla,Ana,Duarte,Bruno', mk('leaderLast'));
  check('ordem: sempre a mesma', mk('fixed') === 'Ana,Bruno,Carla,Duarte', mk('fixed'));
  check('ordem: sem opção (gravada antes) = líder em último', mk() === 'Carla,Ana,Duarte,Bruno', mk());
}

// sorteio da ordem
{
  // gerador determinístico (LCG) para os testes
  const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const isPerm = (o: number[]) => o.length === 4 && [...o].sort().join() === '0,1,2,3';
  const rng = lcg(7);
  const r = createCompetition({ trackId: 't', trackName: 'P', players, laps: 1, heats: 4, ghosts: 'off', startOrder: 'random' }, rng);
  const orders: string[] = [r.order.join()];
  check('sorteio: 1.ª manga também sorteada', r.config.drawFirst === true && isPerm(r.order));
  for (let h = 0; h < 3; h++) {
    for (let k = 0; k < 4; k++) recordRun(r, run(60 + k), rng);
    orders.push(r.order.join());
  }
  check('sorteio: cada manga é uma permutação', orders.every((o) => isPerm(o.split(',').map(Number))), orders.join(' | '));
  check('sorteio: as ordens mudam entre mangas', new Set(orders).size > 1, orders.join(' | '));

  const f = createCompetition({ trackId: 't', trackName: 'P', players, laps: 1, heats: 3, ghosts: 'off', startOrder: 'fixed', drawFirst: true }, lcg(3));
  const first = f.order.join();
  for (let h = 0; h < 2; h++) for (let k = 0; k < 4; k++) recordRun(f, run(60 + k));
  check('sorteio só da 1.ª + sempre a mesma: mantém a ordem sorteada', f.order.join() === first && first !== '0,1,2,3', first);

  const lf = createCompetition({ trackId: 't', trackName: 'P', players, laps: 1, heats: 2, ghosts: 'off', startOrder: 'leaderFirst', drawFirst: true }, lcg(11));
  for (const t of [62, 60, 63, 61]) recordRun(lf, run(t));
  const winner = heatClassification(lf, 0)[0].player.id;
  check('sorteio só da 1.ª + líder primeiro: depois segue a classificação', lf.order[0] === winner);

  // distribuição: com 4000 sorteios cada piloto sai primeiro ~25% das vezes
  const firsts = [0, 0, 0, 0];
  for (let k = 0; k < 4000; k++) firsts[shuffled([0, 1, 2, 3])[0]]++;
  check('sorteio: justo (cada um ~25% em primeiro)', firsts.every((n) => n > 850 && n < 1150), firsts.join(' '));
}

// sentido por manga
{
  const r = createCompetition({ trackId: 't', trackName: 'P', players: players.slice(0, 2), laps: 1, heats: 3, ghosts: 'all', reversed: [false, true, true, true] });
  check('sentido: só tantas entradas quantas mangas', r.config.reversed?.length === 3);
  check('sentido: manga 2 invertida', !heatReversed(r, 0) && heatReversed(r, 1) && heatCourseId(r, 1) === 't~inv' && heatCourseId(r, 0) === 't');
  // inversão a meio
  const f = createCompetition({ trackId: 't', trackName: 'P', players: players.slice(0, 2), laps: 5, heats: 3, ghosts: 'all', reversed: [false, true, false], flip: [false, true, true] });
  check('inversão: por manga', !heatFlips(f, 0) && heatFlips(f, 1) && heatFlips(f, 2));
  check('inversão: depois da volta 3 de 5', heatFlipAt(f, 1) === 3 && heatFlipAt(f, 0) === 0);
  check('inversão: percurso à parte', heatCourseId(f, 1) === 't~inv~mix' && heatCourseId(f, 2) === 't~mix' && heatCourseId(f, 0) === 't');
  const f1 = createCompetition({ trackId: 't', trackName: 'P', players: players.slice(0, 2), laps: 1, heats: 1, ghosts: 'all', flip: [true] });
  check('inversão: com 1 volta não há', !heatFlips(f1, 0) && heatFlipAt(f1, 0) === 0 && heatCourseId(f1, 0) === 't');
  const old = make(2);
  delete old.config.reversed;
  check('sentido: competição antiga (sem campo) é normal', !heatReversed(old, 1));

  // fantasmas: só do mesmo sentido
  const gs2 = emptyGhosts();
  addRaceGhost(gs2, 0, ghost('Ana', 60)); // manga 1, normal
  addRaceGhost(gs2, 1, ghost('Bruno', 58)); // normal
  recordRun(r, run(60));
  recordRun(r, run(58));
  check('sentido: manga 2 (invertida) sem fantasmas do sentido normal', ghostsForRun(r, gs2, 0).length === 0);
  addRaceGhost(gs2, 1, { ...ghost('Bruno', 63), trackId: 't~inv' });
  check('sentido: fantasma invertido do Bruno para a Ana', ghostsForRun(r, gs2, 0).map((x) => `${x.carName}:${x.time}`).join() === 'Bruno:63');
  check('sentido: a última normal do Bruno não foi apagada', gs2.latest['1@t']?.time === 58);
  const best = createCompetition({ ...r.config, ghosts: 'best' });
  recordRun(best, run(1));
  recordRun(best, run(1));
  check('sentido: melhor por percurso', ghostsForRun(best, gs2, 0)[0]?.time === 63 && gs2.best['t']?.time === 58);

  // formato antigo dos fantasmas gravados
  const m = migrateGhosts({ latest: { 0: ghost('Ana', 61), 1: ghost('Bruno', 59) }, best: ghost('Bruno', 59) });
  check('migração dos fantasmas antigos', m.latest['0@t']?.time === 61 && m.latest['1@t']?.time === 59 && m.best['t']?.time === 59);
}

// pista por manga
{
  const base = { trackId: 'a', trackName: 'A', players: players.slice(0, 2), laps: 1, ghosts: 'all' as const };
  const t = createCompetition({ ...base, heats: 4, heatTracks: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] });
  check('pista: uma por manga, as que faltam seguem a anterior', t.config.heatTracks?.map((x) => x.id).join() === 'a,b,b,b');
  check('pista: percurso da manga', heatTrack(t, 1).name === 'B' && heatCourseId(t, 1) === 'b' && heatCourseId(t, 0) === 'a');
  check('pista: várias pistas', !singleTrack(t) && singleTrack(createCompetition({ ...base, heats: 2 })));
  const tr = createCompetition({ ...base, heats: 2, heatTracks: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], reversed: [false, true] });
  check('pista: pista e sentido juntos', heatCourseId(tr, 1) === 'b~inv');
  const old = make(2);
  delete old.config.heatTracks;
  check('pista: competição antiga (sem campo) corre toda na mesma pista', heatTrack(old, 1).id === 't' && singleTrack(old));

  // fantasmas: só da pista da manga
  const gs = emptyGhosts();
  addRaceGhost(gs, 1, { ...ghost('Bruno', 58), trackId: 'a' });
  recordRun(tr, run(60));
  recordRun(tr, run(58));
  check('pista: manga noutra pista sem fantasmas da anterior', ghostsForRun(tr, gs, 0).length === 0);
  addRaceGhost(gs, 1, { ...ghost('Bruno', 40), trackId: 'b~inv' });
  check('pista: fantasma da mesma pista e sentido', ghostsForRun(tr, gs, 0).map((x) => x.time).join() === '40');
}

// sistemas de pontos e mangas a dobrar
{
  check('pontos F1: 25-18-15-12-10-8-6-4', pointsScale('f1', 8) === '25-18-15-12-10-8-6-4');
  check('pontos MotoGP: 25-20-16-13-11-10-9-8', pointsScale('motogp', 8) === '25-20-16-13-11-10-9-8');
  check('pontos RC: 4-3-2-1', pointsScale('rc', 4) === '4-3-2-1');
  check('pontos: DNF 0 em todos', pointsFor(1, 4, true, 'f1') === 0 && pointsFor(1, 4, true, 'motogp', 2) === 0);
  check('pontos: a dobrar', pointsFor(1, 4, false, 'f1', 2) === 50 && pointsFor(3, 4, false, 'rc', 2) === 4);
  const base = { trackId: 'a', trackName: 'A', players: players.slice(0, 3), laps: 1, ghosts: 'off' as const };
  const old = createCompetition(base as Parameters<typeof createCompetition>[0]);
  check('pontos: competição sem opção (gravada antes) fica RC', old.config.points === 'rc');
  const f = createCompetition({
    ...base,
    heats: 2,
    points: 'f1',
    heatTracks: [{ id: 'a', name: 'A' }, { id: 'gs', name: 'Grand Slam', pointsMultiplier: 2 }],
  });
  check('pontos: multiplicador por manga', heatMultiplier(f, 0) === 1 && heatMultiplier(f, 1) === 2);
  // manga 1: Ana 1.ª, Bruno 2.º, Carla desiste; manga 2 (×2): Carla 1.ª, Ana 2.ª, Bruno 3.º
  for (const t of [60, 61, null]) recordRun(f, run(t));
  const byId = (h: number) => Object.fromEntries(heatClassification(f, h).map((e) => [e.player.id, e.points]));
  check('pontos: manga normal F1 25/18/0', JSON.stringify(byId(0)) === JSON.stringify({ 0: 25, 1: 18, 2: 0 }));
  const order2 = f.order.slice();
  const times2: Record<number, number> = { 0: 70, 1: 72, 2: 65 };
  for (const id of order2) recordRun(f, run(times2[id]));
  check('pontos: manga a dobrar F1 50/36/30', JSON.stringify(byId(1)) === JSON.stringify({ 2: 50, 0: 36, 1: 30 }));
  const st = standings(f);
  check('pontos: geral 61 (Ana) / 50 (Carla) / 48 (Bruno)', st.map((x) => `${x.player.id}:${x.points}`).join() === '0:61,2:50,1:48');
}

// classificação provisória: a geral e o lugar na manga com o tempo projetado, sem mexer na competição
{
  console.log('\nclassificação provisória');
  const pc = createCompetition({ trackId: 't', trackName: 'P', players: players.slice(0, 3), laps: 1, heats: 2, ghosts: 'off', startOrder: 'fixed', points: 'f1' });
  for (const t of [60, 62, 64]) recordRun(pc, run(t)); // manga 1: Ana 25, Bruno 18, Carla 15
  recordRun(pc, run(70)); // manga 2: Ana já correu (70)
  const me = currentPlayer(pc)!;
  const snapshot = JSON.stringify(pc);
  const none = provisionalStandings(pc, null);
  check('sem projeção: a geral atual, sem ganhos nem lugar na manga', none.heatPosition == null && none.rows.every((r) => r.gain === 0 && r.move === 0) && none.rows[0].standing.player.id === 0);
  const fast = provisionalStandings(pc, 65);
  const mine = fast.rows.find((r) => r.me)!;
  check('projeção mais rápida: 1.º na manga (de 2), +25 pontos', fast.heatPosition === 1 && fast.heatOf === 2 && mine.gain === 25 && mine.standing.player.id === me.id, JSON.stringify({ hp: fast.heatPosition, of: fast.heatOf, gain: mine.gain }));
  // Bruno 18 + 25 = 43 empata com a Ana (25 + 18): fica atrás pelo melhor tempo (62 contra 60)
  const ana = fast.rows.find((r) => r.standing.player.id === 0)!;
  check('projeção mais rápida: empata com a líder e desempata pelo melhor tempo', mine.standing.points === 43 && ana.standing.points === 43 && ana.standing.position === 1 && mine.standing.position === 2, `${mine.standing.points}/${ana.standing.points}`);
  const slow = provisionalStandings(pc, 90).rows.find((r) => r.me)!;
  check('projeção mais lenta: 2.º na manga, +18', slow.gain === 18);
  check('a competição não muda', JSON.stringify(pc) === snapshot);
}

if (failures) {
  console.log(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log('\nTudo OK');
