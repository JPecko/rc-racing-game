/**
 * Tentativa de manga da competição (sem gráficos): contagem com o carro preso,
 * voltas contadas desde o verde, voltas cortadas que não contam, fim ao fim de
 * V voltas (uma só vez), desistência e diferença para o fantasma. Primeiro com
 * índices de pista sintéticos, depois com o carro e a física a sério.
 *
 *   npm run race-test
 */
import { BUGGY_1_10, Car, type CarInput } from '../src/physics/car';
import { collideWithBarriers } from '../src/physics/collision';
import { Track, type TrackQuery } from '../src/track/track';
import { SAMPLE_TRACK } from '../src/track/tracks';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';
import { computeRacingLine, speedProfile } from '../src/track/racingLine';
import { COAST, COUNTDOWN, gridIndex, RaceSession, type RaceEvent } from '../src/game/race';
import { RaceDeltaRef, raceDistance } from '../src/game/deltaRef';
import { GhostRecorder } from '../src/game/ghost';
import { formatTime, SECTORS } from '../src/game/timing';
import { progressDistance, raceHeading, reverseTrackDef } from '../src/track/direction';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'OK  ' : 'FALHA'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

/* ---------- índices sintéticos ---------- */

const N = 1000;
const fake = { count: N };
const DT = 1 / 360;

/** simula o carro a andar ao longo do eixo: `steps` passos a `di` índices por passo */
class SynthCar {
  index: number;
  readonly events: RaceEvent[] = [];
  constructor(
    readonly race: RaceSession,
    start: number,
  ) {
    this.index = start;
  }
  run(steps: number, di: number): void {
    for (let k = 0; k < steps; k++) {
      this.index = (((this.index + di) % N) + N) % N;
      this.race.update(DT, this.index, this.events);
    }
  }
  /** espera parado (ex.: contagem) */
  wait(seconds: number): void {
    const steps = Math.round(seconds / DT);
    for (let k = 0; k < steps; k++) this.race.update(DT, this.index, this.events);
  }
  count(type: RaceEvent['type']): number {
    return this.events.filter((e) => e.type === type).length;
  }
}

// 1) contagem: comandos a zero, cronómetro parado, números 3-2-1
{
  const race = new RaceSession(fake, 3);
  const c = new SynthCar(race, N - 5);
  const nums = new Set<number>();
  let locked = true;
  let throttle = 0;
  for (let t = 0; t < COUNTDOWN - 0.01; t += DT) {
    nums.add(race.countdownNumber);
    const input: CarInput = { throttle: 1, brake: 0, steer: 1 };
    race.applyInput(input);
    throttle = Math.max(throttle, input.throttle, Math.abs(input.steer));
    locked &&= race.inputsLocked;
    race.update(DT, c.index, c.events);
  }
  check('contagem 3-2-1', [...nums].join(',') === '3,2,1', [...nums].join(','));
  check('carro preso na contagem (comandos a zero)', locked && throttle === 0);
  check('cronómetro parado na contagem', race.time === 0 && race.phase === 'countdown');
  c.wait(0.05);
  check('verde ao fim de 3 s', race.phase === 'racing' && c.count('go') === 1 && !race.inputsLocked);
  const input: CarInput = { throttle: 1, brake: 0, steer: 0 };
  race.applyInput(input);
  check('comandos livres depois do verde', input.throttle === 1);
}

// 1b) painel do kart: diferença para a melhor volta em cada sector e na meta
{
  const race = new RaceSession(fake, 3);
  const c = new SynthCar(race, N - 5);
  c.wait(COUNTDOWN + 0.05);
  c.run(5 + 1, 1); // passa a meta: volta 1 em curso
  while (c.count('lap') < 1) c.run(1, 2); // volta 1 devagar
  const afterLap1 = race.splitDelta;
  c.run(Math.ceil(N / SECTORS / 4) + 2, 4); // volta 2 ao dobro: fim do 1.º sector
  const s1 = race.splitDelta;
  const want = -((N / SECTORS) * DT) / 4;
  check('painel: sem referência na 1.ª volta', afterLap1 === null, String(afterLap1));
  check('painel: no fim do sector 1 da volta 2, metade do tempo', s1 != null && Math.abs(s1 - want) < 0.02, `${s1?.toFixed(3)} (≈ ${want.toFixed(3)})`);
  while (c.count('lap') < 2) c.run(1, 4);
  const lap2 = race.splitDelta;
  check('painel: na meta, diferença da volta inteira', lap2 != null && lap2 < -0.6 * (N * DT) / 4, lap2?.toFixed(3));
}

