import { describe, it, expect } from 'vitest';
import segmentPkg from '../electron/services/segment.cjs';
import neteasePkg from '../electron/services/netease.cjs';

const {
  segmentLocal,
  cleanLyricLines,
  sanitizeLlmOutput,
  parseJsonFromModel,
  mapLlmLabel,
  assembleTimeline,
  estimateLineSpan,
} = segmentPkg;
const { parseLrcText, mergeTranslation, extractSongId, scoreCandidate, baseTitle } = neteasePkg;

function assertTimelineTiles(timeline) {
  expect(timeline.length).toBeGreaterThan(0);
  expect(timeline[0].startMs).toBe(0);
  for (let i = 1; i < timeline.length; i++) {
    expect(timeline[i].startMs).toBe(timeline[i - 1].endMs);
  }
  for (const section of timeline) expect(section.endMs).toBeGreaterThan(section.startMs);
}

function buildPopLyrics({ chorusStart = 20000, withInterlude = false } = {}) {
  const rows = [];
  let t = chorusStart;
  const add = (text, step = 3500) => {
    rows.push({ timeMs: t, text });
    t += step;
  };
  for (let i = 0; i < 8; i++) add(`主歌一 第${i}句 风景`);
  for (let i = 0; i < 4; i++) add(`预副歌一 铺垫${i}`);
  const chorus = [
    '副歌 我们一起唱',
    '副歌 声音多响亮',
    '副歌 心跳在发烫',
    '副歌 今夜不散场',
    '副歌 星光落肩上',
    '副歌 一起去远方',
    '副歌 青春的模样',
    '副歌 永远不遗忘',
  ];
  chorus.forEach((text) => add(text));
  for (let i = 0; i < 8; i++) add(`主歌二 第${i}句 故事`);
  for (let i = 0; i < 4; i++) add(`预副歌二 情绪${i}`);
  chorus.forEach((text) => add(text));
  for (let i = 0; i < 6; i++) add(`桥段 另一段旋律${i}`);
  if (withInterlude) t += 16000;
  chorus.forEach((text) => add(text));
  return rows;
}

describe('NetEase lyric parsing', () => {
  it('parses multiple timestamps, fractions and metadata lines', () => {
    const parsed = parseLrcText(
      '[ti:测试]\n[00:01.5] 第一句\n[00:03.25][00:08.000] 重复句\n[01:02.999] 最后一句\n[00:04.00]\n',
    );
    expect(parsed).toEqual([
      { timeMs: 1500, text: '第一句' },
      { timeMs: 3250, text: '重复句' },
      { timeMs: 8000, text: '重复句' },
      { timeMs: 62999, text: '最后一句' },
    ]);
  });

  it('merges translations within tolerance and skips identical lines', () => {
    const merged = mergeTranslation(parseLrcText('[00:01.00]你好\n[00:05.00]再见'), '[00:01.02]Hello\n[00:05.00]再见');
    expect(merged[0].tr).toBe('Hello');
    expect(merged[1].tr).toBeUndefined();
  });

  it('extracts NetEase song ids from links and raw ids', () => {
    expect(extractSongId('https://music.163.com/song?id=186016&userid=1')).toBe('186016');
    expect(extractSongId('https://y.music.163.com/m/song/1901371647')).toBe('1901371647');
    expect(extractSongId('186016')).toBe('186016');
    expect(extractSongId('不是链接')).toBeNull();
  });
});

describe('candidate scoring', () => {
  it('prefers original matches and penalises covers', () => {
    const track = { title: '晴天', artist: '周杰伦', durationMs: 269000 };
    const original = { title: '晴天', artist: '周杰伦', durationMs: 269000 };
    const cover = { title: '晴天 (原唱 周杰伦)', artist: 'RyaVocal', durationMs: 270738 };
    expect(scoreCandidate(track, original).score).toBeGreaterThan(0.9);
    expect(scoreCandidate(track, cover).score).toBeLessThan(0.65);
  });

  it('strips bracketed suffixes for base titles', () => {
    expect(baseTitle('起风了 (Live)')).toBe('起风了');
    expect(baseTitle('晴天 - 周杰伦')).toBe('晴天');
  });
});

