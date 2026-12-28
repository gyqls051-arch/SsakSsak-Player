const { app, ipcMain, dialog, shell, protocol, Menu, clipboard, nativeImage, net, ClipboardItem } = require('electron');
const { Blob } = require('node:buffer');
const { fileURLToPath } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const state = require('./state.js');
const { hasPicture, runFfprobe } = require('./ffprobe.js');
const { EVEN_SIZE, TranscodeJob, createTranscodeTask, listPresets, detectEncoders, encQualityArgs } = require('./transcode.js');
const { buildXmpMarkers, saveXmpMarkers } = require('./xmp.js');
const { createExternalOpener } = require('./external-url.js');
const { sendReport } = require('./report-link.js');
const { RELEASE_PAGE_URL, checkForUpdate } = require('./update-check.js');
const { createAppUpdate, assertNotUpdating } = require('./app-update.js');
const updateProduct = require('./update-product.json');
const {
  clearUpdateSuppression,
  isRequiredAlert,
  loadUpdatePrefs,
  setAutoCheckEnabled,
  shouldAutoCheck,
  shouldShowUpdateAlert,
  skipUpdateVersion,
  snoozeUpdateAlerts,
} = require('./update-prefs.js');
const { compareMedia, mediaIdentity } = require('./media-identity.js');
const { getDoubleClickTime } = require('./system-prefs.js');
const { video: VIDEO_EXTS, audio: AUDIO_EXTS } = require('./media-extensions.json');
const SUBTITLE_ENCODINGS = require('./subtitle-encodings.json');
const {
  resolveBinary,
  getCaptureDir,
  formatTimeForFilename,
  sanitizeBasename,
  isPathInsideCaptureDir,
  validateMediaInput,
  listVideoFiles,
  SUBTITLE_EXTS,
  validateSubtitleInput,
  uniquePath,
  FF_PROTOCOL_WHITELIST,
  thumbnailWithFfmpeg,
  waveformWithFfmpeg,
  canonicalExistingPath,
  canonicalOutputPath,
  approvedReplacement,
  assertNotSource,
  assertSidecarTarget,
  commitOutput,
  createTempPath,
  fileIdentity,
  isGeneratedPath,
  pathKey,
  recordGeneratedPath,
  spawnTracked,
  trackOperation,
  writeFileAtomic,
  writeOutput,
} = require('./utils.js');

// Confine a transcode/clip output path to either the capture dir or the
// directory the user explicitly picked via the save dialog. We can't observe
// the dialog here, so we accept any absolute path the user could have chosen,
// but reject traversal and require an absolute, normalized path under an
// existing parent directory. Output extension is constrained to media types.
const ALLOWED_OUTPUT_EXTS = new Set([
  '.mp4', '.mkv', '.mov', '.webm', '.m4v', '.mp3', '.m4a', '.aac', '.wav', '.png',
  '.jpg', '.jpeg', '.gif', '.webp',
]);
// 무손실 잘라내기는 스트림을 그대로 복사하므로 원본과 같은 형식으로 저장한다. 그래서 이 작업에서만
// 원본의 확장자를 더 받는다 (mkv 로 통일하면 mpg · mpeg 는 시각 정보가 빠진 채 복사돼 저장에 실패한다).
function clipCopyExts(input) {
  const ext = path.extname(String(input ?? '')).toLowerCase();
  return VIDEO_EXTS.includes(ext.slice(1)) ? new Set([...ALLOWED_OUTPUT_EXTS, ext]) : ALLOWED_OUTPUT_EXTS;
}
// 영상과 오디오 트랙을 모두 담는다. 자막은 같은 형식으로 저장할 때만 그대로 옮길 수 있다.
// (-map 이 없으면 ffmpeg 가 종류마다 한 트랙만 고른다. V 는 표지 그림을 뺀 영상이다.)
// 소리 파일(.aac · .wav 등)로 저장할 때는 담을 수 있는 트랙을 ffmpeg 가 고르게 둔다.
// 저장 형식이 담지 못하는 트랙이 섞여 있으면 첫 소리 트랙만, 그것도 안 되면 ffmpeg 가 고른 트랙만 담는다.
function clipCopyMaps(input, output) {
  const extOf = (file) => path.extname(file).toLowerCase();
  if (!VIDEO_EXTS.includes(extOf(output).slice(1))) return [[]];
  return [
    ['-map', '0:V?', '-map', '0:a?', ...(extOf(input) === extOf(output) ? ['-map', '0:s?'] : [])],
    ['-map', '0:V?', '-map', '0:a:0?'],
    [],
  ];
}
const MAX_CAPTURE_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_FFMPEG_STDERR_BYTES = 256 * 1024;
const CLIP_TIMEOUT_MS = 60 * 60 * 1_000;

function isPathUnderApprovedDir(pathKeyValue) {
  for (const dirKey of state.approvedOutputDirs) {
    const relative = path.relative(dirKey, pathKeyValue);
    if (relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
      return true;
    }
  }
  return false;
}

function assertOutputExt(resolved, allowedExts) {
  const ext = path.extname(resolved).toLowerCase();
  if (!allowedExts.has(ext)) throw new Error(`허용되지 않은 출력 형식입니다: ${ext || '(확장자 없음)'}`);
}

/**
 * 직접 적은 파일 이름이 Windows 에서 쓸 수 있는 이름인지. 저장은 변환이 다 끝난 뒤에 하므로 미리 막는다.
 * 특히 ':' 뒤는 숨은 스트림 이름이 되어, 저장했다고 나오지만 빈 파일만 보인다.
 */
