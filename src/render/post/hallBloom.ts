import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { INDOOR } from '../light/hallLight';
import { tune } from '../kart/tuning';
import type { PostContext, PostEffect } from './types';

/**
 * Brilho à volta das luminárias nos pavilhões (fase 7, docs/plano-iluminacao-indoor.md).
 * Nas fontes muito mais claras do que o branco da exposição, a lente e o olho espalham um
 * pouco da luz à volta: é o *veiling glare*.
 *  - Só as fontes passam: o limiar é relativo à exposição (`threshold` × o branco).
 *  - Pouca energia, sem halo geral.
 *  - Só dentro: ao ar livre o jogo continua sem bloom (toneMapping.ts). No Montijo acende
 *    com a mistura interior/exterior.
 */
export const HALL_BLOOM = {
  strength: tune('luz · pavilhão', 'brilho das fontes (bloom): força', 0.004, 0, 0.1, 0.001),
  radius: tune('luz · pavilhão', 'brilho das fontes (bloom): raio', 0.15, 0, 1, 0.05),
  threshold: tune('luz · pavilhão', 'brilho das fontes (bloom): limiar (× branco)', 12, 1, 100, 1),
};

export function createHallBloom(ctx: PostContext): PostEffect {
  const size = ctx.renderer.getDrawingBufferSize(new THREE.Vector2());
  const pass = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0, HALL_BLOOM.radius.value, 1e9);
  pass.enabled = false;
  return {
    pass,
    update() {
      const k = INDOOR.mix;
      pass.enabled = k > 0.01 && HALL_BLOOM.strength.value > 0;
      if (!pass.enabled) return;
      // o branco da câmara no buffer HDR (antes da exposição)
      const white = 1 / Math.max(1e-6, ctx.renderer.toneMappingExposure);
      pass.threshold = HALL_BLOOM.threshold.value * white;
      pass.strength = HALL_BLOOM.strength.value * k;
      pass.radius = HALL_BLOOM.radius.value;
    },
    setSize(w, h) {
      pass.setSize(w / 2, h / 2);
    },
    dispose() {
      pass.dispose();
    },
  };
}
