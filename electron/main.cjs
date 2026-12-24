const {
  app,
  BrowserWindow,
  ipcMain,
  session,
  desktopCapturer,
  safeStorage,
  Menu,
  dialog,
  screen,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { SettingsStore } = require('./services/settings.cjs');
const { MediaService } = require('./services/media.cjs');
const { NetEaseService } = require('./services/netease.cjs');
const { SegmentService } = require('./services/segment.cjs');
const { NetEaseControl } = require('./services/netease-control.cjs');

app.setName('SoundLens');
if (process.env.SOUNDLENS_USER_DATA) {
  app.setPath('userData', process.env.SOUNDLENS_USER_DATA);
}
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const DEV_URL = process.env.VITE_DEV_SERVER_URL || '';
const isDev = Boolean(DEV_URL);

let mainWindow = null;
let windowMaximized = false;
let restoreBounds = null;
let settingsStore = null;
let mediaService = null;
let neteaseService = null;
let segmentService = null;
let playerControl = null;
let lastMediaSnapshot = {
  ok: true,
  timestamp: Date.now(),
  media: null,
  sessionCount: 0,
  sessions: [],
  helperError: null,
};
let quitting = false;

function sanitizeTrack(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('无效的歌曲信息');
  const str = (value, max = 200) => String(value || '').slice(0, max);
  return {
    title: str(raw.title, 200),
    artist: str(raw.artist, 200),
    album: str(raw.album, 200),
    durationMs: Math.max(0, Math.min(15 * 60 * 1000, Math.round(Number(raw.durationMs) || 0))),
    trackKey: str(raw.trackKey, 64),
    bindKey: str(raw.bindKey, 400),
    sourceAppId: str(raw.sourceAppId, 200),
    sourceLabel: str(raw.sourceLabel, 80),
    neteaseSongId: str(raw.neteaseSongId, 24).replace(/\D/g, ''),
  };
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function setupMediaCapture() {
  const ses = session.defaultSession;

  ses.setPermissionCheckHandler((_webContents, permission) => {
    return ['media', 'display-capture', 'speaker-selection', 'fullscreen'].includes(permission);
  });

  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(['media', 'display-capture', 'speaker-selection', 'fullscreen'].includes(permission));
  });

  ses.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 1, height: 1 },
        });
        if (sources && sources.length > 0) {
          callback({ video: sources[0], audio: 'loopback' });
        } else {
          callback({});
        }
      } catch (error) {
        console.error('[capture] failed to resolve loopback source:', error.message);
        callback({});
      }
    },
    { useSystemPicker: false },
  );
}

function registerIpc() {
  ipcMain.handle('settings:get', () => settingsStore.getForRenderer());

  ipcMain.handle('settings:update', (_event, patch) => {
    return settingsStore.update(patch || {});
  });

  ipcMain.handle('ai:test', (_event, draft) => segmentService.testAI(draft || {}));

  ipcMain.handle('media:get', () => lastMediaSnapshot);

  ipcMain.handle('track:analyze', async (_event, rawTrack, options = {}) => {
    const track = sanitizeTrack(rawTrack);
    return segmentService.analyze(track, { force: Boolean(options && options.force) });
  });

  ipcMain.handle('track:bind', async (_event, rawTrack, songId) => {
    const track = sanitizeTrack(rawTrack);
    const cleanId = songId ? String(songId).replace(/\D/g, '') : null;
    return segmentService.bindAndAnalyze(track, cleanId);
  });

  ipcMain.handle('netease:search', async (_event, query) => {
    const q = String(query || '').slice(0, 120);
    return segmentService.searchBinding(q);
  });

  ipcMain.handle('player:state', async () => {
    try {
      const state = await playerControl.getState();
      if (!state) return { ok: true, available: false };
      return { ok: true, available: true, ...state };
    } catch {
      return { ok: true, available: false };
    }
  });

  ipcMain.handle('player:control', async (_event, payload = {}) => {
    const action = String(payload.action || '');
    const resume = payload.resume && typeof payload.resume === 'object' ? payload.resume : null;
    try {
      let state = null;
      let restarted = false;
      try {
        state = await playerControl.getState();
      } catch {
        state = null;
      }
      if (!state) {
        await playerControl.restartWithDebug();
        restarted = true;
        state = await playerControl.getState();
      }
      if (!state) throw new Error('未能连接到网易云播放器');
      if (restarted && resume) {
        const keepPosition = Math.max(0, Number(resume.positionMs) || 0);
        if (keepPosition > 0 && state.durationMs > 0) {
          state = await playerControl.seek(Math.min(keepPosition, state.durationMs - 500));
        }
        if (
          action === 'seek' &&
          typeof resume.playing === 'boolean' &&
          state &&
          state.playing !== resume.playing
        ) {
          state = await playerControl.setPlaying(resume.playing, state);
        }
      }
      if (action === 'seek') {
        state = await playerControl.seek(Math.max(0, Number(payload.positionMs) || 0));
      } else if (action === 'toggle' || action === 'play' || action === 'pause') {
        const desired = action === 'toggle' ? !Boolean(state.playing) : action === 'play';
        state = await playerControl.setPlaying(desired, state);
        if (state && state.playing !== desired) {
          await new Promise((resolve) => setTimeout(resolve, 350));
          state = await playerControl.setPlaying(desired, state);
        }
      }
      return { ok: true, available: true, restarted, ...(state || {}) };
    } catch (error) {
      return { ok: false, available: false, error: error.message || String(error) };
    }
  });

  ipcMain.handle('window:minimize', () => {
    if (mainWindow) mainWindow.minimize();
  });
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (!windowMaximized) {
      restoreBounds = mainWindow.getBounds();
      const area = screen.getDisplayMatching(restoreBounds).workArea;
      mainWindow.setBounds(area);
      windowMaximized = true;
    } else {
      if (restoreBounds) mainWindow.setBounds(restoreBounds);
      windowMaximized = false;
    }
    sendToRenderer('window:maximized-changed', windowMaximized);
    return windowMaximized;
  });
  ipcMain.handle('window:close', () => {
    if (mainWindow) mainWindow.close();
  });
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow && windowMaximized));
}

