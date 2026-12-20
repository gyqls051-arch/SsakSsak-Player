const { app, BrowserWindow, dialog, screen } = require('electron');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const state = require('./state.js');
const { MpvController } = require('./mpv-controller.js');
const { cleanupApp } = require('./cleanup.js');
const { createQuitPrompt } = require('./quit-prompt.js');
const { loadWindowState, saveWindowState } = require('./window-state.js');
const {
  canonicalExistingPath,
  getHwnd,
  pathKey,
  resolveBinary,
  spawnTracked,
} = require('./utils.js');

const isDev = !app.isPackaged;

function isAllowedRendererUrl(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (isDev) return url.origin === 'http://localhost:3011' && url.pathname === '/';
  if (url.protocol !== 'file:') return false;
  try {
    const expected = canonicalExistingPath(path.join(__dirname, '..', 'dist', 'index.html'));
    const actual = canonicalExistingPath(fileURLToPath(url));
    return pathKey(actual) === pathKey(expected);
  } catch {
    return false;
  }
}

const TITLEBAR_HEIGHT = 52;
// 창 단추(최소화 · 최대화 · 닫기)는 Windows 가 그린다. 바탕은 비워 화면의 제목 줄 색이 그대로 보인다.
const CHROME = {
  light: { symbolColor: '#19181e', background: '#ffffff' },
  dark: { symbolColor: '#f4f3f1', background: '#151517' },
};

/** 밝은 시작 화면과 어두운 재생 화면에 창 단추 색을 맞춘다. 화면 배율이 바뀌면 높이도 따라간다. */
function applyChrome(theme = state.chromeTheme) {
  state.chromeTheme = theme === 'dark' ? 'dark' : 'light';
  const win = state.mainWindow;
  if (!win || win.isDestroyed()) return;
  const { symbolColor, background } = CHROME[state.chromeTheme];
  win.setTitleBarOverlay({
    color: '#00000000',
    symbolColor,
    height: Math.round(TITLEBAR_HEIGHT * win.webContents.getZoomFactor()),
  });
  win.setBackgroundColor(background);
}

/** 화면 확대. 창이 좁으면 최소 폭(720)만큼 들어갈 때까지만 키우고, 창이 넓어지면 고른 배율로 돌아온다. */
function applyZoom() {
  const win = state.mainWindow;
  if (!win || win.isDestroyed()) return;
  const contents = win.webContents;
  state.zoomLevel ??= contents.getZoomLevel();
  const [width, height] = win.getContentSize();
  const room = Math.max(1, Math.min(width / 700, height / 440));
  const level = Math.min(state.zoomLevel, Math.log(room) / Math.log(1.2));
  if (Math.abs(level - contents.getZoomLevel()) < 0.001) return;
  contents.setZoomLevel(level);
  applyChrome();
}

// 기본 영문 메뉴와 함께 사라지는 단축키 가운데 창을 다루는 것만 남긴다.
function handleWindowKeys(event, input) {
  const win = state.mainWindow;
  if (!win || input.type !== 'keyDown' || input.alt || input.meta) return;
  if (!input.control) {
    if (input.key !== 'F11' || input.shift) return;
    event.preventDefault();
    if (!input.isAutoRepeat) win.setFullScreen(!win.isFullScreen());
    return;
  }
  const key = input.key.toLowerCase();
  const step = { '+': 0.5, '=': 0.5, '-': -0.5, 0: 0 }[key];
  if (step !== undefined) {
    event.preventDefault();
    const now = win.webContents.getZoomLevel();
    state.zoomLevel = step === 0 ? 0 : Math.max(-1, Math.min(2.5, now + step));
    applyZoom();
    syncVideoBounds();
  } else if (!input.shift && (key === 'w' || key === 'm')) {
    event.preventDefault();
    if (key === 'w') win.close();
    else win.minimize();
  }
}

/** 화면이 알려 주는 좌표는 배율이 걸린 값이라 창 좌표로 바꿀 때 곱한다. */
function zoomFactor() {
  return state.mainWindow.webContents.getZoomFactor();
}