function assertFileName(name) {
  // eslint-disable-next-line no-control-regex -- 제어문자가 섞인 이름을 거부하는 것이 목적
  if (/[<>:"/\\|?*\x00-\x1f]/.test(name) || /^(?:con|prn|aux|nul|com\d|lpt\d)\s*(?:\.|$)/i.test(name)) {
    throw new Error('파일 이름에 쓸 수 없는 글자나 이름이 있습니다. < > : " / \\ | ? * 를 빼고 다시 적어 주세요');
  }
}

/**
 * 승인된 출력 경로를 { path, replace } 로 바꾼다. 허락은 한 번만 쓴다.
 * replace 는 허락할 때 있던 파일의 식별값이고, 없었으면 null(새 파일로만 저장)이다.
 * 승인한 폴더 안이라는 이유만으로는 기존 파일을 덮어쓰지 않는다.
 */
function takeOutputTarget(output, allowedExts = ALLOWED_OUTPUT_EXTS) {
  const resolved = canonicalOutputPath(output);
  const key = pathKey(resolved);
  const replace = state.approvedOutputPaths.get(key) ?? null;
  const approved = state.approvedOutputPaths.delete(key) || isPathUnderApprovedDir(key);
  assertOutputExt(resolved, allowedExts); // 거부해도 허락이 남지 않게 꺼낸 뒤에 검사한다
  if (!approved) throw new Error('사용자가 승인하지 않은 출력 경로입니다');
  return { path: resolved, replace };
}

// 같은 파일로 두 작업이 동시에 저장하지 못하게 이름을 잡아 둔 채 실행한다.
async function withOutput(target, run) {
  const key = pathKey(target.path);
  if (state.activeOutputs.has(key)) throw new Error('같은 파일로 저장하는 작업이 이미 진행 중입니다');
  state.activeOutputs.add(key);
  try {
    return await run();
  } finally {
    state.activeOutputs.delete(key);
  }
}

// renamed: 작업하는 사이 같은 이름의 파일이 생겨 다른 이름으로 저장했는지.
// backup: 교체하려던 이전 파일이 제자리로 돌아가지 못했을 때만, 지금 있는 위치.
function savedResult(target, saved) {
  return {
    path: saved,
    renamed: pathKey(path.basename(saved)) !== pathKey(path.basename(target.path)),
    ...(target.backup ? { backup: target.backup } : {}),
  };
}

// 네이티브 확인창. mpv 영상 창보다 위에 뜨고, 누른 버튼 번호를 돌려준다.
async function askUser(options) {
  if (!state.mainWindow || state.mainWindow.isDestroyed()) return options.cancelId;
  const { response } = await dialog.showMessageBox(state.mainWindow, {
    type: 'question',
    title: '싹싹플레이어',
    noLink: true,
    ...options,
  });
  return response;
}

// 렌더러가 직접 적어 보낸 출력 경로는 저장 창을 거치지 않았으므로, 새 위치이거나
// 기존 파일을 덮어쓸 때 사용자에게 확인받는다. 허락은 공용 승인 목록에 넣지 않고 돌려준
// { path, replace } 에만 담기므로, 취소 · 실패한 작업의 허락이 다음 작업에 남지 않는다.
// 취소하면 null.
async function confirmOutputTarget(output) {
  const resolved = canonicalOutputPath(output);
  assertOutputExt(resolved, ALLOWED_OUTPUT_EXTS);
  const key = pathKey(resolved);
  const existing = fileIdentity(resolved); // 묻기 전에 본 파일만 덮어쓰도록 기억한다
  const exists = existing !== null;
  const approved = state.approvedOutputPaths.delete(key) || isPathUnderApprovedDir(key);
  if (approved && !exists) return { path: resolved, replace: null };
  const choice = await askUser({
    type: exists ? 'warning' : 'question',
    message: exists ? '같은 이름의 파일이 이미 있습니다' : '이 위치에 저장할까요?',
    detail: exists ? `${resolved}\n\n덮어쓰면 기존 파일은 되돌릴 수 없습니다.` : resolved,
    buttons: [exists ? '덮어쓰기' : '저장하기', '취소'],
    defaultId: exists ? 1 : 0,
    cancelId: 1,
  });
  return choice === 0 ? { path: resolved, replace: existing } : null;
}

function assertTrustedIpcEvent(event) {
  const win = state.mainWindow;
  if (!win || win.isDestroyed() || event.sender !== win.webContents) {
    throw new Error('신뢰할 수 없는 IPC sender입니다');
  }
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('main frame이 아닌 IPC 호출은 허용되지 않습니다');
  }

  let url;
  try {
    url = new URL(event.senderFrame.url);
  } catch {
    throw new Error('잘못된 IPC origin입니다');
  }
  if (!app.isPackaged) {
    if (url.origin !== 'http://localhost:3011') throw new Error('허용되지 않은 IPC origin입니다');
    return;
  }
  if (url.protocol !== 'file:') throw new Error('production에서는 file origin만 허용됩니다');
  const expected = canonicalExistingPath(path.join(__dirname, '..', 'dist', 'index.html'));
  const actual = canonicalExistingPath(fileURLToPath(url));
  if (pathKey(actual) !== pathKey(expected)) throw new Error('허용되지 않은 production 문서입니다');
}

// node-mpv 는 mpv 의 거절을 Error 가 아닌 문자열·일반 객체({errcode, verbose, …})로
// 돌려준다. 그대로 던지면 IPC 경계를 넘으며 '[object Object]' 만 남아 원인을 알 수
// 없으므로, 렌더러로 보내기 전에 반드시 실제 Error 로 바꾼다.
function asError(cause) {
  if (cause instanceof Error) return cause;
  if (typeof cause === 'string' && cause) return new Error(cause);
  if (cause && typeof cause === 'object') {
    const parts = [];
    for (const key of ['errmessage', 'message', 'verbose']) {
      const value = cause[key];
      if (typeof value === 'string' && value) {
        parts.push(value);
        break;
      }
    }
    if (typeof cause.method === 'string' && cause.method) parts.push(`(${cause.method})`);
    if (parts.length) return new Error(parts.join(' '));
    try {
      return new Error(JSON.stringify(cause));
    } catch {
      return new Error('알 수 없는 오류 객체');
    }
  }
  return new Error(String(cause || '알 수 없는 오류'));
}

function secureHandle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedIpcEvent(event);
    if (state.isQuitting) throw new Error('앱 종료 중에는 새 작업을 시작할 수 없습니다');
    return trackOperation(
      Promise.resolve()
        .then(() => handler(event, ...args))
        .catch((cause) => {
          throw asError(cause);
        }),
    );
  });
}

function createCoalescingRunner(label) {
  let active = false;
  let pending = null;
  const start = (entry) => {
    if (state.isQuitting) {
      entry.reject(new Error('앱 종료 중에는 새 미리보기 작업을 시작할 수 없습니다'));
      return;
    }
    active = true;
    Promise.resolve()
      .then(entry.task)
      .then(entry.resolve, entry.reject)
      .finally(() => {
        active = false;
        if (pending) {
          const next = pending;
          pending = null;
          start(next);
        }
      });
  };
  return (task) => new Promise((resolve, reject) => {
    const entry = { task, resolve, reject };
    if (!active) {
      start(entry);
      return;
    }
    if (pending) pending.reject(new Error(`${label} 요청이 더 최신 요청으로 대체되었습니다`));
    pending = entry;
  });
}

/**
 * 구간 작업 세 가지의 공통 검사. 저장 허락을 가장 먼저 꺼내 쓰므로, 뒤의 검사에서 거부돼도
 * 허락이 남지 않는다.
 */
function prepareClip(params, allowedExts) {
  if (!params || !params.output) throw new Error('입력/출력 경로 누락');
  const target = takeOutputTarget(params.output, allowedExts);
  if (!params.input) throw new Error('입력/출력 경로 누락');
  const ffmpegBin = resolveBinary('ffmpeg.exe');
  if (!ffmpegBin) throw new Error('ffmpeg.exe not found in resources/bin');
  const safeInput = validateMediaInput(params.input);
  assertNotSource(safeInput, target.path);
  const start = Number(params.start);
  const end = Number(params.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    throw new Error('잘못된 시작/끝 시각');
  }
  return { ffmpegBin, safeInput, target, start, end };
}

// 준비 단계(인코더 조사)부터 '작업 중'으로 세어, 그때 종료해도 경고가 나오게 한다.
function runExport(target, run) {
  return withOutput(target, async () => {
    assertNotUpdating(state);
    state.activeExports += 1;
    state.workId += 1;
    try {
      return savedResult(target, await run());
    } finally {
      state.activeExports -= 1;
    }
  });
}

