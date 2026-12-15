// 메인 프로세스 IPC 를 실제 핸들러로 부른다. electron 과 외부 프로세스만 가짜다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const stub = (name, exports) => {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};

const handlers = new Map();
const dialog = { answers: [], boxes: [], savePath: null, onBox: null };
stub('electron', {
  app: { isPackaged: false, getPath: () => os.tmpdir(), getVersion: () => '0.0.0' },
  BrowserWindow: class {},
  ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
  dialog: {
    showMessageBox: async (_win, options) => {
      dialog.boxes.push(options);
      await dialog.onBox?.(options);
      return { response: dialog.answers.shift() ?? options.cancelId };
    },
    showSaveDialog: async () => ({ canceled: false, filePath: dialog.savePath }),
  },
  shell: {}, protocol: {}, Menu: {}, clipboard: {}, nativeImage: {}, net: {},
});
const mpvOptions = [];
stub('node-mpv', class { constructor(options) { mpvOptions.push(options); } });

const utils = require('../electron/utils.js');
const state = require('../electron/state.js');

// 가짜 ffmpeg: 조사 명령에는 목록을, 변환 명령에는 마지막 인자(임시 파일)에 결과를 쓴다.
const ff = { calls: [], procs: [], hold: null, beforeExit: null };
utils.resolveBinary = (name) => name;
utils.spawnTracked = (_bin, args) => {
  const proc = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
  let done = false;
  const close = (code) => { if (!done) { done = true; proc.emit('close', code); } };
  proc.kill = () => setImmediate(close, null);
  ff.calls.push(args);
  ff.procs.push(proc);
  setImmediate(async () => {
    const kind = args.includes('-encoders') ? 'list' : args.at(-1) === '-' ? 'probe' : 'work';
    if (ff.hold === kind) return; // 죽일 때까지 끝나지 않는다
    if (kind === 'list') proc.stdout.emit('data', Buffer.from(' V..... libopenh264 '));
    if (kind === 'work') {
      fs.writeFileSync(args.at(-1), 'new result');
      await ff.beforeExit?.();
    }
    close(0);
  });
  return proc;
};

const { MpvController } = require('../electron/mpv-controller.js');
require('../electron/ipc.js').registerIpc();

const frame = { url: 'http://localhost:3011/' };
const webContents = { mainFrame: frame, send() {} };
state.mainWindow = { webContents, isDestroyed: () => false };
const call = (channel, ...args) => handlers.get(channel)({ sender: webContents, senderFrame: frame }, ...args);

function workspace() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ssakssak-ipc-')));
  const input = path.join(dir, '원본.mp4');
  fs.writeFileSync(input, 'source');
  Object.assign(dialog, { answers: [], boxes: [], savePath: null, onBox: null });
  Object.assign(ff, { calls: [], procs: [], hold: null, beforeExit: null });
  state.approvedOutputPaths.clear();
  return { dir, input, output: path.join(dir, '결과.mp4'), read: (name) => fs.readFileSync(path.join(dir, name), 'utf8') };
}
const start = (w) => call('transcode:start', { input: w.input, output: w.output, presetKey: 'youtube-1080p' });
const until = async (check) => {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail('시간 초과');
};

// 조사 결과를 기억하기 전에 준비 단계부터 시험한다 (아래 두 시험의 순서를 바꾸지 않는다).
test('변환 준비 중: 작업 중으로 잡히고, 중복 시작을 막고, 취소가 조사 프로세스까지 멈춘다', async () => {
  for (const kind of ['list', 'probe']) {
    const w = workspace();
    ff.hold = kind;
    dialog.answers = [0];
    const running = start(w);
    await until(() => ff.calls.length === (kind === 'list' ? 1 : 2));
    assert.ok(state.currentJob, '조사 중에도 작업 중으로 잡혀야 한다');
    await assert.rejects(start(w), /이미 진행 중/);
    await call('transcode:cancel');
    assert.deepEqual(await running, { cancelled: true });
    assert.equal(state.currentJob, null);
    assert.deepEqual(fs.readdirSync(w.dir), ['원본.mp4']);
  }
});

