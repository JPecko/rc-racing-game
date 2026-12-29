import * as THREE from 'three';
import type { CarParams } from '../physics/car';
import { buildBuggy } from './car/buggy';
import { shellDecals } from './car/decals';
import {
  createCarbonMaterial,
  createGhostPaint,
  createPaintMaterial,
  createPartsMaterial,
  createRubberMaterial,
  ghostify,
} from './car/materials';

/**
 * Buggy 1/10 4WD detalhado (modelo procedimental em src/render/car/). Eixos locais:
 * +X frente, -Z esquerda, +Y cima; a origem está no chão por baixo do CG.
 *
 * Chamadas de desenho do carro do jogador (7): pintura (lexan com verniz e flocos
 * metálicos), fibra de carbono, peças suspensas (cor/PBR por vértice), peças não
 * suspensas, pneus, jantes e mangas — as três últimas instanciadas (4 rodas).
 * A carroçaria rola/arfa com as acelerações; as rodas da frente viram com `steer`
 * e todas giram com `wheelSpin`. O fantasma usa os mesmos modelos com materiais
 * translúcidos simples (sem flocos nem sombras).
 */
export class CarMesh {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly paintMat: THREE.MeshStandardMaterial;
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  /** materiais que recebem o mapa de reflexos dinâmico */
  private readonly reflective: THREE.MeshStandardMaterial[] = [];
  private envMap: THREE.Texture | null = null;

  // rodas instanciadas: FL, FR, RL, RR (esquerda = -Z)
  private readonly tyres: THREE.InstancedMesh;
  private readonly rims: THREE.InstancedMesh;
  private readonly uprights: THREE.InstancedMesh;
  private readonly wheelPos: THREE.Vector3[];
  private readonly wheelScaleZ: number[];
  private readonly steer = [0, 0, 0, 0];
  private readonly spin = [0, 0, 0, 0];
  private readonly bodyBaseY: number;

  constructor(params: CarParams, color: string, ghost = false, number = '7') {
    // marca para os efeitos de ecrã (desfocagem: os fantasmas têm movimento próprio)
    this.root.userData.carGhost = ghost;
    const geo = buildBuggy(params);
    this.geometries.push(geo.paint, geo.carbon, geo.sprung, geo.unsprung, geo.tyre, geo.rim, geo.upright);

    const keep = <M extends THREE.Material>(m: M, reflective = false): M => {
      if (ghost) ghostify(m);
      this.materials.push(m);
      if (reflective && m instanceof THREE.MeshStandardMaterial) this.reflective.push(m);
      return m;
    };
    this.paintMat = keep(ghost ? createGhostPaint(color) : createPaintMaterial({ color, decals: shellDecals(number) }), true);
    const carbon = keep(ghost ? new THREE.MeshStandardMaterial({ color: '#2a2c30', roughness: 0.4 }) : createCarbonMaterial(), true);
    const parts = keep(createPartsMaterial(), true);
    const rubber = keep(createRubberMaterial());

    this.bodyBaseY = geo.bodyY;
    this.body.position.y = geo.bodyY;
    this.root.add(this.body);
    this.body.add(new THREE.Mesh(geo.paint, this.paintMat), new THREE.Mesh(geo.carbon, carbon), new THREE.Mesh(geo.sprung, parts));
    this.root.add(new THREE.Mesh(geo.unsprung, parts));

    const a = params.cgToFront;
    const b = params.cgToRear;
    const t = params.trackWidth / 2;
    const R = params.wheelRadius;
    this.wheelPos = [
      new THREE.Vector3(a, R, -t),
      new THREE.Vector3(a, R, t),
      new THREE.Vector3(-b, R, -t),
      new THREE.Vector3(-b, R, t),
    ];
    // pneus da frente mais estreitos (36 mm) que os de trás (44 mm)
    this.wheelScaleZ = [0.036, 0.036, 0.044, 0.044].map((w) => w / geo.tyreWidth);
    const inst = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const im = new THREE.InstancedMesh(g, m, 4);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false; // as instâncias mexem-se; o carro é pequeno
      this.root.add(im);
      return im;
    };
    this.tyres = inst(geo.tyre, rubber);
    this.rims = inst(geo.rim, parts);
    this.uprights = inst(geo.upright, parts);
    this.updateWheels();

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = !ghost;
        o.receiveShadow = !ghost;
      }
    });
  }

  setColor(color: string): void {
    this.paintMat.color.set(color);
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  /**
   * Mapa de reflexos para a pintura, carbono, metais e jantes (ex.: cube camera
   * que acompanha o carro). `null` volta ao `scene.environment` (com a
   * `scene.environmentIntensity`). Barato: só troca a referência e a intensidade;
   * `needsUpdate` apenas quando passa de nulo para textura ou vice-versa.
   */
  setEnvMap(texture: THREE.Texture | null, intensity = 1): void {
    const toggled = (texture === null) !== (this.envMap === null);
    this.envMap = texture;
    for (const m of this.reflective) {
      if (m.envMap !== texture) m.envMap = texture;
      m.envMapIntensity = intensity;
      if (toggled) m.needsUpdate = true;
    }
  }

  update(x: number, z: number, yaw: number, steer: number, wheelSpin: number[] | null, bodyPitch = 0, bodyRoll = 0, bodyHeave = 0): void {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = yaw;
    this.steer[0] = this.steer[1] = steer;
    if (wheelSpin) for (let i = 0; i < 4; i++) this.spin[i] = wheelSpin[i];
    this.updateWheels();
    // atitude da carroçaria sobre a suspensão (vem da física: Car.bodyPitch/Roll/Heave)
    this.body.rotation.set(bodyRoll, 0, -bodyPitch);
    this.body.position.y = this.bodyBaseY + bodyHeave;
  }

  private readonly mA = new THREE.Matrix4();
  private readonly mB = new THREE.Matrix4();
  private readonly mFlip = new THREE.Matrix4().makeRotationY(Math.PI);

  /** matrizes das rodas: posição · direção · rotação (só pneu/jante) · lado · largura */
  private updateWheels(): void {
    for (let i = 0; i < 4; i++) {
      const p = this.wheelPos[i];
      const right = p.z > 0;
      // manga: posição · direção · lado
      this.mA.makeRotationY(this.steer[i]).setPosition(p);
      if (right) this.mA.multiply(this.mFlip);
      this.uprights.setMatrixAt(i, this.mA);
      // pneu e jante: posição · direção · rotação no eixo · lado · largura
      this.mA.makeRotationY(this.steer[i]).setPosition(p);
      this.mA.multiply(this.mB.makeRotationZ(-this.spin[i]));
      if (right) this.mA.multiply(this.mFlip);
      this.mA.multiply(this.mB.makeScale(1, 1, this.wheelScaleZ[i]));
      this.tyres.setMatrixAt(i, this.mA);
      this.rims.setMatrixAt(i, this.mA);
    }
    this.uprights.instanceMatrix.needsUpdate = true;
    this.tyres.instanceMatrix.needsUpdate = true;
    this.rims.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.materials.forEach((m) => {
      if (m instanceof THREE.MeshStandardMaterial) m.map?.dispose();
      m.dispose();
    });
    this.geometries.forEach((g) => g.dispose());
    this.tyres.dispose();
    this.rims.dispose();
    this.uprights.dispose();
  }
}
