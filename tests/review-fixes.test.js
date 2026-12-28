// 검토에서 막힌 항목의 메인 프로세스 회귀 시험. electron 만 가짜이고 파일과 프로세스는 진짜다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const stub = (name, exports) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
const tempDir = (prefix = 'ssakssak-review-') =>
  fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const handlers = new Map();
const userData = tempDir();
const electron = {
  app: { isPackaged: false, getPath: () => userData, getVersion: () => '0.0.1' },
  BrowserWindow: class {},
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
  dialog: { picked: null, options: null, async showOpenDialog(_win, options) {
    electron.dialog.options = options;
    return { canceled: false, filePaths: [electron.dialog.picked] };
  } },
  clipboard: { writeImage() {} },
  nativeImage: { createFromPath: (file) => ({ isEmpty: () => !fs.existsSync(file), toPNG: () => fs.readFileSync(file) }) },
  net: { fetch: null },
  shell: {}, protocol: {}, Menu: {},
};
stub('electron', electron);

// 실제 프로세스를 띄우는 가짜 mpv. stubborn 이면 종료 부탁을 무시한다.
const fake = { stubborn: false, instances: [], neverReady: false, args: null, props: [], commands: [] };
stub('node-mpv', class extends EventEmitter {
  constructor(options, args) { super(); fake.instances.push(this); fake.args = args; }
  async start() {
    this.mpvPlayer = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    await new Promise((resolve) => this.mpvPlayer.once('spawn', resolve));
    if (fake.neverReady) await new Promise(() => {});
  }
  async observeProperty() {}
  async setProperty(name, value) { fake.props.push([name, value]); }
  async command(cmd, args) { fake.commands.push([cmd, args]); return {}; }
  async quit() { if (!fake.stubborn) this.mpvPlayer.kill(); }
});

const utils = require('../electron/utils.js');
const state = require('../electron/state.js');
const { MpvController } = require('../electron/mpv-controller.js');
require('../electron/ipc.js').registerIpc();

const frame = { url: 'http://localhost:3011/' };
const sent = [];
const webContents = { mainFrame: frame, send: (...args) => sent.push(args) };
state.mainWindow = { webContents, isDestroyed: () => false };
const call = (channel, ...args) => handlers.get(channel)({ sender: webContents, senderFrame: frame }, ...args);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const coded = (code) => Object.assign(new Error(code), { code });

// ---------- 교체 중 공간 부족 ----------

// 하드 링크가 없고 여유 공간도 없는 드라이브.
function fullLinklessDrive(t) {
  t.mock.method(fs.promises, 'link', async () => { throw coded('ENOTSUP'); });
  t.mock.method(fs.promises, 'statfs', async () => ({ bavail: 0n, bsize: 4096n }));
}

test('교체 중 공간 부족: 원래 파일이 제자리에 그대로 있고 빈 파일도 다른 이름의 파일도 남지 않는다', async (t) => {
  const dir = tempDir();
  const target = path.join(dir, '결과.mp4');
  fs.writeFileSync(target, '원래 내용');
  const job = { path: target, replace: utils.fileIdentity(target) };
  fullLinklessDrive(t);
  await assert.rejects(utils.writeOutput(job, '새 내용'), (error) => error.code === 'ENOSPC' && !error.backup);
  assert.equal(fs.readFileSync(target, 'utf8'), '원래 내용');
  assert.deepEqual(fs.readdirSync(dir), ['결과.mp4']);
});

test('쓰는 도중 공간이 떨어져도 쓰다 만 파일을 지우고 원래 파일을 되돌린다', async (t) => {
  const dir = tempDir();
  const target = path.join(dir, '결과.mp4');
  fs.writeFileSync(target, '원래 내용');
  const job = { path: target, replace: utils.fileIdentity(target) };
  t.mock.method(fs.promises, 'link', async () => { throw coded('ENOTSUP'); });
  const { open } = fs.promises;
  t.mock.method(fs.promises, 'open', async (file, flags) => {
    const handle = await open(file, flags);
    if (flags === 'wx' && file === target) handle.write = async () => { throw coded('ENOSPC'); };
    return handle;
  });
  await assert.rejects(utils.writeOutput(job, '새 내용'), { code: 'ENOSPC' });
  assert.equal(fs.readFileSync(target, 'utf8'), '원래 내용');
  assert.deepEqual(fs.readdirSync(dir), ['결과.mp4']);
});

