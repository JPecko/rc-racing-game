import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { getLoadedGLTF, modelParts, preloadAssets, type ModelPart, type PreloadResult } from './assets';
import { applyLeafTranslucency, leafCacheKey } from './fx/leafTranslucency';
import { FX } from './fx/settings';
import { type EnvPlan, type RockSpot, TREE_MODELS } from './layout';
import { mulberry32 } from './textures';
import { type Terrain, cachedTerrain, groundY } from './terrain';
import { addWindSway } from './wind';

/**
 * Árvores e pedras digitalizadas (Poly Haven, CC0 — ver ASSETS.md), instanciadas.
 *
 * As árvores têm três níveis de detalhe; a cada frame cada árvore vai para o nível
 * certo pela distância à câmara (só se reescrevem as matrizes quando algo muda).
 * Não projetam sombras em tempo real: as sombras estão pintadas no chão (layout.ts).
 * As pedras ficam sempre por fora das barreiras, por isso a física não as conhece.
 */

export const ENV_ASSETS = {
  trees: 'assets/env/trees.glb',
  rocks: 'assets/env/rocks.glb',
} as const;

/** carrega os modelos do ambiente; resolve sempre (o que falhar fica procedimental) */
export function preloadEnvironment(opts: { timeoutMs?: number; onProgress?: (done: number, total: number) => void } = {}): Promise<PreloadResult> {
  return preloadAssets(Object.values(ENV_ASSETS), opts);
}

/** distâncias (m) de troca de nível de detalhe (as do RC; cada disciplina dá as suas em `fx.vegetationLod`) */
const LOD_DIST: readonly number[] = [26, 60];
/** margem para não andar a trocar de nível na fronteira */
const LOD_HYST = 2;

// ---------------------------------------------------------------------------

interface LodLevel {
  meshes: THREE.InstancedMesh[];
  /** matriz final (colocação × nó) por instância e por parte */
  matrices: Float32Array[];
  /** cor por instância e por parte */
  colors: Float32Array[];
}

/** um modelo instanciado com vários níveis de detalhe escolhidos pela distância */
class LodInstances {
  private readonly level: Int8Array;
  private readonly pos: Float32Array;

  constructor(
    private readonly levels: LodLevel[],
    positions: number[],
  ) {
    const n = positions.length / 3;
    this.pos = new Float32Array(positions);
    this.level = new Int8Array(n).fill(-1);
  }

  update(cam: THREE.Vector3, lodDist: readonly number[]): void {
    const n = this.level.length;
    const last = this.levels.length - 1;
    let changed = false;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(this.pos[i * 3] - cam.x, this.pos[i * 3 + 1] - cam.y, this.pos[i * 3 + 2] - cam.z);
      const prev = this.level[i];
      let l = 0;
      while (l < last && d > lodDist[l] + (prev > l ? -LOD_HYST : LOD_HYST)) l++;
      if (l !== prev) {
        this.level[i] = l;
        changed = true;
      }
    }
    if (!changed) return;
    this.levels.forEach((lv, l) => {
      let count = 0;
      for (let i = 0; i < n; i++) {
        if (this.level[i] !== l) continue;
        lv.meshes.forEach((m, p) => {
          (m.instanceMatrix.array as Float32Array).set(lv.matrices[p].subarray(i * 16, i * 16 + 16), count * 16);
          if (m.instanceColor) (m.instanceColor.array as Float32Array).set(lv.colors[p].subarray(i * 3, i * 3 + 3), count * 3);
        });
        count++;
      }
      for (const m of lv.meshes) {
        m.count = count;
        m.visible = count > 0;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
    });
  }
}

const lodRegistry: LodInstances[] = [];

/** esquece as árvores de uma cena antiga (ao trocar de pista) */
export function clearEnvironmentLod(): void {
  lodRegistry.length = 0;
}

/** chamar uma vez por frame, antes de desenhar: escolhe o nível de detalhe das árvores */
export function updateEnvironmentLod(camera: THREE.Camera, lodDist: readonly number[] = LOD_DIST): void {
  for (const r of lodRegistry) r.update(camera.position, lodDist);
}

// ---------------------------------------------------------------------------
// materiais

const patched = new WeakSet<THREE.Material>();

/**
 * Folhagem em cartões: recorte com alfa (alpha-to-coverage com MSAA, sem serrilhado),
 * e a normal não se inverte na face de trás — as normais vêm já curvadas para fora da
 * copa, por isso as duas faces ficam iluminadas como uma copa volumosa (sem cartões
 * pretos). Um pouco de luz "através" das folhas do lado do sol: um emissivo fixo
 * mínimo ou, com `FX.leafTranslucency`, a translucidez a sério (fx/leafTranslucency.ts).
 */
