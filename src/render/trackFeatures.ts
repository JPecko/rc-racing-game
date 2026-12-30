import * as THREE from 'three';
import type { Track } from '../track/track';
import { kerbProfile, kerbTaper } from '../track/kerbProfile';
import { NO_TILE_GLSL } from './fx/noTile';
import { FX } from './fx/settings';
import { bindTuning, TRACK } from './light/materialPhys';

/**
 * Corretores (riscas vermelhas/brancas no interior das curvas), por cima do piso.
 * As zonas de piso (também as laterais) vêm pintadas no próprio piso (trackMesh.ts).
 *
 * Geometria: o perfil transversal de `kerbProfile` (rampa curta do lado da pista, topo
 * quase plano a descair para fora), à altura da disciplina, e rampas nas pontas — o
 * mesmo que a física sente (physics/kerbRide.ts), por isso as rodas assentam nele.
 *
 * Material: tinta de estrada sobre betão — mais lisa e brilhante do que o asfalto
 * (rugosidade ~0,4), branco ~0,74 de albedo e vermelho de pigmento. As riscas saem do
 * shader (nítidas a qualquer distância). Com `FX.trackWear` o corretor fica usado:
 *  - lascas de tinta (vê-se o betão), sobretudo na aresta que os pneus atacam
 *  - borracha dos pneus em riscos ao comprido e um véu escuro na zona de ataque
 *  - terra e pó junto à borda de fora, tinta desbotada aos bocados
 */

/** colunas do perfil (0 = borda de dentro, 1 = de fora); a última desce ao chão (face de fora) */
const PROFILE_U = [0, 0.04, 0.08, 0.12, 0.16, 0.2, 0.35, 0.5, 0.65, 0.8, 0.92, 1];
/** acima do piso (o piso da pista está a +2 mm) */
const BASE_Y = 0.0028;