test('원래 파일을 되돌릴 수 없으면 백업이 어디 있는지 알려 주고, 백업은 지우지 않는다', async (t) => {
  const dir = tempDir();
  const target = path.join(dir, '결과.mp4');
  fs.writeFileSync(target, '원래 내용');
  const job = { path: target, replace: utils.fileIdentity(target) };
  fullLinklessDrive(t);
  const { rename } = fs.promises;
  let renames = 0;
  t.mock.method(fs.promises, 'rename', async (...args) => {
    renames += 1;
    if (renames > 1) throw coded('EACCES');
    return rename(...args);
  });
  await assert.rejects(utils.writeOutput(job, '새 내용'), (error) => {
    assert.equal(error.code, 'ENOSPC');
    assert.ok(error.message.includes(error.backup));
    assert.equal(fs.readFileSync(error.backup, 'utf8'), '원래 내용');
    return true;
  });
  assert.equal(fs.readdirSync(dir).length, 1, '백업 말고는 남지 않는다');
});

// ---------- 목록 ----------

test('폴더 다시 읽기: 5,000개가 넘어도 모두 주고, 연결이 끊긴 폴더는 빈 목록이 아니라 null 이다', async () => {
  const dir = tempDir();
  for (let i = 0; i < 5200; i += 1) fs.writeFileSync(path.join(dir, `영상 ${i}.mp4`), '');
  fs.writeFileSync(path.join(dir, '메모.txt'), '');
  const files = await call('playlist:scan', dir);
  assert.equal(files.length, 5200);
  assert.equal(path.basename(files[10]), '영상 10.mp4', '숫자 순서');
  assert.equal(await call('playlist:scan', path.join(dir, '없는 폴더')), null);
  await assert.rejects(call('playlist:scan', '상대 경로'), /올바르지 않습니다/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- 시크릿 ----------

test('시크릿: 열기 창에서 고른 파일을 Windows 최근 항목에 남기지 않는다', async () => {
  const video = path.join(tempDir(), 'a.mp4');
  fs.writeFileSync(video, 'x');
  electron.dialog.picked = video;
  await call('dialog:openVideo', { secret: true });
  assert.ok(electron.dialog.options.properties.includes('dontAddToRecent'));
  await call('dialog:openVideo', { secret: false });
  assert.equal(electron.dialog.options.properties.includes('dontAddToRecent'), false);
});

// ---------- 업데이트 ----------

test('자동 확인 도중 끄거나 건너뛰면 그 설정으로 판단한다', async () => {
  const answer = { latest_version: '9.0.0', min_supported_version: '0.0.1', killswitch: false, release_notes: '' };
  const during = async (change) => {
    await call('updates:setAutoCheck', true);
    await call('updates:clearSuppression');
    electron.net.fetch = async () => {
      await change?.();
      return new Response(JSON.stringify(answer));
    };
    return call('updates:autoCheck');
  };
  const normal = await during();
  assert.equal(normal.checked, true);
  assert.equal(normal.show, true, `새 버전이 있으면 알린다 (${JSON.stringify(normal.result)})`);
  const off = await during(() => call('updates:setAutoCheck', false));
  assert.deepEqual([off.show, off.prefs.auto_check_enabled], [false, false]);
  const skipped = await during(() => call('updates:skipVersion', normal.result.latest));
  assert.deepEqual([skipped.show, skipped.prefs.skipped_version], [false, normal.result.latest]);
});

// ---------- 클립보드 ----------

test('클립보드 캡처: 동시에 불러도 서로 다른 전용 폴더를 쓰고 끝나면 그 폴더만 지운다', async () => {
  const used = [];
  state.mpv = {
    lastStatus: { filename: 'a.mp4' },
    getProperty: async (name) => ({ path: 'a.mp4', 'time-pos': 1, 'filename/no-ext': 'a' })[name] ?? 1,
    screenshotToFile: async (file) => {
      used.push(file);
      assert.deepEqual(fs.readdirSync(path.dirname(file)), [], '새로 만든 빈 폴더');
      fs.writeFileSync(file, 'png');
      await delay(20);
    },
  };
  try {
    await Promise.all([call('capture:copyCurrent'), call('capture:copyCurrent')]);
    assert.ok(used.length >= 1);
    await call('capture:copyCurrent');
    assert.equal(new Set(used.map((file) => path.dirname(file))).size, used.length);
    for (const file of used) assert.equal(fs.existsSync(path.dirname(file)), false);
  } finally {
    state.mpv = null;
  }
});

// ---------- 자막 ----------

test('자막: 열기 창에서 고른 실제 파일이고 허용 확장자일 때만 mpv 에 넘긴다', async () => {
  const dir = tempDir();
  const sub = path.join(dir, '자막.srt');
  const other = path.join(dir, '다른.srt');
  const text = path.join(dir, '비밀.txt');
  for (const file of [sub, other, text]) fs.writeFileSync(file, 'x');
  const sent = [];
  state.mpv = { lastStatus: {}, command: async (...args) => { sent.push(args); } };
  try {
    electron.dialog.picked = sub;
    const picked = await call('dialog:openSubtitle');
    await call('mpv:command', 'addSub', picked);
    assert.deepEqual(sent, [['addSub', sub]]);
    await assert.rejects(call('mpv:command', 'addSub', other), /고르지 않은/);
    await assert.rejects(call('mpv:command', 'addSub', 'https://example.com/a.srt'), /찾을 수 없습니다/);
    for (const wrong of [text, dir]) {
      electron.dialog.picked = wrong;
      await assert.rejects(call('dialog:openSubtitle'));
      await assert.rejects(call('mpv:command', 'addSub', wrong));
    }
    fs.rmSync(sub);
    await assert.rejects(call('mpv:command', 'addSub', sub), /찾을 수 없습니다/);
    assert.equal(sent.length, 1);
  } finally {
    state.mpv = null;
  }
});

// ---------- 메모 연결 ----------

test('내용 비교: 이전 경로에 다른 파일이 놓였으면 없는 것으로 보고, 다른 영상을 열면 멈춘다', async () => {
  const { mediaIdentity } = require('../electron/media-identity.js');
  const dir = tempDir();
  const [now, old] = ['now.mp4', 'old.mp4'].map((name) => path.join(dir, name));
  fs.writeFileSync(now, 'same');
  fs.writeFileSync(old, 'same');
  const identity = await mediaIdentity(old);
  state.mpv = { lastStatus: { filename: now } };
  try {
    const previous = { path: old, videoId: identity.videoId, stamp: identity.stamp };
    assert.equal(await call('media:compare', previous), 'same');
    fs.writeFileSync(old, '다른 영상');
    assert.equal(await call('media:compare', previous), 'missing');
    fs.rmSync(old);
    assert.equal(await call('media:compare', previous), 'missing');
    state.mpv.lastStatus.filename = null;
    assert.equal(await call('media:compare', previous), 'unknown');
  } finally {
    state.mpv = null;
  }
});

// ---------- 종료 ----------

test('종료: mpv 프로세스가 실제로 끝난 뒤에 끝났다고 하고, 안 끝나면 직접 띄운 것만 정리한다', async () => {
  const bystander = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  try {
    for (const stubborn of [false, true]) {
      fake.stubborn = stubborn;
      const controller = new MpvController({ mpvBinary: 'mpv.exe' });
      await controller.warmup();
      const { pid } = fake.instances.at(-1).mpvPlayer;
      assert.ok(alive(pid));
      assert.equal(await controller.dispose(), true);
      assert.equal(alive(pid), false);
    }
    // 아직 준비 중일 때 닫아도 남지 않는다.
    Object.assign(fake, { stubborn: false, neverReady: true });
    const controller = new MpvController({ mpvBinary: 'mpv.exe' });
    controller.warmup().catch(() => {});
    assert.equal(await controller.dispose(), true);
    const proc = fake.instances.at(-1).mpvPlayer;
    assert.ok(proc && !alive(proc.pid));
    assert.ok(alive(bystander.pid), '앱이 띄우지 않은 프로세스는 그대로다');
  } finally {
    fake.neverReady = false;
    bystander.kill();
  }
});

test('위치 이동: 키프레임 위치가 없는 형식만 앞에서부터 찾고, 다른 형식으로 넘어가면 되돌린다', async () => {
  const controller = new MpvController({ mpvBinary: 'mpv.exe' });
  await controller.warmup();
  const mpv = fake.instances.at(-1);
  mpv.load = async () => {};
  mpv.play = async () => {};
  mpv.getDuration = async () => 10;
  mpv.getProperty = async () => 1;
  const from = fake.props.length;
  const log = [];
  try {
    for (const name of ['가.mp4', '나.TS', '다.m2ts', '라.mkv', '마.mpg']) {
      await controller.open(path.join(userData, name));
      log.push(fake.props.slice(from).filter(([prop]) => prop === 'hr-seek-demuxer-offset').map(([, value]) => value));
    }
  } finally {
    await controller.dispose();
  }
  assert.deepEqual(log, [[], [5], [5], [5, 0], [5, 0, 5]]);
});

test('mpv: 참조를 막고 사용자 설정 · 스크립트를 읽지 않으며, 자막 자동 탐색과 인코딩 명령은 남긴다', async () => {
  fake.stubborn = false;
  const controller = new MpvController({ mpvBinary: 'mpv.exe' });
  try {
    await controller.warmup();
    const args = fake.args;
    for (const flag of [
      '--no-config', '--load-scripts=no', '--no-ytdl', '--access-references=no',
      '--load-stats-overlay=no', '--load-console=no', '--load-commands=no',
      '--load-select=no', '--load-positioning=no', '--load-auto-profiles=no', '--load-context-menu=no',
    ]) {
      assert.ok(args.includes(flag), flag);
    }
    assert.ok(args.includes('--sub-auto=fuzzy'));
    assert.ok(args.includes('--sub-file-paths=subs;sub;자막'));
    assert.equal(args.some((a) => a.startsWith('--autoload-files=no')), false, '외부 자막 자동 탐색을 막지 않는다');
    await controller.setProperty('sub-codepage', '+cp949');
    await controller.command('reloadSubs');
    assert.deepEqual(fake.props.at(-1), ['sub-codepage', '+cp949']);
    assert.deepEqual(fake.commands.at(-1), ['sub-reload', []]);
  } finally {
    await controller.dispose();
  }
});

test('탐색기 열기 실패: 대기 중이던 이유를 렌더러 준비 뒤 app:open-failure 로 보낸다', async () => {
  sent.length = 0;
  state.rendererReady = false;
  state.pendingOpenFailures.push('파일을 찾을 수 없습니다: Z:\\없는.mp4');
  try {
    await call('app:rendererReady');
    assert.deepEqual(
      sent.filter(([channel]) => channel === 'app:open-failure'),
      [['app:open-failure', '파일을 찾을 수 없습니다: Z:\\없는.mp4']],
    );
    assert.deepEqual(state.pendingOpenFailures, []);
  } finally {
    state.pendingOpenFailures.length = 0;
  }
});

test('더블클릭 시간: 윈도우 레지스트리 출력을 읽고, IPC 로 값을 돌려준다', async () => {
  const { parseDoubleClickTime } = require('../electron/system-prefs.js');
  const output = '\r\nHKEY_CURRENT_USER\\Control Panel\\Mouse\r\n    DoubleClickSpeed    REG_SZ    750\r\n\r\n';
  assert.equal(parseDoubleClickTime(output), 750);
  assert.equal(parseDoubleClickTime('아무것도 없음'), null);
  assert.equal(parseDoubleClickTime('DoubleClickSpeed REG_SZ 99999'), 5000, '최대값으로 자른다');
  const ms = await call('window:getDoubleClickTime');
  assert.ok(Number.isFinite(ms) && ms >= 100 && ms <= 5000, String(ms));
});

test.after(() => fs.rmSync(userData, { recursive: true, force: true }));
