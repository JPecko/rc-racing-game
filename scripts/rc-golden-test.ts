/**
 * Traço dourado do RC: garante que um refactor deixa a física, as colisões, os
 * pisos, o som e a validação das pistas EXATAMENTE iguais (bit a bit).
 *
 *   npx tsx scripts/rc-golden-test.ts            # compara com scripts/golden/rc.json
 *   npx tsx scripts/rc-golden-test.ts --record   # grava a referência (só antes de um refactor!)
 *
 * Em cada pista (nos dois sentidos) o buggy é conduzido 40 s por um piloto de
 * teclado determinístico (direção tudo-ou-nada para um ponto à frente, com
 * perturbações pseudoaleatórias: travagens a fundo, golpes de direção e toques
 * na barreira), com o mesmo ciclo do jogo: pisos por roda → passo do carro →
 * declive → barreiras → consulta à pista → reposição se fugir. A cada 0,25 s
 * guarda-se um resumo (SHA-1) do estado em hexadecimal dos Float64.
 *
 * Não corre no CI: a simulação é caótica e a matemática de vírgula flutuante
 * pode diferir entre plataformas (a referência é gravada e comparada na mesma
 * máquina). Serve de rede de segurança local durante um refactor.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUGGY_1_10, Car, type CarInput } from '../src/physics/car';
import { collideWithBarriers, type BarrierContact } from '../src/physics/collision';
import { applySlope } from '../src/physics/slope';
import { Track, type TrackDef, type TrackQuery } from '../src/track/track';
import { TRACKS } from '../src/track/tracks';
import { reverseTrackDef, raceHeading } from '../src/track/direction';
import { WheelSurfaceSampler } from '../src/track/surfaceSampler';
import { SoundModel } from '../src/audio/soundModel';
import { validateTrack, validateCustom } from '../src/track/validate';
import { TEMPLATES, fromTemplate } from '../src/editor/templates';
import { computeRacingLine } from '../src/track/racingLine';

const here = dirname(fileURLToPath(import.meta.url));
const FILE = join(here, 'golden', 'rc.json');
const dt = 1 / 360;
/** JSON sem os campos que o objeto `Track` dos relatórios ganhou com as disciplinas (disc, escapatória) */
const NEW_TRACK_FIELDS = new Set(['disc', 'barrierHalf', 'runoffSurface', 'barrierLeft', 'barrierRight', 'pavedMargin', 'runoffWant', 'marginPaint']);
const json = (v: unknown) => JSON.stringify(v, (k, x) => (NEW_TRACK_FIELDS.has(k) ? undefined : x));
const SIM_T = 40;
const EVERY = 90; // passos (0,25 s)

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Hasher {
  private readonly buf = new Float64Array(1);
  private readonly bytes = new Uint8Array(this.buf.buffer);
  private parts: string[] = [];
  num(...v: number[]): void {
    for (const x of v) {
      this.buf[0] = x;
      this.parts.push(Buffer.from(this.bytes).toString('hex'));
    }
  }
  str(s: string): void {
    this.parts.push(s);
  }
  digest(): string {
    const h = createHash('sha1').update(this.parts.join(',')).digest('hex').slice(0, 16);
    this.parts = [];
    return h;
  }
}

