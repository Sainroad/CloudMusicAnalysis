const fs = require('fs');
const path = require('path');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const BING_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

const VERSION_RE =
  /(live|现场|演唱会|伴奏|纯音乐|钢琴|吉他|翻唱|cover|remix|dj|mix|原唱|完整版|女声|男声|加速|降调|片段|铃声|demo|acoustic|instrumental|inst\b|版)/i;

function stripPunctuation(text) {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[·•・,，.。!！?？'’"“”`~～\-—_/\\|:：;；()（）\[\]【】{}<>《》+&、]/g, '');
}

function baseTitle(title) {
  let t = String(title || '').normalize('NFKC');
  t = t.replace(/[（(\[【][^）)\]】]*[）)\]】]/g, ' ');
  t = t.replace(/\s+-\s+.*$/, ' ');
  return t.trim() || String(title || '').trim();
}

const SPLIT_ARTIST_RE = /\s*(?:\/|,|，|、|&|;|；|\bfeat\.?\b|\bft\.?\b|\bx\b|\bwith\b)\s*/i;

function splitArtists(artist) {
  return String(artist || '')
    .split(SPLIT_ARTIST_RE)
    .map((part) => part.trim())
    .filter(Boolean);
}

function bigramDice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const map = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const gram = a.slice(i, i + 2);
    map.set(gram, (map.get(gram) || 0) + 1);
  }
  let hit = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const gram = b.slice(i, i + 2);
    const count = map.get(gram) || 0;
    if (count > 0) {
      hit += 1;
      map.set(gram, count - 1);
    }
  }
  return (2 * hit) / (a.length - 1 + b.length - 1);
}

