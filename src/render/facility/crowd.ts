import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { V3 } from './builder';

/**
 * Público das bancadas: pessoas articuladas e animadas, instanciadas.
 *
 * Cada pessoa é uma malha com "ossos" fixos (bacia, tronco, cabeça, braços e antebraços)
 * e "peças" (pele, camisola, calças, calçado, cabelo curto, cabelo comprido, boné,
 * óculos de sol). As cores, o penteado, as mangas, os calções e o comportamento vêm de
 * atributos por instância; o vertex shader esconde as peças que não se usam e dobra os
 * ossos à volta das articulações:
 *  - a cabeça (e um pouco o tronco) segue o kart quando está perto e à frente; longe,
 *    olham à volta devagar, cada um no seu ritmo
 *  - respiram e balançam ligeiramente
 *  - quando o kart passa perto e depressa, uns batem palmas, outros acenam, levantam os
 *    braços ou filmam com o telemóvel
 * Dois níveis de pormenor (perto ~1,5 mil triângulos, longe ~400) trocados por grupo
 * (uma bancada) pela distância da câmara. As sombras usam a mesma pose.
 *
 * `updateCrowd` uma vez por imagem com a posição do carro.
 */

export type CrowdPose = 'sit' | 'stand';

export interface Spectator {
  /** pés no chão (de pé) ou o chão do degrau por baixo da cadeira (sentado) */
  pos: V3;
  /** rotação em Y: o +Z local é para onde olha */
  rot: number;
  pose: CrowdPose;
  kid?: boolean;
}

export const CROWD_UNIFORMS = {
  uCrowdTime: { value: 0 },
  uCarPos: { value: new THREE.Vector3(1e5, 0, 1e5) },
  uCarSpeed: { value: 0 },
  /** `?crowd=festa` (depuração): todos reagem como se o kart estivesse a passar */
  uCrowdForce: { value: typeof location !== 'undefined' && new URLSearchParams(location.search).get('crowd') === 'festa' ? 1 : 0 },
};

/** uma vez por imagem: o tempo corre sempre; a posição e a velocidade do carro a seguir */
export function updateCrowd(dt: number, x: number, y: number, z: number, speed: number): void {
  CROWD_UNIFORMS.uCrowdTime.value += dt;
  CROWD_UNIFORMS.uCarPos.value.set(x, y, z);
  CROWD_UNIFORMS.uCarSpeed.value = speed;
}

// --- peças e ossos ----------------------------------------------------------
const P = { skin: 0, top: 1, sleeve: 2, bottom: 3, shin: 4, shoe: 5, hairShort: 6, hairLong: 7, cap: 8, glasses: 9 } as const;
const B = { root: 0, spine: 1, head: 2, armL: 3, armR: 4, foreL: 5, foreR: 6 } as const;

interface Skeleton {
  hip: THREE.Vector3;
  neck: THREE.Vector3;
  head: THREE.Vector3;
  shL: THREE.Vector3;
  shR: THREE.Vector3;
  elL: THREE.Vector3;
  elR: THREE.Vector3;
  lean: number;
}

/** acumula triângulos (não indexados) com peça e osso por triângulo */
class Body {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly part: number[] = [];
  readonly bone: number[] = [];
  add(g: THREE.BufferGeometry, part: number | ((c: THREE.Vector3) => number), bone: number | ((c: THREE.Vector3) => number)): void {
    const n = g.index ? g.toNonIndexed() : g;
    if (!n.getAttribute('normal')) n.computeVertexNormals();
    const p = n.getAttribute('position');
    const q = n.getAttribute('normal');
    const c = new THREE.Vector3();
    for (let i = 0; i < p.count; i += 3) {
      c.set(0, 0, 0);
      for (let k = 0; k < 3; k++) c.x += p.getX(i + k) / 3, c.y += p.getY(i + k) / 3, c.z += p.getZ(i + k) / 3;
      const pa = typeof part === 'number' ? part : part(c);
      const bo = typeof bone === 'number' ? bone : bone(c);
      for (let k = 0; k < 3; k++) {
        this.pos.push(p.getX(i + k), p.getY(i + k), p.getZ(i + k));
        this.nor.push(q.getX(i + k), q.getY(i + k), q.getZ(i + k));
        this.part.push(pa);
        this.bone.push(bo);
      }
    }
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    g.setAttribute('aBone', new THREE.Float32BufferAttribute(this.bone, 1));
    g.computeBoundingSphere();
    // as poses (braços no ar) saem um pouco da caixa de repouso
    g.boundingSphere!.radius += 0.6;
    return g;
  }
}