// 2) voltas contadas desde o verde, total = soma das voltas, fim uma só vez
{
  const race = new RaceSession(fake, 3);
  const c = new SynthCar(race, N - 5);
  c.wait(COUNTDOWN + 0.5); // fica 0,5 s parado depois do verde
  const t0 = race.time;
  c.run(10, 1); // passa a meta
  check('primeira passagem abre a volta 1', race.started && c.count('start') === 1 && race.lapsDone === 0, `t=${race.time.toFixed(3)}`);
  check('volta 1 conta desde o verde', race.lapTime >= t0, `${race.lapTime.toFixed(3)} ≥ ${t0.toFixed(3)}`);
  c.run(N, 1); // volta 1 completa
  check('volta 1 fechada', race.lapsDone === 1 && near(race.lapTimes[0], race.time - DT * 5, 0.02), `${race.lapTimes[0]?.toFixed(3)}`);
  check('volta 1 inclui o tempo parado na grelha', race.lapTimes[0] > t0 + (N * DT) * 0.99);
  c.run(N / 2, 2); // volta 2 mais rápida
  c.run(N / 2, 2); // volta 3
  check('3 voltas → acabou', race.phase === 'finished' && c.count('finish') === 1, race.phase);
  const r = race.result!;
  const sum = r.laps.reduce((a, b) => a + b, 0);
  check('total = soma das voltas', r.time != null && near(r.time, sum), `${r.time?.toFixed(4)} vs ${sum.toFixed(4)}`);
  check('melhor volta', r.bestLap === Math.min(...r.laps), `${r.laps.map((t) => t.toFixed(3)).join(' / ')}`);
  check('carro sem comandos depois da meta', race.inputsLocked);
  check('ainda não acabou (deslize)', c.count('done') === 0);
  c.run(Math.round((COAST + 0.1) / DT), 1);
  check('acaba depois do deslize, uma vez', c.count('done') === 1 && race.phase === 'done');
  c.run(N * 2, 1);
  check('nada depois do fim', c.count('done') === 1 && c.count('lap') === 3 && race.result!.time === r.time);
  check('desistir depois do fim não faz nada', race.abort() == null);
}

// 3) corte: passagem sem todos os setores não conta, o cronómetro continua
{
  const race = new RaceSession(fake, 2);
  const c = new SynthCar(race, N - 5);
  c.wait(COUNTDOWN + 0.01);
  c.run(10, 1); // meta: volta 1 em curso
  c.run(300, 1); // até ~305 (antes do setor 1 = 333)
  c.index = 700; // "atalho": salta os setores 1 e 2
  c.run(N - 700 + 5, 1); // meta
  check('volta cortada não conta', c.count('invalid') === 1 && race.lapsDone === 0, `voltas=${race.lapsDone}`);
  check('cronómetro continua a contar', race.lapTime > 0.5 && race.phase === 'racing');
  c.run(N, 1); // volta inteira
  check('volta seguinte conta, com o tempo da cortada', race.lapsDone === 1 && race.lapTimes[0] > (N + 600) * DT * 0.9, `${race.lapTimes[0]?.toFixed(3)} s`);
  // sentido errado: volta para trás pela meta e outra vez para a frente
  c.run(20, -1);
  c.run(20, 1);
  check('passagem em marcha-atrás não conta', race.lapsDone === 1 && c.count('invalid') >= 1);
  c.run(N, 1);
  check('acaba ao fim de 2 voltas contadas', race.phase === 'finished' && race.lapsDone === 2);
}

