/**
 * Corrida contra um amigo, sem rede nem browser: duas sessões (anfitrião e
 * convidado) ligadas por um par em memória, com relógios desfasados.
 * Verifica o arranque ao mesmo tempo, a trajetória ao vivo, a diferença,
 * o resultado, a revanche, a saída e a validação das mensagens recebidas.
 */
import { memoryPair } from '../src/net/link';
import { LiveRace, TimeDistLog } from '../src/net/liveRace';
import { parseMessage, type RoomConfig } from '../src/net/protocol';
import { OnlineSession, START_LEAD_MS, type SessionEvents } from '../src/net/session';
import { GHOST_DT } from '../src/game/ghost';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'OK  ' : 'FALHA'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
async function settle(ms = 0): Promise<void> {
  if (ms) await new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 20; i++) await tick();
}

const known = (id: string) => id === 'kart-palmela' || id === 'kart-kiro';
const room: RoomConfig = { game: 'kart', trackId: 'kart-palmela', laps: 2, reversed: false };

// relógio do convidado 5 s à frente do do anfitrião
const SKEW = 5000;
const hostNow = () => performance.now();
const guestNow = () => performance.now() + SKEW;

function events(log: string[], extra: Partial<SessionEvents> = {}): SessionEvents {
  return {
    change: () => {},
    prepare: () => log.push('prepare'),
    start: (at) => log.push(`start:${at}`),
    rivalFinished: () => log.push('rivalFinished'),
    closed: (r) => log.push(`closed:${r}`),
    ...extra,
  };
}

