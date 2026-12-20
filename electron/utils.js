const { app } = require('electron');
const { spawn } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const state = require('./state.js');
const { video: VIDEO_EXTS, audio: AUDIO_EXTS, subtitle: SUBTITLE_EXTS } = require('./media-extensions.json');

const MAX_COMPONENT_BYTES = 180;
const CHILD_KILL_GRACE_MS = 1_500;

function resolveBinary(name) {
  const local = path.join(__dirname, '..', 'resources', 'bin', name);
  if (fs.existsSync(local)) return local;
  const packaged = path.join(process.resourcesPath, 'bin', name);
  if (fs.existsSync(packaged)) return packaged;
  return null;
}

function getCaptureDir() {
  if (state.captureDir && fs.existsSync(state.captureDir)) return state.captureDir;
  state.captureDir = path.join(app.getPath('pictures'), '싹싹김치 플레이어');
  fs.mkdirSync(state.captureDir, { recursive: true });
  return state.captureDir;
}

function formatTimeForFilename(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.floor((s % 1) * 1000);
  const p = (n, w = 2) => n.toString().padStart(w, '0');
  return `${p(h)}-${p(m)}-${p(sec)}-${p(ms, 3)}`;
}

function sanitizeBasename(name) {
  // Leave room for generated timecodes/extensions and keep the component under
  // common filesystem byte limits. A hash suffix makes truncated names stable
  // and prevents two long, similarly-prefixed source names from colliding.
  const original = String(name || 'capture');
  let safe = original
    // eslint-disable-next-line no-control-regex -- 제어문자(\x00-\x1f) 제거가 목적
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[ .]+$/g, '') || 'capture';
  if (Buffer.byteLength(safe, 'utf8') <= MAX_COMPONENT_BYTES) return safe;

  const suffix = `-${createHash('sha256').update(original).digest('hex').slice(0, 12)}`;
  const budget = MAX_COMPONENT_BYTES - Buffer.byteLength(suffix, 'utf8');
  let prefix = '';
  for (const char of safe) {
    if (Buffer.byteLength(prefix + char, 'utf8') > budget) break;
    prefix += char;
  }
  safe = prefix.replace(/[ .]+$/g, '') || 'capture';
  return `${safe}${suffix}`;
}