function prepareMaterial(mat: THREE.Material): void {
  if (patched.has(mat)) return;
  patched.add(mat);
  const m = mat as THREE.MeshStandardMaterial;
  if (m.alphaTest > 0) {
    m.alphaToCoverage = true;
    m.side = THREE.DoubleSide;
    m.roughness = 1;
    // os cartões vistos de lado refletiam o céu (Fresnel) e a copa ficava azulada: o
    // especular baixa no shader (um `envMapIntensity` aqui não fazia nada — sem envMap
    // próprio o three.js usa o scene.environmentIntensity)
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''))
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n\treflectedLight.indirectSpecular *= 0.2;\n\treflectedLight.directSpecular *= 0.4;');
      if (!FX.leafTranslucency)
        shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.05;');
      // cartões com buracos: a espessura da copa pesa pouco
      applyLeafTranslucency(shader, 0.45);
    };
    m.customProgramCacheKey = () => leafCacheKey('foliage-card');
  }
  // tronco e copa dobram juntos com o vento; as folhas tremem por cima
  addWindSway(m, m.alphaTest > 0 ? 'leaves' : 'tree');
}

// ---------------------------------------------------------------------------
// árvores

/** árvores digitalizadas, ou null se o modelo não carregou (fica o procedimental) */
export function buildScannedTrees(plan: EnvPlan): THREE.Group | null {
  const terr = cachedTerrain(plan);
  const gltf = getLoadedGLTF(ENV_ASSETS.trees);
  if (!gltf) return null;
  const models = TREE_MODELS.map((m) => lodParts(gltf, m.name));
  if (models.some((l) => l.length === 0)) return null;
  lodRegistry.length = 0;

  const g = new THREE.Group();
  g.name = 'scanned-trees';
  const m4 = new THREE.Matrix4();
  const base = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();

  TREE_MODELS.forEach((model, mi) => {
    const spots = plan.trees.filter((t) => t.model === mi);
    if (spots.length === 0) return;
    const n = spots.length;
    const positions: number[] = [];
    const bases = spots.map((t) => {
      const s = t.s * model.scale;
      // inclinação muito ligeira: nenhuma árvore cresce a prumo perfeito
      e.set((t.tint - 0.5) * 0.06, t.rot, (((t.tint * 7.3) % 1) - 0.5) * 0.06, 'YXZ');
      base.compose(v.set(t.x, -0.06 * s + groundY(terr, t.x, t.z), t.z), q.setFromEuler(e), sc.set(s, s * (0.92 + t.tint * 0.16), s));
      positions.push(t.x, model.crown[1] * s + groundY(terr, t.x, t.z), t.z);
      return base.clone();
    });
    const levels: LodLevel[] = [];
    for (const parts of models[mi]) {
      const meshes: THREE.InstancedMesh[] = [];
      const matrices: Float32Array[] = [];
      const colors: Float32Array[] = [];
      for (const part of parts) {
        prepareMaterial(part.material);
        const mesh = new THREE.InstancedMesh(part.geometry, part.material, n);
        mesh.frustumCulled = false;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.count = 0;
        mesh.visible = false;
        const mats = new Float32Array(n * 16);
        const cols = new Float32Array(n * 3);
        const foliage = (part.material as THREE.MeshStandardMaterial).alphaTest > 0;
        spots.forEach((t, i) => {
          m4.multiplyMatrices(bases[i], part.matrix).toArray(mats, i * 16);
          // folhagem com tons ligeiramente diferentes por árvore; troncos quase neutros
          if (foliage) col.setRGB(1, 1, 1).offsetHSL((t.tint - 0.5) * 0.05, (t.tint - 0.5) * 0.2, (((t.tint * 13.7) % 1) - 0.5) * 0.12);
          else col.setScalar(0.85 + ((t.tint * 5.1) % 1) * 0.3);
          col.toArray(cols, i * 3);
        });
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        meshes.push(mesh);
        matrices.push(mats);
        colors.push(cols);
        g.add(mesh);
      }
      levels.push({ meshes, matrices, colors });
    }
    lodRegistry.push(new LodInstances(levels, positions));
  });
  // primeira escolha de níveis (a câmara ainda não existe: centro da pista)
  const c = new THREE.Vector3(plan.cx, 2, plan.cz);
  for (const r of lodRegistry) r.update(c, LOD_DIST);
  return g;
}

/** partes de cada nível de detalhe disponível (nome_lod0, nome_lod1, ...) */
function lodParts(gltf: GLTF, name: string): ModelPart[][] {
  const out: ModelPart[][] = [];
  for (let l = 0; l < 4; l++) {
    const parts = modelParts(gltf, `${name}_lod${l}`);
    if (!parts) break;
    out.push(parts);
  }
  return out;
}

