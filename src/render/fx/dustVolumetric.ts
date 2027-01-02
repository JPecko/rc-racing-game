import * as THREE from 'three';
import { WIND } from '../wind';
import { SUN_DIR } from '../sky';

/** nº máximo de nuvens de pó vivas (cada uma é um quadrado virado para a câmara) */
const MAX = 560;
/**
 * Fração das emissões do jogo que viram nuvem: cada nuvem é bem maior que a
 * partícula antiga, por isso bastam menos (menos sobreposição = menos overdraw).
 */
const ACCEPT = 0.5;
/** fração do vento do recinto (wind.ts) que leva o pó junto ao chão (~0,3 m/s numa brisa de 4 m/s) */
const GROUND_WIND = 0.14;

/** floats por instância nos atributos dinâmicos */
const P = 4; // centro xyz + raio
const D = 4; // alpha, semente, altura do chão, idade (s)

/**
 * Pó volumétrico (FX.volumetricDust): em vez de pontos planos, cada nuvem é um
 * quadrado virado para a câmara onde o fragment shader imagina uma esfera com
 * densidade de ruído 3D. Daí sai:
 *  - normal esférica + espessura → núcleos densos mais escuros e bordos finos;
 *  - uma 2.ª amostra de ruído deslocada para o sol → auto-sombra barata
 *    (o lado do sol fica claro, o oposto escuro, como num raio de luz curto);
 *  - dispersão para a frente (Henyey–Greenstein): olhando para o sol, os bordos
 *    finos acendem-se, o "contraluz" típico do pó numa tarde de sol;
 *  - ambiente do céu/relva pela normal (hemisfério, como a HemisphereLight da cena);
 *  - partículas suaves: esbate onde a esfera entra no chão (altura do chão de
 *    cada nuvem guardada ao nascer, por isso funciona em pontes e rampas) sem
 *    precisar de textura de profundidade.
 * As nuvens crescem e abrem ao longo da vida, sobem um pouco, abrandam e
 * derivam com o vento; um deslize forte deixa nuvens que ficam mais tempo no ar.
 *
 * Custo: um único draw call instanciado (4 vértices por nuvem), ~3 avaliações
 * de ruído por fragmento. O risco é o overdraw perto da câmara de perseguição:
 * as nuvens esbatem-se quando estão muito perto da câmara ou quando ocupam mais
 * de ~1/3 da altura do ecrã, e as mortas colapsam no vertex shader (zero píxeis).
 */
/**
 * A luz do sítio, escrita pela LightRig: as cores acima estão afinadas para o dia. Num
 * pavilhão a luz vem das luminárias, por cima, com a cor delas e muito menos intensa do que
 * o sol. `scale` = luz do sítio / luz do dia (com a cor das luminárias); `overhead` faz vir a
 * luz de cima em vez do sol.
 */
export const DUST_LIGHT = { scale: new THREE.Color(1, 1, 1), overhead: false };
const UP = new THREE.Vector3(0, 1, 0);

export class VolumetricDust {
  readonly mesh: THREE.Mesh;
  private readonly pos = new Float32Array(MAX * P);
  private readonly data = new Float32Array(MAX * D);
  private readonly col = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly life = new Float32Array(MAX);
  private readonly maxLife = new Float32Array(MAX);
  private readonly r0 = new Float32Array(MAX);
  private readonly grow = new Float32Array(MAX);
  private readonly peak = new Float32Array(MAX);
  private next = 0;
  private time = 0;
  private readonly posAttr: THREE.InstancedBufferAttribute;
  private readonly dataAttr: THREE.InstancedBufferAttribute;
  private readonly colAttr: THREE.InstancedBufferAttribute;
  private readonly mat: THREE.ShaderMaterial;
  private readonly sunView = new THREE.Vector3();

