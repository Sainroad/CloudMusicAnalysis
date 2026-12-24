const fs = require('fs');
const path = require('path');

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
 * song id / duration / album, keeps a soft playback clock, and estimates the
 * starting offset from the NetEase audio cache timestamp on first attach.
 */
class NetEaseFallback {
  constructor(options = {}) {
    this.localAppData = options.localAppData || process.env.LOCALAPPDATA || '';
    this.state = null;
    this.lastKey = null;
  }

  reset() {
    this.state = null;
    this.lastKey = null;
  }

  _queueFile() {
    return path.join(this.localAppData, 'NetEase', 'CloudMusic', 'webdata', 'file', 'playingList');
  }

  _lookupQueue(title, artist) {
    const wantTitle = norm(title);
    const wantArtist = norm(artist);
    if (!wantTitle) return null;
    let data;
    try {
      data = JSON.parse(fs.readFileSync(this._queueFile(), 'utf8'));
    } catch {
      return null;
    }
    const list = Array.isArray(data && data.list) ? data.list : [];
    let best = null;
    for (const item of list) {
      const tr = item && item.track;
      if (!tr || !tr.name) continue;
      const tNorm = norm(tr.name);
      const aNorm = norm((tr.artists || []).map((a) => a.name).filter(Boolean).join(' / '));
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
            id: String(tr.id || '').replace(/\D/g, ''),
            title: String(tr.name),
            artist: (tr.artists || []).map((a) => a.name).filter(Boolean).join(' / '),
            album: (tr.album && tr.album.name) || '',
            durationMs: Math.max(0, Math.round(Number(tr.duration) || 0)),
          },
        };
        if (score >= 5) break;
      }
    }
    return best ? best.meta : null;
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
    const meta = st.meta;
    const durationMs = meta && meta.durationMs > 0 ? meta.durationMs : 0;
    let positionMs = st.anchorPos + (st.playing ? Math.max(0, now - st.anchorAt) : 0);
    if (durationMs > 0) positionMs = Math.min(positionMs, durationMs);

    return {
      ...session,
      album: session.album || (meta ? meta.album : '') || '',
      durationMs,
      positionMs: Math.round(positionMs),
      hasTimeline: durationMs > 0,
      neteaseSongId: meta && meta.id ? meta.id : undefined,
      via: 'window',
    };
  }
}

module.exports = { NetEaseFallback };
