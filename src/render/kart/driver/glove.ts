import * as THREE from 'three';
import { FINGERS, THUMB, rimCentreAt, rimGap } from './hand';
import { V3, lerp, limbRings, loftUV, roundedPath, smoothstep } from './mesh';
import type { Persona } from './persona';
import { ARMS, type DriverPose, fingerBone } from './pose';

/**
 * Luvas do piloto (uma malha com esqueleto para as duas mãos): palma e costas,
 * quatro dedos de três falanges e o polegar, o punho comprido por cima da
 * manga e a tira de velcro. Modeladas na pose de repouso, a agarrar o aro; os
 * dedos dobram pelos ossos das falanges (os pesos misturam-se em cada
 * articulação) e a malha das falanges que toca no aro fica achatada contra ele.
 *
 * Atributos além dos de sempre:
 *  - `color`: tinta por vértice (branco; a tira na cor de destaque do piloto)
 *  - `glove` (vec3): x = vinco (onde o tecido franze quando os dedos fecham:
 *    nós dos dedos por cima, dobras da palma por baixo), y = mão (0 esquerda,
 *    1 direita), z = oclusão de contacto (escurece entre os dedos e onde a luva
 *    encosta ao aro)
 *
 * UV no atlas da luva (gloveTextures.ts): em cada peça o u dá a volta (costura
 * do lado do polegar, nos dedos e na palma; por baixo, no punho) e o v vai ao
 * longo (pulso → nós; base → ponta).
 */

const M_ = 0.004;
const inset = (r: [number, number, number, number]): [number, number, number, number] => [r[0] + M_, r[1] + M_, r[2] - M_, r[3] - M_];
/** retângulos do atlas da luva (u0, v0, u1, v1) */
export const GLOVE_ATLAS = {
  palm: inset([0, 0, 0.5, 0.5]),
  finger: [0, 1, 2, 3].map((f) => inset([0.5 + f * 0.125, 0, 0.625 + f * 0.125, 0.5])),
  thumb: inset([0, 0.5, 0.125, 1]),
  cuff: inset([0.125, 0.5, 0.625, 0.75]),
  strap: inset([0.125, 0.75, 0.625, 0.875]),
};

type Skin3 = [number, number, number];
interface Attr {
  crease: number;
  ao: number;
}

/** junta peças com esqueleto, UV, tinta e o atributo `glove` */
class GloveBuilder {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly uv: number[] = [];
  private readonly si: number[] = [];
  private readonly sw: number[] = [];
  private readonly col: number[] = [];
  private readonly gl: number[] = [];
  private readonly idx: number[] = [];
  private readonly p = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly c = new THREE.Color();

