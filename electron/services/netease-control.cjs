const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const DEFAULT_PORT = 9222;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const STATE_JS = `(() => {
  const input = Array.from(document.querySelectorAll('input[type="range"]')).find((el) => Number(el.max) > 0);
  const slider = document.querySelector('[aria-label="播放进度调节"]');
  const footer = document.querySelector('footer');
  const icon = footer && footer.querySelector('.cmd-icon-play, .cmd-icon-pause');
  if (!input || !slider) return null;
  return {
    positionMs: Math.max(0, Math.round((Number(input.value) || 0) * 1000)),
    durationMs: Math.max(0, Math.round((Number(input.max) || 0) * 1000)),
    playing: Boolean(icon && icon.classList.contains('cmd-icon-pause')),
  };
})()`;

function httpJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

/**
 * Drives the NetEase Cloud Music desktop client through its local CDP port.
 * The client must be running with --remote-debugging-port=9222; the main process
 * restarts it once (restoring the current position/playing state) when needed.
 */
class NetEaseControl {
  constructor(options = {}) {
    this.port = Number(options.port) || DEFAULT_PORT;
    this.ws = null;
    this.pending = new Map();
    this.seq = 1;
    this.connecting = null;
    this.unavailableUntil = 0;
  }

  close() {
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {
        // Ignore close errors.
      }
    }
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('网易云连接已关闭'));
    }
    this.pending.clear();
  }

  async listTargets() {
    const data = await httpJson(`http://127.0.0.1:${this.port}/json/list`, 900);
    return Array.isArray(data) ? data : [];
  }

  async openSocket() {
    if (this.ws && this.ws.readyState === 1) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      if (typeof WebSocket === 'undefined') throw new Error('当前环境不支持 WebSocket');
      const targets = await this.listTargets();
      const pages = targets.filter((target) => target && target.type === 'page' && target.webSocketDebuggerUrl);
      const target =
        pages.find((page) => /orpheus|music\.163\.com|y\.163\.com/i.test(String(page.url || ''))) || pages[0];
      if (!target) throw new Error('网易云调试页面未就绪');
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            // Ignore.
          }
          reject(new Error('连接网易云调试端口超时'));
        }, 2500);
        ws.onopen = () => {
          clearTimeout(timer);
          resolve();
        };
        ws.onerror = () => {
          clearTimeout(timer);
          reject(new Error('无法连接网易云调试端口'));
        };
      });
      this.ws = ws;
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (!msg || !msg.id) return;
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          clearTimeout(entry.timer);
          this.pending.delete(msg.id);
          entry.resolve(msg);
        } catch {
          // Ignore malformed frames.
        }
      };
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        for (const [id, entry] of this.pending) {
          clearTimeout(entry.timer);
          this.pending.delete(id);
          entry.reject(new Error('网易云连接已断开'));
        }
      };
      ws.onerror = () => {};
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  async send(method, params, timeoutMs = 2600) {
    await this.openSocket();
    const id = this.seq++;
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('网易云响应超时'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
    if (response.error) throw new Error(response.error.message || '网易云调试调用失败');
    return response;
  }

  async evaluate(expression, timeoutMs = 2600) {
    const response = await this.send(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      timeoutMs,
    );
    const result = response.result;
    if (result && result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || '页面脚本执行失败');
    }
    return result && result.result ? result.result.value : null;
  }

  async getState() {
    if (!this.ws && Date.now() < this.unavailableUntil) return null;
    try {
      const state = await this.evaluate(STATE_JS);
      this.unavailableUntil = 0;
      if (!state || typeof state !== 'object' || !Number.isFinite(Number(state.durationMs))) return null;
      return {
        positionMs: Math.max(0, Math.round(Number(state.positionMs) || 0)),
        durationMs: Math.max(0, Math.round(Number(state.durationMs) || 0)),
        playing: Boolean(state.playing),
      };
    } catch (error) {
      this.close();
      this.unavailableUntil = Date.now() + 2500;
      throw error;
    }
  }

  async seek(positionMs) {
    const state = await this.getState();
    if (!state || state.durationMs <= 0) throw new Error('未找到网易云播放进度条');
    const ratio = Math.max(0, Math.min(0.999, (Number(positionMs) || 0) / state.durationMs));
    const rect = await this.evaluate(`(() => {
      const el = document.querySelector('[aria-label="播放进度调节"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })()`);
    if (!rect || !(Number(rect.w) > 0)) throw new Error('未找到网易云进度条');
    const targetMs = ratio * state.durationMs;
    const x = Number(rect.x) + Number(rect.w) * ratio;
    const y = Number(rect.y) + Math.max(2, Number(rect.h) / 2);
    let after = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await delay(320 + attempt * 200);
      after = await this.getState();
      if (after && Math.abs(after.positionMs - targetMs) <= 1800) return after;
    }
    return after || { ...state, positionMs: Math.round(targetMs) };
  }

  async setPlaying(desired, knownState = null) {
    let state = knownState || (await this.getState());
    if (!state) throw new Error('未检测到网易云播放器');
    if (Boolean(state.playing) === Boolean(desired)) return state;
    for (let attempt = 0; attempt < 2; attempt++) {
      const clicked = await this.evaluate(`(() => {
        const footer = document.querySelector('footer');
        const icon = footer && footer.querySelector('.cmd-icon-play, .cmd-icon-pause');
        const btn = icon && icon.closest('button');
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (!clicked) throw new Error('未找到网易云播放按钮');
      for (let i = 0; i < 5; i++) {
        await delay(240);
        state = await this.getState();
        if (state && Boolean(state.playing) === Boolean(desired)) return state;
      }
    }
    return state;
  }

  locateExe() {
    let exePath = '';
    try {
      const output = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '(Get-Process cloudmusic -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path)',
        ],
        { timeout: 3500, windowsHide: true, encoding: 'utf8' },
      ).trim();
      if (output && /\.exe$/i.test(output) && fs.existsSync(output)) exePath = output;
    } catch {
      // Fall back to well-known install locations.
    }
    if (!exePath) {
      const candidates = [
        'D:\\CloudMusic\\cloudmusic.exe',
        path.join(process.env.ProgramFiles || '', 'Netease', 'CloudMusic', 'cloudmusic.exe'),
        path.join(process.env['ProgramFiles(x86)'] || '', 'Netease', 'CloudMusic', 'cloudmusic.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Netease', 'CloudMusic', 'cloudmusic.exe'),
      ].filter(Boolean);
      exePath = candidates.find((candidate) => fs.existsSync(candidate)) || '';
    }
    return exePath;
  }

  async restartWithDebug() {
    const exePath = this.locateExe();
    if (!exePath) throw new Error('未找到网易云音乐客户端');
    this.close();
    try {
      execFileSync('taskkill', ['/IM', 'cloudmusic.exe', '/F'], { timeout: 4500, windowsHide: true });
    } catch {
      // Client was not running.
    }
    await delay(750);
    const child = spawn(exePath, [`--remote-debugging-port=${this.port}`], {
      cwd: path.dirname(exePath),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    this.unavailableUntil = 0;
    let state = null;
    const deadline = Date.now() + 18000;
    while (Date.now() < deadline) {
      await delay(450);
      try {
        state = await this.getState();
        if (state && state.durationMs > 0) break;
      } catch {
        state = null;
      }
    }
    if (!state) throw new Error('已重启网易云，但等待控制接口超时');
    await delay(1300);
    return (await this.getState()) || state;
  }
}

module.exports = { NetEaseControl, DEFAULT_PORT };
