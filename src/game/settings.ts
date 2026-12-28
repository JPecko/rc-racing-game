export interface PlayerSettings {
  name: string;
  color: string;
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
