import type { AnalysisResult, LyricLine, MediaInfo, Section, SectionLabel } from '../types';

export const DEMO_DURATION_MS = 224000;

const CHORUS_LINES = [
  { text: '让霓虹落进这一拍', tr: 'Let the neon fall into this beat' },
  { text: '心跳把夜空慢慢打开', tr: 'Our heartbeats open up the night' },
  { text: '就算世界偶尔苍白', tr: 'Even if the world turns pale' },
  { text: '我们也要唱到天亮起来', tr: 'We will sing until the morning light' },
];

function demoCoverSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#15152f"/>
      <stop offset="0.48" stop-color="#341a3d"/>
      <stop offset="1" stop-color="#090a12"/>
    </linearGradient>
    <radialGradient id="sun" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#ffe29a"/>
      <stop offset="0.42" stop-color="#ff8a5b"/>
      <stop offset="0.8" stop-color="#ff4d7e" stop-opacity="0.72"/>
      <stop offset="1" stop-color="#ff4d7e" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ocean" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1d1636"/>
      <stop offset="1" stop-color="#06070d"/>
    </linearGradient>
    <linearGradient id="beat" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#ffcf6b" stop-opacity="0"/>
      <stop offset="0.48" stop-color="#ffcf6b"/>
      <stop offset="1" stop-color="#ff7a59" stop-opacity="0"/>
    </linearGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="26"/></filter>
  </defs>
  <rect width="640" height="640" fill="url(#bg)"/>
  <ellipse cx="150" cy="130" rx="190" ry="150" fill="#5661ff" opacity="0.4" filter="url(#blur)"/>
  <ellipse cx="520" cy="310" rx="210" ry="190" fill="#ff6a5c" opacity="0.46" filter="url(#blur)"/>
  <circle cx="398" cy="270" r="206" fill="url(#sun)"/>
  <circle cx="398" cy="270" r="122" fill="#ffd28a" opacity="0.9"/>
  <g fill="none" stroke="#1a1029" stroke-width="7" opacity="0.55">
    <path d="M270 296 H540"/>
    <path d="M250 330 H560"/>
    <path d="M232 368 H580"/>
  </g>
  <path d="M0 400 C 110 372, 190 428, 300 398 S 500 360, 640 402 L640 640 L0 640 Z" fill="url(#ocean)"/>
  <g fill="none" stroke="url(#beat)" stroke-linecap="round">
    <path d="M0 448 C 110 420, 190 476, 300 446 S 500 408, 640 450" stroke-width="5"/>
    <path d="M0 486 C 130 460, 200 512, 320 482 S 510 446, 640 488" stroke-width="3" opacity="0.7"/>
    <path d="M0 526 C 130 502, 230 548, 350 520 S 530 486, 640 526" stroke-width="2" opacity="0.46"/>
  </g>
  <g opacity="0.92" fill="#f8f1e5" font-family="Bahnschrift, 'Segoe UI', sans-serif">
    <text x="52" y="86" font-size="18" letter-spacing="7" opacity="0.72">LUMA · 2026</text>
    <text x="46" y="584" font-size="94" font-weight="700" letter-spacing="6">NEON</text>
    <text x="52" y="618" font-size="20" letter-spacing="8.5" opacity="0.82">TIDE / MIDNIGHT SESSIONS</text>
  </g>
  <rect x="0.5" y="0.5" width="639" height="639" fill="none" stroke="#ffffff" stroke-opacity="0.12"/>
</svg>`;
}

export const DEMO_COVER_DATA_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(demoCoverSvg())}`;

export function buildDemoMedia(): MediaInfo {
  return {
    sessionId: 'demo-neon-tide',
    sourceAppId: 'soundlens.demo',
    sourceLabel: '演示模式',
    title: '霓虹潮汐',
    artist: 'Luma 乐队',
    album: 'Midnight Sessions · 演示音轨',
    status: 'playing',
    positionMs: 0,
    durationMs: DEMO_DURATION_MS,
    hasTimeline: true,
    isNetEase: false,
    trackKey: 'demo-neon-tide',
    bindKey: 'demo::neon-tide',
    isPlaying: true,
  };
}

interface DemoBlock {
  label: SectionLabel;
  startMs: number;
  endMs: number;
  confidence: number;
  reason: string;
  lines?: { offsetMs: number; text: string; tr?: string }[];
}

