import * as THREE from 'three';
import { INDOOR } from '../light/hallLight';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { Track } from '../../track/track';
import { buildHeatMask, buildNoiseTexture, type HeatMask } from './heatHazeMask';
import type { PostContext, PostEffect, PostFrame } from './types';

/** espessura da camada de ar quente junto ao chão (m, à escala do jogo) */
const LAYER = 0.25;
/** desvio máximo, em píxeis de um ecrã de 1080 linhas (escala com a resolução) */
const MAX_SHIFT_PX = 2.2;
/** escape do kart: comprimento da pluma de ar quente (m) e desvio máximo (px a 1080 linhas) */
const EX_LEN = 0.45;
const EX_SHIFT_PX = 2.6;

/**
 * ?heatHaze=debug mostra a força do efeito a vermelho (e a miragem a azul);
 * ?heatHaze=<número> multiplica a força (afinação nas capturas).
 */
const PARAM = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('heatHaze');
const DEBUG = PARAM === 'debug';
const GAIN = PARAM != null && Number.isFinite(Number(PARAM)) ? Number(PARAM) : 1;

const HeatHazeShader = {
  name: 'HeatHazeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    tNoise: { value: null as THREE.Texture | null },
    tHeat: { value: null as THREE.Texture | null },
    heatRect: { value: new THREE.Vector4(0, 0, 1, 1) },
    maxHeight: { value: 0 },
    projInv: { value: new THREE.Matrix4() },
    camWorld: { value: new THREE.Matrix4() },
    cameraNear: { value: 0.05 },
    cameraFar: { value: 500 },
    resolution: { value: new THREE.Vector2(1, 1) },
    time: { value: 0 },
    gain: { value: GAIN },
    // escape do kart: saída (xyz) e força (w); direção da pluma
    exPos: { value: new THREE.Vector4(0, 0, 0, 0) },
    exDir: { value: new THREE.Vector3(0, 1, 0) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform sampler2D tNoise;
    uniform sampler2D tHeat;
    uniform vec4 heatRect;
    uniform float maxHeight;
    uniform mat4 projInv;
    uniform mat4 camWorld;
    uniform float cameraNear;
    uniform float cameraFar;
    uniform vec2 resolution;
    uniform float time;
    uniform float gain;
    uniform vec4 exPos;
    uniform vec3 exDir;
    varying vec2 vUv;

    const float LAYER = ${LAYER.toFixed(3)};

    float viewDepth(float d) {
      // distância linear ao longo do eixo da câmara (profundidade em perspetiva)
      return cameraNear * cameraFar / (cameraFar - d * (cameraFar - cameraNear));
    }

    vec4 heatAt(vec3 p) {
      return texture2D(tHeat, (p.xz - heatRect.xy) * heatRect.zw);
    }

    void main() {
      float depth = texture2D(tDepth, vUv).x;

      // raio da câmara até ao que se vê neste píxel (mundo)
      vec4 vp = projInv * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      vp /= vp.w;
      vec3 camPos = camWorld[3].xyz;
      vec3 wp = (camWorld * vec4(vp.xyz, 1.0)).xyz;
      vec3 ray = wp - camPos;
      float dist = depth >= 1.0 ? 1e4 : length(ray);
      vec3 dir = normalize(ray);

      // escape quente (kart): o raio passa pela pluma antes do que o píxel mostra?
      vec2 uv0 = vUv;
      if (exPos.w > 0.0) {
        float ex = 0.0;
        for (int i = 0; i < 4; i++) {
          float s = float(i) / 3.0;
          vec3 p = exPos.xyz + exDir * (s * ${EX_LEN.toFixed(2)});
          vec3 cp = p - camPos;
          float t = dot(cp, dir);
          if (t < 0.15 || t > dist) continue;
          float r = 0.035 + 0.12 * s;
          float dPerp = length(cp - dir * t);
          ex = max(ex, (1.0 - smoothstep(0.0, r, dPerp)) * (1.0 - 0.65 * s));
        }
        ex *= exPos.w;
        if (ex > 0.001) {
          float aspect = resolution.x / resolution.y;
          vec2 q = vec2(vUv.x * aspect, vUv.y);
          vec2 n = texture2D(tNoise, q * vec2(6.0, 10.0) + vec2(time * 0.07, -time * 1.3)).rg * 2.0 - 1.0;
          uv0 += n * ${EX_SHIFT_PX.toFixed(2)} * (resolution.y / 1080.0) * ex / resolution;
        }
      }
      vec4 base = texture2D(tDiffuse, uv0);
      if (gain <= 0.0) { gl_FragColor = base; return; }

      // raios que sobem (céu, acima do horizonte) nunca passam junto ao chão
      if (dir.y > -1e-4) { gl_FragColor = base; return; }

      // troço do raio dentro da camada quente: da altura (ponte mais alta + camada)
      // até ao chão plano ou até ao que o píxel mostra, se estiver antes
      float dy = -dir.y;
      float tEnter = max(0.0, (camPos.y - maxHeight - LAYER) / dy);
      float tExit = min(dist, camPos.y / dy);
      float len = tExit - tEnter;
      if (len <= 0.0) { gl_FragColor = base; return; }

      // calor acumulado ao longo do raio (4 amostras do mapa visto de cima); só conta
      // onde o raio vai mesmo dentro da camada por cima do piso local (pontes)
      float heat = 0.0;
      float mirage = 0.0;
      for (int i = 0; i < 4; i++) {
        float t = tEnter + len * (float(i) + 0.5) * 0.25;
        vec3 p = camPos + dir * t;
        vec4 h = heatAt(p);
        float above = p.y - h.b;
        float inLayer = step(-0.05, above) * (1.0 - smoothstep(LAYER * 0.6, LAYER, above));
        heat += h.r * inLayer;
        mirage += h.g * inLayer;
      }
      float amount = heat * 0.25 * len; // ~ metros de ar quente atravessados

      // forte só com o raio rasante sobre muito ar quente; nada perto da câmara
      // (o carro e a pista à frente ficam nítidos)
      float s = smoothstep(0.8, 6.0, amount) * smoothstep(5.0, 14.0, tExit) * gain;
      if (s <= 0.001) { gl_FragColor = base; return; }

      // tremor: ruído a subir (o ar quente sobe), mais fino na vertical; duas escalas
      float aspect = resolution.x / resolution.y;
      vec2 q = vec2(vUv.x * aspect, vUv.y);
      vec2 n1 = texture2D(tNoise, q * vec2(1.6, 4.0) + vec2(0.0, -time * 0.22)).rg;
      vec2 n2 = texture2D(tNoise, q * vec2(3.2, 8.0) + vec2(time * 0.03, -time * 0.41)).rg;
      vec2 n = (n1 + n2 * 0.5) / 1.5 * 2.0 - 1.0;
      vec2 shiftPx = n * vec2(0.45, 1.0) * ${MAX_SHIFT_PX.toFixed(2)} * (resolution.y / 1080.0) * s;
      vec2 uv2 = uv0 + shiftPx / resolution;

      // não puxar para cá coisas mais perto (o carro, a barreira à frente): ficariam a escorrer
      float d2 = texture2D(tDepth, uv2).x;
      if (viewDepth(d2) < viewDepth(depth) * 0.8) uv2 = uv0;
      vec3 col = texture2D(tDiffuse, uv2).rgb;

      // miragem: no asfalto, ao longe e muito rasante, um brilho leve do céu
      float graze = 1.0 - smoothstep(0.012, 0.05, dy);
      float m = clamp(mirage * 0.25, 0.0, 1.0) * graze * s;
      col = mix(col, vec3(0.62, 0.72, 0.86) * max(1.0, dot(col, vec3(0.333))), 0.1 * m);

      ${DEBUG ? 'col = vec3(s, 0.0, m);' : ''}
      gl_FragColor = vec4(col, base.a);
    }`,
};

/**
 * Ar quente a tremer por cima do asfalto ao sol (distorção do ecrã), sobretudo
 * ao longe e nas retas de asfalto.
 *
 * Os carros são elétricos (não há chamas), por isso o "ar quente" é o que sobe
 * do chão ao sol. A partir da profundidade da cena, cada píxel sabe por onde
 * passou o seu raio: só treme quando o raio vai rasante, ao longe, por dentro
 * de uma camada fina de ar junto ao chão (a faixa de miragem junto ao horizonte
 * e o que fica logo acima do chão distante), e mais sobre o asfalto do que
 * sobre a terra ou a relva (mapa de calor visto de cima, um por pista). O céu
 * acima do horizonte, o carro e a pista perto da câmara ficam nítidos.
 *
 * Escape do kart: o ar quente que sai da ponteira do silenciador (uma pluma
 * curta que sobe e fica para trás com o andamento) treme o que se vê através
 * dela — só quando o escape está à vista (perseguição; da câmara de bordo
 * fica atrás do piloto). Força pelas rpm e pelo acelerador; 0 no RC.
 *
 * Custo: um passe de ecrã inteiro com 2 leituras de profundidade, 2 de ruído,
 * 4 do mapa de calor (256² no máximo) e 2 de cor; os píxeis do céu e os perto
 * da câmara saem logo após a primeira leitura. Sem renders extra da cena.
 */
export function createHeatHaze(ctx: PostContext): PostEffect | null {
  const pass = new ShaderPass(HeatHazeShader);
  const u = pass.uniforms as typeof HeatHazeShader.uniforms;
  const noise = buildNoiseTexture();
  u.tDepth.value = ctx.depthTexture;
  u.tNoise.value = noise;
  // as matrizes da câmara vão por referência: ficam as do frame, já atualizadas pelo render da cena
  u.projInv.value = ctx.camera.projectionMatrixInverse;
  u.camWorld.value = ctx.camera.matrixWorld;
  const size = ctx.renderer.getDrawingBufferSize(new THREE.Vector2());
  u.resolution.value.copy(size);

  let current: Track | null = null;
  let mask: HeatMask | null = null;
  const setTrack = (track: Track): void => {
    if (track === current) return;
    current = track;
    mask?.texture.dispose();
    mask = buildHeatMask(track);
    u.tHeat.value = mask.texture;
    u.heatRect.value.copy(mask.rect);
    u.maxHeight.value = mask.maxHeight;
  };

  return {
    pass,
    update(frame: PostFrame) {
      setTrack(frame.track);
      // volta a zero a cada 100 s para não perder precisão: com as velocidades do
      // ruído (0,22 / 0,03 / 0,41 por s) dá deslocamentos inteiros, sem salto visível
      u.time.value = (u.time.value + frame.dt) % 100;
      // num pavilhão não há asfalto ao sol: sem tremor nem miragem (a cor da miragem é a
      // do céu de dia, em valor absoluto: dentro, ~200× mais escuro, dava uma faixa branca)
      u.gain.value = GAIN * (1 - INDOOR.mix);
      u.cameraNear.value = ctx.camera.near;
      u.cameraFar.value = ctx.camera.far;
      const ex = frame.exhaust;
      u.exPos.value.set(ex.x, ex.y, ex.z, ex.strength * GAIN);
      u.exDir.value.set(ex.dx, ex.dy, ex.dz);
      // sem mapa (ainda sem pista) não há calor
      pass.enabled = mask != null;
    },
    setSize(w: number, h: number) {
      u.resolution.value.set(w, h);
    },
    setTrack,
    dispose() {
      pass.dispose();
      noise.dispose();
      mask?.texture.dispose();
    },
  };
}