const UP = new THREE.Vector3(0, 1, 0);

/** membro: tronco de cone de a a b, com esfera na ponta (articulação) */
function limb(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, radial: number, joint: 'a' | 'b' | 'both' | 'none'): THREE.BufferGeometry[] {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const cyl = new THREE.CylinderGeometry(rb, ra, len, radial, 1, true);
  const q = new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize());
  cyl.applyQuaternion(q);
  cyl.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  const out: THREE.BufferGeometry[] = [cyl];
  const rings = Math.max(3, Math.round(radial * 0.5));
  if (joint === 'a' || joint === 'both') out.push(new THREE.SphereGeometry(ra, radial, rings).translate(a.x, a.y, a.z));
  if (joint === 'b' || joint === 'both') out.push(new THREE.SphereGeometry(rb, radial, rings).translate(b.x, b.y, b.z));
  return out;
}

function ell(r: [number, number, number], at: THREE.Vector3 | [number, number, number], w: number, h: number): THREE.BufferGeometry {
  const s = new THREE.SphereGeometry(1, w, h);
  s.scale(r[0], r[1], r[2]);
  const p = Array.isArray(at) ? at : [at.x, at.y, at.z];
  return s.translate(p[0], p[1], p[2]);
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * Uma pessoa (adulto ~1,75 m) numa pose de base, olhando para +Z; o +X é a esquerda dela.
 * Sentada: a origem é o chão onde assentam os pés (o assento fica a ~0,45 m).
 */
function person(pose: CrowdPose, female: boolean, hi: boolean): { geo: THREE.BufferGeometry; sk: Skeleton } {
  const sit = pose === 'sit';
  const R = hi ? 8 : 5; // segmentos à volta
  const J: 'b' | 'none' = hi ? 'b' : 'none';
  const body = new Body();
  const hip = sit ? 0.48 : 0.93;
  const hz = sit ? -0.04 : 0;
  // --- tronco: perfil de revolução achatado à frente e atrás
  const prof: [number, number][] = female
    ? [[0, -0.1], [0.12, -0.09], [0.172, -0.02], [0.175, 0.05], [0.14, 0.15], [0.124, 0.21], [0.142, 0.3], [0.155, 0.37], [0.162, 0.44], [0.14, 0.5], [0.075, 0.535], [0.05, 0.545]]
    : [[0, -0.1], [0.12, -0.09], [0.158, -0.02], [0.163, 0.05], [0.148, 0.15], [0.146, 0.21], [0.165, 0.31], [0.18, 0.4], [0.19, 0.47], [0.16, 0.525], [0.08, 0.555], [0.055, 0.565]];
  const lathe = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), hi ? 12 : 6);
  lathe.scale(1, 1, 0.6);
  lathe.translate(0, hip, hz);
  // a linha do cinto: abaixo dela são as calças (e a bacia fica no osso de baixo)
  const belt = hip + 0.06;
  body.add(lathe, (c) => (c.y < belt ? P.bottom : P.top), (c) => (c.y < hip + 0.02 ? B.root : B.spine));
  if (female && hi) {
    for (const s of [-1, 1]) body.add(ell([0.052, 0.048, 0.035], [s * 0.062, hip + 0.355, hz + 0.062], 7, 4), P.top, B.spine);
  }
  // --- pescoço e cabeça
  const neck = v(0, hip + 0.6, hz);
  const head = v(0, hip + 0.73, hz + 0.012);
  body.add(limb(v(0, hip + 0.52, hz), v(0, hip + 0.66, hz + 0.005), 0.052, 0.046, R, 'none')[0], P.skin, B.head);
  const hs = female ? 0.95 : 1;
  body.add(ell([0.088 * hs, 0.112 * hs, 0.1 * hs], head, hi ? 12 : 7, hi ? 9 : 5), P.skin, B.head);
  if (hi) {
    // queixo, nariz e orelhas
    body.add(ell([0.068 * hs, 0.06, 0.07 * hs], [0, head.y - 0.055, head.z + 0.022], 9, 5), P.skin, B.head);
    const nose = new THREE.ConeGeometry(0.016, 0.04, 6);
    nose.rotateX(Math.PI / 2 + 0.35);
    nose.translate(0, head.y - 0.008, head.z + 0.102 * hs);
    body.add(nose, P.skin, B.head);
    for (const s of [-1, 1]) body.add(ell([0.012, 0.028, 0.02], [s * 0.09 * hs, head.y - 0.005, head.z - 0.005], 6, 5), P.skin, B.head);
  }
  // --- cabelo: curto (calote), comprido (calote + cortina atrás), boné, óculos
  const cap = (r: number, theta: number, tilt: number) => {
    const s = new THREE.SphereGeometry(1, hi ? 12 : 6, hi ? 5 : 3, 0, Math.PI * 2, 0, theta);
    s.scale(0.088 * hs * r, 0.112 * hs * r, 0.1 * hs * r);
    s.rotateX(tilt);
    return s.translate(head.x, head.y + 0.004, head.z - 0.004);
  };
  body.add(cap(1.08, Math.PI * 0.56, -0.5), P.hairShort, B.head);
  body.add(cap(1.1, Math.PI * 0.58, -0.45), P.hairLong, B.head);
  {
    const curtain = new THREE.CylinderGeometry(0.095 * hs, 0.11 * hs, female ? 0.3 : 0.2, hi ? 7 : 4, 1, true, Math.PI / 2 + 0.25, Math.PI - 0.5);
    curtain.scale(1, 1, 0.85);
    curtain.translate(head.x, head.y - (female ? 0.13 : 0.08), head.z - 0.012);
    body.add(curtain, P.hairLong, B.head);
    // pontas por dentro (a cortina vê-se dos dois lados)
    const inner = curtain.clone();
    inner.scale(0.97, 1, 0.97);
    const idx = inner.index;
    if (idx) for (let i = 0; i < idx.count; i += 3) { const t = idx.getX(i); idx.setX(i, idx.getX(i + 2)); idx.setX(i + 2, t); }
    const nn = inner.getAttribute('normal');
    for (let i = 0; i < nn.count; i++) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i));
    body.add(inner, P.hairLong, B.head);
  }
  body.add(cap(1.14, Math.PI * 0.48, -0.18), P.cap, B.head);
  {
    const brim = new THREE.CylinderGeometry(0.095, 0.095, 0.012, hi ? 8 : 4, 1, false, -Math.PI / 2, Math.PI);
    brim.scale(1, 1, 0.85);
    brim.rotateX(0.16);
    brim.translate(head.x, head.y + 0.055, head.z + 0.07);
    body.add(brim, P.cap, B.head);
  }
  if (hi) {
    const g = new RoundedBoxGeometry(0.15 * hs, 0.032, 0.02, 1, 0.008);
    g.translate(0, head.y + 0.012, head.z + 0.094 * hs);
    body.add(g, P.glasses, B.head);
  } else {
    body.add(new THREE.BoxGeometry(0.15, 0.03, 0.02).translate(0, head.y + 0.012, head.z + 0.092), P.glasses, B.head);
  }
  // --- braços (pose de base: sentado, mãos nas coxas; de pé, caídos e um pouco à frente)
  const sw = female ? 0.178 : 0.2;
  const shL = v(sw, hip + 0.46, hz - 0.005);
  const shR = v(-sw, hip + 0.46, hz - 0.005);
  const elbow = (s: number) => (sit ? v(s * (sw + 0.03), hip + 0.2, hz + 0.1) : v(s * (sw + 0.012), hip + 0.19, hz - 0.01));
  const wrist = (s: number) => (sit ? v(s * (sw - 0.04), hip + 0.1, hz + 0.36) : v(s * (sw - 0.02), hip - 0.07, hz + 0.07));
  for (const s of [1, -1]) {
    const a = s > 0 ? shL : shR;
    const e = elbow(s);
    const w = wrist(s);
    const boneU = s > 0 ? B.armL : B.armR;
    const boneF = s > 0 ? B.foreL : B.foreR;
    // ombro (camisola), braço: a parte de cima é manga; abaixo de ~meio, manga curta ou comprida
    if (hi) body.add(ell([0.062, 0.06, 0.06], a, 7, 4), P.top, B.spine);
    const ua = limb(a, e, female ? 0.044 : 0.05, female ? 0.036 : 0.041, R, J);
    const mid = a.clone().lerp(e, 0.45);
    for (const g of ua) body.add(g, (c) => (c.distanceTo(a) < mid.distanceTo(a) ? P.top : P.sleeve), boneU);
    for (const g of limb(e, w, female ? 0.035 : 0.04, female ? 0.026 : 0.03, R, 'none')) body.add(g, P.sleeve, boneF);
    // mão
    const dir = new THREE.Vector3().subVectors(w, e).normalize();
    const hand = hi ? new RoundedBoxGeometry(0.075, 0.11, 0.032, 1, 0.015) : new THREE.BoxGeometry(0.07, 0.1, 0.03);
    hand.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir));
    hand.translate(w.x + dir.x * 0.055, w.y + dir.y * 0.055, w.z + dir.z * 0.055);
    body.add(hand, P.skin, boneF);
  }
  // --- pernas e calçado
  for (const s of [1, -1]) {
    const lx = s * (female ? 0.088 : 0.095);
    const hp = sit ? v(lx, hip, hz + 0.05) : v(lx, hip - 0.03, 0);
    const kn = sit ? v(lx * 1.08, hip + 0.015, hz + 0.47) : v(lx, 0.5, 0.012);
    const an = sit ? v(lx * 1.12, 0.1, hz + 0.5) : v(lx, 0.1, -0.01);
    for (const g of limb(hp, kn, female ? 0.08 : 0.078, 0.056, R, J)) body.add(g, P.bottom, B.root);
    for (const g of limb(kn, an, 0.052, 0.038, R, 'none')) body.add(g, P.shin, B.root);
    const shoe = hi ? new RoundedBoxGeometry(female ? 0.085 : 0.1, 0.08, female ? 0.23 : 0.26, 1, 0.03) : new THREE.BoxGeometry(female ? 0.085 : 0.1, 0.08, female ? 0.23 : 0.26);
    shoe.translate(an.x, 0.045, an.z + 0.06);
    body.add(shoe, P.shoe, B.root);
  }
  const sk: Skeleton = {
    hip: v(0, hip, hz),
    neck,
    head,
    shL,
    shR,
    elL: elbow(1),
    elR: elbow(-1),
    lean: sit ? -0.07 : 0,
  };
  return { geo: body.geometry(), sk };
}

