import type { LightStyle, SectionLabel } from '../types';

export interface SectionTheme {
  zh: string;
  en: string;
  primary: string;
  secondary: string;
  tint: string;
  hint: string;
}

export const SECTION_META: Record<SectionLabel, SectionTheme> = {
  intro: {
    zh: '前奏',
    en: 'INTRO',
    primary: '#8db3d4',
    secondary: '#d3e6f7',
    tint: 'rgba(141, 179, 212, 0.16)',
    hint: 'OPENING',
  },
  verse: {
    zh: '主歌',
    en: 'VERSE',
    primary: '#2dd4bf',
    secondary: '#8bf2e4',
    tint: 'rgba(45, 212, 191, 0.15)',
    hint: 'NARRATIVE',
  },
  prechorus: {
    zh: '预副歌',
    en: 'PRE-CHORUS',
    primary: '#a78bfa',
    secondary: '#dacbff',
    tint: 'rgba(167, 139, 250, 0.16)',
    hint: 'BUILD-UP',
  },
  chorus: {
    zh: '副歌',
    en: 'CHORUS',
    primary: '#ff7a59',
    secondary: '#ffd166',
    tint: 'rgba(255, 122, 89, 0.17)',
    hint: 'PEAK',
  },
  interlude: {
    zh: '间奏',
    en: 'INTERLUDE',
    primary: '#5ea8ff',
    secondary: '#8ee6ff',
    tint: 'rgba(94, 168, 255, 0.16)',
    hint: 'BREAK',
  },
  bridge: {
    zh: '桥段',
    en: 'BRIDGE',
    primary: '#d97bff',
    secondary: '#ffb3e8',
    tint: 'rgba(217, 123, 255, 0.16)',
    hint: 'CONTRAST',
  },
  outro: {
    zh: '尾奏',
    en: 'OUTRO',
    primary: '#93a7bc',
    secondary: '#cdd8e5',
    tint: 'rgba(147, 167, 188, 0.15)',
    hint: 'FADE OUT',
  },
  unknown: {
    zh: '待识别',
    en: 'ANALYZING',
    primary: '#8791a1',
    secondary: '#c3cbd7',
    tint: 'rgba(135, 145, 161, 0.14)',
    hint: 'LISTENING',
  },
};

export const IDLE_THEME: SectionTheme = {
  zh: '静候',
  en: 'STANDBY',
  primary: '#7f9fba',
  secondary: '#e0b27c',
  tint: 'rgba(127, 159, 186, 0.14)',
  hint: 'READY',
};

export const LIGHT_STYLE_LABELS: Record<LightStyle, string> = {
  led: '水波凸起',
  neon: '流光涟漪',
  soft: '柔光潮汐',
};

export const LIGHT_STYLE_DESC: Record<LightStyle, string> = {
  led: '四边水波随节拍向画面中心涌动',
  neon: '清澈水线层层推进，轻盈流动',
  soft: '宽幅柔光潮汐，缓慢呼吸起伏',
};

export function hexToRgb(hex: string): [number, number, number] {
  const clean = String(hex || '').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function mixColor(a: string, b: string, t: number): [number, number, number] {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const k = Math.min(1, Math.max(0, t));
  return [
    Math.round(ca[0] + (cb[0] - ca[0]) * k),
    Math.round(ca[1] + (cb[1] - ca[1]) * k),
    Math.round(ca[2] + (cb[2] - ca[2]) * k),
  ];
}

/** Extracts one saturated accent colour from cover art, or null when the image is too neutral. */
export function extractCoverAccent(img: HTMLImageElement): string | null {
  try {
    const size = 36;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let weightSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const lum = (max + min) / 510;
      if (lum < 0.12 || lum > 0.9) continue;
      const sat = max === 0 ? 0 : (max - min) / max;
      if (sat < 0.22) continue;
      const weight = sat * sat * (1 - Math.abs(lum - 0.5));
      // Weight mid-bright saturated pixels more so the accent stays visible on dark UI.
      rSum += r * weight;
      gSum += g * weight;
      bSum += b * weight;
      weightSum += weight;
    }
    if (weightSum < 0.8) return null;
    const boost = 0.92;
    const r = Math.min(255, Math.round((rSum / weightSum) * 1.05));
    const g = Math.min(255, Math.round((gSum / weightSum) * 1.05));
    const b = Math.min(255, Math.round((bSum / weightSum) * 1.05));
    const toHex = (v: number) => Math.round(v * boost).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  } catch {
    return null;
  }
}
