const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const LABELS = {
  intro: { zh: '前奏', en: 'INTRO' },
  verse: { zh: '主歌', en: 'VERSE' },
  prechorus: { zh: '预副歌', en: 'PRE-CHORUS' },
  chorus: { zh: '副歌', en: 'CHORUS' },
  interlude: { zh: '间奏', en: 'INTERLUDE' },
  bridge: { zh: '桥段', en: 'BRIDGE' },
  outro: { zh: '尾奏', en: 'OUTRO' },
  unknown: { zh: '待识别', en: 'ANALYZING' },
};

const LYRICAL_LABELS = ['verse', 'prechorus', 'chorus', 'bridge'];

const CREDIT_RE =
  /^(作词|作曲|编曲|制作人|制作|监制|出品人|出品方|出品|联合出品|发行|独家发行|混音|混音师|母带|母带师|录音|录音师|录音棚|录音室|和声|和音|吉他|贝斯|鼓|键盘|弦乐|钢琴|配唱|人声编辑|企划|统筹|项目统筹|营销|推广|策划|封面|文案|OP|SP|词|曲|原唱|翻唱|演唱|音乐总监|版权|版权所有|ISRC)\s*[:：]/i;

const NOISE_LINE_RE =
  /(纯音乐[，,、\s]*请?欣赏|此歌曲为没有填词的纯音乐|没有填词的纯音乐|未经许可|不得翻唱|版权所有|保留所有权利|编曲|混音|母带)/i;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function stripPunctuation(text) {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[·•・,，.。!！?？'’"“”`~～\-—_/\\|:：;；()（）\[\]【】{}<>《》+&、]/g, '');
}

function normalizeForRepeat(text) {
  return stripPunctuation(text);
}

function compact(text) {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '');
}

function baseTitle(title) {
  let t = String(title || '').normalize('NFKC');
  t = t.replace(/[（(\[【][^）)\]】]*[）)\]】]/g, ' ');
  t = t.replace(/\s+-\s+.*$/, ' ');
  return t.trim() || String(title || '').trim();
}

function formatClock(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function hashText(text) {
  return crypto.createHash('sha1').update(String(text)).digest('hex');
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** Removes credits, title lines and empty noise, returning timed lyric lines sorted by time. */
function cleanLyricLines(rawLines, track = {}) {
  const lines = Array.isArray(rawLines) ? rawLines : [];
  const titleCompact = compact(baseTitle(track.title || ''));
  const artistCompact = compact(track.artist || '');
  const out = [];

  for (const raw of lines) {
    if (!raw || typeof raw.text !== 'string') continue;
    const timeMs = Math.max(0, Number(raw.timeMs) || 0);
    const text = raw.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;

    if (CREDIT_RE.test(text)) continue;
    const creditHead = text.match(/^([^:：]{1,48})[:：]/);
    if (
      creditHead &&
      /(作词|作曲|编曲|制作|监制|出品|发行|混音|母带|录音|和声|和音|吉他|贝斯|鼓|键盘|弦乐|钢琴|配唱|人声|企划|统筹|营销|推广|策划|封面|文案|版权|OP|SP|ISRC|音乐|声乐|后期|视觉|设计|摄影|导演|剪辑|工程|助理|编写|演奏|MV|管理方|长号|小号|圆号|大号|萨克斯|长笛|单簧管|双簧管|大提琴|小提琴|中提琴|竖琴|打击乐|管弦|指挥|缩混|编辑|mastering|mixing|producer|composer|arranger|lyricist|engineer|recording|vocal|guitar|bass|drum|piano|strings|design|trombone|trumpet|horn|sax|flute|clarinet|oboe|cello|violin|viola|harp|percussion|orchestra|conductor|choir|studio|sound|music|lyrics?|written|arranged|editing|editor)/i.test(
        creditHead[1],
      )
    ) {
      continue;
    }
    const headBeforeColon = text.split(/[:：]/)[0] || '';
    if (/[^:：]{1,48}\s+[:：]\s+/.test(text) && /[A-Za-z]{3,}/.test(headBeforeColon)) {
      continue;
    }
    if (NOISE_LINE_RE.test(text) && text.length < 30) continue;
    if (/^(词|曲|编曲|制作人)\s*[:：]/.test(text)) continue;

    const compactText = compact(text);
    if (!compactText) continue;

    if (timeMs <= 15000 && titleCompact.length >= 2 && compactText.startsWith(titleCompact.slice(0, 8))) {
      const containsArtist = artistCompact.length >= 2 && compactText.includes(artistCompact.slice(0, 4));
      const hasSeparator = / - |—|\/|（|\(/.test(text);
      if (text.length < 70 && (containsArtist || hasSeparator)) continue;
    }

    out.push({ ...raw, timeMs, text });
  }

  out.sort((a, b) => a.timeMs - b.timeMs);
  return out;
}

function estimateLineSpan(lines) {
  const gaps = [];
  for (let i = 1; i < lines.length; i++) {
    const gap = lines[i].timeMs - lines[i - 1].timeMs;
    if (gap >= 1200 && gap <= 9500) gaps.push(gap);
  }
  const med = median(gaps);
  if (!med) return 3200;
  return clamp(Math.round(med * 0.86), 2200, 6000);
}

function resolveDuration(track, song, cleanedLines) {
  const lastLine = cleanedLines.length ? cleanedLines[cleanedLines.length - 1].timeMs : 0;
  const candidates = [Number(track && track.durationMs) || 0, Number(song && song.durationMs) || 0];
  let duration = Math.max(...candidates);
  if (duration < lastLine + 5000) {
    duration = Math.max(duration, lastLine + (cleanedLines.length ? 18000 : 0), 60000);
  }
  return Math.round(clamp(duration, 45000, 15 * 60 * 1000));
}

function getRepeatedRegions(norms, lines = null) {
  const counts = new Map();
  for (const norm of norms) {
    if (norm.length < 2) continue;
    counts.set(norm, (counts.get(norm) || 0) + 1);
  }
  const active = (i) => norms[i].length >= 2 && (counts.get(norms[i]) || 0) >= 2;
  const contiguous = (a, b) => {
    if (!lines || !lines[a] || !lines[b]) return true;
    return (Number(lines[b].timeMs) || 0) - (Number(lines[a].timeMs) || 0) <= 9000;
  };
  const regions = [];
  let i = 0;
  while (i < norms.length) {
    if (!active(i)) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < norms.length && active(j + 1) && contiguous(j, j + 1)) j++;
    regions.push({ startLine: i, endLine: j });
    i = j + 1;
  }

  // Fall back to strong single-line hooks repeated at least three times.
  if (!regions.some((r) => r.endLine - r.startLine + 1 >= 2)) {
    const hookRegions = [];
    for (let k = 0; k < norms.length; k++) {
      if (norms[k].length >= 3 && (counts.get(norms[k]) || 0) >= 3) {
        hookRegions.push({ startLine: k, endLine: k });
      }
    }
    if (hookRegions.length >= 2) return { regions: hookRegions, counts };
  }
  return { regions, counts };
}

function jaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const item of setA) if (setB.has(item)) intersection++;
  return intersection / (setA.size + setB.size - intersection);
}