function pathKey(value) {
  const normalized = path.normalize(value);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function canonicalExistingPath(value) {
  if (!value || typeof value !== 'string' || !path.isAbsolute(value)) {
    throw new Error('정규화된 절대 경로가 필요합니다');
  }
  return fs.realpathSync.native(path.normalize(value));
}

function canonicalOutputPath(value) {
  if (!value || typeof value !== 'string' || !path.isAbsolute(value)) {
    throw new Error('정규화된 절대 출력 경로가 필요합니다');
  }
  const normalized = path.normalize(value);
  const base = path.basename(normalized);
  if (!base || base === '.' || base === '..') throw new Error('잘못된 출력 파일명입니다');
  const parent = fs.realpathSync.native(path.dirname(normalized));
  return path.join(parent, base);
}

function isPathContained(base, target, allowEqual = false) {
  let realBase;
  let realTarget;
  try {
    realBase = canonicalExistingPath(base);
    realTarget = canonicalExistingPath(target);
  } catch {
    return false;
  }
  const relative = path.relative(realBase, realTarget);
  if (!relative) return allowEqual;
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function createTempPath(finalPath) {
  const ext = path.extname(finalPath);
  return path.join(
    path.dirname(finalPath),
    `.ssakssak-${process.pid}-${Date.now()}-${randomBytes(6).toString('hex')}${ext}`,
  );
}

// 파일이 아직 그 파일인지 비교하기 위한 값. 없으면 null.
function fileIdentity(target) {
  let st;
  try {
    st = fs.lstatSync(target, { bigint: true });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!st.isFile()) throw new Error('이 이름은 폴더나 링크가 쓰고 있어 덮어쓸 수 없습니다');
  return `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}`;
}

/**
 * 두 경로가 같은 파일인지. 정션 · 심볼릭 링크 · 하드 링크로 이름만 다른 경우도 같다고 본다.
 * output 은 아직 없어도 된다.
 */
function isSameFile(input, output) {
  const source = canonicalExistingPath(input);
  if (pathKey(source) === pathKey(canonicalOutputPath(output))) return true;
  const target = fs.statSync(output, { bigint: true, throwIfNoEntry: false });
  if (!target) return false;
  if (pathKey(source) === pathKey(canonicalExistingPath(output))) return true;
  const st = fs.statSync(source, { bigint: true });
  return st.ino !== 0n && st.dev === target.dev && st.ino === target.ino;
}

/** 모든 변환 · 추출이 공통으로 쓴다. 저장 창에서 교체를 골랐어도 원본은 덮어쓸 수 없다. */
function assertNotSource(input, output) {
  if (isSameFile(input, output)) throw new Error('입력 파일을 출력으로 덮어쓸 수 없습니다');
}

/**
 * 저장 창에서 돌아온 직후, 사용자가 교체를 허락했다고 볼 수 있는 파일의 식별값을 준다.
 * 저장 창은 무엇을 확인받았는지 알려 주지 않으므로, 창을 연 뒤에 생기거나 바뀐 파일은
 * 허락받지 않은 것으로 본다(null → 새 이름으로 저장). 이름 바꾸기 · 이동은 ctime 에 남는다.
 */
function approvedReplacement(target, openedAtMs) {
  const identity = fileIdentity(target);
  if (!identity) return null;
  const st = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!st) return null;
  // 파일 시각은 시스템 시계보다 1~2ms 늦게 찍힐 수 있다.
  return Math.max(st.birthtimeMs, st.ctimeMs, st.mtimeMs) < openedAtMs - 5 ? identity : null;
}

function targetExistsError(finalPath) {
  return Object.assign(new Error(`EEXIST: 같은 이름의 파일이 이미 있습니다: ${finalPath}`), { code: 'EEXIST' });
}

// 하드 링크가 없는 파일 시스템(exFAT · FAT32 · 일부 네트워크 드라이브)에서 나는 오류.
// Windows 의 ERROR_INVALID_FUNCTION 을 libuv 가 EISDIR 로 바꿔 전달한다.
const LINK_UNSUPPORTED = new Set([
  'EISDIR', 'EXDEV', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM', 'EMLINK', 'EINVAL', 'UNKNOWN',
]);
const COPY_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * source 의 내용을 finalPath 라는 '새 파일'로 만든다. 이미 있으면 EEXIST.
 * 하드 링크는 한 번에 끝나고, 없는 파일 시스템에서는 직접 복사한다. source 는 남는다.
 */
async function placeExclusive(source, finalPath, shouldStop) {
  try {
    await fs.promises.link(source, finalPath);
  } catch (error) {
    if (!LINK_UNSUPPORTED.has(error.code)) throw error;
    await copyExclusive(source, finalPath, shouldStop);
  }
}

// 복사를 시작하기 전에 자리가 있는지 본다. 알 수 없는 드라이브에서는 그대로 시도한다.
async function assertFreeSpace(input, finalPath) {
  let free;
  let size;
  try {
    const fsInfo = await fs.promises.statfs(path.dirname(finalPath), { bigint: true });
    free = fsInfo.bavail * fsInfo.bsize;
    ({ size } = await input.stat({ bigint: true }));
  } catch {
    return;
  }
  if (free < size) {
    throw Object.assign(new Error('ENOSPC: 저장할 드라이브의 공간이 부족합니다'), { code: 'ENOSPC' });
  }
}

/**
 * 쓰다 만 내 파일을 지운다. 남의 파일을 지우지 않도록, 아무도 모르는 이름으로 먼저 옮기고
 * 열어 둔 핸들과 같은 파일인지 확인한 뒤에만 지운다. 아니면 제자리로 돌려놓는다.
 * 지우지 못해 남은 파일이 있으면 그 경로를, 깨끗하면 null 을 준다.
 */
async function discardMine(output, finalPath) {
  const trash = createTempPath(finalPath);
  const stamp = (st) => `${st.size}:${st.mtimeNs}:${st.birthtimeNs}`;
  const sameAs = (mine, there) => there.isFile() && mine.ino !== 0n && mine.ino === there.ino && mine.dev === there.dev;
  let wasMine;
  try {
    const [mine, there] = await Promise.all([output.stat({ bigint: true }), fs.promises.lstat(finalPath, { bigint: true })]);
    wasMine = sameAs(mine, there);
    if (!wasMine) return mine.ino === 0n ? finalPath : null; // 이미 다른 파일이다. 내 것은 이 이름에 없다
    await fs.promises.rename(finalPath, trash);
  } catch (error) {
    return error.code === 'ENOENT' ? null : finalPath;
  }
  try {
    const [mine, there] = await Promise.all([output.stat({ bigint: true }), fs.promises.lstat(trash, { bigint: true })]);
    // 이름을 바꾸면 번호도 바뀌는 드라이브(FAT 계열)에서는 크기와 시각으로 한 번 더 본다.
    if (sameAs(mine, there) || stamp(mine) === stamp(there)) {
      await fs.promises.unlink(trash);
      return null;
    }
    await fs.promises.link(trash, finalPath).then(() => fs.promises.unlink(trash));
    return null;
  } catch {
    return trash;
  }
}

/**
 * 하드 링크 대신: 'wx' 로 직접 만든 파일의 핸들에 끝까지 복사한다. 이름만 차지해 두고 나중에
 * rename 하면 그 사이에 들어온 남의 파일을 덮어쓰므로 그렇게 하지 않는다.
 * 복사하는 동안에는 덜 쓴 파일이 최종 이름으로 보인다(이 파일 시스템에서는 피할 수 없다).
 */
async function copyExclusive(source, finalPath, shouldStop) {
  const input = await fs.promises.open(source, 'r');
  try {
    await assertFreeSpace(input, finalPath);
    const output = await fs.promises.open(finalPath, 'wx');
    let written = 0;
    // 이 이름이 아직 내가 만들고 나만 쓴 파일인지. 다른 파일이면 EEXIST.
    // 파일 번호를 주지 않는 드라이브에서는 알 수 없으므로 성공으로 치지 않는다.
    const assertMine = async () => {
      const mine = await output.stat({ bigint: true });
      const there = await fs.promises.lstat(finalPath, { bigint: true }).catch((error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!there) throw targetExistsError(finalPath);
      if (mine.ino === 0n || there.ino === 0n) throw new Error('저장한 파일이 맞는지 확인할 수 없는 드라이브입니다');
      if (there.ino !== mine.ino || there.dev !== mine.dev || mine.size !== BigInt(written)) {
        throw targetExistsError(finalPath);
      }
    };
    try {
      // 이미 빼앗겼으면 복사하지 않는다. 확인할 수 없는 드라이브면 복사는 끝내고 마지막에 알린다.
      await assertMine().catch((error) => { if (error.code === 'EEXIST') throw error; });
      const buffer = Buffer.allocUnsafe(COPY_CHUNK_BYTES);
      for (;;) {
        if (shouldStop()) throw new Error('앱 종료 중이라 저장을 중단했습니다');
        const { bytesRead } = await input.read(buffer, 0, buffer.length, written);
        if (bytesRead === 0) break;
        for (let offset = 0; offset < bytesRead;) {
          const { bytesWritten } = await output.write(buffer, offset, bytesRead - offset, written);
          offset += bytesWritten;
          written += bytesWritten;
        }
      }
      await output.sync();
      // 복사하는 사이 다른 앱이 이 이름을 가져갔으면 그 파일은 두고 다른 이름으로 저장하게 한다.
      await assertMine();
    } catch (error) {
      if (error.code !== 'EEXIST') {
        const left = await discardMine(output, finalPath);
        if (left) error.message += `\n이 위치에 남은 파일을 확인해 주세요: ${left}`;
      }
      throw error;
    } finally {
      await output.close().catch(() => {});
    }
  } finally {
    await input.close().catch(() => {});
  }
}

/**
 * 임시 파일을 최종 이름으로 옮긴다. temp 와 final 은 같은 폴더에 있다.
 *  - replace 없음: 새 파일로만 만든다. 이미 있으면 EEXIST (절대 덮어쓰지 않음).
 *  - replace = fileIdentity(): 사용자가 덮어쓰기를 허락한 바로 그 파일일 때만 교체하고,
 *    그새 다른 파일로 바뀌었으면 EEXIST.
 *
 * Windows 에는 '이 파일일 때만 교체'하는 원자적 동작이 없다. 그래서 덮어쓰는 대신 기존 파일을
 * 옆 이름으로 먼저 비켜 두고, 비켜 둔 것이 허락받은 파일이 맞는지 확인한 뒤에만 지운다.
 * 남는 한계: ① 교체하는 짧은 사이에는 최종 이름이 비어 있고, 그때 꺼지면 이전 파일이
 * '.ssakssak-old-' 이름으로 남는다. ② 다른 앱이 이전 파일을 연 채로 뒤늦게 쓰는 내용은 막지 못한다.
 */
async function commitTempFile(tempPath, finalPath, { replace = null } = {}) {
  let aside = null;
  if (replace) {
    const current = fileIdentity(finalPath);
    // 파일 번호가 0 이면 옮긴 뒤 같은 파일인지 확인할 수 없으므로 교체하지 않는다.
    if (current && (current !== replace || current.split(':')[1] === '0')) throw targetExistsError(finalPath);
    if (current) aside = await setAside(finalPath, replace);
  }
  try {
    await placeExclusive(tempPath, finalPath, () => state.isQuitting);
  } catch (error) {
    if (aside && !(await putBack(aside, finalPath))) throw withBackup(error, aside);
    throw error;
  }
  await fs.promises.unlink(tempPath).catch(() => {});
  if (aside) await fs.promises.unlink(aside).catch(() => {});
  return finalPath;
}

// 허락받은 파일을 옆으로 옮긴다. 옮기고 보니 다른 파일이면 되돌려 놓고 EEXIST.
async function setAside(finalPath, replace) {
  const { dir, name, ext } = path.parse(finalPath);
  const aside = path.join(dir, `${name}.ssakssak-old-${randomBytes(6).toString('hex')}${ext}`);
  try {
    await fs.promises.rename(finalPath, aside);
  } catch (error) {
    if (error.code === 'ENOENT') return null; // 그새 지워졌다 → 새 파일로 저장
    throw error;
  }
  // 크기와 수정 시각이 같은 다른 파일일 수 있으므로 파일 번호까지 비교한다. 이름을 바꾸면 번호도
  // 바뀌는 드라이브(FAT 계열)에서는 기존 파일을 되돌려 놓고 다른 이름으로 저장하게 된다.
  let moved = null;
  try { moved = fileIdentity(aside); } catch { /* 폴더 · 링크로 바뀌었다 */ }
  if (moved === replace) return aside;
  const error = targetExistsError(finalPath);
  throw (await putBack(aside, finalPath)) ? error : withBackup(error, aside);
}

/** 오류에 '이전 파일이 지금 어디 있는지'를 붙인다. 원래 오류 코드는 그대로 둔다. */
function withBackup(error, backup) {
  return Object.assign(error, {
    backup,
    message: `${error.message}\n이전 파일을 원래 이름으로 되돌리지 못했습니다. 이 파일에 그대로 있습니다: ${backup}`,
  });
}

// 원래 이름이 비어 있을 때만 되돌린다. 되돌렸으면 true, 못 했으면 비켜 둔 파일을 그대로 두고 false.
async function putBack(aside, finalPath) {
  try {
    await placeExclusive(aside, finalPath, () => false);
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    // 하드 링크가 없는 드라이브에 복사할 자리도 없다. 이름만 바꾸는 것은 자리가 필요 없다.
    try {
      if (await fs.promises.lstat(finalPath).then(() => true, (e) => e.code !== 'ENOENT')) return false;
      await fs.promises.rename(aside, finalPath);
      return true;
    } catch {
      return false;
    }
  }
  await fs.promises.unlink(aside).catch(() => {});
  return true;
}

/**
 * 완성된 결과를 저장하고 실제로 저장한 경로를 돌려준다.
 * 작업하는 사이 같은 이름의 파일이 생겼거나 바뀌었으면, 그 파일은 그대로 두고
 * 이름_2 처럼 비어 있는 이름으로 저장한다 (오래 걸린 결과를 버리지 않는다).
 * 교체하려던 이전 파일이 제자리로 돌아가지 못했으면 그 위치를 target.backup 에 남긴다.
 */
async function commitOutput(tempPath, target) {
  let candidate = target.path;
  let replace = target.replace;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await commitTempFile(tempPath, candidate, { replace });
    } catch (error) {
      if (error?.backup) target.backup = error.backup;
      if (error?.code !== 'EEXIST' || attempt >= 9) {
        throw target.backup && !error.backup ? withBackup(error, target.backup) : error;
      }
      candidate = uniquePath(target.path);
      replace = null;
    }
  }
}