/**
 * ffmpeg 는 구간에 영상을 한 장면도 담지 못해도 성공으로 끝난다(구간이 영상 끝을 지났거나, ts · mts 처럼
 * 앞 키프레임으로 돌아가지 못하는 형식의 짧은 구간). 소리만 남은 파일을 저장했다고 알리지 않게 막는다.
 */
async function assertHasPicture(input, output, progress) {
  if (AUDIO_EXTS.includes(path.extname(output).toLowerCase().slice(1))) return; // 소리 파일에는 장면이 없는 것이 맞다
  const ffprobeBin = resolveBinary('ffprobe.exe');
  if (!ffprobeBin || !progress.includes('progress=end') || /^frame=\s*[1-9]/m.test(progress)) return;
  // 그대로 복사할 때는 ffmpeg 가 장면 수를 알려 주지 않을 수 있어 결과 파일을 직접 본다.
  if (!/^frame=/m.test(progress) && (await hasPicture(ffprobeBin, output).catch(() => true))) return;
  if (await hasPicture(ffprobeBin, input).catch(() => false)) {
    throw new Error('이 구간에는 저장할 수 있는 영상 장면이 없습니다. 구간을 더 길게 잡거나 재인코딩으로 내보내 주세요');
  }
}

async function runFfmpegAtomic(ffmpegBin, argsForOutput, target, label, input) {
  if (state.isQuitting) throw new Error('앱 종료 중에는 새 작업을 시작할 수 없습니다');
  const tempPath = createTempPath(target.path);
  try {
    let progress = '';
    await new Promise((resolve, reject) => {
      const proc = spawnTracked(
        ffmpegBin,
        ['-progress', 'pipe:1', ...argsForOutput(tempPath)],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
        CLIP_TIMEOUT_MS,
      );
      proc.stdout.on('data', (chunk) => { progress = (progress + chunk.toString('utf8')).slice(-4_096); });
      let stderr = '';
      let settled = false;
      const rejectOnce = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      proc.stderr.on('data', (chunk) => {
        if (stderr.length < MAX_FFMPEG_STDERR_BYTES) {
          stderr += chunk.toString('utf8').slice(0, MAX_FFMPEG_STDERR_BYTES - stderr.length);
        }
      });
      proc.on('error', rejectOnce);
      proc.on('close', (code) => {
        if (settled) return;
        if (proc.ssakssakTimedOut) {
          rejectOnce(new Error(`${label} 실행 시간이 초과되었습니다`));
        } else if (code === 0) {
          settled = true;
          resolve();
        } else {
          const error = new Error(`${label} exited ${code}: ${stderr.trim().slice(-500)}`);
          error.unsupportedTracks = stderr.includes('Could not write header'); // 아직 아무것도 저장하기 전이다
          rejectOnce(error);
        }
      });
    });
    await assertHasPicture(input, tempPath, progress);
    if (state.isQuitting) throw new Error('앱 종료 중이라 저장을 중단했습니다');
    return recordGeneratedPath(await commitOutput(tempPath, target));
  } catch (error) {
    await fs.promises.unlink(tempPath).catch(() => {});
    throw error;
  }
}
const {
  applyChrome,
  ensureMpv,
  getVideoWindow,
  syncVideoBounds,
  setVideoVisible,
  showSeekPreview,
  hideSeekPreview,
} = require('./windows.js');

