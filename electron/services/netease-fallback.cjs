const fs = require('fs');
const path = require('path');
const { NetEaseElog } = require('./netease-elog.cjs');

function norm(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Enriches the synthetic "window" session produced by smtc.ps1 when NetEase
 * does not publish an SMTC session. Reads NetEase's local play queue for the
 * song id / duration / album and its `cloudmusic.elog` playback log for the
 * exact position, seek events and play/pause state. A soft playback clock is
 * kept as a fallback for clients that do not write the expected log events.
 */
class NetEaseFallback {
  constructor(options = {}) {
    this.localAppData = options.localAppData || process.env.LOCALAPPDATA || '';
    this.state = null;
    this.lastKey = null;
    this.queueCache = { mtimeMs: -1, size: -1, entries: null };
    this.elog =
      options.elog === null
        ? null
        : options.elog ||
          new NetEaseElog({
            localAppData: this.localAppData,
            pollMs: options.elogPollMs || 220,
          });
  }

  start() {
    if (this.elog) this.elog.start();
  }

  stop() {
    if (this.elog) this.elog.stop();
  }

  reset() {
    this.state = null;
    this.lastKey = null;
  }

  _queueFile() {
    return path.join(this.localAppData, 'NetEase', 'CloudMusic', 'webdata', 'file', 'playingList');
  }

  _queueEntries() {
    const file = this._queueFile();
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      return null;
    }
    const cache = this.queueCache;
    if (cache.entries && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.entries;

    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
    const list = Array.isArray(data && data.list) ? data.list : [];
    const entries = [];
    for (const item of list) {
      const tr = item && item.track;
      if (!tr || !tr.name) continue;
      const title = String(tr.name);
      const artist = (tr.artists || []).map((a) => a.name).filter(Boolean).join(' / ');
      entries.push({
        id: String(tr.id || '').replace(/\D/g, ''),
        title,
        artist,
        album: (tr.album && tr.album.name) || '',
        durationMs: Math.max(0, Math.round(Number(tr.duration) || 0)),
        tNorm: norm(title),
        aNorm: norm(artist),
      });
    }
    this.queueCache = { mtimeMs: stat.mtimeMs, size: stat.size, entries };
    return entries;
  }

  _lookupQueue(title, artist) {
    const wantTitle = norm(title);
    const wantArtist = norm(artist);
    if (!wantTitle) return null;
    const entries = this._queueEntries();
    if (!entries) return null;
    let best = null;
    for (const entry of entries) {
      const tNorm = entry.tNorm;
      const aNorm = entry.aNorm;
      if (!tNorm) continue;
      let score = 0;
      if (tNorm === wantTitle) score += 3;
      else if (tNorm.includes(wantTitle) || wantTitle.includes(tNorm)) score += 1.2;
      if (wantArtist && aNorm) {
        if (aNorm === wantArtist) score += 2;
        else if (aNorm.includes(wantArtist) || wantArtist.includes(aNorm)) score += 1.2;
        else if (aNorm.split(/[\/、,&]+/).some((name) => name.trim().length >= 2 && wantArtist.includes(name.trim()))) score += 1;
      }
      if (score >= 3 && (!best || score > best.score)) {
        best = {
          score,
          meta: {
            id: entry.id,
            title: entry.title,
            artist: entry.artist,
            album: entry.album,
            durationMs: entry.durationMs,
          },
        };
        if (score >= 5) break;
      }
    }
    return best ? best.meta : null;
  }

  _lookupQueueById(songId) {
    const want = String(songId || '').replace(/\D/g, '');
    if (!want) return null;
    const entries = this._queueEntries();
    if (!entries) return null;
    for (const entry of entries) {
      if (entry.id !== want) continue;
      return {
        id: entry.id,
        title: entry.title,
        artist: entry.artist,
        album: entry.album,
        durationMs: entry.durationMs,
      };
    }
    return null;
  }

  _estimateOffset(songId, durationMs, now, isFirst) {
    if (!songId) return 0;
    try {
      const dir = path.join(this.localAppData, 'NetEase', 'CloudMusic', 'Cache', 'Cache');
      const files = fs.readdirSync(dir).filter((name) => name.startsWith(`${songId}-`) && name.endsWith('.idx'));
      let newest = 0;
      for (const name of files) {
        try {
          const stat = fs.statSync(path.join(dir, name));
          if (stat.mtimeMs > newest) newest = stat.mtimeMs;
        } catch {
          // Ignore a single unreadable cache entry.
        }
      }
      if (!newest) return 0;
      const age = now - newest;
      if (age < 0) return 0;
      if (isFirst) {
        // App was launched mid-song: the cache index timestamp approximates when playback began.
        if (durationMs > 0 && age < Math.min(durationMs, 15 * 60 * 1000)) return age;
        return 0;
      }
      // Track changed while running: only trust a cache file written just now.
      return age <= 4000 ? age : 0;
    } catch {
      return 0;
    }
  }

  enrich(session, timestamp) {
    if (!session || session.via !== 'window') {
      this.state = null;
      return session;
    }
    const now = Number(timestamp) || Date.now();
    const playing = session.status === 'playing';
    const key = `${norm(session.title)}::${norm(session.artist)}`;

    if (!this.state || this.state.key !== key) {
      const meta = this._lookupQueue(session.title, session.artist);
      const isFirst = this.lastKey === null;
      const offset = meta ? this._estimateOffset(meta.id, meta.durationMs, now, isFirst) : 0;
      this.state = { key, meta, anchorPos: offset, anchorAt: now, playing, lastMetaTry: now };
      this.lastKey = key;
    } else {
      const st = this.state;
      if (!st.meta && now - st.lastMetaTry > 1500) {
        st.lastMetaTry = now;
        const meta = this._lookupQueue(session.title, session.artist);
        if (meta) st.meta = meta;
      }
      if (st.playing && !playing) {
        st.anchorPos += Math.max(0, now - st.anchorAt);
        st.anchorAt = now;
        st.playing = false;
      } else if (!st.playing && playing) {
        st.anchorAt = now;
        st.playing = true;
      }
    }

    const st = this.state;
    let meta = st.meta;
    const elog = this.elog ? this.elog.snapshot(now) : null;
    if (elog && elog.songId && (!meta || String(meta.id) !== elog.songId)) {
      const byId = this._lookupQueueById(elog.songId);
      if (byId && norm(byId.title) === norm(session.title)) {
        meta = byId;
        st.meta = byId;
      }
    }

    const metaId = meta && meta.id ? String(meta.id) : '';
    // Only trust the elog timeline when it refers to the song shown in the window title.
    const elogMatches = Boolean(elog && elog.available && (!metaId || elog.songId === metaId));
    let durationMs = meta && meta.durationMs > 0 ? meta.durationMs : 0;
    if (!durationMs && elogMatches && elog.durationMs > 0) durationMs = elog.durationMs;

    let positionMs;
    let playingOut = st.playing;
    if (elogMatches) {
      positionMs = elog.positionMs;
      playingOut = elog.playing;
    } else {
      positionMs = st.anchorPos + (st.playing ? Math.max(0, now - st.anchorAt) : 0);
    }
    if (durationMs > 0) positionMs = Math.min(positionMs, durationMs);

    return {
      ...session,
      status: playingOut ? 'playing' : 'paused',
      album: session.album || (meta ? meta.album : '') || '',
      durationMs,
      positionMs: Math.round(positionMs),
      hasTimeline: durationMs > 0,
      neteaseSongId: (elogMatches && elog.songId) || (meta && meta.id ? meta.id : undefined),
      via: 'window',
    };
  }
}

module.exports = { NetEaseFallback };
