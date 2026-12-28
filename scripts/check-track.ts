/**
 * Valida a geometria de uma pista: secções demasiado próximas (barreiras a
 * sobrepor-se) e curvas mais apertadas do que meia largura (a borda interior
 * dobraria sobre si mesma). Desenha também um mapa ASCII.
 *
 *   npm run check-track
 */
import { Track } from '../src/track/track';
import { SAMPLE_TRACK } from '../src/track/tracks';

const track = new Track(SAMPLE_TRACK);
const n = track.count;
const clearance = SAMPLE_TRACK.width + 1.5;
let ok = true;

console.log(`Pista "${SAMPLE_TRACK.name}": ${track.length.toFixed(1)} m, ${n} amostras`);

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

// mapa ASCII
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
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
  if (grid[r] && c >= 0 && c < cols) grid[r][c] = i < 10 ? 'S' : '#';
}
console.log(grid.map((r) => r.join('')).join('\n'));
console.log(ok ? '✓ pista válida' : '✗ pista com problemas');
process.exit(ok ? 0 : 1);
