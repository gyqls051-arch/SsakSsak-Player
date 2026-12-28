const { randomBytes } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const NodeMpv = require('node-mpv');
const { mediaIdentity } = require('./media-identity.js');

const START_TIMEOUT_MS = 15_000;
const LOAD_TIMEOUT_MS = 20_000;
/** 식별값이 이 안에 나오면 파일 이름과 함께 알리고, 늦으면 재생부터 시작한다. */
const IDENTITY_GRACE_MS = 150;
/**
 * 키프레임 위치가 적혀 있지 않은 형식. 그대로 두면 mpv 가 고른 위치보다 뒤의 키프레임에 멈추고, 뒤로 가기가 제자리에
 * 머문다. 이만큼 앞에서부터 풀어 정확한 위치를 찾게 한다.
 */
const UNINDEXED_EXTS = new Set(['.ts', '.mts', '.m2ts', '.mpg', '.mpeg']);
const UNINDEXED_SEEK_BACK_SEC = 5;
const QUIT_TIMEOUT_MS = 2_000;
const KILL_TIMEOUT_MS = 2_000;

// node-mpv 의 기본 주소(\\.\pipe\mpvserver)를 쓰면 이미 떠 있는 다른 mpv 에 붙어
// 남의 재생을 조종하거나 종료시킬 수 있다. 실행마다 추측할 수 없는 이름을 새로 만든다.
function createSocketPath() {
  const name = `ssakssak-player-${process.pid}-${randomBytes(12).toString('hex')}`;
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), `${name}.sock`);
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

function hasExited(proc) {
  return !proc || proc.exitCode !== null || proc.signalCode !== null;
}

// 프로세스가 실제로 사라질 때까지 기다린다. 사라졌으면 true.
function waitForExit(proc, timeoutMs) {
  if (hasExited(proc)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      proc.removeListener('exit', finish);
      resolve(hasExited(proc));
    };
    const timer = setTimeout(finish, timeoutMs);
    proc.once('exit', finish);
  });
}

// 앱이 직접 띄운 이 프로세스 하나만 정리한다. 이름으로 찾지 않으므로 다른 mpv 는 건드리지 않는다.
async function killOwned(proc) {
  if (hasExited(proc)) return true;
  try { proc.kill('SIGKILL'); } catch { /* 이미 끝났다 */ }
  return waitForExit(proc, KILL_TIMEOUT_MS);
}

// Whitelist of mpv properties the renderer may read/write through IPC.
// Anything outside this set is rejected so the IPC bridge can't be used to
// drive arbitrary mpv property access (e.g. script-opts, ytdl, stream-open
// behaviours). Keep in sync with the actual app usage.
const ALLOWED_SET_PROPS = new Set([
  'ab-loop-a',
  'ab-loop-b',
  'speed',
  'volume',
  'mute',
  'pause',
  'loop-file',
  'sub-delay',
  'audio-delay',
  'sub-scale',
  'sub-codepage',
  'video-rotate',
  'video-aspect-override',
  'video-zoom',
]);
const ALLOWED_GET_PROPS = new Set([
  'ab-loop-a',
  'ab-loop-b',
  'speed',
  'duration',
  'volume',
  'mute',
  'pause',
  'path',
  'filename',
  'filename/no-ext',
  'time-pos',
  'estimated-frame-number',
  'sub-delay',
  'audio-delay',
  'sub-scale',
  'chapter-list',
  'video-rotate',
  'video-zoom',
]);

