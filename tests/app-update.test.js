'use strict';
// 플레이어의 앱 안 업데이트 연결부: 작업 중 거부, 설치 프로그램은 mpv 가 완전히 끝난 뒤에만 실행, 설정 파일 모양.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { busyReasonOf, createDeferredSpawn, assertNotUpdating, BUSY_EXPORT, BUSY_CAPTURE, UPDATING } = require('../electron/app-update.js');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const freshState = (over = {}) => ({ currentJob: null, activeExports: 0, capturing: 0, updateInstalling: false, mpv: null, ...over });

test('구간 자르기·내보내기·화면 저장 중에는 이유 글을 돌려주고, 재생만 있을 때는 막지 않는다', () => {
  assert.equal(busyReasonOf(freshState()), null);
  assert.equal(busyReasonOf(freshState({ mpv: { lastStatus: { filename: 'a.mp4' } } })), null);
  assert.equal(busyReasonOf(freshState({ currentJob: {} })), BUSY_EXPORT);
  assert.equal(busyReasonOf(freshState({ activeExports: 1 })), BUSY_EXPORT);
  assert.equal(busyReasonOf(freshState({ capturing: 1 })), BUSY_CAPTURE);
  assert.match(BUSY_EXPORT, /구간/);
  assert.match(BUSY_CAPTURE, /화면/);
});

test('설치 프로그램을 띄우기 시작한 뒤에는 새 작업을 시작하지 않는다', () => {
  assert.doesNotThrow(() => assertNotUpdating(freshState()));
  assert.throws(() => assertNotUpdating(freshState({ updateInstalling: true })), (e) => e.message === UPDATING);
});

function harness(state, { disposeMs = 30, busyAfterDispose = null } = {}) {
  const log = [];
  let busy = null;
  const mpv = {
    dispose: () => new Promise((resolve) => setTimeout(() => { log.push('mpv-ended'); if (busyAfterDispose) busy = busyAfterDispose; resolve(); }, disposeMs)),
  };
  state.mpv = mpv;
  const real = new EventEmitter();
  real.unref = () => log.push('unref');
  const spawn = createDeferredSpawn({
    state,
    busyReason: () => busy || busyReasonOf(state),
    spawnImpl: (file, args) => { log.push(`spawn:${path.basename(file)}`); real.args = args; setImmediate(() => real.emit('spawn')); return real; },
  });
  return { log, spawn, real, setBusy: (v) => { busy = v; } };
}

test('설치 프로그램은 mpv 프로세스가 완전히 끝난 뒤에야 실행되고, 그 사이 mpv 를 새로 만들지 못한다', async () => {
  const state = freshState();
  const h = harness(state);
  const child = h.spawn('C:/x/Setup.exe', ['/S', '--updated', '--force-run'], {});
  assert.equal(state.updateInstalling, true, '미룬 실행이 시작되면 바로 켜진다');
  assert.deepEqual(h.log, [], '아직 아무것도 실행되지 않았다');
  const spawned = new Promise((resolve) => child.once('spawn', resolve));
  await spawned;
  assert.deepEqual(h.log, ['mpv-ended', 'spawn:Setup.exe']);
  assert.deepEqual(h.real.args, ['/S', '--updated', '--force-run']);
  assert.equal(state.mpv, null);
  child.unref();
  assert.ok(h.log.includes('unref'));
});

test('진짜 설치 프로그램이 곧바로 끝나면 exit 를 전하고 mpv 막이를 푼다', async () => {
  const state = freshState();
  const h = harness(state);
  const child = h.spawn('C:/x/Setup.exe', [], {});
  await new Promise((resolve) => child.once('spawn', resolve));
  const exited = new Promise((resolve) => child.once('exit', resolve));
  h.real.emit('exit', 1);
  assert.equal(await exited, 1);
  assert.equal(state.updateInstalling, false);
});

test('mpv 를 끝내는 사이 작업이 시작되면 설치 프로그램을 띄우지 않고 error 로 알린다', async () => {
  const state = freshState();
  const h = harness(state);
  const child = h.spawn('C:/x/Setup.exe', [], {});
  state.capturing = 1; // mpv 를 끝내는 동안 화면 저장이 시작됐다
  const error = await new Promise((resolve) => child.once('error', resolve));
  assert.match(error.message, /화면/);
  assert.ok(!h.log.some((l) => l.startsWith('spawn:')));
  assert.equal(state.updateInstalling, false);
});

test('이미 작업 중이면 mpv 를 건드리지도 않는다', async () => {
  const state = freshState({ activeExports: 1 });
  const h = harness(state);
  const child = h.spawn('C:/x/Setup.exe', [], {});
  const error = await new Promise((resolve) => child.once('error', resolve));
  assert.match(error.message, /구간/);
  assert.deepEqual(h.log, []);
  assert.ok(state.mpv, 'mpv 는 그대로 있다');
  assert.equal(state.updateInstalling, false);
});

test('설치 프로그램을 못 띄우면 error 를 전하고 mpv 막이를 푼다', async () => {
  const state = freshState();
  state.mpv = { dispose: async () => {} };
  const spawn = createDeferredSpawn({ state, busyReason: () => null, spawnImpl: () => { throw new Error('boom'); } });
  const child = spawn('C:/x/Setup.exe', [], {});
  const error = await new Promise((resolve) => child.once('error', resolve));
  assert.equal(error.message, 'boom');
  assert.equal(state.updateInstalling, false);
});

test('공개 업데이트 설정에는 플레이어 전용 공개키와 설치 파일 정보가 있다', () => {
  const product = JSON.parse(read('electron/update-product.json'));
  assert.equal(product.product, 'SsakSsakPlayer');
  assert.equal(product.repository, 'gyqls051-arch/SsakSsak-Player');
  assert.equal(product.assetName, JSON.parse(read('package.json')).build.nsis.artifactName.replace('${ext}', 'exe'));
  assert.deepEqual(product.setupArgs, ['/S', '--updated', '--force-run']);
  assert.match(product.publicKey, /^[a-f0-9]{64}$/);
});

test('연결 지점: 화면 저장은 센다, mpv 는 설치 중 새로 만들지 않는다, 설치 프로그램은 완료 표시를 남긴다', () => {
  const ipc = read('electron/ipc.js');
  assert.match(ipc, /secureHandle\('capture:now', \(_evt, opts\) => counted\(/);
  assert.match(ipc, /secureHandle\('capture:copyCurrent', \(\) => counted\(/);
  assert.match(ipc, /autoUpdate: updateFlow\.enabled\(\)/);
  // 설치 프로그램을 띄운 뒤 앱이 닫히기까지의 틈: 내보내기·구간 자르기·화면 저장은 시작하지 않는다
  assert.equal((ipc.match(/assertNotUpdating\(state\)/g) || []).length, 3);
  assert.match(read('electron/windows.js'), /if \(state\.updateInstalling\) throw/);
  const nsh = read('build/installer.nsh');
  assert.match(nsh, /FileWrite \$R9 "\$\{VERSION\}"/);
  assert.match(nsh, /macro customUnInstall\s+Delete "\$INSTDIR\\install-complete\.txt"/);
  const preload = read('electron/preload.js');
  for (const ch of ['updates:updateNow', 'updates:reinstall', 'updates:progress', 'updates:outcome']) assert.ok(preload.includes(ch), ch);
});
