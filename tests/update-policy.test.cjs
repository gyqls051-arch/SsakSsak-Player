const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startUpdates } = require('../electron/update-policy.js');

test('자동 업데이트: 서명 정보가 없는 설치본은 보류하고, 네트워크 실패는 견딘다', async () => {
  let checks = 0;
  const updater = {
    on() {},
    checkForUpdatesAndNotify() {
      checks++;
      return Promise.reject(new Error('offline'));
    },
  };
  const base = {
    app: { isPackaged: true, once() {} },
    updater,
    platform: 'win32',
    repo: 'test',
    log() {},
    schedule: () => ({ unref() {} }),
  };
  for (const text of ['', 'publisherName: null', 'publisherName: ""', 'publisherName: []', 'publisherName: TODO', 'publisherName: ["any"]']) {
    assert.equal(await startUpdates({ ...base, readConfig: () => text }), false);
  }
  assert.equal(checks, 0);

  const config = 'provider: github\nowner: gyqls051-arch\nrepo: test\npublisherName:\n  - Trusted Company\n';
  assert.equal(await startUpdates({ ...base, readConfig: () => config }), true);
  assert.equal(checks, 1);
  assert.equal(updater.autoDownload, true);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(await startUpdates({ ...base, readConfig: () => config.replace('gyqls051-arch', 'other') }), false);
  // 값 안에 YAML 특수문자가 있으면 신뢰하지 않는다 (정규식 정리 후에도 동일).
  for (const bad of ['[Co', 'Co]', '{Co', 'Co}', '&Co', '*Co', '!Co', '<Co', 'Co>', 'Co#']) {
    assert.equal(
      await startUpdates({ ...base, readConfig: () => config.replace('Trusted Company', bad) }),
      false,
      bad,
    );
  }
});