const geoCache = new Map<string, { geo: THREE.BufferGeometry; sk: Skeleton }>();
function personGeo(pose: CrowdPose, female: boolean, hi: boolean) {
  const k = `${pose}|${female}|${hi}`;
  let g = geoCache.get(k);
  if (!g) geoCache.set(k, (g = person(pose, female, hi)));
  return g;
}

// --- shader -------------------------------------------------------------------
const CROWD_GLSL = /* glsl */ `
attribute float aPart;
attribute float aBone;
attribute vec3 iTop;
attribute vec3 iBottom;
attribute vec3 iSkin;
attribute vec3 iHair;
attribute vec3 iAcc;
attribute vec4 iStyle;
uniform float uCrowdTime;
uniform vec3 uCarPos;
uniform float uCarSpeed;
uniform float uCrowdForce;
uniform vec3 uHip, uNeck, uShL, uShR, uElL, uElR, uHead;
uniform float uLean;
uniform float uStand;
varying vec3 vCrowdLocal;
varying float vCrowdPart;
varying float vCrowdBone;
varying vec3 vCrowdAcc;
varying float vCrowdStripe;
varying vec3 vCrowdHair;
varying float vCrowdRough;
varying vec3 vCrowdCol;

mat3 crX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 crY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 crZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
float crBit(float v, float b) { return mod(floor(v / b), 2.0); }

void crowdPose(inout vec3 p, inout vec3 n) {
  int part = int(aPart + 0.5);
  int bone = int(aBone + 0.5);
  float hs = iStyle.x;
  float fl = iStyle.y;
  float ph = iStyle.z;
  int beh = int(iStyle.w + 0.5);
  vCrowdLocal = p;
  vCrowdPart = aPart;
  vCrowdBone = aBone;
  // penteado: 0 curto, 1 comprido, 2 boné (curto por baixo), 3 rapado (nada), 4 comprido + boné
  int h = int(hs + 0.5);
  bool hide = (part == 6 && !(h == 0 || h == 2)) || (part == 7 && !(h == 1 || h == 4)) || (part == 8 && !(h == 2 || h == 4))
    || (part == 9 && crBit(fl, 4.0) < 0.5);

  // onde está e para onde olha (no mundo)
  mat4 M = modelMatrix * instanceMatrix;
  vec3 wp = (M * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec2 fw = normalize((M * vec4(0.0, 0.0, 1.0, 0.0)).xz);
  vec2 rt = normalize((M * vec4(1.0, 0.0, 0.0, 0.0)).xz);
  vec3 d = uCarPos - (wp + vec3(0.0, uHead.y, 0.0));
  float dist = length(d.xz);
  float yawT = atan(dot(d.xz, rt), dot(d.xz, fw));
  float t = uCrowdTime;
  // atenção: o kart perto e à frente (não se vira para trás)
  float att = (1.0 - smoothstep(70.0, 170.0, dist)) * (1.0 - smoothstep(1.7, 2.3, abs(yawT)));
  float idle = 0.4 * sin(t * 0.21 + ph * 40.0) + 0.25 * sin(t * 0.57 + ph * 17.0) + 0.3 * (fract(ph * 7.31) - 0.5);
  float yaw = mix(idle, clamp(yawT, -1.45, 1.45), att);
  float spineYaw = clamp(yaw * 0.32, -0.42, 0.42);
  float headYaw = clamp(yaw - spineYaw, -1.05, 1.05);
  float pitchT = clamp(atan(d.y, max(dist, 1.0)), -0.55, 0.25);
  float headPitch = mix(-0.08 + 0.06 * sin(t * 0.33 + ph * 9.0), pitchT, att);
  // entusiasmo: o kart a passar perto e depressa
  float exc = max(uCrowdForce, (1.0 - smoothstep(9.0, 36.0, dist)) * smoothstep(2.0, 7.0, uCarSpeed) * att);
  float breath = sin(t * 1.7 + ph * 30.0);

  float aLx = 0.0, aRx = 0.0, aLz = 0.0, aRz = 0.0, fLx = 0.0, fRx = 0.0, fLy = 0.0, fRy = 0.0;
  float lean = uLean + 0.012 * breath;
  float bounce = 0.0;
  float clap = sin(t * 14.0 + ph * 20.0);
  if (beh == 1) {
    // palmas: braços à frente, antebraços a fechar e abrir
    aLx = -(0.85 - 0.3 * uStand) * exc; aRx = aLx;
    fLx = -(0.7 + 1.0 * uStand) * exc; fRx = fLx;
    fLy = -(0.75 + 0.3 * clap) * exc; fRy = (0.75 + 0.3 * clap) * exc;
    lean += 0.12 * exc;
  } else if (beh == 2) {
    // acena com o braço direito
    aRx = -2.6 * exc; aRz = -0.25 * exc;
    fRx = -0.35 * exc; fRy = 0.6 * sin(t * 8.0 + ph * 10.0) * exc;
  } else if (beh == 3) {
    // filma com o telemóvel: mão direita à frente da cara
    aRx = -1.15 * exc; aRz = 0.35 * exc;
    fRx = -(1.25 + 0.9 * uStand) * exc; fRy = 0.55 * exc;
  } else if (beh == 4) {
    // os dois braços no ar
    aLx = -2.75 * exc; aRx = -2.75 * exc;
    aLz = 0.35 * exc; aRz = -0.35 * exc;
    bounce = 0.035 * abs(sin(t * 7.0 + ph * 5.0)) * exc;
  } else if (beh == 5) {
    // braços cruzados (sempre), descruza para apontar
    aLx = -0.35; aRx = -0.35;
    fLy = -1.1; fRy = 1.1; fLx = -0.5 - 0.9 * uStand; fRx = fLx;
  }
  // gesto de conversa de vez em quando (quem está calmo)
  if (beh == 0) {
    float talk = smoothstep(0.75, 0.95, sin(t * 0.3 + ph * 60.0));
    fRx = -0.6 * talk; fRy = 0.3 * talk * sin(t * 3.0 + ph);
  }

  if (hide) {
    p = uHead;
    n = vec3(0.0, 1.0, 0.0);
  } else {
    // antebraço (no cotovelo), braço (no ombro), cabeça (no pescoço), tronco (na bacia)
    if (bone == 5) { mat3 r = crY(fLy) * crX(fLx); p = r * (p - uElL) + uElL; n = r * n; }
    if (bone == 6) { mat3 r = crY(fRy) * crX(fRx); p = r * (p - uElR) + uElR; n = r * n; }
    if (bone == 3 || bone == 5) { mat3 r = crZ(aLz) * crX(aLx); p = r * (p - uShL) + uShL; n = r * n; }
    if (bone == 4 || bone == 6) { mat3 r = crZ(aRz) * crX(aRx); p = r * (p - uShR) + uShR; n = r * n; }
    if (bone == 2) { mat3 r = crY(headYaw) * crX(-headPitch); p = r * (p - uNeck) + uNeck; n = r * n; }
    if (bone >= 1) { mat3 r = crY(spineYaw) * crX(lean) * crZ(0.02 * sin(t * 0.4 + ph * 11.0)); p = r * (p - uHip) + uHip; n = r * n; }
    p.y += bounce;
  }

  // cor e rugosidade da peça
  float longSleeve = crBit(fl, 1.0);
  float shorts = crBit(fl, 2.0);
  float whiteShoes = crBit(fl, 8.0);
  vec3 col = iTop;
  float rough = 0.86;
  if (part == 0) { col = iSkin; rough = 0.52; }
  else if (part == 2) { col = longSleeve > 0.5 ? iTop : iSkin; rough = longSleeve > 0.5 ? 0.86 : 0.52; }
  else if (part == 3) { col = iBottom; rough = 0.9; }
  else if (part == 4) { col = shorts > 0.5 ? iSkin : iBottom; rough = shorts > 0.5 ? 0.52 : 0.9; }
  else if (part == 5) { col = whiteShoes > 0.5 ? vec3(0.78, 0.78, 0.76) : vec3(0.035, 0.035, 0.04); rough = 0.6; }
  else if (part == 6 || part == 7) { col = iHair; rough = 0.42; }
  else if (part == 8) { col = iAcc; rough = 0.75; }
  else if (part == 9) { col = vec3(0.015); rough = 0.06; }
  vCrowdCol = col;
  vCrowdRough = rough;
  vCrowdAcc = iAcc;
  vCrowdStripe = crBit(fl, 16.0);
  vCrowdHair = iHair;
}
`;

