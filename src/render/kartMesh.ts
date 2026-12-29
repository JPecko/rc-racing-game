import * as THREE from 'three';
import type { KartParams } from '../physics/kart';

/**
 * Kart provisório (fase 2 do docs/plano-kart.md): só para conduzir e afinar a
 * física — chassis, pontões, rodas, banco e piloto em caixas e cilindros. A
 * malha a sério (tubos, carenagem, número, piloto com fato) é a fase 4.
 *
 * Mesma interface que `CarMesh`. Referencial local: +x = frente, −z = esquerda
 * (o `y` da física, para a esquerda, é −z aqui).
 */
export class KartMesh {
  readonly root = new THREE.Group();
  private readonly paint: THREE.MeshStandardMaterial;
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly wheels: THREE.Object3D[] = [];
  private readonly spinners: THREE.Object3D[] = [];
  private readonly steering: THREE.Object3D;
  private readonly driver: THREE.Group;
  private readonly body = new THREE.Group();
  private readonly reflective: THREE.MeshStandardMaterial[] = [];

  constructor(p: KartParams, color: string, ghost = false) {
    const mat = (c: string, rough: number, metal = 0) => {
      const m = new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });
      if (ghost) {
        m.transparent = true;
        m.opacity = 0.35;
        m.depthWrite = false;
      }
      this.materials.push(m);
      return m;
    };
    const box = (w: number, h: number, d: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      this.geometries.push(g);
      return g;
    };
    this.paint = mat(color, 0.35, 0.1);
    const frame = mat('#9aa0a6', 0.35, 0.9);
    const black = mat('#18191b', 0.7);
    const tyre = mat('#141414', 0.9);
    const rim = mat('#c9ccd1', 0.35, 0.8);
    const suit = mat('#2a2f36', 0.8);
    this.reflective.push(this.paint, frame, rim);

    const add = (parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };
    this.root.add(this.body);
    const L = p.cgToFront + p.cgToRear;
    const xf = p.cgToFront;
    const xr = -p.cgToRear;
    // chassis: placa de chão e tubos laterais
    add(this.body, box(L + 0.25, 0.03, 0.62), frame, (xf + xr) / 2, 0.05, 0);
    for (const s of [-1, 1]) add(this.body, box(L + 0.1, 0.035, 0.035), frame, (xf + xr) / 2, 0.06, s * 0.36);
    // eixo traseiro
    const axle = new THREE.CylinderGeometry(0.025, 0.025, p.trackRear, 10).rotateX(Math.PI / 2);
    this.geometries.push(axle);
    add(this.body, axle, frame, xr, p.wheelRadiusRear, 0);
    // carenagem: frente (nariz), pontões, para-choques de trás
    add(this.body, box(0.42, 0.16, 1.0), this.paint, xf + 0.32, 0.14, 0);
    for (const s of [-1, 1]) add(this.body, box(0.62, 0.14, 0.22), this.paint, (xf + xr) / 2 - 0.02, 0.12, s * 0.58);
    add(this.body, box(0.12, 0.12, p.trackRear + 0.15), black, xr - 0.32, 0.14, 0);
    // painel frontal com número
    add(this.body, box(0.05, 0.22, 0.32), mat('#f2f2f2', 0.5), xf + 0.05, 0.3, 0);
    // banco, motor (à direita) e escape
    add(this.body, box(0.36, 0.32, 0.38), black, xr + 0.25, 0.24, 0);
    add(this.body, box(0.3, 0.28, 0.22), mat('#3a3d42', 0.4, 0.6), xr + 0.12, 0.26, 0.42);
    // piloto: pernas, tronco, braços e capacete (cor do jogador)
    this.driver = new THREE.Group();
    this.driver.position.set(xr + 0.25, 0.22, 0);
    this.body.add(this.driver);
    add(this.driver, box(0.75, 0.16, 0.32), suit, 0.45, 0.06, 0);
    add(this.driver, box(0.26, 0.5, 0.4), suit, -0.02, 0.38, 0);
    for (const s of [-1, 1]) add(this.driver, box(0.42, 0.08, 0.09), suit, 0.2, 0.46, s * 0.2);
    const helmetG = new THREE.SphereGeometry(0.15, 18, 12);
    this.geometries.push(helmetG);
    add(this.driver, helmetG, this.paint, 0.02, 0.8, 0);
    add(this.driver, box(0.05, 0.07, 0.2), black, 0.15, 0.81, 0);
    // volante
    this.steering = new THREE.Group();
    this.steering.position.set(xf - 0.12, 0.48, 0);
    this.steering.rotation.z = -1.0;
    this.body.add(this.steering);
    const ring = new THREE.TorusGeometry(0.15, 0.015, 8, 20).rotateY(Math.PI / 2);
    this.geometries.push(ring);
    add(this.steering, ring, black, 0, 0, 0);

    // rodas: FL, FR, RL, RR
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const r = front ? p.wheelRadiusFront : p.wheelRadiusRear;
      const w = front ? 0.13 : 0.2;
      const pivot = new THREE.Group();
      const x = front ? xf : xr;
      const y = (i % 2 === 0 ? 1 : -1) * (front ? p.trackFront : p.trackRear) / 2;
      pivot.position.set(x, r, -y);
      const spinner = new THREE.Group();
      pivot.add(spinner);
      const tg = new THREE.CylinderGeometry(r, r, w, 20).rotateX(Math.PI / 2);
      const rg = new THREE.CylinderGeometry(r * 0.62, r * 0.62, w + 0.004, 12).rotateX(Math.PI / 2);
      this.geometries.push(tg, rg);
      add(spinner, tg, tyre, 0, 0, 0);
      add(spinner, rg, rim, 0, 0, 0);
      // marca na jante para se ver a roda a rodar
      add(spinner, box(r * 1.1, 0.02, w + 0.01), black, 0, 0, 0);
      this.root.add(pivot);
      this.wheels.push(pivot);
      this.spinners.push(spinner);
    }
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = !ghost;
        o.receiveShadow = !ghost;
      }
    });
  }

  setColor(color: string): void {
    this.paint.color.set(color);
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  setEnvMap(texture: THREE.Texture | null, intensity = 1): void {
    for (const m of this.reflective) {
      const toggled = (texture === null) !== (m.envMap === null);
      m.envMap = texture;
      m.envMapIntensity = intensity;
      if (toggled) m.needsUpdate = true;
    }
  }

  update(x: number, z: number, yaw: number, steer: number, wheelSpin: number[] | null, bodyPitch = 0, bodyRoll = 0): void {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = yaw;
    for (let i = 0; i < 2; i++) this.wheels[i].rotation.y = steer;
    if (wheelSpin) for (let i = 0; i < 4; i++) this.spinners[i].rotation.z = -wheelSpin[i];
    // o volante roda ~3× o ângulo das rodas; o piloto inclina-se para dentro da curva
    this.steering.rotation.x = steer * 3;
    this.driver.rotation.x = -bodyRoll * 3;
    this.body.rotation.z = -bodyPitch;
  }

  dispose(): void {
    this.materials.forEach((m) => m.dispose());
    this.geometries.forEach((g) => g.dispose());
  }
}
