const fs = require('fs');
const os = require('os');
const path = require('path');

const HEADER_RE =
  /^\[(\d+):(\d+):(\d{4}\/\d{6}:\d+):([A-Z]+):([a-zA-Z0-9._-]+)\((\d+)\)\]\s+\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]/;
const JSON_RE = /\{.*\}/;
const POSITION_RE = /【playing】,"setPlayingPosition",(\d+(?:\.\d+)?)/;
const STATUS_RE = /【playing】,"native播放state",(\d+)(?:,"([^"]*)")?/;
const PLAY_ID_RE = /【playing】,"native播放state",\d+,"([^"]*)"/;
const PENDING_LIMIT = 16;

// NetEase's cloudmusic.elog is written with a per-byte substitution; this table
// restores the UTF-8 log text (same transform used by the community detectors).
const DECODE_TABLE = (() => {
  const table = new Uint8Array(256);
  for (let byte = 0; byte < 256; byte++) {
    const high = byte >> 4;
    const low = byte & 0x0f;
    const hexDigit = (high ^ ((low + 8) % 16)) % 16;
    table[byte] = (hexDigit * 16 + (byte >> 6) * 4 + (~high & 3)) & 0xff;
  }
  return table;
})();

let bootCacheMs = 0;
let bootCachedAt = 0;

function getBootTimeMs() {
  const now = Date.now();
  if (!bootCacheMs || now - bootCachedAt > 60000) {
    bootCachedAt = now;
    bootCacheMs = Math.round(now - os.uptime() * 1000);
  }
  return bootCacheMs;
}

function decodeBuffer(buf) {
  const out = Buffer.allocUnsafe(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = DECODE_TABLE[buf[i]];
  return out;
}

function parseHeader(row) {
  const m = HEADER_RE.exec(row);
  if (!m) return null;
  const startupMs = Number(String(m[3]).split(':').pop());
  if (!Number.isFinite(startupMs) || startupMs < 0) return null;
  return { timestamp: startupMs + getBootTimeMs() };
}

function detectEvent(row) {
  if (row.includes('【app】,{"actionId":"exitApp"}')) return 'EXIT';
  if (row.includes('【playing】,"native播放资源load完成，开始播放"')) return 'NATIVE_SONG_LOAD';
  if (row.includes('【playing】,"setPlayingPosition"')) return 'SET_PLAYING_POSITION';
  if (row.includes('【playing】,"native播放state"')) return 'SET_PLAYING_STATUS';
  if (row.includes('【playing】,"playOneTrackInPlayingList"')) return 'PLAY_ONE';
  if (row.includes('【playing】,"checkPlayPrivilege",')) return 'SET_PLAYING';
  return null;
}

function parseJsonArgs(row) {
  const m = JSON_RE.exec(row);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
    return null;
  }
}

function safeSongId(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!/^\d{3,}$/.test(raw)) return null;
  return raw.replace(/^0+(?=\d)/, '');
}

function sanitizePosition(value) {
  const pos = Number(value);
  if (!Number.isFinite(pos) || pos < 0) return null;
  return pos;
}

/**
 * Reads NetEase Cloud Music's local `cloudmusic.elog` playback log.
 *
 * The desktop client does not publish a complete SMTC timeline, but it writes
 * accurate playback events into the elog file: song load/switch, play/pause
 * state, and every seek (`setPlayingPosition`). Replaying those events gives an
 * exact playback position that follows progress-bar drags and pause/resume.
 */
class NetEaseElog {
  constructor(options = {}) {
    this.localAppData = options.localAppData || process.env.LOCALAPPDATA || '';
    this.filePath = path.join(this.localAppData, 'NetEase', 'CloudMusic', 'cloudmusic.elog');
    this.pollMs = Math.max(100, Number(options.pollMs) || 220);
    this.offset = 0;
    this.timer = null;
    this._resetState();
  }

  _resetState() {
    this.songId = null;
    this.durationMs = 0;
    this.pausing = false;
    this.positionSec = 0;
    this.relativeTimeMs = 0;
    this.anchoredSinceSwitch = false;
    this.pending = new Map();
  }

  _trackFromData(data) {
    if (!data || typeof data !== 'object') return null;
    const t = data.track && typeof data.track === 'object' ? data.track : data;
    const id = safeSongId(t.id != null ? t.id : t.songId);
    if (!id) return null;
    const duration = Number(t.duration || t.dt || 0);
    return { id, durationMs: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0 };
  }

  _markPending(track) {
    if (!track || !track.id || track.id === this.songId) return;
    this.pending.delete(track.id);
    this.pending.set(track.id, track);
    while (this.pending.size > PENDING_LIMIT) {
      const oldest = this.pending.keys().next().value;
      this.pending.delete(oldest);
    }
  }

  _takePending(id) {
    const item = this.pending.get(id) || null;
    if (item) this.pending.delete(id);
    return item;
  }