function textSim(a, b) {
  const x = stripPunctuation(a);
  const y = stripPunctuation(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  let score = bigramDice(x, y);
  if (x.includes(y) || y.includes(x)) {
    const minLen = Math.min(x.length, y.length);
    const maxLen = Math.max(x.length, y.length);
    score = Math.max(score, 0.8 + 0.2 * (minLen / maxLen));
  }
  return score;
}

function artistSim(trackArtist, candidateArtists) {
  const trackParts = splitArtists(trackArtist).map(stripPunctuation).filter(Boolean);
  const candParts = splitArtists(candidateArtists).map(stripPunctuation).filter(Boolean);
  if (!trackParts.length || !candParts.length) return 0.5;

  let best = 0;
  for (const t of trackParts) {
    for (const c of candParts) {
      if (t === c) return 1;
      const sim = textSim(t, c);
      if (sim > best) best = sim;
    }
  }
  if (best > 0) return Math.min(1, best + 0.04);
  return textSim(trackArtist, candidateArtists);
}

function normalizeCandidate(raw) {
  if (!raw || !raw.id) return null;
  const artistsRaw = raw.ar || raw.artists || [];
  const albumRaw = raw.al || raw.album || {};
  const artists = Array.isArray(artistsRaw)
    ? artistsRaw.map((a) => (typeof a === 'string' ? a : a.name)).filter(Boolean).join(' / ')
    : String(artistsRaw || '');
  return {
    id: Number(raw.id),
    title: String(raw.name || raw.title || '').trim(),
    artist: artists,
    album: String(albumRaw.name || '').trim(),
    durationMs: Number(raw.dt || raw.duration || 0),
    coverUrl: String(albumRaw.picUrl || '').replace(/^http:/, 'https:'),
  };
}

function scoreCandidate(track, candidate) {
  if (!candidate) return { score: 0, titleSim: 0, artistSim: 0, durationSim: 0 };
  const titleRaw = textSim(track.title || '', candidate.title || '');
  const titleBase = textSim(baseTitle(track.title), baseTitle(candidate.title));
  const titleSim = Math.max(titleRaw, titleBase);
  const aSim = artistSim(track.artist || '', candidate.artist || '');

  const tDur = Number(track.durationMs || 0);
  const cDur = Number(candidate.durationMs || 0);
  let durationSim = 1;
  let durationWeight = 0;
  if (tDur > 30000 && cDur > 30000) {
    durationSim = Math.max(0, 1 - Math.abs(tDur - cDur) / 45000);
    durationWeight = 0.12;
  }

  const trackHasVersion = VERSION_RE.test(track.title || '');
  const candHasVersion = VERSION_RE.test(candidate.title || '');
  let penalty = 0;
  if (!trackHasVersion && candHasVersion) penalty = 0.22;
  else if (trackHasVersion && !candHasVersion) penalty = 0.07;

  const artistWeight = 0.34 - durationWeight;
  let score = titleSim * 0.66 + aSim * artistWeight + durationSim * durationWeight - penalty;

  if (titleBase >= 0.85 && aSim < 0.25) score = Math.min(score, 0.55);
  return {
    score: Math.max(0, Math.min(1, score)),
    titleSim,
    artistSim: aSim,
    durationSim,
  };
}

function parseLrcText(text) {
  const out = [];
  const lines = String(text || '').split(/\r?\n/);
  for (const raw of lines) {
    const times = [];
    const re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
    let lastIndex = 0;
    let match;
    while ((match = re.exec(raw))) {
      if (match.index !== lastIndex) break;
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const frac = match[3] ? Number(match[3].padEnd(3, '0')) : 0;
      times.push(min * 60000 + sec * 1000 + frac);
      lastIndex = re.lastIndex;
    }
    const content = raw.slice(lastIndex).trim();
    if (!times.length || !content) continue;
    for (const timeMs of times) out.push({ timeMs, text: content });
  }
  out.sort((a, b) => a.timeMs - b.timeMs);
  return out;
}

function mergeTranslation(lines, translationText) {
  const translations = parseLrcText(translationText);
  if (!translations.length) return lines;
  const trMap = new Map();
  for (const line of translations) trMap.set(line.timeMs, line.text);
  return lines.map((line) => {
    let bestText = '';
    let bestDelta = 160;
    for (const [time, text] of trMap.entries()) {
      const delta = Math.abs(time - line.timeMs);
      if (delta <= bestDelta) {
        bestDelta = delta;
        bestText = text;
      }
    }
    if (bestText && stripPunctuation(bestText) !== stripPunctuation(line.text)) {
      return { ...line, tr: bestText };
    }
    return line;
  });
}

function dedupeLyricLines(lines) {
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    const key = `${line.timeMs}|${line.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

function extractSongId(input) {
  const raw = String(input || '').trim();
  if (/^\d{5,12}$/.test(raw)) return raw;
  const match = raw.match(/[?&#]id=(\d{5,12})/) || raw.match(/\/song\/(\d{5,12})/);
  return match ? match[1] : null;
}

class NetEaseService {
  constructor(options = {}) {
    this.cacheDir = options.cacheDir || null;
    this.memoDetail = new Map();
    this.memoLyric = new Map();
    this.memoCover = new Map();
    this.memoSearch = new Map();
    this.memoResolve = new Map();
    if (this.cacheDir) {
      try {
        fs.mkdirSync(path.join(this.cacheDir, 'covers'), { recursive: true });
      } catch {
        // Cache directory creation is best-effort.
      }
    }
  }

  async _fetch(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 8000);
    try {
      return await fetch(url, {
        method: options.method || 'GET',
        headers: { 'User-Agent': UA, Referer: 'https://music.163.com/', Accept: '*/*', ...(options.headers || {}) },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  async _fetchJson(url, options = {}) {
    const res = await this._fetch(url, options);
    if (!res.ok) throw new Error(`NetEase HTTP ${res.status}`);
    const json = await res.json();
    if (json && typeof json.code === 'number' && json.code !== 200) {
      throw new Error(`NetEase API code ${json.code}`);
    }
    return json;
  }

  async _searchApi(query, limit = 10) {
    const key = `${query.toLowerCase()}|${limit}`;
    if (this.memoSearch.has(key)) return this.memoSearch.get(key);
    const url =
      'https://music.163.com/api/cloudsearch/pc?s=' +
      encodeURIComponent(query) +
      `&type=1&limit=${limit}&offset=0&total=true`;
    let songs = [];
    try {
      const json = await this._fetchJson(url, { timeoutMs: 8000 });
      songs = (json && json.result && (json.result.songs || json.result.list)) || [];
    } catch {
      const fallback =
        'https://music.163.com/api/search/get/web?csrf_token=&s=' +
        encodeURIComponent(query) +
        `&type=1&offset=0&total=true&limit=${limit}`;
      const json = await this._fetchJson(fallback, { timeoutMs: 8000 });
      songs = (json && json.result && (json.result.songs || json.result.list)) || [];
    }
    const list = songs.map(normalizeCandidate).filter((c) => c && c.title);
    this.memoSearch.set(key, list);
    if (this.memoSearch.size > 124) {
      const first = this.memoSearch.keys().next().value;
      this.memoSearch.delete(first);
    }
    return list;
  }

  async getDetail(songId) {
    const id = String(songId || '').replace(/\D/g, '');
    if (!id) return null;
    if (this.memoDetail.has(id)) return this.memoDetail.get(id);
    const url = `https://music.163.com/api/song/detail/?id=${id}&ids=%5B${id}%5D`;
    const json = await this._fetchJson(url, { timeoutMs: 8000 });
    const raw = json && Array.isArray(json.songs) ? json.songs[0] : null;
    if (!raw) return null;
    const normalized = normalizeCandidate(raw);
    if (!normalized) return null;
    const song = {
      id: String(normalized.id),
      title: normalized.title,
      artist: normalized.artist,
      album: normalized.album,
      durationMs: normalized.durationMs,
      coverUrl: normalized.coverUrl.replace(/^http:/, 'https:'),
    };
    this.memoDetail.set(id, song);
    return song;
  }

  async _fetchLyricResult(id) {
    const stamp = Date.now();
    const urls = [
      `https://music.163.com/api/song/lyric?id=${id}&lv=-1&kv=-1&tv=-1&_=${stamp}`,
      `https://music.163.com/api/song/lyric/v1?id=${id}&cp=false&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0&_=${stamp + 1}`,
    ];
    let lastError = null;
    for (const url of urls) {
      try {
        const json = await this._fetchJson(url, { timeoutMs: 8000 });
        const rawLrc = (json && json.lrc && json.lrc.lyric) || '';
        const rawTr = (json && json.tlyric && json.tlyric.lyric) || '';
        let lines = [];
        if (rawLrc.trim()) {
          lines = mergeTranslation(parseLrcText(rawLrc), rawTr);
        } else if (rawTr.trim()) {
          // Some tracks only expose timed lines in tlyric.
          lines = parseLrcText(rawTr);
        }
        lines = dedupeLyricLines(lines);
        if (lines.length) return { lines, rawLines: lines.length, hasTranslation: lines.some((l) => l.tr) };
      } catch (error) {
        lastError = error;
      }
    }
    return {
      lines: [],
      rawLines: 0,
      hasTranslation: false,
      error: lastError ? String(lastError.message || lastError) : null,
    };
  }

  async getLyrics(songId) {
    const id = String(songId || '').replace(/\D/g, '');
    if (!id) return { lines: [], rawLines: 0, hasTranslation: false };
    if (this.memoLyric.has(id)) return this.memoLyric.get(id);
    const result = await this._fetchLyricResult(id);
    // Never memoize an empty payload: NetEase occasionally returns an empty body,
    // and the next call (auto retry / manual re-analyze) should be able to recover.
    if (!result.lines.length) return result;
    const clean = { lines: result.lines, rawLines: result.rawLines, hasTranslation: result.hasTranslation };
    this.memoLyric.set(id, clean);
    return clean;
  }

  async _getBingIds(title, artist) {
    const cleanTitle = baseTitle(title);
    const query = `site:music.163.com/song ${cleanTitle} ${artist || ''}`.trim();
    const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-CN&count=10`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': BING_UA,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
        },
        signal: controller.signal,
      });
      if (!res.ok) return [];
      const html = await res.text();
      const ids = [];
      const re = /music\.163\.com(?:\/#)?\/song\?id=(\d{5,12})/g;
      let m;
      while ((m = re.exec(html))) {
        if (!ids.includes(m[1])) ids.push(m[1]);
        if (ids.length >= 6) break;
      }
      return ids;
    } catch {
      return [];
    } finally {
      clearTimeout(timeout);
    }
  }

  async _bingCandidates(track, max = 4) {
    const ids = await this._getBingIds(track.title, track.artist);
    if (!ids.length) return [];
    const results = await Promise.allSettled(ids.slice(0, max).map((id) => this.getDetail(id)));
    const out = [];
    for (const item of results) {
      if (item.status === 'fulfilled' && item.value) out.push(item.value);
    }
    return out;
  }

  async getCoverDataUrl(coverUrl) {
    if (!coverUrl) return null;
    const normalized = coverUrl.replace(/^http:/, 'https:');
    if (this.memoCover.has(normalized)) return this.memoCover.get(normalized);
    let dataUrl = null;
    const diskFile = this.cacheDir
      ? path.join(this.cacheDir, 'covers', `${Buffer.from(normalized).toString('hex').slice(-48)}.txt`)
      : null;
    if (diskFile && fs.existsSync(diskFile)) {
      try {
        const cached = fs.readFileSync(diskFile, 'utf8');
        if (cached.startsWith('data:image/')) dataUrl = cached;
      } catch {
        // Ignore cache read errors.
      }
    }
    if (!dataUrl) {
      try {
        const url = normalized + (normalized.includes('?') ? '&' : '?') + 'param=400y400';
        const res = await this._fetch(url, { timeoutMs: 7000, headers: { Accept: 'image/*' } });
        if (res.ok) {
          const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
          if (type.startsWith('image/')) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > 0 && buf.length <= 4 * 1024 * 1024) {
              dataUrl = `data:${type};base64,${buf.toString('base64')}`;
              if (diskFile) {
                try {
                  fs.writeFileSync(diskFile, dataUrl, 'utf8');
                } catch {
                  // Ignore cache write errors.
                }
              }
            }
          }
        }
      } catch {
        dataUrl = null;
      }
    }
    this.memoCover.set(normalized, dataUrl);
    return dataUrl;
  }

  /** Manual search used by the match picker. Merges NetEase public search with Bing site lookup. */
  async searchForBinding(query) {
    const q = String(query || '').trim();
    if (!q) return [];
    const directId = extractSongId(q);
    if (directId) {
      const song = await this.getDetail(directId);
      return song ? [{ ...song, sourceLabel: '指定歌曲' }] : [];
    }

    const [apiList, bingList] = await Promise.all([
      this._searchApi(q, 10).catch(() => []),
      this._bingCandidates({ title: q, artist: '' }, 3).catch(() => []),
    ]);

    const tokens = q.split(/\s+/).map(stripPunctuation).filter(Boolean);
    const isRelevant = (song) => {
      if (!tokens.length) return true;
      const hay = stripPunctuation(`${song.title || ''} ${song.artist || ''} ${song.album || ''}`);
      const title = stripPunctuation(song.title || '');
      return tokens.some((token) => hay.includes(token) || (title.length >= 2 && token.includes(title)));
    };

    const seen = new Set();
    const merged = [];
    const push = (song, sourceLabel) => {
      if (!song || !song.id || seen.has(String(song.id))) return;
      seen.add(String(song.id));
      merged.push({ ...song, sourceLabel });
    };
    for (const s of bingList) push(s, '全网索引');
    for (const s of apiList) if (isRelevant(s)) push(s, '网易云搜索');
    return merged.slice(0, 12);
  }

  async resolveTrack(track, bindingSongId = null) {
    const hintId = String(track.neteaseSongId || '').replace(/\D/g, '');
    const memoKey = `${track.trackKey || track.title}|${bindingSongId || 'auto'}|${hintId || 'search'}`;
    if (this.memoResolve.has(memoKey)) {
      const cached = this.memoResolve.get(memoKey);
      // A matched result without lyrics may be a transient fetch failure; retry it.
      if (!cached || !cached.matched || (cached.lyrics && cached.lyrics.length)) return cached;
    }

    const finalize = async (song, matchedBy, score) => {
      const lyric = await this.getLyrics(song.id);
      const result = {
        matched: true,
        status: 'matched',
        matchedBy,
        score: Math.round(score * 100) / 100,
        song: {
          id: String(song.id),
          title: song.title,
          artist: song.artist,
          album: song.album || '',
          durationMs: Number(song.durationMs || 0),
          coverUrl: song.coverUrl || '',
        },
        lyrics: lyric.lines,
        hasTranslation: lyric.hasTranslation,
      };
      if (lyric.lines.length) this.memoResolve.set(memoKey, result);
      return result;
    };

    if (bindingSongId) {
      const song = await this.getDetail(bindingSongId);
      if (!song) {
        return { matched: false, status: 'unmatched', matchedBy: 'manual', score: 0, song: null, lyrics: [] };
      }
      return finalize(song, 'manual', 1);
    }

    // A song id read from NetEase's local play queue is the most reliable hint.
    if (hintId) {
      try {
        const song = await this.getDetail(hintId);
        if (song) {
          const scored = scoreCandidate(track, song);
          if (scored.score >= 0.35) {
            return finalize(song, 'local-queue', Math.max(0.85, scored.score));
          }
        }
      } catch {
        // Fall through to search.
      }
    }

    const queries = [];
    const rawQuery = `${track.title || ''} ${track.artist || ''}`.trim();
    const baseQuery = `${baseTitle(track.title)} ${track.artist || ''}`.trim();
    if (rawQuery) queries.push(rawQuery);
    if (baseQuery && baseQuery !== rawQuery) queries.push(baseQuery);

    let best = null;
    for (const query of queries) {
      const candidates = await this._searchApi(query, 10);
      for (const cand of candidates) {
        const scored = scoreCandidate(track, cand);
        if (!best || scored.score > best.score) best = { candidate: cand, ...scored };
      }
      if (best && best.score >= 0.72) break;
    }

    if (best && best.score >= 0.66) {
      const song = (await this.getDetail(best.candidate.id)) || best.candidate;
      return finalize(song, 'search', best.score);
    }

    // Public NetEase search hides some licensed catalogues (e.g. Jay Chou originals).
    // Fall back to a site-scoped web index and verify the returned song ID against metadata.
    const bingCandidates = await this._bingCandidates(track, 4).catch(() => []);
    let bingBest = null;
    for (const cand of bingCandidates) {
      const scored = scoreCandidate(track, cand);
      if (!bingBest || scored.score > bingBest.score) bingBest = { candidate: cand, ...scored };
    }
    if (bingBest && bingBest.score >= 0.64) {
      return finalize(bingBest.candidate, 'web-index', bingBest.score);
    }

    const unmatched = {
      matched: false,
      status: 'unmatched',
      matchedBy: 'auto',
      score: best ? Math.round(best.score * 100) / 100 : 0,
      song: null,
      lyrics: [],
    };
    this.memoResolve.set(memoKey, unmatched);
    return unmatched;
  }

  async resolveWithCover(track, bindingSongId = null) {
    const result = await this.resolveTrack(track, bindingSongId);
    if (result.matched && result.song && result.song.coverUrl) {
      result.song.coverDataUrl = await this.getCoverDataUrl(result.song.coverUrl);
    }
    return result;
  }
}

module.exports = {
  NetEaseService,
  normalizeCandidate,
  scoreCandidate,
  parseLrcText,
  mergeTranslation,
  extractSongId,
  baseTitle,
  textSim,
  artistSim,
  stripPunctuation,
};
