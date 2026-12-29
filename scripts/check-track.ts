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
 *   npm run check-track -- --track-file=x.rcpista.json  # pista do editor
 *   npm run check-track -- --discipline=kart  # só as pistas de uma disciplina (rc, kart)
 *
 * Cada pista é validada com as regras da sua disciplina (`TrackDef.discipline`).
 *
 * As verificações vivem em src/track/validate.ts (as mesmas do editor): erros
 * (✗) dão código de saída 1; avisos (!) são lições de desenho e não contam.
 */
import { Track, type TrackDef } from '../src/track/track';
import { KART_TRACKS, TRACKS } from '../src/track/tracks';
import {
  closeSections,
  elevationInfo,
  findCorners,
  radiusProfile,
  trackBounds,
  validateCustom,
  validateTrack,
  type ValidationReport,
} from '../src/track/validate';
import { loadTrackFile, requestedTrack } from './trackArg';
import { DISCIPLINE_IDS, disciplineOf, isDisciplineId } from '../src/discipline';

function printIssues(report: ValidationReport): void {
  for (const is of report.issues) {
    const where = is.vertex != null ? ` [vértice ${is.vertex + 1}]` : is.at ? ` [${is.at[0].toFixed(1)}, ${is.at[1].toFixed(1)}]` : '';
    console.log(`  ${is.level === 'error' ? '✗' : '!'} ${is.message}${where}`);
  }
}

function checkTrack(def: TrackDef, report: ValidationReport): boolean {
  const track = report.track ?? new Track(def);
  const n = track.count;

  console.log(`Pista "${def.name}": ${track.length.toFixed(1)} m, ${n} amostras`);
  {
    const b = trackBounds(track);
    const bw = 2 * track.barrierHalf;
    console.log(`Área (com barreiras): ${(b.x1 - b.x0 + bw).toFixed(1)} × ${(b.z1 - b.z0 + bw).toFixed(1)} m`);
  }

  // raio de curvatura mínimo
  const radius = radiusProfile(track);
  let minRAt = 0;
  for (let i = 0; i < n; i++) if (radius[i] < radius[minRAt]) minRAt = i;
  console.log(`Raio mínimo: ${radius[minRAt].toFixed(2)} m em ${track.dist[minRAt].toFixed(1)} m`);

  // proximidade entre secções não adjacentes
  const { worst } = closeSections(track, 0);
  console.log(`Menor distância entre secções: ${worst.d.toFixed(2)} m (em ${track.dist[worst.a].toFixed(1)} m e ${track.dist[worst.b].toFixed(1)} m)`);

  // desníveis: declive máximo, continuidade e cruzamentos
  if (track.hasElevation) {
    const e = elevationInfo(track);
    console.log(
      `Desníveis: altura máx ${e.top.toFixed(2)} m, declive máx ${(e.maxGrade * 100).toFixed(1)}% em ${track.dist[e.maxGradeAt].toFixed(1)} m` +
        ` (maior salto entre amostras ${(e.maxStep * 1000).toFixed(1)} mm, de declive ${(e.maxBend * 100).toFixed(2)}%)`,
    );
    for (const c of track.crossings) {
      const ang = Math.acos(Math.min(1, Math.abs(track.tx[c.upper] * track.tx[c.lower] + track.tz[c.upper] * track.tz[c.lower])));
      console.log(
        `Cruzamento: ponte em ${track.dist[c.upper].toFixed(1)} m (${c.upperY.toFixed(2)} m), túnel em ${track.dist[c.lower].toFixed(1)} m (${c.lowerY.toFixed(2)} m),` +
          ` ângulo ${((ang * 180) / Math.PI).toFixed(0)}°, rampas ${track.dist[c.deckFrom].toFixed(1)}–${track.dist[c.deckTo].toFixed(1)} m`,
      );
    }
    if (track.crossings.length === 0) console.log('Cruzamentos: nenhum');
  }

  // lista de curvas (troços com raio < 12 m)
  const corners = findCorners(track);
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
    console.log(`Palanque a ${(Math.abs(sq.lateral) - track.barrierAt(sq.index, sq.lateral > 0 ? 1 : -1)).toFixed(1)} m da barreira; ponto mais distante a ${far.toFixed(1)} m`);
  }
  const st = report.stats;
  if (st?.brakingFraction != null && st.lapEstimate != null) {
    console.log(`Travagem (perfil do bot-lap): ${(st.brakingFraction * 100).toFixed(0)}% do tempo de volta; volta estimada ${st.lapEstimate.toFixed(2)} s`);
  }
  printIssues(report);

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
  (report.stats?.corners ?? []).forEach((c, k) => {
    // etiqueta no interior da curva
    const [r, col] = cell(c.label[0], c.label[1]);
    const label = String(k + 1);
    for (let m = 0; m < label.length; m++) if (grid[r] && grid[r][col + m] === ' ') grid[r][col + m] = label[m];
  });
  if (def.driverStand) {
    const [r, col] = cell(def.driverStand[0], def.driverStand[1]);
    if (grid[r]) grid[r][col] = 'P';
  }
  console.log(grid.map((r) => r.join('')).join('\n'));
  console.log(report.ok ? '✓ pista válida' : '✗ pista com problemas');
  return report.ok;
}

let allOk = true;
const filePath = process.argv.find((a) => a.startsWith('--track-file='))?.slice('--track-file='.length);
if (filePath) {
  // pista do editor: valida também o polígono (curvas que não cabem, vértice da meta)
  const file = loadTrackFile(filePath);
  const report = validateCustom(file, { deep: true });
  if (!report.track) {
    console.log(`Pista "${file.name}": o polígono não dá pista`);
    printIssues(report);
    console.log('✗ pista com problemas');
    allOk = false;
  } else {
    allOk = checkTrack(report.track.def, report);
  }
  console.log('');
} else {
  const one = requestedTrack();
  const disc = process.argv.find((a) => a.startsWith('--discipline='))?.slice('--discipline='.length);
  if (disc && !isDisciplineId(disc)) throw new Error(`Disciplina desconhecida: ${disc} (há: ${DISCIPLINE_IDS.join(', ')})`);
  const defs = (one ? [one.def] : [...TRACKS, ...KART_TRACKS]).filter((d) => !disc || disciplineOf(d).id === disc);
  for (const def of defs) {
    allOk = checkTrack(def, validateTrack(def, { deep: true })) && allOk;
    console.log('');
  }
}
if (!allOk) process.exit(1);