function pickChorusGroup(regions, norms) {
  if (!regions.length) return [];
  const groups = [];
  for (const region of regions) {
    const signature = new Set();
    for (let i = region.startLine; i <= region.endLine; i++) {
      if (norms[i].length >= 2) signature.add(norms[i]);
    }
    let target = null;
    let bestSim = 0;
    for (const group of groups) {
      let sim = 0;
      for (const member of group.regions) sim = Math.max(sim, jaccard(signature, member.signature));
      if (sim > bestSim) {
        bestSim = sim;
        target = group;
      }
    }
    if (target && bestSim >= 0.5) {
      target.regions.push({ ...region, signature });
    } else {
      groups.push({ regions: [{ ...region, signature }] });
    }
  }

  const candidates = groups.filter((g) => g.regions.length >= 2);
  if (!candidates.length) return [];
  const groupScore = (g) => {
    const avgLen = g.regions.reduce((sum, r) => sum + (r.endLine - r.startLine + 1), 0) / g.regions.length;
    return g.regions.length * 10 + avgLen * 2.2;
  };
  candidates.sort((a, b) => groupScore(b) - groupScore(a));
  const chosen = candidates[0];
  return chosen.regions
    .map((r) => ({ startLine: r.startLine, endLine: r.endLine, occurrences: chosen.regions.length }))
    .sort((a, b) => a.startLine - b.startLine);
}

function previewText(norms, startLine, endLine) {
  const first = norms[startLine] || '';
  return first.slice(0, 10);
}

/**
 * Finds maximal blocks of consecutive lines that repeat verbatim elsewhere.
 * Unlike plain line-level repetition this keeps verse/pre-chorus hooks out of
 * the chorus and supports songs that have more than one chorus melody.
 */
function findRepeatedBlockGroups(norms, lines = null) {
  const n = norms.length;
  const contiguous = (a, b) => {
    if (!lines || !lines[a] || !lines[b]) return true;
    return (Number(lines[b].timeMs) || 0) - (Number(lines[a].timeMs) || 0) <= 9000;
  };
  const map = new Map();
  for (let i = 0; i < n; i++) {
    if (!norms[i] || norms[i].length < 2) continue;
    for (let j = i + 1; j < n; j++) {
      if (norms[j] !== norms[i]) continue;
      let length = 1;
      while (
        i + length < j &&
        j + length < n &&
        norms[i + length] === norms[j + length] &&
        norms[i + length].length >= 2 &&
        contiguous(i + length - 1, i + length) &&
        contiguous(j + length - 1, j + length)
      ) {
        length++;
      }
      if (length < 2) continue;
      const sig = norms.slice(i, i + length).join('|');
      let entry = map.get(sig);
      if (!entry) {
        entry = { sig, length, starts: new Set() };
        map.set(sig, entry);
      }
      entry.starts.add(i);
      entry.starts.add(j);
    }
  }
  const candidates = Array.from(map.values())
    .map((entry) => ({ ...entry, starts: Array.from(entry.starts).sort((a, b) => a - b) }))
    .sort((a, b) => b.length - a.length || b.starts.length - a.starts.length);
  const kept = [];
  for (const cand of candidates) {
    const covered = kept.some(
      (big) =>
        cand.length < big.length &&
        cand.starts.every((start) => big.starts.some((bigStart) => start >= bigStart && start + cand.length <= bigStart + big.length)),
    );
    if (!covered) kept.push(cand);
  }
  return kept.map((group) => ({
    length: group.length,
    occurrences: group.starts.length,
    regions: group.starts.map((start) => ({ startLine: start, endLine: start + group.length - 1 })),
  }));
}

function pickChorusGroupsFromBlocks(groups, norms) {
  const n = norms.length || 1;
  const scored = groups
    .filter((group) => group.occurrences >= 2)
    .map((group) => {
      const lastStart = Math.max(...group.regions.map((r) => r.startLine));
      const recency = lastStart / n;
      const score = group.occurrences * 10 + group.length * 2.2 + (recency >= 0.68 ? 14 : 0);
      return { ...group, score };
    })
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return [];
  const top = scored[0];
  const chosen = scored.filter((group) => group.score >= top.score * 0.92);
  const regions = [];
  for (const group of chosen) {
    for (const region of group.regions) {
      const overlaps = regions.some((r) => region.startLine <= r.endLine && region.endLine >= r.startLine);
      if (!overlaps) regions.push({ ...region, occurrences: group.occurrences });
    }
  }
  return regions.sort((a, b) => a.startLine - b.startLine);
}

