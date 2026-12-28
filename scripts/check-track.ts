/**
 * Valida a geometria de uma pista: secções demasiado próximas (barreiras a
 * sobrepor-se) e curvas mais apertadas do que meia largura (a borda interior
 * dobraria sobre si mesma). Numa pista com desníveis, dois troços podem
 * sobrepor-se no plano só num cruzamento em dois níveis (ponte/túnel), com
 * pelo menos CROSSING_CLEARANCE de diferença de altura; valida também os
 * declives das rampas. Desenha também um mapa ASCII (^ ponte, = túnel).
 *
 *   npm run check-track                 # todas as pistas
 *   npm run check-track -- --track=<id> # só uma
 */
import { CROSSING_CLEARANCE, Track } from '../src/track/track';
import { TRACKS, trackById } from '../src/track/tracks';
import type { TrackDef } from '../src/track/track';

function checkTrack(def: TrackDef): boolean {
  const track = new Track(def);
  const n = track.count;
  const clearance = def.width + 1.5;
  let ok = true;

  console.log(`Pista "${def.name}": ${track.length.toFixed(1)} m, ${n} amostras`);
  {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      x0 = Math.min(x0, track.px[i]); x1 = Math.max(x1, track.px[i]);
      z0 = Math.min(z0, track.pz[i]); z1 = Math.max(z1, track.pz[i]);
    }
    console.log(`Área (com barreiras): ${(x1 - x0 + track.def.width).toFixed(1)} × ${(z1 - z0 + track.def.width).toFixed(1)} m`);
  }

  // raio de curvatura mínimo
  let minR = Infinity;
  let minRAt = 0;
  for (let i = 0; i < n; i++) {
    const p = (i - 5 + n) % n;
    const q = (i + 5) % n;
    const ang = Math.atan2(track.tx[p] * track.tz[q] - track.tz[p] * track.tx[q], track.tx[p] * track.tx[q] + track.tz[p] * track.tz[q]);
    const r = Math.abs((10 * 0.2) / (ang || 1e-9));
    if (r < minR) {
      minR = r;
      minRAt = i;
    }
  }
  console.log(`Raio mínimo: ${minR.toFixed(2)} m em ${track.dist[minRAt].toFixed(1)} m`);
  if (minR < track.halfWidth + 0.6) {
    console.log('  ✗ curva demasiado apertada para a largura');
    ok = false;
  }

  // proximidade entre secções não adjacentes
  let worst = Infinity;
  let worstPair: [number, number] = [0, 0];
  for (let i = 0; i < n; i += 2) {
    for (let j = i + 1; j < n; j += 2) {
      const along = Math.min(Math.abs(track.dist[i] - track.dist[j]), track.length - Math.abs(track.dist[i] - track.dist[j]));
      if (along < 15) continue;
      // cruzamento em dois níveis: um troço passa por cima do outro
      if (Math.abs(track.py[i] - track.py[j]) >= CROSSING_CLEARANCE) continue;
      const d = Math.hypot(track.px[i] - track.px[j], track.pz[i] - track.pz[j]);
      if (d < worst) {
        worst = d;
        worstPair = [i, j];
      }
    }
  }
  console.log(
    `Menor distância entre secções: ${worst.toFixed(2)} m (em ${track.dist[worstPair[0]].toFixed(1)} m e ${track.dist[worstPair[1]].toFixed(1)} m)`,
  );
  if (worst < clearance) {
    console.log(`  ✗ abaixo de ${clearance.toFixed(1)} m`);
    ok = false;
  }

  // desníveis: declive máximo, continuidade e cruzamentos
  if (track.hasElevation) {
    let maxGrade = 0;
    let maxGradeAt = 0;
    let maxStep = 0;
    let maxBend = 0;
    let top = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      top = Math.max(top, track.py[i]);
      if (Math.abs(track.grade[i]) > maxGrade) {
        maxGrade = Math.abs(track.grade[i]);
        maxGradeAt = i;
      }
      maxStep = Math.max(maxStep, Math.abs(track.py[j] - track.py[i]));
      maxBend = Math.max(maxBend, Math.abs(track.grade[j] - track.grade[i]));
    }
    console.log(
      `Desníveis: altura máx ${top.toFixed(2)} m, declive máx ${(maxGrade * 100).toFixed(1)}% em ${track.dist[maxGradeAt].toFixed(1)} m` +
        ` (maior salto entre amostras ${(maxStep * 1000).toFixed(1)} mm, de declive ${(maxBend * 100).toFixed(2)}%)`,
    );
    if (maxGrade > 0.15) {
      console.log('  ✗ rampa demasiado inclinada (> 15%)');
      ok = false;
    }
    // sem quinas: o declive muda pouco de amostra para amostra
    if (maxBend > 0.01) {
      console.log('  ✗ quina no perfil de altura');
      ok = false;
    }
    for (const c of track.crossings) {
      const ang = Math.acos(Math.min(1, Math.abs(track.tx[c.upper] * track.tx[c.lower] + track.tz[c.upper] * track.tz[c.lower])));
      console.log(
        `Cruzamento: ponte em ${track.dist[c.upper].toFixed(1)} m (${c.upperY.toFixed(2)} m), túnel em ${track.dist[c.lower].toFixed(1)} m (${c.lowerY.toFixed(2)} m),` +
          ` ângulo ${((ang * 180) / Math.PI).toFixed(0)}°, rampas ${track.dist[c.deckFrom].toFixed(1)}–${track.dist[c.deckTo].toFixed(1)} m`,
      );
      if (c.upperY - c.lowerY < CROSSING_CLEARANCE) {
        console.log(`  ✗ altura livre abaixo de ${CROSSING_CLEARANCE} m`);
        ok = false;
      }
      // o túnel tem de ser plano (o teto e as paredes são retos)
      for (let i = c.tunnelFrom; i !== c.tunnelTo; i = (i + 1) % n) {
        if (Math.abs(track.py[i] - c.lowerY) > 0.005) {
          console.log(`  ✗ piso do túnel não é plano em ${track.dist[i].toFixed(1)} m`);
          ok = false;
          break;
        }
      }
    }
    if (track.crossings.length === 0) console.log('Cruzamentos: nenhum');
  }

  // lista de curvas (troços com raio < 12 m)
  const corners: { from: number; to: number; apex: number; minR: number; turn: number }[] = [];
  {
    const kc = 1 / 12;
    let i0 = 0;
    while (i0 < n && Math.abs(track.curvature[i0]) >= kc) i0++;
    for (let k = 0; k < n; k++) {
      const i = (i0 + k) % n;
      if (Math.abs(track.curvature[i]) < kc) continue;
      const sign = Math.sign(track.curvature[i]);
      let len = 0;
      let turn = 0;
      let apex = i;
      while (len < n && Math.sign(track.curvature[(i + len) % n]) === sign && Math.abs(track.curvature[(i + len) % n]) >= kc) {
        const j = (i + len) % n;
        turn += track.curvature[j] * (track.length / n);
        if (Math.abs(track.curvature[j]) > Math.abs(track.curvature[apex])) apex = j;
        len++;
      }
      if (Math.abs(turn) > 0.25) corners.push({ from: i, to: (i + len) % n, apex, minR: 1 / Math.abs(track.curvature[apex]), turn });
      k += len - 1;
    }
  }
  console.log('Curvas:');
  corners.forEach((c, k) =>
    console.log(
      `  T${k + 1}: ${track.dist[c.from].toFixed(1)}–${track.dist[c.to].toFixed(1)} m, ${c.turn > 0 ? 'esquerda' : 'direita '} ${Math.abs((c.turn * 180) / Math.PI).toFixed(0).padStart(3)}°, raio mín ${c.minR.toFixed(2)} m`,
    ),
  );
  console.log(`Corretores: ${track.kerbs.length} (${track.kerbs.map((k) => `${track.dist[k.from].toFixed(0)}–${track.dist[k.to].toFixed(0)} m ${k.side > 0 ? 'E' : 'D'}`).join(', ')})`);
  for (const z of def.zones ?? []) console.log(`Zona ${z.surface}: ${(z.from * track.length).toFixed(1)}–${(z.to * track.length).toFixed(1)} m`);

  // palanque: fora da pista, mas perto (vê-se tudo)
  if (def.driverStand) {
    const [sx, sz] = def.driverStand;
    const sq = track.query(sx, sz, -1, { index: 0, lateral: 0, distance: 0 });
    let far = 0;
    for (let i = 0; i < n; i++) far = Math.max(far, Math.hypot(track.px[i] - sx, track.pz[i] - sz));
    console.log(`Palanque a ${(Math.abs(sq.lateral) - track.halfWidth).toFixed(1)} m da barreira; ponto mais distante a ${far.toFixed(1)} m`);
    if (Math.abs(sq.lateral) < track.halfWidth + 1.5) {
      console.log('  ✗ palanque demasiado perto da pista');
      ok = false;
    }
  }

  // mapa ASCII
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const stand = def.driverStand;
  if (stand) {
    minX = Math.min(minX, stand[0]);
    maxX = Math.max(maxX, stand[0]);
    minZ = Math.min(minZ, stand[1]);
    maxZ = Math.max(maxZ, stand[1]);
  }
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, track.px[i]);
    maxX = Math.max(maxX, track.px[i]);
    minZ = Math.min(minZ, track.pz[i]);
    maxZ = Math.max(maxZ, track.pz[i]);
  }
  const cols = 80;
  const scale = cols / (maxX - minX + 4);
  const rows = Math.ceil((maxZ - minZ + 4) * scale * 0.5);
  const grid = Array.from({ length: rows }, () => Array(cols).fill(' '));
  for (let i = 0; i < n; i++) {
    const c = Math.floor((track.px[i] - minX + 2) * scale);
    const r = Math.floor((track.pz[i] - minZ + 2) * scale * 0.5);
    const inTunnel = track.crossings.some((x) => (x.tunnelFrom <= x.tunnelTo ? i >= x.tunnelFrom && i < x.tunnelTo : i >= x.tunnelFrom || i < x.tunnelTo));
    const mark = i < 10 ? 'S' : track.py[i] > 0.3 ? '^' : inTunnel ? '=' : track.kerbSideAt(i) !== 0 ? 'k' : '#';
    // a ponte fica por cima do túnel no mapa
    if (grid[r] && c >= 0 && c < cols && !(grid[r][c] === '^' && mark === '=')) grid[r][c] = mark;
  }
  const cell = (x: number, z: number): [number, number] => [Math.floor((z - minZ + 2) * scale * 0.5), Math.floor((x - minX + 2) * scale)];
  corners.forEach((c, k) => {
    // etiqueta no interior da curva
    const side = Math.sign(track.curvature[c.apex]);
    const off = track.halfWidth + 1.2;
    const [r, col] = cell(track.px[c.apex] + track.leftX(c.apex) * off * side, track.pz[c.apex] + track.leftZ(c.apex) * off * side);
    const label = String(k + 1);
    for (let m = 0; m < label.length; m++) if (grid[r] && grid[r][col + m] === ' ') grid[r][col + m] = label[m];
  });
  if (def.driverStand) {
    const [r, col] = cell(def.driverStand[0], def.driverStand[1]);
    if (grid[r]) grid[r][col] = 'P';
  }
  console.log(grid.map((r) => r.join('')).join('\n'));
  console.log(ok ? '✓ pista válida' : '✗ pista com problemas');
  return ok;
}

const arg = process.argv.find((a) => a.startsWith('--track='))?.slice('--track='.length);
const defs = arg ? [trackById(arg)] : TRACKS;
if (defs.some((d) => !d)) throw new Error(`Pista desconhecida: ${arg}`);
let allOk = true;
for (const def of defs as TrackDef[]) {
  allOk = checkTrack(def) && allOk;
  console.log('');
}
if (!allOk) process.exit(1);
