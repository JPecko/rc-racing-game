/**
 * Cruzamento em dois níveis (ponte por cima, túnel por baixo), sem gráficos:
 *  - perfil de altura contínuo, rampas com declive aceitável, pistas planas iguais a antes
 *  - consultas à pista no cruzamento: com índice ficam no seu nível; sem índice,
 *    a altura dada escolhe o nível
 *  - bot dá voltas nos dois sentidos: o índice nunca salta para o outro nível,
 *    nenhum toque nas barreiras do outro nível, piso certo debaixo das rodas
 *  - repor o carro (R) na ponte e no túnel mantém o nível
 *  - gravidade nas rampas: mais lento a subir, mais rápido a descer
 *  - câmara de perseguição dentro do túnel fica debaixo do teto e entre as paredes
 *
 *   npm run crossing-test
 */
import { BUGGY_1_10, Car, type CarInput } from '../src/physics/car';
import { collideWithBarriers, type BarrierContact } from '../src/physics/collision';
import { applySlope } from '../src/physics/slope';
import { SURFACES } from '../src/physics/surfaces';
import { CROSSING_CLEARANCE, TUNNEL_LENGTH, Track, type TrackDef, type TrackQuery } from '../src/track/track';
import { TRACKS } from '../src/track/tracks';
import { GRAND_SLAM } from '../src/track/defs/grandSlam';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';
import { computeRacingLine, speedProfile } from '../src/track/racingLine';
import { LapTimer, type LapEvent, formatTime } from '../src/game/timing';
import { raceHeading, reverseTrackDef } from '../src/track/direction';
import { CameraRig } from '../src/render/cameraRig';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'OK  ' : 'FALHA'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

const DT = 1 / 360;
const p = BUGGY_1_10;
const track = new Track(GRAND_SLAM);
const n = track.count;
const spacing = track.length / n;
const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };

/* ---------- 1) dados: perfil de altura e cruzamento ---------- */
console.log(`Pista "${track.def.name}": ${track.length.toFixed(1)} m`);
check('Grand Slam com pelo menos o dobro da Quinta do Pó', track.length >= 2 * new Track(TRACKS[0]).length, `${track.length.toFixed(1)} m`);
const used = new Set<string>();
for (let i = 0; i < n; i++) for (const lat of [-1.5, 0, 1.5]) used.add(track.surfaceAtLateral(i, lat).id);
check('usa todos os pisos (+ corretores)', ['clay', 'looseDirt', 'asphalt', 'carpet', 'grass', 'kerb'].every((s) => used.has(s)), [...used].join(', '));
check('um cruzamento', track.crossings.length === 1, String(track.crossings.length));
const X = track.crossings[0];
check('altura livre no cruzamento', X.upperY - X.lowerY >= CROSSING_CLEARANCE, `${(X.upperY - X.lowerY).toFixed(2)} m`);
{
  let maxStep = 0;
  let maxGrade = 0;
  let maxErr = 0;
  // perfil analítico a passo fino: contínuo e com declive coerente
  for (let s = 0; s < track.length; s += 0.01) {
    const h0 = track.heightAtDistance(s);
    const h1 = track.heightAtDistance(s + 0.01);
    maxStep = Math.max(maxStep, Math.abs(h1 - h0));
    maxGrade = Math.max(maxGrade, Math.abs(track.gradeAtDistance(s)));
    maxErr = Math.max(maxErr, Math.abs((h1 - h0) / 0.01 - track.gradeAtDistance(s + 0.005)));
  }
  check('altura contínua (passo de 1 cm)', maxStep < 0.002, `${(maxStep * 1000).toFixed(2)} mm`);
  check('declive = derivada da altura (sem quinas)', maxErr < 0.002, maxErr.toExponential(1));
  check('declive máximo das rampas ≤ 15%', maxGrade <= 0.15, `${(maxGrade * 100).toFixed(1)}%`);
  check('volta fecha à mesma altura', Math.abs(track.heightAtDistance(0) - track.heightAtDistance(track.length - 1e-6)) < 1e-6);
  check('túnel plano', (() => {
    for (let i = X.tunnelFrom; i !== X.tunnelTo; i = (i + 1) % n) if (Math.abs(track.py[i] - X.lowerY) > 1e-9) return false;
    return true;
  })());
}
// as outras pistas não mudam: planas, sem cruzamentos
for (const def of TRACKS) {
  if (def === GRAND_SLAM) continue;
  const t = new Track(def);
  const flat = !t.hasElevation && t.py.every((v) => v === 0) && t.grade.every((v) => v === 0) && t.crossings.length === 0;
  check(`"${def.name}" plana como antes`, flat);
}
// sentido invertido (definição ao contrário, só para testes): mesmo perfil, espelhado
{
  const rev = new Track(reverseTrackDef(GRAND_SLAM));
  let worst = 0;
  for (let s = 0; s < track.length; s += 0.5) worst = Math.max(worst, Math.abs(rev.heightAtDistance(rev.length - s) - track.heightAtDistance(s)));
  check('definição invertida: mesmo perfil de altura', worst < 0.01, `${(worst * 1000).toFixed(1)} mm`);
  check('definição invertida: mesmo cruzamento', rev.crossings.length === 1, String(rev.crossings.length));
}

