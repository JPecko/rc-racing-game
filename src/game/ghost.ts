/**
 * Carro fantasma: grava a trajetória da volta a cada GHOST_DT segundos e
 * reproduz por interpolação. A melhor volta fica guardada no localStorage.
 */
export const GHOST_DT = 1 / 30;

export interface GhostLap {
  trackId: string;
  carName: string;
  color: string;
  /** cores extra da pintura (kart: até 2, além de `color`) */
  livery?: string[];
  time: number;
  sectors: number[];
  /** x, z, yaw, steer intercalados */
  frames: number[];
}

export interface GhostPose {
  x: number;
  z: number;
  yaw: number;
  steer: number;
}

export class GhostRecorder {
  private frames: number[] = [];
  private nextT = 0;

  start(): void {
    this.frames = [];
    this.nextT = 0;
  }

  /** chamar em cada passo da física com o tempo da volta atual */
  sample(t: number, x: number, z: number, yaw: number, steer: number): void {
    while (t >= this.nextT) {
      this.frames.push(round(x), round(z), round(yaw), round(steer));
      this.nextT += GHOST_DT;
    }
  }

  finish(trackId: string, carName: string, color: string, time: number, sectors: number[], livery?: string[]): GhostLap {
    return { trackId, carName, color, ...(livery?.length ? { livery: [...livery] } : {}), time, sectors, frames: this.frames };
  }
}

export function ghostPoseAt(lap: GhostLap, t: number, out: GhostPose): GhostPose | null {
  const count = lap.frames.length / 4;
  if (count < 2) return null;
  const f = t / GHOST_DT;
  const i = Math.floor(f);
  if (i >= count - 1) return null;
  const a = Math.max(0, i) * 4;
  const b = a + 4;
  const k = Math.max(0, f - i);
  const fr = lap.frames;
  out.x = fr[a] + (fr[b] - fr[a]) * k;
  out.z = fr[a + 1] + (fr[b + 1] - fr[a + 1]) * k;
  let dy = fr[b + 2] - fr[a + 2];
  if (dy > Math.PI) dy -= 2 * Math.PI;
  if (dy < -Math.PI) dy += 2 * Math.PI;
  out.yaw = fr[a + 2] + dy * k;
  out.steer = fr[a + 3] + (fr[b + 3] - fr[a + 3]) * k;
  return out;
}

const key = (trackId: string) => `rc.ghost.${trackId}`;

export function loadGhost(trackId: string): GhostLap | null {
  try {
    const raw = localStorage.getItem(key(trackId));
    return raw ? (JSON.parse(raw) as GhostLap) : null;
  } catch {
    return null;
  }
}

export function saveGhost(lap: GhostLap): void {
  try {
    localStorage.setItem(key(lap.trackId), JSON.stringify(lap));
  } catch {
    /* sem espaço: ignora */
  }
}

export function clearGhost(trackId: string): void {
  localStorage.removeItem(key(trackId));
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
