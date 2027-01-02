import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { tune } from '../kart/tuning';
import { FX } from '../fx/settings';
import { INDOOR } from '../light/hallLight';
import type { PostContext, PostEffect, PostFrame } from './types';

/** amostras da oclusão e passos das sombras de contacto (fixos no shader) */
const AO_SAMPLES = 10;
const CS_STEPS = 10;

const P = {
  aoStrength: tune('luz do cockpit', 'AO: força', 1.1, 0, 2.5, 0.01),
  aoRadius: tune('luz do cockpit', 'AO: raio (m)', 0.05, 0.01, 0.15, 0.001),
  csStrength: tune('luz do cockpit', 'contacto: força', 0.35, 0, 1, 0.01),
  csLength: tune('luz do cockpit', 'contacto: comprimento (m)', 0.08, 0.01, 0.3, 0.005),
  csThickness: tune('luz do cockpit', 'contacto: espessura (m)', 0.035, 0.005, 0.15, 0.001),
  nearFade: tune('luz do cockpit', 'só até (m)', 2.2, 0.8, 5, 0.05),
  visorGlare: tune('luz do cockpit', 'viseira: brilho do sol', 0.05, 0, 0.3, 0.005),
  /** com o AO/contacto da cena toda (Alto, light/aoPass.ts) o cockpit já tem os dele: este fica só como detalhe fino */
  withScreenLight: tune('luz do cockpit', 'AO/contacto com AO geral (×)', 0.4, 0, 1, 0.01),
};

/** intensidade do sol para a qual o brilho da viseira foi afinado (a luz antiga, antes das unidades físicas) */
const GLARE_SUN_REF = 2.6;

/** ?cockpitlight=ao|cs|off: só a oclusão / só as sombras de contacto (a branco) ou desligado (comparar) */
const MODE = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('cockpitlight');

