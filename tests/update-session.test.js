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
  const first = open({ info: async () => ({ version: '0.3.1', autoUpdate: false }) });
  await first.session.loadInfo();
  assert.equal(first.log.view.info.version, '0.3.1');
  first.session.dispose();

  const api = { info: fail('끊김') };
  const second = open(api);
  await second.session.loadInfo();
  assert.deepEqual([second.log.view.info, second.log.view.infoFailed], [null, true]);
  api.info = async () => ({ version: '0.3.2', autoUpdate: false });
  await second.session.loadInfo();
  assert.deepEqual([second.log.view.info.version, second.log.view.infoFailed], ['0.3.2', false]);
  api.info = fail('또 끊김');
  await second.session.loadInfo();
  assert.deepEqual([second.log.view.info, second.log.view.infoFailed], [null, true]);
});

test('닫은 창에서 늦게 도착한 응답과 브라우저 열기 실패는 버린다', async () => {
  const waiting = [];
  const later = () => new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  const { session, log } = open({ info: later, check: later, openReleases: later });
  const all = [session.loadInfo(), session.runCheck(), session.openReleases()];
  session.dispose();
  const { changes } = log;
  waiting[0].resolve({ version: '9.9.9', autoUpdate: false });
  waiting[1].reject(new Error('늦은 실패'));
  waiting[2].reject(new Error('열기 실패'));
  await Promise.all(all);
  assert.equal(log.changes, changes);
  assert.deepEqual(log.failures, []);

  const current = open({ openReleases: fail('열기 실패') });
  await current.session.openReleases();
  assert.deepEqual(current.log.failures, ['열기 실패'], '열려 있는 창의 실패는 알린다');
});