function createWindow() {
  const preload = path.join(__dirname, 'preload.cjs');
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 870,
    minWidth: 1100,
    minHeight: 740,
    frame: false,
    transparent: false,
    backgroundColor: '#06080d',
    hasShadow: true,
    roundedCorners: true,
    show: false,
    resizable: true,
    maximizable: true,
    fullscreenable: false,
    title: '声段 SoundLens',
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow) return;
    mainWindow.show();
    if (isDev && process.env.OPEN_DEVTOOLS === '1') mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    windowMaximized = false;
    restoreBounds = null;
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(DEV_URL) : url.startsWith('file://');
    if (!allowed) event.preventDefault();
  });

  if (isDev) {
    mainWindow.loadURL(DEV_URL);
  } else {
    const indexHtml = path.join(__dirname, '..', 'dist', 'index.html');
    if (!fs.existsSync(indexHtml)) {
      dialog.showErrorBox('声段 SoundLens', '尚未构建界面文件，请先运行 npm run build 或使用 npm run dev。');
      app.quit();
      return;
    }
    mainWindow.loadFile(indexHtml);
  }
}

async function init() {
  Menu.setApplicationMenu(null);
  const userData = app.getPath('userData');
  const cacheDir = path.join(userData, 'cache');
  settingsStore = new SettingsStore(userData, { safeStorage });
  neteaseService = new NetEaseService({ cacheDir });
  segmentService = new SegmentService({ settingsStore, netease: neteaseService, cacheDir });
  playerControl = new NetEaseControl({ port: 9222 });

  // In a packaged build smtc.ps1 lives in app.asar.unpacked so PowerShell can execute it.
  const runtimeDir = __dirname.replace(/app\.asar(?=$|[\\/])/, 'app.asar.unpacked');
  mediaService = new MediaService({
    scriptPath: path.join(runtimeDir, 'smtc.ps1'),
    onUpdate: (snapshot) => {
      lastMediaSnapshot = snapshot;
      sendToRenderer('media:update', snapshot);
    },
  });

  setupMediaCapture();
  registerIpc();
  createWindow();
  mediaService.start();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(init).catch((error) => {
    console.error('[main] init failed:', error);
    dialog.showErrorBox('声段 SoundLens', `启动失败：${error.message}`);
    app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
    if (mediaService) mediaService.stop();
    if (playerControl) playerControl.close();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && settingsStore) {
      createWindow();
    }
  });
}

process.on('uncaughtException', (error) => {
  console.error('[main] uncaught exception:', error);
});
process.on('unhandledRejection', (error) => {
  console.error('[main] unhandled rejection:', error);
});