describe('lyric cleaning', () => {
  it('removes credits, title lines and pure-music notices but keeps real lyrics', () => {
    const raw = [
      { timeMs: 0, text: '作词 : 周杰伦' },
      { timeMs: 1000, text: '和声编写 : 周杰伦' },
      { timeMs: 1500, text: '词版权管理方：某某公司' },
      { timeMs: 2000, text: '晴天 - 周杰伦 (Jay Chou)' },
      { timeMs: 2500, text: '纯音乐，请欣赏' },
      { timeMs: 28000, text: '故事的小黄花' },
      { timeMs: 32000, text: '从出生那年就飘着' },
    ];
    const cleaned = cleanLyricLines(raw, { title: '晴天', artist: '周杰伦' });
    expect(cleaned.map((l) => l.text)).toEqual(['故事的小黄花', '从出生那年就飘着']);
  });

  it('does not remove lyric lines that merely contain a colon', () => {
    const cleaned = cleanLyricLines(
      [{ timeMs: 5000, text: '他说：爱是答案' }, { timeMs: 9000, text: '为何：沉默不语' }],
      { title: '测试', artist: '歌手' },
    );
    expect(cleaned).toHaveLength(2);
  });
});

describe('local segmentation engine', () => {
  it('recognises verse / pre-chorus / chorus / bridge through repeated blocks', () => {
    const rawLines = buildPopLyrics();
    const result = segmentLocal({ track: { title: '测试歌曲', artist: '测试', durationMs: 280000 }, rawLines, durationMs: 280000 });
    const labels = result.sections.map((s) => s.label);
    expect(labels).toEqual([
      'intro',
      'verse',
      'prechorus',
      'chorus',
      'verse',
      'prechorus',
      'chorus',
      'bridge',
      'chorus',
      'outro',
    ]);
    expect(result.sections.filter((s) => s.label === 'chorus')).toHaveLength(3);
    expect(result.sections.find((s) => s.label === 'chorus').confidence).toBeGreaterThan(0.7);
    expect(result.overallConfidence).toBeGreaterThan(0.6);
    assertTimelineTiles(result.sections);
    expect(result.sections.at(-1).endMs).toBe(result.durationMs);
  });

  it('inserts an interlude after a long instrumental gap before the final chorus', () => {
    const rawLines = buildPopLyrics({ withInterlude: true });
    const result = segmentLocal({ track: { title: '测试歌曲', artist: '测试', durationMs: 300000 }, rawLines, durationMs: 300000 });
    const labels = result.sections.map((s) => s.label);
    expect(labels).toContain('interlude');
    const interlude = result.sections.find((s) => s.label === 'interlude');
    expect(interlude.endMs - interlude.startMs).toBeGreaterThanOrEqual(10000);
    assertTimelineTiles(result.sections);
  });

  it('returns a coherent low-confidence timeline when there are no lyrics', () => {
    const result = segmentLocal({ track: { title: '纯音乐', artist: '作者', durationMs: 200000 }, rawLines: [], durationMs: 200000 });
    expect(result.hasLyrics).toBe(false);
    expect(result.overallConfidence).toBeLessThan(0.4);
    expect(result.sections.length).toBeGreaterThanOrEqual(3);
    expect(result.sections[0].label).toBe('intro');
    expect(result.sections.at(-1).label).toBe('outro');
    assertTimelineTiles(result.sections);
    expect(result.sections.at(-1).endMs).toBe(200000);
  });

  it('falls back to a conservative arc when no repeated chorus exists', () => {
    const rawLines = Array.from({ length: 16 }, (_, i) => ({ timeMs: 15000 + i * 4000, text: `独特的歌词第${i}行内容` }));
    const result = segmentLocal({ track: { title: '叙事歌', artist: '歌手', durationMs: 230000 }, rawLines, durationMs: 230000 });
    expect(result.overallConfidence).toBeLessThanOrEqual(0.45);
    expect(result.sections.map((s) => s.label)).toEqual(['intro', 'verse', 'prechorus', 'chorus', 'bridge', 'outro']);
    assertTimelineTiles(result.sections);
  });

  it('derives an intro from the gap before the first lyric line', () => {
    const rawLines = buildPopLyrics({ chorusStart: 31000 });
    const result = segmentLocal({ track: { title: '测试', artist: '测试', durationMs: 280000 }, rawLines, durationMs: 280000 });
    expect(result.sections[0].label).toBe('intro');
    expect(result.sections[0].startMs).toBe(0);
    expect(result.sections[0].endMs).toBe(31000);
    expect(result.sections[1].startMs).toBe(31000);
    assertTimelineTiles(result.sections);
  });

  it('keeps timeline contiguous for unusual durations and short lyrics', () => {
    const rawLines = [
      { timeMs: 8000, text: '第一句' },
      { timeMs: 12000, text: '第二句' },
    ];
    const result = segmentLocal({ track: { title: '短歌', artist: '歌手', durationMs: 50000 }, rawLines, durationMs: 50000 });
    assertTimelineTiles(result.sections);
    expect(result.sections.at(-1).endMs).toBe(result.durationMs);
  });
});

