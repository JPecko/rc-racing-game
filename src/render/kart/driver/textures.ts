import * as THREE from 'three';
import { fbm, makeCanvas, mulberry32 } from '../../textures';
import { ATLAS, ATLAS_V, eyePort, helmetPoint, helmetThetaMax } from './body';

/**
 * Texturas procedimentais do piloto (geradas uma vez e partilhadas por todos os
 * pilotos e fantasmas):
 *  - fato (atlas 1024²): cor com máscara da cor do jogador no alfa (branco
 *    tingido = cor do jogador; painéis escuros, debruns e emblemas ficam com a
 *    sua cor), mapa de normais (trama do tecido, costuras com pesponto,
 *    acolchoados, pregas nos cotovelos, joelhos e cintura, rebordo do protetor
 *    de costelas, malha canelada dos punhos) e de rugosidade (tecido baço,
 *    emblemas mais lisos, sujidade)
 *  - capacete (1024×512, por desenho): pintura com máscara, "casca de laranja"
 *    do verniz, riscos finos e lascas, e a rugosidade
 *  - couro/camurça do equipamento (256², repete): grão e poros
 * O "v" de cada textura cresce com a linha (DataTexture sem inversão).
 */

export interface MapSet {
  map: THREE.DataTexture;
  normal: THREE.DataTexture;
  rough: THREE.DataTexture;
}

let suitCache: MapSet | null = null;
const helmetCache = new Map<number, MapSet>();
let leatherCache: MapSet | null = null;

type Ctx = CanvasRenderingContext2D;
const ctx2d = (w: number, h: number): Ctx => makeCanvas(w, h).getContext('2d', { willReadFrequently: true })!;

function dataTex(data: Uint8Array, w: number, h: number, srgb: boolean, repeat = false): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/** normais a partir da altura (0..255), com `k` de força; repete nas bordas se `wrap` */
function heightToNormal(h: Float32Array, w: number, H: number, k: number, wrap: boolean): Uint8Array {
  const out = new Uint8Array(w * H * 4);
  const at = (x: number, y: number) => {
    if (wrap) {
      x = (x + w) % w;
      y = (y + H) % H;
    } else {
      x = Math.max(0, Math.min(w - 1, x));
      y = Math.max(0, Math.min(H - 1, y));
    }
    return h[y * w + x];
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * k;
      const dy = (at(x, y + 1) - at(x, y - 1)) * k;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      out[i] = Math.round((-dx / l) * 127.5 + 127.5);
      out[i + 1] = Math.round((-dy / l) * 127.5 + 127.5);
      out[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
      out[i + 3] = 255;
    }
  }
  return out;
}

const gray = (c: Ctx, w: number, h: number) => {
  const d = c.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4];
  return out;
};

// ---------------------------------------------------------------------------
// fato

const S = 1024;
const DARK = '#25272c';
const PIPING = '#eeeeec';

/** retângulo de uma região do atlas em píxeis */
interface Reg {
  x: number;
  y: number;
  w: number;
  h: number;
}
const reg = (r: [number, number, number, number]): Reg => ({ x: r[0] * S, y: r[1] * S, w: (r[2] - r[0]) * S, h: (r[3] - r[1]) * S });

/** desenha em coordenadas (u, v) da região, recortado e repetido em u (costura) */
function inReg(cs: Ctx[], r: Reg, draw: (c: Ctx, px: (u: number) => number, py: (v: number) => number) => void): void {
  for (const c of cs) {
    c.save();
    c.beginPath();
    // recorte com a margem do atlas (o mipmap da borda fica com a cor certa)
    c.rect(r.x - 4, r.y - 4, r.w + 8, r.h + 8);
    c.clip();
    for (const off of [-1, 0, 1]) draw(c, (u) => r.x + (u + off) * r.w, (v) => r.y + v * r.h);
    c.restore();
  }
}