async function writeTemp(finalPath, data, options, commit) {
  const tempPath = createTempPath(finalPath);
  try {
    await fs.promises.writeFile(tempPath, data, { ...options, flag: 'wx' });
    return await commit(tempPath);
  } catch (error) {
    await fs.promises.unlink(tempPath).catch(() => {});
    throw error;
  }
}

/** 정확히 이 이름으로만 저장한다. 충돌하면 EEXIST. */
function writeFileAtomic(finalPath, data, options, commitOptions) {
  return writeTemp(finalPath, data, options, (temp) => commitTempFile(temp, finalPath, commitOptions));
}

/** 충돌하면 다른 이름으로 저장하고 실제 경로를 돌려준다. */
function writeOutput(target, data, options) {
  return writeTemp(target.path, data, options, (temp) => commitOutput(temp, target));
}

/** 마커 파일은 원본과 같은 폴더의, 원본이 아닌 .xmp 파일로만 저장한다. */
function assertSidecarTarget(source, target) {
  const sameFolder = pathKey(path.dirname(canonicalExistingPath(source))) ===
    pathKey(path.dirname(canonicalOutputPath(target)));
  if (!sameFolder || path.extname(target).toLowerCase() !== '.xmp') {
    throw new Error('마커 파일은 원본 영상과 같은 폴더의 .xmp 파일로만 저장할 수 있습니다');
  }
  if (isSameFile(source, target)) {
    throw new Error('마커 파일 이름이 원본 영상과 같은 파일을 가리켜 저장하지 않았습니다');
  }
}