async function main(): Promise<void> {
  /* ---------- validação das mensagens ---------- */
  check('hello válido', parseMessage({ type: 'hello', v: 1, player: { name: 'Ana', color: '#ff0000', livery: ['#00ff00'] } }, known)?.type === 'hello');
  const bad = parseMessage({ type: 'hello', v: 1, player: { name: '<img src=x>'.repeat(5), color: 'red;background:url(x)', livery: ['x', '#123456', '#123456', '#123456'] } }, known);
  check(
    'hello: nome cortado, cor inválida → cinzento, pintura filtrada',
    bad?.type === 'hello' && bad.player.name.length <= 16 && bad.player.color === '#888888' && bad.player.livery.length === 2,
  );
  check('room com pista desconhecida recusada', parseMessage({ type: 'room', room: { ...room, trackId: 'u-minha' } }, known) === null);
  check('room com voltas fora do limite recusada', parseMessage({ type: 'room', room: { ...room, laps: 999 } }, known) === null);
  check('state com frames a mais recusado', parseMessage({ type: 'state', race: 1, from: 0, f: new Array(121 * 4).fill(0), t: 1, d: 1, laps: [] }, known) === null);
  check('state com NaN recusado', parseMessage({ type: 'state', race: 1, from: 0, f: [0, 0, NaN, 0], t: 1, d: 1, laps: [] }, known) === null);
  check('tipo desconhecido recusado', parseMessage({ type: 'eval', code: 'x' }, known) === null);

  /* ---------- TimeDistLog ---------- */
  const log = new TimeDistLog();
  for (let i = 0; i <= 10; i++) log.push(i, i * 10);
  check('log: distância a meio', Math.abs(log.distanceAt(2.5) - 25) < 1e-9);
  check('log: instante de uma distância', Math.abs((log.timeAt(55) ?? -1) - 5.5) < 1e-9);
  check('log: distância ainda não alcançada → null', log.timeAt(200) === null);

  /* ---------- sala: apresentações, relógio, arranque ---------- */
  const [hl, gl] = memoryPair();
  const hlog: string[] = [];
  const glog: string[] = [];
  let hostLive: LiveRace | null = null;
  let guestLive: LiveRace | null = null;
  const host = new OnlineSession(hl, 'host', { name: 'Pecko', color: '#ff7a2e', livery: [] }, events(hlog, { prepare: (_r, l) => ((hostLive = l), hlog.push('prepare')) }), {
    now: hostNow,
    knownTrack: known,
    room,
  });
  const guest = new OnlineSession(gl, 'guest', { name: 'Ana', color: '#2a7ae8', livery: ['#ffffff'] }, events(glog, { prepare: (_r, l) => ((guestLive = l), glog.push('prepare')) }), {
    now: guestNow,
    knownTrack: known,
  });
  await settle(900);
  check('os dois conhecem o outro', host.rival?.name === 'Ana' && guest.rival?.name === 'Pecko');
  check('o convidado recebeu a sala', guest.room?.trackId === 'kart-palmela' && guest.room.laps === 2);
  check('relógio: diferença medida ≈ −5 s', Math.abs(guest.offset + SKEW) < 20, `offset ${guest.offset.toFixed(1)} ms, rtt ${guest.rtt.toFixed(1)} ms`);
  check('o anfitrião pode começar', host.canStart && !guest.canStart);

  host.startRace();
  await settle();
  check('os dois preparam a corrida', hlog.includes('prepare') && glog.includes('prepare') && hostLive != null && guestLive != null);
  host.ready();
  await settle();
  check('não arranca antes de o convidado estar pronto', !hlog.some((e) => e.startsWith('start')));
  guest.ready();
  await settle();
  const hs = Number(hlog.find((e) => e.startsWith('start'))?.slice(6));
  const gs = Number(glog.find((e) => e.startsWith('start'))?.slice(6));
  // a mesma hora absoluta: a do convidado no relógio dele, menos a diferença
  check('arranque à mesma hora nos dois', Number.isFinite(hs) && Number.isFinite(gs) && Math.abs(gs - SKEW - hs) < 20, `diferença ${(gs - SKEW - hs).toFixed(1)} ms`);
  check('com folga para a mensagem chegar', hs - hostNow() > START_LEAD_MS - 100);
  host.racing();
  guest.racing();

  /* ---------- corrida: trajetória e diferença ---------- */
  // o convidado anda a 30 m/s, o anfitrião a 25 m/s; 10 s de corrida a 120 Hz
  const H = hostLive!;
  const G = guestLive!;
  const dt = 1 / 120;
  let sent = 0;
  for (let i = 1; i <= 1200; i++) {
    const t = i * dt;
    const oh = H.local(t, 25 * t, 0, 0, 0, 25 * t, []);
    if (oh) host.sendState(oh), sent++;
    const og = G.local(t, 30 * t, 1, 0, 0.1, 30 * t, t > 5 ? [5] : []);
    if (og) guest.sendState(og);
    if (i % 12 === 0) await settle();
  }
  await settle();
  check('envia ~20 mensagens por segundo (passo de 120 Hz: 17–20)', sent >= 160 && sent <= 205, `${sent} em 10 s`);
  const frames = H.rival.lap.frames.length / 4;
  check('a trajetória do convidado chegou toda ao anfitrião', Math.abs(frames - 10 / GHOST_DT) <= 2, `${frames} frames`);
  check('voltas do adversário chegaram', H.rival.laps.length === 1 && H.rival.laps[0] === 5);
  const pose = { x: 0, z: 0, yaw: 0, steer: 0 };
  H.rivalPose(10, 1 / 60, pose);
  check('pose do adversário (um pouco atrás, lisa)', pose.x > 30 * 9.7 && pose.x <= 300, `x ${pose.x.toFixed(1)} m (ao vivo 300)`);
  // anfitrião a 250 m, convidado a 300 m: o convidado passou os 250 m aos 8,33 s → +1,67 s
  const gh = H.gap(250, null, 10);
  check('diferença de quem vai atrás ≈ +1,67 s', gh != null && Math.abs(gh - 1.667) < 0.05, `${gh?.toFixed(3)}`);
  // convidado: o anfitrião está a 250 m, eu passei lá aos 8,33 s; ele aos 10 s → −1,67
  const gg = G.gap(300, null, 10);
  check('diferença de quem vai à frente ≈ −1,67 s', gg != null && Math.abs(gg + 1.667) < 0.05, `${gg?.toFixed(3)}`);

  /* ---------- fim ---------- */
  guest.finish({ time: 60.5, laps: [30, 30.5], bestLap: 30 });
  await settle();
  check('o anfitrião sabe que o convidado acabou', hlog.includes('rivalFinished') && H.rivalDone && H.rival.lap.time === 60.5);
  check('ainda não há resultados (falta o anfitrião)', host.phase === 'racing');
  host.finish({ time: 62.25, laps: [31, 31.25], bestLap: 31 });
  await settle();
  check('os dois veem os resultados', host.phase === 'results' && guest.phase === 'results' && guest.rivalResult?.time === 62.25);
  check('diferença final pelo tempo total', Math.abs((H.gap(0, 62.25, 70) ?? 0) - 1.75) < 1e-9);

  /* ---------- revanche ---------- */
  hlog.length = glog.length = 0;
  host.setRoom({ ...room, trackId: 'kart-kiro', laps: 3 });
  await settle();
  check('o convidado recebe a pista nova', guest.room?.trackId === 'kart-kiro' && guest.room.laps === 3);
  host.startRace();
  await settle(800);
  check('revanche: nova corrida preparada nos dois', host.raceNo === 2 && guest.raceNo === 2 && glog.includes('prepare') && guest.myResult == null);
  // estado de uma corrida antiga não entra na nova
  const G2 = guestLive!;
  gl.onMessage({ type: 'state', race: 1, from: 0, f: [1, 2, 3, 4, 5, 6, 7, 8], t: 1, d: 1, laps: [] });
  check('estado da corrida anterior ignorado', G2.rival.lap.frames.length === 0);
  guest.ready();
  host.ready();
  await settle();
  check('revanche arranca', hlog.some((e) => e.startsWith('start')) && glog.some((e) => e.startsWith('start')));

  /* ---------- saída ---------- */
  guest.leave();
  await settle();
  check('o anfitrião sabe que o convidado saiu', host.phase === 'closed' && hlog.some((e) => e.startsWith('closed:Ana saiu')));
  check('o fantasma fica parado (saiu)', hostLive!.rival.gone);

  /* ---------- versões diferentes ---------- */
  const [a, b] = memoryPair();
  const alog: string[] = [];
  new OnlineSession(a, 'host', { name: 'A', color: '#ffffff', livery: [] }, events(alog), { now: hostNow, knownTrack: known, room });
  b.onMessage = () => {};
  b.send({ type: 'hello', v: 99, player: { name: 'B', color: '#000000', livery: [] } });
  await settle();
  check('versão diferente fecha a sala com aviso', alog.some((e) => e.includes('outra versão')));

  console.log(failures ? `\n${failures} falha(s)` : '\nTudo OK');
  process.exit(failures ? 1 : 0);
}

void main();
