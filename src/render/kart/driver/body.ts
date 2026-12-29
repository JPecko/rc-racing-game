import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { KartAnchors } from '../rig';
import { type Finish, SkinBuilder, V3, lerp, limbRings, loftUV, roundedPath, smoothstep, sring } from './mesh';
import type { Persona } from './persona';
import { ARMS, BONE, type DriverPose, LEGS } from './pose';

/**
 * Geometria do piloto, modelada na pose de repouso (referencial do kart):
 *  - fato (uma malha com esqueleto, UV do atlas do fato): tronco, braços,
 *    pernas e a gola/balaclava; secções anatómicas de um adulto de ~1,75 m
 *    sentado num kart (costas a ~20°, joelhos abertos e altos, cotovelos
 *    dobrados), com folga de tecido
 *  - equipamento (outra malha com esqueleto, cor/PBR por vértice e UV métrico
 *    para o grão do couro): luvas com os dedos à volta do aro, punhos por cima
 *    das mangas, botas baixas com a tira no peito do pé e sola de borracha,
 *    colar de proteção do pescoço
 *  - capacete (sem esqueleto, segue o osso da cabeça): casca com queixeira e
 *    rebordo, viseira, e os detalhes (vedante da viseira, pivôs, entradas de
 *    ar, aileron, almofada do pescoço)
 */

/** retângulos do atlas do fato (u0, v0, u1, v1), com margem (mipmaps) — as texturas em textures.ts usam os mesmos */
const M_ = 0.004;
const inset = (r: [number, number, number, number]): [number, number, number, number] => [r[0] + M_, r[1] + M_, r[2] - M_, r[3] - M_];
export const ATLAS = {
  torso: inset([0, 0, 0.5, 0.5]),
  arm: [inset([0.5, 0, 0.75, 0.5]), inset([0.75, 0, 1, 0.5])],
  leg: [inset([0, 0.5, 0.25, 1]), inset([0.25, 0.5, 0.5, 1])],
  neck: inset([0.5, 0.5, 0.75, 0.625]),
};

/** v (do atlas) das articulações, para as texturas: ombro → cotovelo → pulso, anca → joelho → tornozelo */
export const ATLAS_V = { elbow: 0.56, knee: 0.53 };

/** cores do equipamento */
const GLOVE: Finish = ['#1b1c20', 0.62, 0];
const SUEDE: Finish = ['#46484d', 0.95, 0];
const BOOT: Finish = ['#17181b', 0.5, 0];
const BOOT_SUEDE: Finish = ['#35373c', 0.92, 0];
const SOLE: Finish = ['#0e0e0f', 0.88, 0];
const FOAM: Finish = ['#1e1f23', 0.9, 0];
const CARBON: Finish = ['#2a2c30', 0.35, 0.2];

export interface DriverGeometry {
  suit: THREE.BufferGeometry;
  gear: THREE.BufferGeometry;
  shell: THREE.BufferGeometry;
  visor: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
}

const Xa = V3(1, 0, 0);
const Ya = V3(0, 1, 0);
const Za = V3(0, 0, 1);

/** l de um ponto (distância ao longo do caminho até ao ponto do caminho mais perto) */
function pathParam(pts: THREE.Vector3[]): (p: THREE.Vector3) => number {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  return (p) => {
    let best = Infinity;
    let l = 0;
    for (let i = 0; i < pts.length; i++) {
      const d = pts[i].distanceToSquared(p);
      if (d < best) {
        best = d;
        l = cum[i];
      }
    }
    return l;
  };
}

/** interpolação linear por nós [x, y] */
function knots(k: [number, number][]): (x: number) => number {
  return (x) => {
    if (x <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) {
      if (x <= k[i][0]) {
        const t = (x - k[i - 1][0]) / (k[i][0] - k[i - 1][0]);
        const s = t * t * (3 - 2 * t);
        return k[i - 1][1] + (k[i][1] - k[i - 1][1]) * s;
      }
    }
    return k[k.length - 1][1];
  };
}

