import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarParams } from '../physics/car';
import { canvasTexture, makeCanvas } from './textures';

/**
 * Modelo 3D de um buggy 1/10. Eixos locais: +X frente, -Z esquerda, +Y cima.
 *
 * Carroçaria em lexan pintado (MeshPhysicalMaterial com verniz/clearcoat, reflete
 * o céu pelo mapa de ambiente), janelas e número em autocolante, pneus com
 * pitões, jantes de prato, amortecedores com mola, torres e braços de suspensão.
 * A cor da carroçaria é configurável; o fantasma usa materiais translúcidos.
 * As peças fixas são fundidas por material para poupar chamadas de desenho.
 */
export class CarMesh {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly steerPivots: THREE.Group[] = [];
  private readonly wheels: THREE.Group[] = [];
  private readonly shellMat: THREE.MeshPhysicalMaterial;
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  constructor(params: CarParams, color: string, ghost = false, number = '7') {
    const ghostify = <M extends THREE.Material>(m: M): M => {
      if (ghost) {
        m.transparent = true;
        m.opacity = 0.35;
        m.depthWrite = false;
      }
      this.materials.push(m);
      return m;
    };
    const std = (c: string, rough: number, metal = 0) =>
      ghostify(new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal }));

    this.shellMat = ghostify(
      new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.5,
        metalness: 0,
        envMapIntensity: 0.6,
        clearcoat: 0.8,
        clearcoatRoughness: 0.06,
        map: ghost ? null : shellDecals(number),
      }),
    );
    // o mapa é um autocolante por cima da pintura: onde é transparente vê-se a cor
    this.shellMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 decal = texture2D( map, vMapUv );
          diffuseColor.rgb = mix( diffuseColor.rgb, decal.rgb, decal.a );
        #endif`,
      );
    };
    this.shellMat.customProgramCacheKey = () => 'shell-decal';
    const plastic = std('#1b1c1e', 0.55);
    const alu = std('#a7b0ba', 0.3, 0.85);
    const gold = std('#d9a441', 0.3, 0.9);
    const spring = std('#d23b2a', 0.4, 0.3);
    const tireMat = std('#161616', 0.92);
    const rimMat = std('#f2f2ee', 0.35);

    const a = params.cgToFront;
    const b = params.cgToRear;
    const t = params.trackWidth / 2;
    const R = params.wheelRadius;
    const ride = R + 0.005;

    this.body.position.y = ride;
    this.root.add(this.body);

    const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const put = (mat: THREE.Material, geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      geo.applyMatrix4(
        new THREE.Matrix4().compose(
          new THREE.Vector3(x, y, z),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
          new THREE.Vector3(1, 1, 1),
        ),
      );
      if (!parts.has(mat)) parts.set(mat, []);
      parts.get(mat)!.push(geo.index ? geo.toNonIndexed() : geo);
    };

    // --- chassis (placa de alumínio), bateria e caixas de diferencial
    put(alu, new THREE.BoxGeometry(a + b + 0.1, 0.005, 0.1), (a - b) / 2, -0.016, 0);
    put(plastic, new THREE.BoxGeometry(0.14, 0.024, 0.048), 0.01, -0.002, 0.026);
    put(plastic, new THREE.BoxGeometry(0.06, 0.04, 0.06), -b + 0.005, 0.004, 0);
    put(plastic, new THREE.BoxGeometry(0.05, 0.03, 0.055), a - 0.005, -0.002, 0);
    // motor e dissipador atrás
    put(gold, new THREE.CylinderGeometry(0.018, 0.018, 0.05, 12), -b + 0.035, 0.012, -0.03, Math.PI / 2);
    // para-choques da frente
    put(plastic, new THREE.BoxGeometry(0.03, 0.012, 0.11), a + 0.07, -0.012, 0, 0, 0, 0.3);

    // --- carroçaria (lexan) e asa
    const shell = shellGeometry();
    put(this.shellMat, shell, 0, -0.006, 0);
    const wing = new THREE.BoxGeometry(0.075, 0.003, 0.2);
    const wingUv = wing.attributes.uv;
    for (let i = 0; i < wingUv.count; i++) wingUv.setXY(i, 0.995, 0.995); // zona sem autocolantes
    put(this.shellMat, wing, -b - 0.05, 0.085, 0, 0, 0, 0.12);
    for (const s of [-1, 1]) {
      const plate = new THREE.BoxGeometry(0.075, 0.03, 0.003);
      const pu = plate.attributes.uv;
      for (let i = 0; i < pu.count; i++) pu.setXY(i, 0.995, 0.995);
      put(this.shellMat, plate, -b - 0.05, 0.075, s * 0.1);
      put(plastic, new THREE.BoxGeometry(0.025, 0.06, 0.004), -b - 0.035, 0.055, s * 0.035, 0, 0, 0.25);
    }
    // antena
    put(plastic, new THREE.CylinderGeometry(0.0015, 0.0015, 0.12, 4), -0.03, 0.09, 0.04, 0.12);

    // --- torres e amortecedores (corpo dourado + mola vermelha)
    for (const [x, lean] of [
      [a - 0.025, 0.35],
      [-b + 0.025, -0.35],
    ] as const) {
      put(plastic, new THREE.BoxGeometry(0.012, 0.055, 0.15), x, 0.03, 0);
      for (const s of [-1, 1]) {
        const roll = s * 0.55;
        const zc = s * (t - 0.06);
        put(gold, new THREE.CylinderGeometry(0.0065, 0.0065, 0.05, 8), x + lean * 0.02, 0.022, zc, roll, 0, lean * 0.3);
        put(spring, springGeometry(0.0095, 0.04, 6), x + lean * 0.02, 0.018, zc, roll, 0, lean * 0.3);
      }
    }

    for (const [mat, geos] of parts) {
      const mesh = new THREE.Mesh(mergeGeometries(geos)!, mat);
      geos.forEach((g) => g.dispose());
      this.geometries.push(mesh.geometry);
      this.body.add(mesh);
    }

    // --- braços de suspensão e semieixos (ficam presos às rodas, fora da carroçaria)
    const armGeos: THREE.BufferGeometry[] = [];
    const shaftGeos: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      for (const x of [a, -b]) {
        const arm = new THREE.BoxGeometry(0.034, 0.006, t - 0.035);
        arm.translate(x, ride - 0.014, s * (t / 2 + 0.005));
        armGeos.push(arm.toNonIndexed());
        const shaft = new THREE.CylinderGeometry(0.003, 0.003, t - 0.03, 6);
        shaft.rotateX(Math.PI / 2);
        shaft.translate(x, R, s * (t / 2));
        shaftGeos.push(shaft.toNonIndexed());
      }
    }
    const arms = new THREE.Mesh(mergeGeometries(armGeos)!, plastic);
    const shafts = new THREE.Mesh(mergeGeometries(shaftGeos)!, alu);
    this.geometries.push(arms.geometry, shafts.geometry);
    this.root.add(arms, shafts);

    // --- rodas: FL, FR, RL, RR (esquerda = -Z)
    const frontTire = tireGeometry(R, 0.036);
    const rearTire = tireGeometry(R, 0.044);
    const frontRim = rimGeometry(R * 0.62, 0.034);
    const rearRim = rimGeometry(R * 0.62, 0.042);
    this.geometries.push(frontTire, rearTire, frontRim, rearRim);
    const positions: [number, number][] = [
      [a, -t],
      [a, t],
      [-b, -t],
      [-b, t],
    ];
    positions.forEach(([x, z], i) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, R, z);
      const wheel = new THREE.Group();
      const front = i < 2;
      const tire = new THREE.Mesh(front ? frontTire : rearTire, tireMat);
      const rim = new THREE.Mesh(front ? frontRim : rearRim, rimMat);
      // a face "de fora" da jante vira para o exterior do carro
      if (z > 0) {
        tire.rotation.y = Math.PI;
        rim.rotation.y = Math.PI;
      }
      wheel.add(tire, rim);
      pivot.add(wheel);
      this.root.add(pivot);
      this.wheels.push(wheel);
      if (front) this.steerPivots.push(pivot);
    });

    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = !ghost;
        o.receiveShadow = !ghost;
      }
    });
  }

  setColor(color: string): void {
    this.shellMat.color.set(color);
  }

  /** mapa de ambiente próprio (reflexos dinâmicos) em todos os materiais; null = volta ao scene.environment */
  setEnvMap(texture: THREE.Texture | null, intensity = 1): void {
    for (const m of this.materials) {
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      if ((m.envMap === null) !== (texture === null)) m.needsUpdate = true;
      m.envMap = texture;
      m.envMapIntensity = intensity;
    }
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  update(x: number, z: number, yaw: number, steer: number, wheelSpin: number[] | null, accLong = 0, accLat = 0): void {
    this.root.position.set(x, 0, z);
    this.root.rotation.y = yaw;
    for (const p of this.steerPivots) p.rotation.y = steer;
    if (wheelSpin) this.wheels.forEach((w, i) => (w.rotation.z = -wheelSpin[i]));
    // inclinação visual pela transferência de carga (exagerada para se notar)
    const pitch = THREE.MathUtils.clamp(accLong * 0.006, -0.09, 0.09);
    const roll = THREE.MathUtils.clamp(accLat * 0.007, -0.11, 0.11);
    this.body.rotation.set(roll, 0, pitch);
  }

  dispose(): void {
    this.materials.forEach((m) => {
      if (m instanceof THREE.MeshStandardMaterial) m.map?.dispose();
      m.dispose();
    });
    this.geometries.forEach((g) => g.dispose());
  }
}