const DEMO_BLOCKS: DemoBlock[] = [
  {
    label: 'intro',
    startMs: 0,
    endMs: 12000,
    confidence: 0.93,
    reason: '合成器铺底与鼓机渐入，首句人声前的 12 秒器乐开场',
  },
  {
    label: 'verse',
    startMs: 12000,
    endMs: 44000,
    confidence: 0.9,
    reason: '叙述性低能量开场，四句歌词对应主歌乐句',
    lines: [
      { offsetMs: 2000, text: '凌晨两点的街 还亮着几盏灯', tr: 'Two in the morning, a few lights still on' },
      { offsetMs: 9000, text: '耳机里藏着 一座不睡的城', tr: 'Inside my headphones, a city never sleeps' },
      { offsetMs: 16000, text: '我把没说完的话 写进鼓点声', tr: 'I write the words I never said into the drums' },
      { offsetMs: 24500, text: '等一场风 把沉默都吹散', tr: 'Waiting for a wind to blow the silence away' },
    ],
  },
  {
    label: 'prechorus',
    startMs: 44000,
    endMs: 62000,
    confidence: 0.88,
    reason: '两句短句、旋律上行，紧邻副歌形成明显铺垫',
    lines: [
      { offsetMs: 2000, text: '再靠近一点 让呼吸同频', tr: 'Come a little closer, let our breathing sync' },
      { offsetMs: 10000, text: '倒数三秒 就跳进这旋律', tr: 'Three, two, one — jump into the melody' },
    ],
  },
  {
    label: 'chorus',
    startMs: 62000,
    endMs: 92000,
    confidence: 0.95,
    reason: '四句歌词在 02:02 与 03:00 原样重复，高频与低频能量最高',
    lines: CHORUS_LINES.map((l, i) => ({ offsetMs: 2000 + i * 7000, ...l })),
  },
  {
    label: 'verse',
    startMs: 92000,
    endMs: 114000,
    confidence: 0.87,
    reason: '第一次副歌之后的新歌词段，能量回落，回到叙述',
    lines: [
      { offsetMs: 2000, text: '橱窗倒映着 流动的星群', tr: 'Shop windows mirror a drifting galaxy' },
      { offsetMs: 8000, text: '陌生的人啊 也轻轻跟着哼', tr: 'Strangers hum softly along' },
      { offsetMs: 14000, text: '把今天的疲惫 交给贝斯声', tr: 'Hand today’s tiredness over to the bassline' },
      { offsetMs: 19500, text: '此刻我们 拥有同一种体温', tr: 'Tonight we share the very same warmth' },
    ],
  },
  {
    label: 'prechorus',
    startMs: 114000,
    endMs: 130000,
    confidence: 0.87,
    reason: '再次出现的主歌到副歌过渡句，情绪推高',
    lines: [
      { offsetMs: 2000, text: '再靠近一点 让呼吸同频', tr: 'Come a little closer, let our breathing sync' },
      { offsetMs: 9000, text: '倒数三秒 就跳进这旋律', tr: 'Three, two, one — jump into the melody' },
    ],
  },
  {
    label: 'chorus',
    startMs: 130000,
    endMs: 160000,
    confidence: 0.96,
    reason: '副歌第二次完整再现，和声层加厚',
    lines: CHORUS_LINES.map((l, i) => ({ offsetMs: 2000 + i * 7000, ...l })),
  },
  {
    label: 'bridge',
    startMs: 160000,
    endMs: 180000,
    confidence: 0.9,
    reason: '两次副歌后歌词与和声进行明显转向，鼓组抽离，形成对比段',
    lines: [
      { offsetMs: 2000, text: '如果明天太远 就先别去想', tr: 'If tomorrow is too far, let it wait' },
      { offsetMs: 6500, text: '把这一秒 握在手上', tr: 'Hold this second in your hands' },
      { offsetMs: 11000, text: '让所有不安 都融化在声浪', tr: 'Let every worry melt into the sound' },
      { offsetMs: 15500, text: '直到黎明的光 落在肩上', tr: 'Until the morning light rests on our shoulders' },
    ],
  },
  {
    label: 'chorus',
    startMs: 180000,
    endMs: 210000,
    confidence: 0.96,
    reason: '末次副歌回归，歌词再次原样重复，全曲能量峰值',
    lines: CHORUS_LINES.map((l, i) => ({ offsetMs: 2000 + i * 7000, ...l })),
  },
  {
    label: 'outro',
    startMs: 210000,
    endMs: DEMO_DURATION_MS,
    confidence: 0.9,
    reason: '末句人声后合成器尾音渐弱收束',
  },
];

export function buildDemoAnalysis(): AnalysisResult {
  const occurrence: Record<string, number> = {};
  const sections: Section[] = DEMO_BLOCKS.map((block, index) => {
    occurrence[block.label] = (occurrence[block.label] || 0) + 1;
    return {
      id: `demo-${block.label}-${occurrence[block.label]}-${index}`,
      label: block.label,
      startMs: block.startMs,
      endMs: block.endMs,
      confidence: block.confidence,
      reason: block.reason,
      occurrence: occurrence[block.label],
      index,
    };
  });

  const lyrics: LyricLine[] = [];
  for (const block of DEMO_BLOCKS) {
    if (!block.lines) continue;
    for (const line of block.lines) {
      lyrics.push({
        timeMs: block.startMs + line.offsetMs,
        text: line.text,
        tr: line.tr,
      });
    }
  }
  lyrics.sort((a, b) => a.timeMs - b.timeMs);

  return {
    trackKey: 'demo-neon-tide',
    engine: 'demo',
    engineLabel: '演示数据',
    durationMs: DEMO_DURATION_MS,
    sections,
    overallConfidence: 0.93,
    summary: '标准流行曲式：主歌 × 2、预副歌 × 2、副歌 × 3、桥段 × 1，末次副歌后渐弱收尾。',
    hasLyrics: true,
    lyrics,
    notes: ['演示模式：歌曲信息、段落与节拍均为内置模拟数据，不读取真实播放器。'],
    warnings: [],
    analyzedAt: Date.now(),
    cached: true,
    netease: {
      matched: false,
      status: 'unmatched',
      matchedBy: 'demo',
      score: 0,
      binding: 'auto',
      error: null,
      song: null,
    },
  };
}