/** 앱이 mpv 를 띄울 때 넘기는 인자. 시험에서도 이 목록을 그대로 써서 실제 mpv 로 확인한다. */
function buildMpvArgs(opts = {}) {
  const args = [
    '--keep-open=always',
    '--idle=yes',
    // 사용자 · 시스템 mpv.conf 와 input.conf, 사용자 스크립트 · ytdl 훅 · 내장 보조 스크립트를
    // 읽지 않는다. 로컬 재생에 필요한 동작은 아래 인자와 앱의 IPC 명령으로만 정한다.
    '--no-config',
    '--load-scripts=no',
    '--no-ytdl',
    '--load-stats-overlay=no',
    '--load-console=no',
    '--load-commands=no',
    '--load-select=no',
    '--load-positioning=no',
    '--load-auto-profiles=no',
    '--load-context-menu=no',
    // 영상 안의 외부 파일 · 인터넷 주소 참조(재생목록 · ordered chapters · MOV 참조 등)를 따르지 않는다.
    // 같은 이름의 외부 자막 자동 탐색(--sub-auto)은 이 옵션과 별개로 유지된다.
    '--access-references=no',
    '--no-input-default-bindings',
    '--input-vo-keyboard=no',
    '--osc=no',
    '--osd-bar=no',
    '--no-border',
    '--hwdec=auto-safe',
    '--vo=gpu-next',
    '--volume-max=150',
    '--screenshot-jpeg-quality=95',
    '--sub-auto=fuzzy',
    '--sub-file-paths=subs;sub;자막',
  ];
  if (opts.wid) {
    args.push(`--wid=${opts.wid}`);
  } else {
    args.push('--force-window=yes', '--title=싹싹플레이어 — Video');
  }
  return args;
}

class MpvController {
  /**
   * @param {{ mpvBinary: string, wid?: string | number, onStatus?: (s: object) => void }} opts
   */
  constructor(opts) {
    this.opts = opts;
    /** @type {InstanceType<typeof NodeMpv> | null} */
    this.mpv = null;
    this.started = false;
    this.disposed = false;
    /** @type {Promise<void> | null} */
    this.startingPromise = null;
    this.openQueue = Promise.resolve();
    this.nextLoadId = 0;
    this.activeLoadId = 0;
    this.eofReached = false;
    /** mpv 에 정해 둔 hr-seek-demuxer-offset (초). */
    this.seekBack = 0;
    /** 지금 파일의 식별값을 읽는 작업. 다른 파일을 열거나 끝낼 때 취소한다. */
    this.identity = null;
    this.lastStatus = {
      loadId: 0,
      filename: null,
      videoId: null,
      videoStamp: null,
      duration: 0,
      position: 0,
      paused: true,
      speed: 1,
      volume: 100,
      muted: false,
      eofReached: false,
      loading: false,
      error: null,
    };
  }

  async _ensureStarted() {
    if (this.disposed) throw new Error('mpv controller has been disposed');
    if (this.started && this.mpv) return;
    if (this.startingPromise) return this.startingPromise;

    const starting = this._start();
    this.startingPromise = starting;
    try {
      await starting;
    } finally {
      if (this.startingPromise === starting) this.startingPromise = null;
    }
  }

  async _start() {
    const args = buildMpvArgs(this.opts);

    const mpv = new NodeMpv(
      {
        binary: this.opts.mpvBinary,
        socket: createSocketPath(),
        audio_only: false,
        time_update: 0.05,
        debug: false,
        verbose: false,
        // The controller owns recovery. node-mpv auto-restart can otherwise
        // race with dispose/open and leaves the renderer believing a file is loaded.
        auto_restart: false,
      },
      args,
    );
    this.mpv = mpv;

    try {
      await withTimeout(mpv.start(), START_TIMEOUT_MS, 'mpv 시작 시간이 초과되었습니다');
      if (this.disposed || this.mpv !== mpv) throw new Error('mpv 시작이 취소되었습니다');
      this._wireEvents(mpv);
      for (const prop of [
        'duration',
        'time-pos',
        'pause',
        'eof-reached',
        'speed',
        'volume',
        'mute',
      ]) {
        try {
          await mpv.observeProperty(prop);
        } catch {
          // node-mpv observes some properties itself; duplicate observation is harmless.
        }
      }
      this.seekBack = 0; // 새로 띄운 mpv 는 기본값에서 시작한다
      this.started = true;
    } catch (error) {
      if (this.mpv === mpv) this.mpv = null;
      this.started = false;
      await killOwned(mpv.mpvPlayer);
      throw error;
    }
  }

  _emit() {
    this.opts.onStatus?.({ ...this.lastStatus });
  }

