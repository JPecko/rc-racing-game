import * as THREE from 'three';
import type { HallAlbedo, HallInfo } from './hallLight';

/**
 * Mapa de ambiente (IBL) de um pavilhão: em vez da sala genérica do three
 * (`RoomEnvironment`, igual em todo o lado), uma caixa com as medidas do pavilhão, o chão,
 * as paredes (bloco escuro em baixo, painel claro em cima) e o teto com a radiância que têm
 * de facto (luz recebida × albedo / π) e as luminárias no sítio certo, com a luminância
 * física. Passa pelo PMREM a partir de um ponto do pavilhão (à altura do capacete): os
 * reflexos das luminárias na carroçaria, na viseira e no chão ficam com a forma, a posição
 * e o brilho delas, e o chão escuro devolve pouca luz às faces viradas para baixo.
 *
 * Tudo em unidades da cena (`MeshBasicMaterial` com cor linear = radiância).
 */
export function buildHallEnvironment(
  renderer: THREE.WebGLRenderer,
  info: HallInfo,
  rad: HallAlbedo,
  lampLum: number,
  tint: [number, number, number],
  eye: THREE.Vector3,
): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const mats: THREE.Material[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const basic = (r: number, col: [number, number, number] = [1, 1, 1]) => {
    const m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    m.color.setRGB(r * col[0], r * col[1], r * col[2], THREE.LinearSRGBColorSpace);
    mats.push(m);
    return m;
  };
  // a cor das superfícies iluminadas pelas luminárias (a cor da luz × um cinzento neutro)
  const grey = tint;

  const box = new THREE.Group();
  box.position.set(info.cx, 0, info.cz);
  box.rotation.y = info.rot;
  scene.add(box);
  const plane = (w: number, h: number) => {
    const g = new THREE.PlaneGeometry(w, h);
    geos.push(g);
    return g;
  };
  const { w, d, eaves, ridge, wallBand } = info;
  // chão
  const floor = new THREE.Mesh(plane(w, d), basic(rad.floor, grey));
  floor.rotation.x = -Math.PI / 2;
  box.add(floor);
  // teto (por dentro, à altura média entre o beiral e a cumeeira)
  const ceil = new THREE.Mesh(plane(w, d), basic(rad.ceiling, grey));
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = (eaves + ridge) / 2;
  box.add(ceil);
  // paredes: bloco escuro até `wallBand`, painel claro até ao teto
  const top = (eaves + ridge) / 2;
  for (const [len, px, pz, ry] of [
    [w, 0, -d / 2, 0],
    [w, 0, d / 2, Math.PI],
    [d, -w / 2, 0, Math.PI / 2],
    [d, w / 2, 0, -Math.PI / 2],
  ] as const) {
    const lo = new THREE.Mesh(plane(len, wallBand), basic(rad.wallLow, grey));
    lo.position.set(px, wallBand / 2, pz);
    lo.rotation.y = ry;
    box.add(lo);
    const hi = new THREE.Mesh(plane(len, top - wallBand), basic(rad.wallHigh, grey));
    hi.position.set(px, (wallBand + top) / 2, pz);
    hi.rotation.y = ry;
    box.add(hi);
  }
  // luminárias (no mundo), um pouco abaixo da face real para não se esconderem no teto
  const lampMat = basic(lampLum, tint);
  for (const l of info.lamps) {
    const m = new THREE.Mesh(plane(l.sx, l.sz), lampMat);
    m.rotation.set(Math.PI / 2, 0, 0);
    const holder = new THREE.Group();
    holder.position.set(l.x, l.y, l.z);
    holder.rotation.y = l.rot;
    holder.add(m);
    scene.add(holder);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0, 0.1, Math.max(w, d) * 1.5, { position: eye });
  pmrem.dispose();
  for (const m of mats) m.dispose();
  for (const g of geos) g.dispose();
  return rt;
}