const CROWD_FRAG = /* glsl */ `
uniform vec3 uHead;
uniform vec3 uHip;
varying vec3 vCrowdLocal;
varying float vCrowdPart;
varying float vCrowdBone;
varying vec3 vCrowdAcc;
varying float vCrowdStripe;
varying vec3 vCrowdHair;
varying float vCrowdRough;
varying vec3 vCrowdCol;
vec3 crowdColor() {
  vec3 c = vCrowdCol;
  int part = int(vCrowdPart + 0.5);
  // camisola de equipa / com risca no peito
  if (part == 1 && vCrowdStripe > 0.5) {
    float y = vCrowdLocal.y - uHip.y;
    if (y > 0.27 && y < 0.36) c = vCrowdAcc;
  }
  // cara: olhos, sobrancelhas e boca (de perto)
  if (part == 0 && int(vCrowdBone + 0.5) == 2) {
    vec3 e = vCrowdLocal - uHead;
    if (e.z > 0.055) {
      float ex = abs(abs(e.x) - 0.034);
      if (ex < 0.013 && abs(e.y - 0.008) < 0.0075) c = vec3(0.06, 0.045, 0.04);
      else if (ex < 0.02 && abs(e.y - 0.03) < 0.005) c = mix(c, vCrowdHair, 0.8);
      else if (abs(e.x) < 0.022 && abs(e.y + 0.052) < 0.004) c *= vec3(0.72, 0.5, 0.48);
      else c *= 1.0 - 0.18 * smoothstep(0.02, 0.0, abs(e.y - 0.0)) * step(abs(e.x), 0.06);
    }
  }
  // um pouco mais escuro nas dobras de baixo (sombra de contacto barata)
  if (part == 3 || part == 1) c *= 0.88 + 0.12 * smoothstep(-0.1, 0.25, vCrowdLocal.y - uHip.y);
  return c;
}
`;