function findChorusRegions(norms, lines = null) {
  const exact = pickChorusGroupsFromBlocks(findRepeatedBlockGroups(norms, lines), norms);
  if (exact.length) return exact;
  const { regions } = getRepeatedRegions(norms, lines);
  return pickChorusGroup(regions, norms);
}

function partitionNoChorus(n, norms) {
  if (n < 6) {
    return [
      {
        startLine: 0,
        endLine: n - 1,
        label: 'verse',
        confidence: 0.4,
        reason: '歌词较短，未发现稳定重复块，整体按主歌处理（低置信度）',
      },
    ];
  }
  const idx1 = Math.max(1, Math.floor(n * 0.32));
  const idx2 = Math.max(idx1 + 1, Math.floor(n * 0.5));
  const idx3 = Math.max(idx2 + 1, Math.floor(n * 0.82));
  const raw = [
    { startLine: 0, endLine: idx1 - 1, label: 'verse', confidence: 0.36, reason: '歌词重复度不足，按常见流行曲式推断（低置信度）' },
    { startLine: idx1, endLine: idx2 - 1, label: 'prechorus', confidence: 0.32, reason: '按常见曲式位于副歌之前，推断为预副歌（低置信度）' },
    { startLine: idx2, endLine: idx3 - 1, label: 'chorus', confidence: 0.36, reason: '按常见曲式的中段高潮位置推断为副歌（低置信度）' },
    { startLine: idx3, endLine: n - 1, label: 'bridge', confidence: 0.32, reason: '后段唯一歌词区，按常见曲式推断为桥段/后段（低置信度）' },
  ];
  return raw.filter((b) => b.endLine >= b.startLine);
}

function partitionRun(run, ctx, norms, out) {
  const { startLine, endLine } = run;
  const len = endLine - startLine + 1;
  const { prevChorusCount, hasNextChorus, noChorus } = ctx;
  const push = (s, e, label, confidence, reason) => {
    if (e >= s) out.push({ startLine: s, endLine: e, label, confidence, reason });
  };
  const splitTail = (tailLen, headLabel, headConf, headReason, tailLabel, tailConf, tailReason) => {
    const tailStart = endLine - tailLen + 1;
    push(startLine, tailStart - 1, headLabel, headConf, headReason);
    push(tailStart, endLine, tailLabel, tailConf, tailReason);
  };

  if (noChorus) {
    for (const block of partitionNoChorus(len, norms)) {
      push(startLine + block.startLine, startLine + block.endLine, block.label, block.confidence, block.reason);
    }
    return;
  }

  if (prevChorusCount === 0 && hasNextChorus) {
    if (len >= 10) {
      const preLen = clamp(Math.round(len * 0.3), 2, 4);
      splitTail(
        preLen,
        'verse',
        0.64,
        '首次副歌之前的主要歌词段，长度较长，判定为主歌',
        'prechorus',
        0.58,
        '紧邻副歌且篇幅较短，推断为预副歌',
      );
    } else {
      push(startLine, endLine, 'verse', 0.64, '首次副歌之前的歌词段，判定为主歌');
    }
    return;
  }

  if (prevChorusCount === 1 && hasNextChorus) {
    if (len <= 4) {
      push(startLine, endLine, 'prechorus', 0.58, '位于两次副歌之间且篇幅较短，推断为预副歌');
    } else if (len >= 9) {
      const preLen = clamp(Math.round(len * 0.3), 3, 4);
      splitTail(
        preLen,
        'verse',
        0.62,
        '首次副歌之后的叙述段，推断为主歌',
        'prechorus',
        0.56,
        '位于下一次副歌前且篇幅较短，推断为预副歌',
      );
    } else {
      push(startLine, endLine, 'verse', 0.56, '位于两次副歌之间的新歌词段，推断为主歌');
    }
    return;
  }

  if (prevChorusCount >= 2 && hasNextChorus) {
    if (len <= 4) {
      push(startLine, endLine, 'prechorus', 0.52, '末次副歌前的短段，推断为预副歌');
    } else {
      push(startLine, endLine, 'bridge', 0.52, '两次以上副歌之后出现的对比段，推断为桥段');
    }
    return;
  }

  // Lyrics after the last chorus.
  if (len <= 4) {
    push(startLine, endLine, 'outro', 0.54, '末次副歌后的收束歌词，归为尾段');
  } else {
    push(startLine, endLine, 'bridge', 0.44, '末次副歌后的全新歌词段，推断为桥段/后段');
  }
}

function partitionLyrics(norms, lines = null) {
  const n = norms.length;
  const chorusRegions = findChorusRegions(norms, lines);
  const blocks = [];

  if (!chorusRegions.length) {
    for (const block of partitionNoChorus(n, norms)) {
      blocks.push({ ...block });
    }
    return { blocks, chorusRegions: [], hasChorus: false };
  }

  let cursor = 0;
  let prevChorusCount = 0;
  for (const chorus of chorusRegions) {
    if (chorus.startLine > cursor) {
      partitionRun(
        { startLine: cursor, endLine: chorus.startLine - 1 },
        { prevChorusCount, hasNextChorus: true, noChorus: false },
        norms,
        blocks,
      );
    }
    const occ = chorus.occurrences || 1;
    blocks.push({
      startLine: chorus.startLine,
      endLine: chorus.endLine,
      label: 'chorus',
      confidence: occ >= 3 ? 0.76 : 0.68,
      reason: `该段歌词在全曲重复出现 ${occ} 次，记忆点集中，判定为副歌`,
    });
    prevChorusCount++;
    cursor = chorus.endLine + 1;
  }
  if (cursor < n) {
    partitionRun(
      { startLine: cursor, endLine: n - 1 },
      { prevChorusCount, hasNextChorus: false, noChorus: false },
      norms,
      blocks,
    );
  }

  // Guarantee contiguous coverage of all lyric lines.
  blocks.sort((a, b) => a.startLine - b.startLine);
  const filled = [];
  let expect = 0;
  for (const block of blocks) {
    let s = Math.max(block.startLine, expect);
    const e = Math.min(block.endLine, n - 1);
    if (s > expect) {
      filled.push({
        startLine: expect,
        endLine: s - 1,
        label: 'verse',
        confidence: 0.42,
        reason: '过渡歌词行，归入主歌',
      });
    }
    if (e >= s) filled.push({ ...block, startLine: s, endLine: e });
    expect = Math.max(expect, e + 1);
  }
  if (expect < n) {
    filled.push({
      startLine: expect,
      endLine: n - 1,
      label: 'bridge',
      confidence: 0.4,
      reason: '尾部歌词行，归入后段',
    });
  }
  return { blocks: filled, chorusRegions, hasChorus: true };
}

