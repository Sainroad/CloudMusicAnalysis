const crypto = require('crypto');
const { spawn } = require('child_process');
const path = require('path');
const { NetEaseFallback } = require('./netease-fallback.cjs');

function norm(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function sha1Short(text) {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
}

function isNetEase(session) {
  const haystack = `${session.sourceAppId || ''} ${session.sourceLabel || ''}`;
  return /cloudmusic|netease|网易云|orpheus/i.test(haystack);
}

function sourceLabelFor(appId) {
  const id = String(appId || '');
  if (/cloudmusic|netease|orpheus/i.test(id)) return '网易云音乐';
  if (/qqmusic/i.test(id)) return 'QQ音乐';
  if (/kugou/i.test(id)) return '酷狗音乐';
  if (/kuwo/i.test(id)) return '酷我音乐';
  if (/spotify/i.test(id)) return 'Spotify';
  if (/bilibili/i.test(id)) return '哔哩哔哩';
  if (/msedge/i.test(id)) return 'Edge';
  if (/chrome/i.test(id)) return 'Chrome';
  if (/firefox/i.test(id)) return 'Firefox';
  if (/foobar/i.test(id)) return 'foobar2000';
  if (/musicbee/i.test(id)) return 'MusicBee';
  if (/itunes|applemusic/i.test(id)) return 'Apple Music';
  if (/potplayer/i.test(id)) return 'PotPlayer';
  if (/vlc/i.test(id)) return 'VLC';
  const base = id.split(/[\\/]/).pop().replace(/\.exe$/i, '');
  return base || '系统媒体';
}

function sessionPriority(session) {
  return isNetEase(session) ? 100 : 0;
}

function pickFromGroup(group, currentId) {
  if (!group.length) return null;
  const maxPriority = Math.max(...group.map(sessionPriority));
  const top = group.filter((s) => sessionPriority(s) === maxPriority);
  return top.find((s) => s.sessionId === currentId) || top[0];
}

function selectSession(sessions, currentId) {
  const usable = (sessions || []).filter(
    (s) => s && s.title && ['playing', 'paused', 'opened', 'changing'].includes(s.status),
  );
  const playing = usable.filter((s) => s.status === 'playing');
  const resting = usable.filter((s) => s.status !== 'playing');
  return pickFromGroup(playing, currentId) || pickFromGroup(resting, currentId) || null;
}

function normalizeSession(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sourceAppId = String(raw.sourceAppId || '');
  const title = String(raw.title || '').trim();
  const artist = String(raw.artist || '').trim();
  const album = String(raw.album || '').trim();
  if (!title) return null;
  const status = String(raw.status || 'unknown').toLowerCase();
  const durationMs = Math.max(0, Math.round(Number(raw.durationMs) || 0));
  const positionMs = Math.max(0, Math.round(Number(raw.positionMs) || 0));
  const sessionId = String(raw.sessionId || `${sourceAppId}|${title}`);
  return {
    sessionId,
    sourceAppId,
    sourceLabel: sourceLabelFor(sourceAppId),
    title,
    artist,
    album,
    status,
    positionMs,
    durationMs,
    hasTimeline: Boolean(raw.hasTimeline),
    isNetEase: isNetEase({ sourceAppId }),
    via: raw.via ? String(raw.via) : undefined,
    neteaseSongId: raw.neteaseSongId ? String(raw.neteaseSongId).replace(/\D/g, '') : undefined,
  };
}

function buildMedia(session) {
  if (!session) return null;
  const trackKey = sha1Short(
    [session.sourceAppId, norm(session.title), norm(session.artist), norm(session.album)].join('|'),
  );
  const bindKey = `${norm(session.title)}::${norm(session.artist)}`;
  return {
    ...session,
    trackKey,
    bindKey,
    isPlaying: session.status === 'playing',
  };
}

class MediaService {
  constructor(options = {}) {
    this.scriptPath = options.scriptPath || path.join(__dirname, '..', 'smtc.ps1');
    this.onUpdate = options.onUpdate || (() => {});
    this.child = null;
    this.buffer = '';
    this.stopping = false;
    this.currentSessionId = null;
    this.lastTickAt = 0;
    this.restartTimer = null;
    this.watchdog = null;
    this.lastSnapshotKey = '';
    this.lastHelperError = null;
    this.sessionHealth = new Map();
    this.neteaseFallback = new NetEaseFallback({ localAppData: options.localAppData || process.env.LOCALAPPDATA || '' });
  }

  start() {
    this.stopping = false;
    this.neteaseFallback.start();
    this._spawn();
    this.watchdog = setInterval(() => this._checkWatchdog(), 4000);
    if (this.watchdog.unref) this.watchdog.unref();
  }

  stop() {
    this.stopping = true;
    this.neteaseFallback.stop();
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        // Process already exited.
      }
      this.child = null;
    }
  }

  _spawn() {
    if (this.stopping) return;
    this.buffer = '';
    this.lastTickAt = Date.now();
    let child;
    try {
      child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch (error) {
      this._emitError(`无法启动系统媒体桥接：${error.message}`);
      this._scheduleRestart();
      return;
    }
    this.child = child;
    if (child.stdout) child.stdout.setEncoding('utf8');
    if (child.stderr) child.stderr.setEncoding('utf8');

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        this.buffer += chunk;
        let idx;
        while ((idx = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, idx).replace(/\r$/, '').trim();
          this.buffer = this.buffer.slice(idx + 1);
          if (line.startsWith('{')) this._handleLine(line);
        }
        if (this.buffer.length > 512 * 1024) this.buffer = '';
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        const text = String(chunk || '').trim();
        if (text) console.error('[smtc]', text.slice(0, 300));
      });
    }
    child.on('error', (error) => {
      this._emitError(`系统媒体桥接异常：${error.message}`);
    });
    child.on('exit', () => {
      if (this.child === child) this.child = null;
      if (!this.stopping) {
        this._scheduleRestart();
      }
    });
  }

  _scheduleRestart() {
    if (this.stopping || this.restartTimer) return;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this._spawn();
    }, 2200);
  }

  _checkWatchdog() {
    if (this.stopping) return;
    if (this.lastTickAt && Date.now() - this.lastTickAt > 9000) {
      const child = this.child;
      this.lastTickAt = Date.now();
      if (child) {
        try {
          child.kill();
        } catch {
          // Ignore.
        }
      }
    }
  }

  _handleLine(line) {
    let payload;
    try {
      payload = JSON.parse(line);
    } catch {
      return;
    }
    this.lastTickAt = Date.now();
    if (!payload || payload.ok === false) {
      this._emitError((payload && payload.error) || '系统媒体会话读取失败');
      return;
    }
    const rawSessions = Array.isArray(payload.sessions)
      ? payload.sessions
      : payload.sessions
        ? [payload.sessions]
        : [];
    const baseSessions = rawSessions.map(normalizeSession).filter(Boolean);
    if (baseSessions.length === 0) this.neteaseFallback.reset();
    const sessions = baseSessions.map((session) => this.neteaseFallback.enrich(session, payload.timestamp || Date.now()));
    const healthNow = Date.now();
    this._trackSessionHealth(sessions, healthNow);
    const selectable = sessions.filter((session) => !this._isPhantomSession(session, healthNow));
    const selected = selectSession(selectable, this.currentSessionId);
    this.currentSessionId = selected ? selected.sessionId : null;
    const media = buildMedia(selected);
    const snapshot = {
      ok: true,
      timestamp: Date.now(),
      helperTimestamp: payload.timestamp || Date.now(),
      media,
      sessionCount: sessions.length,
      sessions: sessions.map((s) => ({
        sessionId: s.sessionId,
        sourceAppId: s.sourceAppId,
        sourceLabel: s.sourceLabel,
        title: s.title,
        artist: s.artist,
        status: s.status,
        isNetEase: s.isNetEase,
        durationMs: s.durationMs,
        via: s.via,
      })),
      helperError: null,
    };
    this.lastHelperError = null;
    this.onUpdate(snapshot);
  }

  _trackSessionHealth(sessions, now) {
    const seen = new Set();
    for (const session of sessions) {
      seen.add(session.sessionId);
      const pos = Math.max(0, Number(session.positionMs) || 0);
      let health = this.sessionHealth.get(session.sessionId);
      if (!health) {
        this.sessionHealth.set(session.sessionId, {
          firstSeenAt: now,
          lastAdvanceAt: now,
          lastPos: pos,
          lastStatus: session.status,
          lastSeenAt: now,
        });
        continue;
      }
      health.lastSeenAt = now;
      if (session.status === 'playing') {
        const moved = Math.abs(pos - health.lastPos) >= 250;
        if (health.lastStatus !== 'playing' || moved) health.lastAdvanceAt = now;
      } else {
        health.lastAdvanceAt = now;
      }
      health.lastPos = pos;
      health.lastStatus = session.status;
    }
    for (const id of [...this.sessionHealth.keys()]) {
      if (!seen.has(id)) this.sessionHealth.delete(id);
    }
  }

  /**
   * Browsers can expose a stale media session from a normal tab (for example an
   * Edge login page titled "用户登录") that keeps reporting status=playing with
   * a frozen timeline. Real playback with a timeline always advances, so a
   * browser session whose position has not moved for a few seconds is ignored.
   */
  _isPhantomSession(session, now) {
    if (!session || session.status !== 'playing') return false;
    const appId = String(session.sourceAppId || '');
    if (!/msedge|microsoftedge|edge\.exe|chrome|chromium|firefox|brave|opera|vivaldi/i.test(appId)) return false;
    if (!session.hasTimeline || !(Number(session.durationMs) > 5000)) return false;
    const health = this.sessionHealth.get(session.sessionId);
    if (!health) return false;
    return now - health.firstSeenAt >= 2600 && now - health.lastAdvanceAt >= 2600;
  }

  _emitError(message) {
    if (this.lastHelperError === message) return;
    this.lastHelperError = message;
    this.onUpdate({
      ok: false,
      timestamp: Date.now(),
      media: null,
      sessionCount: 0,
      sessions: [],
      helperError: message,
    });
  }
}

module.exports = {
  MediaService,
  normalizeSession,
  selectSession,
  buildMedia,
  sourceLabelFor,
  isNetEase,
};