function patch(shader: THREE.WebGLProgramParametersWithUniforms, sk: Skeleton, depth: boolean): void {
  Object.assign(shader.uniforms, CROWD_UNIFORMS, {
    uHip: { value: sk.hip },
    uNeck: { value: sk.neck },
    uHead: { value: sk.head },
    uShL: { value: sk.shL },
    uShR: { value: sk.shR },
    uElL: { value: sk.elL },
    uElR: { value: sk.elR },
    uLean: { value: sk.lean },
    uStand: { value: sk.lean === 0 ? 1 : 0 },
  });
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\n' + CROWD_GLSL);
  if (depth) {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      'vec3 crowdP = vec3(position);\nvec3 crowdN = vec3(0.0, 1.0, 0.0);\ncrowdPose(crowdP, crowdN);\nvec3 transformed = crowdP;',
    );
    return;
  }
  shader.vertexShader = shader.vertexShader
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(normal);\nvec3 crowdP = vec3(position);\ncrowdPose(crowdP, objectNormal);')
    .replace('#include <begin_vertex>', 'vec3 transformed = crowdP;')
    .replace('#include <color_vertex>', '');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + CROWD_FRAG)
    .replace('#include <color_fragment>', 'diffuseColor.rgb *= crowdColor();')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vCrowdRough;');
}

