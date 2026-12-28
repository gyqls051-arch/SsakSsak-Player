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
const dialog = { answers: [], boxes: [], savePath: null, onSave: null, onBox: null };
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
    showSaveDialog: async () => {
      dialog.onSave?.();
      return { canceled: false, filePath: dialog.savePath };
    },
  },
  shell: {}, protocol: {}, Menu: {}, clipboard: {}, nativeImage: {}, net: {},
});
const mpvOptions = [];
stub('node-mpv', class { constructor(options) { mpvOptions.push(options); } });

const utils = require('../electron/utils.js');
const state = require('../electron/state.js');

// 가짜 ffmpeg: 조사 명령에는 목록을, 변환 명령에는 마지막 인자(임시 파일)에 결과를 쓴다.
const ff = { calls: [], procs: [], hold: null, beforeExit: null, work: null };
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
      if (ff.work && (await ff.work(args)) === false) return close(1);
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
  Object.assign(dialog, { answers: [], boxes: [], savePath: null, onSave: null, onBox: null });
  Object.assign(ff, { calls: [], procs: [], hold: null, beforeExit: null, work: null });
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

test('구간 작업이 형식이나 입력 때문에 거부돼도 덮어쓰기 허락이 다음 작업에 남지 않는다', async () => {
  const w = workspace();
  const mkv = path.join(w.dir, '기존.mkv');
  fs.writeFileSync(mkv, 'old');
  await new Promise((r) => setTimeout(r, 50));
  dialog.savePath = mkv;
  for (const [channel, input, error] of [
    ['clip:export', w.input, /허용되지 않은 출력 형식/],
    ['clip:gif', w.input, /허용되지 않은 출력 형식/],
    ['clip:extract', '', /누락/],
  ]) {
    const output = await call('dialog:saveFile');
    assert.equal(state.approvedOutputPaths.size, 1);
    await assert.rejects(call(channel, { input, output, start: 0, end: 1 }), error);
    assert.equal(state.approvedOutputPaths.size, 0);
    await assert.rejects(call('clip:extract', { input: w.input, output, start: 0, end: 1 }), /승인하지 않은/);
  }
  assert.equal(w.read('기존.mkv'), 'old');
});

