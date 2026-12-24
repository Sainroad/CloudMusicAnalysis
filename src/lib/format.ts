import type { LyricLine, Section } from '../types';

export function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function formatTime(ms: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0));
  const totalSec = Math.floor(safe / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatSpan(startMs: number, endMs: number): string {
  return `${formatTime(startMs)} – ${formatTime(endMs)}`;
}

export function formatConfidence(value: number): string {
  return `${Math.round(clamp(value, 0, 1) * 100)}%`;
}

export function sectionAt(sections: Section[], positionMs: number): Section | null {
  if (!sections.length) return null;
  const pos = Math.max(0, positionMs);
  for (const section of sections) {
    if (pos >= section.startMs && pos < section.endMs) return section;
  }
  return pos < sections[0].startMs ? sections[0] : sections[sections.length - 1];
}

export function nextSectionAt(sections: Section[], positionMs: number): Section | null {
  if (!sections.length) return null;
  const pos = Math.max(0, positionMs);
  return sections.find((s) => s.startMs > pos) ?? null;
}

export function lyricIndexAt(lyrics: LyricLine[], positionMs: number): number {
  if (!lyrics.length) return -1;
  let lo = 0;
  let hi = lyrics.length - 1;
  let found = -1;
  const pos = positionMs + 180;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (lyrics[mid].timeMs <= pos) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

export function sectionDisplayName(section: Section): string {
  const zh = SECTION_NAME_ZH[section.label] ?? section.label;
  if (section.label === 'intro' || section.label === 'outro' || section.label === 'interlude') return zh;
  if (section.occurrence > 1 || section.label === 'verse' || section.label === 'chorus' || section.label === 'prechorus') {
    return `${zh} ${section.occurrence}`;
  }
  return zh;
}

export const SECTION_NAME_ZH: Record<string, string> = {
  intro: '前奏',
  verse: '主歌',
  prechorus: '预副歌',
  chorus: '副歌',
  interlude: '间奏',
  bridge: '桥段',
  outro: '尾奏',
  unknown: '待识别',
};

export function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError');
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? '未知错误');
}