test('앱이 종료 중이면 준비가 끝나도 변환 · 내보내기를 시작하지 않는다', async () => {
  const w = workspace();
  ff.hold = 'list';
  dialog.savePath = w.output;
  const output = await call('dialog:saveFile');
  const running = call('clip:export', { input: w.input, output, start: 0, end: 1 });
  await until(() => ff.calls.length === 1);
  assert.equal(state.activeExports, 1, '인코더 조사 중에도 종료 경고 대상이다');
  state.isQuitting = true;
  ff.procs[0].kill(); // cleanup 이 추적 중인 프로세스를 정리한다
  await assert.rejects(running, /종료 중/);
  state.isQuitting = false;
  assert.equal(state.activeExports, 0);
  assert.equal(ff.calls.length, 1, '남은 조사도 하지 않는다');
});

test('변환하는 사이 같은 이름의 파일이 생기면 덮어쓰지 않고 다른 이름으로 저장한다', async () => {
  const w = workspace();
  dialog.answers = [0]; // "저장하기"
  ff.beforeExit = () => fs.writeFileSync(w.output, '남의 파일');
  const result = await start(w);
  assert.equal(w.read('결과.mp4'), '남의 파일');
  assert.equal(result.output, path.join(w.dir, '결과_2.mp4'));
  assert.equal(result.renamed, true);
  assert.equal(w.read('결과_2.mp4'), 'new result');
  assert.equal(fs.readdirSync(w.dir).length, 3, '임시 파일이 남지 않는다');
});

test('덮어쓰기를 허락한 파일만 교체하고, 그새 바뀌었으면 남겨 둔다', async () => {
  const w = workspace();
  fs.writeFileSync(w.output, 'old');
  dialog.answers = [0];
  const replaced = await start(w);
  assert.match(dialog.boxes[0].message, /이미 있습니다/);
  assert.deepEqual([replaced.output, replaced.renamed], [w.output, false]);
  assert.equal(w.read('결과.mp4'), 'new result');

  dialog.answers = [0];
  ff.beforeExit = () => fs.writeFileSync(w.output, '다른 프로그램이 다시 저장한 내용');
  const kept = await start(w);
  assert.equal(w.read('결과.mp4'), '다른 프로그램이 다시 저장한 내용');
  assert.equal(kept.output, path.join(w.dir, '결과_2.mp4'));

  // 한 번 허락받은 덮어쓰기를 다음 작업이 물려받지 않는다.
  assert.equal(state.approvedOutputPaths.size, 0);
  dialog.answers = [1];
  assert.deepEqual(await start(w), { cancelled: true });
});

test('구간 내보내기도 저장 창에서 고른 뒤 생긴 파일을 덮어쓰지 않는다', async () => {
  const w = workspace();
  dialog.savePath = w.output;
  const output = await call('dialog:saveFile');
  ff.beforeExit = () => fs.writeFileSync(w.output, '남의 파일');
  const result = await call('clip:extract', { input: w.input, output, start: 0, end: 1 });
  assert.equal(w.read('결과.mp4'), '남의 파일');
  assert.deepEqual(result, { path: path.join(w.dir, '결과_2.mp4'), renamed: true });
  await assert.rejects(call('clip:extract', { input: w.input, output, start: 0, end: 1 }), /승인하지 않은/);
});

test('같은 출력 파일로 두 작업을 동시에 시작할 수 없다', async () => {
  const w = workspace();
  ff.hold = 'work';
  dialog.answers = [0];
  const running = start(w);
  await until(() => ff.calls.some((args) => args.includes(w.input)));
  dialog.savePath = w.output;
  const output = await call('dialog:saveFile');
  await assert.rejects(call('clip:extract', { input: w.input, output, start: 0, end: 1 }), /이미 진행 중/);
  await call('transcode:cancel');
  assert.deepEqual(await running, { cancelled: true });
  assert.equal(state.activeOutputs.size, 0);
});