function recordGeneratedPath(value) {
  const canonical = canonicalExistingPath(value);
  state.generatedPaths.add(pathKey(canonical));
  return canonical;
}

function isGeneratedPath(value) {
  try {
    return state.generatedPaths.has(pathKey(canonicalExistingPath(value)));
  } catch {
    return false;
  }
}

function trackOperation(promise) {
  const tracked = Promise.resolve(promise);
  state.activeOperations.add(tracked);
  const remove = () => state.activeOperations.delete(tracked);
  tracked.then(remove, remove);
  return tracked;
}

function spawnTracked(command, args, options = {}, timeoutMs = 0) {
  const proc = spawn(command, args, options);
  state.childProcesses.add(proc);
  proc.ssakssakTimedOut = false;
  let timer = null;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      proc.ssakssakTimedOut = true;
      try { proc.kill('SIGTERM'); } catch { /* already exited */ }
      setTimeout(() => {
        if (proc.exitCode === null && proc.signalCode === null) {
          try { proc.kill('SIGKILL'); } catch { /* already exited */ }
        }
      }, CHILD_KILL_GRACE_MS).unref?.();
    }, timeoutMs);
    timer.unref?.();
  }
  const cleanup = () => {
    if (timer) clearTimeout(timer);
    state.childProcesses.delete(proc);
  };
  proc.once('close', cleanup);
  proc.once('error', cleanup);
  return proc;
}