export function suitTextures(): MapSet {
  if (suitCache) return suitCache;
  const al = ctx2d(S, S); // cor
  const mk = ctx2d(S, S); // máscara (branco = cor do jogador)
  const hg = ctx2d(S, S); // altura
  const rg = ctx2d(S, S); // rugosidade
  al.fillStyle = '#ffffff';
  al.fillRect(0, 0, S, S);
  mk.fillStyle = '#ffffff';
  mk.fillRect(0, 0, S, S);
  hg.fillStyle = 'rgb(128,128,128)';
  hg.fillRect(0, 0, S, S);
  rg.fillStyle = 'rgb(225,225,225)';
  rg.fillRect(0, 0, S, S);
  const rnd = mulberry32(77);

  /** painel de cor fixa (máscara 0) com debrum, costura e pesponto */
  const panel = (r: Reg, path: (c: Ctx, px: (u: number) => number, py: (v: number) => number) => void, color: string, opts: { piping?: boolean; quilt?: boolean; rough?: number; ribs?: boolean } = {}) => {
    inReg([al], r, (c, px, py) => {
      c.fillStyle = color;
      path(c, px, py);
      c.fill();
      if (opts.piping) {
        c.strokeStyle = PIPING;
        c.lineWidth = 4;
        path(c, px, py);
        c.stroke();
      }
    });
    inReg([mk], r, (c, px, py) => {
      c.fillStyle = '#000';
      path(c, px, py);
      c.fill();
      if (opts.piping) {
        c.strokeStyle = '#000';
        c.lineWidth = 4;
        path(c, px, py);
        c.stroke();
      }
    });
    inReg([rg], r, (c, px, py) => {
      c.fillStyle = `rgb(${opts.rough ?? 215},0,0)`;
      path(c, px, py);
      c.fill();
    });
    inReg([hg], r, (c, px, py) => {
      // painel ligeiramente almofadado, com sulco na costura
      c.save();
      path(c, px, py);
      c.clip();
      if (opts.quilt) {
        c.strokeStyle = 'rgb(96,96,96)';
        c.lineWidth = 3;
        const b = r.w;
        for (let i = -40; i < 40; i++) {
          c.beginPath();
          c.moveTo(r.x + i * 22 - 600, r.y - 10);
          c.lineTo(r.x + i * 22 + b + 600, r.y + 1200);
          c.moveTo(r.x + i * 22 + 600, r.y - 10);
          c.lineTo(r.x + i * 22 - b - 600, r.y + 1200);
          c.stroke();
        }
      }
      if (opts.ribs) {
        c.strokeStyle = 'rgb(100,100,100)';
        c.lineWidth = 2;
        for (let y = r.y; y < r.y + r.h; y += 5) {
          c.beginPath();
          c.moveTo(r.x - 10, y);
          c.lineTo(r.x + r.w + 10, y);
          c.stroke();
        }
      }
      c.restore();
      c.strokeStyle = 'rgb(70,70,70)';
      c.lineWidth = 3;
      path(c, px, py);
      c.stroke();
      // pesponto: tracejado de cada lado da costura
      c.setLineDash([3, 3]);
      c.strokeStyle = 'rgb(170,170,170)';
      c.lineWidth = 1.5;
      c.lineDashOffset = 0;
      c.save();
      c.translate(0, 0);
      path(c, px, py);
      c.lineWidth = 9;
      c.globalAlpha = 0.5;
      c.stroke();
      c.restore();
      c.setLineDash([]);
    });
  };

  /** costura simples (linha) com pesponto */
  const seam = (r: Reg, path: (c: Ctx, px: (u: number) => number, py: (v: number) => number) => void) => {
    inReg([hg], r, (c, px, py) => {
      c.strokeStyle = 'rgb(76,76,76)';
      c.lineWidth = 3;
      path(c, px, py);
      c.stroke();
      c.setLineDash([3, 3]);
      c.strokeStyle = 'rgb(165,165,165)';
      c.lineWidth = 8;
      c.globalAlpha = 0.45;
      path(c, px, py);
      c.stroke();
      c.globalAlpha = 1;
      c.setLineDash([]);
    });
    inReg([al], r, (c, px, py) => {
      c.strokeStyle = 'rgba(0,0,0,0.12)';
      c.lineWidth = 2;
      path(c, px, py);
      c.stroke();
    });
  };

  /** pregas: sulcos suaves (altura) com um pouco de sombra na cor */
  const wrinkles = (r: Reg, u0: number, u1: number, v0: number, v1: number, n: number, amp: number, curve = 0.02) => {
    inReg([hg, al], r, (c, px, py) => {
      const isAl = c === al;
      for (let i = 0; i < n; i++) {
        const v = v0 + ((v1 - v0) * (i + 0.5 + (rnd() - 0.5) * 0.6)) / n;
        const a = u0 + (u1 - u0) * rnd() * 0.25;
        const b = u1 - (u1 - u0) * rnd() * 0.25;
        c.beginPath();
        c.moveTo(px(a), py(v));
        c.quadraticCurveTo(px((a + b) / 2), py(v + curve * (rnd() < 0.5 ? -1 : 1)), px(b), py(v + (rnd() - 0.5) * 0.01));
        if (isAl) {
          c.strokeStyle = 'rgba(0,0,0,0.07)';
          c.lineWidth = 5;
        } else {
          c.strokeStyle = `rgba(40,40,40,${amp})`;
          c.lineWidth = 6;
        }
        c.stroke();
      }
    });
  };

  // ------------------------------------------------ tronco (v: bacia → pescoço; u: 0 costas, 0,25 direita, 0,5 frente, 0,75 esquerda)
  const T = reg(ATLAS.torso);
  const vs = (s: number) => (s + 0.078) / (0.556 + 0.078);
  for (const uc of [0.25, 0.75]) {
    // painéis escuros dos lados (axila → anca), acolchoados
    panel(
      T,
      (c, px, py) => {
        c.beginPath();
        c.moveTo(px(uc - 0.06), py(vs(-0.03)));
        c.bezierCurveTo(px(uc - 0.04), py(vs(0.15)), px(uc - 0.045), py(vs(0.3)), px(uc - 0.075), py(vs(0.47)));
        c.lineTo(px(uc + 0.075), py(vs(0.47)));
        c.bezierCurveTo(px(uc + 0.045), py(vs(0.3)), px(uc + 0.04), py(vs(0.15)), px(uc + 0.06), py(vs(-0.03)));
        c.closePath();
      },
      DARK,
      { piping: true, quilt: true },
    );
  }
  // ombros: peça escura por cima (costas e frente), com debrum
  panel(
    T,
    (c, px, py) => {
      c.beginPath();
      c.rect(px(-0.02), py(vs(0.5)), 1.04 * T.w, T.h);
    },
    DARK,
    { piping: true },
  );
  // fecho à frente (aba, com pesponto)
  inReg([al], T, (c, px, py) => {
    c.fillStyle = 'rgba(0,0,0,0.12)';
    c.fillRect(px(0.495), py(vs(-0.01)), 5, py(vs(0.5)) - py(vs(-0.01)));
  });
  seam(T, (c, px, py) => {
    c.beginPath();
    c.moveTo(px(0.505), py(vs(-0.01)));
    c.lineTo(px(0.505), py(vs(0.5)));
  });
  inReg([hg], T, (c, px, py) => {
    c.fillStyle = 'rgb(150,150,150)';
    c.fillRect(px(0.49), py(vs(-0.01)), 0.015 * T.w, py(vs(0.5)) - py(vs(-0.01)));
  });
  // cintura (costura à volta) e pregas na barriga (sentado)
  seam(T, (c, px, py) => {
    c.beginPath();
    c.moveTo(px(0), py(vs(0.12)));
    c.lineTo(px(1), py(vs(0.12)));
  });
  wrinkles(T, 0.33, 0.67, vs(-0.02), vs(0.1), 6, 0.9, 0.012);
  wrinkles(T, 0.88, 1.12, vs(0.0), vs(0.12), 4, 0.6, 0.01);
  // protetor de costelas por baixo do fato: rebordo e "placa" mais lisa
  inReg([hg], T, (c, px, py) => {
    c.fillStyle = 'rgba(150,150,150,0.5)';
    c.beginPath();
    c.moveTo(px(0.12), py(vs(0.2)));
    c.bezierCurveTo(px(0.3), py(vs(0.17)), px(0.7), py(vs(0.17)), px(0.88), py(vs(0.2)));
    c.lineTo(px(0.88), py(vs(0.42)));
    c.lineTo(px(0.12), py(vs(0.42)));
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgb(165,165,165)';
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(px(0.12), py(vs(0.2)));
    c.bezierCurveTo(px(0.3), py(vs(0.17)), px(0.7), py(vs(0.17)), px(0.88), py(vs(0.2)));
    c.stroke();
  });
  // emblemas (sem marcas reais): peito direito, peito esquerdo, barriga e costas
  const patch = (r: Reg, u: number, v: number, w: number, h: number, bg: string, draw: (c: Ctx, x: number, y: number, w: number, h: number) => void) => {
    const x = r.x + u * r.w - w / 2;
    const y = r.y + v * r.h - h / 2;
    al.save();
    al.beginPath();
    al.roundRect(x, y, w, h, 5);
    al.fillStyle = bg;
    al.fill();
    al.clip();
    draw(al, x, y, w, h);
    al.restore();
    mk.fillStyle = '#000';
    mk.beginPath();
    mk.roundRect(x, y, w, h, 5);
    mk.fill();
    rg.fillStyle = 'rgb(150,0,0)';
    rg.fillRect(x, y, w, h);
    hg.strokeStyle = 'rgb(160,160,160)';
    hg.lineWidth = 3;
    hg.beginPath();
    hg.roundRect(x, y, w, h, 5);
    hg.stroke();
  };
  const text = (t: string, color: string, weight = 800, flipV = true) => (c: Ctx, x: number, y: number, w: number, h: number) => {
    c.save();
    c.translate(x + w / 2, y + h / 2);
    if (flipV) c.scale(1, -1);
    c.fillStyle = color;
    c.font = `${weight} ${Math.round(h * 0.62)}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(t, 0, h * 0.04, w * 0.9);
    c.restore();
  };
  patch(T, 0.405, vs(0.37), 62, 30, '#f2f2f0', text('VELOX', '#16171a'));
  patch(T, 0.6, vs(0.37), 46, 30, '#0d6b3a', (c, x, y, w, h) => {
    c.fillStyle = '#c8202a';
    c.fillRect(x + w * 0.4, y, w * 0.6, h);
    c.fillStyle = '#f0c419';
    c.beginPath();
    c.arc(x + w * 0.4, y + h / 2, h * 0.22, 0, Math.PI * 2);
    c.fill();
  });
  patch(T, 0.5, vs(0.215), 120, 26, '#15161a', text('KART 125', '#f2f2f0', 900));
  // sujidade na bacia (banco) e no fundo das costas
  {
    const g = al.createLinearGradient(0, T.y + T.h * vs(-0.078), 0, T.y + T.h * vs(0.08));
    g.addColorStop(0, 'rgba(60,50,40,0.35)');
    g.addColorStop(1, 'rgba(60,50,40,0)');
    al.fillStyle = g;
    al.fillRect(T.x, T.y, T.w, T.h * vs(0.08));
  }

  // ------------------------------------------------ braços (v: ombro → pulso; u: 0 dentro, 0,25 baixo, 0,5 fora, 0,75 cima)
  for (const k of [0, 1]) {
    const A = reg(ATLAS.arm[k]);
    // risca escura por fora, com debruns
    panel(
      A,
      (c, px, py) => {
        c.beginPath();
        c.moveTo(px(0.43), py(0.0));
        c.lineTo(px(0.57), py(0.0));
        c.lineTo(px(0.545), py(0.93));
        c.lineTo(px(0.455), py(0.93));
        c.closePath();
      },
      DARK,
      { piping: true },
    );
    // painel elástico da axila e do lado de dentro do cotovelo (canelado)
    panel(
      A,
      (c, px, py) => {
        c.beginPath();
        c.ellipse(px(0), py(0.05), 0.16 * A.w, 0.2 * A.h, 0, 0, Math.PI * 2);
      },
      DARK,
      { ribs: true, rough: 235 },
    );
    panel(
      A,
      (c, px, py) => {
        c.beginPath();
        c.ellipse(px(0), py(ATLAS_V.elbow), 0.13 * A.w, 0.075 * A.h, 0, 0, Math.PI * 2);
      },
      DARK,
      { ribs: true, rough: 235 },
    );
    // cotovelo por fora: acolchoado
    inReg([hg], A, (c, px, py) => {
      c.strokeStyle = 'rgb(92,92,92)';
      c.lineWidth = 3;
      for (let i = 0; i < 4; i++) {
        c.beginPath();
        c.moveTo(px(0.36), py(ATLAS_V.elbow - 0.05 + i * 0.03));
        c.lineTo(px(0.64), py(ATLAS_V.elbow - 0.05 + i * 0.03));
        c.stroke();
      }
    });
    wrinkles(A, 0.8, 1.2, ATLAS_V.elbow - 0.09, ATLAS_V.elbow + 0.09, 7, 1, 0.015);
    wrinkles(A, 0.1, 0.4, ATLAS_V.elbow - 0.06, ATLAS_V.elbow + 0.06, 4, 0.7, 0.012);
    wrinkles(A, -0.2, 0.25, 0.12, 0.3, 4, 0.6, 0.01);
    // punho canelado
    panel(
      A,
      (c, px, py) => {
        c.beginPath();
        c.rect(px(-0.05), py(0.935), 1.1 * A.w, 0.08 * A.h);
      },
      DARK,
      { ribs: true, rough: 235 },
    );
    // bandeirinha no braço
    patch(A, 0.66, 0.2, 34, 22, '#f2f2f0', (c, x, y, w, h) => {
      c.fillStyle = '#16171a';
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) if ((i + j) % 2 === 0) c.fillRect(x + (i * w) / 4, y + (j * h) / 3, w / 4, h / 3);
    });
  }

  // ------------------------------------------------ pernas (v: anca → tornozelo)
  for (const k of [0, 1]) {
    const L = reg(ATLAS.leg[k]);
    panel(
      L,
      (c, px, py) => {
        c.beginPath();
        c.moveTo(px(0.435), py(0.0));
        c.lineTo(px(0.565), py(0.0));
        c.lineTo(px(0.55), py(0.95));
        c.lineTo(px(0.45), py(0.95));
        c.closePath();
      },
      DARK,
      { piping: true },
    );
    // painel de dentro (contra o depósito), canelado
    panel(
      L,
      (c, px, py) => {
        c.beginPath();
        c.ellipse(px(0), py(0.33), 0.12 * L.w, 0.22 * L.h, 0, 0, Math.PI * 2);
      },
      DARK,
      { ribs: true, rough: 235 },
    );
    // joelheira acolchoada (em cima, u 0,75)
    inReg([hg], L, (c, px, py) => {
      c.fillStyle = 'rgba(160,160,160,0.6)';
      c.beginPath();
      c.roundRect(px(0.64), py(ATLAS_V.knee - 0.07), 0.22 * L.w, 0.13 * L.h, 14);
      c.fill();
      c.strokeStyle = 'rgb(88,88,88)';
      c.lineWidth = 3;
      c.stroke();
      for (let i = 1; i < 4; i++) {
        c.beginPath();
        c.moveTo(px(0.64), py(ATLAS_V.knee - 0.07 + i * 0.0325));
        c.lineTo(px(0.86), py(ATLAS_V.knee - 0.07 + i * 0.0325));
        c.stroke();
      }
    });
    seam(L, (c, px, py) => {
      c.beginPath();
      c.roundRect(px(0.635), py(ATLAS_V.knee - 0.075), 0.23 * L.w, 0.14 * L.h, 14);
    });
    wrinkles(L, 0.1, 0.4, ATLAS_V.knee - 0.08, ATLAS_V.knee + 0.08, 7, 1, 0.012);
    wrinkles(L, 0.55, 0.95, 0.02, 0.12, 4, 0.6, 0.01);
    panel(
      L,
      (c, px, py) => {
        c.beginPath();
        c.rect(px(-0.05), py(0.955), 1.1 * L.w, 0.06 * L.h);
      },
      DARK,
      { ribs: true, rough: 235 },
    );
    patch(L, 0.72, 0.2, 58, 24, '#16171a', text('VELOX', '#f2f2f0', 800, false));
    // pó nas canelas e por baixo
    const g = al.createLinearGradient(0, L.y + L.h * 0.65, 0, L.y + L.h);
    g.addColorStop(0, 'rgba(95,80,60,0)');
    g.addColorStop(1, 'rgba(95,80,60,0.35)');
    al.fillStyle = g;
    al.fillRect(L.x, L.y + L.h * 0.65, L.w, L.h * 0.35);
  }

  // ------------------------------------------------ pescoço (balaclava de malha)
  {
    const N = reg(ATLAS.neck);
    panel(
      N,
      (c, px, py) => {
        c.beginPath();
        c.rect(px(-0.05), py(-0.05), 1.1 * N.w, 1.1 * N.h);
      },
      '#3a3c42',
      { ribs: true, rough: 240 },
    );
  }

  // ------------------------------------------------ juntar: trama do tecido, ruído e pregas suaves
  const albedo = al.getImageData(0, 0, S, S).data;
  const mask = mk.getImageData(0, 0, S, S).data;
  const rough = rg.getImageData(0, 0, S, S).data;
  const h = gray(hg, S, S);
  const soft = fbm(S, 6, 4, 11, 0.55);
  const fine = fbm(S, 128, 2, 12, 0.6);
  const map = new Uint8Array(S * S * 4);
  const rm = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      // trama de sarja (fios a 45°, período de 3 px ≈ 1,5 mm) e ondulação do tecido
      // (amplitude baixa: a 1024² um píxel do atlas tem 2–3 mm e a sarja forte lia-se como uma grelha a meio metro)
      const weave = ((x + y) % 3 === 0 ? 1.4 : 0) + ((x - y + 3000) % 6 < 2 ? 0.9 : 0);
      h[i] += weave + (soft[i] - 0.5) * 70 + (fine[i] - 0.5) * 10;
      const shade = 1 + (soft[i] - 0.5) * 0.1 + (fine[i] - 0.5) * 0.06;
      map[i * 4] = Math.min(255, albedo[i * 4] * shade);
      map[i * 4 + 1] = Math.min(255, albedo[i * 4 + 1] * shade);
      map[i * 4 + 2] = Math.min(255, albedo[i * 4 + 2] * shade);
      map[i * 4 + 3] = mask[i * 4];
      const r = rough[i * 4] + (fine[i] - 0.5) * 30;
      rm[i * 4] = 0;
      rm[i * 4 + 1] = Math.max(0, Math.min(255, r));
      rm[i * 4 + 2] = 0;
      rm[i * 4 + 3] = 255;
    }
  }
  const normal = heightToNormal(h, S, S, 0.03, false);
  suitCache = { map: dataTex(map, S, S, true), normal: dataTex(normal, S, S, false), rough: dataTex(rm, S, S, false) };
  return suitCache;
}

// ---------------------------------------------------------------------------
// capacete

const HW = 1024;
const HH = 512;

/** desenho do capacete: 0 = faixa no topo e queixo escuro; 1 = asa branca dos lados e topo escuro */
export function helmetTextures(design: number): MapSet {
  const key = design > 0.5 ? 1 : 0;
  const cached = helmetCache.get(key);
  if (cached) return cached;
  const map = new Uint8Array(HW * HH * 4);
  const rm = new Uint8Array(HW * HH * 4);
  const h = new Float32Array(HW * HH);
  const peel = fbm(256, 64, 2, 31, 0.5);
  const big = fbm(256, 8, 3, 32, 0.5);
  const p = new THREE.Vector3();
  // texto (espelhado em u: o φ cresce no sentido dos ponteiros vistos de fora)
  const tc = ctx2d(256, 64);
  tc.fillStyle = '#000';
  tc.fillRect(0, 0, 256, 64);
  tc.fillStyle = '#fff';
  tc.font = '900 44px system-ui, sans-serif';
  tc.textAlign = 'center';
  tc.textBaseline = 'middle';
  tc.fillText('VELOX', 128, 34);
  const td = tc.getImageData(0, 0, 256, 64).data;
  const set = (i: number, c: [number, number, number], m: number, r: number) => {
    map[i * 4] = c[0];
    map[i * 4 + 1] = c[1];
    map[i * 4 + 2] = c[2];
    map[i * 4 + 3] = m;
    rm[i * 4 + 1] = r;
  };
  const WHITE: [number, number, number] = [240, 240, 238];
  const BLACK: [number, number, number] = [18, 19, 22];
  const TINT: [number, number, number] = [255, 255, 255];
  for (let y = 0; y < HH; y++) {
    const v = (y + 0.5) / HH;
    for (let x = 0; x < HW; x++) {
      const u = (x + 0.5) / HW;
      const i = y * HW + x;
      const phi = -Math.PI + u * Math.PI * 2;
      const tm = helmetThetaMax(phi);
      const th = Math.min(1, v / 0.95) * tm;
      rm[i * 4 + 3] = 255;
      if (v > 0.955) {
        // rebordo de borracha
        set(i, [14, 14, 15], 0, 220);
        h[i] = 128;
        continue;
      }
      helmetPoint(phi, th, p);
      const ax = Math.abs(phi);
      let col = TINT;
      let m = 255;
      let r = 90;
      if (key === 0) {
        // faixa branca pelo meio do topo, com filetes pretos
        const zc = Math.abs(p.z);
        if (th < 1.45 || Math.cos(phi) < 0) {
          if (zc < 0.016) col = WHITE;
          else if (zc < 0.021) col = BLACK;
        }
        // metade de baixo escura com uma curva que sobe para trás
        const edge = -0.035 + 0.035 * Math.cos(phi) - 0.02 * Math.max(0, -Math.cos(phi));
        if (p.y < edge) col = BLACK;
        else if (p.y < edge + 0.008) col = WHITE;
        if (col !== TINT) m = 0;
      } else {
        // topo escuro, asa branca dos lados a apontar para a frente
        if (th < 0.5 + 0.1 * Math.cos(phi * 2)) col = BLACK;
        const s = Math.sin(phi);
        const wing = Math.abs(s) > 0.35 && p.y > -0.06 + 0.05 * (1 - Math.abs(s)) && p.y < 0.03 - 0.06 * Math.cos(phi) && th > 0.9;
        if (wing) col = WHITE;
        if (p.y < -0.085 + 0.02 * Math.cos(phi)) col = BLACK;
        if (col !== TINT) m = 0;
      }
      // janela da viseira: escuro (vê-se pela viseira fumada)
      const e = eyePort(phi, th);
      if (e < 1) {
        col = [8, 8, 9];
        m = 0;
        r = 160;
      } else if (e < 1.35) {
        col = BLACK;
        m = 0;
      }
      // texto dos lados, por baixo da viseira
      for (const sgn of [-1, 1]) {
        const pc = sgn * 1.75;
        const du = (phi - pc) / 0.62;
        const dv = (th - 1.92) / 0.14;
        if (Math.abs(du) < 1 && Math.abs(dv) < 1 && key === 0) {
          const tx = Math.floor((1 - (du + 1) / 2) * 255);
          const ty = Math.floor(((dv + 1) / 2) * 63);
          const a = td[(ty * 256 + tx) * 4] / 255;
          if (a > 0.5) {
            col = WHITE;
            m = 0;
          }
        }
      }
      set(i, col, m, r);
      // verniz: casca de laranja e ondulação grande
      const pu = Math.floor(u * 256 * 4) % 256;
      const pv = Math.floor(v * 256 * 2) % 256;
      h[i] = 128 + (peel[pv * 256 + pu] - 0.5) * 18 + (big[pv * 256 + pu] - 0.5) * 10;
      void ax;
    }
  }
  // riscos finos e lascas (desenhados numa tela à parte)
  const sc = ctx2d(HW, HH);
  sc.fillStyle = '#000';
  sc.fillRect(0, 0, HW, HH);
  const rnd = mulberry32(55 + key);
  sc.strokeStyle = '#fff';
  for (let n = 0; n < 220; n++) {
    const x = rnd() * HW;
    const y = 80 + rnd() * (HH - 120);
    const a = rnd() * Math.PI * 2;
    const l = 6 + rnd() * 40;
    sc.globalAlpha = 0.25 + rnd() * 0.6;
    sc.lineWidth = 0.6 + rnd() * 0.8;
    sc.beginPath();
    sc.moveTo(x, y);
    sc.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + (rnd() - 0.5) * 6, y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l);
    sc.stroke();
  }
  sc.globalAlpha = 1;
  sc.fillStyle = '#fff';
  for (let n = 0; n < 40; n++) {
    // lascas na queixeira e em baixo
    const x = HW * (0.5 + (rnd() - 0.5) * 0.3);
    const y = HH * (0.75 + rnd() * 0.18);
    sc.beginPath();
    sc.arc(x, y, 0.8 + rnd() * 1.6, 0, Math.PI * 2);
    sc.fill();
  }
  const sd = sc.getImageData(0, 0, HW, HH).data;
  for (let i = 0; i < HW * HH; i++) {
    const s = sd[i * 4] / 255;
    if (s > 0) {
      h[i] -= s * 40;
      rm[i * 4 + 1] = Math.min(255, rm[i * 4 + 1] + s * 120);
      // lasca: um pouco mais claro (primário por baixo)
      map[i * 4] = Math.min(255, map[i * 4] + s * 25);
      map[i * 4 + 1] = Math.min(255, map[i * 4 + 1] + s * 25);
      map[i * 4 + 2] = Math.min(255, map[i * 4 + 2] + s * 25);
    }
  }
  const normal = heightToNormal(h, HW, HH, 0.02, false);
  const set2 = { map: dataTex(map, HW, HH, true), normal: dataTex(normal, HW, HH, false), rough: dataTex(rm, HW, HH, false) };
  helmetCache.set(key, set2);
  return set2;
}

// ---------------------------------------------------------------------------
// couro / camurça do equipamento (repete; UV métrico: 1 ciclo ≈ 4,5 cm)

export function leatherTextures(): MapSet {
  if (leatherCache) return leatherCache;
  const N = 256;
  const a = fbm(N, 32, 3, 41, 0.55);
  const b = fbm(N, 8, 3, 42, 0.5);
  const rnd = mulberry32(43);
  const h = new Float32Array(N * N);
  for (let i = 0; i < h.length; i++) h[i] = 128 + (a[i] - 0.5) * 60 + (b[i] - 0.5) * 30;
  // poros
  for (let n = 0; n < 900; n++) {
    const x = Math.floor(rnd() * N);
    const y = Math.floor(rnd() * N);
    h[y * N + x] -= 30;
  }
  // pesponto a atravessar (linhas tracejadas, repetem)
  for (let x = 0; x < N; x++) {
    if (x % 8 < 5) {
      h[60 * N + x] += 40;
      h[61 * N + x] += 25;
    }
  }
  const normal = heightToNormal(h, N, N, 0.05, true);
  const rm = new Uint8Array(N * N * 4);
  const map = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    rm[i * 4 + 1] = Math.max(0, Math.min(255, 215 + (a[i] - 0.5) * 70 + (b[i] - 0.5) * 50));
    rm[i * 4 + 3] = 255;
    const g = 235 + (b[i] - 0.5) * 30;
    map[i * 4] = map[i * 4 + 1] = map[i * 4 + 2] = Math.max(0, Math.min(255, g));
    map[i * 4 + 3] = 255;
  }
  leatherCache = { map: dataTex(map, N, N, true, true), normal: dataTex(normal, N, N, false, true), rough: dataTex(rm, N, N, false, true) };
  return leatherCache;
}