function getVideoWindow() {
  if (state.videoWindow && !state.videoWindow.isDestroyed()) return state.videoWindow;
  if (!state.mainWindow) throw new Error('Main window not ready');

  state.videoWindow = new BrowserWindow({
    parent: state.mainWindow,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    focusable: false,
    hasShadow: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: false,
      backgroundThrottling: false,
      devTools: false,
    },
  });
  // Intentionally no loadURL — let mpv have the HWND uncontested. Adding any
  // content (even a data: URL with an empty body) causes Chromium's compositor
  // to actively paint to the HWND and conflict with mpv's --wid drawing.
  // Also intentionally no preload — sandboxed preload on this child window
  // confused Chromium's HWND ownership and made the video not appear.

  // The video window is a pure mpv render surface with no interactive content.
  // Make it click-through so mouse events (click-to-pause, double-click
  // fullscreen, right-click menu, and cursor-move that drives the auto-hide UI)
  // fall through to the React UI in the main window beneath it.
  state.videoWindow.setIgnoreMouseEvents(true);

  state.videoWindow.on('closed', () => {
    state.videoWindow = null;
  });

  return state.videoWindow;
}

function applyVideoVisibility() {
  if (!state.videoWindow || state.videoWindow.isDestroyed()) return;
  const shouldShow = state.desiredVideoVisible &&
    !state.overlayActive &&
    !!state.mainWindow &&
    !state.mainWindow.isDestroyed() &&
    !state.mainWindow.isMinimized();
  state.videoWindow.setOpacity(shouldShow ? 1 : 0);
  if (shouldShow && !state.videoWindow.isVisible()) state.videoWindow.showInactive();
}

function setVideoVisible(visible) {
  state.desiredVideoVisible = !!visible;
  applyVideoVisibility();
}

function syncVideoBounds() {
  if (!state.videoWindow || state.videoWindow.isDestroyed()) return;
  if (!state.mainWindow || state.mainWindow.isDestroyed()) return;
  if (!state.lastVideoBounds) return;
  const mc = state.mainWindow.getContentBounds();
  const b = state.lastVideoBounds;
  const z = zoomFactor();
  state.videoWindow.setBounds({
    x: Math.round(mc.x + b.x * z),
    y: Math.round(mc.y + b.y * z),
    width: Math.max(1, Math.round(b.width * z)),
    height: Math.max(1, Math.round(b.height * z)),
  });
  applyVideoVisibility();
}