function terminateChildProcess(proc, graceMs = CHILD_KILL_GRACE_MS) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
    state.childProcesses.delete(proc);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    let killTimer = null;
    let doneTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (doneTimer) clearTimeout(doneTimer);
      state.childProcesses.delete(proc);
      resolve();
    };
    proc.once('close', finish);
    try { proc.kill('SIGTERM'); } catch { finish(); return; }
    killTimer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch { /* already exited */ }
    }, graceMs);
    doneTimer = setTimeout(finish, graceMs + 1_000);
    killTimer.unref?.();
    doneTimer.unref?.();
  });
}

async function terminateTrackedChildren() {
  // Closing one process can release a coalesced task. Drain until no tracked
  // process remains rather than relying on a single snapshot.
  while (state.childProcesses.size > 0) {
    await Promise.allSettled([...state.childProcesses].map((proc) => terminateChildProcess(proc)));
  }
}

function getHwnd(win) {
  if (process.platform !== 'win32') return 0;
  const buf = win.getNativeWindowHandle();
  // Win64 Electron returns 8 bytes; older or 32-bit builds return 4.
  if (buf.length >= 8) {
    return buf.readBigUInt64LE(0).toString();
  }
  return buf.readUInt32LE(0).toString();
}

// Allowed media input extensions for ffmpeg/ffprobe. Mirrors the open-dialog
// video filters plus common audio containers we might probe/transcode.
const ALLOWED_INPUT_EXTS = new Set([...VIDEO_EXTS, ...AUDIO_EXTS].map((ext) => `.${ext}`));