// ---------------------------------------------------------------------------
// pedras

/** pedras grandes (penedos) e pequenas (bermas), com os nomes do rocks.glb */
const BOULDERS = ['boulder', 'moss_a', 'moss_c', 'moss_e', 'moss_f'];
const SMALL = ['rock_07', 'moss_b', 'moss_d', 'moss_f', 'moss_e'];

export function buildRocks(plan: EnvPlan): THREE.Object3D {
  const gltf = getLoadedGLTF(ENV_ASSETS.rocks);
  return (gltf && buildScannedRocks(plan, gltf)) ?? buildProceduralRocks(plan.rocks, cachedTerrain(plan));
}

/** abaixo deste tamanho (m) as pedras usam a malha leve (_lod1): vêem-se sempre pequenas */
const SMALL_ROCK = 0.45;

function buildScannedRocks(plan: EnvPlan, gltf: GLTF): THREE.Group | null {
  const terr = cachedTerrain(plan);
  const names = [...new Set([...BOULDERS, ...SMALL])];
  const models = new Map<string, { lods: ModelPart[][]; size: number; height: number }>();
  for (const name of names) {
    const lods = [modelParts(gltf, `${name}_lod0`), modelParts(gltf, `${name}_lod1`)];
    if (!lods[0]) return null;
    // tamanho do modelo (com a matriz do nó, por causa da quantização)
    const box = new THREE.Box3();
    for (const p of lods[0]) {
      p.geometry.computeBoundingBox();
      box.union(p.geometry.boundingBox!.clone().applyMatrix4(p.matrix));
    }
    models.set(name, { lods: [lods[0], lods[1] ?? lods[0]], size: Math.max(box.max.x - box.min.x, box.max.z - box.min.z), height: box.max.y - box.min.y });
  }
  const groups = new Map<string, { name: string; lod: number; spots: RockSpot[] }>();
  for (const r of plan.rocks) {
    const list = r.boulder ? BOULDERS : SMALL;
    const name = list[r.variant % list.length];
    const lod = r.size < SMALL_ROCK ? 1 : 0;
    const key = `${name}:${lod}`;
    if (!groups.has(key)) groups.set(key, { name, lod, spots: [] });
    groups.get(key)!.spots.push(r);
  }
  const g = new THREE.Group();
  g.name = 'scanned-rocks';
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  for (const { name, lod, spots } of groups.values()) {
    const model = models.get(name)!;
    for (const part of model.lods[lod]) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, spots.length);
      spots.forEach((r, i) => {
        const s = r.size / model.size;
        const rnd = mulberry32(r.variant + 1);
        e.set((rnd() - 0.5) * 0.16, r.rot, (rnd() - 0.5) * 0.16, 'YXZ');
        // enterrada ~22% da altura: assenta no chão sem a base à vista
        m4.compose(v.set(r.x, -0.22 * model.height * s + groundY(terr, r.x, r.z), r.z), q.setFromEuler(e), sc.set(s, s * (0.85 + rnd() * 0.3), s));
        m4.multiply(part.matrix);
        mesh.setMatrixAt(i, m4);
        mesh.setColorAt(i, col.setScalar(0.85 + rnd() * 0.25));
      });
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      g.add(mesh);
    }
  }
  return g;
}

/** recurso sem ficheiros: pedras de icosaedro deformado, nos mesmos sítios */
function buildProceduralRocks(rocks: RockSpot[], terr: Terrain | null): THREE.Object3D {
  if (rocks.length === 0) return new THREE.Group();
  const geo = new THREE.IcosahedronGeometry(0.5, 1);
  const p = geo.attributes.position;
  const rnd = mulberry32(9);
  const seen = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let k = seen.get(key);
    if (k === undefined) seen.set(key, (k = 0.8 + rnd() * 0.35));
    p.setXYZ(i, p.getX(i) * k, Math.max(-0.1, p.getY(i)) * k, p.getZ(i) * k);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#857a6c', roughness: 0.9, flatShading: true }), rocks.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  rocks.forEach((r, i) => {
    m4.compose(v.set(r.x, groundY(terr, r.x, r.z), r.z), q.setFromAxisAngle(up, r.rot), sc.set(r.size, r.size * 0.6, r.size * 0.8));
    mesh.setMatrixAt(i, m4);
    mesh.setColorAt(i, col.setScalar(0.8 + ((r.variant * 0.37) % 0.4)));
  });
  mesh.receiveShadow = true;
  return mesh;
}
