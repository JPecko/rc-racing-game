import * as THREE from 'three';
import { canvasTexture, makeCanvas, mulberry32 } from '../textures';

/**
 * Materiais do carro.
 *
 * - Pintura: verniz (clearcoat) liso por cima de uma base metalizada com
 *   flocos de alumínio. Os flocos são células 3D em espaço do objeto (≈0,35 mm à
 *   escala 1/10), cada um com uma inclinação aleatória da normal, rugosidade
 *   baixa e metalicidade total: brilham um a um quando ficam alinhados com o sol
 *   ou com o reflexo do céu e "piscam" quando a câmara ou o carro se mexem. Só a
 *   normal da base é perturbada — o verniz usa a normal original, por isso o
 *   reflexo por cima continua liso como um espelho. Para não cintilar como ruído
 *   quando um floco fica mais pequeno do que um píxel, o tamanho das células
 *   cresce por oitavas com a distância (como um mipmap) e o efeito desvanece até
 *   ao valor médio da pintura metalizada.
 *   Os autocolantes (mapa com alfa) ficam por baixo do verniz e sem flocos.
 * - Peças: cor e PBR (rugosidade, metalicidade) por vértice, para juntar
 *   plástico, alumínio anodizado, molas, borracha e cabos numa só chamada.
 * - Fibra de carbono: textura de sarja 2×2 gerada em canvas.
 */

// ---------------------------------------------------------------------------
// Pintura com flocos

const FLAKE_PARS_VERTEX = /* glsl */ `
varying vec3 vFlakePos;
varying vec3 vFlakeT;
`;

const FLAKE_PARS_FRAGMENT = /* glsl */ `
varying vec3 vFlakePos;
varying vec3 vFlakeT;
uniform float uFlakeCell;
uniform float uFlakeAmount;

// hash 3D → 3D (Dave Hoskins), estável em precisão média para |p| < ~10^4
vec3 flakeHash( vec3 p ) {
  p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
  p += dot( p, p.yxz + 33.33 );
  return fract( ( p.xxy + p.yxx ) * p.zyx );
}

// x,y: inclinação do floco (-1..1); z: máscara (1 dentro do floco)
vec3 flakeAt( vec3 p, float cell ) {
  vec3 q = p / cell;
  vec3 id = floor( q );
  vec3 f = q - id;
  vec3 h = flakeHash( id + 13.7 );
  vec3 c = 0.28 + 0.44 * h;
  float d = length( f - c );
  vec3 h2 = flakeHash( id.zxy + 71.3 );
  float m = ( 1.0 - smoothstep( 0.2, 0.27, d ) ) * step( 0.35, h2.z );
  return vec3( h2.xy * 2.0 - 1.0, m );
}
`;

export interface PaintOptions {
  color: THREE.ColorRepresentation;
  decals: THREE.Texture | null;
  /** tamanho de cada floco (m, espaço do objeto) */
  flakeCell?: number;
}

