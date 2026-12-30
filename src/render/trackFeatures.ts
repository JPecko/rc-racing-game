import * as THREE from 'three';
import type { Track } from '../track/track';
import { bindTuning, TRACK } from './light/materialPhys';

/**
 * Corretores (riscas vermelhas/brancas no interior das curvas), por cima do
 * piso. As zonas de piso (também as laterais) vêm pintadas no próprio piso
 * (trackMesh.ts). Tinta de estrada sobre betão: mais lisa e brilhante do que o
 * asfalto (rugosidade ~0,4), branco ~0,74 de albedo e vermelho de pigmento.
 */
export function buildTrackFeatures(track: Track): THREE.Group {
  const g = new THREE.Group();
  const n = track.count;
  const red = new THREE.Color('#c8352e');
  const white = new THREE.Color('#dedcd6');
  // m por risca: metade do ciclo do "trrr" do som (RC: 0,25 m; kart: 0,5 m)
  const stripe = track.disc.audio.kerbStripe / 2;

  for (const k of track.kerbs) {
    const lat0 = (track.halfWidth - track.disc.track.kerbWidth) * k.side;
    const lat1 = track.halfWidth * k.side;
    const idx: number[] = [];
    for (let i = k.from; i !== k.to; i = (i + 1) % n) idx.push(i);
    idx.push(k.to);
    g.add(
      strip(track, idx, () => [lat0, lat1], (i) => (Math.floor(track.dist[i] / stripe) % 2 === 0 ? red : white), 0.006),
    );
  }
  return g;
}

function strip(
  track: Track,
  idx: number[],
  lats: (i: number) => [number, number],
  color: (i: number) => THREE.Color,
  y: number,
): THREE.Mesh {
  const m = idx.length;
  const pos = new Float32Array(m * 2 * 3);
  const col = new Float32Array(m * 2 * 3);
  idx.forEach((i, k) => {
    const [a, b] = lats(i);
    const c = color(i);
    for (let s = 0; s < 2; s++) {
      const lat = s === 0 ? a : b;
      const v = (k * 2 + s) * 3;
      pos[v] = track.px[i] + track.leftX(i) * lat;
      pos[v + 1] = y + track.py[i];
      pos[v + 2] = track.pz[i] + track.leftZ(i) * lat;
      col[v] = c.r;
      col[v + 1] = c.g;
      col[v + 2] = c.b;
    }
  });
  const ind: number[] = [];
  for (let k = 0; k < m - 1; k++) {
    const a = k * 2;
    ind.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(ind);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, side: THREE.DoubleSide });
  bindTuning(mat, (m) => (m.roughness = TRACK.kerbRough.value));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}