const matCache = new Map<string, { mat: THREE.Material; depth: THREE.Material }>();
function crowdMats(key: string, sk: Skeleton) {
  let m = matCache.get(key);
  if (m) return m;
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (s) => patch(s, sk, false);
  mat.customProgramCacheKey = () => 'crowd';
  mat.userData.shared = true;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (s) => patch(s, sk, true);
  depth.customProgramCacheKey = () => 'crowd-depth';
  depth.userData.shared = true;
  m = { mat, depth };
  matCache.set(key, m);
  return m;
}

// --- roupa e aspeto ----------------------------------------------------------
const SKIN = ['#f3cfb3', '#eabf9c', '#e0ac85', '#d29a72', '#c08660', '#a56f4c', '#86573a', '#6a4430', '#4d3124'];
const SKIN_W = [3, 5, 6, 5, 4, 3, 2, 1.5, 1];
const HAIR = ['#14110f', '#231a14', '#3a2a1f', '#4e3727', '#6b4c33', '#8c6a46', '#b89463', '#d2b483', '#7b3b22', '#8f8a84', '#bdb8b0', '#dcd8d0'];
const HAIR_W = [5, 6, 6, 5, 3, 2, 1.2, 0.8, 0.8, 1.5, 1, 0.6];
const TOPS = [
  '#f2f1ec', '#f2f1ec', '#e9e6dd', '#1b1c1f', '#1b1c1f', '#2a3550', '#3b4b6e', '#6f7a86', '#9aa3ad', '#c9cdd1',
  '#b8312c', '#d8473a', '#1d4f91', '#2f6db3', '#e5c21e', '#f0a830', '#3c7a46', '#6e8f4a', '#7a2a5c', '#e98aa8',
  '#9cc3e0', '#c9b48a', '#5a4632', '#e86a1c', '#0f6e6e', '#f5e6c8',
];
const BOTTOMS = ['#2c3e5c', '#33496b', '#3f5a80', '#4f6c92', '#1e2633', '#1a1b1e', '#25272b', '#3f4145', '#6b6457', '#8a7f68', '#c7bb9e', '#5c5f63', '#2f3f2a'];
const ACC = ['#c8302a', '#1d3f73', '#151515', '#f2f1ec', '#e5c21e', '#1f8a4c', '#e86a1c', '#2f6db3'];