/** pintura metalizada com verniz e flocos (carro do jogador) */
export function createPaintMaterial(o: PaintOptions): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: o.color,
    // valores "médios" da pintura metalizada vista ao longe; os flocos e o
    // ligante à volta deles afastam-se daqui quando se vêem de perto
    metalness: 0.5,
    roughness: 0.36,
    clearcoat: 1,
    clearcoatRoughness: 0.035,
    map: o.decals,
    side: THREE.DoubleSide, // o lexan é uma casca aberta por baixo e atrás
  });
  const uniforms = {
    uFlakeCell: { value: o.flakeCell ?? 0.00035 },
    uFlakeAmount: { value: 1 },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${FLAKE_PARS_VERTEX}`)
      .replace(
        '#include <defaultnormal_vertex>',
        `#include <defaultnormal_vertex>
        {
          vec3 flakeRef = abs( objectNormal.y ) < 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 );
          vFlakeT = normalMatrix * normalize( cross( objectNormal, flakeRef ) );
        }`,
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlakePos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FLAKE_PARS_FRAGMENT}`)
      // o mapa é um autocolante por cima da cor: onde é transparente vê-se a pintura
      .replace(
        '#include <map_fragment>',
        `float decalA = 0.0;
        #ifdef USE_MAP
          vec4 decal = texture2D( map, vMapUv );
          decalA = decal.a;
          diffuseColor.rgb = mix( diffuseColor.rgb, decal.rgb, decalA );
        #endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // nível de detalhe: células ≥ ~2 píxeis, com transição suave entre oitavas
          float fw = max( length( fwidth( vFlakePos ) ), 1e-7 );
          float lod = max( 0.0, log2( fw * 2.0 / uFlakeCell ) );
          float l0 = floor( lod );
          float lt = lod - l0;
          vec3 fa = flakeAt( vFlakePos, uFlakeCell * exp2( l0 ) );
          vec3 fb = flakeAt( vFlakePos, uFlakeCell * exp2( l0 + 1.0 ) );
          vec3 fl = mix( fa, fb, lt );
          float vis = uFlakeAmount * ( 1.0 - decalA ) * clamp( 1.0 - lod * 0.22, 0.0, 1.0 );
          // base tangente estável (presa ao objeto) para orientar a inclinação
          vec3 ft = normalize( vFlakeT - dot( vFlakeT, normal ) * normal + 1e-6 );
          vec3 fbt = cross( normal, ft );
          float m = fl.z * vis;
          normal = normalize( normal + ( fl.x * ft + fl.y * fbt ) * 0.28 * m );
          // floco: alumínio polido; ligante: pigmento menos metálico e mais baço
          float binder = vis * ( 1.0 - fl.z );
          metalnessFactor = mix( metalnessFactor, 1.0, m );
          metalnessFactor = mix( metalnessFactor, metalnessFactor * 0.45, binder );
          roughnessFactor = mix( roughnessFactor, 0.2, m );
          roughnessFactor = mix( roughnessFactor, roughnessFactor + 0.1, binder );
          diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 0.88 + 0.12, m );
          // autocolantes: tinta lisa, não metálica
          metalnessFactor = mix( metalnessFactor, 0.0, decalA );
          roughnessFactor = mix( roughnessFactor, 0.4, decalA );
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'car-paint-flakes';
  return mat;
}

/** pintura simples e translúcida para o fantasma (sem flocos nem verniz) */
export function createGhostPaint(color: THREE.ColorRepresentation): THREE.MeshStandardMaterial {
  return ghostify(new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide }));
}

/** torna um material translúcido (fantasma) */
export function ghostify<T extends THREE.Material>(m: T): T {
  m.transparent = true;
  m.opacity = 0.35;
  m.depthWrite = false;
  return m;
}

// ---------------------------------------------------------------------------
// Peças com cor e PBR por vértice

export function createPartsMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 pbr;\nvarying vec2 vPbr;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = pbr;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPbr;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * vPbr.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vPbr.y;');
  };
  mat.customProgramCacheKey = () => 'car-parts-pbr';
  return mat;
}

// ---------------------------------------------------------------------------
// Fibra de carbono

/** tecido de sarja 2×2 (8 fios por lado); um ciclo da textura = `tile` metros */
export function carbonTexture(): THREE.CanvasTexture {
  const S = 256;
  const N = 8;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d')!;
  const cell = S / N;
  const rnd = mulberry32(5);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      // sarja: o fio por cima alterna a cada 2 células, com desvio de 1 por fila
      const warp = ((i + j) >> 1) % 2 === 0;
      const x = i * cell;
      const y = j * cell;
      const g = warp ? ctx.createLinearGradient(x, y, x + cell, y) : ctx.createLinearGradient(x, y, x, y + cell);
      const base = 14 + rnd() * 5;
      g.addColorStop(0, `rgb(${base},${base},${base + 2})`);
      g.addColorStop(0.5, `rgb(${base + 26},${base + 27},${base + 30})`);
      g.addColorStop(1, `rgb(${base},${base},${base + 2})`);
      ctx.fillStyle = g;
      ctx.fillRect(x, y, cell, cell);
      // fibras finas ao longo do fio
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 1;
      for (let k = 1; k < 6; k++) {
        ctx.beginPath();
        if (warp) {
          ctx.moveTo(x, y + (k * cell) / 6);
          ctx.lineTo(x + cell, y + (k * cell) / 6);
        } else {
          ctx.moveTo(x + (k * cell) / 6, y);
          ctx.lineTo(x + (k * cell) / 6, y + cell);
        }
        ctx.stroke();
      }
    }
  }
  const tex = canvasTexture(c, true);
  return tex;
}

export function createCarbonMaterial(): THREE.MeshPhysicalMaterial {
  const map = carbonTexture();
  // UV das chapas extrudidas = coordenadas em metros; um ciclo ≈ 1,6 cm (fios de ~2 mm)
  map.repeat.set(1 / 0.016, 1 / 0.016);
  return new THREE.MeshPhysicalMaterial({
    map,
    color: '#ffffff',
    roughness: 0.42,
    metalness: 0.15,
    clearcoat: 0.35,
    clearcoatRoughness: 0.15,
  });
}

export function createRubberMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: '#1a1a1a', roughness: 0.9, metalness: 0 });
}
