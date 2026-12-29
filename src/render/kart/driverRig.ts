import * as THREE from 'three';
import { headLean } from '../cameraRig';
import { createPartsMaterial } from '../car/materials';
import { FOREARM, HIP_PIVOT, UPPER_ARM, buildDriver } from './driver';
import type { DriverFrame, DriverRig, DriverRigOptions, KartAnchors } from './rig';

/** o tronco do piloto inclina-se para fora com a força lateral e para a frente a travar (× atitude) */
const TORSO_ROLL = 1.2;
const TORSO_PITCH = 3;
/** a cabeça roda esta fração do ângulo das rodas */
const HEAD_YAW = 0.5;

/**
 * Piloto simples (fase 4): pernas fixas, tronco e cabeça pelas acelerações,
 * braços por cinemática inversa de dois segmentos até ao aro do volante.
 */
export class SimpleDriverRig implements DriverRig {
  readonly root = new THREE.Group();
  headYaw = 0;
  headRoll = 0;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly torso = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly arms: { upper: THREE.Mesh; fore: THREE.Mesh; shoulder: THREE.Vector3; grip: THREE.Vector3; pole: THREE.Vector3 }[] = [];

  constructor(o: DriverRigOptions) {
    const drv = buildDriver(o.anchors.helmetCentre);
    this.geometries.push(drv.legs, drv.torso, drv.helmet, drv.helmetDetails, drv.upperArm, drv.forearm);
    const parts = o.keep(createPartsMaterial(), { reflective: true });
    const suit = o.keep(new THREE.MeshStandardMaterial({ color: o.color, vertexColors: true, roughness: 0.85 }), { colored: true });
    const helmet = o.keep(
      o.ghost
        ? new THREE.MeshStandardMaterial({ color: o.color, vertexColors: true, roughness: 0.3 })
        : new THREE.MeshPhysicalMaterial({ color: o.color, vertexColors: true, roughness: 0.32, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.04 }),
      { reflective: true, colored: true },
    );
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D) => {
      const x = new THREE.Mesh(g, m);
      parent.add(x);
      return x;
    };
    mesh(drv.legs, suit, this.root);
    this.torso.position.copy(HIP_PIVOT);
    this.root.add(this.torso);
    mesh(drv.torso, suit, this.torso);
    this.head.position.copy(drv.neck);
    this.head.rotation.order = 'YXZ';
    this.root.add(this.head);
    mesh(drv.helmet, helmet, this.head);
    mesh(drv.helmetDetails, parts, this.head);
    for (const k of [0, 1]) {
      const s = k === 0 ? -1 : 1;
      const upper = mesh(drv.upperArm, suit, this.root);
      const fore = mesh(drv.forearm, suit, this.root);
      this.arms.push({ upper, fore, shoulder: drv.shoulders[k], grip: o.anchors.grips[k], pole: new THREE.Vector3(-0.25, -0.55, s).normalize() });
    }
  }

  setOnboard(on: boolean): void {
    this.head.visible = !on;
  }

  update(f: DriverFrame, a: KartAnchors): void {
    this.torso.rotation.set(f.bodyRoll * TORSO_ROLL, 0, -f.bodyPitch * TORSO_PITCH);
    this.headYaw = f.steer * HEAD_YAW;
    this.headRoll = headLean(f.bodyRoll);
    this.head.rotation.set(this.headRoll, this.headYaw, 0);
    this.updateArms(f.steeringAngle, a);
  }

  private readonly mB = new THREE.Matrix4();
  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vC = new THREE.Vector3();
  private readonly vD = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();

  /** braços: ombro (no tronco) → mão (no aro do volante), com o cotovelo para fora e para baixo */
  private updateArms(angle: number, a: KartAnchors): void {
    this.torso.updateMatrix();
    const wheel = this.mB.makeRotationX(angle).premultiply(a.steeringBasis);
    for (const arm of this.arms) {
      const S = this.vA.copy(arm.shoulder).applyMatrix4(this.torso.matrix);
      const H = this.vB.copy(arm.grip).applyMatrix4(wheel).add(a.steeringHub);
      const d = this.vC.subVectors(H, S);
      let len = d.length();
      d.divideScalar(len);
      len = Math.min(len, UPPER_ARM + FOREARM - 1e-3);
      const along = (UPPER_ARM * UPPER_ARM - FOREARM * FOREARM + len * len) / (2 * len);
      const up = Math.sqrt(Math.max(0, UPPER_ARM * UPPER_ARM - along * along));
      const pole = this.vD.copy(arm.pole).addScaledVector(d, -arm.pole.dot(d)).normalize();
      const E = pole.multiplyScalar(up).addScaledVector(d, along).add(S);
      place(arm.upper, S, E, this.q);
      place(arm.fore, E, H, this.q);
    }
  }

  dispose(): void {
    this.geometries.forEach((g) => g.dispose());
  }
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();

/** põe um segmento (modelado ao longo de +Y a partir da origem) de `a` para `b` */
function place(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, q: THREE.Quaternion): void {
  m.position.copy(a);
  q.setFromUnitVectors(Y_AXIS, _dir.subVectors(b, a).normalize());
  m.quaternion.copy(q);
}