/**
 * Adds intro / interlude / outro around labelled lyric line-blocks and guarantees
 * a contiguous, gap-free timeline from 0 to durationMs.
 */
function assembleTimeline({ durationMs, lines, blocks, lineSpanMs }) {
  const n = lines.length;
  const sortedBlocks = blocks
    .map((b) => ({
      ...b,
      startLine: clamp(Math.round(b.startLine), 0, n - 1),
      endLine: clamp(Math.round(b.endLine), 0, n - 1),
    }))
    .filter((b) => b.endLine >= b.startLine)
    .sort((a, b) => a.startLine - b.startLine);

  const firstLineMs = lines[0].timeMs;
  const includeIntro = firstLineMs >= 2500;
  const introSeconds = Math.round(firstLineMs / 1000);
  const introSection = includeIntro
    ? {
        label: 'intro',
        startMs: 0,
        endMs: firstLineMs,
        confidence: 0.78,
        reason: `首句歌词前约 ${introSeconds} 秒的器乐开场，推断为前奏`,
      }
    : null;

  const gapThreshold = Math.max(10000, lineSpanMs * 2.9);
  const timedBlocks = sortedBlocks.map((block) => ({
    ...block,
    startMs: lines[block.startLine].timeMs,
    endMs: lines[block.startLine].timeMs,
    interludeBefore: null,
  }));

  for (let k = 0; k < timedBlocks.length; k++) {
    const block = timedBlocks[k];
    if (k === 0) {
      block.startMs = includeIntro ? firstLineMs : 0;
    } else {
      const prev = timedBlocks[k - 1];
      const prevLastLineMs = lines[prev.endLine].timeMs;
      const nextStartMs = lines[block.startLine].timeMs;
      const gap = nextStartMs - prevLastLineMs;
      if (gap >= gapThreshold) {
        const interludeStart = Math.min(prevLastLineMs + lineSpanMs, nextStartMs);
        const prevStart = timedBlocks[k - 1].startMs;
        if (interludeStart - prevStart >= 1500 && nextStartMs - interludeStart >= 2500) {
          prev.endMs = interludeStart;
          block.interludeBefore = {
            label: 'interlude',
            startMs: interludeStart,
            endMs: nextStartMs,
            confidence: 0.72,
            reason: `歌词间隔约 ${Math.round(gap / 1000)} 秒，推断为间奏`,
          };
        } else {
          prev.endMs = nextStartMs;
        }
      } else {
        prev.endMs = nextStartMs;
      }
      block.startMs = nextStartMs;
    }
  }

  const last = timedBlocks[timedBlocks.length - 1];
  const lastLineMs = lines[last.endLine].timeMs;
  const naturalEnd = clamp(lastLineMs + lineSpanMs, last.startMs + 800, durationMs);
  let hasOutro = false;
  if (durationMs - naturalEnd >= 5000) {
    last.endMs = naturalEnd;
    hasOutro = true;
  } else {
    last.endMs = durationMs;
  }

  const sections = [];
  if (introSection) sections.push(introSection);
  for (const block of timedBlocks) {
    if (block.interludeBefore) sections.push(block.interludeBefore);
    sections.push({
      label: block.label,
      startMs: Math.round(block.startMs),
      endMs: Math.round(block.endMs),
      confidence: clamp(Number(block.confidence) || 0.6, 0.2, 0.99),
      reason: String(block.reason || '依据歌词与曲式结构判断').slice(0, 90),
    });
  }
  if (hasOutro) {
    const restSec = Math.round((durationMs - naturalEnd) / 1000);
    sections.push({
      label: 'outro',
      startMs: Math.round(naturalEnd),
      endMs: Math.round(durationMs),
      confidence: 0.76,
      reason: `末句歌词后仍有约 ${restSec} 秒器乐，推断为尾奏`,
    });
  }

  return finalizeSections(sections, durationMs);
}

function finalizeSections(rawSections, durationMs) {
  const resolvedDuration = Math.max(1000, Math.round(durationMs));
  const sections = rawSections
    .map((s) => ({
      label: LABELS[s.label] ? s.label : 'verse',
      startMs: clamp(Math.round(s.startMs), 0, resolvedDuration),
      endMs: clamp(Math.round(s.endMs), 0, resolvedDuration),
      confidence: clamp(Number(s.confidence) || 0.5, 0.2, 0.99),
      reason: String(s.reason || '依据歌词与曲式结构判断').slice(0, 90),
    }))
    .filter((s) => s.endMs - s.startMs >= 300)
    .sort((a, b) => a.startMs - b.startMs);

  // Repair small gaps/overlaps so the timeline always tiles [0, duration].
  for (let i = 0; i < sections.length; i++) {
    if (i === 0) sections[i].startMs = 0;
    if (sections[i].endMs <= sections[i].startMs) sections[i].endMs = sections[i].startMs + 300;
    if (i > 0 && sections[i].startMs !== sections[i - 1].endMs) {
      sections[i].startMs = sections[i - 1].endMs;
    }
    if (i === sections.length - 1) sections[i].endMs = resolvedDuration;
  }
  const filtered = sections.filter((s) => s.endMs > s.startMs);
  const occurrence = {};
  return filtered.map((s, index) => {
    occurrence[s.label] = (occurrence[s.label] || 0) + 1;
    return {
      id: `${s.label}-${occurrence[s.label]}-${Math.round(s.startMs)}`,
      ...s,
      occurrence: occurrence[s.label],
      index,
    };
  });
}