export function buildDriverGeometry(pose: DriverPose, persona: Persona, a: KartAnchors): DriverGeometry {
  const suit = new SkinBuilder(true, false);
  const gear = new SkinBuilder(true, true);
  const J = pose.joints;
  const D = pose.dims;
  const up = V3(0, 1, 0).applyQuaternion(pose.R0);
  const fwd = V3(1, 0, 0).applyQuaternion(pose.R0);
  const hip = a.hip;
  const Ls = D.spine;

  // ================================================================ tronco
  {
    // s ao longo da coluna (desde a bacia), semi-largura, profundidade à frente e atrás, avanço do centro, expoente
    const T: [number, number, number, number, number, number][] = [
      [-0.078, 0.1, 0.06, 0.05, 0.035, 2.2],
      [-0.055, 0.148, 0.085, 0.08, 0.035, 2.4],
      [-0.02, 0.17, 0.1, 0.095, 0.035, 2.6],
      [0.04, 0.172, 0.11, 0.095, 0.035, 2.6],
      [0.11, 0.16, 0.108, 0.09, 0.03, 2.5],
      [0.18, 0.152, 0.106, 0.088, 0.025, 2.5],
      [0.25, 0.16, 0.116, 0.09, 0.02, 2.7],
      [0.33, 0.172, 0.126, 0.094, 0.02, 2.7],
      [0.4, 0.19, 0.124, 0.096, 0.015, 2.7],
      [0.455, 0.203, 0.112, 0.092, 0.005, 2.8],
      [0.495, 0.2, 0.094, 0.084, -0.005, 2.8],
      [0.522, 0.16, 0.078, 0.074, -0.012, 2.5],
      [0.542, 0.11, 0.066, 0.064, -0.018, 2.2],
      [0.556, 0.072, 0.058, 0.056, -0.02, 2.0],
    ];
    const k = Ls / 0.52;
    const N = 36;
    const rings: THREE.Vector3[][] = [];
    const S0 = T[0][0] * k;
    const S1 = T[T.length - 1][0] * k;
    const col = (j: number) => knots(T.map((r) => [r[0] * k, r[j]] as [number, number]));
    const W = col(1);
    const DF = col(2);
    const DB = col(3);
    const F = col(4);
    const P = col(5);
    const NR = 30;
    for (let r = 0; r <= NR; r++) {
      const s = lerp(S0, S1, r / NR);
      const c = hip.clone().addScaledVector(up, s).addScaledVector(fwd, F(s));
      const w = W(s);
      const df = DF(s);
      const db = DB(s);
      const e = 2 / P(s);
      const ring: THREE.Vector3[] = [];
      for (let i = 0; i < N; i++) {
        // θ = 0 atrás, π/2 à direita (+Z), π à frente
        const th = (i / N) * Math.PI * 2;
        const ct = Math.cos(th);
        const st = Math.sin(th);
        let cu = Math.sign(ct) * Math.pow(Math.abs(ct), e);
        const cv = Math.sign(st) * Math.pow(Math.abs(st), e);
        // costas mais planas (encostadas ao banco), peito mais redondo
        if (ct > 0) cu = Math.sign(ct) * Math.pow(Math.abs(ct), e * 0.7);
        const d = ct > 0 ? db : df;
        // peito: protetor de costelas por baixo do fato (mais "caixa" à frente e dos lados, entre s 0,2 e 0,42)
        const rib = smoothstep(0.17, 0.24, s) * (1 - smoothstep(0.38, 0.44, s)) * 0.006;
        ring.push(c.clone().addScaledVector(fwd, -cu * (d + rib * (ct < 0 ? 1 : 0))).addScaledVector(Za, cv * (w + rib)));
      }
      rings.push(ring);
    }
    const g = loftUV(rings, { rect: ATLAS.torso, caps: [true, true] });
    suit.add(g, (p) => {
      const s = p.clone().sub(hip).dot(up);
      const z = Math.abs(p.z);
      if (s < 0.33) {
        if (s < 0.05) return [BONE.pelvis, BONE.spine1, 0];
        if (s < 0.15) return [BONE.pelvis, BONE.spine1, smoothstep(0.05, 0.15, s)];
        if (s < 0.22) return [BONE.spine1, BONE.spine2, 0];
        return [BONE.spine1, BONE.spine2, smoothstep(0.22, 0.33, s)];
      }
      const wc = smoothstep(0.09, 0.185, z) * smoothstep(0.38, 0.47, s);
      if (wc > 0) return [BONE.spine2, p.z < 0 ? BONE.clavL : BONE.clavR, wc * 0.85];
      return [BONE.spine2, BONE.neck, smoothstep(0.53, 0.56, s) * 0.4];
    });
  }

  // ================================================================ braços (mangas)
  for (const k of [0, 1]) {
    const side = k === 0 ? -1 : 1;
    const arm = ARMS[k];
    const S = J.shoulder[k];
    const E = J.elbow[k];
    const Wr = J.wrist[k];
    const ud = E.clone().sub(S).normalize();
    const fd = Wr.clone().sub(E).normalize();
    // começa dentro do tronco (para dentro e para trás do ombro), sem tampa à vista
    const start = S.clone().addScaledVector(ud, -0.035).addScaledVector(Za, -side * 0.035);
    const end = Wr.clone().addScaledVector(fd, 0.004);
    const pts = roundedPath([start, S, E, end], 0.045, 0.015);
    const lS = start.distanceTo(S);
    const lE = lS + D.upperArm;
    const lW = lE + D.forearm;
    const r = knots([
      [0, 0.04],
      [lS, 0.058],
      [lS + 0.05, 0.053],
      [lS + D.upperArm * 0.5, 0.047],
      [lE - 0.03, 0.043],
      [lE, 0.042],
      [lE + 0.05, 0.046],
      [lE + D.forearm * 0.5, 0.04],
      [lW - 0.035, 0.032],
      [lW + 0.004, 0.03],
    ]);
    const t0 = pts[1].clone().sub(pts[0]).normalize();
    const medial = V3(0, 0, -side).addScaledVector(t0, side * t0.z).normalize();
    const rings = limbRings(
      pts,
      medial,
      20,
      (l) => {
        const rr = r(l) + 0.006;
        return [rr, rr * lerp(1, 0.8, smoothstep(lE + 0.05, lW, l)), 2.1];
      },
      // pregas: a manga franze no lado de dentro do cotovelo
      (l, th) => 1 + 0.035 * Math.exp(-(((l - lE) / 0.03) ** 2)) * Math.max(0, Math.cos(th)) * Math.sin(th * 7 + l * 90),
      V3(0, -1, 0),
    );
    const g = loftUV(rings, { rect: ATLAS.arm[k], caps: [true, false] });
    const lp = pathParam(pts);
    suit.add(g, (p) => {
      const l = lp(p);
      if (l < lS + 0.06) return [arm.clav, arm.upper, lerp(0.35, 1, smoothstep(0, lS + 0.06, l))];
      if (l < lE + 0.036) return [arm.upper, arm.fore, smoothstep(lE - 0.035, lE + 0.035, l)];
      return [arm.fore, arm.twist, smoothstep(lE + 0.04, lW - 0.02, l)];
    });
  }

  // ================================================================ pernas
  for (const k of [0, 1]) {
    const side = k === 0 ? -1 : 1;
    const leg = LEGS[k];
    const H = J.hip[k];
    const K = J.knee[k];
    const A = J.ankle[k];
    const td = K.clone().sub(H).normalize();
    const sd = A.clone().sub(K).normalize();
    const start = H.clone().addScaledVector(td, -0.06);
    const end = A.clone().addScaledVector(sd, 0.012);
    const pts = roundedPath([start, H, K, end], 0.06, 0.021);
    const lH = 0.06;
    const lK = lH + D.thigh;
    const lA = lK + D.shin;
    const r = knots([
      [0, 0.082],
      [lH, 0.09],
      [lH + 0.1, 0.086],
      [lH + D.thigh * 0.55, 0.073],
      [lK - 0.045, 0.06],
      [lK, 0.058],
      [lK + 0.09, 0.061],
      [lK + 0.24, 0.05],
      [lA - 0.06, 0.043],
      [lA + 0.012, 0.047],
    ]);
    const medial = V3(0, 0, -side).addScaledVector(td, side * td.z).normalize();
    const rings = limbRings(
      pts,
      medial,
      24,
      (l) => {
        const rr = r(l) + 0.006;
        return [rr, rr * (l < lK ? 0.88 : 0.95), 2.1];
      },
      // pregas atrás do joelho
      (l, th) => 1 + 0.03 * Math.exp(-(((l - lK) / 0.04) ** 2)) * Math.max(0, Math.sin(th)) * Math.sin(th * 6 + l * 70),
      V3(0, -1, 0),
    );
    const g = loftUV(rings, { rect: ATLAS.leg[k], caps: [true, false] });
    const lp = pathParam(pts);
    suit.add(g, (p) => {
      const l = lp(p);
      if (l < lH + 0.05) return [BONE.pelvis, leg.thigh, smoothstep(0, lH + 0.05, l) * 0.7 + 0.3];
      if (l < lK + 0.05) return [leg.thigh, leg.shin, smoothstep(lK - 0.045, lK + 0.045, l)];
      return [leg.shin, leg.foot, smoothstep(lA - 0.04, lA + 0.012, l) * 0.35];
    });
  }

  // ================================================================ pescoço (balaclava)
  {
    const p0 = J.c7.clone().addScaledVector(up, -0.035).addScaledVector(fwd, 0.035);
    const p1 = J.c7.clone().addScaledVector(fwd, 0.04);
    const p2 = J.skull.clone().add(V3(0.035, 0.05, 0));
    const pts = roundedPath([p0, p1, p2], 0.03, 0.012);
    const L = pts.reduce((acc, p, i) => (i ? acc + p.distanceTo(pts[i - 1]) : 0), 0);
    const rings = limbRings(pts, fwd.clone(), 20, (l) => {
      const t = l / L;
      const rr = lerp(0.064, 0.052, smoothstep(0, 0.6, t));
      return [rr * 1.05, rr, 2.2];
    }, undefined, Za);
    const g = loftUV(rings, { rect: ATLAS.neck, caps: [false, true] });
    const lp = pathParam(pts);
    suit.add(g, (p) => {
      const t = lp(p) / L;
      if (t < 0.45) return [BONE.spine2, BONE.neck, smoothstep(0.05, 0.45, t)];
      return [BONE.neck, BONE.head, smoothstep(0.55, 0.95, t)];
    });
  }

  // ================================================================ luvas
  for (const k of [0, 1]) {
    const arm = ARMS[k];
    // referencial da mão em repouso; a mão esquerda é o espelho da direita (polegar em +Z)
    const mH = pose.restMatrix(arm.hand);
    if (k === 0) mH.multiply(new THREE.Matrix4().makeScale(1, 1, -1));
    const C = D.fist;
    const palmFinish = (yc: number) => (p: THREE.Vector3): Finish => (p.y < yc - 0.008 ? SUEDE : GLOVE);
    // palma e costas da mão
    {
      const T: [number, number, number, number][] = [
        [-0.012, 0.0, 0.021, 0.031],
        [0.02, 0.0, 0.019, 0.038],
        [0.055, -0.001, 0.017, 0.043],
        [0.083, -0.002, 0.015, 0.045],
        [0.094, -0.002, 0.012, 0.04],
        [0.099, -0.002, 0.007, 0.03],
      ];
      const rings = T.map(([x, yc, hy, hz]) => sring(V3(x, yc, 0), Ya, Za, hy, hz, 18, 2.6));
      gear.add(loftUV(rings, { metric: 22, caps: [true, true] }), arm.hand, palmFinish(0), mH.clone());
    }
    // dedos à volta do aro (indicador do lado do polegar, −Z)
    const fingers: [number, number, number][] = [
      [-0.03, -1.95, 0.0094],
      [-0.01, -2.2, 0.0098],
      [0.01, -2.05, 0.0094],
      [0.029, -1.75, 0.0084],
    ];
    const rho = 0.0172 + 0.0096;
    for (const [z, endA, fr] of fingers) {
      const knuckle = V3(D.knuckle.x, D.knuckle.y, z);
      const ctrl: THREE.Vector3[] = [knuckle];
      const a0 = 1.0;
      for (let i = 0; i <= 6; i++) {
        const ang = lerp(a0, endA, i / 6);
        const rr = rho * (i === 0 ? 1.15 : 1);
        ctrl.push(V3(C.x + Math.cos(ang) * rr, C.y + Math.sin(ang) * rr, z));
      }
      const curve = new THREE.CatmullRomCurve3(ctrl);
      const pts = curve.getSpacedPoints(10);
      const rings = limbRings(pts, Za.clone(), 8, (l, L) => {
        const t = l / L;
        // falanges: um pouco mais grossas nas articulações
        const knob = 1 + 0.07 * Math.cos(t * Math.PI * 6);
        const rr = fr * lerp(1.05, 0.82, t) * knob;
        return [rr, rr * 0.92, 2.2];
      });
      const fin = (p: THREE.Vector3): Finish => (Math.hypot(p.x - C.x, p.y - C.y) < rho - 0.002 ? SUEDE : GLOVE);
      gear.add(loftUV(rings, { metric: 22, caps: [false, true] }), arm.fingers, fin, mH.clone());
    }
    // polegar: da base da palma, deitado sobre o aro (ao longo dele)
    {
      const ctrl = [V3(0.012, -0.01, -0.024), V3(0.04, -0.013, -0.043), V3(0.066, -0.006, -0.055), V3(C.x, -0.003, -0.071), V3(C.x + 0.002, -0.004, -0.087)];
      const pts = new THREE.CatmullRomCurve3(ctrl).getSpacedPoints(12);
      const rings = limbRings(pts, Ya.clone(), 9, (l, L) => {
        const t = l / L;
        const rr = lerp(0.0135, 0.0088, t);
        return [rr, rr * 0.9, 2.2];
      });
      gear.add(loftUV(rings, { metric: 22, caps: [true, true] }), arm.hand, (p) => (p.y < -0.012 ? SUEDE : GLOVE), mH.clone());
    }
    // proteção dos nós dos dedos e painel nas costas da mão
    gear.add(new RoundedBoxGeometry(0.02, 0.008, 0.078, 2, 0.003), arm.hand, CARBON, mH.clone().multiply(new THREE.Matrix4().makeTranslation(0.084, 0.014, 0)));
    gear.add(new RoundedBoxGeometry(0.045, 0.004, 0.052, 2, 0.0018), arm.hand, CARBON, mH.clone().multiply(new THREE.Matrix4().makeTranslation(0.042, 0.0185, 0.002)));

    // punho por cima da manga (ao longo do antebraço) e a tira de velcro
    const Wr = J.wrist[k];
    const fd = Wr.clone().sub(J.elbow[k]).normalize();
    const dors = V3(0, 1, 0).applyQuaternion(pose.restRot[arm.hand]);
    const cuffPts = [Wr.clone().addScaledVector(fd, -0.072), Wr.clone().addScaledVector(fd, -0.04), Wr.clone().addScaledVector(fd, 0.012)];
    const cuffRings = limbRings(roundedPath(cuffPts, 0.01, 0.008), dors.clone(), 18, (l) => {
      const rr = lerp(0.042, 0.035, smoothstep(0.02, 0.08, l));
      return [rr * 0.82, rr, 2.4];
    });
    const cuffSkin = (p: THREE.Vector3): [number, number, number] => [arm.twist, arm.hand, smoothstep(-0.035, 0.008, p.clone().sub(Wr).dot(fd))];
    gear.add(loftUV(cuffRings, { metric: 22, caps: [false, true] }), cuffSkin, GLOVE);
    const strapRings = limbRings([Wr.clone().addScaledVector(fd, -0.058), Wr.clone().addScaledVector(fd, -0.034)], dors.clone(), 18, () => [0.0435 * 0.82, 0.0435, 2.4]);
    gear.add(loftUV(strapRings, { metric: 22, caps: [false, false] }), cuffSkin, [persona.accent, 0.6, 0]);
  }

  // ================================================================ botas
  for (const k of [0, 1]) {
    const leg = LEGS[k];
    const mF = pose.restMatrix(leg.foot);
    const sole = D.ball.y;
    // gáspea: secções ao longo do pé [x, centro y, meia altura em cima, meia largura]
    const T: [number, number, number, number][] = [
      [-0.07, -0.036, 0.022, 0.022],
      [-0.06, -0.03, 0.036, 0.034],
      [-0.035, -0.026, 0.046, 0.04],
      [0.0, -0.025, 0.05, 0.042],
      [0.04, -0.036, 0.04, 0.043],
      [0.09, -0.046, 0.037, 0.045],
      [0.13, -0.05, 0.031, 0.045],
      [0.17, -0.053, 0.025, 0.042],
      [0.192, -0.057, 0.017, 0.032],
      [0.205, -0.061, 0.009, 0.017],
    ];
    const bottom = sole + 0.006;
    const rings = T.map(([x, yc, hu, hz]) => sring(V3(x, yc, 0), Za, Ya, hz, hu, 20, 2.5, undefined, Math.max(0.004, yc - bottom)));
    const fin = (p: THREE.Vector3): Finish => {
      if (p.x > 0.125 || p.x < -0.05) return BOOT_SUEDE;
      if (Math.abs(p.z) > 0.03 && p.x > 0.0 && p.x < 0.1 && p.y < -0.042 && p.y > -0.058) return [persona.accent, 0.55, 0];
      return BOOT;
    };
    gear.add(loftUV(rings, { metric: 22, caps: [true, true] }), leg.foot, fin, mF.clone());
    // sola
    gear.add(new RoundedBoxGeometry(0.278, 0.009, 0.09, 2, 0.004), leg.foot, SOLE, mF.clone().multiply(new THREE.Matrix4().makeTranslation(0.066, sole + 0.004, 0)));
    // tira de velcro no peito do pé
    const strap = [0.03, 0.06].map((x) => {
      const yc = lerp(-0.03, -0.042, x / 0.06);
      return sring(V3(x, yc, 0), Za, Ya, 0.0465, lerp(0.047, 0.039, x / 0.06), 20, 2.5, undefined, Math.max(0.004, yc - bottom) + 0.002);
    });
    gear.add(loftUV(strap, { metric: 22, caps: [false, false] }), leg.foot, [persona.accent, 0.6, 0], mF.clone());
    // cano (até por baixo da perna do fato), ao longo da canela
    const A = J.ankle[k];
    const sd = J.knee[k].clone().sub(A).normalize();
    const shaft = limbRings([A.clone().addScaledVector(sd, -0.025), A.clone().addScaledVector(sd, 0.075)], V3(1, 0, 0), 20, () => [0.044, 0.042, 2.3]);
    gear.add(loftUV(shaft, { metric: 22, caps: [true, false] }), (p) => [leg.foot, leg.shin, smoothstep(0.0, 0.06, p.clone().sub(A).dot(sd))], BOOT);
  }

  // ================================================================ colar de proteção do pescoço
  {
    const c = J.c7.clone().addScaledVector(up, 0.03).addScaledVector(fwd, 0.04);
    const N = 30;
    const rings: THREE.Vector3[][] = [];
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 2;
      const radial = fwd.clone().multiplyScalar(Math.cos(t)).addScaledVector(Za, Math.sin(t));
      // mais largo dos lados, mais baixo à frente
      const p = c.clone().addScaledVector(fwd, Math.cos(t) * 0.082).addScaledVector(Za, Math.sin(t) * 0.096).addScaledVector(up, -0.012 * Math.max(0, Math.cos(t)));
      rings.push(sring(p, radial, up, 0.024, 0.02, 10, 2.4));
    }
    gear.add(loftUV(rings, { metric: 22 }), () => [BONE.spine2, BONE.neck, 0.2], FOAM);
  }

  // ================================================================ capacete
  const helmet = buildHelmet(a.helmetCentre, persona);

  return { suit: suit.build(), gear: gear.build(), ...helmet };
}