  _wireEvents(mpv) {
    const isCurrent = () => this.mpv === mpv && !this.disposed;

    mpv.on('started', () => {
      if (!isCurrent()) return;
      const loadId = this.activeLoadId;
      this.lastStatus.paused = false;
      this._emit();
      mpv
        .getDuration()
        .then((duration) => {
          if (!isCurrent() || loadId !== this.activeLoadId) return;
          const value = Number(duration);
          if (Number.isFinite(value) && value > 0) {
            this.lastStatus.duration = value;
            this._emit();
          }
        })
        .catch(() => {});
    });
    mpv.on('stopped', () => {
      if (!isCurrent()) return;
      this.lastStatus.paused = true;
      this._emit();
    });
    mpv.on('paused', () => {
      if (!isCurrent()) return;
      this.lastStatus.paused = true;
      this._emit();
    });
    mpv.on('resumed', () => {
      if (!isCurrent()) return;
      this.lastStatus.paused = false;
      this._emit();
    });
    mpv.on('timeposition', (sec) => {
      if (!isCurrent()) return;
      this.lastStatus.position = Number(sec) || 0;
      this._emit();
    });
    mpv.on('status', (status) => {
      if (!isCurrent() || !status || typeof status !== 'object') return;
      const { property, value } = status;
      switch (property) {
        case 'duration':
          this.lastStatus.duration = Number(value) || 0;
          break;
        case 'eof-reached':
          this.eofReached = !!value;
          this.lastStatus.eofReached = this.eofReached;
          break;
        case 'volume':
          this.lastStatus.volume = Number(value) || 0;
          break;
        case 'mute':
          this.lastStatus.muted = !!value;
          break;
        case 'pause':
          this.lastStatus.paused = !!value;
          break;
        case 'speed':
          this.lastStatus.speed = Number(value) || 1;
          break;
        default:
          return;
      }
      this._emit();
    });
    mpv.on('crashed', () => this._handleEngineExit(mpv, 'mpv가 비정상 종료되었습니다'));
    mpv.on('quit', () => this._handleEngineExit(mpv, 'mpv가 종료되었습니다'));
  }

  _handleEngineExit(mpv, message) {
    if (this.mpv !== mpv || this.disposed) return;
    this.mpv = null;
    this.started = false;
    this.eofReached = false;
    this.lastStatus = {
      ...this.lastStatus,
      filename: null,
      videoId: null,
      videoStamp: null,
      duration: 0,
      position: 0,
      paused: true,
      eofReached: false,
      loading: false,
      error: message,
    };
    this._emit();
  }

  async warmup() {
    await this._ensureStarted();
  }

  open(filePath) {
    const loadId = ++this.nextLoadId;
    this.identity?.abort.abort();
    const job = this.openQueue.then(() => this._open(filePath, loadId));
    this.openQueue = job.catch(() => {});
    return job;
  }

  // 재생을 막지 않도록 뒤에서 식별값을 읽는다. 끝나면 상태로 알린다.
  _identify(filePath, loadId) {
    const abort = new AbortController();
    const promise = mediaIdentity(filePath, { signal: abort.signal }).then((identity) => {
      if (identity && !this.disposed && this.lastStatus.loadId === loadId && this.lastStatus.filename === filePath) {
        this.lastStatus = { ...this.lastStatus, videoId: identity.videoId, videoStamp: identity.stamp };
        this._emit();
      }
      return identity;
    });
    this.identity = { loadId, abort, promise };
    return promise;
  }

  /** 이 열기 요청의 식별값. 시간 안에 읽지 못했거나 다른 파일로 넘어갔으면 null. */
  identityOf(loadId) {
    return this.identity?.loadId === loadId ? this.identity.promise : Promise.resolve(null);
  }

