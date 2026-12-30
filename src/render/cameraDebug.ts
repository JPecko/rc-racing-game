import { cockpitDebug, tuneEnabled } from './kart/tuning';

/** estado da câmara de bordo num frame (rad e m; `source`: de onde vem o olho) */
export interface OnboardDebug {
  t: number;
  source: 'piloto' | 'kart';
  x: number;
  y: number;
  z: number;
  /** relativos ao kart: guinada da cabeça, picada e rolamento pedidos */
  yaw: number;
  pitch: number;
  roll: number;
  /** medidos na câmara final, no mundo: o horizonte que se vê */
  horizonRoll: number;
  horizonPitch: number;
  /** picada de série (olhar para o volante e o nariz) */
  basePitch: number;
  /** m, deslocamento da cabeça (sem a posição no banco) */
  dx: number;
  dy: number;
  dz: number;
  impact: number;
  rough: number;
  chassisPitch: number;
  chassisRoll: number;
  fov: number;
}

const N = 240;
interface Trace {
  label: string;
  color: string;
  /** escala: valor que chega ao topo da faixa */
  range: number;
  unit: string;
  get(d: OnboardDebug): number;
  data: Float32Array;
}

const DEG = 180 / Math.PI;
const traces: Trace[] = [
  { label: 'horizonte rol.', color: '#ffd21f', range: 4, unit: '°', get: (d) => d.horizonRoll * DEG, data: new Float32Array(N) },
  { label: 'chassis rol.', color: '#ff8a3d', range: 4, unit: '°', get: (d) => d.chassisRoll * DEG, data: new Float32Array(N) },
  { label: 'horizonte pic.', color: '#52c4ff', range: 4, unit: '°', get: (d) => (d.horizonPitch - d.basePitch) * DEG, data: new Float32Array(N) },
  { label: 'chassis pic.', color: '#9b7dff', range: 4, unit: '°', get: (d) => -d.chassisPitch * DEG, data: new Float32Array(N) },
  { label: 'cabeça x', color: '#3ddc84', range: 40, unit: 'mm', get: (d) => d.dx * 1000, data: new Float32Array(N) },
  { label: 'cabeça z', color: '#ff5a4f', range: 40, unit: 'mm', get: (d) => d.dz * 1000, data: new Float32Array(N) },
  { label: 'cabeça y', color: '#eef1f4', range: 15, unit: 'mm', get: (d) => d.dy * 1000, data: new Float32Array(N) },
  { label: 'pancada / piso', color: '#c77dff', range: 1, unit: '', get: (d) => Math.max(d.impact, d.rough * 0.5), data: new Float32Array(N) },
];
let head = 0;
let canvas: HTMLCanvasElement | null = null;
let frame = 0;

/**
 * `?cockpitdebug` com a câmara de bordo: gráficos dos sinais da câmara nos
 * últimos ~4 s (rolamento e picada do horizonte contra os do chassis,
 * deslocamentos da cabeça, pancadas). Sem `?cockpitdebug` não faz nada.
 */
export function cameraDebugSample(d: OnboardDebug): void {
  if (!cockpitDebug || typeof document === 'undefined') return;
  for (const t of traces) t.data[head] = t.get(d);
  head = (head + 1) % N;
  if (++frame % 2) return;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'camera-debug';
    canvas.width = 360;
    canvas.height = 8 * 34 + 22;
    // à direita (à esquerda, em baixo, estão os gráficos da vibração do volante e do painel); com ?tune, ao lado do painel
    canvas.style.cssText = `position:fixed;right:${tuneEnabled ? 316 : 8}px;bottom:8px;z-index:40;background:rgba(14,16,20,.78);border-radius:8px;pointer-events:none`;
    document.body.appendChild(canvas);
  }
  const g = canvas.getContext('2d');
  if (!g) return;
  const W = canvas.width;
  g.clearRect(0, 0, W, canvas.height);
  g.font = '11px system-ui, sans-serif';
  g.fillStyle = '#eef1f4';
  g.fillText(`câmara de bordo · olho: ${d.source} · fov ${d.fov.toFixed(0)}°`, 8, 14);
  traces.forEach((t, i) => {
    const y0 = 22 + i * 34;
    const mid = y0 + 16;
    g.strokeStyle = 'rgba(255,255,255,.12)';
    g.beginPath();
    g.moveTo(0, mid);
    g.lineTo(W, mid);
    g.stroke();
    g.strokeStyle = t.color;
    g.beginPath();
    for (let j = 0; j < N; j++) {
      const v = t.data[(head + j) % N];
      const y = mid - Math.max(-1, Math.min(1, v / t.range)) * 15;
      const x = (j / (N - 1)) * W;
      if (j) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
    const last = t.data[(head + N - 1) % N];
    g.fillStyle = t.color;
    g.fillText(`${t.label} ${last.toFixed(2)}${t.unit} (±${t.range})`, 6, y0 + 10);
  });
}