/** roupa usada: um pouco menos saturada que a cor de catálogo */
function mute(c: THREE.Color, k: number): THREE.Color {
  const l = c.r * 0.3 + c.g * 0.55 + c.b * 0.15;
  return c.lerp(new THREE.Color(l, l, l), k);
}

function pickW<T>(a: T[], w: number[], r: number): T {
  const tot = w.reduce((s, x) => s + x, 0);
  let x = r * tot;
  for (let i = 0; i < a.length; i++) if ((x -= w[i]) <= 0) return a[i];
  return a[a.length - 1];
}

interface Look {
  female: boolean;
  scale: number;
  top: THREE.Color;
  bottom: THREE.Color;
  skin: THREE.Color;
  hair: THREE.Color;
  acc: THREE.Color;
  style: [number, number, number, number];
}

function look(rnd: () => number, kid: boolean): Look {
  const female = rnd() < 0.42;
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const old = !kid && rnd() < 0.18;
  const hair = old ? pick(['#8f8a84', '#bdb8b0', '#dcd8d0', '#6b665f']) : pickW(HAIR, HAIR_W, rnd());
  // penteado: 0 curto, 1 comprido, 2 boné, 3 rapado, 4 comprido + boné
  let hs: number;
  if (female) hs = rnd() < 0.78 ? (rnd() < 0.15 ? 4 : 1) : rnd() < 0.5 ? 0 : 2;
  else hs = rnd() < 0.27 ? 2 : rnd() < 0.12 ? 3 : rnd() < 0.05 ? 1 : 0;
  const longSleeve = rnd() < 0.3 ? 1 : 0;
  const shorts = !old && rnd() < (kid ? 0.45 : 0.22) ? 2 : 0;
  const glasses = !kid && rnd() < 0.24 ? 4 : 0;
  const white = rnd() < 0.45 ? 8 : 0;
  const stripe = rnd() < 0.2 ? 16 : 0;
  // 0 calmo, 1 palmas, 2 acena, 3 filma, 4 braços no ar, 5 braços cruzados
  const r = rnd();
  const beh = kid ? (r < 0.35 ? 2 : r < 0.6 ? 4 : r < 0.85 ? 1 : 0) : r < 0.3 ? 0 : r < 0.55 ? 1 : r < 0.65 ? 2 : r < 0.78 ? 3 : r < 0.84 ? 4 : 5;
  return {
    female,
    scale: kid ? 0.6 + rnd() * 0.15 : (female ? 0.93 : 0.98) + (rnd() - 0.5) * 0.09,
    top: mute(new THREE.Color(pick(TOPS)), 0.2).multiplyScalar(0.9 + rnd() * 0.12),
    bottom: new THREE.Color(shorts && rnd() < 0.5 ? pick(['#c7bb9e', '#8a7f68', '#3f5a80', '#5c5f63']) : pick(BOTTOMS)),
    skin: new THREE.Color(pickW(SKIN, SKIN_W, rnd())),
    hair: new THREE.Color(hair),
    acc: new THREE.Color(pick(ACC)),
    style: [hs, longSleeve + shorts + glasses + white + stripe, rnd(), beh],
  };
}