  async _open(filePath, loadId) {
    await this._ensureStarted();
    const mpv = this.mpv;
    if (!mpv) throw new Error('mpv를 시작할 수 없습니다');

    this.activeLoadId = loadId;
    this.lastStatus = {
      ...this.lastStatus,
      loadId,
      loading: true,
      error: null,
      eofReached: false,
    };
    this.eofReached = false;
    this._emit();

    try {
      const seekBack = UNINDEXED_EXTS.has(path.extname(filePath).toLowerCase()) ? UNINDEXED_SEEK_BACK_SEC : 0;
      if (seekBack !== this.seekBack) {
        // mpv 는 받은 순서대로 처리하므로 기다리지 않는다. 실패해도 재생은 된다.
        Promise.resolve(mpv.setProperty('hr-seek-demuxer-offset', seekBack)).catch(() => {});
        this.seekBack = seekBack;
      }
      // node-mpv resolves load() only after mpv emits start-file + file-loaded.
      let answered = false;
      const done = () => { answered = true; };
      const load = mpv.load(filePath, 'replace');
      load.then(done, done);
      await withTimeout(load, LOAD_TIMEOUT_MS, '영상 로드 시간이 초과되었습니다').catch((error) => {
        // 느린 드라이브가 뒤늦게 응답하면 실패를 안내한 뒤에 화면 없이 소리만 나오므로 열기를 거둔다.
        if (!answered) Promise.resolve().then(() => mpv.stop()).catch(() => {});
        throw error;
      });
      if (this.disposed || this.mpv !== mpv) throw new Error('영상 로드가 취소되었습니다');

      // A newer request may already be waiting. Do not publish or post-process
      // this transient file; the queue will immediately load the latest request.
      if (loadId !== this.nextLoadId) return { loadId, stale: true };

      const identifying = this._identify(filePath, loadId);
      let graceTimer;
      const identity = await Promise.race([
        identifying,
        new Promise((resolve) => { graceTimer = setTimeout(resolve, IDENTITY_GRACE_MS, null); }),
      ]);
      clearTimeout(graceTimer);
      this.lastStatus = {
        ...this.lastStatus,
        loadId,
        filename: filePath,
        videoId: identity?.videoId ?? null,
        videoStamp: identity?.stamp ?? null,
        position: 0,
        duration: 0,
        paused: false,
        eofReached: false,
        loading: false,
        error: null,
      };
      this._emit();

      await mpv.play();
      const values = await Promise.allSettled([
        mpv.getDuration(),
        mpv.getProperty('speed'),
        mpv.getProperty('volume'),
        mpv.getProperty('mute'),
      ]);
      if (loadId === this.activeLoadId && loadId === this.nextLoadId) {
        const [duration, speed, volume, muted] = values;
        if (duration.status === 'fulfilled') this.lastStatus.duration = Number(duration.value) || 0;
        if (speed.status === 'fulfilled') this.lastStatus.speed = Number(speed.value) || 1;
        if (volume.status === 'fulfilled') this.lastStatus.volume = Number(volume.value) || 0;
        if (muted.status === 'fulfilled') this.lastStatus.muted = !!muted.value;
        this._emit();
      }
      return { loadId, stale: false };
    } catch (cause) {
      // node-mpv 는 Error 가 아닌 일반 객체로 거절해 화면에 '[object Object]' 로만 전달된다.
      const error = cause instanceof Error
        ? cause
        : new Error(`손상되었거나 지원하지 않는 파일입니다 (${cause?.verbose || 'mpv load'})`);
      if (loadId === this.activeLoadId && loadId === this.nextLoadId) {
        this.lastStatus = {
          ...this.lastStatus,
          loadId,
          filename: null,
          videoId: null,
          videoStamp: null,
          duration: 0,
          position: 0,
          paused: true,
          eofReached: false,
          loading: false,
          error: error.message,
        };
        this._emit();
      }
      throw error;
    }
  }

  async getTracks() {
    await this._ensureStarted();
    try {
      const list = await this.mpv.getProperty('track-list');
      if (!Array.isArray(list)) return [];
      return list.map((track) => ({
        id: track.id,
        type: track.type,
        title: track.title || '',
        lang: track.lang || '',
        codec: track.codec || '',
        selected: !!track.selected,
        external: !!track.external,
      }));
    } catch {
      return [];
    }
  }

  async _refreshPosition() {
    try {
      const position = await this.mpv.getProperty('time-pos');
      this.lastStatus.position = Number(position) || 0;
      this._emit();
    } catch { /* mpv 종료 중 등 — 마지막 값 유지 */ }
  }