describe('LLM output validation', () => {
  it('maps Chinese and English labels', () => {
    expect(mapLlmLabel('副歌')).toBe('chorus');
    expect(mapLlmLabel('pre-chorus')).toBe('prechorus');
    expect(mapLlmLabel('主歌')).toBe('verse');
    expect(mapLlmLabel('bridge')).toBe('bridge');
    expect(mapLlmLabel('interlude')).toBeNull();
  });

  it('parses fenced JSON output', () => {
    const parsed = parseJsonFromModel('```json\n{"summary":"ok","sections":[]}\n```');
    expect(parsed.summary).toBe('ok');
  });

  it('fills uncovered lines, merges same labels and coerces overlaps', () => {
    const raw = {
      summary: '标准流行曲式',
      overallConfidence: 0.88,
      sections: [
        { startLine: 0, endLine: 3, label: '主歌', confidence: 0.8, reason: '开篇' },
        { startLine: 2, endLine: 5, label: '预副歌', confidence: 0.75, reason: '重叠部分被截断' },
        { startLine: 6, endLine: 9, label: '副歌', confidence: 0.9, reason: '重复段' },
        { startLine: 10, endLine: 13, label: 'chorus', confidence: 0.9, reason: '再次出现' },
      ],
    };
    const out = sanitizeLlmOutput(raw, 14);
    expect(out.blocks.map((b) => [b.label, b.startLine, b.endLine])).toEqual([
      ['verse', 0, 3],
      ['prechorus', 4, 5],
      ['chorus', 6, 13],
    ]);
    expect(out.summary).toBe('标准流行曲式');
  });

  it('throws when model output is unusable', () => {
    expect(() => sanitizeLlmOutput({ sections: [] }, 10)).toThrow();
    expect(() => sanitizeLlmOutput({ sections: [{ startLine: 0, endLine: 1, label: 'unknown' }] }, 10)).toThrow();
    expect(() => parseJsonFromModel('not json')).toThrow();
  });

  it('assembles LLM blocks with automatic interlude and outro', () => {
    const lines = [
      { timeMs: 12000, text: 'a' },
      { timeMs: 16000, text: 'b' },
      { timeMs: 20000, text: 'c' },
      { timeMs: 24000, text: 'd' },
      { timeMs: 52000, text: 'e' },
      { timeMs: 56000, text: 'f' },
    ];
    const span = estimateLineSpan(lines);
    const timeline = assembleTimeline({
      durationMs: 90000,
      lines,
      lineSpanMs: span,
      blocks: [
        { startLine: 0, endLine: 3, label: 'verse', confidence: 0.8, reason: '主歌' },
        { startLine: 4, endLine: 5, label: 'chorus', confidence: 0.9, reason: '副歌' },
      ],
    });
    expect(timeline.map((s) => s.label)).toEqual(['intro', 'verse', 'interlude', 'chorus', 'outro']);
    assertTimelineTiles(timeline);
    expect(timeline.at(-1).endMs).toBe(90000);
  });
});