function drive(def: TrackDef, reversed: boolean, seed: number): string[] {
  const d = reversed ? reverseTrackDef(def) : def;
  const track = new Track(d);
  const car = new Car(BUGGY_1_10);
  const sampler = new WheelSurfaceSampler(track);
  const sound = new SoundModel();
  const contact: BarrierContact = { speed: 0, x: 0, z: 0, nx: 0, nz: 0, side: 0 };
  const q: TrackQuery = { index: 0, lateral: 0, distance: 0 };
  const rnd = mulberry32(seed);
  const h = new Hasher();
  const out: string[] = [];
  let idx = 0;
  car.reset(track.px[0], track.pz[0], raceHeading(track, 0, false));
  const input: CarInput = { throttle: 0, brake: 0, steer: 0 };
  let event = 0; // passos restantes da perturbação atual
  let kind = 0;
  let stuck = 0;
  let impact = 0;
  const steps = Math.round(SIM_T / dt);
  const n = track.count;
  for (let s = 0; s < steps; s++) {
    // piloto: ponto a ~2,5 m + 0,25 s à frente no eixo
    const ahead = Math.round((2.5 + car.speed * 0.25) / (track.length / n));
    const j = (idx + ahead) % n;
    const tx = track.px[j] - car.x;
    const tz = track.pz[j] - car.z;
    const want = Math.atan2(-tz, tx);
    const err = Math.atan2(Math.sin(want - car.yaw), Math.cos(want - car.yaw));
    input.steer = err > 0.06 ? 1 : err < -0.06 ? -1 : 0;
    input.throttle = Math.abs(err) > 0.5 && car.speed > 8 ? 0 : 1;
    input.brake = Math.abs(err) > 0.8 && car.speed > 6 ? 1 : 0;
    if (event <= 0 && rnd() < 0.004) {
      kind = Math.floor(rnd() * 4);
      event = 40 + Math.floor(rnd() * 200);
    }
    if (event > 0) {
      event--;
      if (kind === 0) {
        input.brake = 1;
        input.throttle = 0;
      } else if (kind === 1) input.steer = 1;
      else if (kind === 2) input.steer = -1;
      else {
        input.throttle = 1;
        input.steer = 0;
      }
    }
    const surface = sampler.update(car, idx);
    car.step(dt, input, surface);
    applySlope(car, track, idx, dt);
    impact = Math.max(impact, collideWithBarriers(car, track, idx, contact, dt));
    track.query(car.x, car.z, idx, q);
    stuck = car.speed < 0.3 ? stuck + 1 : 0;
    if (Math.abs(q.lateral) > track.halfWidth + 1 || stuck > 1080) {
      track.query(car.x, car.z, idx, q, track.py[idx]);
      const i = q.index;
      car.reset(track.px[i], track.pz[i], raceHeading(track, i, false));
      stuck = 0;
      h.str('reset');
    }
    idx = q.index;
    const ss = sound.update(dt, car, sampler.wheels, (contact.contacts ?? 0) > 0);
    if ((s + 1) % EVERY === 0) {
      h.num(car.x, car.z, car.yaw, car.vx, car.vz, car.yawRate, car.steer, car.steerCmd, car.throttle, car.brake);
      h.num(car.accLong, car.accLat, car.bodyPitch, car.bodyRoll, car.bodyHeave, impact, contact.speed, contact.contacts ?? 0);
      for (const w of car.wheels) h.num(w.load, w.slip, w.spin);
      const b = sampler.blended;
      h.num(b.grip, b.stiffness, b.slideRatio, b.rolling, b.dust);
      h.str(sampler.wheels.map((w) => w.id).join('/'));
      h.num(...Object.values(ss).map(Number));
      h.num(idx, q.lateral, q.distance);
      out.push(h.digest());
      impact = 0;
    }
  }
  return out;
}

function trackData(def: TrackDef): string {
  const h = new Hasher();
  for (const rev of [false, true]) {
    const t = new Track(rev ? reverseTrackDef(def) : def);
    h.num(t.length, t.count, t.halfWidth);
    for (let i = 0; i < t.count; i += 7) {
      h.num(t.px[i], t.pz[i], t.py[i], t.kerbSideAt(i));
      for (const lat of [-t.halfWidth, -0.5 * t.halfWidth, 0, 0.5 * t.halfWidth, t.halfWidth - 0.1]) h.str(t.surfaceAtLateral(i, lat).id);
    }
    const line = computeRacingLine(t);
    for (let i = 0; i < line.x.length; i += 11) h.num(line.x[i], line.z[i]);
  }
  return h.digest();
}

function collect(): Record<string, string[] | string> {
  const res: Record<string, string[] | string> = {};
  TRACKS.forEach((def, k) => {
    for (const rev of [false, true]) res[`drive:${def.id}:${rev ? 'rev' : 'fwd'}`] = drive(def, rev, 1000 + k * 2 + (rev ? 1 : 0));
    res[`track:${def.id}`] = trackData(def);
    res[`validate:${def.id}`] = createHash('sha1').update(json(validateTrack(def, { deep: true }))).digest('hex').slice(0, 16);
  });
  for (const t of TEMPLATES) {
    const f = fromTemplate(t.id);
    f.id = 'u-golden';
    f.createdAt = f.updatedAt = 0;
    res[`template:${t.id}`] = createHash('sha1').update(json([f, validateCustom(f, { deep: true })])).digest('hex').slice(0, 16);
  }
  return res;
}

const now = collect();
if (process.argv.includes('--record')) {
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(now, null, 1) + '\n');
  console.log(`✓ referência gravada em ${FILE} (${Object.keys(now).length} entradas)`);
} else {
  const ref = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, string[] | string>;
  const fails: string[] = [];
  for (const key of new Set([...Object.keys(ref), ...Object.keys(now)])) {
    const a = ref[key];
    const b = now[key];
    if (Array.isArray(a) && Array.isArray(b)) {
      const k = a.findIndex((x, i) => x !== b[i]);
      if (k >= 0 || a.length !== b.length) fails.push(`${key}: diverge aos ${(((k < 0 ? Math.min(a.length, b.length) : k) + 1) * EVERY * dt).toFixed(2)} s`);
    } else if (a !== b) fails.push(`${key}: diferente`);
  }
  if (fails.length) {
    fails.forEach((f) => console.log(`  ✗ ${f}`));
    process.exit(1);
  }
  console.log(`  ✓ RC idêntico à referência (${Object.keys(ref).length} entradas, bit a bit)`);
}
