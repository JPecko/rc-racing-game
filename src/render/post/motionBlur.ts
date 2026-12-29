import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import type { PostContext, PostEffect, PostFrame } from './types';
import { GATHER_FRAG, OBJECT_FRAG, OBJECT_VERT, QUAD_VERT, VELOCITY_FRAG } from './motionBlurShaders';

/**
 * Obturador equivalente (s): o rasto é o caminho percorrido no ecrã durante
 * este tempo, seja qual for o frame rate. 1/100 s dá rasto discreto a meia
 * velocidade e riscos bem visíveis nas barreiras perto do carro em ponta.
 */
const SHUTTER = 1 / 100;
/** rasto máximo, em fração da altura do ecrã (~32 px a 1080p) */
const MAX_BLUR = 0.03;
/** corte de câmara (carro reposto, troca de vista): mais do que isto num frame não é movimento */
const CUT_DISTANCE = 4;
const CUT_COS = Math.cos(THREE.MathUtils.degToRad(40));
/** um fantasma que salta mais do que isto num frame (volta nova, reposto) não deixa rasto */
const GHOST_CUT = 2;

interface GhostState {
  /** matriz do mundo da raiz no frame anterior */
  prev: THREE.Matrix4;
  /** frame em que foi visto pela última vez (se falhou um, não há anterior válido) */
  frame: number;
  meshes: THREE.Mesh[];
}

/**
 * Desfocagem de movimento por objeto: o que passa depressa no ecrã arrasta-se,
 * o carro do jogador fica nítido.
 *
 * Três passos por frame, todos baratos:
 *  1. buffer de velocidade (resolução cheia): reprojeção da profundidade da
 *     cena com as matrizes do frame anterior — o cenário fixo risca-se com o
 *     movimento da câmara de perseguição;
 *  2. por cima, os carros (malhas pequenas, ~7 chamadas cada, material único):
 *     o jogador marca-se com velocidade nula (máscara) e os fantasmas com o
 *     próprio movimento (transformação da raiz no frame anterior);
 *  3. recolha de 10 amostras ao longo da velocidade, com regras de
 *     profundidade para a frente não ser invadida pelo fundo nem o carro
 *     deixar halo.
 * Com a câmara parada (e sem fantasmas) o passe desliga-se e não custa nada;
 * num corte de câmara salta um frame.
 */
class MotionBlurPass extends Pass {
  private readonly velTarget: THREE.WebGLRenderTarget;
  private readonly velMat: THREE.ShaderMaterial;
  private readonly gatherMat: THREE.ShaderMaterial;
  private readonly velQuad: FullScreenQuad;
  private readonly gatherQuad: FullScreenQuad;
  /** material do jogador e um por fantasma (uniformes próprios) */
  private readonly objMats: THREE.ShaderMaterial[] = [];
  private playerMeshes: THREE.Mesh[];
  /** malha do veículo do jogador de que `playerMeshes` são as peças (muda com a disciplina: buggy ↔ kart) */
  private playerRoot: THREE.Object3D | undefined;
  private readonly ghosts = new WeakMap<THREE.Object3D, GhostState>();
  /** fantasmas visíveis neste frame e a sua matriz "anterior ← atual" */
  private readonly live: { root: THREE.Object3D; state: GhostState; prevFromCur: THREE.Matrix4 }[] = [];
  private readonly saved: THREE.Material[] = [];
  private readonly ghostPool: THREE.Matrix4[] = [];

  private readonly curVP = new THREE.Matrix4();
  private readonly prevVP = new THREE.Matrix4();
  private readonly invVP = new THREE.Matrix4();
  private readonly prevPos = new THREE.Vector3();
  private readonly prevDir = new THREE.Vector3();
  private readonly pos = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly tmp = new THREE.Matrix4();
  private hasPrev = false;
  private frame = 0;
  private readonly clearColor = new THREE.Color();

