// 버전 · 업데이트 창: 다시 열면 이전 정보가 남지 않고, 닫은 창의 늦은 응답과 오류를 버린다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'utils', 'updateSession.ts'), 'utf8');
const loaded = { exports: {} };
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
new Function('module', 'exports', outputText)(loaded, loaded.exports);
const { createUpdateSession, EMPTY_UPDATE_VIEW } = loaded.exports;

const defaultPrefs = { auto_check_enabled: true, snooze_until: null, skipped_version: null };
const decision = (kind = 'new_version') => ({
  kind,
  message: '',
  latest: '0.4.0',
  download_url: '',
  release_notes: '',
  release_tag: 'v0.4.0',
  sha256: '',
  reason: '',
  manual_url: '',
  required: false,
});
const checkResponse = (kind) => ({ result: decision(kind), show: true, prefs: { ...defaultPrefs } });
const info = (version = '0.3.1') => ({ version, autoUpdate: false, prefs: { ...defaultPrefs } });

function open(api) {
  const log = { view: EMPTY_UPDATE_VIEW, changes: 0, failures: [] };
  const session = createUpdateSession({
    api,
    onChange: (view) => { log.view = view; log.changes += 1; },
    onOpenFailure: (e) => log.failures.push(e.message),
    describe: (e) => e.message,
  });
  return { session, log };
}
const fail = (message) => async () => { throw new Error(message); };

test('성공한 뒤 다시 열어 조회가 실패하면 이전 버전 대신 실패가 보이고, 다시 읽을 수 있다', async () => {
  const first = open({ info: async () => info() });
  await first.session.loadInfo();
  assert.equal(first.log.view.info.version, '0.3.1');
  first.session.dispose();

  const api = { info: fail('끊김') };
  const second = open(api);
  await second.session.loadInfo();
  assert.deepEqual([second.log.view.info, second.log.view.infoFailed], [null, true]);
  api.info = async () => info('0.3.2');
  await second.session.loadInfo();
  assert.deepEqual([second.log.view.info.version, second.log.view.infoFailed], ['0.3.2', false]);
  api.info = fail('또 끊김');
  await second.session.loadInfo();
  assert.deepEqual([second.log.view.info, second.log.view.infoFailed], [null, true]);
});

test('수동 확인 결과와 알림 설정을 닫기 전까지만 상태에 반영한다', async () => {
  const api = {
    info: async () => info(),
    check: async () => checkResponse('new_version'),
    setAutoCheck: async (enabled) => ({ ...defaultPrefs, auto_check_enabled: enabled }),
    snooze: async () => ({ ...defaultPrefs, snooze_until: 123456 }),
    skipVersion: async (version) => ({ ...defaultPrefs, skipped_version: version }),
  };
  const { session, log } = open(api);
  await session.loadInfo();
  await session.runCheck();
  assert.equal(log.view.check.state, 'done');
  assert.equal(log.view.check.response.result.kind, 'new_version');

  await session.setAutoCheck(false);
  assert.equal(log.view.prefs.auto_check_enabled, false);
  assert.equal(log.view.info.prefs.auto_check_enabled, false);
  await session.snooze();
  assert.equal(log.view.prefs.snooze_until, 123456);
  await session.skipVersion('0.4.0');
  assert.equal(log.view.prefs.skipped_version, '0.4.0');
});

test('닫은 창에서 늦게 도착한 응답과 브라우저 열기 실패는 버린다', async () => {
  const waiting = [];
  const later = () => new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  const { session, log } = open({ info: later, check: later, openReleases: later });
  const all = [session.loadInfo(), session.runCheck(), session.openReleases()];
  session.dispose();
  const { changes } = log;
  waiting[0].resolve(info('9.9.9'));
  waiting[1].reject(new Error('늦은 실패'));
  waiting[2].reject(new Error('열기 실패'));
  await Promise.all(all);
  assert.equal(log.changes, changes);
  assert.deepEqual(log.failures, []);

  const current = open({ openReleases: fail('열기 실패') });
  await current.session.openReleases();
  assert.deepEqual(current.log.failures, ['열기 실패'], '열려 있는 창의 실패는 알린다');
});

test('자동 확인 결과를 받아 열린 창은 버전 정보를 다시 읽는 동안 결과를 지우지 않는다', async () => {
  const initialCheck = checkResponse('new_version');
  const log = { view: EMPTY_UPDATE_VIEW, changes: 0, failures: [] };
  const session = createUpdateSession({
    initialCheck,
    api: { info: async () => info() },
    onChange: (view) => { log.view = view; log.changes += 1; },
    onOpenFailure: (e) => log.failures.push(e.message),
    describe: (e) => e.message,
  });
  const loading = session.loadInfo();
  assert.equal(log.view.check.state, 'done');
  assert.equal(log.view.check.response.result.kind, 'new_version');
  await loading;
  assert.equal(log.view.info.version, '0.3.1');
  assert.equal(log.view.check.state, 'done');
  assert.equal(log.view.check.response, initialCheck);
});

test('확인하는 도중 설정을 바꾸면, 먼저 보낸 요청이 들고 온 옛 설정으로 되돌리지 않는다', async () => {
  const waiting = [];
  const later = () => new Promise((resolve) => waiting.push(resolve));
  const { session, log } = open({
    info: later,
    check: later,
    setAutoCheck: async (enabled) => ({ ...defaultPrefs, auto_check_enabled: enabled }),
  });
  const all = [session.loadInfo(), session.runCheck()];
  await session.setAutoCheck(false);
  waiting[0](info());
  waiting[1](checkResponse('new_version'));
  await Promise.all(all);
  assert.equal(log.view.prefs.auto_check_enabled, false);
  assert.equal(log.view.info.prefs.auto_check_enabled, false);
  assert.equal(log.view.check.state, 'done');
});