// ---------------------------------------------------------------------------
// capacete

/** limite de baixo da casca (rad a partir do topo) */
export function helmetThetaMax(phi: number): number {
  const c = Math.cos(phi);
  return (128 + 14 * Math.max(0, -c) + 24 * Math.max(0, c) ** 2) * (Math.PI / 180);
}

/** ponto da casca (relativo ao centro do capacete) para φ (0 = frente, + = direita) e θ (0 = topo) */
export function helmetPoint(phi: number, theta: number, out = new THREE.Vector3()): THREE.Vector3 {
  const st = Math.sin(theta);
  const ct = Math.cos(theta);
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const ax = cp > 0 ? 0.152 : 0.163;
  const ay = ct > 0 ? 0.148 : 0.162;
  let x = st * cp * ax;
  let y = ct * ay;
  let z = st * sp * 0.139;
  // queixeira: a frente de baixo avança e fica mais plana
  const chin = smoothstep(1.62, 2.4, theta) * Math.max(0, cp) ** 2;
  x += 0.032 * chin;
  y -= 0.006 * chin;
  // maxilar: os lados de baixo fecham um pouco
  z *= 1 - 0.07 * smoothstep(1.75, 2.3, theta) * sp * sp;
  return out.set(x, y, z);
}

/** janela da viseira: < 1 dentro (superelipse em θ, φ) */
export function eyePort(phi: number, theta: number, grow = 0): number {
  const dt = (theta - 1.5) / (0.245 + grow);
  const dp = phi / (1.08 + grow * 1.4);
  return dt ** 4 + dp ** 4;
}

