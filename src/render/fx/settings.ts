/**
 * Efeitos gráficos opcionais e nível de gráficos (Alto/Médio/Baixo).
 *
 * Cada efeito vive no seu módulo e consulta `FX.<id>` para saber se está
 * ligado. O nível escolhe-se no menu (gravado no browser; mudar recarrega a
 * página) e o URL pode forçar efeitos à parte, para testes e capturas:
 *
 *   ?gfx=high|medium|low       nível
 *   ?fx=none | all             tudo desligado / ligado
 *   ?fx=-godRays,+motionBlur   liga/desliga efeitos sobre o nível
 *
 * No nível Baixo o jogo fica como era antes destes efeitos.
 */
export type FxId =
  | 'pom'
  | 'leafTranslucency'
  | 'csm'
  | 'softShadows'
  | 'ssao'
  | 'contactShadows'
  | 'ssr'
  | 'puddles'
  | 'volumetricDust'
  | 'heatHaze'
  | 'godRays'
  | 'motionBlur'
  | 'noTile'
  | 'trackWear'
  | 'grassField'
  | 'tyreWall'
  | 'terrain'
  | 'groundDetail'
  | 'groundDamage'
  | 'hallGI'
  | 'hallHaze';

export const FX_IDS: FxId[] = ['pom', 'leafTranslucency', 'csm', 'softShadows', 'ssao', 'contactShadows', 'ssr', 'puddles', 'volumetricDust', 'heatHaze', 'godRays', 'motionBlur', 'noTile', 'trackWear', 'grassField', 'tyreWall', 'terrain', 'groundDetail', 'groundDamage', 'hallGI', 'hallHaze'];

export const FX_LABELS: Record<FxId, string> = {
  pom: 'Relevo do piso (parallax occlusion mapping)',
  leafTranslucency: 'Luz através das folhas',
  csm: 'Sombras do sol perto e longe (cascaded shadow maps)',
  softShadows: 'Penumbra física das sombras (mais larga com a distância ao obstáculo)',
  ssao: 'Oclusão ambiente em toda a cena (GTAO)',
  contactShadows: 'Sombras de contacto (pneus no chão, mãos no volante)',
  ssr: 'Reflexos no ecrã (carroçaria, viseira, metal)',
  puddles: 'Poças com ondulação e salpicos',
  volumetricDust: 'Pó volumétrico',
  heatHaze: 'Ar quente a tremer sobre o asfalto',
  godRays: 'Raios de sol no ar',
  motionBlur: 'Desfocagem de movimento',
  noTile: 'Texturas sem repetição e variação do chão em grande escala',
  trackWear: 'Remendos e fissuras seladas no asfalto',
  grassField: 'Relva densa perto da câmara',
  tyreWall: 'Paredes de pneus pneu a pneu, com tela nas curvas rápidas',
  terrain: 'Terreno ondulado à volta da pista',
  groundDetail: 'Chão em PBR: terra, pedras, zonas secas e transições suaves',
  groundDamage: 'Estragos dos pneus na relva e na terra (sulcos, relva arrancada)',
  hallGI: 'Pavilhões: luz indireta tapada pela ponte, túnel e varanda',
  hallHaze: 'Pavilhões: brilho à volta das luminárias',
};

export type GraphicsLevel = 'high' | 'medium' | 'low';

export const GRAPHICS_LEVEL_LABELS: Record<GraphicsLevel, string> = {
  high: 'Alto',
  medium: 'Médio',
  low: 'Baixo',
};

/** efeitos ligados em cada nível */
export const LEVEL_FX: Record<GraphicsLevel, FxId[]> = {
  high: [...FX_IDS],
  // Médio: só as sombras melhoram (penumbra física e mapas maiores); AO, contacto e SSR ficam no Alto
  medium: ['pom', 'leafTranslucency', 'csm', 'softShadows', 'puddles', 'volumetricDust', 'noTile', 'trackWear', 'grassField', 'tyreWall', 'terrain', 'groundDetail', 'groundDamage', 'hallGI'],
  low: [],
};

const KEY = 'rc.graphics';

export function loadGraphicsLevel(): GraphicsLevel {
  const v = new URLSearchParams(location.search).get('gfx') ?? localStorage.getItem(KEY);
  return v === 'high' || v === 'medium' || v === 'low' ? v : 'high';
}

export function saveGraphicsLevel(level: GraphicsLevel): void {
  try {
    localStorage.setItem(KEY, level);
  } catch {
    /* sem espaço: fica só nesta sessão */
  }
}

function resolve(): Record<FxId, boolean> {
  const on = new Set<FxId>(typeof location === 'undefined' ? [] : LEVEL_FX[loadGraphicsLevel()]);
  const param = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('fx');
  for (const raw of param?.split(',') ?? []) {
    const t = raw.trim();
    if (t === 'none') on.clear();
    else if (t === 'all') FX_IDS.forEach((id) => on.add(id));
    else {
      const id = t.replace(/^[+-]/, '') as FxId;
      if (!FX_IDS.includes(id)) continue;
      if (t.startsWith('-')) on.delete(id);
      else on.add(id);
    }
  }
  return Object.fromEntries(FX_IDS.map((id) => [id, on.has(id)])) as Record<FxId, boolean>;
}

/** efeitos ligados nesta sessão (fixos até recarregar a página) */
export const FX: Readonly<Record<FxId, boolean>> = resolve();
