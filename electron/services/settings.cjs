const fs = require('fs');
const path = require('path');

const DEFAULT_SETTINGS = {
  ai: {
    enabled: false,
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  light: {
    style: 'led',
    intensity: 0.82,
    sensitivity: 0.68,
  },
  audio: {
    autoCapture: true,
  },
  netease: {
    bindings: {},
  },
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function cleanBaseUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return DEFAULT_SETTINGS.ai.baseUrl;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return DEFAULT_SETTINGS.ai.baseUrl;
    }
    return raw.replace(/\/+$/, '');
  } catch {
    return DEFAULT_SETTINGS.ai.baseUrl;
  }
}

function mergeSettings(base, incoming) {
  const next = clone(base);
  if (!incoming || typeof incoming !== 'object') return next;

  if (incoming.ai && typeof incoming.ai === 'object') {
    if (typeof incoming.ai.enabled === 'boolean') next.ai.enabled = incoming.ai.enabled;
    if (typeof incoming.ai.baseUrl === 'string') next.ai.baseUrl = cleanBaseUrl(incoming.ai.baseUrl);
    if (typeof incoming.ai.model === 'string' && incoming.ai.model.trim()) {
      next.ai.model = incoming.ai.model.trim().slice(0, 80);
    }
    if (typeof incoming.ai.apiKey === 'string' && incoming.ai.apiKey.trim()) {
      next.ai.apiKey = incoming.ai.apiKey.trim();
    }
    if (incoming.ai.clearApiKey === true) delete next.ai.apiKey;
  }

  if (incoming.light && typeof incoming.light === 'object') {
    if (['led', 'neon', 'soft'].includes(incoming.light.style)) next.light.style = incoming.light.style;
    if (incoming.light.intensity !== undefined) {
      next.light.intensity = Math.round(clamp(incoming.light.intensity, 0.2, 1) * 100) / 100;
    }
    if (incoming.light.sensitivity !== undefined) {
      next.light.sensitivity = Math.round(clamp(incoming.light.sensitivity, 0.3, 1.5) * 100) / 100;
    }
  }

  if (incoming.audio && typeof incoming.audio === 'object') {
    if (typeof incoming.audio.autoCapture === 'boolean') next.audio.autoCapture = incoming.audio.autoCapture;
  }

  if (incoming.netease && incoming.netease.bindings && typeof incoming.netease.bindings === 'object') {
    const bindings = {};
    for (const [key, value] of Object.entries(incoming.netease.bindings)) {
      const id = String(value || '').replace(/\D/g, '');
      if (key && id) bindings[String(key).slice(0, 200)] = id.slice(0, 20);
    }
    next.netease.bindings = bindings;
  }

  return next;
}

class SettingsStore {
  constructor(dir, options = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'settings.json');
    this.safeStorage = options.safeStorage || null;
    this.data = this._read();
  }

  _read() {
    const base = clone(DEFAULT_SETTINGS);
    try {
      if (!fs.existsSync(this.file)) return base;
      const disk = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const merged = mergeSettings(base, disk);
      const enc = disk && disk.ai && disk.ai.apiKeyEnc;
      if (typeof enc === 'string' && enc) {
        merged.ai.apiKey = this._decrypt(enc);
      }
      return merged;
    } catch {
      return base;
    }
  }

  _encrypt(value) {
    if (!value) return '';
    try {
      if (this.safeStorage && this.safeStorage.isEncryptionAvailable()) {
        return 'safe:' + this.safeStorage.encryptString(value).toString('base64');
      }
    } catch {
      // Fall through to local obfuscation when system encryption is unavailable.
    }
    return 'b64:' + Buffer.from(value, 'utf8').toString('base64');
  }

  _decrypt(payload) {
    try {
      if (payload.startsWith('safe:')) {
        if (!this.safeStorage) return '';
        return this.safeStorage.decryptString(Buffer.from(payload.slice(5), 'base64'));
      }
      if (payload.startsWith('b64:')) {
        return Buffer.from(payload.slice(4), 'base64').toString('utf8');
      }
    } catch {
      return '';
    }
    return '';
  }

  _persist() {
    fs.mkdirSync(this.dir, { recursive: true });
    const disk = clone(this.data);
    const apiKey = this.data.ai.apiKey || '';
    delete disk.ai.apiKey;
    disk.ai.apiKeyEnc = this._encrypt(apiKey);
    disk.version = 1;
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(disk, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  /** Raw settings for main-process services (includes decrypted API key). */
  get() {
    return clone(this.data);
  }

  /** Sanitized settings for the renderer. */
  getForRenderer() {
    const out = clone(this.data);
    const hasKey = Boolean(this.data.ai.apiKey);
    delete out.ai.apiKey;
    out.ai.hasApiKey = hasKey;
    out.netease = { bindingCount: Object.keys(this.data.netease.bindings || {}).length };
    return out;
  }

  update(patch) {
    const merged = mergeSettings(this.data, patch);
    merged.netease.bindings = clone(this.data.netease.bindings || {});
    this.data = merged;
    this._persist();
    return this.getForRenderer();
  }

  getBinding(bindKey) {
    return (this.data.netease.bindings || {})[bindKey] || null;
  }

  setBinding(bindKey, songId) {
    if (!this.data.netease.bindings) this.data.netease.bindings = {};
    if (songId) this.data.netease.bindings[bindKey] = String(songId).replace(/\D/g, '');
    else delete this.data.netease.bindings[bindKey];
    this._persist();
    return this.getForRenderer();
  }
}

module.exports = {
  SettingsStore,
  DEFAULT_SETTINGS,
  mergeSettings,
  cleanBaseUrl,
  clamp,
};