  constructor() {
    const geo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(2, 2);
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    this.posAttr = new THREE.InstancedBufferAttribute(this.pos, P).setUsage(THREE.DynamicDrawUsage);
    this.dataAttr = new THREE.InstancedBufferAttribute(this.data, D).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.InstancedBufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.posAttr);
    geo.setAttribute('iData', this.dataAttr);
    geo.setAttribute('iColor', this.colAttr);
    geo.instanceCount = MAX;

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        sunView: { value: new THREE.Vector3(0, 1, 0) },
        // mesmas cores/intensidades da luz da cena (sol e HemisphereLight)
        sunColor: { value: new THREE.Color('#fff1dc').multiplyScalar(1.55) },
        skyColor: { value: new THREE.Color('#d6e8ff').multiplyScalar(0.8) },
        // luz que vem do chão: terra (acastanhada), para o pó não ficar esverdeado por baixo
        groundColor: { value: new THREE.Color('#5c5242').multiplyScalar(0.55) },
        lightScale: { value: DUST_LIGHT.scale },
      },
      vertexShader: /* glsl */ `
        attribute vec4 iPos;
        attribute vec4 iData;
        attribute vec3 iColor;
        varying vec2 vUv;
        varying vec3 vColor;
        varying vec3 vView;
        varying vec3 vAxisY;
        varying float vAlpha;
        varying float vSeed;
        varying float vAge;
        varying float vAboveGround;
        varying float vRadius;
        void main() {
          float r = iPos.w;
          vec4 c = modelViewMatrix * vec4(iPos.xyz, 1.0);
          float dist = -c.z;
          // esbate perto da câmara e quando a nuvem enche demasiado o ecrã (overdraw)
          float nearFade = smoothstep(r + 0.12, r * 2.2 + 0.45, dist);
          float ndcR = r * projectionMatrix[1][1] / max(dist, 0.01);
          float bigFade = 1.0 - smoothstep(0.32, 0.6, ndcR);
          float a = iData.x * nearFade * bigFade;
          if (a < 0.004) {
            // nuvem morta/invisível: colapsa (nenhum píxel desenhado)
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vAlpha = a;
          vSeed = iData.y;
          vAge = iData.w;
          vRadius = r;
          vColor = iColor;
          vUv = position.xy;
          vec3 mv = c.xyz + vec3(position.xy * r, 0.0);
          vView = mv;
          // componente y (mundo) dos eixos direita/cima/para-a-câmara do quadrado
          vAxisY = vec3(viewMatrix[1][0], viewMatrix[1][1], viewMatrix[1][2]);
          float worldY = (modelMatrix * vec4(iPos.xyz, 1.0)).y + dot(vAxisY.xy, position.xy * r);
          vAboveGround = worldY - iData.z;
          gl_Position = projectionMatrix * vec4(mv, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 sunView;
        uniform vec3 sunColor;
        uniform vec3 skyColor;
        uniform vec3 groundColor;
        uniform vec3 lightScale;
        varying vec2 vUv;
        varying vec3 vColor;
        varying vec3 vView;
        varying vec3 vAxisY;
        varying float vAlpha;
        varying float vSeed;
        varying float vAge;
        varying float vAboveGround;
        varying float vRadius;

        float hash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        // ruído de valor 3D (8 hashes, interpolação suave)
        float vnoise(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
            mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
            f.z);
        }

        void main() {
          float r2 = dot(vUv, vUv);
          if (r2 > 1.0) discard;
          // ponto na face da esfera virada para a câmara (espaço de vista, raio 1)
          float z = sqrt(1.0 - r2);
          vec3 n = vec3(vUv, z);
          // coordenadas do ruído: por nuvem (semente) e a evoluir com a idade (enrola-se)
          vec3 q = n * 1.7 + vec3(vSeed * 37.0, vSeed * 11.0 - vAge * 0.35, vAge * 0.22);
          float dens = vnoise(q) * 0.62 + vnoise(q * 2.3 + 5.1) * 0.38;
          // contorno ondulado: a esfera "abre" em lóbulos onde o ruído é baixo
          // (1 - r²) cai suavemente até ao bordo: sem contorno de disco visível
          float shape = smoothstep(0.0, 1.0, (1.0 - r2) * 1.5 + (dens - 0.5) * 1.3 - 0.12);
          if (shape <= 0.0) discard;
          float thick = shape * (0.55 + 0.45 * dens);

          // auto-sombra: mais densidade em direção ao sol = menos luz aqui
          float densToSun = vnoise(q + sunView * 0.55);
          float wrap = clamp(dot(n, sunView) * 0.6 + 0.4, 0.0, 1.0);
          float lit = wrap * clamp(1.0 - (densToSun - dens) * 1.4 - thick * 0.35, 0.15, 1.0);

          // ambiente: céu em cima, relva em baixo (normal em y do mundo)
          float ny = dot(vAxisY, n);
          vec3 amb = mix(groundColor, skyColor, ny * 0.5 + 0.5);

          // dispersão para a frente (Henyey–Greenstein, g = 0.7): contraluz nos bordos finos.
          // O sol está alto (~48°), por isso o ganho é generoso para se ver na câmara de perseguição.
          vec3 toEye = normalize(-vView);
          float cosT = dot(toEye, -sunView);
          float g = 0.7;
          float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cosT, 1.5) * 0.0796;
          float forward = hg * (1.0 - thick * 0.6) * 9.0;

          vec3 c = ( vColor * (amb + sunColor * lit) + vColor * sunColor * forward ) * lightScale;

          // partícula suave: some onde a esfera entra no chão
          float soft = smoothstep(0.0, max(0.05, vRadius * 0.55), vAboveGround + z * vRadius * 0.4);
          gl_FragColor = vec4(c, vAlpha * thick * soft);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });

    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    // sol em espaço de vista, por câmara (também serve a câmara do replay/estádio)
    this.mesh.onBeforeRender = (_r, _s, camera) => {
      this.sunView.copy(DUST_LIGHT.overhead ? UP : SUN_DIR).transformDirection(camera.matrixWorldInverse);
      (this.mat.uniforms.sunView.value as THREE.Vector3).copy(this.sunView);
    };
  }

  /** `scale`: tamanho das nuvens da disciplina (1 = RC; o kart é ×3–4) */
  emit(x: number, y: number, z: number, vx: number, vz: number, amount: number, color: THREE.Color, scale = 1): void {
    if (Math.random() > ACCEPT) return;
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    const p = i * P;
    this.pos[p] = x + (Math.random() - 0.5) * 0.06 * scale;
    this.pos[p + 1] = y + 0.02;
    this.pos[p + 2] = z + (Math.random() - 0.5) * 0.06 * scale;
    this.vel[i * 3] = vx * 0.22 + (Math.random() - 0.5) * 0.7 * scale;
    this.vel[i * 3 + 1] = (0.25 + Math.random() * 0.45 * amount) * scale;
    this.vel[i * 3 + 2] = vz * 0.22 + (Math.random() - 0.5) * 0.7 * scale;
    // deslizes fortes (amount alto) deixam nuvens maiores que ficam no ar
    this.maxLife[i] = this.life[i] = 0.9 + Math.random() * (0.8 + 2.2 * amount);
    this.r0[i] = (0.04 + Math.random() * 0.04) * scale;
    this.grow[i] = (0.22 + Math.random() * 0.2 + 0.18 * amount) * scale;
    this.peak[i] = 0.28 + 0.2 * amount;
    this.pos[p + 3] = this.r0[i];
    const d = i * D;
    this.data[d] = 0;
    this.data[d + 1] = Math.random();
    this.data[d + 2] = y - 0.02; // chão sob a roda
    this.data[d + 3] = 0;
    const v = 0.9 + Math.random() * 0.2;
    this.col[i * 3] = color.r * v;
    this.col[i * 3 + 1] = color.g * v;
    this.col[i * 3 + 2] = color.b * v;
    this.colAttr.needsUpdate = true;
  }

  update(dt: number): void {
    this.time += dt;
    const drag = Math.exp(-dt * 2.2);
    const t = this.time;
    for (let i = 0; i < MAX; i++) {
      const d = i * D;
      if (this.life[i] <= 0) {
        this.data[d] = 0;
        continue;
      }
      this.life[i] -= dt;
      const age = this.maxLife[i] - this.life[i];
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      const p = i * P;
      const v = i * 3;
      const seed = this.data[d + 1];
      // turbulência lenta (por nuvem) + vento que pega mais no pó já solto
      const wind = (1 - Math.exp(-age * 1.5)) * GROUND_WIND * WIND.speed * WIND.gust;
      const turb = 0.25 * Math.sin(t * 1.7 + seed * 40);
      this.vel[v] = this.vel[v] * drag + (WIND.dir.x * wind + turb * 0.4 - this.vel[v]) * (1 - drag) * 0.6;
      this.vel[v + 1] = this.vel[v + 1] * drag - 0.05 * dt;
      this.vel[v + 2] = this.vel[v + 2] * drag + (WIND.dir.y * wind + turb * 0.3 - this.vel[v + 2]) * (1 - drag) * 0.6;
      this.pos[p] += this.vel[v] * dt;
      this.pos[p + 2] += this.vel[v + 2] * dt;
      const r = this.r0[i] + this.grow[i] * (1 - Math.exp(-age * 1.1));
      this.pos[p + 3] = r;
      // o centro não desce abaixo de meio raio (o resto esbate-se no chão, no shader)
      this.pos[p + 1] = Math.max(this.data[d + 2] + r * 0.35, this.pos[p + 1] + this.vel[v + 1] * dt);
      // aparece depressa, dilui-se à medida que abre
      this.data[d] = this.peak[i] * Math.min(1, age * 8) * Math.pow(k, 1.4);
      this.data[d + 3] = age;
    }
    this.posAttr.needsUpdate = true;
    this.dataAttr.needsUpdate = true;
  }
}