// --- montagem ----------------------------------------------------------------
const LOD_DIST = 40;

/**
 * O público de uma bancada (um grupo, para o nível de pormenor): uma malha instanciada
 * por pose × género × pormenor. As instâncias assentam no chão como as outras (o
 * `liftToTerrain` desloca as matrizes).
 */
export function buildCrowd(list: Spectator[], rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'publico';
  if (!list.length) return g;
  const buckets = new Map<string, { s: Spectator; l: Look }[]>();
  for (const s of list) {
    const l = look(rnd, !!s.kid);
    const k = `${s.pose}|${l.female}`;
    (buckets.get(k) ?? buckets.set(k, []).get(k)!).push({ s, l });
  }
  const hiMeshes: THREE.InstancedMesh[] = [];
  const loMeshes: THREE.InstancedMesh[] = [];
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  for (const [k, items] of buckets) {
    const [pose, fem] = k.split('|') as [CrowdPose, string];
    const female = fem === 'true';
    const n = items.length;
    const attrs = {
      iTop: new Float32Array(n * 3),
      iBottom: new Float32Array(n * 3),
      iSkin: new Float32Array(n * 3),
      iHair: new Float32Array(n * 3),
      iAcc: new Float32Array(n * 3),
      iStyle: new Float32Array(n * 4),
    };
    const mats: THREE.Matrix4[] = [];
    items.forEach(({ s, l }, i) => {
      l.top.toArray(attrs.iTop, i * 3);
      l.bottom.toArray(attrs.iBottom, i * 3);
      l.skin.toArray(attrs.iSkin, i * 3);
      l.hair.toArray(attrs.iHair, i * 3);
      l.acc.toArray(attrs.iAcc, i * 3);
      attrs.iStyle.set(l.style, i * 4);
      q.setFromAxisAngle(UP, s.rot);
      // criança sentada: a bacia à altura do assento (as pernas ficam no ar)
      const lift = s.pose === 'sit' && l.scale < 0.9 ? 0.48 * (1 - l.scale) : 0;
      m.compose(new THREE.Vector3(s.pos[0], s.pos[1] + lift, s.pos[2]), q, new THREE.Vector3(l.scale, l.scale, l.scale));
      mats.push(m.clone());
    });
    for (const hi of [true, false]) {
      const { geo, sk } = personGeo(pose, female, hi);
      const { mat, depth } = crowdMats(`${pose}|${female}`, sk);
      const im = new THREE.InstancedMesh(geo.clone(), mat, n);
      im.geometry.boundingSphere = geo.boundingSphere!.clone();
      for (const [name, arr] of Object.entries(attrs)) {
        im.geometry.setAttribute(name, new THREE.InstancedBufferAttribute(arr, name === 'iStyle' ? 4 : 3));
      }
      mats.forEach((x, i) => im.setMatrixAt(i, x));
      im.customDepthMaterial = depth;
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.visible = !hi;
      (hi ? hiMeshes : loMeshes).push(im);
      g.add(im);
    }
  }
  // troca de pormenor pela distância da câmara ao centro da bancada
  const probe = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
  probe.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
  probe.geometry.setDrawRange(0, 0);
  probe.frustumCulled = false;
  let ctr: THREE.Sphere | null = null;
  probe.onBeforeRender = (_r, _s, cam) => {
    if (!ctr) {
      ctr = loMeshes[0].boundingSphere!.clone();
      for (const im of loMeshes) ctr.union(im.boundingSphere!);
    }
    const near = cam.position.distanceTo(ctr.center) - ctr.radius < LOD_DIST;
    for (const im of hiMeshes) im.visible = near;
    for (const im of loMeshes) im.visible = !near;
  };
  g.add(probe);
  return g;
}

/** triângulos por pessoa (para os testes de custo) */
export function crowdTriangles(): { hi: number; lo: number } {
  const c = (hi: boolean) => personGeo('sit', false, hi).geo.getAttribute('position').count / 3;
  return { hi: c(true), lo: c(false) };
}