  _apply(type, row, now, offsetSec) {
    switch (type) {
      case 'EXIT': {
        this._resetState();
        return;
      }
      case 'SET_PLAYING': {
        // `checkPlayPrivilege` can also fire for "play next" insertion, so only
        // remember it as a candidate until an actual playback event confirms it.
        const track = this._trackFromData(parseJsonArgs(row));
        if (track && track.id !== this.songId) this._markPending(track);
        return;
      }
      case 'PLAY_ONE': {
        const track = this._trackFromData(parseJsonArgs(row));
        if (track && track.id !== this.songId) this._markPending(track);
        return;
      }
      case 'NATIVE_SONG_LOAD': {
        const data = parseJsonArgs(row);
        const id = data ? safeSongId(data.songId) : null;
        if (!id) return;
        if (id === this.songId) {
          // Same song loaded again: either a fresh start/replay or a reload after seek.
          if (!this.pausing) {
            const posNow = (now - this.relativeTimeMs) / 1000;
            const ended = this.durationMs > 0 && posNow >= this.durationMs / 1000 - 0.25;
            if (Math.abs(offsetSec) < 5 && (!this.anchoredSinceSwitch || ended)) {
              this.relativeTimeMs = Math.round(now - offsetSec * 1000);
            }
          }
          return;
        }
        const pending = this._takePending(id);
        this.songId = id;
        this.durationMs = pending && pending.durationMs ? pending.durationMs : 0;
        this.pausing = false;
        this.positionSec = 0;
        this.relativeTimeMs = Math.round(now - offsetSec * 1000);
        this.anchoredSinceSwitch = false;
        return;
      }
      case 'SET_PLAYING_POSITION': {
        const m = POSITION_RE.exec(row);
        const pos = m ? sanitizePosition(m[1]) : null;
        if (pos === null) return;
        if (this.pausing) this.positionSec = pos;
        else this.relativeTimeMs = Math.round(now - offsetSec * 1000 - pos * 1000);
        this.anchoredSinceSwitch = true;
        return;
      }
      case 'SET_PLAYING_STATUS': {
        const m = STATUS_RE.exec(row);
        if (!m) return;
        const status = Number(m[1]);
        const paused = status === 2;
        const playMatch = PLAY_ID_RE.exec(row);
        const playId = playMatch ? String(playMatch[1] || '') : '';
        const playSongId = playId ? safeSongId(playId.split('_')[0]) : null;

        if (playSongId && playSongId !== this.songId) {
          const pending = this._takePending(playSongId);
          if (pending) {
            this.songId = playSongId;
            this.durationMs = pending.durationMs || 0;
            this.pausing = paused;
            this.positionSec = 0;
            this.relativeTimeMs = paused ? 0 : Math.round(now - offsetSec * 1000);
            this.anchoredSinceSwitch = false;
            return;
          }
          if (!this.songId) {
            this.songId = playSongId;
            this.durationMs = 0;
            this.pausing = paused;
            this.positionSec = 0;
            this.relativeTimeMs = paused ? 0 : Math.round(now - offsetSec * 1000);
            this.anchoredSinceSwitch = false;
            return;
          }
        }
        if (!this.songId) return;
        if (paused === this.pausing) return;

        const newRel = now - this.positionSec * 1000;
        const newPos = (now - this.relativeTimeMs) / 1000;
        this.pausing = paused;
        this.positionSec = paused ? Math.max(0, newPos - offsetSec) : 0;
        this.relativeTimeMs = paused ? 0 : Math.round(newRel - offsetSec * 1000);
        this.anchoredSinceSwitch = true;
        return;
      }
      default:
        return;
    }
  }

  _handleLine(line, replay) {
    const header = parseHeader(line);
    if (!header) return;
    const type = detectEvent(line);
    if (!type) return;
    const now = replay ? header.timestamp : Date.now();
    const offsetSec = replay ? 0 : (now - header.timestamp) / 1000;
    this._apply(type, line, now, offsetSec);
  }

  _consume(buf, replay) {
    if (!buf || !buf.length) return 0;
    const restored = decodeBuffer(buf);
    const lastNl = restored.lastIndexOf(0x0a);
    if (lastNl < 0) return 0;
    const consumed = lastNl + 1;
    const text = restored.subarray(0, consumed).toString('utf8');
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (line) this._handleLine(line, replay);
    }
    return consumed;
  }

  _loadAll() {
    this._resetState();
    this.offset = 0;
    let buf;
    try {
      buf = fs.readFileSync(this.filePath);
    } catch {
      return;
    }
    if (!buf.length) return;
    this.offset = this._consume(buf, true);
  }

  _poll() {
    let stat;
    try {
      stat = fs.statSync(this.filePath);
    } catch {
      return;
    }
    if (stat.size < this.offset) {
      this._loadAll();
      return;
    }
    if (stat.size === this.offset) return;
    let fd;
    try {
      fd = fs.openSync(this.filePath, 'r');
      const length = stat.size - this.offset;
      const buf = Buffer.allocUnsafe(length);
      const read = fs.readSync(fd, buf, 0, length, this.offset);
      const consumed = this._consume(buf.subarray(0, read), false);
      this.offset += consumed;
    } catch {
      // NetEase may be rewriting the file; the next poll retries.
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // Ignore close errors.
        }
      }
    }
  }

  start() {
    if (this.timer) return;
    this._loadAll();
    this.timer = setInterval(() => this._poll(), this.pollMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  snapshot(now = Date.now()) {
    if (!this.songId) return null;
    let posSec = this.pausing ? this.positionSec : Math.max(0, (now - this.relativeTimeMs) / 1000);
    if (this.durationMs > 0) posSec = Math.min(posSec, this.durationMs / 1000);
    return {
      available: true,
      songId: this.songId,
      playing: !this.pausing,
      positionMs: Math.max(0, Math.round(posSec * 1000)),
      durationMs: this.durationMs,
    };
  }
}

module.exports = {
  NetEaseElog,
  decodeBuffer,
  parseHeader,
  detectEvent,
};