/* ---------- 2) consultas no cruzamento ---------- */
{
  const x = track.px[X.upper];
  const z = track.pz[X.upper];
  track.query(x, z, X.upper, q);
  const up = track.along(q.index, X.upper);
  track.query(x, z, X.lower, q);
  const low = track.along(q.index, X.lower);
  check('com índice da ponte fica na ponte', up < 0.5, `${up.toFixed(2)} m`);
  check('com índice do túnel fica no túnel', low < 0.5, `${low.toFixed(2)} m`);
  track.query(x, z, -1, q, X.upperY);
  const gUp = track.along(q.index, X.upper);
  track.query(x, z, -1, q, X.lowerY);
  const gLow = track.along(q.index, X.lower);
  check('sem índice: a altura escolhe o nível', gUp < 0.5 && gLow < 0.5, `ponte ${gUp.toFixed(2)} m, túnel ${gLow.toFixed(2)} m`);
  // os dois troços estão muito longe ao longo da volta (fora da janela da consulta, ±12 m)
  check('troços do cruzamento fora da janela um do outro', track.along(X.upper, X.lower) > 60, `${track.along(X.upper, X.lower).toFixed(0)} m`);
  // em toda a zona do cruzamento, de lado a lado, a consulta com índice nunca muda de nível
  let jumps = 0;
  for (const [base, dirIdx] of [
    [X.upper, X.upper],
    [X.lower, X.lower],
  ]) {
    for (let k = -40; k <= 40; k++) {
      const i = (base + k + n) % n;
      for (const lat of [-1.5, -0.8, 0, 0.8, 1.5]) {
        const px = track.px[i] + track.leftX(i) * lat;
        const pz = track.pz[i] + track.leftZ(i) * lat;
        track.query(px, pz, i, q);
        if (track.along(q.index, dirIdx) > 12) jumps++;
      }
    }
  }
  check('consultas com índice no cruzamento nunca saltam de nível', jumps === 0, `${jumps} saltos`);
}