function fallbackNoLyrics(durationMs) {
  const d = Math.max(30000, Math.round(durationMs));
  let defs;
  if (d >= 80000) {
    defs = [
      { label: 'intro', a: 0, b: 0.07, reason: '无歌词信息，按曲长与常见器乐曲式粗分开场段（低置信度）' },
      { label: 'verse', a: 0.07, b: 0.38, reason: '无歌词信息，按曲长与常见器乐曲式粗分主体段（低置信度）' },
      { label: 'interlude', a: 0.38, b: 0.52, reason: '无歌词信息，按曲长与常见器乐曲式粗分中段（低置信度）' },
      { label: 'bridge', a: 0.52, b: 0.86, reason: '无歌词信息，按曲长与常见器乐曲式粗分展开段（低置信度）' },
      { label: 'outro', a: 0.86, b: 1, reason: '无歌词信息，按曲长与常见器乐曲式粗分收束段（低置信度）' },
    ];
  } else {
    defs = [
      { label: 'intro', a: 0, b: 0.09, reason: '无歌词信息，按曲长粗分开场段（低置信度）' },
      { label: 'verse', a: 0.09, b: 0.9, reason: '无歌词信息，按曲长粗分主体段（低置信度）' },
      { label: 'outro', a: 0.9, b: 1, reason: '无歌词信息，按曲长粗分收束段（低置信度）' },
    ];
  }
  const sections = defs.map((x) => ({
    label: x.label,
    startMs: Math.round(d * x.a),
    endMs: Math.round(d * x.b),
    confidence: 0.28,
    reason: x.reason,
  }));
  return {
    sections: finalizeSections(sections, d),
    overallConfidence: 0.28,
    summary: '未获取到带时间戳歌词，已按曲长与常见曲式低置信度粗分；匹配网易云歌词后可精确识别主歌、副歌与桥段。',
    hasChorus: false,
  };
}

function weightedConfidence(sections) {
  const total = sections.reduce((sum, s) => sum + (s.endMs - s.startMs), 0) || 1;
  const weighted = sections.reduce((sum, s) => sum + s.confidence * (s.endMs - s.startMs), 0);
  return Math.round(clamp(weighted / total, 0, 1) * 100) / 100;
}

/** Deterministic, offline lyric-structure segmentation (no API key required). */
function segmentLocal({ track = {}, rawLines = [], durationMs }) {
  const cleaned = cleanLyricLines(rawLines, track);
  const duration = resolveDuration(track, null, cleaned);

  if (!cleaned.length) {
    const fallback = fallbackNoLyrics(duration);
    return {
      engine: 'local',
      engineLabel: '本地智能引擎',
      durationMs: duration,
      sections: fallback.sections,
      overallConfidence: fallback.overallConfidence,
      summary: fallback.summary,
      hasLyrics: false,
      lyricLines: [],
      notes: ['未匹配到可用歌词，当前结构为低置信度粗分'],
    };
  }

  const norms = cleaned.map((line) => normalizeForRepeat(line.text));
  const translatedNorms = cleaned.map((line) => normalizeForRepeat(line.tr || line.text));
  const lineSpanMs = estimateLineSpan(cleaned);
  let partitioned = partitionLyrics(norms, cleaned);
  // Translated lyrics often preserve repeated hooks more faithfully than the original text.
  if (!partitioned.hasChorus && translatedNorms.some((value, index) => value && value !== norms[index])) {
    const translatedPartition = partitionLyrics(translatedNorms, cleaned);
    if (translatedPartition.hasChorus) partitioned = translatedPartition;
  }
  const { blocks, hasChorus } = partitioned;
  const sections = assembleTimeline({ durationMs: duration, lines: cleaned, blocks, lineSpanMs });
  const chorusCount = sections.filter((s) => s.label === 'chorus').length;
  const weighted = weightedConfidence(sections);
  let summary;
  if (hasChorus) {
    summary = `全曲 ${sections.length} 个段落，副歌出现 ${chorusCount} 次 · 基于歌词重复聚类与曲式间隔推断。`;
  } else {
    summary = `未能锁定重复副歌，按常见流行曲式做低置信度推断（${sections.length} 个段落）。`;
  }
  return {
    engine: 'local',
    engineLabel: '本地智能引擎',
    durationMs: duration,
    sections,
    overallConfidence: hasChorus ? Math.max(weighted, 0.55) : Math.min(weighted, 0.4),
    summary,
    hasLyrics: true,
    lyricLines: cleaned,
    notes: hasChorus ? [] : ['歌词重复特征较弱，结果置信度偏低'],
  };
}

/* ------------------------------------------------------------------ */
/* LLM engine                                                          */
/* ------------------------------------------------------------------ */