test('무손실 잘라내기: 지원하는 영상 형식은 모두 원본과 같은 형식으로 저장하고, 다른 작업의 형식 검사는 그대로다', async () => {
  const { video } = require('../electron/media-extensions.json');
  assert.equal(video.length, 15);
  const pick = (file) => { dialog.savePath = file; return call('dialog:saveFile'); };
  for (const ext of [...video, 'AVI']) {
    const w = workspace();
    const input = path.join(w.dir, `원본.${ext}`);
    fs.writeFileSync(input, 'source');
    const output = path.join(w.dir, `원본_clip.${ext}`);
    const result = await call('clip:extract', { input, output: await pick(output), start: 0, end: 1 });
    assert.deepEqual(result, { path: output, renamed: false }, ext);
    const args = ff.calls.at(-1);
    assert.equal(args[args.indexOf('-c') + 1], 'copy');
    assert.deepEqual(args.filter((_, i) => args[i - 1] === '-map'), ['0:V?', '0:a?', '0:s?'], '모든 트랙을 담는다');
    assert.equal(path.extname(args.at(-1)), `.${ext}`, '임시 파일의 확장자가 저장 형식을 정한다');
  }

  const w = workspace();
  const avi = path.join(w.dir, '원본.avi');
  fs.writeFileSync(avi, 'source');
  const clip = { input: avi, start: 0, end: 1 };
  // 원본과 다른 형식 · 영상이 아닌 형식은 여전히 받지 않는다.
  for (const [input, name] of [[avi, 'a.wmv'], [avi, 'a.exe'], [w.input, 'a.avi'], [path.join(w.dir, 'x.exe'), 'a.exe']]) {
    const output = await pick(path.join(w.dir, name));
    await assert.rejects(call('clip:extract', { ...clip, input, output }), /허용되지 않은 출력 형식/, name);
  }
  for (const channel of ['clip:export', 'clip:gif']) {
    const output = await pick(path.join(w.dir, 'a.avi'));
    await assert.rejects(call(channel, { ...clip, output }), /허용되지 않은 출력 형식/, channel);
  }
  await assert.rejects(
    call('transcode:start', { input: avi, output: path.join(w.dir, 'a.avi'), presetKey: 'youtube-1080p' }),
    /허용되지 않은 출력 형식/,
  );
  assert.equal(ff.calls.length, 0);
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

// 하드 링크가 없는 드라이브에서 복사하는 도중 before 를 실행하고 EBUSY 로 실패시킨다.
function failCopy(t, before) {
  noHardLink(t);
  const { open } = fs.promises;
  t.mock.method(fs.promises, 'open', async (file, flags) => {
    const handle = await open(file, flags);
    if (flags === 'wx') {
      handle.write = async () => {
        await before(file);
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      };
    }
    return handle;
  });
}
function noHardLink(t) {
  t.mock.method(fs.promises, 'link', async () => {
    throw Object.assign(new Error('EISDIR: illegal operation on a directory, link'), { code: 'EISDIR' });
  });
}

test('하드 링크가 없는 파일 시스템(exFAT)에서도 새로 저장하고, 있는 파일은 지킨다', async (t) => {
  const w = workspace();
  noHardLink(t);
  const target = path.join(w.dir, '마커.xmp');
  await utils.writeFileAtomic(target, 'one');
  assert.equal(w.read('마커.xmp'), 'one');
  await assert.rejects(utils.writeFileAtomic(target, 'two'), { code: 'EEXIST' });
  assert.equal(w.read('마커.xmp'), 'one');
  assert.equal(await utils.writeOutput({ path: target, replace: null }, 'two'), path.join(w.dir, '마커_2.xmp'));

  // 덮어쓰기를 허락받은 파일은 여기서도 교체된다.
  await utils.writeFileAtomic(target, 'three', undefined, { replace: utils.fileIdentity(target) });
  assert.equal(w.read('마커.xmp'), 'three');

  // 복사하다 실패하면 쓰다 만 내 파일만 지운다 (0바이트 파일을 남기지 않는다).
  failCopy(t, async () => {});
  await assert.rejects(utils.writeFileAtomic(path.join(w.dir, '실패.xmp'), 'x'), { code: 'EBUSY' });
  assert.deepEqual(fs.readdirSync(w.dir).sort(), ['마커.xmp', '마커_2.xmp', '원본.mp4'].sort());
});

// 하드 링크가 없는 드라이브에서 최종 이름을 새로 만든 직후 edit(파일, 핸들) 을 실행한다.
function afterCreate(t, target, edit) {
  noHardLink(t);
  const { open } = fs.promises;
  t.mock.method(fs.promises, 'open', async (file, flags) => {
    const handle = await open(file, flags);
    if (flags === 'wx' && file === target) edit(file, handle);
    return handle;
  });
}

test('하드 링크가 없을 때: 만든 직후 이름을 빼앗기면 성공으로 치지 않고 다른 이름으로 저장한다', async (t) => {
  const w = workspace();
  afterCreate(t, w.output, (file) => {
    fs.renameSync(file, path.join(w.dir, '옮겨진 내 파일'));
    fs.writeFileSync(file, '남의 파일');
  });
  const saved = await utils.writeOutput({ path: w.output, replace: null }, 'mine');
  assert.equal(w.read('결과.mp4'), '남의 파일');
  assert.equal(saved, path.join(w.dir, '결과_2.mp4'));
  assert.equal(w.read('결과_2.mp4'), 'mine');
});

test('하드 링크가 없을 때: 파일 번호를 알 수 없으면 성공으로 치지 않고, 파일은 남겨 위치를 알린다', async (t) => {
  const w = workspace();
  afterCreate(t, w.output, (_file, handle) => {
    const { stat } = handle;
    handle.stat = async (options) => Object.assign(await stat.call(handle, options), { ino: 0n });
  });
  await assert.rejects(utils.writeOutput({ path: w.output, replace: null }, 'mine'), /확인할 수 없는 드라이브.*\n.*결과\.mp4/);
  assert.equal(w.read('결과.mp4'), 'mine');
});

test('덮어쓰기 직전: 크기와 수정 시각까지 같은 다른 파일도 파일 번호로 구분해 지킨다', async (t) => {
  for (const linkless of [false, true]) {
    const w = workspace();
    const other = path.join(w.dir, '다른 파일');
    const when = new Date('2026-01-01T00:00:00Z');
    for (const [file, text] of [[w.output, 'AAAA'], [other, 'BBBB']]) {
      fs.writeFileSync(file, text);
      fs.utimesSync(file, when, when);
    }
    const replace = utils.fileIdentity(w.output);
    const stamp = (identity) => identity.split(':').slice(2).join(':');
    assert.equal(stamp(utils.fileIdentity(other)), stamp(replace));
    const { rename } = fs.promises;
    const renames = t.mock.method(fs.promises, 'rename', async (from, to) => {
      fs.renameSync(other, w.output);
      return rename(from, to);
    });
    if (linkless) noHardLink(t);
    const saved = await utils.writeOutput({ path: w.output, replace }, 'mine');
    renames.mock.restore();
    assert.equal(w.read('결과.mp4'), 'BBBB');
    assert.equal(saved, path.join(w.dir, '결과_2.mp4'));
    assert.equal(w.read('결과_2.mp4'), 'mine');
  }
});

test('하드 링크가 없을 때: 예약한 이름을 다른 앱이 가져가면 0바이트 파일이라도 지우지 않는다', async (t) => {
  const w = workspace();
  const target = path.join(w.dir, '마커.xmp');
  failCopy(t, async (file) => {
    if (file !== target) return;
    fs.renameSync(file, path.join(w.dir, '옮겨진 내 파일'));
    fs.writeFileSync(file, '');
  });
  await assert.rejects(utils.writeFileAtomic(target, 'x'), { code: 'EBUSY' });
  assert.equal(w.read('마커.xmp'), '', '다른 앱의 빈 파일이 남아 있어야 한다');
});

test('하드 링크가 없을 때: 복사가 끝나기 전에 이름을 빼앗기면 그 파일은 두고 다른 이름으로 저장한다', async (t) => {
  const w = workspace();
  noHardLink(t);
  const { open } = fs.promises;
  t.mock.method(fs.promises, 'open', async (file, flags) => {
    const handle = await open(file, flags);
    if (flags === 'wx' && file === w.output) {
      const { sync } = handle;
      handle.sync = async () => {
        await sync.call(handle);
        fs.renameSync(file, path.join(w.dir, '옮겨진 내 파일'));
        fs.writeFileSync(file, '남의 파일');
      };
    }
    return handle;
  });
  const saved = await utils.writeOutput({ path: w.output, replace: null }, 'mine');
  assert.equal(w.read('결과.mp4'), '남의 파일');
  assert.equal(saved, path.join(w.dir, '결과_2.mp4'));
  assert.equal(w.read('결과_2.mp4'), 'mine');
});

test('덮어쓰기 직전: 마지막 확인과 이동 사이에 바뀐 파일도 지키고 다른 이름으로 저장한다', async (t) => {
  for (const linkless of [false, true]) {
    const w = workspace();
    fs.writeFileSync(w.output, 'old');
    const replace = utils.fileIdentity(w.output);
    const { rename } = fs.promises;
    const renames = t.mock.method(fs.promises, 'rename', async (from, to) => {
      fs.writeFileSync(w.output, '다른 앱이 방금 저장한 내용');
      return rename(from, to);
    });
    if (linkless) noHardLink(t);
    const saved = await utils.writeOutput({ path: w.output, replace }, 'mine');
    renames.mock.restore();
    assert.equal(renames.mock.callCount(), 1);
    assert.equal(w.read('결과.mp4'), '다른 앱이 방금 저장한 내용');
    assert.equal(saved, path.join(w.dir, '결과_2.mp4'));
    assert.deepEqual(fs.readdirSync(w.dir).sort(), ['결과.mp4', '결과_2.mp4', '원본.mp4'].sort(), '임시 파일이 남지 않는다');
  }
});

test('덮어쓰기: 이전 파일을 비켜 둔 사이 생긴 파일을 덮어쓰지 않고, 이전 파일도 남긴다', async (t) => {
  const w = workspace();
  fs.writeFileSync(w.output, 'old');
  const replace = utils.fileIdentity(w.output);
  const { rename } = fs.promises;
  t.mock.method(fs.promises, 'rename', async (from, to) => {
    await rename(from, to);
    fs.writeFileSync(w.output, '끼어든 파일');
  });
  const saved = await utils.writeOutput({ path: w.output, replace }, 'mine');
  assert.equal(w.read('결과.mp4'), '끼어든 파일');
  assert.equal(w.read(path.basename(saved)), 'mine');
  const kept = fs.readdirSync(w.dir).find((name) => name.includes('.ssakssak-old-'));
  assert.equal(w.read(kept), 'old');
});

test('저장 창: 창을 열기 전부터 있던 파일만 교체하고, 닫힌 직후 생긴 파일은 다른 이름으로 저장한다', async () => {
  const w = workspace();
  const extract = (output) => call('clip:extract', { input: w.input, output, start: 0, end: 1 });
  dialog.savePath = w.output;
  dialog.onSave = () => fs.writeFileSync(w.output, '그새 생긴 파일');
  const result = await extract(await call('dialog:saveFile'));
  assert.equal(w.read('결과.mp4'), '그새 생긴 파일');
  assert.deepEqual(result, { path: path.join(w.dir, '결과_2.mp4'), renamed: true });

  dialog.onSave = null;
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await extract(await call('dialog:saveFile')), { path: w.output, renamed: false });
  assert.equal(w.read('결과.mp4'), 'new result');
});

test('원본 보호: 정션 · 하드 링크로 이름이 달라도 같은 파일이면 저장 창의 선택과 무관하게 거부한다', async () => {
  const w = workspace();
  const link = path.join(workspace().dir, '바로가기');
  fs.symlinkSync(w.dir, link, 'junction');
  const viaLink = path.join(link, '원본.mp4');
  const hard = path.join(w.dir, '하드링크.mp4');
  fs.linkSync(w.input, hard);
  await new Promise((r) => setTimeout(r, 50));
  for (const [input, output] of [[viaLink, w.input], [w.input, viaLink], [w.input, hard]]) {
    for (const channel of ['clip:extract', 'clip:export']) {
      dialog.savePath = output;
      const picked = await call('dialog:saveFile');
      await assert.rejects(call(channel, { input, output: picked, start: 0, end: 1 }), /덮어쓸 수 없습니다/);
    }
    dialog.answers = [0];
    await assert.rejects(call('transcode:start', { input, output, presetKey: 'youtube-1080p' }), /덮어쓸 수 없습니다/);
    assert.equal(w.read('원본.mp4'), 'source');
  }
  assert.equal(ff.calls.length, 0);
  assert.equal(state.approvedOutputPaths.size, 0, '거부한 작업의 허락을 남기지 않는다');
});

test('취소와 저장의 경계: 받아들인 취소는 저장하지 않고, 저장 중이면 거절한다', async (t) => {
  const w = workspace();
  fs.writeFileSync(w.output, 'old');

  // 확인창이 떠 있는 동안 취소하면 허락도 함께 버린다.
  dialog.answers = [0];
  dialog.onBox = async () => assert.equal(await call('transcode:cancel'), true);
  assert.deepEqual(await start(w), { cancelled: true });
  assert.equal(state.approvedOutputPaths.size, 0);
  assert.equal(w.read('결과.mp4'), 'old');
  dialog.onBox = null;

  // ffmpeg 가 끝나기 직전의 취소는 받아들이고, 저장하지 않는다.
  dialog.answers = [0];
  ff.beforeExit = async () => assert.equal(await call('transcode:cancel'), true);
  assert.deepEqual(await start(w), { cancelled: true });
  assert.equal(w.read('결과.mp4'), 'old');
  ff.beforeExit = null;

  // 파일을 저장하기 시작한 뒤의 취소는 거절하고, 화면에 알린다.
  const sent = [];
  webContents.send = (channel, data) => sent.push([channel, data]);
  const { link } = fs.promises;
  let answer;
  t.mock.method(fs.promises, 'link', async (...args) => {
    answer ??= await call('transcode:cancel');
    return link(...args);
  });
  dialog.answers = [0];
  const done = await start(w);
  webContents.send = () => {};
  assert.equal(answer, false);
  assert.equal(done.output, w.output);
  assert.equal(w.read('결과.mp4'), 'new result');
  const committing = sent.filter(([, data]) => data.committing);
  assert.equal(committing.length, 1);
  assert.equal(committing[0][1].jobId, done.jobId);
  assert.equal(await call('transcode:cancel'), false, '끝난 뒤에는 취소할 것이 없다');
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
    assert.deepEqual(fs.readdirSync(w.dir).sort(), ['다른영상.mp4', '원본.mp4', '원본.xmp'].sort(), '비켜 둔 이전 파일을 남기지 않는다');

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

test('XMP: 확장자 없는 원본과 점이 있는 폴더에서도 같은 폴더의 다른 파일에만 저장한다', async (t) => {
  const w = workspace();
  const dir = path.join(w.dir, 'camera.v2');
  fs.mkdirSync(dir);
  const real = path.join(dir, 'take');
  fs.writeFileSync(real, 'real video');
  const opened = path.join(w.dir, '재생.mp4');
  const save = () => call('markers:exportXmp', { videoPath: opened, captures: [{ time: 1 }], fps: 30 });
  const open = (target) => {
    fs.rmSync(opened, { force: true });
    fs.symlinkSync(target, opened, 'file');
  };
  try {
    open(real);
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('이 PC 에서는 파일 심볼릭 링크를 만들 권한이 없다');
    return;
  }
  state.mpv = { lastStatus: { filename: opened } };
  try {
    dialog.answers = [0];
    assert.equal(await save(), path.join(dir, 'take.xmp'));
    assert.match(dialog.boxes[0].message, /마커 파일을 만들까요/);
    dialog.answers = [1]; // 이번에는 이미 있는 마커를 덮어쓴다
    assert.equal(await save(), path.join(dir, 'take.xmp'));
    dialog.answers = [0];
    assert.equal(await save(), path.join(dir, 'take.ssakssak.xmp'));
    assert.equal(fs.readFileSync(real, 'utf8'), 'real video');
    assert.deepEqual(fs.readdirSync(w.dir).sort(), ['camera.v2', '원본.mp4', '재생.mp4'].sort(), '폴더 밖에 만들지 않는다');

    // 원본 자체가 .xmp 이름이거나 마커 이름이 원본의 하드 링크면 묻지도 않고 거부한다.
    const odd = path.join(dir, 'odd.xmp');
    fs.writeFileSync(odd, 'real video');
    open(odd);
    const asked = dialog.boxes.length;
    await assert.rejects(save(), /같은 파일을 가리켜/);
    fs.rmSync(path.join(dir, 'take.xmp'));
    fs.linkSync(real, path.join(dir, 'take.xmp'));
    open(real);
    await assert.rejects(save(), /같은 파일을 가리켜/);
    assert.equal(dialog.boxes.length, asked);
    assert.equal(fs.readFileSync(real, 'utf8'), 'real video');
  } finally {
    state.mpv = null;
  }
});

test('종료 팝업: 떠 있는 동안 시작된 내보내기를 중단하겠다고 하기 전에는 닫지 않는다', async () => {
  const w = workspace();
  const { createQuitPrompt } = require('../electron/quit-prompt.js');
  const prompts = [];
  let closed = 0;
  state.quitPrompt = createQuitPrompt({
    currentWork: require('../electron/windows.js').currentWork,
    showPrompt: (info) => prompts.push(info),
    confirmNative: async () => false,
    close: () => { closed += 1; },
  });
  try {
    dialog.savePath = w.output;
    const output = await call('dialog:saveFile');
    state.quitPrompt.request();
    await call('app:quitPromptShown', prompts[0].promptId);
    ff.hold = 'work';
    const running = call('clip:extract', { input: w.input, output, start: 0, end: 1 });
    await until(() => ff.procs.length === 1);
    await call('app:confirmQuit', prompts[0].promptId);
    assert.equal(closed, 0);
    assert.equal(prompts[1].working, true);
    await call('app:confirmQuit', prompts[0].promptId);
    await call('app:confirmQuit'); // 번호 없는 응답
    assert.equal(closed, 0);
    await call('app:confirmQuit', prompts[1].promptId);
    assert.equal(closed, 1);
    ff.procs[0].kill();
    await assert.rejects(running);
  } finally {
    state.quitPrompt = null;
  }
});

test('mpv: 실행마다 다른 IPC 주소를 쓰고 공용 기본 주소에는 붙지 않는다', async () => {
  for (let i = 0; i < 2; i += 1) await new MpvController({ mpvBinary: 'mpv.exe' }).warmup().catch(() => {});
  const [a, b] = mpvOptions.map((o) => o.socket);
  assert.match(a, /ssakssak-player-\d+-[0-9a-f]{24}/);
  assert.notEqual(a, b);
});

// mpv 가 Error 가 아닌 일반 객체·문자열로 거절한 오류가 IPC 경계를 넘으며
// '[object Object]' 로 변질되지 않고 원인이 담긴 Error 로 전달되는지 시험한다.
function fakeCaptureMpv(w, shot) {
  return {
    getProperty: async (name) => ({
      'filename/no-ext': '원본',
      path: w.input,
      'time-pos': 10,
      'estimated-frame-number': 240,
    })[name],
    screenshotToFile: shot,
  };
}

test('캡처: mpv 의 일반 객체 거절은 원인이 담긴 Error 로 바뀌어 돌아온다', async () => {
  const w = workspace();
  state.captureDir = w.dir;
  const shotCalls = [];
  state.mpv = fakeCaptureMpv(w, async () => {
    shotCalls.push(1);
    throw { errcode: 0, verbose: 'error running command', method: 'screenshot-to-file' }; // node-mpv 형태
  });
  try {
    await assert.rejects(call('capture:now', { format: 'png' }), (error) => {
      assert.ok(error instanceof Error, '렌더러에는 반드시 Error 로 전달해야 한다');
      assert.match(error.message, /error running command/);
      assert.equal(error.message.includes('[object Object]'), false);
      return true;
    });
    assert.equal(shotCalls.length, 1);
    assert.deepEqual(fs.readdirSync(w.dir), ['원본.mp4'], '임시 파일을 남기지 않는다');
  } finally {
    state.mpv = null;
    state.captureDir = null;
  }
});

test('캡처: 저장 위치에 쓸 수 없으면 mpv 를 부르기도 전에 실제 파일시스템 원인으로 거절한다', async () => {
  const w = workspace();
  const notdir = path.join(w.dir, '폴더가 아니라 파일');
  fs.writeFileSync(notdir, 'x');
  state.captureDir = notdir; // 존재는 하지만 디렉터리가 아니라서 안에 쓸 수 없다
  const shotCalls = [];
  state.mpv = fakeCaptureMpv(w, async () => { shotCalls.push(1); });
  try {
    await assert.rejects(call('capture:now', { format: 'png' }), (error) => {
      assert.ok(error instanceof Error);
      assert.ok(error.code, 'EACCES·ENOTDIR 같은 실제 오류 코드가 있어야 한다');
      return true;
    });
    assert.equal(shotCalls.length, 0, '쓰기 시험 없이 mpv 에게 맡기면 원인을 알 수 없다');
    assert.equal(fs.readFileSync(notdir, 'utf8'), 'x', '원래 파일은 건드리지 않는다');
  } finally {
    state.mpv = null;
    state.captureDir = null;
  }
});

// ---------- 목표 용량 ----------

const MB = 1024 * 1024;
// 변환할 때마다 sizes 의 크기로 결과를 만든다. 'fail' 이면 ffmpeg 가 실패한다.
function toTarget(sizes, { sourceSize = 40 * MB, onWork } = {}) {
  const w = workspace();
  fs.truncateSync(w.input, sourceSize);
  const works = [];
  ff.work = async (args) => {
    works.push(args);
    const size = sizes[works.length - 1];
    if (size === 'fail') return false;
    fs.truncateSync(args.at(-1), size);
    await onWork?.(works.length);
    return true;
  };
  dialog.answers = [0];
  const run = () => call('transcode:start', { input: w.input, output: w.output, presetKey: 'discord-8mb', duration: 60 });
  return { w, works, run };
}
const option = (args, name) => args[args.indexOf(name) + 1];
const kbps = (args) => parseInt(option(args, '-b:v'), 10);

test('목표 용량: 결과가 목표보다 크면 더 낮춰 다시 하고, 맞으면 알림 없이 그 결과만 남긴다', async () => {
  const { w, works, run } = toTarget([9 * MB, 7 * MB]);
  const sent = [];
  webContents.send = (_channel, data) => sent.push(data);
  const result = await run();
  webContents.send = () => {};
  assert.equal(works.length, 2);
  assert.ok(kbps(works[1]) < kbps(works[0]));
  assert.notEqual(works[0].at(-1), works[1].at(-1), '앞의 결과를 덮어쓰지 않는다');
  assert.equal(result.warning, undefined);
  assert.equal(fs.statSync(w.output).size, 7 * MB);
  assert.deepEqual(fs.readdirSync(w.dir).sort(), ['결과.mp4', '원본.mp4']);
  assert.deepEqual(sent.filter((p) => p.retry).map((p) => [p.ratio, p.retry]), [[0, '목표보다 커서 2번째로 더 줄이고 있어요']]);
  assert.equal(sent.filter((p) => p.committing).length, 1, '저장은 마지막에 한 번만 한다');
});

test('목표 용량: 끝내 넘으면 가장 작은 결과를 저장하고 넘었다고 알린다', async () => {
  const { w, works, run } = toTarget([20 * MB, 15 * MB, 12 * MB, 10 * MB, 1]);
  const result = await run();
  assert.equal(works.length, 4, '다시 하는 것은 3번까지다');
  assert.match(result.warning, /^목표 용량을 넘었어요 \(실제 10\.0 MB \/ 목표 8\.0 MB\)/);
  assert.equal(fs.statSync(w.output).size, 10 * MB);
  assert.deepEqual(fs.readdirSync(w.dir).sort(), ['결과.mp4', '원본.mp4']);

  // 더 커지거나 실패하면 거기서 멈추고 앞의 결과를 쓴다.
  for (const second of [21 * MB, 'fail']) {
    const again = toTarget([20 * MB, second, 1]);
    assert.match((await again.run()).warning, /실제 20\.0 MB/);
    assert.equal(again.works.length, 2);
    assert.equal(fs.statSync(again.w.output).size, 20 * MB);
    assert.deepEqual(fs.readdirSync(again.w.dir).sort(), ['결과.mp4', '원본.mp4']);
  }
});

test('목표 용량: 원본이 목표보다 작으면 원본을 기준으로 줄이고, 그래도 커지면 알린다', async () => {
  const { works, run } = toTarget([3 * MB, 1.5 * MB], { sourceSize: 2 * MB });
  assert.equal((await run()).warning, undefined);
  assert.equal(works.length, 2);
  const total = kbps(works[0]) + parseInt(option(works[0], '-b:a'), 10);
  assert.ok(total <= (2 * MB * 8) / 60 / 1000, `원본 비트레이트를 넘지 않는다: ${total}`);

  const larger = await toTarget([3 * MB, 3 * MB], { sourceSize: 2 * MB }).run();
  assert.match(larger.warning, /^결과 파일\(3\.0 MB\)이 원본\(2\.0 MB\)보다 커졌어요/);
});

test('목표 용량: 다시 변환하는 중에 취소하거나 종료하면 앞의 결과도 저장하지 않고 임시 파일을 모두 지운다', async () => {
  const cancelled = toTarget([9 * MB, 7 * MB], {
    onWork: async (n) => { if (n === 2) assert.equal(await call('transcode:cancel'), true); },
  });
  assert.deepEqual(await cancelled.run(), { cancelled: true });
  assert.deepEqual(fs.readdirSync(cancelled.w.dir), ['원본.mp4']);

  // 종료할 때는 cleanup.js 가 작업을 취소하고 추적 중인 프로세스를 끝낸다.
  const quitting = toTarget([9 * MB, 7 * MB], {
    onWork: (n) => {
      if (n !== 2) return;
      state.isQuitting = true;
      state.currentJob.cancel();
    },
  });
  try {
    assert.deepEqual(await quitting.run(), { cancelled: true });
  } finally {
    state.isQuitting = false;
  }
  assert.deepEqual(fs.readdirSync(quitting.w.dir), ['원본.mp4']);
  assert.equal(state.currentJob, null);
});

test('목표 용량 계획: 길이에 맞춰 화면 크기와 프레임 수를 낮추고, 더 낮출 것이 없으면 그만둔다', () => {
  const { planTargetSize, planRetry } = require('../electron/transcode.js');
  const plan = (durationSec, inputSize = 0) => planTargetSize({ targetBytes: 25 * MB, audioKbps: 96, durationSec, inputSize });
  assert.deepEqual(plan(60), { videoKbps: 3119, audioKbps: 96, maxWidth: 1920, fps: Infinity });
  // 원본이 작아서 비트레이트를 낮춘 것이면 화면 크기는 그대로다.
  assert.deepEqual([plan(60, 2 * MB).maxWidth, plan(60, 2 * MB).videoKbps < 280], [1920, true]);
  let next = plan(7200);
  assert.deepEqual(next, { videoKbps: 80, audioKbps: 48, maxWidth: 426, fps: 12 });
  let steps = 0;
  while ((next = planRetry(next, 100 * MB, 25 * MB))) steps += 1;
  assert.ok(steps > 0 && steps < 5);
  assert.throws(() => plan(0), /영상 길이가 없습니다/);
});

test('화면 크기: 긴 변을 기준으로 줄여 세로 영상도 줄어들고, 가로 영상의 기준은 그대로다', () => {
  const { scaleFilter } = require('../electron/transcode.js');
  assert.equal(
    scaleFilter(1280),
    "scale='if(gte(iw,ih),max(2,trunc(min(1280,iw)/2)*2),-2)':'if(gte(iw,ih),-2,max(2,trunc(min(1280,ih)/2)*2))':flags=lanczos",
  );
});

test('구간 저장: 영상이 있는 원본인데 결과에 장면이 하나도 없으면 저장했다고 하지 않는다', async () => {
  // [작업, ffmpeg 가 알린 장면 수(그대로 복사하면 없을 수 있다), 결과에 장면이 있나, 원본에 장면이 있나, 저장되나]
  const cases = [
    ['clip:extract', '', false, true, false],
    ['clip:export', 'frame=0\n', false, true, false],
    ['clip:extract', '', true, true, true],
    ['clip:extract', '', false, false, true], // 소리만 있는 원본
    ['clip:export', 'frame=0\nprogress=continue\nframe=25\n', true, true, true],
  ];
  for (const [channel, frames, inOutput, inInput, saved] of cases) {
    const w = workspace();
    dialog.savePath = w.output;
    const output = await call('dialog:saveFile');
    ff.work = (args) => {
      const probing = args.includes('-show_entries');
      const found = args.at(-1) === w.input ? inInput : inOutput;
      const text = probing ? JSON.stringify({ packets: found ? [{ size: '1' }] : [] }) : `${frames}progress=end\n`;
      ff.procs.at(-1).stdout.emit('data', Buffer.from(text));
    };
    const running = call(channel, { input: w.input, output, start: 0, end: 1 });
    if (saved) assert.equal((await running).path, w.output);
    else await assert.rejects(running, /영상 장면이 없습니다/);
    assert.deepEqual(fs.readdirSync(w.dir).sort(), saved ? ['결과.mp4', '원본.mp4'] : ['원본.mp4']);
  }
});

test('재인코딩: 홀수 크기는 짝수로 맞추고, 10비트 · 4:4:4 원본도 흔한 8비트 형식으로 만든다', async () => {
  const filterOf = (args) => args[args.lastIndexOf('-vf') + 1];
  const even = 'crop=trunc(iw/2)*2:trunc(ih/2)*2';
  for (const presetKey of ['youtube-1080p', 'preview-720p', 'discord-8mb', 'bitrate-half']) {
    const w = workspace();
    dialog.answers = [0];
    await call('transcode:start', { input: w.input, output: w.output, presetKey, duration: 1, inputBitrate: 1_000_000 });
    const filter = filterOf(ff.calls.at(-1));
    assert.ok(filter.endsWith(',format=yuv420p|nv12'), presetKey);
    assert.ok(filter.includes('trunc(') && (presetKey !== 'bitrate-half' || filter.startsWith(even)), presetKey);
  }
  const w = workspace();
  dialog.savePath = w.output;
  await call('clip:export', { input: w.input, output: await call('dialog:saveFile'), start: 0, end: 1 });
  const args = ff.calls.at(-1);
  assert.equal(filterOf(args), even);
  assert.equal(args[args.indexOf('-pix_fmt') + 1], 'yuv420p');
});

test('변환 이름을 직접 적을 때 Windows 에서 쓸 수 없는 이름은 변환하기 전에 거부한다', async () => {
  for (const name of ['회의 10:30.mp4', '정말?.mp4', 'a|b.mp4', '별*.mp4', 'nul.mp4', 'COM1.mp4']) {
    const w = workspace();
    dialog.answers = [0];
    const output = `${w.dir}${path.sep}${name}`;
    await assert.rejects(
      call('transcode:start', { input: w.input, output, presetKey: 'youtube-1080p' }),
      /파일 이름에 쓸 수 없는/,
      name,
    );
    assert.equal(ff.calls.length, 0);
    assert.deepEqual(fs.readdirSync(w.dir), ['원본.mp4']);
  }
  const w = workspace();
  w.output = path.join(w.dir, 'console 회의 (1) [끝].mp4');
  dialog.answers = [0];
  assert.equal((await start(w)).output, w.output);
});

test('느린 드라이브: 여는 시간이 지나 실패로 알렸으면 mpv 가 뒤늦게 재생하지 않게 열기를 거둔다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const open = async (load) => {
    const calls = [];
    const controller = new MpvController({ mpvBinary: 'mpv.exe' });
    controller.started = true;
    controller.mpv = { load: () => { calls.push('load'); return load(); }, stop: async () => { calls.push('stop'); } };
    const opened = assert.rejects(controller.open('D:\\영상.mp4'));
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(20_000);
    await opened;
    return calls;
  };
  assert.deepEqual(await open(() => new Promise(() => {})), ['load', 'stop']);
  assert.deepEqual(await open(() => Promise.reject(new Error('손상'))), ['load'], '바로 실패한 열기는 거둘 것이 없다');
});

test('무손실 잘라내기: 영상을 소리 파일로 저장할 때는 장면이 없어도 저장한다', async () => {
  for (const ext of ['.aac', '.wav', '.mp3', '.m4a']) {
    const w = workspace();
    dialog.savePath = path.join(w.dir, `소리${ext}`);
    const output = await call('dialog:saveFile');
    ff.work = (args) => {
      const packets = args.at(-1) === w.input ? [{ size: '1' }] : [];
      const text = args.includes('-show_entries') ? JSON.stringify({ packets }) : 'progress=end\n';
      ff.procs.at(-1).stdout.emit('data', Buffer.from(text));
    };
    const result = await call('clip:extract', { input: w.input, output, start: 0, end: 1 });
    assert.deepEqual(result, { path: output, renamed: false }, ext);
  }
});

test('무손실 잘라내기: 저장 형식이 담지 못하는 트랙이 있으면 트랙을 줄여 저장하고, 다른 오류는 되풀이하지 않는다', async () => {
  const all = ['0:V?', '0:a?', '0:s?'];
  const first = ['0:V?', '0:a:0?'];
  const header = '[out#0/mp4] Could not write header (incorrect codec parameters ?): Invalid argument\n';
  // [실패하는 횟수, ffmpeg 의 오류, 시도한 트랙, 저장되나]
  const cases = [
    [1, header, [all, first], true],
    [2, header, [all, first, []], true],
    [3, header, [all, first, []], false],
    [1, 'No space left on device\n', [all], false],
  ];
  for (const [failures, message, tried, saved] of cases) {
    const w = workspace();
    dialog.savePath = w.output;
    const output = await call('dialog:saveFile');
    ff.work = () => {
      if (ff.calls.length > failures) return true;
      ff.procs.at(-1).stderr.emit('data', Buffer.from(message));
      return false;
    };
    const running = call('clip:extract', { input: w.input, output, start: 0, end: 1 });
    if (saved) assert.deepEqual(await running, { path: w.output, renamed: false });
    else await assert.rejects(running, /ffmpeg clip exited 1/);
    assert.deepEqual(ff.calls.map((args) => args.filter((_, i) => args[i - 1] === '-map')), tried);
    assert.deepEqual(fs.readdirSync(w.dir).sort(), saved ? ['결과.mp4', '원본.mp4'] : ['원본.mp4']);
  }
});