/* ---------- 3) bot nos dois sentidos ---------- */
function botLaps(reversed: boolean): void {
  const tag = reversed ? 'invertido: ' : 'normal: ';
  const drive = reversed ? new Track(reverseTrackDef(GRAND_SLAM)) : track;
  const qd: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const car = new Car(p);
  const sampler = new WheelSurfaceSampler(track);
  const timer = new LapTimer(track, reversed);
  const contact: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };
  const line = computeRacingLine(drive, 0.4);
  // perfil de velocidade conforme o piso: menos grip (relva, terra solta) = curva mais "apertada"
  const gripLine = { ...line, curvature: line.curvature.map((k, i) => k / Math.min(1.2, drive.surfaceAt(i).grip / SURFACES.clay.grip)) };
  const profile = speedProfile(gripLine, {
    latAccel: 9,
    brakeDecel: 8,
    accel: (v) => Math.min(9, (p.motorForce * Math.max(0, 1 - v / p.topSpeed) - p.dragCoef * v * v) / p.mass),
    topSpeed: p.topSpeed * 0.95,
  });
  const dn = drive.count;
  const back = Math.round(6 / spacing);
  // começa 6 m antes da meta, no sentido de corrida
  let idx = reversed ? back : n - back;
  car.reset(track.px[idx], track.pz[idx], raceHeading(track, idx, reversed));
  drive.query(car.x, car.z, -1, qd);
  let di = qd.index;
  const input: CarInput = { throttle: 0, brake: 0, steer: 0 };
  let laps = 0;
  let levelJumps = 0;
  let maxStep = 0;
  let crossingHits = 0;
  let hits = 0;
  let bridgeSteps = 0;
  let tunnelSteps = 0;
  let wrongSurface = 0;
  let maxDy = 0;
  let lastY = track.py[idx];
  const lapTimes: number[] = [];
  const half = TUNNEL_LENGTH / 2;
  for (let t = 0; t < 200 && laps < 3; t += DT) {
    const u = car.forwardSpeed;
    const look = Math.round((0.9 + Math.max(0, u) * 0.12) / spacing);
    const li = (di + look) % dn;
    const dx = line.x[li] - car.x;
    const dz = line.z[li] - car.z;
    const fwd = dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw);
    const left = -dx * Math.sin(car.yaw) - dz * Math.cos(car.yaw);
    const kappa = (2 * left) / Math.max(fwd * fwd + left * left, 0.25);
    const delta = Math.atan(kappa * (p.cgToFront + p.cgToRear)) * 1.4;
    input.steer = Math.max(-1, Math.min(1, delta / car.steerLimit(u, sampler.blended)));
    const target = profile[(di + Math.round((0.25 + Math.max(0, u) * 0.12) / spacing)) % dn];
    const err = target - u;
    input.throttle = err >= 0 ? Math.min(1, err * 1.5 + 0.35) : 0;
    input.brake = err < -0.4 ? Math.min(1, -err * 0.8) : 0;

    const surface = sampler.update(car, idx);
    car.step(DT, input, surface);
    applySlope(car, track, idx, DT);
    const h = collideWithBarriers(car, track, idx, contact);
    const prev = idx;
    track.query(car.x, car.z, idx, q);
    idx = q.index;
    drive.query(car.x, car.z, di, qd);
    di = qd.index;

    // o índice anda pouco de cada vez (nunca salta para o outro troço)
    const step = track.along(prev, idx);
    maxStep = Math.max(maxStep, step);
    if (step > 1) levelJumps++;
    const y = track.heightAtDistance(q.distance);
    maxDy = Math.max(maxDy, Math.abs(y - lastY));
    lastY = y;
    // embates (os toques leves de raspão contam à parte)
    if (h > 1.5) {
      hits++;
      if (process.env.DEBUG_HITS) console.log(`        ${tag}toque a ${track.dist[idx].toFixed(1)} m, ${h.toFixed(2)} m/s, ${sampler.dominant().id}`);
    }
    const onBridge = track.along(idx, X.upper) < 6;
    const inTunnel = track.along(idx, X.lower) < half;
    if (onBridge) bridgeSteps++;
    if (inTunnel) tunnelSteps++;
    // no cruzamento o carro passa por cima/por baixo das barreiras do outro troço: nenhum contacto
    if ((onBridge || inTunnel) && contact.side !== 0) crossingHits++;
    // piso debaixo das rodas: o do próprio nível (asfalto na ponte, terra no túnel)
    if (onBridge && sampler.wheels.some((s) => s.id !== track.surfaceAt(X.upper).id)) wrongSurface++;
    if (inTunnel && sampler.wheels.some((s) => s.id !== track.surfaceAt(X.lower).id)) wrongSurface++;

    const ev: LapEvent[] = [];
    timer.update(DT, idx, ev);
    for (const e of ev) {
      if (e.type === 'lap') {
        laps++;
        lapTimes.push(e.time);
      }
    }
  }
  console.log(`      ${tag}voltas ${lapTimes.map(formatTime).join(' / ')}`);
  check(`${tag}3 voltas completas`, laps >= 3, `${laps}`);
  check(`${tag}índice nunca salta de troço`, levelJumps === 0, `maior passo ${maxStep.toFixed(3)} m`);
  check(`${tag}altura do carro contínua`, maxDy < 0.01, `${(maxDy * 1000).toFixed(2)} mm por passo`);
  check(`${tag}passou na ponte e no túnel`, bridgeSteps > 100 && tunnelSteps > 100, `${bridgeSteps} / ${tunnelSteps} passos`);
  check(`${tag}nenhum toque em barreiras no cruzamento`, crossingHits === 0, `${crossingHits} passos`);
  check(`${tag}piso do próprio nível debaixo das rodas`, wrongSurface === 0, `${wrongSurface} passos`);
  check(`${tag}sem embates nas barreiras (> 1,5 m/s)`, hits === 0, `${hits} passos`);
}
check('pisos diferentes na ponte e no túnel (para o teste do piso)', track.surfaceAt(X.upper) !== track.surfaceAt(X.lower), `${track.surfaceAt(X.upper).id} / ${track.surfaceAt(X.lower).id}`);
botLaps(false);
botLaps(true);

/* ---------- 4) repor o carro (R) na ponte e no túnel ---------- */
{
  /** como Game.resetCar: consulta com o índice atual e volta ao eixo */
  const reset = (car: Car, hint: number, y: number) => {
    track.query(car.x, car.z, hint, q, y);
    const i = q.index;
    car.reset(track.px[i], track.pz[i], track.headingAt(i));
    return i;
  };
  for (const [name, base, y] of [
    ['ponte', X.upper, X.upperY],
    ['túnel', X.lower, X.lowerY],
  ] as const) {
    let worst = 0;
    for (let k = -30; k <= 30; k += 3) {
      for (const lat of [-1.4, 0, 1.4]) {
        const i0 = (base + k + n) % n;
        const car = new Car(p);
        car.reset(track.px[i0] + track.leftX(i0) * lat, track.pz[i0] + track.leftZ(i0) * lat, track.headingAt(i0) + 0.8);
        const i = reset(car, i0, y);
        worst = Math.max(worst, track.along(i, i0));
      }
    }
    check(`repor na ${name} fica no mesmo nível`, worst < 1.5, `maior desvio ${worst.toFixed(2)} m ao longo da volta`);
  }
}

