import * as THREE from 'three';

/** fatias e passos (por lado) do GTAO; passos das sombras de contacto */
export const AO_SLICES = 3;
export const AO_STEPS = 4;
export const CONTACT_STEPS = 12;

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
  }`;

/**
 * Oclusão ambiente (GTAO, Jimenez et al. 2016 — a versão do XeGTAO) e sombras de
 * contacto, à meia resolução, a partir da pré-passagem de profundidade e
 * normais. Saída RGBA16F: R = visibilidade ambiente (1 = céu todo à vista),
 * G = sombra de contacto do sol (1 = sem sombra), B = profundidade de vista (m;
 * 6e4 no céu (meio float)), para o desruído e o upsampling bilateral nos materiais.
 *
 * GTAO: em cada fatia (direção no ecrã) procura o horizonte dos dois lados num
 * raio fixo em metros, e integra analiticamente a visibilidade com o peso do
 * cosseno em relação à normal projetada — é a fração da luz difusa do céu que
 * chega, não um escurecimento artístico. O ruído (rotação das fatias e
 * desfasamento dos passos) é um padrão 4×4 que o desruído 4×4 apaga.
 *
 * Contacto: anda alguns centímetros do ponto para o sol na profundidade do
 * ecrã; se o raio passa por trás de uma superfície (mais perto da câmara, mas
 * não mais do que a espessura), está à sombra. Apanha o que o mapa de sombras
 * não resolve: o pneu no asfalto, as mãos no volante, suspensões, corretores.
 */
export function createAoMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'LightBufferAO',
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDepth: { value: null },
      tNormal: { value: null },
      proj: { value: new THREE.Matrix4() },
      projInv: { value: new THREE.Matrix4() },
      res: { value: new THREE.Vector2(1, 1) },
      aoOn: { value: 1 },
      radius: { value: 0.25 },
      maxPx: { value: 48 },
      csOn: { value: 1 },
      sunView: { value: new THREE.Vector3(0, 1, 0) },
      csStrength: { value: 0.85 },
      csLength: { value: 0.06 },
      csThickness: { value: 0.03 },
      csFade: { value: new THREE.Vector2(3, 6) },
    },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tDepth;
      uniform sampler2D tNormal;
      uniform mat4 proj;
      uniform mat4 projInv;
      uniform vec2 res;
      uniform float aoOn;
      uniform float radius;
      uniform float maxPx;
      uniform float csOn;
      uniform vec3 sunView;
      uniform float csStrength;
      uniform float csLength;
      uniform float csThickness;
      uniform vec2 csFade;
      varying vec2 vUv;

      #define PI 3.14159265
      #define HALF_PI 1.5707963

      vec3 viewPosD( vec2 uv, float d ) {
        // céu: um ponto muito longe (o plano distante dá w = 0 → NaN)
        if ( d >= 1.0 ) return vec3( 0.0, 0.0, -1e6 );
        vec4 p = projInv * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
        return p.xyz / p.w;
      }
      vec3 viewPos( vec2 uv ) {
        return viewPosD( uv, texture2D( tDepth, uv ).x );
      }
      float fastAcos( float x ) {
        float a = abs( x );
        float r = ( -0.156583 * a + HALF_PI ) * sqrt( 1.0 - a );
        return x >= 0.0 ? r : PI - r;
      }

      float gtao( vec3 P, vec3 N, float n1, float n2 ) {
        float z = -P.z;
        float rPx = radius * proj[ 1 ][ 1 ] * 0.5 * res.y / z;
        if ( rPx < 1.0 ) return 1.0;
        rPx = min( rPx, maxPx );
        // os ocluidores a mais de ~0,4 raio para lá do raio deixam de contar (sem halos do fundo)
        float range = 0.615 * radius;
        float fMul = -1.0 / range;
        float fAdd = ( radius - range ) / range + 1.0;
        vec3 V = normalize( -P );
        float vis = 0.0;
        for ( int s = 0; s < ${AO_SLICES}; s ++ ) {
          float phi = ( float( s ) + n1 ) * PI / float( ${AO_SLICES} );
          vec2 omega = vec2( cos( phi ), sin( phi ) );
          vec3 dirV = vec3( omega, 0.0 );
          vec3 ortho = dirV - dot( dirV, V ) * V;
          vec3 axis = normalize( cross( ortho, V ) );
          vec3 projN = N - axis * dot( N, axis );
          float projLen = length( projN ) + 1e-5;
          float sgn = dot( ortho, projN ) >= 0.0 ? 1.0 : -1.0;
          float cosN = clamp( dot( projN, V ) / projLen, 0.0, 1.0 );
          float n = sgn * fastAcos( cosN );
          float low0 = cos( n + HALF_PI );
          float low1 = cos( n - HALF_PI );
          float h0 = low0;
          float h1 = low1;
          for ( int j = 0; j < ${AO_STEPS}; j ++ ) {
            float t = ( float( j ) + n2 ) / float( ${AO_STEPS} );
            t = t * t;
            vec2 off = omega * max( t * rPx, float( j ) + 1.0 ) / res;
            vec3 d0 = viewPos( vUv + off ) - P;
            vec3 d1 = viewPos( vUv - off ) - P;
            float l0 = length( d0 );
            float l1 = length( d1 );
            float c0 = mix( low0, dot( d0, V ) / max( l0, 1e-5 ), clamp( l0 * fMul + fAdd, 0.0, 1.0 ) );
            float c1 = mix( low1, dot( d1, V ) / max( l1, 1e-5 ), clamp( l1 * fMul + fAdd, 0.0, 1.0 ) );
            h0 = max( h0, c0 );
            h1 = max( h1, c1 );
          }
          float a0 = -fastAcos( clamp( h1, -1.0, 1.0 ) );
          float a1 = fastAcos( clamp( h0, -1.0, 1.0 ) );
          a0 = n + max( a0 - n, -HALF_PI );
          a1 = n + min( a1 - n, HALF_PI );
          float sn = sin( n );
          float i0 = ( cosN + 2.0 * a0 * sn - cos( 2.0 * a0 - n ) ) * 0.25;
          float i1 = ( cosN + 2.0 * a1 * sn - cos( 2.0 * a1 - n ) ) * 0.25;
          vis += projLen * ( i0 + i1 );
        }
        return clamp( vis / float( ${AO_SLICES} ), 0.03, 1.0 );
      }

      float contactShadow( vec3 P, vec3 N, float n2 ) {
        float z = -P.z;
        float fade = 1.0 - smoothstep( csFade.x, csFade.y, z );
        if ( fade <= 0.0 || dot( N, sunView ) < 0.02 ) return 1.0;
        // tamanho de um texel a esta distância: afasta o início e dá a tolerância da profundidade
        float px = 2.0 * z / ( proj[ 1 ][ 1 ] * res.y );
        vec3 q = P + N * ( 1.5 * px );
        float stepLen = csLength / float( ${CONTACT_STEPS} );
        for ( int j = 0; j < ${CONTACT_STEPS}; j ++ ) {
          vec3 Q = q + sunView * stepLen * ( float( j ) + n2 );
          vec4 c = proj * vec4( Q, 1.0 );
          vec2 uvQ = c.xy / c.w * 0.5 + 0.5;
          if ( uvQ.x < 0.0 || uvQ.y < 0.0 || uvQ.x > 1.0 || uvQ.y > 1.0 ) break;
          float d = texture2D( tDepth, uvQ ).x;
          if ( d >= 1.0 ) continue;
          float dz = -Q.z + viewPosD( uvQ, d ).z;
          if ( dz > 0.75 * px && dz < csThickness + px ) {
            // mais longe do ponto de partida, sombra mais leve (penumbra do disco do sol)
            float k = 1.0 - 0.6 * ( float( j ) + n2 ) / float( ${CONTACT_STEPS} );
            return 1.0 - csStrength * k * fade;
          }
        }
        return 1.0;
      }

      void main() {
        float d = texture2D( tDepth, vUv ).x;
        if ( d >= 1.0 ) { gl_FragColor = vec4( 1.0, 1.0, 6e4, 1.0 ); return; }
        vec3 P = viewPosD( vUv, d );
        vec3 N = normalize( texture2D( tNormal, vUv ).xyz * 2.0 - 1.0 );
        // padrão 4×4 (Bayer + entrelaçado): apagado pelo desruído 4×4
        ivec2 ip = ivec2( gl_FragCoord.xy ) & 3;
        int bi = ( ip.x & 1 ) * 2 + ( ip.y & 1 ) + ( ( ip.x >> 1 ) & 1 ) * 8 + ( ( ip.y >> 1 ) & 1 ) * 4;
        float n1 = ( float( bi ) + 0.5 ) / 16.0;
        float n2 = ( float( ( bi * 7 + 3 ) & 15 ) + 0.5 ) / 16.0;
        float ao = aoOn > 0.5 ? gtao( P, N, n1, n2 ) : 1.0;
        float cs = csOn > 0.5 ? contactShadow( P, N, n2 ) : 1.0;
        gl_FragColor = vec4( ao, cs, -P.z, 1.0 );
      }`,
  });
}

/**
 * Desruído 4×4 à meia resolução, pesado pela profundidade (não mistura um
 * objeto com o fundo). Mantém a profundidade do centro no canal B.
 */
export function createDenoiseMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'LightBufferDenoise',
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tAo: { value: null },
      size: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tAo;
      uniform vec2 size;
      varying vec2 vUv;
      void main() {
        ivec2 c = ivec2( gl_FragCoord.xy );
        ivec2 hs = ivec2( size ) - 1;
        vec4 m = texelFetch( tAo, c, 0 );
        float z = m.b;
        if ( z > 5e4 ) { gl_FragColor = m; return; }
        float tol = 0.02 * z + 0.004;
        vec2 sum = vec2( 0.0 );
        float wsum = 0.0;
        for ( int j = -2; j < 2; j ++ ) {
          for ( int i = -2; i < 2; i ++ ) {
            vec4 t = texelFetch( tAo, clamp( c + ivec2( i, j ), ivec2( 0 ), hs ), 0 );
            float w = exp( -abs( t.b - z ) / tol );
            sum += t.rg * w;
            wsum += w;
          }
        }
        gl_FragColor = vec4( sum / max( wsum, 1e-4 ), z, 1.0 );
      }`,
  });
}