function registerProtocols() {
  protocol.handle('offcut-cap', async (request) => {
    try {
      const url = new URL(request.url);
      const decoded = decodeURIComponent(url.pathname).replace(/^\//, '');
      const canonical = canonicalExistingPath(decoded);
      if (!isPathInsideCaptureDir(canonical)) {
        return new Response(null, { status: 403 });
      }
      const data = await fs.promises.readFile(canonical);
      const ext = path.extname(canonical).toLowerCase();
      const contentType = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
      return new Response(data, {
        headers: { 'Content-Type': contentType, 'Cache-Control': 'no-cache' },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function registerIpc() {
  // ---------- Dialogs ----------
  // 시크릿 모드에서는 Windows 의 '최근 문서'에도 남기지 않는다.
  const openProperties = (kind, opts) => (opts?.secret === true ? [kind, 'dontAddToRecent'] : [kind]);
  secureHandle('dialog:openVideo', async (_evt, opts) => {
    if (!state.mainWindow) return null;
    const result = await dialog.showOpenDialog(state.mainWindow, {
      title: '영상 파일 선택',
      properties: openProperties('openFile', opts),
      filters: [
        {
          name: 'Video',
          extensions: VIDEO_EXTS,
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  secureHandle('dialog:openSubtitle', async (_evt, opts) => {
    if (!state.mainWindow) return null;
    const result = await dialog.showOpenDialog(state.mainWindow, {
      title: '자막 파일 선택',
      properties: openProperties('openFile', opts),
      filters: [{ name: 'Subtitle', extensions: SUBTITLE_EXTS }],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const subtitle = validateSubtitleInput(result.filePaths[0]);
    state.approvedSubtitles.add(pathKey(subtitle));
    return subtitle;
  });

  secureHandle('dialog:saveFile', async (_evt, opts) => {
    if (!state.mainWindow) return null;
    const openedAt = Date.now();
    const result = await dialog.showSaveDialog(state.mainWindow, opts || {});
    if (result.canceled || !result.filePath) return null;
    const approved = canonicalOutputPath(result.filePath);
    // 창을 열기 전부터 있던 파일을 골랐다면 저장 창이 덮어쓰기를 확인받은 것이다. 그 파일만
    // 교체한다. 창이 떠 있는 동안이나 닫힌 직후에 생긴 파일은 교체하지 않고 새 이름으로 저장한다.
    state.approvedOutputPaths.set(pathKey(approved), approvedReplacement(approved, openedAt));
    return approved;
  });

  // Open a folder and return its playable video files (for the playlist view).
  secureHandle('folder:open', async (_evt, opts) => {
    if (!state.mainWindow) return null;
    const result = await dialog.showOpenDialog(state.mainWindow, {
      title: '폴더 열기',
      properties: openProperties('openDirectory', opts),
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const folder = result.filePaths[0];
    return { folder, files: await listVideoFiles(folder) };
  });

  // 폴더에 지금 있는 영상. 폴더를 읽을 수 없으면 null — 목록은 화면 쪽이 그대로 지킨다.
  // 경로는 저장된 목록과 비교할 수 있도록 받은 표기를 그대로 쓴다.
  secureHandle('playlist:scan', async (_evt, folder) => {
    if (typeof folder !== 'string' || folder.length > 4096 || !path.isAbsolute(folder)) {
      throw new Error('폴더 경로가 올바르지 않습니다');
    }
    return listVideoFiles(folder).catch(() => null);
  });

  secureHandle('dialog:chooseDirectory', async (_evt, defaultPath) => {
    if (!state.mainWindow) return null;
    const result = await dialog.showOpenDialog(state.mainWindow, {
      title: '폴더 선택',
      defaultPath: defaultPath || undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const approved = canonicalExistingPath(result.filePaths[0]);
    state.approvedOutputDirs.add(pathKey(approved));
    return approved;
  });

  // ---------- mpv ----------
  const onStatus = (status) => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) {
      state.mainWindow.webContents.send('mpv:status', status);
    }
  };

  secureHandle('mpv:open', async (_evt, filePath) => {
    const safeInput = validateMediaInput(filePath);
    return ensureMpv(onStatus).open(safeInput);
  });
  secureHandle('mpv:identity', (_evt, loadId) => state.mpv?.identityOf(loadId) ?? null);
  secureHandle('mpv:command', async (_evt, command, ...args) => {
    if (command === 'addSub') {
      // 사용자가 열기 창에서 고른 자막만, 여는 순간에도 여전히 그 파일일 때 mpv 에 넘긴다.
      const subtitle = validateSubtitleInput(args[0]);
      if (!state.approvedSubtitles.has(pathKey(subtitle))) throw new Error('열기 창에서 고르지 않은 자막입니다');
      return ensureMpv(onStatus).command('addSub', subtitle);
    }
    return ensureMpv(onStatus).command(command, ...args);
  });

  // 지금 재생 중인 영상과 예전 기록의 영상이 같은 내용인지 끝까지 비교한다. 재생과 따로 돌고,
  // 새로 부르거나 다른 파일을 열면 앞의 비교는 취소된다.
  let comparing = null;
  secureHandle('media:compare', async (_evt, previous) => {
    comparing?.abort();
    const abort = new AbortController();
    comparing = abort;
    const current = state.mpv?.lastStatus.filename;
    const previousPath = previous?.path;
    if (!current || typeof previousPath !== 'string' || !path.isAbsolute(previousPath)) return 'unknown';
    const watch = setInterval(() => {
      if (state.isQuitting || state.mpv?.lastStatus.filename !== current) abort.abort();
    }, 200);
    try {
      // 이전 경로에 그새 다른 파일이 놓였으면 기록을 남긴 영상은 거기에 없는 것이다.
      const there = await mediaIdentity(previousPath, { signal: abort.signal });
      if (there && (there.videoId !== previous.videoId || (previous.stamp !== null && there.stamp !== previous.stamp))) {
        return 'missing';
      }
      return await compareMedia(current, previousPath, { signal: abort.signal });
    } finally {
      clearInterval(watch);
      if (comparing === abort) comparing = null;
    }
  });
  secureHandle('mpv:getTracks', async () => ensureMpv(onStatus).getTracks());
  secureHandle('mpv:setProperty', async (_evt, name, value) => ensureMpv(onStatus).setProperty(name, value));
  secureHandle('mpv:setABLoop', async (_evt, inPoint, outPoint) => ensureMpv(onStatus).setABLoop(inPoint, outPoint));
  secureHandle('mpv:getProperty', async (_evt, name) => ensureMpv(onStatus).getProperty(name));

  // ---------- Window ----------
  // Right-click context menu over the video. Built as a native OS menu so it
  // renders ABOVE the mpv child window (a React menu would be hidden behind it).
  // Each item just forwards an action id to the renderer, which reuses its
  // existing handlers — keeping all app logic in one place.
  secureHandle('window:showVideoMenu', async (_evt, ctx) => {
    if (!state.mainWindow || state.mainWindow.isDestroyed()) return;
    const c = ctx || {};
    const send = (action) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send('menu:action', action);
      }
    };
    const mpvCtl = ensureMpv(onStatus);
    const tracks = await mpvCtl.getTracks().catch(() => []);
    const chapterList = await mpvCtl
      .getProperty('chapter-list')
      .then((l) => (Array.isArray(l) ? l : []))
      .catch(() => []);
    const audio = tracks.filter((t) => t.type === 'audio');
    const subs = tracks.filter((t) => t.type === 'sub');
    const trackLabel = (t) => `${t.lang ? `[${t.lang}] ` : ''}${t.title || t.codec || '트랙 ' + t.id}`;

    const trackItems = [];
    if (audio.length > 1) {
      trackItems.push({
        label: '오디오 트랙',
        submenu: audio.map((t) => ({
          label: trackLabel(t),
          type: 'checkbox',
          checked: t.selected,
          click: () => send('audio:' + t.id),
        })),
      });
    }
    trackItems.push({
      label: '자막',
      submenu: [
        { label: '끄기', type: 'checkbox', checked: !subs.some((s) => s.selected), click: () => send('sub:no') },
        ...subs.map((t) => ({
          label: trackLabel(t),
          type: 'checkbox',
          checked: t.selected,
          click: () => send('sub:' + t.id),
        })),
        { type: 'separator' },
        { label: '자막 파일 불러오기…', click: () => send('loadSub') },
        {
          label: '글자 인코딩',
          submenu: SUBTITLE_ENCODINGS.map((e) => ({
            label: e.label,
            type: 'checkbox',
            checked: e.id === c.encoding,
            click: () => send('subcodepage:' + e.id),
          })),
        },
      ],
    });
    trackItems.push({
      label: '동기화',
      submenu: [
        { label: '자막 싱크 −0.1s (Z)', click: () => send('subdelay:-0.1') },
        { label: '자막 싱크 +0.1s (Shift+Z)', click: () => send('subdelay:+0.1') },
        { label: '자막 싱크 리셋 (Alt+Z)', click: () => send('subdelay:0') },
        { type: 'separator' },
        { label: '오디오 싱크 −0.1s (D)', click: () => send('audiodelay:-0.1') },
        { label: '오디오 싱크 +0.1s (Shift+D)', click: () => send('audiodelay:+0.1') },
        { label: '오디오 싱크 리셋 (Alt+D)', click: () => send('audiodelay:0') },
      ],
    });
    trackItems.push({
      label: '자막 크기',
      submenu: [0.75, 1, 1.25, 1.5].map((v) => ({
        label: `${Math.round(v * 100)}%`,
        click: () => send('subscale:' + v),
      })),
    });
    trackItems.push({
      label: '화면',
      submenu: [
        { label: '90° 회전', click: () => send('rotate') },
        { type: 'separator' },
        { label: '비율: 자동', click: () => send('aspect:-1') },
        { label: '비율: 16:9', click: () => send('aspect:16:9') },
        { label: '비율: 4:3', click: () => send('aspect:4:3') },
        { type: 'separator' },
        { label: '확대 +', click: () => send('zoom:+') },
        { label: '축소 −', click: () => send('zoom:-') },
        { label: '줌 리셋', click: () => send('zoom:0') },
      ],
    });
    if (chapterList.length > 0) {
      const fmt = (sec) => {
        const s = Math.max(0, Number(sec) || 0);
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const ss = Math.floor(s % 60);
        const p = (n) => String(n).padStart(2, '0');
        return h > 0 ? `${h}:${p(m)}:${p(ss)}` : `${m}:${p(ss)}`;
      };
      trackItems.push({
        label: '챕터',
        submenu: chapterList.map((ch, i) => ({
          label: `${fmt(ch.time)}  ${ch.title || `챕터 ${i + 1}`}`,
          click: () => send('seekto:' + (Number(ch.time) || 0)),
        })),
      });
    }

    const template = [
      { label: c.paused ? '재생 (Space)' : '일시정지 (Space)', click: () => send('togglePause') },
      { label: '이전 프레임 (←)', click: () => send('frameBackStep') },
      { label: '다음 프레임 (→)', click: () => send('frameStep') },
      { type: 'separator' },
      ...trackItems,
      { type: 'separator' },
      { label: '현재 프레임 캡처 (S)', click: () => send('capture') },
      { label: '현재 프레임 클립보드 복사', click: () => send('copyFrame') },
      { label: '현재 위치에 메모 (N)', click: () => send('addNote') },
      { label: '구간 시작점 (I)', click: () => send('setIn') },
      { label: '구간 끝점 (O)', click: () => send('setOut') },
      { label: '구간 무손실 잘라내기', enabled: !!c.canExtract, click: () => send('extractClip') },
      { label: '구간 내보내기 (재인코딩·정확)', enabled: !!c.canExtract, click: () => send('exportClip') },
      { label: '구간 GIF/WebP로 내보내기', enabled: !!c.canExtract, click: () => send('exportGif') },
      { type: 'separator' },
      { label: '전체 화면 (Enter)', click: () => send('fullscreen') },
      { label: '파일 열기… (Ctrl+O)', click: () => send('open') },
    ];
    Menu.buildFromTemplate(template).popup({ window: state.mainWindow });
  });

  // 재생 막대의 자막 단추. 우클릭 메뉴와 같은 동작을 네이티브 메뉴로 보여 준다.
  secureHandle('window:showSubtitleMenu', async (_evt, ctx) => {
    if (!state.mainWindow || state.mainWindow.isDestroyed()) return;
    const c = ctx || {};
    const send = (action) => {
      if (state.mainWindow && !state.mainWindow.isDestroyed()) {
        state.mainWindow.webContents.send('menu:action', action);
      }
    };
    const template = [
      { label: '자막 파일 불러오기…', click: () => send('loadSub') },
      { type: 'separator' },
      { label: '글자가 깨질 때 인코딩', enabled: false },
      ...SUBTITLE_ENCODINGS.map((e) => ({
        label: e.label,
        type: 'checkbox',
        checked: e.id === c.encoding,
        click: () => send('subcodepage:' + e.id),
      })),
    ];
    Menu.buildFromTemplate(template).popup({ window: state.mainWindow });
  });

  secureHandle('window:toggleFullscreen', () => {
    if (!state.mainWindow) return false;
    const next = !state.mainWindow.isFullScreen();
    state.mainWindow.setFullScreen(next);
    return next;
  });
  secureHandle('window:isFullscreen', () => !!state.mainWindow?.isFullScreen());
  secureHandle('window:getDoubleClickTime', () => getDoubleClickTime());

  secureHandle('window:setTheme', (_evt, theme) => applyChrome(theme));

  // 항상 위. mpv 비디오 창·프리뷰 창은 mainWindow 소유(owned)라 따라온다.
  secureHandle('window:setAlwaysOnTop', (_evt, flag) => {
    if (!state.mainWindow || state.mainWindow.isDestroyed()) return false;
    state.mainWindow.setAlwaysOnTop(!!flag);
    return state.mainWindow.isAlwaysOnTop();
  });

  // ---------- Video child window ----------
  secureHandle('video:setBounds', (_evt, bounds) => {
    if (!bounds || typeof bounds.width !== 'number') return;
    if (bounds.width < 10 || bounds.height < 10) return;
    state.lastVideoBounds = bounds;
    getVideoWindow();
    setVideoVisible(true);
    syncVideoBounds();
  });
  secureHandle('video:hide', () => setVideoVisible(false));
  secureHandle('video:setOverlayActive', (_evt, active) => {
    state.overlayActive = !!active;
    if (state.overlayActive) hideSeekPreview();
    syncVideoBounds();
  });

  // Seekbar hover preview, rendered in a transparent overlay window so it sits
  // above the mpv video window instead of being clipped behind it.
  secureHandle('preview:overlayShow', (_evt, params) => showSeekPreview(params));
  secureHandle('preview:overlayHide', () => hideSeekPreview());

  // ---------- Capture ----------
  // Read the current source path / time / frame / name from mpv. Shared by the
  // disk capture and the clipboard copy.
  async function readCurrentFrame() {
    const m = ensureMpv(onStatus);
    let sourceName = 'capture';
    let inputPath = null;
    let timePos = 0;
    let frame = null;
    try {
      const fn = await m.getProperty('filename/no-ext');
      if (fn && typeof fn === 'string') sourceName = sanitizeBasename(fn);
    } catch { /* keep default */ }
    try {
      const p = await m.getProperty('path');
      if (p && typeof p === 'string') inputPath = p;
    } catch { /* caller will throw below */ }
    try {
      const t = await m.getProperty('time-pos');
      timePos = Number(t) || 0;
    } catch { /* timePos stays 0 */ }
    try {
      const f = await m.getProperty('estimated-frame-number');
      const n = Number(f);
      if (Number.isFinite(n)) frame = n;
    } catch { /* frame stays null */ }
    if (!inputPath) throw new Error('현재 재생 중인 영상 경로를 찾을 수 없습니다');
    return { sourceName, inputPath, timePos, frame };
  }

  // 화면 저장이 끝나기 전에 앱 안 업데이트가 mpv 를 끝내지 못하게 센다(app-update.js 의 busyReasonOf).
  async function counted(work) {
    assertNotUpdating(state);
    state.capturing += 1;
    try {
      return await work();
    } finally {
      state.capturing -= 1;
    }
  }

  // Capture via mpv's native screenshot-to-file so the saved image is exactly
  // the frame mpv is displaying (an ffmpeg re-decode can land ±1 frame off).
  secureHandle('capture:now', (_evt, opts) => counted(() => captureNow(opts)));
  async function captureNow(opts) {
    const ext = opts && opts.format === 'jpg' ? 'jpg' : 'png';
    const m = ensureMpv(onStatus);
    // Metadata first (the filename embeds the timecode), then the shot itself.
    const { sourceName, inputPath, timePos, frame } = await readCurrentFrame();
    const preferredPath = path.join(
      getCaptureDir(),
      `${sourceName}_${formatTimeForFilename(timePos)}.${ext}`,
    );
    let outPath;
    const tempPath = createTempPath(preferredPath);
    try {
      // mpv 는 쓰기 실패를 'error running command' 처럼 원인 없이만 알려 준다.
      // 같은 위치에 직접 써 보고 EACCES·ENOSPC 같은 실제 원인을 먼저 얻는다.
      const probe = await fs.promises.open(tempPath, 'w').catch((error) => error);
      if (probe instanceof Error) throw probe;
      await probe.close();
      await fs.promises.unlink(tempPath);
      await m.screenshotToFile(tempPath);
      outPath = await commitOutput(tempPath, { path: preferredPath, replace: null });
    } catch (error) {
      await fs.promises.unlink(tempPath).catch(() => {});
      throw error;
    }
    recordGeneratedPath(outPath);
    // 여기서 다시 읽으면 느린 디스크에서 캡처가 늦어진다. 열 때 읽은 값을 쓴다.
    const playing = m.lastStatus?.filename && pathKey(m.lastStatus.filename) === pathKey(inputPath) ? m.lastStatus : null;
    return {
      path: outPath,
      videoPath: playing?.filename ?? inputPath,
      videoId: playing?.videoId ?? null,
      stamp: playing?.videoStamp ?? null,
      time: timePos,
      frame,
    };
  }

  // Electron 45 replaced the old synchronous clipboard.writeImage with the
  // async W3C-style clipboard.write([ClipboardItem]). Keep the legacy path for
  // older runtimes, but prefer the MIME-based API when it is present.
  async function writeClipboardImage(img) {
    const png = img.toPNG();
    if (!png || png.length === 0) throw new Error('클립보드 이미지 생성 실패');
    if (typeof clipboard.write === 'function' && typeof ClipboardItem === 'function') {
      const item = new ClipboardItem({
        'image/png': new Blob([png], { type: 'image/png' }),
      });
      await clipboard.write([item]);
      return;
    }
    if (typeof clipboard.writeImage === 'function') {
      clipboard.writeImage(img);
      return;
    }
    throw new Error('이 Electron 버전에서 이미지 클립보드를 지원하지 않습니다');
  }

  // Copy the current frame straight to the OS clipboard (no disk file kept).
  secureHandle('capture:copyCurrent', () => counted(copyCurrentFrame));
  async function copyCurrentFrame() {
    const m = ensureMpv(onStatus);
    await readCurrentFrame(); // throws if nothing is playing
    // 이름이 겹칠 수 없게 이번에만 쓰는 폴더를 새로 만들고, 그 폴더만 지운다.
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ssakssak-clip-'));
    const tmp = path.join(dir, 'frame.png');
    try {
      await m.screenshotToFile(tmp);
      const img = nativeImage.createFromPath(tmp);
      if (img.isEmpty()) throw new Error('클립보드 이미지 생성 실패');
      await writeClipboardImage(img);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
    return { ok: true };
  }

  secureHandle('capture:readDataUrl', async (_evt, p) => {
    const canonical = canonicalExistingPath(p);
    if (!isPathInsideCaptureDir(canonical)) throw new Error('허용되지 않은 경로입니다');
    const stat = await fs.promises.stat(canonical);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_CAPTURE_IMAGE_BYTES) {
      throw new Error('이미지를 읽을 수 없습니다');
    }
    const data = await fs.promises.readFile(canonical);
    const isPng = data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpeg = data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    if (!isPng && !isJpeg) throw new Error('PNG/JPG 캡처만 읽을 수 있습니다');
    const mime = isPng ? 'image/png' : 'image/jpeg';
    return `data:${mime};base64,${data.toString('base64')}`;
  });

  // Copy an existing capture PNG/JPG to the clipboard.
  secureHandle('capture:copyFile', async (_evt, p) => {
    const canonical = canonicalExistingPath(p);
    if (!isPathInsideCaptureDir(canonical)) throw new Error('허용되지 않은 경로입니다');
    const img = nativeImage.createFromPath(canonical);
    if (img.isEmpty()) throw new Error('이미지를 읽을 수 없습니다');
    await writeClipboardImage(img);
    return { ok: true };
  });

  // Start a native OS drag of a capture file so it can be dropped into other
  // apps (Premiere, Photoshop, Explorer, chat windows, …).
  secureHandle('capture:startDrag', (evt, p) => {
    let canonical;
    try { canonical = canonicalExistingPath(p); } catch { throw new Error('캡처 파일을 찾을 수 없습니다'); }
    if (!isPathInsideCaptureDir(canonical)) throw new Error('허용되지 않은 경로입니다');
    let icon = nativeImage.createFromPath(canonical);
    if (icon.isEmpty()) {
      // startDrag requires a non-empty icon; fall back to a 1px transparent one.
      icon = nativeImage.createEmpty();
    } else {
      icon = icon.resize({ width: 128 });
    }
    evt.sender.startDrag({ file: canonical, icon });
  });

  // Write a base64 data URL (PNG) to a path the user picked — used by the
  // contact-sheet export.
  secureHandle('capture:saveImage', async (_evt, dataUrl, outPath) => {
    const target = takeOutputTarget(outPath, new Set(['.png', '.jpg', '.jpeg']));
    if (typeof dataUrl !== 'string' || dataUrl.length > Math.ceil(MAX_CAPTURE_IMAGE_BYTES * 4 / 3) + 128) {
      throw new Error('이미지 데이터가 허용 크기를 초과했습니다');
    }
    const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/s.exec(dataUrl);
    if (!match) throw new Error('잘못된 이미지 데이터입니다');
    const data = Buffer.from(match[2], 'base64');
    if (data.length === 0 || data.length > MAX_CAPTURE_IMAGE_BYTES) {
      throw new Error('이미지 데이터가 허용 크기를 초과했습니다');
    }
    const isPng = data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpeg = data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    const ext = path.extname(target.path).toLowerCase();
    if ((match[1] === 'png' && (!isPng || ext !== '.png')) ||
        (match[1] === 'jpeg' && (!isJpeg || !['.jpg', '.jpeg'].includes(ext)))) {
      throw new Error('이미지 형식과 출력 확장자가 일치하지 않습니다');
    }
    return withOutput(target, async () =>
      savedResult(target, recordGeneratedPath(await writeOutput(target, data))));
  });

  secureHandle('capture:getDir', () => getCaptureDir());
  secureHandle('capture:setDir', async (_evt, dir) => {
    if (!dir || typeof dir !== 'string') return null;
    const canonical = canonicalExistingPath(dir);
    if (!state.approvedOutputDirs.has(pathKey(canonical))) {
      throw new Error('폴더 선택 창에서 승인되지 않은 캡처 경로입니다');
    }
    state.captureDir = canonical;
    return state.captureDir;
  });
  secureHandle('capture:reveal', async (_evt, p) => {
    const canonical = canonicalExistingPath(p);
    if (!isPathInsideCaptureDir(canonical) && !isGeneratedPath(canonical)) {
      throw new Error('허용되지 않은 경로입니다');
    }
    shell.showItemInFolder(canonical);
    return null;
  });

  // ---------- ffprobe ----------
  secureHandle('ffprobe:info', async (_evt, filePath) => {
    const ffprobeBin = resolveBinary('ffprobe.exe');
    if (!ffprobeBin) throw new Error('ffprobe.exe not found in resources/bin');
    const safeInput = validateMediaInput(filePath);
    return runFfprobe(ffprobeBin, safeInput);
  });

  // ---------- Transcode ----------
  secureHandle('transcode:presets', () => listPresets());
  async function runTranscode(params, task) {
    const stopped = () => task.cancelled || state.isQuitting;
    const ffmpegBin = resolveBinary('ffmpeg.exe');
    if (!ffmpegBin) throw new Error('ffmpeg.exe not found in resources/bin');
    if (!params.input || !params.output || !params.presetKey) throw new Error('필수 파라미터 누락');
    assertFileName(path.basename(params.output));
    const safeInput = validateMediaInput(params.input);
    assertNotSource(safeInput, params.output);
    const target = await confirmOutputTarget(params.output);
    if (!target || stopped()) return { cancelled: true };
    assertNotSource(safeInput, target.path); // 묻는 사이 이름이 원본으로 바뀌었을 수 있다

    return withOutput(target, async () => {
      const encoders = await detectEncoders(ffmpegBin, task);
      if (stopped()) return { cancelled: true };

      const { jobId } = task;
      const sendProgress = (p) => {
        if (state.mainWindow && !state.mainWindow.isDestroyed()) {
          state.mainWindow.webContents.send('transcode:progress', { jobId, ...p });
        }
      };
      const job = new TranscodeJob({
        ffmpegBin,
        input: safeInput,
        output: target.path,
        replace: target.replace,
        presetKey: params.presetKey,
        duration: params.duration || 0,
        inputBitrate: params.inputBitrate || 0,
        encoders,
        onProgress: sendProgress,
        onCommitting: () => sendProgress({ seconds: params.duration || 0, ratio: 1, committing: true }),
      });
      task.job = job;
      try {
        const saved = await job.run();
        const { path: output, ...rest } = savedResult({ ...target, backup: job.target?.backup }, saved);
        return { jobId, output, ...rest, ...(job.warning ? { warning: job.warning } : {}) };
      } catch (error) {
        if (job.cancelled) return { cancelled: true };
        throw error;
      }
    });
  }
  secureHandle('transcode:start', async (_evt, params) => {
    if (state.currentJob) throw new Error('이미 진행 중인 트랜스코딩이 있습니다');
    assertNotUpdating(state);
    const task = createTranscodeTask();
    state.currentJob = task;
    state.workId += 1;
    try {
      return await runTranscode(params, task);
    } finally {
      state.currentJob = null;
    }
  });
  // 취소가 실제로 받아들여졌을 때만 true. 파일을 저장하는 단계에 들어갔거나 이미 끝났으면 false.
  secureHandle('transcode:cancel', () => state.currentJob?.cancel() ?? false);

  // ---------- Markers (Premiere XMP) ----------
  secureHandle('markers:exportXmp', async (_evt, params) => {
    if (!params || !params.videoPath || !Array.isArray(params.captures)) {
      throw new Error('영상 경로 또는 캡처 정보 누락');
    }
    if (params.captures.length === 0) throw new Error('내보낼 캡처가 없습니다');
    // 지금 재생 중인 원본만 허용하고, 링크는 실제 파일 위치로 풀어 그 경로를 보여 준다.
    const resolveSource = () => {
      const requested = canonicalExistingPath(validateMediaInput(params.videoPath));
      const playing = state.mpv?.lastStatus.filename;
      if (!playing || pathKey(canonicalExistingPath(playing)) !== pathKey(requested)) {
        throw new Error('지금 재생 중인 영상이 아니라서 마커를 저장할 수 없습니다');
      }
      return requested;
    };
    const saved = await saveXmpMarkers({
      resolveSource,
      content: buildXmpMarkers(params.captures, params.fps || 30),
      identify: fileIdentity,
      uniquePath,
      ask: askUser,
      verify: assertSidecarTarget,
      write: (target, content, commitOptions) =>
        writeFileAtomic(target, content, { encoding: 'utf8' }, commitOptions),
    });
    return saved && recordGeneratedPath(saved);
  });

  // ---------- Notes export (text formats) ----------
  secureHandle('notes:exportText', async (_evt, content, outPath) => {
    if (typeof content !== 'string') throw new Error('내보낼 내용이 없습니다');
    const target = takeOutputTarget(outPath, new Set(['.txt', '.csv', '.srt', '.md']));
    return withOutput(target, async () =>
      savedResult(target, recordGeneratedPath(await writeOutput(target, content, { encoding: 'utf8' }))));
  });

  // ---------- Lossless clip extract ----------
  secureHandle('clip:extract', async (_evt, params) => {
    const { ffmpegBin, safeInput, target, start, end } = prepareClip(params, clipCopyExts(params?.input));

    const extract = (maps) => runFfmpegAtomic(ffmpegBin, (tempPath) => [
      '-y',
      '-loglevel', 'error',
      ...FF_PROTOCOL_WHITELIST,
      '-ss', start.toFixed(3),
      '-to', end.toFixed(3),
      '-i', safeInput,
      ...maps,
      '-c', 'copy',
      '-avoid_negative_ts', 'make_zero',
      tempPath,
    ], target, 'ffmpeg clip', safeInput);

    return runExport(target, async () => {
      const choices = clipCopyMaps(safeInput, target.path);
      for (;;) {
        try {
          return await extract(choices.shift());
        } catch (error) {
          if (!error.unsupportedTracks || choices.length === 0) throw error;
        }
      }
    });
  });

  // ---------- Clip export (re-encode, frame-accurate) ----------
  // Unlike clip:extract (-c copy, fast but cuts on keyframes), this re-encodes
  // the In/Out range to a universally-playable H.264 MP4 with exact endpoints.
  secureHandle('clip:export', async (_evt, params) => {
    const { ffmpegBin, safeInput, target, start, end } = prepareClip(params, new Set(['.mp4']));
    const dur = end - start;

    return runExport(target, async () => {
      const [enc] = await detectEncoders(ffmpegBin);
      return runFfmpegAtomic(ffmpegBin, (tempPath) => [
        '-y',
        '-loglevel', 'error',
        ...FF_PROTOCOL_WHITELIST,
        '-ss', start.toFixed(3),
        '-i', safeInput,
        '-t', dur.toFixed(3),
        '-vf', EVEN_SIZE,
        '-c:v', enc,
        ...encQualityArgs(enc, 20),
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-movflags', '+faststart',
        tempPath,
      ], target, 'ffmpeg export', safeInput);
    });
  });

  // ---------- GIF/WebP clip export ----------
  // In/Out 구간을 짧은 애니메이션으로 (디스코드/슬랙 첨부용). GIF는 palettegen/
  // paletteuse 2단 필터를 한 커맨드로, WebP는 libwebp 무한 루프.
  const GIF_MAX_SEC = 30;
  secureHandle('clip:gif', async (_evt, params) => {
    const { ffmpegBin, safeInput, target, start, end } = prepareClip(params, new Set(['.gif', '.webp']));
    if (end - start > GIF_MAX_SEC) {
      throw new Error(`GIF/WebP는 최대 ${GIF_MAX_SEC}초까지 지원합니다`);
    }
    const fps = Math.max(5, Math.min(30, Number(params.fps) || 15));
    const width = Math.max(120, Math.min(960, Number(params.width) || 480));
    const isWebp = /\.webp$/i.test(target.path);

    return runExport(target, () => runFfmpegAtomic(ffmpegBin, (tempPath) => [
      '-y',
      '-loglevel', 'error',
      ...FF_PROTOCOL_WHITELIST,
      '-ss', start.toFixed(3),
      '-to', end.toFixed(3),
      '-i', safeInput,
      ...(isWebp
        ? [
            '-vf', `fps=${fps},scale=${width}:-2:flags=lanczos`,
            '-c:v', 'libwebp', '-q:v', '75', '-loop', '0', '-an',
          ]
        : [
            '-vf',
            `fps=${fps},scale=${width}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3`,
          ]),
      tempPath,
    ], target, 'ffmpeg gif', safeInput));
  });

  // ---------- Preview (seekbar hover thumbnail + waveform) ----------
  // Keep at most one active and one pending request. A newer pending request
  // rejects the older one instead of allowing unbounded scrub queues.
  const runThumbnail = createCoalescingRunner('썸네일');
  const runWaveform = createCoalescingRunner('웨이브폼');
  secureHandle('preview:thumbnail', async (_evt, params) => {
    if (!params || !params.input || !Number.isFinite(Number(params.time))) {
      throw new Error('잘못된 썸네일 파라미터');
    }
    const ffmpegBin = resolveBinary('ffmpeg.exe');
    if (!ffmpegBin) throw new Error('ffmpeg.exe not found');
    const buf = await runThumbnail(() =>
      thumbnailWithFfmpeg(ffmpegBin, params.input, Number(params.time), Number(params.width) || 192),
    );
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  });

  secureHandle('preview:waveform', async (_evt, params) => {
    if (!params || !params.input) throw new Error('파일 경로 누락');
    const ffmpegBin = resolveBinary('ffmpeg.exe');
    if (!ffmpegBin) throw new Error('ffmpeg.exe not found');
    const buf = await runWaveform(() => waveformWithFfmpeg(
      ffmpegBin,
      params.input,
      Number(params.width) || 1920,
      Number(params.height) || 60,
      typeof params.rgb === 'string' ? params.rgb : '255,107,53',
    ));
    return `data:image/png;base64,${buf.toString('base64')}`;
  });

  // ---------- Shell ----------
  secureHandle('shell:openPath', async (_evt, p) => {
    const canonical = canonicalExistingPath(p);
    const captureRoot = canonicalExistingPath(getCaptureDir());
    const allowedCaptureRoot = pathKey(canonical) === pathKey(captureRoot);
    if (!allowedCaptureRoot && !isGeneratedPath(canonical)) {
      throw new Error('허용되지 않은 경로입니다');
    }
    return shell.openPath(canonical);
  });
  const openExternalUrl = createExternalOpener({
    openExternal: (href) => shell.openExternal(href),
  });
  secureHandle('shell:openExternal', (_evt, value) => openExternalUrl(value));
  secureHandle('report:send', (_evt, request) => sendReport({
    request,
    version: app.getVersion(),
    release: os.release(),
    open: openExternalUrl,
    copy: (text) => clipboard.writeText(text),
  }));

  // ---------- Updates ----------
  const updatePrefsPath = () => path.join(app.getPath('userData'), 'update-alert-prefs.json');
  const fetchUpdate = () => checkForUpdate({
    currentVersion: app.getVersion(),
    fetchImpl: (url, init) => net.fetch(url, init),
  });
  const sendToWindow = (channel, payload) => {
    if (state.mainWindow && !state.mainWindow.isDestroyed()) state.mainWindow.webContents.send(channel, payload);
  };
  const updateFlow = createAppUpdate({
    app,
    state,
    product: updateProduct,
    send: (_channel, payload) => sendToWindow('updates:progress', payload),
  });
  // 시작할 때 한 번 판정한다. 끝내지 못한 설치는 사용자가 다시 설치하거나 새 버전을 받을 때까지 남는다.
  let startupOutcome = null;
  secureHandle('updates:info', () => ({
    version: app.getVersion(),
    autoUpdate: updateFlow.enabled(),
    reinstall: startupOutcome && startupOutcome.kind === 'unfinished'
      ? { version: startupOutcome.version, canReinstall: updateFlow.canReinstall() }
      : null,
    prefs: loadUpdatePrefs(updatePrefsPath()),
  }));
  secureHandle('updates:updateNow', (_evt, expected) => updateFlow.updateNow(typeof expected === 'string' ? expected : undefined));
  secureHandle('updates:reinstall', () => updateFlow.reinstall());
  secureHandle('updates:check', async () => {
    const result = await fetchUpdate();
    return {
      result,
      show: shouldShowUpdateAlert(result, loadUpdatePrefs(updatePrefsPath()), { manual: true }),
      prefs: loadUpdatePrefs(updatePrefsPath()),
    };
  });
  secureHandle('updates:autoCheck', async () => {
    const before = loadUpdatePrefs(updatePrefsPath());
    if (!shouldAutoCheck(before)) return { checked: false, result: null, show: false, prefs: before };
    const result = await fetchUpdate();
    // 확인하는 사이 사용자가 끄거나 미루거나 건너뛰었을 수 있다. 지금 설정으로 판단한다.
    const prefs = loadUpdatePrefs(updatePrefsPath());
    return {
      checked: true,
      result,
      show: shouldShowUpdateAlert(result, prefs, { manual: false }) &&
        (shouldAutoCheck(prefs) || isRequiredAlert(result)),
      prefs,
    };
  });
  secureHandle('updates:setAutoCheck', (_evt, enabled) => setAutoCheckEnabled(updatePrefsPath(), enabled === true));
  secureHandle('updates:snooze', (_evt, days) => snoozeUpdateAlerts(updatePrefsPath(), days == null ? undefined : Number(days)));
  secureHandle('updates:skipVersion', (_evt, version) => skipUpdateVersion(updatePrefsPath(), version));
  secureHandle('updates:clearSuppression', () => clearUpdateSuppression(updatePrefsPath()));
  secureHandle('updates:openReleases', () => openExternalUrl(RELEASE_PAGE_URL));

  // ---------- App lifecycle ----------
  // 종료 팝업의 상태 전이는 quit-prompt.js 가 맡는다.
  secureHandle('app:confirmQuit', (_evt, promptId) => state.quitPrompt?.confirm(promptId));
  secureHandle('app:quitPromptShown', (_evt, promptId) => state.quitPrompt?.shown(promptId));
  secureHandle('app:cancelQuit', (_evt, promptId) => state.quitPrompt?.cancel(promptId));

  // 렌더러가 구독 준비를 마친 뒤 호출. 현재 navigation에 대기 중인 argv
  // 파일들을 순서대로 전달한다.
  secureHandle('app:rendererReady', () => {
    state.rendererReady = true;
    if (!state.mainWindow || state.mainWindow.isDestroyed()) return;
    if (!startupOutcome) startupOutcome = updateFlow.reconcile();
    if (startupOutcome.kind !== 'none') state.mainWindow.webContents.send('updates:outcome', startupOutcome);
    for (const failure of state.pendingOpenFailures.splice(0)) {
      state.mainWindow.webContents.send('app:open-failure', failure);
    }
    for (const pendingPath of state.pendingOpenPaths.splice(0)) {
      state.mainWindow.webContents.send('app:open-file', pendingPath);
    }
  });
}

module.exports = { registerIpc, registerProtocols };