// 4) desistência (DNF): tempo null, voltas feitas até ali, uma só vez
{
  const race = new RaceSession(fake, 5);
  const c = new SynthCar(race, N - 5);
  c.wait(COUNTDOWN + 0.01);
  c.run(10 + N, 1);
  c.run(N, 1);
  const r = race.abort();
  check('DNF: tempo null', r != null && r.time === null, JSON.stringify(r && { ...r, laps: r.laps.length }));
  check('DNF: voltas feitas', r?.laps.length === 2 && r.bestLap === Math.min(...r.laps));
  check('DNF: uma só vez', race.abort() == null && race.phase === 'done');
  c.run(N * 2, 1);
  check('DNF: sem eventos depois', c.count('done') === 0 && c.count('lap') === 2);
  const r2 = new RaceSession(fake, 3).abort();
  check('DNF a meio da contagem', r2 != null && r2.time === null && r2.laps.length === 0);
}

// 5) desistir a meio do deslize final conta o tempo feito
{
  const race = new RaceSession(fake, 1);
  const c = new SynthCar(race, N - 5);
  c.wait(COUNTDOWN + 0.01);
  c.run(10 + N, 1);
  const r = race.abort();
  check('desistir no deslize mantém o tempo', r?.time != null && r.time === race.result?.time);
}

/* ---------- carro a sério ---------- */
/**
 * Como no jogo: a cronometragem, a grelha e a diferença usam a pista normal com
 * `reversed`; o bot conduz por uma trajetória calculada à parte numa pista
 * definida ao contrário (reverseTrackDef), por isso não partilha as contas.
 */
