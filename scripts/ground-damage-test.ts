/**
 * Estragos dos pneus (lógica pura, sem GPU): acumulação por passagens, efeito da
 * carga, do deslize e do piso, asfalto que não marca, margens dos ladrilhos,
 * independência da taxa de imagens, recuperação lenta da relva calcada e `clear`.
 *
 *   npm run ground-damage-test
 */
import { CH, DamageField, type StampWheel } from '../src/render/damage/field';

let fails = 0;
function check(ok: boolean, msg: string): void {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`);
  if (!ok) fails++;
}

const mk = () => new DamageField({ x0: -50, z0: -50, tilesX: 20, tilesZ: 20, res: 128, tile: 5, maxTiles: 64 });

interface Pass {
  surface?: string;
  load?: number;
  slip?: number;
  speed?: number;
  /** ângulo entre o nariz e o movimento (rad): derrapagem */
  slide?: number;
  fps?: number;
  z?: number;
  key?: number;
}

/** uma passagem em linha reta ao longo de x (de -10 a 10 m), a z fixo */
function pass(f: DamageField, o: Pass = {}): { grass: number; soil: number } {
  const speed = o.speed ?? 10;
  const fps = o.fps ?? 60;
  const dt = 1 / fps;
  const z = o.z ?? 0.3;
  const w: StampWheel = {
    x: -10,
    z,
    contact: true,
    loadNorm: o.load ?? 1,
    vx: speed,
    vz: 0,
    yaw: o.slide ?? 0,
    slip: o.slip ?? 0.2,
    width: 0.2,
    surface: { id: o.surface ?? 'grass' },
  };
  const key = o.key ?? 0;
  f.resetWheel(key);
  const tot = { grass: 0, soil: 0 };
  for (; w.x <= 10; w.x += speed * dt) {
    f.tick(dt);
    const e = f.stampWheel(key, w, dt);
    tot.grass += e.grass;
    tot.soil += e.soil;
  }
  return tot;
}

const at = (f: DamageField, ch: number, x = 0, z = 0.3) => f.sample(x, z, ch);
const R = 0;
const G = 1;
const B = 2;
const A = 3;

// 1. rolar devagar só calca
{
  const f = mk();
  pass(f, { speed: 3, slip: 0.1 });
  check(at(f, R) > 0.4, `rolar calca a relva (R=${at(f, R).toFixed(3)})`);
  check(at(f, G) < 0.05, `rolar quase não arranca (G=${at(f, G).toFixed(3)})`);
  check(at(f, B) < 0.01, `rolar quase não cava (B=${at(f, B).toFixed(4)})`);
}

// 2. deslize arranca e cava
{
  const a = mk();
  const b = mk();
  pass(a, { slip: 0.2 });
  const e = pass(b, { slip: 2.2, slide: 0.4 });
  check(at(b, G) > at(a, G) + 0.3, `a deslizar arranca relva (G ${at(a, G).toFixed(3)} → ${at(b, G).toFixed(3)})`);
  check(at(b, B) > at(a, B) * 3, `a deslizar cava mais (B ${at(a, B).toFixed(4)} → ${at(b, B).toFixed(4)})`);
  check(e.grass > 0 && e.soil > 0, `a deslizar atira relva e terra (${e.grass.toFixed(4)} / ${e.soil.toFixed(4)} m²)`);
  // material solto ao lado do rasto, não no meio
  const side = Math.max(at(b, A, 0, 0.3 + 0.2), at(b, A, 0, 0.3 - 0.2));
  check(side > 0.02, `material solto cai ao lado do rasto (A=${side.toFixed(3)})`);
}

// 3. carga: mais carga, mais sulco
{
  const a = mk();
  const b = mk();
  for (let i = 0; i < 5; i++) pass(a, { load: 0.6, slip: 1.2 });
  for (let i = 0; i < 5; i++) pass(b, { load: 1.6, slip: 1.2 });
  check(at(b, B) > at(a, B) * 1.5, `mais carga, sulco mais fundo (${at(a, B).toFixed(4)} → ${at(b, B).toFixed(4)})`);
  check(at(b, R) >= at(a, R), `mais carga calca mais (${at(a, R).toFixed(3)} → ${at(b, R).toFixed(3)})`);
}

// 4. acumulação por passagens (com saturação)
{
  const f = mk();
  const seq: number[] = [];
  for (let i = 0; i < 12; i++) {
    pass(f, { slip: 1.3 });
    seq.push(at(f, B));
  }
  const grows = seq.every((v, i) => i === 0 || v >= seq[i - 1]);
  check(grows && seq[11] > seq[0] * 3, `passagens repetidas acumulam (B ${seq[0].toFixed(4)} → ${seq[11].toFixed(4)})`);
  check(seq[11] <= 1, 'B fica limitado a 1');
  const g1 = at(f, G);
  check(g1 > 0.5, `relva cada vez mais arrancada (G=${g1.toFixed(3)})`);
}

// 5. pisos
{
  const asph = mk();
  pass(asph, { surface: 'asphalt', slip: 2.5, load: 2 });
  pass(asph, { surface: 'carpet', slip: 2.5, load: 2 });
  pass(asph, { surface: 'kerb', slip: 2.5, load: 2 });
  check(asph.tiles.length === 0, 'asfalto, alcatifa e corretor não marcam');
  const clay = mk();
  const loose = mk();
  const grass = mk();
  for (let i = 0; i < 4; i++) {
    pass(clay, { surface: 'clay', slip: 1.4 });
    pass(loose, { surface: 'looseDirt', slip: 1.4 });
    pass(grass, { surface: 'grass', slip: 1.4 });
  }
  check(at(loose, B) > at(clay, B) * 2, `terra solta cava mais do que terra batida (${at(clay, B).toFixed(4)} vs ${at(loose, B).toFixed(4)})`);
  check(at(clay, R) === 0 && at(loose, R) === 0, 'terra não tem relva para calcar');
  check(at(grass, R) > 0.5, 'relva calcada');
  const sideL = at(loose, A, 0, 0.5) + at(loose, A, 0, 0.1);
  const sideC = at(clay, A, 0, 0.5) + at(clay, A, 0, 0.1);
  check(sideL > sideC, `terra solta espalha mais material (${sideC.toFixed(3)} vs ${sideL.toFixed(3)})`);
  // terra solta revolve só a rolar
  const roll = mk();
  pass(roll, { surface: 'looseDirt', slip: 0.1 });
  check(at(roll, G) > 0.05, `terra solta revolve-se só a rolar (G=${at(roll, G).toFixed(3)})`);
}

// 6. independente da taxa de imagens
{
  const a = mk();
  const b = mk();
  pass(a, { slip: 1.5, fps: 30 });
  pass(b, { slip: 1.5, fps: 144 });
  const rel = Math.abs(at(a, B) - at(b, B)) / at(b, B);
  check(rel < 0.15, `30 e 144 imagens/s dão o mesmo sulco (dif. ${(rel * 100).toFixed(1)}%)`);
}

// 7. margens dos ladrilhos iguais ao vizinho (sem costuras no atlas)
{
  const f = mk();
  // passa ao longo de x a atravessar ladrilhos (bordas em x = -50 + 5k) e numa borda em z
  pass(f, { slip: 2, z: 0.0 });
  pass(f, { slip: 2, z: 0.06 });
  let worst = 0;
  const S = f.S;
  const N = f.cfg.res;
  for (const t of f.tiles) {
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        if (i > 0 && j > 0 && i < S - 1 && j < S - 1) continue;
        const gi = t.tx * N + i - 1;
        const gj = t.tz * N + j - 1;
        const tx = Math.floor(gi / N);
        const tz = Math.floor(gj / N);
        const ni = tx >= 0 && tz >= 0 && tx < f.cfg.tilesX && tz < f.cfg.tilesZ ? f.index[tz * f.cfg.tilesX + tx] : -1;
        const own = t.data[(j * S + i) * CH + 2];
        const ref = ni < 0 ? 0 : f.tiles[ni].data[((gj - tz * N + 1) * S + (gi - tx * N + 1)) * CH + 2];
        worst = Math.max(worst, Math.abs(own - ref));
      }
    }
  }
  check(f.tiles.length >= 4, `o rasto atravessa ladrilhos (${f.tiles.length})`);
  check(worst < 1e-6, `margens iguais aos vizinhos (dif. máx. ${worst})`);
}

// 8. burnout: parado a patinar cava no sítio
{
  const f = mk();
  const w: StampWheel = { x: 1, z: 1, contact: true, loadNorm: 1.2, vx: 0, vz: 0, yaw: 0, slip: 3, width: 0.2, surface: { id: 'grass' } };
  for (let i = 0; i < 120; i++) f.stampWheel(5, w, 1 / 60);
  check(f.sample(1, 1, B) > 0.1 && f.sample(1, 1, G) > 0.5, `burnout de 2 s abre uma cova (B=${f.sample(1, 1, B).toFixed(3)}, G=${f.sample(1, 1, G).toFixed(3)})`);
  const c = mk();
  w.slip = 0.3;
  for (let i = 0; i < 120; i++) c.stampWheel(5, w, 1 / 60);
  check(c.sample(1, 1, B) === 0, 'parado sem patinar não cava');
}

// 9. sem contacto não marca; recuperação lenta da relva calcada; clear
{
  const f = mk();
  const w: StampWheel = { x: 0, z: 0, contact: false, loadNorm: 0, vx: 10, vz: 0, yaw: 0, slip: 2, width: 0.2, surface: { id: 'grass' } };
  for (let i = 0; i < 60; i++) {
    w.x += 10 / 60;
    f.stampWheel(0, w, 1 / 60);
  }
  check(f.tiles.length === 0, 'roda no ar não marca');
  pass(f, { slip: 1.3 });
  const r0 = at(f, R);
  const g0 = at(f, G);
  const b0 = at(f, B);
  for (let i = 0; i < 600 * 4; i++) f.tick(0.25); // 10 min
  check(at(f, R) < r0 && at(f, R) >= 0.3 - 1e-6, `a relva calcada levanta-se devagar e não toda (${r0.toFixed(3)} → ${at(f, R).toFixed(3)})`);
  check(at(f, G) === g0 && at(f, B) === b0, 'relva arrancada e sulcos ficam');
  f.clear();
  check(f.tiles.length === 0 && at(f, B) === 0, 'clear apaga tudo');
}

// 10. reciclagem quando o atlas enche
{
  const f = new DamageField({ x0: -50, z0: -50, tilesX: 20, tilesZ: 20, res: 32, tile: 5, maxTiles: 3 });
  pass(f, { slip: 2, z: -40 });
  check(f.tiles.length === 3, 'no máximo maxTiles ladrilhos');
  check(f.sample(9.5, -40 + 0.3 - 0.3, B) > 0 || f.sample(9.9, -40, B) > 0, 'os ladrilhos mais recentes ficam');
}

console.log(fails ? `\n${fails} falha(s)` : '\ntudo bem');
process.exit(fails ? 1 : 0);