export function buildTrackFeatures(track: Track): THREE.Group {
  const g = new THREE.Group();
  if (track.kerbs.length === 0) return g;
  const n = track.count;
  const spacing = track.length / n;
  const H = track.disc.track.kerbHeight;
  const w = track.disc.track.kerbWidth;
  const taper = kerbTaper(track);
  const pos: number[] = [];
  const uv: number[] = [];
  const ind: number[] = [];
  const cols = PROFILE_U.length + 1;

  for (const k of track.kerbs) {
    const lat0 = (track.halfWidth - w) * k.side;
    const lat1 = track.halfWidth * k.side;
    const idx: number[] = [];
    for (let i = k.from; i !== k.to; i = (i + 1) % n) idx.push(i);
    idx.push(k.to);
    const base = pos.length / 3;
    let along = 0;
    idx.forEach((i, r) => {
      if (r > 0) along += spacing;
      const lx = track.leftX(i);
      const lz = track.leftZ(i);
      const tp = taper[i] ?? 0;
      for (let c = 0; c < cols; c++) {
        const u = c < PROFILE_U.length ? PROFILE_U[c] : 1;
        // a coluna extra é o pé da face de fora (no chão)
        const h = c < PROFILE_U.length && u < 1 ? kerbProfile(u) * H * tp : c === PROFILE_U.length - 1 ? 0.85 * H * tp : 0;
        const lat = lat0 + (lat1 - lat0) * u;
        pos.push(track.px[i] + lx * lat, track.py[i] + BASE_Y + h, track.pz[i] + lz * lat);
        uv.push(along, c < PROFILE_U.length ? u : 1.04);
      }
    });
    for (let r = 0; r < idx.length - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = base + r * cols + c;
        const b = a + cols;
        // a frente dos triângulos para cima (as colunas vão para a esquerda no lado +1 e
        // para a direita no -1); com DoubleSide, a face de trás inverte a normal e o
        // corretor ficava escuro
        if (k.side > 0) ind.push(a, b, a + 1, a + 1, b, b + 1);
        else ind.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(ind);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ roughness: 0.42, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  bindTuning(mat, (m) => (m.roughness = TRACK.kerbRough.value));
  patchKerbMaterial(mat, track.disc.audio.kerbStripe / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  g.add(mesh);
  return g;
}

function patchKerbMaterial(mat: THREE.MeshStandardMaterial, stripe: number): void {
  const uniforms = {
    uKerbRed: { value: new THREE.Color('#c8352e') },
    uKerbWhite: { value: new THREE.Color('#dedcd6') },
    // m por risca: metade do ciclo do "trrr" do som (RC: 0,25 m; kart: 0,5 m)
    uKerbStripe: { value: stripe },
  };
  const wear = FX.trackWear;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vKerbUv;\nvarying vec2 vKerbXZ;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvKerbUv = uv;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvKerbXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec2 vKerbUv;
        varying vec2 vKerbXZ;
        uniform vec3 uKerbRed;
        uniform vec3 uKerbWhite;
        uniform float uKerbStripe;
        float kerbRough = 0.42;
        ${NO_TILE_GLSL}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        {
          // riscas: onda triangular ao longo do corretor, antisserrilhada
          float sp = vKerbUv.x / uKerbStripe * 0.5;
          float tri = abs(fract(sp) - 0.5) * 2.0;
          float aa = fwidth(sp) * 2.0 + 1e-4;
          float red = smoothstep(0.5 - aa, 0.5 + aa, tri);
          vec3 col = mix(uKerbWhite, uKerbRed, red);
          float v = vKerbUv.y;
          ${
            wear
              ? `vec2 xz = vKerbXZ;
          float chipWear = 0.18 + 0.55 * (1.0 - smoothstep(0.05, 0.3, v)) + 0.3 * smoothstep(0.92, 1.0, v) + 0.25 * (ntNoise(xz * 0.4) - 0.5);
          float cn = ntNoise(xz * 7.0) * 0.55 + ntNoise(xz * 23.0) * 0.3 + ntNoise(xz * 61.0) * 0.15;
          float ca = fwidth(cn) + 1e-4;
          float chip = 1.0 - smoothstep(chipWear * 0.62 - ca, chipWear * 0.62 + ca, cn);
          vec3 concrete = vec3(0.3, 0.29, 0.27) * (0.85 + 0.3 * ntNoise(xz * 13.0));
          // tinta desbotada aos bocados
          col *= 0.88 + 0.12 * ntNoise(xz * 1.3);
          col = mix(col, vec3(dot(col, vec3(0.333))), 0.12);
          col = mix(col, concrete, chip);
          // borracha: riscos ao comprido e um véu na zona de ataque
          float rs = ntNoise(vec2(vKerbUv.x * 0.5, v * 14.0)) * 0.7 + ntNoise(vec2(vKerbUv.x * 1.7, v * 40.0)) * 0.3;
          float rubber = smoothstep(0.55, 0.75, rs) * (1.0 - smoothstep(0.35, 0.8, v)) * (0.6 + 0.4 * ntNoise(xz * 0.15 + 3.0));
          rubber = max(rubber, 0.25 * (1.0 - smoothstep(0.0, 0.5, v)));
          col = mix(col, vec3(0.02), rubber * 0.75);
          // terra e pó junto à borda de fora e em manchas
          float dirt = smoothstep(0.75, 1.0, v) * 0.5 + smoothstep(0.6, 0.85, ntNoise(xz * 0.5 + 11.0)) * 0.3;
          col = mix(col, vec3(0.16, 0.13, 0.09), dirt * 0.6);
          kerbRough = mix(mix(roughness, 0.85, chip), 0.75, rubber);
          kerbRough = mix(kerbRough, 0.95, dirt * 0.6);`
              : 'kerbRough = roughness;'
          }
          diffuseColor.rgb = col;
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = kerbRough;');
  };
  mat.customProgramCacheKey = () => (wear ? 'kerb-v2-wear' : 'kerb-v2');
}