const SYSTEM_PROMPT = `你是一位音乐结构分析专家，擅长根据带时间戳的歌词判断流行歌曲的段落结构。你只输出一个 JSON 对象，不输出 Markdown、解释或多余文字。

任务：把带时间戳的歌词逐行划分为段落。label 只能取以下四个值之一：
- "verse"：主歌，叙述性的主要段落
- "prechorus"：预副歌，通常紧邻副歌之前、篇幅较短、制造情绪铺垫
- "chorus"：副歌，全曲重复出现、记忆点最强、情绪最高的段落
- "bridge"：桥段，通常在中后段出现一次、与前后形成明显对比的段落

不要输出 intro、interlude、outro，它们会由程序根据歌词时间间隔自动生成。

规则：
1. 必须且只能覆盖第 0 行到第 N-1 行，每行恰好属于一个段落；startLine 与 endLine 都是包含式行号。
2. 段落按时间顺序排列，不重叠、不留空，endLine 后紧接下一段的 startLine+1。
3. 歌词相同或高度相似的段落若在歌中重复出现，应在每次出现的位置分别标注为 chorus；这也是识别副歌的最重要依据。
4. 预副歌和桥段不要硬造：若没有明显铺垫段或对比段，可以省略该标签。
5. confidence 为 0 到 1 的数字；reason 为不超过 30 个汉字的具体依据（如“四句歌词在第二、三次副歌原样重复”）。
6. 即使某些段落的 startLine 与上一段相邻，也请保持 section 的顺序直观。

只输出如下结构：
{"summary":"全曲结构的一句话总结（不超过 50 字）","overallConfidence":0.85,"sections":[{"startLine":0,"endLine":3,"label":"verse","confidence":0.82,"reason":"首段叙述性歌词"}]}`;

function resolveChatCompletionsUrl(baseUrl) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('未配置模型接口地址');
  if (/\/chat\/completions$/i.test(base)) return base;
  return base + '/chat/completions';
}

function mapLlmLabel(label) {
  const raw = String(label || '').trim().toLowerCase().replace(/[\s_-]/g, '');
  if (['verse', '主歌', 'a', 'a段'].includes(raw)) return 'verse';
  if (['prechorus', 'pre', '预副歌', '导歌', '副歌前', 'build'].includes(raw)) return 'prechorus';
  if (['chorus', '副歌', 'hook', 'refrain', 'b段'].includes(raw)) return 'chorus';
  if (['bridge', '桥段', '桥', 'middle8', 'c段', '后段'].includes(raw)) return 'bridge';
  return null;
}

function extractMessageContent(payload) {
  const choice = payload && payload.choices && payload.choices[0];
  if (!choice) return '';
  const content = choice.message ? choice.message.content : choice.text;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part && part.text ? part.text : ''))
      .join('');
  }
  return '';
}

function parseJsonFromModel(text) {
  let cleaned = String(text || '').trim();
  if (!cleaned) throw new Error('模型返回空内容');
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) cleaned = cleaned.slice(start, end + 1);
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    const err = new Error('模型返回内容不是合法 JSON');
    err.code = 'LLM_BAD_JSON';
    throw err;
  }
}

function sanitizeLlmOutput(parsed, lineCount) {
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sections)) {
    const err = new Error('模型 JSON 缺少 sections 数组');
    err.code = 'LLM_BAD_SHAPE';
    throw err;
  }
  const rawSections = [];
  for (const item of parsed.sections) {
    if (!item || typeof item !== 'object') continue;
    const label = mapLlmLabel(item.label);
    if (!label) continue;
    let start = Number(item.startLine !== undefined ? item.startLine : item.start);
    let end = Number(item.endLine !== undefined ? item.endLine : item.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    start = clamp(Math.round(start), 0, lineCount - 1);
    end = clamp(Math.round(end), 0, lineCount - 1);
    if (end < start) [start, end] = [end, start];
    rawSections.push({
      startLine: start,
      endLine: end,
      label,
      confidence: clamp(Number(item.confidence) || 0.78, 0.35, 0.98),
      reason: String(item.reason || '大模型结合歌词语义与重复结构判断').slice(0, 80),
    });
  }
  if (!rawSections.length) {
    const err = new Error('模型没有返回有效段落');
    err.code = 'LLM_NO_SECTIONS';
    throw err;
  }
  rawSections.sort((a, b) => a.startLine - b.startLine);

  const labels = new Array(lineCount).fill(null);
  const meta = new Array(lineCount).fill(null);
  for (const section of rawSections) {
    for (let i = section.startLine; i <= section.endLine; i++) {
      if (!labels[i]) {
        labels[i] = section.label;
        meta[i] = section;
      }
    }
  }
  const covered = labels.filter(Boolean).length;
  if (covered / lineCount < 0.7) {
    const err = new Error('模型段落覆盖的歌词行不足');
    err.code = 'LLM_LOW_COVERAGE';
    throw err;
  }
  let lastLabel = labels.find(Boolean) || 'verse';
  for (let i = 0; i < lineCount; i++) {
    if (!labels[i]) {
      labels[i] = lastLabel;
      meta[i] = {
        label: lastLabel,
        confidence: 0.55,
        reason: '模型未覆盖该行，已按相邻段落补全',
      };
    }
    lastLabel = labels[i];
  }

  const blocks = [];
  let current = null;
  for (let i = 0; i < lineCount; i++) {
    if (current && current.label === labels[i] && current.endLine === i - 1) {
      current.endLine = i;
    } else {
      const m = meta[i];
      current = {
        startLine: i,
        endLine: i,
        label: labels[i],
        confidence: m ? m.confidence : 0.75,
        reason: m ? m.reason : '大模型判断',
      };
      blocks.push(current);
    }
  }
  return {
    blocks,
    summary: String(parsed.summary || '').trim().slice(0, 120),
    overallConfidence: clamp(Number(parsed.overallConfidence) || 0.8, 0.35, 0.98),
  };
}

function buildUserPrompt({ track, lines, durationMs }) {
  const header = [
    `歌曲：${track.title || '未知歌曲'}${track.artist ? ' - ' + track.artist : ''}`,
    `总时长：${formatClock(durationMs)}`,
    `歌词行数：${lines.length}（行号 0 到 ${lines.length - 1}）`,
    '',
    '带时间戳歌词：',
  ].join('\n');
  const body = lines
    .map((line, i) => `[${i}] ${formatClock(line.timeMs)} ${line.text}${line.tr ? `（译：${line.tr}）` : ''}`)
    .join('\n');
  return `${header}\n${body}\n\n请按要求输出 JSON。`;
}

