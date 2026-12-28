import * as THREE from 'three';

/**
 * Carroçaria em lexan "cab-forward" de um buggy 1/10 genérico, gerada por secções
 * (loft) com interpolação de Hermite entre estações: bico baixo e estreito entre os
 * amortecedores da frente, para-brisas inclinado, cabine larga sobre a eletrónica e
 * traseira que cai até à torre de trás (aberta atrás e por baixo, como uma casca real).
 *
 * Coordenadas do carro (m): +X frente, +Y cima, -Z esquerda, chão em y = 0.
 * UV: u ao longo do carro (proporcional a x), v à volta da secção
 * (0 = aresta de baixo esquerda, 0.5 = topo, 1 = aresta de baixo direita).
 */

/** x, altura da aresta de baixo, meia-largura em baixo, altura do topo, estreitamento no topo */
const STATIONS: [number, number, number, number, number][] = [
  [0.229, 0.0432, 0.0012, 0.0442, 0.0],
  [0.225, 0.0418, 0.011, 0.0478, 0.05],
  [0.214, 0.0398, 0.019, 0.052, 0.1],
  [0.195, 0.0375, 0.026, 0.0558, 0.12],
  [0.168, 0.0345, 0.032, 0.0605, 0.14],
  [0.135, 0.031, 0.04, 0.0655, 0.16],
  [0.105, 0.0265, 0.052, 0.071, 0.2],
  [0.075, 0.0255, 0.064, 0.084, 0.26],
  [0.045, 0.025, 0.071, 0.098, 0.31],
  [0.012, 0.025, 0.075, 0.1065, 0.34],
  [-0.022, 0.025, 0.076, 0.1075, 0.34],
  [-0.05, 0.0255, 0.074, 0.1, 0.32],
  [-0.072, 0.026, 0.069, 0.087, 0.28],
  [-0.088, 0.027, 0.064, 0.075, 0.24],
];

export const SHELL_X0 = STATIONS[STATIONS.length - 1][0];
export const SHELL_X1 = STATIONS[0][0];

/** parâmetros da secção em x (Hermite cúbico com declives de Catmull-Rom) */
function section(x: number): [number, number, number, number] {
  const S = STATIONS;
  // estações estão por ordem decrescente de x
  let k = 0;
  while (k < S.length - 2 && x < S[k + 1][0]) k++;
  const x0 = S[k][0];
  const x1 = S[k + 1][0];
  const f = THREE.MathUtils.clamp((x - x0) / (x1 - x0), 0, 1);
  const dx = x1 - x0;
  const out: [number, number, number, number] = [0, 0, 0, 0];
  const h00 = 2 * f ** 3 - 3 * f * f + 1;
  const h10 = f ** 3 - 2 * f * f + f;
  const h01 = -2 * f ** 3 + 3 * f * f;
  const h11 = f ** 3 - f * f;
  for (let p = 1; p <= 4; p++) {
    const slope = (i: number) => {
      const a = S[Math.max(0, i - 1)];
      const b = S[Math.min(S.length - 1, i + 1)];
      return (b[p] - a[p]) / (b[0] - a[0]);
    };
    out[p - 1] = h00 * S[k][p] + h10 * dx * slope(k) + h01 * S[k + 1][p] + h11 * dx * slope(k + 1);
  }
  return out;
}

/** ponto da carroçaria para (x, v) */
export function shellPoint(x: number, v: number, target = new THREE.Vector3()): THREE.Vector3 {
  const [y0, w, top, pinch] = section(x);
  const th = v * Math.PI;
  const c = Math.cos(th);
  const s = Math.max(0, Math.sin(th));
  const yy = Math.pow(s, 0.45);
  const zz = Math.sign(c) * Math.pow(Math.abs(c), 0.55);
  return target.set(x, y0 + yy * (top - y0), -zz * w * (1 - pinch * Math.pow(yy, 2.5)));
}

/** geometria da carroçaria (coordenadas do carro) */
export function shellGeometry(NS = 48, NV = 36): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  for (let i = 0; i <= NS; i++) {
    // espaçamento em cosseno: mais estações no bico e na aresta de trás
    const s = 0.5 - 0.5 * Math.cos((i / NS) * Math.PI);
    const x = SHELL_X1 - s * (SHELL_X1 - SHELL_X0);
    for (let j = 0; j <= NV; j++) {
      const v = j / NV;
      shellPoint(x, v, p);
      pos.push(p.x, p.y, p.z);
      uv.push((x - SHELL_X0) / (SHELL_X1 - SHELL_X0), v);
    }
  }
  for (let i = 0; i < NS; i++) {
    for (let j = 0; j < NV; j++) {
      const a = i * (NV + 1) + j;
      const b = a + NV + 1;
      // x decresce com i e z cresce com j (esquerda → direita): normais para fora
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  // confirma o sentido (normal do topo da cabine para cima); inverte se preciso
  const top = Math.floor(NS / 2) * (NV + 1) + NV / 2;
  if (geo.attributes.normal.getY(top) < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    geo.setIndex(idx);
    geo.computeVertexNormals();
  }
  return geo;
}