const CockpitLightShader = {
  name: 'CockpitLightShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    proj: { value: new THREE.Matrix4() },
    projInv: { value: new THREE.Matrix4() },
    camWorld: { value: new THREE.Matrix4() },
    sunView: { value: new THREE.Vector3(0, 1, 0) },
    sunWorld: { value: new THREE.Vector3(0, 1, 0) },
    sunColor: { value: new THREE.Color('#fff1dc') },
    resolution: { value: new THREE.Vector2(1, 1) },
    aoStrength: { value: 0.5 },
    aoRadius: { value: 0.045 },
    csStrength: { value: 0.35 },
    csLength: { value: 0.08 },
    csThickness: { value: 0.035 },
    nearFade: { value: 2.2 },
    visorGlare: { value: 0.05 },
    debugMode: { value: 0 },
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
    uniform mat4 proj;
    uniform mat4 projInv;
    uniform mat4 camWorld;
    uniform vec3 sunView;
    uniform vec3 sunWorld;
    uniform vec3 sunColor;
    uniform vec2 resolution;
    uniform float aoStrength;
    uniform float aoRadius;
    uniform float csStrength;
    uniform float csLength;
    uniform float csThickness;
    uniform float nearFade;
    uniform float visorGlare;
    uniform int debugMode;
    varying vec2 vUv;

    vec3 viewPos(vec2 uv) {
      float d = texture2D(tDepth, uv).x;
      vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
      return p.xyz / p.w;
    }

    // ruído por píxel (interleaved gradient noise): roda as amostras, sem padrão visível
    float ign(vec2 px) {
      return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;

      // viseira: véu do sol (dispersão na viseira, com riscos finos) quando o sol está perto da vista
      vec4 vp = projInv * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
      vec3 dirW = normalize((camWorld * vec4(vp.xyz / vp.w, 0.0)).xyz);
      float cs = max(0.0, dot(dirW, sunWorld));
      if (visorGlare > 0.0 && cs > 0.5) {
        vec2 px = vUv * resolution;
        // riscos: ruído esticado numa direção (o pano a limpar a viseira)
        float scratch = 0.85 + 0.3 * fract(sin(dot(floor(px * vec2(0.02, 1.0) + vec2(0.0, px.x * 0.31)), vec2(12.9898, 78.233))) * 43758.5453);
        col += sunColor * visorGlare * pow(cs, 8.0) * scratch;
      }

      float depth = texture2D(tDepth, vUv).x;
      if (depth >= 1.0) { gl_FragColor = vec4(col, base.a); return; }
      vec3 P = viewPos(vUv);
      float z = -P.z;
      float near = 1.0 - smoothstep(nearFade * 0.7, nearFade, z);
      if (near <= 0.0) { gl_FragColor = vec4(col, base.a); return; }

      // normal pela profundidade: do lado com a diferença menor (sem halos nas silhuetas)
      vec2 px1 = 1.0 / resolution;
      vec3 r = viewPos(vUv + vec2(px1.x, 0.0)) - P;
      vec3 l = P - viewPos(vUv - vec2(px1.x, 0.0));
      vec3 u = viewPos(vUv + vec2(0.0, px1.y)) - P;
      vec3 d = P - viewPos(vUv - vec2(0.0, px1.y));
      vec3 dx = abs(r.z) < abs(l.z) ? r : l;
      vec3 dy = abs(u.z) < abs(d.z) ? u : d;
      vec3 N = normalize(cross(dx, dy));
      if (dot(N, P) > 0.0) N = -N;

      float noise = ign(gl_FragCoord.xy);

      // oclusão ambiente (horizonte por cosseno, estilo Alchemy) num raio de alguns cm
      float ao = 1.0;
      float rPx = aoRadius * proj[1][1] * 0.5 * resolution.y / z;
      if (aoStrength > 0.0 && rPx > 2.0) {
        float occ = 0.0;
        float ang = noise * 6.2831853;
        for (int i = 0; i < ${AO_SAMPLES}; i++) {
          float t = (float(i) + 0.5) / float(${AO_SAMPLES});
          float a = ang + float(i) * 2.3999632;
          vec2 off = vec2(cos(a), sin(a)) * sqrt(t) * min(rPx, 80.0) / resolution;
          vec3 v = viewPos(vUv + off) - P;
          float vv = dot(v, v);
          // só o que está a menos de ~2 raios conta (o fundo longe não faz halo); as
          // diferenças de 2–3 mm (autocolantes, costuras) não contam
          float w = 1.0 - smoothstep(aoRadius * aoRadius, 6.0 * aoRadius * aoRadius, vv);
          occ += w * max(0.0, dot(v, N) - 0.003 - 0.004 * z) / sqrt(vv + 1e-6);
        }
        ao = 1.0 - aoStrength * clamp(occ / float(${AO_SAMPLES}), 0.0, 1.0);
      }

      // sombras de contacto: anda alguns cm para o sol na profundidade do ecrã
      float shadow = 1.0;
      if (csStrength > 0.0 && dot(N, sunView) > 0.05) {
        float stepLen = csLength / float(${CS_STEPS});
        vec3 q = P + N * 0.002 * z;
        for (int j = 0; j < ${CS_STEPS}; j++) {
          vec3 Q = q + sunView * stepLen * (float(j) + noise);
          vec4 c = proj * vec4(Q, 1.0);
          vec2 uvQ = c.xy / c.w * 0.5 + 0.5;
          if (uvQ.x < 0.0 || uvQ.y < 0.0 || uvQ.x > 1.0 || uvQ.y > 1.0) break;
          float sz = viewPos(uvQ).z;
          float dz = sz - Q.z;
          if (dz > 0.002 && dz < csThickness) {
            shadow = 1.0 - csStrength * (1.0 - float(j) / float(${CS_STEPS}));
            break;
          }
        }
      }

      float k = mix(1.0, ao * shadow, near);
      if (debugMode == 1) col = vec3(mix(1.0, ao, near));
      else if (debugMode == 2) col = vec3(mix(1.0, shadow, near));
      else if (debugMode == 3) col = N * 0.5 + 0.5;
      else col *= k;
      gl_FragColor = vec4(col, base.a);
    }`,
};

/**
 * Luz do cockpit na câmara de bordo (só aí; nas outras câmaras o passe está
 * desligado e não custa nada): oclusão ambiente à volta do cubo do volante, dos
 * suportes do painel e das articulações, sombras de contacto entre as peças que
 * se tocam (luvas no aro, braços no fato) e um véu leve do sol na viseira do
 * capacete quando se conduz de frente para ele.
 *
 * Tudo a partir da profundidade da cena (sem render extra): a oclusão e as
 * sombras só se calculam nos píxeis a menos de ~2 m (o cockpit); o resto sai
 * logo após a primeira leitura. Custo: 10 + 10 leituras de profundidade por
 * píxel do cockpit.
 */
export function createCockpitLight(ctx: PostContext): PostEffect {
  const pass = new ShaderPass(CockpitLightShader);
  const u = pass.uniforms as typeof CockpitLightShader.uniforms;
  u.tDepth.value = ctx.depthTexture;
  u.proj.value = ctx.camera.projectionMatrix;
  u.projInv.value = ctx.camera.projectionMatrixInverse;
  u.camWorld.value = ctx.camera.matrixWorld;
  u.sunWorld.value.copy(ctx.sunDir).normalize();
  u.debugMode.value = MODE === 'ao' ? 1 : MODE === 'cs' ? 2 : MODE === 'n' ? 3 : 0;
  const size = ctx.renderer.getDrawingBufferSize(new THREE.Vector2());
  u.resolution.value.copy(size);
  pass.enabled = false;
  // o sol da cena (cor e intensidade físicas, da LightRig): a primeira direcional (as cascatas
  // vêm depois dela); num pavilhão inteiro fica com intensidade 0 — escolhê-la só pela
  // intensidade deixava a cor de série (branca) e a viseira "brilhava" lá dentro
  let sun: THREE.DirectionalLight | null = null;
  ctx.scene.traverse((o) => {
    const l = o as THREE.DirectionalLight;
    if (!sun && l.isDirectionalLight) sun = l;
  });
  const general = FX.ssao || FX.contactShadows;
  return {
    pass,
    update(frame: PostFrame) {
      pass.enabled = frame.onboard && MODE !== 'off';
      if (!pass.enabled) return;
      ctx.camera.updateMatrixWorld();
      u.sunView.value.copy(ctx.sunDir).transformDirection(ctx.camera.matrixWorldInverse);
      const sl = sun as THREE.DirectionalLight | null;
      // dentro de um pavilhão a cobertura tapa o sol
      if (sl) u.sunColor.value.copy(sl.color).multiplyScalar((sl.intensity / GLARE_SUN_REF) * (1 - INDOOR.mix));
      else u.sunColor.value.setRGB(0, 0, 0);
      const k = general ? P.withScreenLight.value : 1;
      u.aoStrength.value = P.aoStrength.value * k;
      u.aoRadius.value = P.aoRadius.value;
      u.csStrength.value = P.csStrength.value * k;
      u.csLength.value = P.csLength.value;
      u.csThickness.value = P.csThickness.value;
      u.nearFade.value = P.nearFade.value;
      u.visorGlare.value = P.visorGlare.value;
    },
    setSize(w: number, h: number) {
      u.resolution.value.set(w, h);
    },
    dispose() {
      pass.dispose();
    },
  };
}