const NAME_ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// List the playable video files directly inside a folder (non-recursive),
// sorted naturally (so "2" sorts before "10"). Used by the folder/playlist view.
// 폴더를 읽지 못하면(드라이브 연결 끊김 등) 빈 목록으로 얼버무리지 않고 던진다.
async function listVideoFiles(dir) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && ALLOWED_INPUT_EXTS.has(path.extname(e.name).toLowerCase()))
    .map((e) => path.join(dir, e.name))
    .sort(NAME_ORDER.compare);
}

/** 자막으로 열어도 되는 실제 파일인지 확인하고 정규화한 경로를 준다. */
function validateSubtitleInput(value) {
  let canonical;
  try {
    canonical = canonicalExistingPath(value);
  } catch {
    throw new Error('자막 파일을 찾을 수 없습니다');
  }
  if (!fs.statSync(canonical).isFile()) throw new Error('자막 경로가 파일이 아닙니다');
  const ext = path.extname(canonical).slice(1).toLowerCase();
  if (!SUBTITLE_EXTS.includes(ext)) {
    throw new Error(`자막으로 열 수 있는 형식이 아닙니다 (${SUBTITLE_EXTS.join(' · ')})`);
  }
  return canonical;
}

// 파일 인자 하나를 검사한다. 성공하면 { file }, 열 수 없으면 { failure }.
// '.' 같은 앱 폴더(개발 실행)와 폴더 인자는 파일 요청이 아니므로 null 로 건너뛴다.
function inspectFileArg(raw, cwd) {
  if (!raw || raw.startsWith('-')) return null;
  const p = path.resolve(cwd, raw);
  let st;
  try {
    st = fs.statSync(p);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return { failure: `파일을 찾을 수 없습니다: ${p}` };
    }
    if (error.code === 'EACCES' || error.code === 'EPERM') {
      return { failure: `파일에 접근할 수 없습니다: ${p}` };
    }
    return { failure: `파일을 열 수 없습니다: ${p} (${error.code || '알 수 없는 오류'})` };
  }
  if (!st.isFile()) return null;
  if (ALLOWED_INPUT_EXTS.has(path.extname(p).toLowerCase())) return { file: p };
  return { failure: `지원하지 않는 파일 형식입니다: ${p}` };
}