// Transparent, click-through, always-on-top overlay used to render the seekbar
// preview thumbnail ABOVE the mpv video window. A plain React element can't do
// this — the mpv window is a separate top-level window that always paints over
// the main window's web content, so any in-page overlay is clipped behind it.
function getPreviewWindow() {
  if (state.previewWindow && !state.previewWindow.isDestroyed()) return state.previewWindow;
  if (!state.mainWindow) throw new Error('Main window not ready');

  const win = new BrowserWindow({
    parent: state.mainWindow,
    width: 200,
    height: 150,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    focusable: false,
    hasShadow: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      devTools: false,
    },
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true); // stack above the (non-always-on-top) mpv window

  const html = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
#wrap{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;box-sizing:border-box}
#t{width:176px;height:99px;object-fit:cover;border-radius:12px;border:2px solid #f4f3f1;box-sizing:border-box;background:#000}
#l{margin-top:5px;padding:2px 10px;border-radius:99px;background:#f4f3f1;color:#19181e;font:700 13px 'Segoe UI','Malgun Gothic',sans-serif}
</style><div id="wrap"><img id="t" alt=""><div id="l"></div></div>`;
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  win.on('closed', () => {
    state.previewWindow = null;
  });
  state.previewWindow = win;
  return win;
}

function showSeekPreview(p) {
  if (!p || !state.mainWindow || state.mainWindow.isDestroyed()) return;
  if (state.overlayActive) return;
  const win = getPreviewWindow();
  const W = 200;
  const H = 150;
  const mc = state.mainWindow.getContentBounds();
  const z = zoomFactor();
  let x = Math.round(mc.x + (Number(p.centerX) || 0) * z - W / 2);
  const y = Math.round(mc.y + (Number(p.bottomY) || 0) * z - H);
  x = Math.max(mc.x, Math.min(x, mc.x + mc.width - W));
  win.setBounds({ x, y, width: W, height: H });

  const hasImg = !!p.dataUrl;
  const js =
    '(function(){var t=document.getElementById("t"),l=document.getElementById("l");' +
    'if(t){t.style.display=' +
    (hasImg ? '"block"' : '"none"') +
    ';' +
    (hasImg ? 't.src=' + JSON.stringify(p.dataUrl) + ';' : '') +
    '}if(l)l.textContent=' +
    JSON.stringify(p.label || '') +
    ';})()';
  win.webContents.executeJavaScript(js).catch(() => {});
  if (!win.isVisible()) win.showInactive();
}

function hideSeekPreview() {
  if (state.previewWindow && !state.previewWindow.isDestroyed() && state.previewWindow.isVisible()) {
    state.previewWindow.hide();
  }
}

// Route a file-open request to the renderer (so recent-files / playlist logic
// stays in one place). Queued until the renderer signals app:rendererReady —
// did-finish-load fires before React effects register their subscriptions, so
// a plain send() could vanish into the void.
function openFileInRenderer(p) {
  if (state.rendererReady && state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.webContents.send('app:open-file', p);
  } else if (!state.pendingOpenPaths.includes(p)) {
    state.pendingOpenPaths.push(p);
  }
}

// 탐색기 · 연결 프로그램이 넘긴 파일을 열지 못했을 때 렌더러의 실패 안내로 보낸다.
function openFailureInRenderer(message) {
  if (state.rendererReady && state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.webContents.send('app:open-failure', message);
  } else if (!state.pendingOpenFailures.includes(message)) {
    state.pendingOpenFailures.push(message);
  }
}

// Forward mpv status to the renderer. Shared so a pre-warmed controller and the
// IPC handlers bind the same callback (ensureMpv only binds onStatus on the
// first call that creates the controller).
function emitStatus(status) {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) {
    state.mainWindow.webContents.send('mpv:status', status);
  }
}

function ensureMpv(onStatus) {
  if (state.mpv) return state.mpv;
  if (state.updateInstalling) throw new Error('업데이트를 설치하는 중이라 지금은 재생할 수 없어요.');
  const mpvPath = resolveBinary('mpv.exe');
  if (!mpvPath) throw new Error('mpv.exe not found in resources/bin');
  const vw = getVideoWindow();
  const wid = getHwnd(vw);

  state.mpv = new MpvController({
    mpvBinary: mpvPath,
    wid,
    onStatus: onStatus || emitStatus,
  });
  return state.mpv;
}

// Pre-spawn mpv (idle) right after launch so the user's first file opens
// instantly instead of waiting for the mpv process cold start. Best-effort:
// any failure just falls back to the old lazy-start path on first open.
async function warmupMpv() {
  if (state.isQuitting) return;
  try {
    await ensureMpv(emitStatus).warmup();
  } catch {
    /* ignore — first open() will start mpv the normal way */
  }
  if (state.isQuitting) return;
  // Touch ffprobe/ffmpeg so their ~200MB binaries are in the OS file cache
  // before the first probe/thumbnail — avoids a cold-start stall on open.
  for (const bin of ['ffprobe.exe', 'ffmpeg.exe']) {
    if (state.isQuitting) return;
    const p = resolveBinary(bin);
    if (!p) continue;
    try {
      const proc = spawnTracked(
        p,
        ['-version'],
        { windowsHide: true, stdio: 'ignore' },
        5_000,
      );
      proc.on('error', () => {});
    } catch {
      /* best-effort */
    }
  }
}

function currentWork() {
  return state.currentJob || state.activeExports > 0 ? state.workId : 0;
}

function createWindowQuitPrompt(win) {
  return createQuitPrompt({
    currentWork,
    showPrompt: (info) => {
      if (!win.isDestroyed()) win.webContents.send('app:exit-ad', info);
    },
    // 화면이 응답하지 않을 때도 진행 중인 작업은 물어보고 나서 중단한다.
    confirmNative: async () => {
      if (win.isDestroyed()) return true;
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        title: '싹싹플레이어',
        message: '작업을 중단하고 종료할까요?',
        detail: '영상을 내보내는 중입니다. 지금 종료하면 만들던 파일은 저장되지 않습니다.',
        buttons: ['계속 작업', '중단하고 종료'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return response === 1;
    },
    close: () => {
      state.exitConfirmed = true;
      if (!win.isDestroyed()) win.close();
    },
  });
}

let windowStateTimer = null;

function windowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function writeWindowState(win) {
  if (!win || win.isDestroyed() || win.isFullScreen()) return;
  saveWindowState(windowStatePath(), { ...win.getNormalBounds(), maximized: win.isMaximized() });
}

function scheduleWindowStateSave(win) {
  if (windowStateTimer) clearTimeout(windowStateTimer);
  windowStateTimer = setTimeout(() => {
    windowStateTimer = null;
    try { writeWindowState(win); } catch (error) { void error; }
  }, 400);
  if (windowStateTimer.unref) windowStateTimer.unref();
}

async function createMainWindow() {
  state.exitConfirmed = false;
  state.rendererReady = false;
  state.overlayActive = false;
  state.desiredVideoVisible = false;
  state.lastVideoBounds = null;

  const savedWindowState = loadWindowState(windowStatePath(), screen.getAllDisplays(), {
    minWidth: 720,
    minHeight: 480,
  });
  state.mainWindow = new BrowserWindow({
    icon: app.isPackaged
      ? path.join(process.resourcesPath, 'brand', 'app.ico')
      : path.join(__dirname, '..', 'resources', 'brand', 'app.ico'),
    x: savedWindowState?.x,
    y: savedWindowState?.y,
    width: savedWindowState?.width ?? 1280,
    height: savedWindowState?.height ?? 800,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: CHROME.light.background,
    title: '싹싹플레이어',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: CHROME.light.symbolColor, height: TITLEBAR_HEIGHT },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Preload only uses contextBridge / ipcRenderer / webUtils — all of
      // which are available inside the sandbox. This gives us the extra OS
      // isolation Chromium provides without losing any functionality.
      sandbox: true,
      devTools: isDev,
    },
  });
  if (savedWindowState?.maximized) state.mainWindow.maximize();

  state.quitPrompt = createWindowQuitPrompt(state.mainWindow);

  state.mainWindow.webContents.on('before-input-event', handleWindowKeys);
  state.mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  state.mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedRendererUrl(targetUrl)) event.preventDefault();
  });
  state.mainWindow.webContents.on('did-start-loading', () => {
    state.rendererReady = false;
    state.navigationGeneration += 1;
    state.approvedOutputPaths.clear();
    state.approvedOutputDirs.clear();
    state.approvedSubtitles.clear();
    state.generatedPaths.clear();
    state.quitPrompt?.reset(); // 새로 로드된 화면에는 이전 팝업이 없다
  });

  // Attach OS shutdown hooks before navigation starts so a shutdown during the
  // initial renderer load cannot be blocked by the later close prompt.
  state.mainWindow.on('query-session-end', () => {
    state.isQuitting = true;
    state.exitConfirmed = true;
    void cleanupApp();
  });
  state.mainWindow.on('session-end', () => {
    state.isQuitting = true;
    state.exitConfirmed = true;
    void cleanupApp();
  });

  state.mainWindow.on('move', () => {
    syncVideoBounds();
    scheduleWindowStateSave(state.mainWindow);
  });
  state.mainWindow.on('resize', () => {
    applyZoom();
    syncVideoBounds();
    scheduleWindowStateSave(state.mainWindow);
  });
  state.mainWindow.on('maximize', () => scheduleWindowStateSave(state.mainWindow));
  state.mainWindow.on('unmaximize', () => scheduleWindowStateSave(state.mainWindow));
  state.mainWindow.on('minimize', () => applyVideoVisibility());
  state.mainWindow.on('restore', syncVideoBounds);
  state.mainWindow.on('focus', () => {
    if (state.overlayActive) return;
    syncVideoBounds();
  });
  state.mainWindow.on('enter-full-screen', () => {
    state.mainWindow?.webContents.send('window:fullscreen', true);
    syncVideoBounds();
    setTimeout(syncVideoBounds, 60);
  });
  state.mainWindow.on('leave-full-screen', () => {
    state.mainWindow?.webContents.send('window:fullscreen', false);
    syncVideoBounds();
    setTimeout(syncVideoBounds, 60);
  });

  if (isDev) {
    await state.mainWindow.loadURL('http://localhost:3011');
    state.mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    await state.mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  state.mainWindow.on('close', (event) => {
    try { writeWindowState(state.mainWindow); } catch (error) { void error; }
    if (state.exitConfirmed || state.isQuitting) return;
    if (!state.quitPrompt.request()) event.preventDefault();
  });

  state.mainWindow.on('closed', () => {
    state.mainWindow = null;
    state.rendererReady = false;
    state.quitPrompt?.reset();
    state.quitPrompt = null;
    if (state.previewWindow && !state.previewWindow.isDestroyed()) {
      state.previewWindow.destroy();
      state.previewWindow = null;
    }
    if (state.videoWindow && !state.videoWindow.isDestroyed()) {
      state.videoWindow.destroy();
      state.videoWindow = null;
    }
  });
}

module.exports = {
  applyChrome,
  createMainWindow,
  currentWork,
  getVideoWindow,
  ensureMpv,
  warmupMpv,
  syncVideoBounds,
  setVideoVisible,
  showSeekPreview,
  hideSeekPreview,
  openFileInRenderer,
  openFailureInRenderer,
};
