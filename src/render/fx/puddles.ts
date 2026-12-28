import * as THREE from 'three';
import { SURFACES } from '../../physics/surfaces';
import type { Track } from '../../track/track';
import { hideFromReflections } from '../reflections';
import { FX } from './settings';
import { placePuddles, puddleShape, type PuddleSpot } from './puddlePlacement';
import { RippleSim } from './rippleSim';
import { PuddleSplashes } from './puddleSplashes';

/** o carro, para as poças reagirem (ondas e salpicos quando passa por elas) */
export interface PuddleCar {
  x: number;
  z: number;
  /** altura do chão debaixo do carro */
  y: number;
  vx: number;
  vz: number;
  speed: number;
  /** posições das 4 rodas no mundo (x, z intercalados) */
  wheels: Float32Array;
}

/** lado da grelha da ondulação (células de ~1,5–3 cm, conforme o tamanho da poça) */
const GRID = 64;
/** a água fica este tanto acima do piso: acima das marcas de pneus (5 mm) e do relevo do piso, sem z-fighting */
const WATER_LIFT = 0.013;
/** passo fixo da simulação (s) e máximo de passos por imagem */
const SIM_DT = 1 / 60;
const MAX_STEPS = 3;
/** (c·dt/dx)² da equação de onda (estável até 0,5) e amortecimento por passo */
const WAVE_C2 = 0.36;
const DAMPING = 0.986;
/** abaixo disto (m) a poça conta como parada e deixa de ser simulada */
const CALM = 2e-5;
/** cova (m) por célula percorrida por uma roda a 1 m/s */
const WHEEL_PUSH = 0.0007;

interface Puddle {
  spot: PuddleSpot;
  sim: RippleSim;
  mesh: THREE.Mesh;
  tex: THREE.DataTexture;
  data: Uint16Array;
  active: boolean;
  /** a textura já tem a água parada (não é preciso reenviar enquanto não houver ondas) */
  calmUploaded: boolean;
}

/**
 * Poças de água nas pistas de terra e relva, com ondulação e salpicos quando
 * o carro passa (só visual: não mexem na física).
 *
 * Cada poça é um quadrado quase rente ao chão com um material PBR lisinho
 * (quase espelho): o reflexo vem do mapa de ambiente da cena (céu),
 * com Fresnel do próprio material — nenhuma renderização extra. A forma
 * irregular e a orla de terra molhada saem de um campo guardado no canal G da
 * textura; o canal R tem a altura da ondulação (RippleSim), de onde o shader
 * tira a normal. Só as poças perto do carro (ou que ainda ondulam) são
 * simuladas e enviadas para a GPU.
 *
 * Com `FX.puddles` desligado fica vazio e não faz nada.
 */
export class Puddles {
  readonly root = new THREE.Group();
  private puddles: Puddle[] = [];
  private readonly splashes: PuddleSplashes | null = null;
  private readonly time = { value: 0 };
  private acc = 0;
  /** posições das rodas na imagem anterior (para a velocidade de cada roda) */
  private readonly prevWheels = new Float32Array(8);
  private havePrev = false;
  /** em que poça estava cada roda (−1 = em nenhuma), para os salpicos de entrada */
  private readonly wheelIn = new Int8Array(4).fill(-1);

  constructor() {
    this.root.name = 'puddles';
    if (!FX.puddles) return;
    this.splashes = new PuddleSplashes();
    this.root.add(this.splashes.points);
  }

  /** nova pista: escolhe onde ficam as poças */
  setTrack(track: Track): void {
    if (!FX.puddles) return;
    for (const p of this.puddles) {
      this.root.remove(p.mesh);
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
      p.tex.dispose();
    }
    this.puddles = placePuddles(track).map((spot) => this.build(spot));
    this.splashes?.clear();
    this.havePrev = false;
    this.wheelIn.fill(-1);
  }