function realRace(reversed: boolean): void {
  const tag = reversed ? 'invertido: ' : '';
  const LAPS = 3;
  const track = new Track(SAMPLE_TRACK);
  const drive = reversed ? new Track(reverseTrackDef(SAMPLE_TRACK)) : track;
  const qd: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const car = new Car(BUGGY_1_10);
  const sampler = new WheelSurfaceSampler(track);
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const n = drive.count;
  const spacing = drive.length / n;
  const p = BUGGY_1_10;
  const line = computeRacingLine(drive, 0.4);
  const profile = speedProfile(line, {
    latAccel: 9,
    brakeDecel: 8,
    accel: (v) => Math.min(9, (p.motorForce * Math.max(0, 1 - v / p.topSpeed) - p.dragCoef * v * v) / p.mass),
    topSpeed: p.topSpeed * 0.95,
  });

  const grid = gridIndex(track, reversed);
  car.reset(track.px[grid], track.pz[grid], raceHeading(track, grid, reversed));
  track.query(car.x, car.z, grid, q);
  const gd = progressDistance(track.length, q, reversed);
  check(`${tag}grelha ~1 m antes da meta`, gd > track.length - 1.5 && gd < track.length - 0.5, `${(track.length - gd).toFixed(2)} m`);
  drive.query(car.x, car.z, -1, qd);
  const startAlong = Math.cos(car.yaw) * drive.tx[qd.index] - Math.sin(car.yaw) * drive.tz[qd.index];
  check(`${tag}carro virado no sentido de corrida`, startAlong > 0.99, startAlong.toFixed(3));
  const x0 = car.x;
  const z0 = car.z;
  let idx = grid;
  let di = qd.index;
  const race = new RaceSession(track, LAPS, undefined, undefined, reversed);
  const events: RaceEvent[] = [];
  const rec = new GhostRecorder();
  const input: CarInput = { throttle: 0, brake: 0, steer: 0 };
  let moved = 0;
  let doneCount = 0;
  const distLog: { t: number; d: number }[] = [];

  for (let t = 0; t < 200 && race.phase !== 'done'; t += DT) {
    // bot: "pure pursuit" sobre a trajetória ideal, acelera a fundo também na contagem
    const u = car.forwardSpeed;
    const look = Math.round((0.9 + Math.max(0, u) * 0.12) / spacing);
    const li = (di + look) % n;
    const dx = line.x[li] - car.x;
    const dz = line.z[li] - car.z;
    const fwd = dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw);
    const left = -dx * Math.sin(car.yaw) - dz * Math.cos(car.yaw);
    const kappa = (2 * left) / Math.max(fwd * fwd + left * left, 0.25);
    const delta = Math.atan(kappa * (p.cgToFront + p.cgToRear)) * 1.4;
    input.steer = Math.max(-1, Math.min(1, delta / car.steerLimit(u, sampler.blended)));
    const target = profile[(di + Math.round((0.25 + Math.max(0, u) * 0.12) / spacing)) % n];
    const err = target - u;
    input.throttle = err >= 0 ? Math.min(1, err * 1.5 + 0.35) : 0;
    input.brake = err < -0.4 ? Math.min(1, -err * 0.8) : 0;

    race.applyInput(input);
    const surface = sampler.update(car, idx);
    car.step(DT, input, surface);
    collideWithBarriers(car, track, idx);
    track.query(car.x, car.z, idx, q);
    idx = q.index;
    drive.query(car.x, car.z, di, qd);
    di = qd.index;
    if (race.phase === 'countdown') moved = Math.max(moved, Math.hypot(car.x - x0, car.z - z0));

    events.length = 0;
    race.update(DT, idx, events);
    for (const e of events) {
      if (e.type === 'go') rec.start();
      if (e.type === 'lap') console.log(`      ${tag}volta ${e.lap}: ${formatTime(e.time)}`);
      if (e.type === 'invalid') console.log(`      ${tag}passagem que não conta`);
      if (e.type === 'done') doneCount++;
    }
    if (race.phase === 'racing') {
      rec.sample(race.time, car.x, car.z, car.yaw, car.steer);
      distLog.push({ t: race.time, d: raceDistance(track.length, race.lapsDone, race.started, progressDistance(track.length, q, reversed)) });
    }
  }

  const r = race.result;
  check(`${tag}carro a sério: preso na contagem (acelerador a fundo)`, moved < 1e-6, `${(moved * 1000).toFixed(3)} mm`);
  check(`${tag}carro a sério: 3 voltas e fim uma vez`, r?.time != null && r.laps.length === LAPS && doneCount === 1, r ? formatTime(r.time) : 'sem resultado');
  const sum = r?.laps.reduce((a, b) => a + b, 0) ?? 0;
  check(`${tag}carro a sério: total = soma das voltas`, r?.time != null && near(r.time, sum), `${formatTime(r?.time)} = ${r?.laps.map(formatTime).join(' + ')}`);
  check(`${tag}carro a sério: volta 1 (desde o verde, parado) mais lenta`, r != null && r.laps[0] > Math.min(...r.laps.slice(1)));

  // distância de corrida monótona (sem saltos de uma volta na meta)
  let jumps = 0;
  for (let k = 1; k < distLog.length; k++) if (Math.abs(distLog[k].d - distLog[k - 1].d) > 1) jumps++;
  check(`${tag}distância de corrida contínua`, jumps === 0 && distLog[0].d < 0 && distLog[distLog.length - 1].d > track.length * (LAPS - 0.05), `${distLog[0].d.toFixed(2)} → ${distLog[distLog.length - 1].d.toFixed(1)} m`);

  // fantasma da própria tentativa: a diferença para si próprio tem de ser ~0
  if (r?.time != null) {
    const ghost = rec.finish(track.def.id, 'Bot', '#fff', r.time, r.laps);
    const ref = new RaceDeltaRef(track, ghost, reversed);
    let worst = 0;
    for (const s of distLog) {
      if (s.t < 0.5) continue;
      const at = ref.timeAt(s.d);
      if (at != null) worst = Math.max(worst, Math.abs(s.t - at));
    }
    check(`${tag}diferença para o próprio fantasma ≈ 0`, worst < 0.06, `máx ${worst.toFixed(3)} s`);
    // fantasma gravado com arredondamento (como na competição): a meta não salta uma volta
    const rounded = JSON.parse(JSON.stringify(ghost, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
    const ref2 = new RaceDeltaRef(track, rounded, reversed);
    let worst2 = 0;
    for (const s of distLog) {
      if (s.t < 0.5) continue;
      const at = ref2.timeAt(s.d);
      if (at != null) worst2 = Math.max(worst2, Math.abs(s.t - at));
    }
    check(`${tag}diferença com fantasma arredondado ≈ 0`, worst2 < 0.08, `máx ${worst2.toFixed(3)} s`);
  }
}

realRace(false);
realRace(true);

/* ---------- sentido invertido com índices sintéticos ---------- */
{
  // a andar ao contrário: índices a descer a partir da grelha (logo depois do índice 0 no sentido normal)
  const race = new RaceSession(fake, 2, 0.5, 0, true);
  const ev: RaceEvent[] = [];
  const g = gridIndex({ count: N, length: N * 0.2 }, true);
  check('invertido: grelha logo depois da meta no sentido normal', g > 0 && g < 20, String(g));
  let i = g;
  let laps = 0;
  for (let t = 0; t < 40 && race.phase !== 'done'; t += 0.01) {
    if (race.phase === 'racing') i = (i - 2 + N) % N;
    ev.length = 0;
    race.update(0.01, i, ev);
    laps += ev.filter((e) => e.type === 'lap').length;
  }
  check('invertido: 2 voltas a descer nos índices', laps === 2 && race.result?.time != null, `${laps} voltas`);
  // no sentido normal, a mesma condução (índices a descer) nunca conta voltas
  const wrong = new RaceSession(fake, 2, 0.5, 0, false);
  let wl = 0;
  let inv = 0;
  i = 10;
  for (let t = 0; t < 20; t += 0.01) {
    if (wrong.phase === 'racing') i = (i - 2 + N) % N;
    ev.length = 0;
    wrong.update(0.01, i, ev);
    wl += ev.filter((e) => e.type === 'lap').length;
    inv += ev.filter((e) => e.type === 'invalid').length;
  }
  check('normal a andar ao contrário: nenhuma volta conta', wl === 0, `${wl} voltas, ${inv} passagens inválidas`);
}

/* ---------- inversão a meio da manga (carro "sobre carris" no eixo da pista) ---------- */
/**
 * O carro anda pelo eixo da pista real, amostra a amostra. Depois da volta da
 * inversão continua uns metros, dá meia-volta e passa outra vez a meta, já no
 * sentido contrário. A diferença para o próprio fantasma tem de dar ~0 (fora
 * da meia-volta, onde o carro anda para trás em distância de corrida).
 */
function flipRace(startRev: boolean): void {
  const tag = `inversão (${startRev ? 'invertido → normal' : 'normal → invertido'}): `;
  const LAPS = 4;
  const FLIP = 2;
  const track = new Track(SAMPLE_TRACK);
  const n = track.count;
  const L = track.length;
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const race = new RaceSession(track, LAPS, 0.5, 0, startRev, FLIP);
  const rec = new GhostRecorder();
  const ev: RaceEvent[] = [];
  const all: RaceEvent[] = [];
  let i = gridIndex(track, startRev);
  let dir = startRev ? -1 : 1;
  let overshoot = -1;
  let revAfterFlip: boolean | null = null;
  let turnedAt = -1;
  const distLog: { t: number; d: number; turning: boolean }[] = [];
  for (let step = 0; step < 200000 && race.phase !== 'done'; step++) {
    if (race.phase === 'racing') {
      // meia-volta: 40 amostras depois da meta, para trás
      if (overshoot > 0 && --overshoot === 0) dir = -dir;
      i = (i + dir + n) % n;
    }
    ev.length = 0;
    race.update(DT, i, ev);
    for (const e of ev) {
      all.push(e);
      if (e.type === 'go') rec.start();
      if (e.type === 'flip') {
        overshoot = 40;
        revAfterFlip = race.reversed;
      }
      if (e.type === 'turned') turnedAt = race.time;
    }
    if (race.phase === 'racing') {
      const x = track.px[i];
      const z = track.pz[i];
      rec.sample(race.time, x, z, 0, 0);
      track.query(x, z, i, q);
      distLog.push({ t: race.time, d: raceDistance(L, race.lapsDone, race.legStarted, progressDistance(L, q, race.reversed)), turning: race.turning });
    }
  }
  const count = (t: RaceEvent['type']) => all.filter((e) => e.type === t).length;
  const r = race.result;
  const flipIdx = all.findIndex((e) => e.type === 'flip');
  const lapsBefore = all.slice(0, flipIdx).filter((e) => e.type === 'lap').length;
  const turnedIdx = all.findIndex((e) => e.type === 'turned');
  const lapsWhileTurning = all.slice(flipIdx, turnedIdx).filter((e) => e.type === 'lap').length;
  check(`${tag}inverte uma vez, ao fim da volta ${FLIP}`, count('flip') === 1 && lapsBefore === FLIP && revAfterFlip === !startRev, `${count('flip')} inversões, ${lapsBefore} voltas antes`);
  check(`${tag}meia-volta acaba ao passar a meta no sentido novo`, count('turned') === 1 && !race.turning && lapsWhileTurning === 0);
  check(`${tag}${LAPS} voltas e fim`, r?.time != null && r.laps.length === LAPS && count('invalid') === 0, r ? r.laps.map(formatTime).join(' / ') : 'sem resultado');
  const sum = r?.laps.reduce((a, b) => a + b, 0) ?? 0;
  check(`${tag}total = soma das voltas (o cronómetro não pára)`, r?.time != null && near(r.time, sum));
  // a volta a seguir à inversão inclui a meia-volta (80 amostras a mais)
  check(`${tag}volta da meia-volta mais lenta`, r != null && r.laps[FLIP] > r.laps[FLIP + 1] + 70 * DT, r ? `${r.laps[FLIP].toFixed(3)} vs ${r.laps[FLIP + 1].toFixed(3)} s` : '');
  let jumps = 0;
  for (let k = 1; k < distLog.length; k++) if (Math.abs(distLog[k].d - distLog[k - 1].d) > 1) jumps++;
  check(`${tag}distância de corrida sem saltos`, jumps === 0 && distLog[distLog.length - 1].d > L * (LAPS - 0.05), `${distLog[distLog.length - 1].d.toFixed(1)} m`);
  if (r?.time == null) return;
  const ghost = rec.finish(track.def.id, 'Bot', '#fff', r.time, r.laps);
  const rounded = JSON.parse(JSON.stringify(ghost, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
  for (const [name, g, eps] of [['', ghost, 0.06], [' (arredondado)', rounded, 0.08]] as const) {
    const ref = new RaceDeltaRef(track, g, startRev, FLIP);
    let worst = 0;
    let checked = 0;
    for (const s of distLog) {
      // na meia-volta (e logo a seguir, até passar o ponto onde inverteu) a distância de corrida repete-se
      if (s.t < 0.5 || s.turning || (s.t >= turnedAt && s.d < FLIP * L + 2)) continue;
      const at = ref.timeAt(s.d);
      if (at == null) continue;
      checked++;
      worst = Math.max(worst, Math.abs(s.t - at));
    }
    check(`${tag}diferença para o próprio fantasma${name} ≈ 0`, worst < eps && checked > distLog.length * 0.8, `máx ${worst.toFixed(3)} s em ${checked} amostras`);
  }
}

flipRace(false);
flipRace(true);

// inversão só antes da última volta: com 1 volta (ou flipAt ≥ voltas) não inverte
{
  check('inversão: com 1 volta não inverte', new RaceSession(fake, 1, 0, 0, false, 1).flipAt === 0);
  check('inversão: flipAt na última volta é ignorado', new RaceSession(fake, 3, 0, 0, false, 3).flipAt === 0);
}

if (failures) {
  console.log(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log('\nTudo OK');
