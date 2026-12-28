import * as THREE from 'three';
import type { CarParams } from '../physics/car';

/**
 * Modelo 3D simples de um buggy 1/10. Eixos locais: +X frente, -Z esquerda, +Y cima.
 * A cor da carroçaria é configurável; o fantasma usa materiais translúcidos.
 */
export class CarMesh {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly steerPivots: THREE.Group[] = [];
  private readonly wheels: THREE.Group[] = [];
  private readonly shellMat: THREE.MeshStandardMaterial;
  private readonly materials: THREE.MeshStandardMaterial[] = [];

  constructor(params: CarParams, color: string, ghost = false) {
    const mat = (c: string, rough = 0.6, metal = 0) => {
      const m = new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });
      if (ghost) {
        m.transparent = true;
        m.opacity = 0.35;
        m.depthWrite = false;
      }
      this.materials.push(m);
      return m;
    };
    this.shellMat = mat(color, 0.35);
    const dark = mat('#222', 0.7);
    const alu = mat('#9aa3ad', 0.35, 0.8);
    const tire = mat('#141414', 0.95);
    const rim = mat('#f0f0f0', 0.4);

    const a = params.cgToFront;
    const b = params.cgToRear;
    const t = params.trackWidth / 2;
    const R = params.wheelRadius;
    const ride = R + 0.005;

    this.body.position.y = ride;
    this.root.add(this.body);

    // chassis
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(a + b + 0.06, 0.008, 0.11), alu);
    chassis.position.set((a - b) / 2, -0.012, 0);
    this.body.add(chassis);

    // carroçaria: cabine alongada + nariz
    const cab = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), this.shellMat);
    cab.scale.set(0.15, 0.04, 0.065);
    cab.position.set(-0.01, 0.022, 0);
    this.body.add(cab);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 12), this.shellMat);
    nose.rotation.z = -Math.PI / 2;
    nose.scale.set(1, 1, 0.45);
    nose.position.set(a - 0.02, 0.008, 0);
    this.body.add(nose);
    // janela da cabine
    const win = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8), dark);
    win.scale.set(0.05, 0.022, 0.045);
    win.position.set(0.04, 0.045, 0);
    this.body.add(win);

    // asa traseira
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.004, 0.19), this.shellMat);
    wing.position.set(-b - 0.04, 0.09, 0);
    wing.rotation.z = 0.12;
    this.body.add(wing);
    for (const s of [-1, 1]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.07, 0.004), dark);
      strut.position.set(-b - 0.03, 0.055, s * 0.06);
      this.body.add(strut);
      // amortecedores
      for (const x of [a - 0.02, -b + 0.02]) {
        const shock = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.07), alu);
        shock.position.set(x, 0.02, s * (t - 0.04));
        shock.rotation.x = s * 0.6;
        this.body.add(shock);
      }
      // braços de suspensão
      for (const x of [a, -b]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.006, t - 0.03), dark);
        arm.position.set(x, -0.012, s * (t / 2));
        this.root.add(arm);
        arm.position.y = ride - 0.012;
      }
    }

    // rodas: FL, FR, RL, RR (esquerda = -Z)
    const tireGeo = new THREE.CylinderGeometry(R, R, 0.04, 20);
    tireGeo.rotateX(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(R * 0.55, R * 0.55, 0.042, 10);
    rimGeo.rotateX(Math.PI / 2);
    const treadGeo = new THREE.BoxGeometry(0.008, 0.008, 0.041);
    const positions: [number, number][] = [
      [a, -t],
      [a, t],
      [-b, -t],
      [-b, t],
    ];
    positions.forEach(([x, z], i) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, R, z);
      const wheel = new THREE.Group();
      wheel.add(new THREE.Mesh(tireGeo, tire));
      wheel.add(new THREE.Mesh(rimGeo, rim));
      // pitões, para se ver a roda a rodar
      for (let k = 0; k < 10; k++) {
        const ang = (k / 10) * Math.PI * 2;
        const tr = new THREE.Mesh(treadGeo, tire);
        tr.position.set(Math.cos(ang) * R, Math.sin(ang) * R, 0);
        tr.rotation.z = ang;
        wheel.add(tr);
      }
      pivot.add(wheel);
      this.root.add(pivot);
      this.wheels.push(wheel);
      if (i < 2) this.steerPivots.push(pivot);
    });

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = !ghost;
        o.receiveShadow = !ghost;
      }
    });
  }

  setColor(color: string): void {
    this.shellMat.color.set(color);
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  update(x: number, z: number, yaw: number, steer: number, wheelSpin: number[] | null, accLong = 0, accLat = 0): void {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = yaw;
    for (const p of this.steerPivots) p.rotation.y = steer;
    if (wheelSpin) this.wheels.forEach((w, i) => (w.rotation.z = -wheelSpin[i]));
    // inclinação visual pela transferência de carga (exagerada para se notar)
    const pitch = THREE.MathUtils.clamp(accLong * 0.006, -0.09, 0.09);
    const roll = THREE.MathUtils.clamp(accLat * 0.007, -0.11, 0.11);
    this.body.rotation.set(roll, 0, pitch);
  }

  dispose(): void {
    this.materials.forEach((m) => m.dispose());
  }
}
