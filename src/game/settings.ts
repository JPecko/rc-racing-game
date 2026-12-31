export interface PlayerSettings {
  name: string;
  color: string;
  /** cores extra da pintura do kart (competição; 0 a 2) */
  livery?: string[];
}

const KEY = 'rc.settings';
const DEFAULTS: PlayerSettings = { name: 'Piloto', color: '#e8462a' };

export function loadSettings(): PlayerSettings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<PlayerSettings>) } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: PlayerSettings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}

/**
 * Câmara de bordo (kart): campo de visão, posição dos olhos no banco e
 * intensidade do movimento da cabeça. Gravada à parte do nome e da cor (o
 * menu grava esses dois sozinhos) e lida a cada frame pela câmara: mudar no
 * menu aplica-se logo, sem recomeçar.
 */
export interface OnboardSettings {
  /** graus, campo de visão vertical */
  fov: number;
  /** cm, altura dos olhos acima da posição de série (− = mais baixo no banco) */
  eyeHeight: number;
  /** cm, olhos para a frente (+) ou para trás (−) */
  eyeForward: number;
  /** %, movimento da cabeça (0 = câmara presa ao kart, 100 = natural) */
  headMotion: number;
}

export const ONBOARD_LIMITS: Record<keyof OnboardSettings, { min: number; max: number; step: number; def: number }> = {
  fov: { min: 55, max: 100, step: 1, def: 70 },
  eyeHeight: { min: -8, max: 8, step: 0.5, def: 0 },
  eyeForward: { min: -10, max: 10, step: 0.5, def: 0 },
  headMotion: { min: 0, max: 150, step: 5, def: 100 },
};

const ONBOARD_KEY = 'rc.onboard';
const ONBOARD_VERSION = 2;

function readOnboard(): OnboardSettings {
  const out = {} as OnboardSettings;
  let saved: Partial<Record<keyof OnboardSettings, unknown>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(ONBOARD_KEY) ?? '{}') as typeof saved;
  } catch {
    /* sem armazenamento ou estragado: valores de série */
  }
  // v2 (cockpit v4): o FOV de série passou de 75 a 70 com a cabeça mais inclinada; um 75 gravado antes era o de série
  if (saved && (saved as { v?: unknown }).v !== ONBOARD_VERSION && saved.fov === 75) delete saved.fov;
  for (const k of Object.keys(ONBOARD_LIMITS) as (keyof OnboardSettings)[]) {
    const l = ONBOARD_LIMITS[k];
    const v = saved?.[k];
    out[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(l.max, Math.max(l.min, v)) : l.def;
  }
  return out;
}

/** valores atuais (um só objeto, partilhado pelo menu e pela câmara) */
export const onboardSettings: OnboardSettings = typeof localStorage === 'undefined' ? readDefaults() : readOnboard();

function readDefaults(): OnboardSettings {
  return { fov: ONBOARD_LIMITS.fov.def, eyeHeight: 0, eyeForward: 0, headMotion: 100 };
}

export function saveOnboardSettings(): void {
  try {
    localStorage.setItem(ONBOARD_KEY, JSON.stringify({ ...onboardSettings, v: ONBOARD_VERSION }));
  } catch {
    /* sem espaço: fica só nesta sessão */
  }
}