/* ---------- 5) gravidade nas rampas ---------- */
{
  /** carro a rolar sem acelerador nem travão, a partir de `from` m antes de `at` (no sentido normal) */
  const coast = (def: TrackDef, at: number, v0: number, dist: number, slope: boolean) => {
    const t = def === GRAND_SLAM ? track : new Track(def);
    const nn = t.count;
    const sp = t.length / nn;
    let i = ((Math.round(at / sp) % nn) + nn) % nn;
    const car = new Car(p);
    car.reset(t.px[i], t.pz[i], t.headingAt(i));
    car.vx = t.tx[i] * v0;
    car.vz = t.tz[i] * v0;
    const sampler = new WheelSurfaceSampler(t);
    const input: CarInput = { throttle: 0, brake: 0, steer: 0 };
    const qq: TrackQuery = { index: 0, lateral: 0, distance: 0 };
    let moved = 0;
    for (let k = 0; k < 360 * 5 && moved < dist; k++) {
      const s = sampler.update(car, i);
      car.step(DT, input, s);
      if (slope) applySlope(car, t, i, DT);
      collideWithBarriers(car, t, i);
      t.query(car.x, car.z, i, qq);
      moved += t.along(i, qq.index);
      i = qq.index;
    }
    return car.speed;
  };
  // subida da rampa (no sentido normal a ponte vem depois de deckFrom)
  const up0 = track.dist[X.deckFrom];
  const down0 = track.dist[X.upper] + 2.5;
  const vUpFlat = coast(GRAND_SLAM, up0, 8, 8, false);
  const vUp = coast(GRAND_SLAM, up0, 8, 8, true);
  const vDownFlat = coast(GRAND_SLAM, down0, 6, 8, false);
  const vDown = coast(GRAND_SLAM, down0, 6, 8, true);
  check('a subir a rampa perde mais velocidade', vUp < vUpFlat - 0.3, `${vUp.toFixed(2)} vs ${vUpFlat.toFixed(2)} m/s sem declive`);
  check('a descer a rampa ganha velocidade', vDown > vDownFlat + 0.3, `${vDown.toFixed(2)} vs ${vDownFlat.toFixed(2)} m/s sem declive`);
  // numa pista plana a gravidade nas rampas não faz rigorosamente nada
  const qdp = TRACKS[0];
  const a = coast(qdp, 5, 8, 8, false);
  const b = coast(qdp, 5, 8, 8, true);
  check('pista plana: gravidade nas rampas sem efeito', a === b, `${a} / ${b}`);
}

/* ---------- 6) câmara de perseguição no túnel ---------- */
{
  const rig = new CameraRig(track, 16 / 9);
  const car = new Car(p);
  const roofBottom = X.upperY - 0.03 - 0.08;
  let worstY = -Infinity;
  let worstLat = 0;
  let inside = 0;
  const v = 8;
  const dir = 1;
  // o carro atravessa o túnel no sentido normal, a 8 m/s, com a câmara a seguir
  const start = (X.lower - Math.round(25 / spacing) + n) % n;
  let i = start;
  car.reset(track.px[i], track.pz[i], track.headingAt(i));
  rig.cut();
  const dt = 1 / 60;
  for (let k = 0; k < 60 * 6; k++) {
    i = (i + dir * Math.round((v * dt) / spacing) + n) % n;
    car.reset(track.px[i], track.pz[i], track.headingAt(i));
    car.vx = track.tx[i] * v;
    car.vz = track.tz[i] * v;
    rig.update(dt, car, track.py[i], i);
    const c = rig.camera.position;
    track.query(c.x, c.z, i, q);
    const sc = Math.abs(track.signedAlong(q.index, X.lower));
    if (sc < TUNNEL_LENGTH / 2 + 0.2) {
      inside++;
      worstY = Math.max(worstY, c.y);
      worstLat = Math.max(worstLat, Math.abs(q.lateral));
    }
  }
  check('câmara dentro do túnel debaixo do teto', inside > 30 && worstY < roofBottom - 0.1, `${inside} frames, y máx ${worstY.toFixed(2)} m (teto ${roofBottom.toFixed(2)} m)`);
  check('câmara dentro do túnel entre as paredes', worstLat < track.halfWidth, `lateral máx ${worstLat.toFixed(2)} m`);
}

if (failures) {
  console.log(`\n${failures} falha(s)`);
  process.exit(1);
}
console.log('\nTudo OK');