  constructor(private readonly ctx: PostContext) {
    super();
    this.needsSwap = true;
    const size = ctx.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.velTarget = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
    });
    const cam = ctx.camera;
    this.velMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: VELOCITY_FRAG,
      uniforms: {
        tDepth: { value: ctx.depthTexture },
        reproj: { value: new THREE.Matrix4() },
        cameraNear: { value: cam.near },
        cameraFar: { value: cam.far },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.gatherMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: GATHER_FRAG,
      uniforms: {
        tColor: { value: null },
        tVel: { value: this.velTarget.texture },
        size: { value: new THREE.Vector2(size.x, size.y) },
        scale: { value: 1 },
        maxLen: { value: size.y * MAX_BLUR },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.velQuad = new FullScreenQuad(this.velMat);
    this.gatherQuad = new FullScreenQuad(this.gatherMat);
    this.playerMeshes = meshesOf(ctx.playerCar);
    this.playerRoot = ctx.playerCar.children[0];
  }

  /** material de carro n (0 = jogador); criados à medida, partilham o programa */
  private objMat(n: number): THREE.ShaderMaterial {
    let m = this.objMats[n];
    if (!m) {
      m = new THREE.ShaderMaterial({
        vertexShader: OBJECT_VERT,
        fragmentShader: OBJECT_FRAG,
        uniforms: {
          tDepth: { value: this.ctx.depthTexture },
          resolution: { value: new THREE.Vector2(this.velTarget.width, this.velTarget.height) },
          cameraNear: { value: this.ctx.camera.near },
          cameraFar: { value: this.ctx.camera.far },
          prevViewProj: { value: this.prevVP },
          prevFromCur: { value: new THREE.Matrix4() },
          kind: { value: n === 0 ? 1 : 0.5 },
        },
        side: THREE.DoubleSide,
      });
      this.objMats[n] = m;
    }
    return m;
  }

  setSize(width: number, height: number): void {
    this.velTarget.setSize(width, height);
    this.gatherMat.uniforms.size.value.set(width, height);
    this.gatherMat.uniforms.maxLen.value = height * MAX_BLUR;
    for (const m of this.objMats) m.uniforms.resolution.value.set(width, height);
  }

  /** antes do frame: matrizes da câmara, fantasmas, e se vale a pena desfocar */
  update(frame: PostFrame): void {
    this.frame++;
    const cam = this.ctx.camera;
    // a posição já é a deste frame; a matriz do mundo só se atualiza no render
    cam.updateMatrixWorld();
    this.pos.setFromMatrixPosition(cam.matrixWorld);
    cam.getWorldDirection(this.dir);
    this.prevVP.copy(this.curVP);
    this.curVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

    const moved = this.pos.distanceTo(this.prevPos);
    const turned = this.dir.dot(this.prevDir);
    const cut = !this.hasPrev || moved > Math.max(CUT_DISTANCE, 50 * frame.dt) || turned < CUT_COS;
    if (cut) this.prevVP.copy(this.curVP);
    const still = moved < 1e-4 && turned > 0.9999999;
    this.prevPos.copy(this.pos);
    this.prevDir.copy(this.dir);
    this.hasPrev = true;

    this.findGhosts(cut);
    // o veículo do jogador trocou (pista de outra disciplina): peças novas para a máscara
    if (this.ctx.playerCar.children[0] !== this.playerRoot) {
      this.playerRoot = this.ctx.playerCar.children[0];
      this.playerMeshes = meshesOf(this.ctx.playerCar);
    }
    // planos de recorte da disciplina (o kart usa outros)
    if (this.velMat.uniforms.cameraNear.value !== cam.near || this.velMat.uniforms.cameraFar.value !== cam.far) {
      for (const m of [this.velMat, ...this.objMats]) {
        m.uniforms.cameraNear.value = cam.near;
        m.uniforms.cameraFar.value = cam.far;
      }
    }

    this.gatherMat.uniforms.scale.value = SHUTTER / Math.max(frame.dt, 1 / 240);
    this.velMat.uniforms.reproj.value.multiplyMatrices(this.prevVP, this.invVP.copy(this.curVP).invert());
    this.enabled = !cut && (!still || this.live.length > 0);
  }

  /**
   * Fantasmas: raízes de `CarMesh` postas na cena, reconhecidas por terem a
   * mesma estrutura da raiz do carro do jogador (3 malhas instanciadas de 4
   * rodas). Só se percorrem os filhos diretos da cena — é lá que o jogo os põe.
   */
  private findGhosts(cut: boolean): void {
    for (const g of this.live) this.ghostPool.push(g.prevFromCur);
    this.live.length = 0;
    const player = this.ctx.playerCar;
    for (const o of this.ctx.scene.children) {
      if (o === player || !o.visible || !isCarRoot(o, player)) continue;
      o.updateMatrixWorld();
      let st = this.ghosts.get(o);
      if (!st) {
        st = { prev: new THREE.Matrix4(), frame: -1, meshes: meshesOf(o) };
        this.ghosts.set(o, st);
      }
      const m = this.ghostPool.pop() ?? new THREE.Matrix4();
      const jump = st.prev.elements[12] - o.matrixWorld.elements[12];
      const jumpZ = st.prev.elements[14] - o.matrixWorld.elements[14];
      if (cut || st.frame !== this.frame - 1 || jump * jump + jumpZ * jumpZ > GHOST_CUT * GHOST_CUT) m.identity();
      else m.multiplyMatrices(st.prev, this.tmp.copy(o.matrixWorld).invert());
      st.prev.copy(o.matrixWorld);
      st.frame = this.frame;
      this.live.push({ root: o, state: st, prevFromCur: m });
    }
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const autoClear = renderer.autoClear;
    const shadowAuto = renderer.shadowMap.autoUpdate;
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clearColor);
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;

    // 1. velocidade do cenário
    renderer.setRenderTarget(this.velTarget);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    this.velQuad.render(renderer);

    // 2. fantasmas com o próprio movimento, depois o jogador por cima de tudo (sempre nítido)
    const cam = this.ctx.camera;
    this.live.forEach((g, i) => {
      const mat = this.objMat(i + 1);
      mat.uniforms.prevFromCur.value.copy(g.prevFromCur);
      drawWith(renderer, cam, g.root, g.state.meshes, mat, true, this.saved);
    });
    if (this.ctx.playerCar.visible) drawWith(renderer, cam, this.ctx.playerCar, this.playerMeshes, this.objMat(0), false, this.saved);

    // 3. recolha ao longo da velocidade
    this.gatherMat.uniforms.tColor.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.gatherQuad.render(renderer);

    renderer.setClearColor(this.clearColor, clearAlpha);
    renderer.autoClear = autoClear;
    renderer.shadowMap.autoUpdate = shadowAuto;
  }

  dispose(): void {
    this.velTarget.dispose();
    this.velMat.dispose();
    this.gatherMat.dispose();
    this.velQuad.dispose();
    this.gatherQuad.dispose();
    for (const m of this.objMats) m.dispose();
  }
}