  /**
   * `g` no referencial da mão (ou do kart, sem `m`); `m` leva-o para o repouso no kart.
   * `skin` e `attr` avaliam-se no referencial da mão direita: com `mirror`, o z troca
   * de sinal antes (a geometria da mão esquerda já vem espelhada, ver `mirrorRings`).
   */
  add(g: THREE.BufferGeometry, hand: number, skin: (p: THREE.Vector3) => Skin3, attr: (p: THREE.Vector3, n: THREE.Vector3) => Attr, tint: string, m?: THREE.Matrix4, mirror = false): void {
    const P = g.attributes.position;
    const N = g.attributes.normal;
    const U = g.attributes.uv;
    const base = this.pos.length / 3;
    const skins: Skin3[] = [];
    const attrs: Attr[] = [];
    for (let i = 0; i < P.count; i++) {
      this.p.fromBufferAttribute(P, i);
      this.n.fromBufferAttribute(N, i);
      if (mirror) {
        this.p.z = -this.p.z;
        this.n.z = -this.n.z;
      }
      skins.push(skin(this.p));
      attrs.push(attr(this.p, this.n));
    }
    if (m) g.applyMatrix4(m);
    this.c.set(tint);
    for (let i = 0; i < P.count; i++) {
      this.pos.push(P.getX(i), P.getY(i), P.getZ(i));
      this.n.fromBufferAttribute(N, i).normalize();
      this.nrm.push(this.n.x, this.n.y, this.n.z);
      this.uv.push(U.getX(i), U.getY(i));
      const [a, b, w] = skins[i];
      this.si.push(a, b, 0, 0);
      this.sw.push(1 - w, w, 0, 0);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.gl.push(attrs[i].crease, hand, attrs[i].ao);
    }
    const ix = g.index!;
    for (let i = 0; i < ix.count; i += 3) {
      const a = ix.getX(i) + base;
      const b = ix.getX(i + 1) + base;
      const c = ix.getX(i + 2) + base;
      this.idx.push(a, b, c);
    }
    g.dispose();
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('glove', new THREE.Float32BufferAttribute(this.gl, 3));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Mão esquerda: espelha os anéis em z e começa cada anel do lado oposto, a andar ao
 * contrário. Assim o u continua a pôr as costas e a palma nos mesmos sítios e o
 * texto (bordados) lê-se bem nas duas mãos; a costura passa para o outro lado.
 */
function mirrorRings(rings: THREE.Vector3[][]): THREE.Vector3[][] {
  return rings.map((ring) => {
    const n = ring.length;
    const h = n >> 1;
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const p = ring[(h - i + n) % n];
      out.push(new THREE.Vector3(p.x, p.y, -p.z));
    }
    return out;
  });
}

/** l (comprimento ao longo do caminho) do ponto do caminho mais perto de p */
function pathParam(pts: THREE.Vector3[]): (p: THREE.Vector3) => number {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const ab = new THREE.Vector3();
  const ap = new THREE.Vector3();
  return (p) => {
    let best = Infinity;
    let l = 0;
    for (let i = 1; i < pts.length; i++) {
      ab.subVectors(pts[i], pts[i - 1]);
      const len2 = ab.lengthSq() || 1e-12;
      const t = Math.min(1, Math.max(0, ap.subVectors(p, pts[i - 1]).dot(ab) / len2));
      const d = ap.addScaledVector(ab, -t).lengthSq();
      if (d < best) {
        best = d;
        l = cum[i - 1] + t * Math.sqrt(len2);
      }
    }
    return l;
  };
}

/**
 * Geometria das duas luvas na pose de repouso (referencial do kart).
 * `hands[1]` (mão direita) já resolvida em repouso dá as falanges no referencial da mão.
 */
export function buildGloveGeometry(pose: DriverPose, persona: Persona): THREE.BufferGeometry {
  const b = new GloveBuilder();
  const rt = pose.dims.rimTube;
  const R = pose.rimRadius;
  const gamma = pose.restRoll[1];
  const hs = pose.hands[1];
  /** centro do tubo do aro em z, referencial da mão direita (como em HandSolver.rimCentre), na pose de repouso */
  const psi = pose.restYaw[1];
  const rimC = (z: number, out: THREE.Vector3) => rimCentreAt(rt, R, gamma, psi, z, out);
  const _rc = new THREE.Vector3();
  /** distância (m) de p à superfície do aro (negativa = dentro) */
  const cp = Math.cos(psi);
  const rimDist = (p: THREE.Vector3) => {
    rimC(p.z, _rc);
    return rimGap(p.x - _rc.x, p.y - _rc.y, rt, psi);
  };
  /** achata contra o aro o que ficaria dentro dele (a luva comprime-se no contacto) */
  const pressFlat = (rings: THREE.Vector3[][], gap = 0.0005) => {
    for (const ring of rings) {
      for (const p of ring) {
        rimC(p.z, _rc);
        // no espaço em que o corte do tubo é um círculo (x × cos ψ)
        const dx = (p.x - _rc.x) * cp;
        const dy = p.y - _rc.y;
        const d = Math.hypot(dx, dy);
        if (d < rt + gap && d > 1e-6) {
          const k = (rt + gap) / d;
          p.x = _rc.x + (dx * k) / cp;
          p.y = _rc.y + dy * k;
        }
      }
    }
  };
  const rimAO = (p: THREE.Vector3) => lerp(0.42, 1, smoothstep(-0.001, 0.011, rimDist(p)));
  const fingerZ = FINGERS.map((f) => f.knuckle.z);

  for (const k of [0, 1]) {
    const arm = ARMS[k];
    const mH = pose.restMatrix(arm.hand);
    const left = k === 0;
    const side = (r: THREE.Vector3[][]) => (left ? mirrorRings(r) : r);
    const handBone = arm.hand;

    // ================================================================ palma e costas da mão
    {
      // x, centro y, meia altura (Y), meia largura (Z), expoente
      const T: [number, number, number, number, number][] = [
        [-0.022, 0.001, 0.02, 0.029, 2.2],
        [-0.005, 0.001, 0.0195, 0.034, 2.4],
        [0.015, 0.0, 0.0185, 0.039, 2.6],
        [0.035, 0.0, 0.0172, 0.0435, 2.8],
        [0.055, -0.0005, 0.0162, 0.046, 3.0],
        [0.072, -0.001, 0.0152, 0.047, 3.1],
        [0.084, -0.0005, 0.0142, 0.0465, 3.0],
        [0.093, 0.0, 0.0122, 0.0425, 2.8],
        [0.099, 0.0, 0.0085, 0.034, 2.4],
        [0.1015, 0.0, 0.0035, 0.022, 2.2],
      ];
      const NU = 30;
      const rings: THREE.Vector3[][] = [];
      for (let r = 0; r < T.length; r++) {
        const [x, yc, hy, hz, pe] = T[r];
        const e = 2 / pe;
        const ring: THREE.Vector3[] = [];
        for (let i = 0; i < NU; i++) {
          // θ = 0 do lado do polegar (−Z), π/2 costas (+Y), π lado do mindinho, 3π/2 palma
          const th = (i / NU) * Math.PI * 2;
          const cz = -Math.cos(th);
          const cy = Math.sin(th);
          let y = yc + Math.sign(cy) * Math.abs(cy) ** e * hy;
          const z = Math.sign(cz) * Math.abs(cz) ** e * hz;
          if (cy > 0) {
            // nós dos dedos e tendões nas costas da mão
            let knob = 0;
            for (const fz of fingerZ) knob += Math.exp(-(((z - fz) / 0.0065) ** 2));
            y += cy * (0.0022 * knob * Math.exp(-(((x - 0.087) / 0.009) ** 2)) + 0.0007 * knob * smoothstep(0.02, 0.07, x) * (1 - smoothstep(0.075, 0.09, x)));
          } else {
            // palma: almofada da base do polegar (−Z) e do lado do mindinho, mais funda ao meio
            const thenar = Math.exp(-(((z + 0.022) / 0.016) ** 2)) * Math.exp(-(((x - 0.022) / 0.026) ** 2));
            const hypo = Math.exp(-(((z - 0.03) / 0.012) ** 2)) * Math.exp(-(((x - 0.03) / 0.03) ** 2));
            y += cy * (0.004 * thenar + 0.0022 * hypo);
          }
          ring.push(V3(x, y, z));
        }
        rings.push(ring);
      }
      pressFlat(rings, 0.0008);
      const g = loftUV(side(rings), { rect: GLOVE_ATLAS.palm, caps: [false, true] });
      // a frente da palma segue um pouco a primeira falange do dedo mais perto
      const skin = (p: THREE.Vector3): Skin3 => {
        let f = 0;
        for (let i = 1; i < 4; i++) if (Math.abs(p.z - fingerZ[i]) < Math.abs(p.z - fingerZ[f])) f = i;
        return [handBone, fingerBone(k, f + 1, 0), 0.45 * smoothstep(0.088, 0.103, p.x)];
      };
      const attr = (p: THREE.Vector3, n: THREE.Vector3): Attr => {
        const kn = Math.exp(-(((p.x - 0.09) / 0.007) ** 2));
        const crease = n.y > 0 ? kn : 0.7 * Math.exp(-(((p.x - 0.07) / 0.01) ** 2)) * smoothstep(-0.2, -0.6, n.y);
        return { crease, ao: rimAO(p) };
      };
      b.add(g, k, skin, attr, '#ffffff', mH.clone(), left);
    }

    // ================================================================ dedos
    for (let f = 0; f < 4; f++) {
      const fd = FINGERS[f];
      const i0 = 3 + f * 3;
      const J = [hs.pos[i0].clone(), hs.pos[i0 + 1].clone(), hs.pos[i0 + 2].clone(), hs.tips[f + 1].clone()];
      const d0 = J[1].clone().sub(J[0]).normalize();
      const dEnd = J[3].clone().sub(J[2]).normalize();
      // começa dentro da palma (para trás, ao longo da mão) e acaba com a ponta arredondada
      const start = J[0].clone().add(V3(-0.014, -0.002, 0));
      const body = roundedPath([start, J[0], J[1], J[2], J[3]], 0.007, 0.0045);
      const lens = [0.012, fd.lens[0], fd.lens[1], fd.lens[2]];
      const lJ = [lens[0], lens[0] + lens[1], lens[0] + lens[1] + lens[2]];
      const L0 = lJ[2] + lens[3];
      const tipR = fd.r * 0.84;
      const capN = 4;
      const pts = body.slice();
      for (let i = 1; i <= capN; i++) pts.push(J[3].clone().addScaledVector(dEnd, (tipR * 0.92 * i) / capN));
      const m0 = V3(-d0.y, d0.x, 0).normalize(); // costas do dedo (para fora do aro)
      // θ = 0 do lado do polegar: roda m0 (costas) −90° à volta da direção
      const mStart = m0.clone().applyAxisAngle(d0, -Math.PI / 2);
      const rings = limbRings(
        pts,
        mStart,
        10,
        (l) => {
          if (l > L0) {
            const s = Math.min(1, (l - L0) / (tipR * 0.92));
            const rr = tipR * Math.sqrt(Math.max(0.02, 1 - s * s));
            return [rr, rr * 0.9, 2.1];
          }
          // falanges: mais grossas nas articulações, a afinar para a ponta
          let knob = 0;
          for (const lj of lJ) knob += Math.exp(-(((l - lj) / 0.006) ** 2));
          const t = smoothstep(0, L0, l);
          const rr = fd.r * lerp(1.04, 0.86, t) * (1 + 0.06 * knob);
          return [rr, rr * 0.9, 2.15];
        },
        undefined,
        m0,
      );
      pressFlat(rings);
      const g = loftUV(side(rings), { rect: GLOVE_ATLAS.finger[f], caps: [false, true] });
      const lp = pathParam(pts);
      const bones = [handBone, fingerBone(k, f + 1, 0), fingerBone(k, f + 1, 1), fingerBone(k, f + 1, 2)];
      const skin = (p: THREE.Vector3): Skin3 => {
        const l = lp(p);
        let j = 0;
        for (let i = 1; i < 3; i++) if (Math.abs(l - lJ[i]) < Math.abs(l - lJ[j])) j = i;
        return [bones[j], bones[j + 1], smoothstep(lJ[j] - 0.0065, lJ[j] + 0.0065, l)];
      };
      const zN = [f > 0 ? fingerZ[f - 1] : null, f < 3 ? fingerZ[f + 1] : null];
      const attr = (p: THREE.Vector3, n: THREE.Vector3): Attr => {
        const l = lp(p);
        let crease = 0;
        for (const lj of lJ) crease = Math.max(crease, Math.exp(-(((l - lj) / 0.0055) ** 2)));
        // costas (para fora do aro) franzem mais do que a palma
        rimC(p.z, _rc);
        const out = (p.x - _rc.x) * cp * cp * n.x + (p.y - _rc.y) * n.y;
        crease *= out > 0 ? 1 : 0.55;
        // entre os dedos: o lado virado para o vizinho fica mais escuro
        let ao = rimAO(p);
        for (const zn of zN) {
          if (zn === null) continue;
          const toward = Math.sign(zn - fd.knuckle.z);
          const gap = Math.abs(zn - p.z) - 0.009;
          if (n.z * toward > 0.2) ao = Math.min(ao, lerp(0.5, 1, smoothstep(0.0, 0.009, gap)));
        }
        return { crease, ao };
      };
      b.add(g, k, skin, attr, '#ffffff', mH.clone(), left);
    }

    // ================================================================ polegar
    {
      const J = [hs.pos[0].clone(), hs.pos[1].clone(), hs.pos[2].clone(), hs.tips[0].clone()];
      const d0 = J[1].clone().sub(J[0]).normalize();
      const dEnd = J[3].clone().sub(J[2]).normalize();
      const start = J[0].clone().addScaledVector(d0, -0.014);
      const body = roundedPath([start, J[0], J[1], J[2], J[3]], 0.008, 0.0045);
      const lJ = [0.014, 0.014 + J[0].distanceTo(J[1]), 0.014 + J[0].distanceTo(J[1]) + J[1].distanceTo(J[2])];
      const L0 = lJ[2] + J[2].distanceTo(J[3]);
      const tipR = THUMB.r[2] * 0.9;
      const pts = body.slice();
      for (let i = 1; i <= 4; i++) pts.push(J[3].clone().addScaledVector(dEnd, (tipR * 0.92 * i) / 4));
      // costas do polegar: +Y, perpendicular à direção
      const up = V3(0, 1, 0).addScaledVector(d0, -d0.y).normalize();
      const rings = limbRings(
        pts,
        up.clone().applyAxisAngle(d0, -Math.PI / 2),
        10,
        (l) => {
          if (l > L0) {
            const s = Math.min(1, (l - L0) / (tipR * 0.92));
            const rr = tipR * Math.sqrt(Math.max(0.02, 1 - s * s));
            return [rr, rr * 0.88, 2.1];
          }
          const t = smoothstep(0, L0, l);
          let knob = 0;
          for (const lj of lJ.slice(1)) knob += Math.exp(-(((l - lj) / 0.007) ** 2));
          const rr = lerp(THUMB.r[0] * 1.08, THUMB.r[2], t) * (1 + 0.05 * knob);
          return [rr, rr * 0.86, 2.15];
        },
        undefined,
        up,
      );
      pressFlat(rings);
      const g = loftUV(side(rings), { rect: GLOVE_ATLAS.thumb, caps: [true, true] });
      const lp = pathParam(pts);
      const bones = [handBone, fingerBone(k, 0, 0), fingerBone(k, 0, 1), fingerBone(k, 0, 2)];
      const skin = (p: THREE.Vector3): Skin3 => {
        const l = lp(p);
        let j = 0;
        for (let i = 1; i < 3; i++) if (Math.abs(l - lJ[i]) < Math.abs(l - lJ[j])) j = i;
        const hw = j === 0 ? 0.012 : 0.007;
        return [bones[j], bones[j + 1], smoothstep(lJ[j] - hw, lJ[j] + hw, l)];
      };
      const attr = (p: THREE.Vector3, n: THREE.Vector3): Attr => {
        const l = lp(p);
        let crease = 0;
        for (const lj of lJ.slice(1)) crease = Math.max(crease, Math.exp(-(((l - lj) / 0.006) ** 2)));
        crease *= n.y > 0 ? 1 : 0.5;
        return { crease, ao: rimAO(p) };
      };
      b.add(g, k, skin, attr, '#ffffff', mH.clone(), left);
    }

    // ================================================================ punho por cima da manga e tira de velcro (referencial do kart)
    {
      const Wr = pose.joints.wrist[k];
      const fd = Wr.clone().sub(pose.joints.elbow[k]).normalize();
      const qh = pose.restRot[arm.hand];
      const dors = V3(0, 1, 0).applyQuaternion(qh);
      const palmSide = dors.clone().negate();
      const cuffPts = roundedPath([Wr.clone().addScaledVector(fd, -0.078), Wr.clone().addScaledVector(fd, -0.04), Wr.clone().addScaledVector(fd, 0.006)], 0.01, 0.006);
      const cl = (p: THREE.Vector3) => p.clone().sub(Wr).dot(fd);
      const rings = limbRings(
        cuffPts,
        palmSide.clone().addScaledVector(fd, -palmSide.dot(fd)).normalize(),
        22,
        (l, L) => {
          // boca do punho mais larga (gola), a apertar no pulso
          const t = l / L;
          const rr = lerp(0.0445, 0.0345, smoothstep(0.05, 0.85, t)) + 0.0025 * (1 - smoothstep(0, 0.12, t));
          return [rr * 0.84, rr, 2.4];
        },
        (l, th) => 1 + 0.012 * Math.sin(th * 5 + l * 140) * smoothstep(0.03, 0.06, l) * (1 - smoothstep(0.07, 0.084, l)),
        V3(0, 0, k === 0 ? 1 : -1),
      );
      const g = loftUV(rings, { rect: GLOVE_ATLAS.cuff, caps: [false, false] });
      const skin = (p: THREE.Vector3): Skin3 => [arm.twist, handBone, smoothstep(-0.03, 0.006, cl(p))];
      const attr = (p: THREE.Vector3): Attr => ({ crease: 0.6 * Math.exp(-(((cl(p) + 0.006) / 0.008) ** 2)), ao: lerp(0.75, 1, smoothstep(-0.075, -0.068, cl(p))) });
      b.add(g, k, skin, attr, '#ffffff');
      // tira (ligeiramente por fora do punho)
      const sPts = [Wr.clone().addScaledVector(fd, -0.06), Wr.clone().addScaledVector(fd, -0.047), Wr.clone().addScaledVector(fd, -0.034)];
      const sRings = limbRings(
        sPts,
        palmSide.clone().addScaledVector(fd, -palmSide.dot(fd)).normalize(),
        22,
        (l) => {
          const rr = 0.0397 + 0.0017 * Math.sin((l / 0.026) * Math.PI);
          return [rr * 0.84, rr, 2.4];
        },
        undefined,
        V3(0, 0, k === 0 ? 1 : -1),
      );
      const sg = loftUV(sRings, { rect: GLOVE_ATLAS.strap, caps: [false, false] });
      b.add(sg, k, skin, () => ({ crease: 0, ao: 1 }), persona.accent);
    }
  }
  return b.build();
}
