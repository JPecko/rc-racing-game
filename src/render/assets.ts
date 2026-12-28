import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/**
 * Carregamento partilhado de modelos glTF/GLB (ambiente, carros, ...).
 *
 * - URLs relativos a `import.meta.env.BASE_URL` (o jogo corre num subcaminho do
 *   GitHub Pages): passa-se só o caminho dentro de public/, ex. 'assets/env/trees.glb'.
 * - Descompressão meshopt (EXT_meshopt_compression) com o descodificador incluído no
 *   próprio bundle (sem CDN). Texturas em WebP (EXT_texture_webp, nativo no GLTFLoader).
 * - Cache por caminho: pedir o mesmo ficheiro duas vezes devolve a mesma promessa.
 * - Falhas nunca rebentam o jogo: `preloadAssets` resolve sempre (com a lista do que
 *   falhou) e `getLoadedGLTF` devolve null — quem usa cai no modelo procedimental.
 */

let loader: GLTFLoader | null = null;
const promises = new Map<string, Promise<GLTF>>();
const loaded = new Map<string, GLTF>();

function gltfLoader(): GLTFLoader {
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader;
}

/** caminho dentro de public/ → URL servido (respeita o `base` do Vite) */
export function assetUrl(path: string): string {
  return import.meta.env.BASE_URL + path.replace(/^\/+/, '');
}

/** carrega (uma só vez) um glTF/GLB; rejeita se falhar */
export function loadGLTF(path: string): Promise<GLTF> {
  let p = promises.get(path);
  if (!p) {
    p = gltfLoader()
      .loadAsync(assetUrl(path))
      .then((gltf) => {
        gltf.scene.updateMatrixWorld(true);
        loaded.set(path, gltf);
        return gltf;
      });
    // uma falha não fica em cache: permite tentar de novo mais tarde
    p.catch(() => promises.delete(path));
    promises.set(path, p);
  }
  return p;
}

/** modelo já carregado (ou null se ainda não chegou / falhou) */
export function getLoadedGLTF(path: string): GLTF | null {
  return loaded.get(path) ?? null;
}

export interface PreloadResult {
  loaded: string[];
  failed: string[];
}

/**
 * Carrega vários ficheiros em paralelo. Resolve sempre: no fim, ou ao fim de
 * `timeoutMs` (o que faltar conta como falhado e não será usado nesta sessão).
 */
export async function preloadAssets(paths: string[], opts: { timeoutMs?: number; onProgress?: (done: number, total: number) => void } = {}): Promise<PreloadResult> {
  const result: PreloadResult = { loaded: [], failed: [] };
  let done = 0;
  const each = paths.map((path) =>
    loadGLTF(path).then(
      () => {
        result.loaded.push(path);
        opts.onProgress?.(++done, paths.length);
      },
      (err) => {
        console.warn(`Não foi possível carregar ${path}: o jogo usa os modelos procedimentais.`, err);
        result.failed.push(path);
        opts.onProgress?.(++done, paths.length);
      },
    ),
  );
  const all = Promise.all(each);
  if (opts.timeoutMs == null) {
    await all;
    return result;
  }
  let timer = 0;
  const timeout = new Promise<void>((res) => (timer = window.setTimeout(res, opts.timeoutMs)));
  await Promise.race([all, timeout]);
  clearTimeout(timer);
  for (const p of paths) {
    if (!result.loaded.includes(p) && !result.failed.includes(p)) {
      console.warn(`${p} demorou demasiado: o jogo arranca com os modelos procedimentais.`);
      result.failed.push(p);
      // se acabar de carregar mais tarde, não deve trocar a cena a meio
      loaded.delete(p);
      promises.get(p)?.then(
        () => loaded.delete(p),
        () => {},
      );
    }
  }
  return { loaded: [...result.loaded], failed: [...result.failed] };
}

/** uma malha (primitiva) de um modelo, com a transformação acumulada dentro do glTF */
export interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** transformação do nó (inclui a desquantização do meshopt/KHR_mesh_quantization) */
  matrix: THREE.Matrix4;
}

/**
 * Partes (malha + material + matriz) do nó `name` do modelo, prontas para instanciar.
 * Devolve null se o nó não existir.
 */
export function modelParts(gltf: GLTF, name: string): ModelPart[] | null {
  const node = gltf.scene.getObjectByName(name);
  if (!node) return null;
  const parts: ModelPart[] = [];
  node.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    parts.push({ geometry: mesh.geometry, material: mesh.material as THREE.Material, matrix: mesh.matrixWorld.clone() });
  });
  return parts.length ? parts : null;
}
