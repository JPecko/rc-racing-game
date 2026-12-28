import * as THREE from 'three';
import type { Car } from '../physics/car';
import type { Track } from '../track/track';

export type CameraMode = 'chase' | 'stand' | 'top';
export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Perseguição',
  stand: 'Palanque',
  top: 'Vista de cima',
};
const ORDER: CameraMode[] = ['chase', 'stand', 'top'];

/**
 * Câmaras:
 *  - chase: atrás e acima do carro, suavizada
 *  - stand: fixa no palanque dos pilotos, como num RC real (só roda e faz zoom)
 *  - top:   vista de cima, norte fixo, segue o carro
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly track: Track;
  private snap = true;

  constructor(track: Track, aspect: number) {
    this.track = track;
    this.camera = new THREE.PerspectiveCamera(55, aspect, 0.05, 500);
  }

  cycle(): CameraMode {
    this.mode = ORDER[(ORDER.indexOf(this.mode) + 1) % ORDER.length];
    this.snap = true;
    return this.mode;
  }

  cut(): void {
    this.snap = true;
  }

  update(dt: number, car: Car): void {
    const cam = this.camera;
    const fx = Math.cos(car.yaw);
    const fz = -Math.sin(car.yaw);
    const k = this.snap ? 1 : 1 - Math.exp(-dt * 6);

    if (this.mode === 'chase') {
      // rígida: sempre à mesma distância e altura, alinhada com a frente do carro
      this.pos.set(car.x - fx * 2.6, 1.55, car.z - fz * 2.6);
      this.look.set(car.x + fx * 1.2, 0.1, car.z + fz * 1.2);
      cam.fov = 58;
    } else if (this.mode === 'stand') {
      const [sx, sz] = this.track.def.driverStand ?? [0, -10];
      this.pos.set(sx, 3.65, sz);
      this.tmp.set(car.x, 0.05, car.z);
      this.look.lerp(this.tmp, 1 - Math.exp(-dt * 12) || 1);
      if (this.snap) this.look.copy(this.tmp);
      // zoom em função da distância, como quem segue o carro com os olhos
      const d = this.pos.distanceTo(this.look);
      cam.fov = THREE.MathUtils.clamp(900 / (d + 8), 18, 55);
    } else {
      this.tmp.set(car.x + car.vx * 0.25, 16, car.z + car.vz * 0.25 + 4);
      this.pos.lerp(this.tmp, k);
      this.tmp.set(car.x + car.vx * 0.25, 0, car.z + car.vz * 0.25);
      this.look.lerp(this.tmp, k);
      cam.fov = 50;
    }
    this.snap = false;
    cam.position.copy(this.pos);
    cam.lookAt(this.look);
    cam.updateProjectionMatrix();
  }
}