// 탐색기 · 연결 프로그램 · 두 번째 실행이 넘긴 argv 에서 첫 재생 가능 파일을 찾고,
// 찾지 못했을 때는 왜 열 수 없는지 알려 줄 실패 문구를 함께 돌려준다.
function readOpenRequest(argv, cwd = process.cwd()) {
  let failure = null;
  for (const raw of argv.slice(1)) {
    const result = inspectFileArg(raw, cwd);
    if (!result) continue;
    if (result.file) return { file: result.file, failure: null };
    failure ??= result.failure;
  }
  return { file: null, failure };
}

// Extract the first playable media file from a process argv array. Used for
// file-association launches and second-instance forwarding.
// dev argv looks like [electron.exe, '.', file] — '.' is a directory and is
// filtered out by the isFile() check.
function extractFileArg(argv, cwd = process.cwd()) {
  return readOpenRequest(argv, cwd).file;
}

// Validate a media input path before handing it to ffmpeg/ffprobe: it must be a
// real, existing regular file with an allowed extension. Throws on failure.
function validateMediaInput(input) {
  if (!input || typeof input !== 'string') {
    throw new Error('입력 경로가 없습니다');
  }
  const resolved = path.resolve(input);
  let st;
  try {
    st = fs.statSync(resolved);
  } catch {
    throw new Error('입력 파일을 찾을 수 없습니다');
  }
  if (!st.isFile()) {
    throw new Error('입력 경로가 파일이 아닙니다');
  }
  const ext = path.extname(resolved).toLowerCase();
  if (!ALLOWED_INPUT_EXTS.has(ext)) {
    throw new Error(`허용되지 않은 입력 형식입니다: ${ext || '(확장자 없음)'}`);
  }
  return resolved;
}

// ffmpeg/ffprobe only need to read local files (and write pipes). Restricting
// the protocol whitelist prevents a crafted "input" path from being treated as
// a network/concat/subfile protocol URL.
const FF_PROTOCOL_WHITELIST = ['-protocol_whitelist', 'file,pipe'];

function isPathInsideCaptureDir(target) {
  return isPathContained(getCaptureDir(), target, false);
}

// Return a path that doesn't collide with an existing file by appending
// _2, _3, … before the extension. Prevents same-timestamp captures from
// silently overwriting each other.
function uniquePath(targetPath) {
  if (!fs.existsSync(targetPath)) return targetPath;
  const ext = path.extname(targetPath);
  const base = targetPath.slice(0, -ext.length || undefined);
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}_${i}${ext}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  return targetPath;
}

// Small JPEG thumbnail for seekbar hover preview. Outputs to memory via pipe
// so we don't pollute the capture dir. Width-scaled, keyframe-only seek.
function thumbnailWithFfmpeg(ffmpegBin, input, timeSeconds, width = 192) {
  return new Promise((resolve, reject) => {
    const t = Math.max(0, Number(timeSeconds) || 0);
    const w = Math.max(64, Math.min(512, Number(width) || 192));
    const safeInput = validateMediaInput(input);
    const args = [
      '-y',
      '-loglevel', 'error',
      ...FF_PROTOCOL_WHITELIST,
      '-ss', t.toFixed(3),
      '-i', safeInput,
      '-vframes', '1',
      '-vf', `scale=${w}:-2`,
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-q:v', '5',
      'pipe:1',
    ];
    const proc = spawnTracked(ffmpegBin, args, { windowsHide: true }, 15_000);
    const chunks = [];
    let outputBytes = 0;
    let stderr = '';
    let overflow = false;
    proc.stdout.on('data', (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > 8 * 1024 * 1024) {
        overflow = true;
        try { proc.kill('SIGTERM'); } catch { /* already exited */ }
        return;
      }
      chunks.push(chunk);
    });
    proc.stderr.on('data', (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString('utf8').slice(0, 64 * 1024 - stderr.length);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (proc.ssakssakTimedOut) {
        reject(new Error('ffmpeg thumbnail timed out'));
      } else if (overflow) {
        reject(new Error('ffmpeg thumbnail output exceeded limit'));
      } else if (code === 0 && chunks.length) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(new Error(`ffmpeg thumb exited ${code}: ${stderr.trim().slice(-200)}`));
      }
    });
  });
}