  async command(cmd, ...args) {
    await this._ensureStarted();
    switch (cmd) {
      case 'play':
        if (this.eofReached) await this.mpv.seek(0, 'absolute');
        return this.mpv.play();
      case 'pause':
        return this.mpv.pause();
      case 'togglePause':
        if (this.eofReached) {
          await this.mpv.seek(0, 'absolute');
          return this.mpv.play();
        }
        return this.mpv.togglePause();
      case 'stop':
        return this.mpv.stop();
      case 'seek': {
        const result = await this.mpv.seek(Number(args[0]), args[1] || 'absolute');
        await this._refreshPosition();
        return result;
      }
      case 'frameStep': {
        const result = await this.mpv.command('frame-step', []);
        await this._refreshPosition();
        return result;
      }
      case 'frameBackStep': {
        const result = await this.mpv.command('frame-back-step', []);
        await this._refreshPosition();
        return result;
      }
      case 'toggleFullscreen':
        return this.mpv.toggleFullscreen();
      case 'speed': {
        const value = Number(args[0]);
        const result = await this.mpv.speed(value);
        this.lastStatus.speed = value;
        this._emit();
        return result;
      }
      case 'volume': {
        const value = Math.max(0, Math.min(150, Number(args[0])));
        const result = await this.mpv.volume(value);
        this.lastStatus.volume = value;
        this._emit();
        return result;
      }
      case 'mute': {
        const result = await this.mpv.mute();
        this.lastStatus.muted = !this.lastStatus.muted;
        this._emit();
        return result;
      }
      case 'setAudio':
        return this.mpv.setProperty('aid', args[0]);
      case 'setSub':
        return this.mpv.setProperty('sid', args[0]);
      case 'addSub':
        return this.mpv.command('sub-add', [String(args[0]), 'select']);
      case 'reloadSubs':
        return this.mpv.command('sub-reload', []);
      default:
        throw new Error(`Disallowed mpv command: ${String(cmd)}`);
    }
  }

  async screenshotToFile(outputPath) {
    await this._ensureStarted();
    const normalized = outputPath.replace(/\\/g, '/');
    return this.mpv.command('screenshot-to-file', [normalized, 'video']);
  }

  async setProperty(name, value) {
    if (!ALLOWED_SET_PROPS.has(name)) {
      throw new Error(`Disallowed mpv property (set): ${String(name)}`);
    }
    await this._ensureStarted();
    const result = await this.mpv.setProperty(name, value);
    if (name === 'speed') this.lastStatus.speed = Number(value) || 1;
    if (name === 'volume') this.lastStatus.volume = Number(value) || 0;
    if (name === 'mute') this.lastStatus.muted = !!value;
    if (name === 'pause') this.lastStatus.paused = !!value;
    if (['speed', 'volume', 'mute', 'pause'].includes(name)) this._emit();
    return result;
  }

  async setABLoop(inPoint, outPoint) {
    await this._ensureStarted();
    const a = Number.isFinite(inPoint) ? inPoint : 'no';
    const b = Number.isFinite(outPoint) ? outPoint : 'no';
    await this.mpv.setMultipleProperties({ 'ab-loop-a': a, 'ab-loop-b': b });
  }

  async getProperty(name) {
    if (!ALLOWED_GET_PROPS.has(name)) {
      throw new Error(`Disallowed mpv property (get): ${String(name)}`);
    }
    await this._ensureStarted();
    return this.mpv.getProperty(name);
  }

  /** mpv 프로세스가 실제로 끝날 때까지 기다린다. 끝났으면 true. */
  dispose() {
    this.disposing ??= this._dispose();
    return this.disposing;
  }

  async _dispose() {
    this.disposed = true;
    this.nextLoadId += 1;
    this.identity?.abort.abort();
    const mpv = this.mpv;
    const ready = this.started;
    const starting = this.startingPromise;
    this.started = false;
    this.mpv = null;
    if (!mpv) return true;
    if (!ready) {
      // 시작하는 중이면 정상 종료를 부탁할 통로가 아직 없다. 프로세스가 생기는 대로 정리한다.
      let settled = false;
      const done = () => { settled = true; };
      Promise.resolve(starting).then(done, done);
      const deadline = Date.now() + KILL_TIMEOUT_MS;
      while (!mpv.mpvPlayer && !settled && Date.now() < deadline) {
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
      return killOwned(mpv.mpvPlayer);
    }
    const proc = mpv.mpvPlayer;
    proc?.on?.('error', () => {}); // quit() 이 오류 리스너를 모두 떼므로 하나는 남겨 둔다
    // quit() 은 명령만 보내고 바로 돌아오므로 그 결과가 아니라 프로세스 종료를 기다린다.
    Promise.resolve().then(() => mpv.quit()).catch(() => {});
    if (await waitForExit(proc, QUIT_TIMEOUT_MS)) return true;
    return killOwned(proc);
  }
}

module.exports = { MpvController, buildMpvArgs };