// ---------------------------------------------------------------------------

/** estações da carroçaria: x (m), meia-largura, altura */
const SHELL: [number, number, number][] = [
  [-0.15, 0.001, 0.001],
  [-0.15, 0.05, 0.03],
  [-0.12, 0.06, 0.045],
  [-0.06, 0.066, 0.068],
  [0.0, 0.066, 0.08],
  [0.05, 0.06, 0.07],
  [0.1, 0.048, 0.046],
  [0.15, 0.038, 0.031],
  [0.2, 0.028, 0.022],
  [0.235, 0.018, 0.016],
  [0.242, 0.001, 0.002],
];
const SHELL_X0 = -0.15;
const SHELL_X1 = 0.242;

/**
 * Carroçaria por secções (loft): cada estação é uma superelipse — laterais quase
 * verticais e tejadilho arredondado. UV: u ao longo do carro, v à volta (0 = baixo
 * esquerdo, 0.5 = topo, 1 = baixo direito), para os autocolantes.
 */
function shellGeometry(): THREE.BufferGeometry {
  const NV = 18;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  // mais estações por interpolação suave entre as chaves
  const st: [number, number, number][] = [];
  for (let k = 0; k < SHELL.length - 1; k++) {
    const [x0, w0, h0] = SHELL[k];
    const [x1, w1, h1] = SHELL[k + 1];
    const steps = x1 - x0 < 1e-6 ? 1 : 3;
    for (let s = 0; s < steps; s++) {
      const f = s / steps;
      const e = f * f * (3 - 2 * f);
      st.push([x0 + (x1 - x0) * f, w0 + (w1 - w0) * e, h0 + (h1 - h0) * e]);
    }
  }
  st.push(SHELL[SHELL.length - 1]);
  for (const [x, w, h] of st) {
    for (let j = 0; j <= NV; j++) {
      const th = (j / NV) * Math.PI;
      const c = Math.cos(th);
      const s = Math.sin(th);
      const z = -Math.sign(c) * Math.pow(Math.abs(c), 0.7) * w;
      const y = Math.pow(s, 0.55) * h;
      pos.push(x, y, z);
      uv.push((x - SHELL_X0) / (SHELL_X1 - SHELL_X0), j / NV);
    }
  }
  for (let i = 0; i < st.length - 1; i++) {
    for (let j = 0; j < NV; j++) {
      const p = i * (NV + 1) + j;
      const q = p + NV + 1;
      idx.push(p, q, p + 1, p + 1, q, q + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // garante normais para fora (o sentido dos triângulos depende da convenção acima)
  const n = geo.attributes.normal;
  const top = Math.floor(NV / 2);
  const mid = Math.floor(st.length / 2) * (NV + 1) + top;
  if (n.getY(mid) < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    geo.setIndex(idx);
    geo.computeVertexNormals();
  }
  geo.deleteAttribute('normal');
  geo.computeVertexNormals();
  return geo;
}

/** autocolantes da carroçaria: janelas fumadas, números e riscas */
function shellDecals(number: string): THREE.Texture {
  const W = 512;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);
  const X = (x: number) => ((x - SHELL_X0) / (SHELL_X1 - SHELL_X0)) * W;
  const Y = (v: number) => (1 - v) * H; // flipY
  // janelas: para-brisas e laterais
  ctx.fillStyle = 'rgba(18,22,28,0.96)';
  ctx.beginPath();
  ctx.ellipse(X(0.045), Y(0.5), X(0.08) - X(0.045), H * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const v of [0.27, 0.73]) {
    ctx.beginPath();
    ctx.ellipse(X(0.005), Y(v), X(0.055) - X(0.005), H * 0.05, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // riscas pretas e brancas no capot
  ctx.fillStyle = 'rgba(20,20,20,0.95)';
  ctx.fillRect(X(0.09), Y(0.535), X(0.245) - X(0.09), H * 0.02);
  ctx.fillRect(X(0.09), Y(0.485), X(0.245) - X(0.09), H * 0.02);
  ctx.fillStyle = 'rgba(245,245,245,0.95)';
  ctx.fillRect(X(-0.15), Y(0.12), X(0.24) - X(-0.15), H * 0.025);
  ctx.fillRect(X(-0.15), Y(0.905), X(0.24) - X(-0.15), H * 0.025);
  // números: nas ilhargas e no capot
  const roundel = (x: number, v: number, r: number) => {
    ctx.fillStyle = '#f7f7f7';
    ctx.beginPath();
    ctx.arc(X(x), Y(v), r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#111';
    ctx.stroke();
    ctx.fillStyle = '#111';
    ctx.font = `bold ${Math.round(r * 1.35)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(number, X(x), Y(v) + r * 0.08);
  };
  roundel(-0.085, 0.24, 20);
  roundel(-0.085, 0.76, 20);
  roundel(0.16, 0.5, 16);
  const tex = canvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** pneu de pitões: carcaça arredondada (lathe) + pitões em três filas */
function tireGeometry(R: number, w: number): THREE.BufferGeometry {
  const pin = 0.0035;
  const r0 = R - pin;
  const prof: THREE.Vector2[] = [];
  const inner = R * 0.6;
  prof.push(new THREE.Vector2(inner, -w / 2));
  for (let k = 0; k <= 8; k++) {
    const a = -Math.PI / 2 + (k / 8) * Math.PI;
    prof.push(new THREE.Vector2(r0 - w * 0.18 + Math.cos(a) * w * 0.18, Math.sin(a) * (w / 2)));
  }
  prof.push(new THREE.Vector2(inner, w / 2));
  const carcass = new THREE.LatheGeometry(prof, 28);
  carcass.rotateX(Math.PI / 2); // eixo da lathe (Y) → eixo da roda (Z)
  const geos: THREE.BufferGeometry[] = [carcass.toNonIndexed()];
  const N = 20;
  for (let row = 0; row < 3; row++) {
    const zc = (row - 1) * w * 0.33;
    for (let k = 0; k < N; k++) {
      const ang = ((k + (row % 2) * 0.5) / N) * Math.PI * 2;
      const rr = row === 1 ? r0 : r0 - 0.0012;
      const p = new THREE.BoxGeometry(pin * 1.3, 0.0045, w * 0.22);
      p.translate(0, rr + pin / 2, zc);
      p.rotateZ(ang - Math.PI / 2);
      geos.push(p.toNonIndexed());
    }
  }
  const g = mergeGeometries(geos)!;
  geos.forEach((x) => x.dispose());
  carcass.dispose();
  return g;
}

/** jante de prato com raios, face exterior para -Z */
function rimGeometry(r: number, w: number): THREE.BufferGeometry {
  const geos: THREE.BufferGeometry[] = [];
  const barrel = new THREE.CylinderGeometry(r, r, w, 18, 1, true);
  barrel.rotateX(Math.PI / 2);
  geos.push(barrel.toNonIndexed());
  const dish = new THREE.CylinderGeometry(r * 0.98, r * 0.98, 0.003, 18);
  dish.rotateX(Math.PI / 2);
  dish.translate(0, 0, -w * 0.3);
  geos.push(dish.toNonIndexed());
  for (let k = 0; k < 6; k++) {
    const s = new THREE.BoxGeometry(0.004, r * 1.8, 0.004);
    s.rotateZ((k / 6) * Math.PI);
    s.translate(0, 0, -w * 0.45);
    geos.push(s.toNonIndexed());
  }
  const hub = new THREE.CylinderGeometry(r * 0.3, r * 0.3, w * 0.5, 6);
  hub.rotateX(Math.PI / 2);
  hub.translate(0, 0, -w * 0.3);
  geos.push(hub.toNonIndexed());
  for (const g of geos) g.deleteAttribute('uv');
  const g = mergeGeometries(geos)!;
  geos.forEach((x) => x.dispose());
  return g;
}

/** mola helicoidal (tubo em espiral) ao longo do eixo Y */
function springGeometry(r: number, len: number, turns: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const N = turns * 10;
  for (let i = 0; i <= N; i++) {
    const a = (i / 10) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * r, (i / N - 0.5) * len, Math.sin(a) * r));
  }
  const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), N, 0.0013, 4, false);
  return geo;
}