  private build(spot: PuddleSpot): Puddle {
    const field = puddleShape(spot, GRID);
    const sim = new RippleSim(GRID, field);
    const data = new Uint16Array(GRID * GRID * 2);
    for (let k = 0; k < GRID * GRID; k++) {
      data[k * 2] = THREE.DataUtils.toHalfFloat(0);
      data[k * 2 + 1] = THREE.DataUtils.toHalfFloat(field[k]);
    }
    const tex = new THREE.DataTexture(data, GRID, GRID, THREE.RGFormat, THREE.HalfFloatType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;

    const ground = new THREE.Color(SURFACES[spot.surface].color);
    // água barrenta: a cor do piso muito escurecida; orla: terra molhada (mais escura e saturada)
    const water = ground.clone().multiplyScalar(0.16).add(new THREE.Color(0.02, 0.018, 0.014));
    const rim = ground.clone().multiplyScalar(0.22);
    const mat = createWaterMaterial(tex, spot.half * 2, water, rim, this.time);
    const geo = new THREE.PlaneGeometry(spot.half * 2, spot.half * 2).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(spot.x, spot.y + WATER_LIFT, spot.z);
    mesh.receiveShadow = true;
    mesh.name = 'puddle';
    hideFromReflections(mesh);
    this.root.add(mesh);
    return { spot, sim, mesh, tex, data, active: false, calmUploaded: true };
  }

  update(dt: number, car: PuddleCar): void {
    if (!FX.puddles || !this.splashes) return;
    dt = Math.min(dt, 0.1);
    this.time.value += dt;

    // rodas dentro de água: ondas e salpicos
    const w = car.wheels;
    if (!this.havePrev) {
      this.prevWheels.set(w);
      this.havePrev = true;
    }
    for (const p of this.puddles) {
      const s = p.spot;
      const near = Math.abs(car.x - s.x) < s.half + 0.6 && Math.abs(car.z - s.z) < s.half + 0.6 && Math.abs(car.y - s.y) < 0.3;
      if (near) p.active = true;
    }
    // esquerda do carro (FL − FR), para atirar a água para os lados
    let lx = w[0] - w[2], lz = w[1] - w[3];
    const ll = Math.hypot(lx, lz) || 1;
    lx /= ll;
    lz /= ll;
    for (let wi = 0; wi < 4; wi++) {
      const x0 = this.prevWheels[wi * 2], z0 = this.prevWheels[wi * 2 + 1];
      const x1 = w[wi * 2], z1 = w[wi * 2 + 1];
      const moved = Math.hypot(x1 - x0, z1 - z0);
      const v = dt > 0 ? Math.min(moved / dt, 12) : 0;
      let inside = -1;
      for (let pi = 0; pi < this.puddles.length; pi++) {
        const p = this.puddles[pi];
        if (!p.active) continue;
        const s = p.spot;
        const u = 0.5 + (x1 - s.x) / (2 * s.half);
        const vv = 0.5 - (z1 - s.z) / (2 * s.half);
        if (!p.sim.isWet(Math.floor(u * GRID), Math.floor(vv * GRID))) continue;
        inside = pi;
        if (v < 0.05 || moved > 1) break;
        // percorre o caminho da roda nesta imagem em pedaços de ~1 célula (a alta velocidade não deixa buracos)
        const cell = (2 * s.half) / GRID;
        const pieces = Math.max(1, Math.ceil(moved / cell));
        const push = -WHEEL_PUSH * Math.min(v, 7) * (moved / cell / pieces);
        for (let k = 1; k <= pieces; k++) {
          const t = k / pieces;
          const px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
          p.sim.disturb(0.5 + (px - s.x) / (2 * s.half), 0.5 - (pz - s.z) / (2 * s.half), push, 1.1);
        }
        break;
      }
      if (inside >= 0) {
        const s = this.puddles[inside].spot;
        const side = wi % 2 === 0 ? 1 : -1;
        const entering = this.wheelIn[wi] !== inside;
        this.splashes.emit(dt, x1, s.y + WATER_LIFT, z1, car.vx, car.vz, lx * side, lz * side, v, entering);
      }
      this.wheelIn[wi] = inside;
    }
    this.prevWheels.set(w);

    // gotas que caem numa poça também fazem ondas
    this.splashes.update(dt, (x, z) => this.dropLanded(x, z));

    // simulação a passo fixo, só nas poças ativas
    this.acc = Math.min(this.acc + dt, SIM_DT * MAX_STEPS);
    let steps = 0;
    while (this.acc >= SIM_DT) {
      this.acc -= SIM_DT;
      steps++;
    }
    for (const p of this.puddles) {
      if (!p.active) continue;
      for (let k = 0; k < steps; k++) p.sim.step(WAVE_C2, DAMPING);
      const s = p.spot;
      const near = Math.abs(car.x - s.x) < s.half + 0.6 && Math.abs(car.z - s.z) < s.half + 0.6;
      const calm = p.sim.energy < CALM;
      if (!near && calm) {
        p.sim.reset();
        p.active = false;
      }
      if (calm && p.calmUploaded) continue;
      this.upload(p);
      p.calmUploaded = calm;
    }
  }

  /** uma gota caiu em (x, z): se foi dentro de uma poça ativa, faz uma ondinha */
  private dropLanded(x: number, z: number): boolean {
    for (const p of this.puddles) {
      if (!p.active) continue;
      const s = p.spot;
      const u = 0.5 + (x - s.x) / (2 * s.half);
      const v = 0.5 - (z - s.z) / (2 * s.half);
      if (!p.sim.isWet(Math.floor(u * GRID), Math.floor(v * GRID))) continue;
      p.sim.disturb(u, v, -0.0012, 0.9);
      return true;
    }
    return false;
  }

  /** copia a altura da ondulação para o canal R da textura */
  private upload(p: Puddle): void {
    const h = p.sim.cur;
    const d = p.data;
    const toHalf = THREE.DataUtils.toHalfFloat;
    for (let k = 0; k < h.length; k++) d[k * 2] = toHalf(h[k]);
    p.tex.needsUpdate = true;
  }
}

/**
 * Material da água: MeshPhysicalMaterial só com o IOR da água (luz do sol, sombras, nevoeiro e
 * reflexo do céu já vêm de série) com o shader alterado para tirar a forma, a
 * orla molhada e a normal da ondulação da textura da poça. A normal soma ainda
 * umas ondinhas de vento muito fracas, para a água parada não ser um espelho
 * perfeito.
 */
function createWaterMaterial(tex: THREE.DataTexture, size: number, water: THREE.Color, rim: THREE.Color, time: { value: number }): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    // índice de refração da água (F0 ≈ 2 %): visto de cima é escura, só reflete muito a rasar
    ior: 1.333,
    color: water,
    roughness: 0.06,
    metalness: 0,
    // o mapa de ambiente só tem céu (sem árvores nem bancadas): a meio gás a água não parece gelo
    envMapIntensity: 0.8,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const uniforms = {
    uPuddle: { value: tex },
    uTexel: { value: 1 / GRID },
    uSize: { value: size },
    uRim: { value: rim },
    uHorizon: { value: new THREE.Color(0.1, 0.13, 0.08) },
    uTime: time,
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPuddleUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvPuddleUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uPuddle;
uniform float uTexel;
uniform float uSize;
uniform vec3 uRim;
uniform vec3 uHorizon;
uniform float uTime;
varying vec2 vPuddleUv;
float puddleWater;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  float f = texture2D(uPuddle, vPuddleUv).g;
  puddleWater = smoothstep(0.0, 0.14, f);
  // orla: terra molhada à volta da água, a desvanecer para fora
  float wetRim = smoothstep(-0.85, 0.0, f);
  diffuseColor.rgb = mix(uRim, diffuseColor.rgb, puddleWater);
  diffuseColor.a = max(puddleWater * 0.94, wetRim * wetRim * 0.62);
  if (diffuseColor.a < 0.004) discard;
}`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
#if defined( RE_IndirectSpecular )
{
  // o mapa de ambiente só tem céu: perto do horizonte a água refletiria árvores, rede e barreiras,
  // por isso o reflexo rasante escurece para um verde-escuro (barato e lê-se logo como água)
  vec3 rW = (vec4(reflect(-geometryViewDir, geometryNormal), 0.0) * viewMatrix).xyz;
  float skyward = smoothstep(0.02, 0.55, rW.y);
  radiance *= mix(vec3(1.0), mix(uHorizon, vec3(1.0), skyward), puddleWater);
}
#endif`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.75, roughnessFactor, puddleWater);')
      .replace(
        '#include <normal_fragment_maps>',
        `{
  // declive da ondulação (por metro): u → +x, v → −z
  float hl = texture2D(uPuddle, vPuddleUv - vec2(uTexel, 0.0)).r;
  float hr = texture2D(uPuddle, vPuddleUv + vec2(uTexel, 0.0)).r;
  float hd = texture2D(uPuddle, vPuddleUv - vec2(0.0, uTexel)).r;
  float hu = texture2D(uPuddle, vPuddleUv + vec2(0.0, uTexel)).r;
  vec2 g = vec2(hr - hl, hu - hd) / (2.0 * uTexel * uSize);
  // vento: ondinhas finas e lentas
  vec2 p = vPuddleUv * uSize;
  // (somem com a distância: ao longe só davam ruído no reflexo)
  float windFade = 1.0 - smoothstep(2.0, 6.0, length(vViewPosition));
  g += 0.006 * windFade * vec2(sin(p.x * 41.0 + p.y * 13.0 + uTime * 2.3) + 0.6 * sin(p.x * 23.0 - p.y * 31.0 - uTime * 1.7),
                    sin(p.y * 37.0 - p.x * 17.0 + uTime * 2.0) + 0.6 * sin(p.y * 19.0 + p.x * 29.0 + uTime * 1.3));
  g *= puddleWater;
  vec3 nW = normalize(vec3(-g.x, 1.0, g.y));
  normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
}`,
      );
  };
  mat.customProgramCacheKey = () => 'puddle-water';
  return mat;
}