async function callChatCompletion({ ai, messages, maxTokens = 1800, timeoutMs = 45000 }) {
  const apiKey = String(ai.apiKey || '').trim();
  if (!apiKey) {
    const err = new Error('未配置 API Key');
    err.code = 'LLM_NO_KEY';
    throw err;
  }
  const url = resolveChatCompletionsUrl(ai.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: ai.model || 'deepseek-chat',
        messages,
        temperature: 0.15,
        max_tokens: maxTokens,
        stream: false,
      }),
      signal: controller.signal,
    });
    const rawText = await res.text();
    let payload = null;
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = null;
    }
    if (!res.ok) {
      const apiMsg =
        payload && payload.error
          ? String(payload.error.message || payload.error.code || payload.error)
          : rawText.slice(0, 160);
      const err = new Error(`HTTP ${res.status}${apiMsg ? ': ' + apiMsg : ''}`);
      err.status = res.status;
      throw err;
    }
    if (!payload) throw new Error('模型接口返回了非 JSON 响应');
    return { payload, rawText };
  } finally {
    clearTimeout(timer);
  }
}

async function segmentWithLLM({ track, rawLines, durationMs, ai, cleanedLines }) {
  const lines = cleanedLines || cleanLyricLines(rawLines, track);
  const duration = resolveDuration(track, null, lines);
  if (lines.length < 2) throw new Error('歌词行数过少，无法使用大模型分段');

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: buildUserPrompt({ track, lines, durationMs: duration }) },
  ];
  const { payload } = await callChatCompletion({ ai, messages, maxTokens: 1800, timeoutMs: 45000 });
  const parsed = parseJsonFromModel(extractMessageContent(payload));
  const validated = sanitizeLlmOutput(parsed, lines.length);
  const lineSpanMs = estimateLineSpan(lines);
  const sections = assembleTimeline({
    durationMs: duration,
    lines,
    blocks: validated.blocks,
    lineSpanMs,
  });
  const weighted = weightedConfidence(sections);
  const blended = Math.round(clamp(validated.overallConfidence * 0.55 + weighted * 0.45, 0.3, 0.98) * 100) / 100;
  const chorusCount = sections.filter((s) => s.label === 'chorus').length;
  const summary =
    validated.summary ||
    `全曲 ${sections.length} 个段落，副歌出现 ${chorusCount} 次 · 大模型语义分段 + 时间轴对齐。`;
  return {
    engine: 'llm',
    engineLabel: 'AI 大模型',
    durationMs: duration,
    sections,
    overallConfidence: blended,
    summary,
    hasLyrics: true,
    lyricLines: lines,
    notes: [],
  };
}

function friendlyLlmError(error) {
  const msg = String((error && error.message) || error || '未知错误');
  if (error && error.name === 'AbortError') return '请求超时，已回退本地引擎';
  if (/LLM_NO_KEY/.test(error && error.code ? error.code : '')) return '未配置 API Key，已使用本地引擎';
  if (/401|403/.test(msg)) return 'API Key 无效或无权限，已回退本地引擎';
  if (/404/.test(msg)) return '模型或接口地址不存在（404），已回退本地引擎';
  if (/429/.test(msg)) return '模型接口限流（429），已回退本地引擎';
  if (/LLM_BAD_JSON|LLM_BAD_SHAPE|LLM_NO_SECTIONS|LLM_LOW_COVERAGE/.test((error && error.code) || '') || /JSON|段落/.test(msg)) {
    return `模型返回结构不符合要求（${msg}），已回退本地引擎`;
  }
  return `大模型分段失败（${msg.slice(0, 100)}），已回退本地引擎`;
}

async function testLLMConnection(ai) {
  const started = Date.now();
  const { payload } = await callChatCompletion({
    ai,
    messages: [{ role: 'user', content: '请只回复两个字符：OK' }],
    maxTokens: 8,
    timeoutMs: 20000,
  });
  const reply = extractMessageContent(payload).trim().slice(0, 40);
  return { ok: true, latencyMs: Date.now() - started, reply: reply || 'OK' };
}

/* ------------------------------------------------------------------ */
/* SegmentService: orchestrates NetEase resolution + LLM/local + cache  */
/* ------------------------------------------------------------------ */

class SegmentService {
  constructor({ settingsStore, netease, cacheDir }) {
    this.settingsStore = settingsStore;
    this.netease = netease;
    this.cacheDir = cacheDir;
    this.cacheFile = cacheDir ? path.join(cacheDir, 'segments.json') : null;
    this.cache = new Map();
    this._loadCache();
  }

  _loadCache() {
    if (!this.cacheFile) return;
    try {
      if (!fs.existsSync(this.cacheFile)) return;
      const disk = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8'));
      // Version 2 invalidates pre-fix entries that cached empty-lyrics coarse splits.
      if (disk && disk.version === 2 && disk.entries && typeof disk.entries === 'object') {
        for (const [key, entry] of Object.entries(disk.entries)) {
          if (entry && Array.isArray(entry.sections) && entry.sections.length) this.cache.set(key, entry);
        }
      }
    } catch {
      this.cache = new Map();
    }
  }