/** malhas visíveis de uma raiz de carro (a árvore não muda depois de criada) */
function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

/** raiz de um carro fantasma (marcada em CarMesh; sem marca, pela forma da raiz do jogador) */
function isCarRoot(o: THREE.Object3D, player: THREE.Object3D): boolean {
  if (typeof o.userData.carGhost === 'boolean') return o.userData.carGhost;
  if (o.children.length !== player.children.length) return false;
  let wheels = 0;
  for (const c of o.children) if ((c as THREE.InstancedMesh).isInstancedMesh && (c as THREE.InstancedMesh).count === 4) wheels++;
  return wheels === 3;
}

/**
 * Desenha a raiz do carro com o material de velocidade em todas as malhas,
 * trocado só durante esta chamada (uma chamada a `render` por carro, sem tocar
 * no resto da cena). Os fantasmas testam profundidade entre si; o jogador
 * escreve por cima de tudo (fica nítido mesmo atrás de um fantasma).
 */
function drawWith(
  renderer: THREE.WebGLRenderer,
  cam: THREE.Camera,
  root: THREE.Object3D,
  meshes: THREE.Mesh[],
  mat: THREE.ShaderMaterial,
  depthTest: boolean,
  saved: THREE.Material[],
): void {
  mat.depthTest = depthTest;
  mat.depthWrite = depthTest;
  saved.length = 0;
  for (const m of meshes) {
    saved.push(m.material as THREE.Material);
    m.material = mat;
  }
  renderer.render(root, cam);
  meshes.forEach((m, i) => (m.material = saved[i]));
}

export function createMotionBlur(ctx: PostContext): PostEffect | null {
  const pass = new MotionBlurPass(ctx);
  return {
    pass,
    update: (frame) => pass.update(frame),
    setSize: (w, h) => pass.setSize(w, h),
    dispose: () => pass.dispose(),
  };
}