function buildHelmet(centre: THREE.Vector3, persona: Persona): { shell: THREE.BufferGeometry; visor: THREE.BufferGeometry; trim: THREE.BufferGeometry } {
  const NP = 56;
  const NT = 30;
  const pos: number[] = [];
  const uv: number[] = [];
  const p = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  // casca: v 0..0,95; rebordo (2 anéis para dentro) 0,95..1
  for (let j = 0; j <= NT + 2; j++) {
    for (let i = 0; i <= NP; i++) {
      const phi = -Math.PI + (i / NP) * Math.PI * 2;
      const tm = helmetThetaMax(phi);
      if (j <= NT) {
        helmetPoint(phi, (j / NT) * tm, p);
        uv.push(i / NP, (j / NT) * 0.95);
      } else {
        helmetPoint(phi, tm, p);
        const inward = j === NT + 1 ? 0.014 : 0.03;
        const rise = j === NT + 1 ? 0.004 : 0.02;
        p.multiplyScalar(1 - inward / p.length());
        p.y += rise;
        uv.push(i / NP, j === NT + 1 ? 0.98 : 1);
      }
      p.add(centre);
      pos.push(p.x, p.y, p.z);
    }
  }
  const idx: number[] = [];
  const W = NP + 1;
  for (let j = 0; j < NT + 2; j++) {
    for (let i = 0; i < NP; i++) {
      const a = j * W + i;
      idx.push(a, a + W, a + 1, a + 1, a + W, a + W + 1);
    }
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  shell.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  shell.setIndex(idx);
  shell.computeVertexNormals();
  fixOutward(shell, centre, NT >> 1, W);
  // costura (φ = ±π) e polo
  {
    const N = shell.attributes.normal;
    for (let j = 0; j <= NT + 2; j++) {
      const a = j * W;
      const b = a + NP;
      nrm.set(N.getX(a) + N.getX(b), N.getY(a) + N.getY(b), N.getZ(a) + N.getZ(b)).normalize();
      N.setXYZ(a, nrm.x, nrm.y, nrm.z);
      N.setXYZ(b, nrm.x, nrm.y, nrm.z);
    }
    for (let i = 0; i <= NP; i++) N.setXYZ(i, 0, 1, 0);
  }

  // viseira: superelipse em (θ, φ), em anéis concêntricos, 5 mm por fora da casca
  const vpos: number[] = [];
  const vidx: number[] = [];
  const NV = 56;
  const KV = 9;
  const vPoint = (k: number, ang: number, out: THREE.Vector3, off = 0.005) => {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const e = 0.5;
    const th = 1.49 + 0.33 * k * Math.sign(sa) * Math.abs(sa) ** e;
    const ph = 1.4 * k * Math.sign(ca) * Math.abs(ca) ** e;
    helmetPoint(ph, th, out);
    out.multiplyScalar(1 + off / out.length());
    return out.add(centre);
  };
  for (let kk = 0; kk <= KV; kk++) {
    for (let i = 0; i < NV; i++) {
      vPoint(kk / KV, (i / NV) * Math.PI * 2, p);
      vpos.push(p.x, p.y, p.z);
    }
  }
  for (let kk = 0; kk < KV; kk++) {
    for (let i = 0; i < NV; i++) {
      const a = kk * NV + i;
      const b = kk * NV + ((i + 1) % NV);
      vidx.push(a, b, a + NV, b, b + NV, a + NV);
    }
  }
  const visor = new THREE.BufferGeometry();
  visor.setAttribute('position', new THREE.Float32BufferAttribute(vpos, 3));
  visor.setIndex(vidx);
  visor.computeVertexNormals();
  fixOutward(visor, centre, KV >> 1, NV);

  // detalhes (cor/PBR por vértice)
  const trim = new SkinBuilder(false, true);
  const RUBBER: Finish = ['#0c0c0d', 0.75, 0];
  const DARK: Finish = ['#1b1c1f', 0.4, 0.2];
  const GREY: Finish = ['#5d6066', 0.35, 0.6];
  // vedante à volta da viseira
  {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 48; i++) pts.push(vPoint(1, (i / 48) * Math.PI * 2, new THREE.Vector3(), 0.002));
    const rings = limbRings(pts, V3(0, 1, 0), 6, () => [0.0042, 0.0042]);
    trim.add(loftUV(rings, { metric: 1 }), 0, RUBBER);
  }
  const surf = (phi: number, theta: number, off = 0) => {
    const o = helmetPoint(phi, theta);
    const n = helmetPoint(phi, theta + 0.01).sub(helmetPoint(phi, theta - 0.01));
    const t = helmetPoint(phi + 0.01, theta).sub(helmetPoint(phi - 0.01, theta));
    const nn = new THREE.Vector3().crossVectors(t, n).normalize();
    if (nn.dot(o) < 0) nn.negate();
    const tt = t.normalize();
    const bb = new THREE.Vector3().crossVectors(tt, nn);
    o.addScaledVector(nn, off).add(centre);
    return new THREE.Matrix4().makeBasis(tt, nn, bb).setPosition(o);
  };
  // pivôs da viseira
  for (const s of [-1, 1]) {
    trim.add(new THREE.CylinderGeometry(0.019, 0.021, 0.007, 16), 0, DARK, surf(s * 1.5, 1.47, 0.006));
    trim.add(new THREE.CylinderGeometry(0.006, 0.006, 0.01, 10), 0, GREY, surf(s * 1.5, 1.47, 0.01));
  }
  // entradas de ar em cima (duas) e na queixeira
  for (const s of [-1, 1]) {
    trim.add(new RoundedBoxGeometry(0.022, 0.012, 0.04, 2, 0.004), 0, DARK, surf(s * 0.22, 0.62, 0.004).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)));
  }
  trim.add(new RoundedBoxGeometry(0.05, 0.012, 0.03, 2, 0.005), 0, DARK, surf(0, 2.2, 0.003));
  for (let i = 0; i < 3; i++) trim.add(new RoundedBoxGeometry(0.04, 0.004, 0.003, 1, 0.001), 0, GREY, surf(0, 2.2, 0.009).multiply(new THREE.Matrix4().makeTranslation(0, 0, (i - 1) * 0.008)));
  // aileron atrás, com as duas abas laterais
  {
    const m = surf(Math.PI, 1.2, 0.008).multiply(new THREE.Matrix4().makeRotationX(-0.2));
    trim.add(new RoundedBoxGeometry(0.15, 0.007, 0.034, 2, 0.003), 0, persona.design > 0.5 ? DARK : (['#e8e8e6', 0.3, 0] as Finish), m);
    for (const s of [-1, 1]) trim.add(new RoundedBoxGeometry(0.004, 0.02, 0.034, 1, 0.0015), 0, DARK, surf(Math.PI, 1.2, 0.004).multiply(new THREE.Matrix4().makeTranslation(s * 0.073, 0, 0)));
  }
  // almofada do pescoço (dentro do rebordo)
  {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const phi = -Math.PI + (i / 40) * Math.PI * 2;
      const q = helmetPoint(phi, helmetThetaMax(phi) - 0.04);
      q.multiplyScalar(1 - 0.03 / q.length());
      pts.push(q.add(centre));
    }
    const rings = limbRings(pts, V3(0, 1, 0), 6, () => [0.016, 0.012]);
    trim.add(loftUV(rings, { metric: 1 }), 0, ['#26272b', 0.95, 0]);
  }
  void Xa;
  return { shell, visor, trim: trim.build() };
}

/** vira os triângulos se as normais apontarem para o centro */
function fixOutward(g: THREE.BufferGeometry, centre: THREE.Vector3, row: number, W: number): void {
  const i = row * W + Math.floor(W / 3);
  const n = new THREE.Vector3().fromBufferAttribute(g.attributes.normal, i);
  const q = new THREE.Vector3().fromBufferAttribute(g.attributes.position, i).sub(centre);
  if (n.dot(q) >= 0) return;
  const ix = g.index!.array as Uint16Array | Uint32Array;
  for (let k = 0; k < ix.length; k += 3) {
    const t = ix[k + 1];
    ix[k + 1] = ix[k + 2];
    ix[k + 2] = t;
  }
  g.index!.needsUpdate = true;
  g.computeVertexNormals();
}