// One-shot audio waveform via showwavespic. Returns PNG bytes.
function waveformWithFfmpeg(ffmpegBin, input, width = 1920, height = 60, rgb = '255,107,53') {
  return new Promise((resolve, reject) => {
    const w = Math.max(200, Math.min(4096, Number(width) || 1920));
    const h = Math.max(30, Math.min(200, Number(height) || 60));
    const components = String(rgb).split(',').map((n) => Math.max(0, Math.min(255, Number(n) || 0)));
    while (components.length < 3) components.push(0);
    const colorHex = components
      .slice(0, 3)
      .map((n) => Math.round(n).toString(16).padStart(2, '0'))
      .join('');
    const safeInput = validateMediaInput(input);
    const args = [
      '-y',
      '-loglevel', 'error',
      ...FF_PROTOCOL_WHITELIST,
      '-i', safeInput,
      '-filter_complex',
      `[0:a]aformat=channel_layouts=mono,showwavespic=s=${w}x${h}:colors=#${colorHex}:scale=lin[v]`,
      '-map', '[v]',
      '-frames:v', '1',
      '-f', 'image2pipe',
      '-vcodec', 'png',
      'pipe:1',
    ];
    const proc = spawnTracked(ffmpegBin, args, { windowsHide: true }, 30_000);
    const chunks = [];
    let outputBytes = 0;
    let stderr = '';
    let overflow = false;
    proc.stdout.on('data', (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > 16 * 1024 * 1024) {
        overflow = true;
        try { proc.kill('SIGTERM'); } catch { /* already exited */ }
        return;
      }
      chunks.push(chunk);
    });
    proc.stderr.on('data', (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString('utf8').slice(0, 64 * 1024 - stderr.length);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (proc.ssakssakTimedOut) {
        reject(new Error('ffmpeg waveform timed out'));
      } else if (overflow) {
        reject(new Error('ffmpeg waveform output exceeded limit'));
      } else if (code === 0 && chunks.length) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(new Error(`ffmpeg waveform exited ${code}: ${stderr.trim().slice(-200)}`));
      }
    });
  });
}

module.exports = {
  resolveBinary,
  getCaptureDir,
  formatTimeForFilename,
  sanitizeBasename,
  pathKey,
  canonicalExistingPath,
  canonicalOutputPath,
  isPathContained,
  createTempPath,
  fileIdentity,
  isSameFile,
  assertNotSource,
  approvedReplacement,
  assertSidecarTarget,
  commitTempFile,
  commitOutput,
  writeFileAtomic,
  writeOutput,
  recordGeneratedPath,
  isGeneratedPath,
  trackOperation,
  spawnTracked,
  terminateChildProcess,
  terminateTrackedChildren,
  getHwnd,
  extractFileArg,
  readOpenRequest,
  validateMediaInput,
  listVideoFiles,
  SUBTITLE_EXTS,
  validateSubtitleInput,
  uniquePath,
  FF_PROTOCOL_WHITELIST,
  isPathInsideCaptureDir,
  thumbnailWithFfmpeg,
  waveformWithFfmpeg,
};