test('하드 링크가 없는 파일 시스템(exFAT)에서도 새로 저장하고, 있는 파일은 지킨다', async (t) => {
  const w = workspace();
  t.mock.method(fs.promises, 'link', async () => {
    throw Object.assign(new Error('EISDIR: illegal operation on a directory, link'), { code: 'EISDIR' });
  });
  const target = path.join(w.dir, '마커.xmp');
  await utils.writeFileAtomic(target, 'one');
  assert.equal(w.read('마커.xmp'), 'one');
  await assert.rejects(utils.writeFileAtomic(target, 'two'), { code: 'EEXIST' });
  assert.equal(w.read('마커.xmp'), 'one');
  assert.equal(await utils.writeOutput({ path: target, replace: null }, 'two'), path.join(w.dir, '마커_2.xmp'));

  // 이름을 차지한 뒤 옮기기에 실패하면 내가 만든 빈 파일만 치운다.
  t.mock.method(fs.promises, 'rename', async () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); });
  await assert.rejects(utils.writeFileAtomic(path.join(w.dir, '실패.xmp'), 'x'), { code: 'EBUSY' });
  assert.deepEqual(fs.readdirSync(w.dir).sort(), ['마커.xmp', '마커_2.xmp', '원본.mp4'].sort());
});

test('하드 링크 미지원이 아닌 오류는 다른 방법으로 다시 시도하지 않는다', async (t) => {
  const w = workspace();
  t.mock.method(fs.promises, 'link', async () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); });
  await assert.rejects(utils.writeFileAtomic(path.join(w.dir, 'a.txt'), 'x'), { code: 'ENOSPC' });
  assert.deepEqual(fs.readdirSync(w.dir), ['원본.mp4']);
});

test('XMP: 재생 중인 원본만 허용하고, 묻는 사이 생긴 파일은 다시 묻는다', async () => {
  const w = workspace();
  const other = path.join(w.dir, '다른영상.mp4');
  fs.writeFileSync(other, 'x');
  const save = (videoPath) => call('markers:exportXmp', { videoPath, captures: [{ time: 1 }], fps: 30 });
  state.mpv = { lastStatus: { filename: w.input } };
  try {
    await assert.rejects(save(other), /재생 중인 영상이 아니라서/);
    state.mpv.lastStatus.filename = null;
    await assert.rejects(save(w.input), /재생 중인 영상이 아니라서/);
    state.mpv.lastStatus.filename = w.input;

    const xmp = path.join(w.dir, '원본.xmp');
    dialog.answers = [0, 2]; // 저장하기 → (그새 생김) → 취소
    dialog.onBox = () => { if (dialog.boxes.length === 1) fs.writeFileSync(xmp, '남의 마커'); };
    assert.equal(await save(w.input), null);
    assert.equal(dialog.boxes.length, 2);
    assert.match(dialog.boxes[1].message, /이미 있습니다/);
    assert.equal(w.read('원본.xmp'), '남의 마커');

    Object.assign(dialog, { answers: [1], boxes: [], onBox: null }); // 덮어쓰기
    assert.equal(await save(w.input), xmp);
    assert.match(w.read('원본.xmp'), /xmpmeta/);

    // 묻는 사이 다른 영상으로 바뀌면 저장하지 않는다.
    Object.assign(dialog, { answers: [0], boxes: [], onBox: () => { state.mpv.lastStatus.filename = other; } });
    await assert.rejects(save(w.input), /재생 중인 영상이 아니라서/);
  } finally {
    state.mpv = null;
  }
});

test('XMP: 링크된 폴더로 연 영상은 실제 폴더를 보여 주고 거기에 저장한다', async () => {
  const w = workspace();
  const link = path.join(workspace().dir, '바로가기');
  fs.symlinkSync(w.dir, link, 'junction');
  const opened = path.join(link, '원본.mp4');
  state.mpv = { lastStatus: { filename: opened } };
  try {
    dialog.answers = [0];
    const saved = await call('markers:exportXmp', { videoPath: opened, captures: [{ time: 1 }], fps: 30 });
    assert.equal(saved, path.join(w.dir, '원본.xmp'));
    assert.ok(dialog.boxes[0].detail.includes(saved));
  } finally {
    state.mpv = null;
  }
});

test('mpv: 실행마다 다른 IPC 주소를 쓰고 공용 기본 주소에는 붙지 않는다', async () => {
  for (let i = 0; i < 2; i += 1) await new MpvController({ mpvBinary: 'mpv.exe' }).warmup().catch(() => {});
  const [a, b] = mpvOptions.map((o) => o.socket);
  assert.match(a, /ssakssak-player-\d+-[0-9a-f]{24}/);
  assert.notEqual(a, b);
});