  _saveCache() {
    if (!this.cacheFile) return;
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      while (this.cache.size > 80) {
        const first = this.cache.keys().next().value;
        this.cache.delete(first);
      }
      const entries = {};
      for (const [key, value] of this.cache.entries()) entries[key] = value;
      const tmp = this.cacheFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ version: 2, entries }), 'utf8');
      fs.renameSync(tmp, this.cacheFile);
    } catch {
      // Cache persistence must never break analysis.
    }
  }

  async analyze(track, options = {}) {
    const force = Boolean(options.force);
    const settings = this.settingsStore.get();
    const trackKey = track.trackKey || hashText(`${track.title}|${track.artist}|${track.album || ''}`).slice(0, 16);
    const bindKey = track.bindKey || `${track.title || ''}::${track.artist || ''}`;
    const bindingId = this.settingsStore.getBinding(bindKey);

    let resolved;
    try {
      resolved = await this.netease.resolveWithCover(track, bindingId);
    } catch (error) {
      resolved = {
        matched: false,
        status: 'error',
        matchedBy: bindingId ? 'manual' : 'auto',
        score: 0,
        song: null,
        lyrics: [],
        error: `网易云歌词获取失败：${String(error && error.message ? error.message : error).slice(0, 120)}`,
      };
    }

    const rawLines = resolved.matched ? resolved.lyrics || [] : [];
    const cleaned = cleanLyricLines(rawLines, track);
    const durationMs = resolveDuration(track, resolved.song, cleaned);

    const ai = settings.ai || {};
    const useLLM = Boolean(ai.enabled && ai.apiKey && cleaned.length >= 2 && !options.localOnly);
    const engineMode = useLLM ? `llm:${ai.baseUrl}:${ai.model}` : 'local';
    const lyricSig = cleaned.length
      ? `${cleaned.length}:${cleaned[cleaned.length - 1].timeMs}:${hashText(cleaned.map((l) => l.text).join('|')).slice(0, 10)}`
      : 'none';
    const cacheKey = hashText(
      [trackKey, bindingId || 'auto', resolved.song ? resolved.song.id : 'none', durationMs, lyricSig, engineMode].join('|'),
    );

    let base = null;
    let warning = null;
    let fromCache = false;

    if (!force && this.cache.has(cacheKey)) {
      base = this.cache.get(cacheKey);
      fromCache = true;
    } else if (useLLM) {
      try {
        const result = await segmentWithLLM({ track, cleanedLines: cleaned, durationMs, ai });
        base = this._compactForCache(result);
      } catch (error) {
        warning = friendlyLlmError(error);
        const result = segmentLocal({ track, rawLines: cleaned, durationMs });
        base = { ...this._compactForCache(result), engine: 'local' };
      }
    } else {
      const result = segmentLocal({ track, rawLines: cleaned, durationMs });
      base = this._compactForCache(result);
    }

    // Persist only complete, successful results. A matched song with no lyrics is
    // likely a transient lyric-fetch hiccup, so keep it out of the cache to allow retry.
    const cacheable = !warning && !(resolved.matched && cleaned.length === 0);
    if (cacheable) {
      this.cache.set(cacheKey, base);
      this._saveCache();
    }

    const song = resolved.song
      ? {
          id: String(resolved.song.id),
          title: resolved.song.title,
          artist: resolved.song.artist,
          album: resolved.song.album || '',
          durationMs: Number(resolved.song.durationMs || 0),
          coverUrl: resolved.song.coverUrl || '',
          coverDataUrl: resolved.song.coverDataUrl || null,
        }
      : null;

    const warnings = [];
    if (warning) warnings.push(warning);
    if (resolved.status === 'error' && resolved.error) warnings.push(resolved.error);
    if (base.notes && base.notes.length) warnings.push(...base.notes);
    if (!resolved.matched && resolved.status === 'unmatched' && cleaned.length === 0) {
      warnings.push('未匹配到网易云歌词，已按曲长与常见曲式低置信度粗分');
    }

    return {
      trackKey,
      engine: base.engine,
      engineLabel: base.engineLabel,
      durationMs: base.durationMs,
      sections: base.sections,
      overallConfidence: base.overallConfidence,
      summary: base.summary,
      hasLyrics: Boolean(base.hasLyrics && cleaned.length),
      lyrics: cleaned,
      notes: base.notes || [],
      warnings,
      analyzedAt: Date.now(),
      cached: fromCache,
      netease: {
        matched: Boolean(resolved.matched),
        status: resolved.status || (resolved.matched ? 'matched' : 'unmatched'),
        matchedBy: resolved.matchedBy || (bindingId ? 'manual' : 'auto'),
        score: resolved.score || 0,
        binding: bindingId ? 'manual' : 'auto',
        error: resolved.error || null,
        song,
      },
    };
  }

  _compactForCache(result) {
    return {
      engine: result.engine,
      engineLabel: result.engineLabel,
      durationMs: result.durationMs,
      sections: result.sections,
      overallConfidence: result.overallConfidence,
      summary: result.summary,
      hasLyrics: result.hasLyrics,
      notes: result.notes || [],
      analyzedAt: Date.now(),
    };
  }

  async searchBinding(query) {
    return this.netease.searchForBinding(query);
  }

  async bindAndAnalyze(track, songId) {
    const cleanId = songId ? String(songId).replace(/\D/g, '') : '';
    const bindKey = track.bindKey || `${track.title || ''}::${track.artist || ''}`;
    this.settingsStore.setBinding(bindKey, cleanId || null);
    const result = await this.analyze(track, { force: true });
    return { result, settings: this.settingsStore.getForRenderer() };
  }

  async testAI(draftConfig) {
    const stored = this.settingsStore.get().ai || {};
    const ai = {
      baseUrl: (draftConfig && draftConfig.baseUrl) || stored.baseUrl,
      model: (draftConfig && draftConfig.model) || stored.model,
      apiKey: (draftConfig && draftConfig.apiKey) || stored.apiKey || '',
    };
    if (!ai.apiKey) return { ok: false, error: '请先填写 API Key' };
    try {
      const info = await testLLMConnection(ai);
      return { ...info, model: ai.model };
    } catch (error) {
      return { ok: false, error: friendlyLlmError(error).replace('，已回退本地引擎', '') };
    }
  }
}

module.exports = {
  SegmentService,
  LABELS,
  LYRICAL_LABELS,
  cleanLyricLines,
  segmentLocal,
  assembleTimeline,
  estimateLineSpan,
  resolveDuration,
  summarizeSections: weightedConfidence,
  segmentWithLLM,
  sanitizeLlmOutput,
  parseJsonFromModel,
  mapLlmLabel,
  testLLMConnection,
  friendlyLlmError,
  resolveChatCompletionsUrl,
};
