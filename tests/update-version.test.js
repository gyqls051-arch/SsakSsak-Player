const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  INFO_URL,
  checkForUpdate,
  decideUpdate,
  fetchVersionJson,
} = require('../electron/update-check.js');
const { loadTs } = require('./ts-require.js');
const {
  loadUpdatePrefs,
  saveUpdatePrefs,
  setAutoCheckEnabled,
  shouldAutoCheck,
  shouldShowUpdateAlert,
  skipUpdateVersion,
  snoozeUpdateAlerts,
} = require('../electron/update-prefs.js');

const validDownload = 'https://github.com/gyqls051-arch/SsakSsak-Player/releases/latest';
const sha = 'a'.repeat(64);

function versionData(extra = {}) {
  return {
    latest_version: '0.4.0',
    min_supported_version: '0.1.0',
    killswitch: false,
    download_url: validDownload,
    release_notes: '재생 안정성 수정',
    ...extra,
  };
}

function prefsFile() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ssakssak-update-prefs-')));
  return path.join(dir, 'update-alert-prefs.json');
}

test('업데이트 판정: 새 버전 · 최신 · 지원 종료 · 킬스위치를 구분한다', () => {
  const newer = decideUpdate('0.3.1', versionData({ sha256: sha }));
  assert.equal(newer.kind, 'new_version');
  assert.equal(newer.latest, '0.4.0');
  assert.equal(newer.release_tag, 'v0.4.0');
  assert.equal(newer.sha256, sha);
  assert.equal(newer.download_url, validDownload);

  assert.equal(decideUpdate('0.4.0', versionData()).kind, 'uptodate');
  assert.equal(decideUpdate('0.4.1', versionData()).kind, 'uptodate');
  assert.equal(decideUpdate('0.0.9', versionData()).kind, 'force_update');

  const kill = decideUpdate('0.3.1', versionData({ killswitch: true, killswitch_message: '치명적 문제' }));
  assert.equal(kill.kind, 'killswitch');
  assert.equal(kill.message, '치명적 문제');
});

test('업데이트 판정: 태그 · 해시 · 다운로드 주소가 이상하면 수동 안내로 내린다', () => {
  const tag = decideUpdate('0.3.1', versionData({ release_tag: 'other-v0.4.0' }));
  assert.equal(tag.kind, 'manual_update');
  assert.equal(tag.reason, 'tag_mismatch');

  const hash = decideUpdate('0.3.1', versionData({ sha256: 'not-a-sha' }));
  assert.equal(hash.kind, 'manual_update');
  assert.equal(hash.reason, 'hash_mismatch');

  const unsafe = decideUpdate('0.3.1', versionData({ download_url: 'https://example.com/evil.exe' }));
  assert.equal(unsafe.download_url, '');
});

test('업데이트 읽기: 고정된 version.json 만 읽고 크기와 JSON 형식을 제한한다', async () => {
  const fetchOk = async (url, init) => {
    assert.equal(url, INFO_URL);
    assert.equal(init.redirect, 'error');
    return { ok: true, status: 200, text: async () => JSON.stringify(versionData()) };
  };
  assert.equal((await fetchVersionJson(fetchOk)).latest_version, '0.4.0');
  await assert.rejects(fetchVersionJson(fetchOk, { infoUrl: 'https://example.com/version.json' }), /Untrusted/);

  const huge = async () => ({ ok: true, status: 200, text: async () => `{${' '.repeat(10_500)}}` });
  const oversized = await checkForUpdate({ currentVersion: '0.3.1', fetchImpl: huge });
  assert.equal(oversized.kind, 'error');
  assert.equal(oversized.reason, 'unknown');

  const missing = async () => ({ ok: false, status: 404, text: async () => '404' });
  const offline = await checkForUpdate({ currentVersion: '0.3.1', fetchImpl: missing });
  assert.equal(offline.kind, 'error');
  assert.equal(offline.reason, 'network_error');
});

test('업데이트 알림 설정: 안전 기본값, 원자적 저장, 자동 확인 스위치를 지킨다', () => {
  const file = prefsFile();
  assert.deepEqual(loadUpdatePrefs(file), {
    auto_check_enabled: true,
    snooze_until: null,
    skipped_version: null,
  });

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{broken');
  assert.equal(loadUpdatePrefs(file).auto_check_enabled, true);

  saveUpdatePrefs(file, { auto_check_enabled: false, snooze_until: 500, skipped_version: 'v0.4.0' }, 1000);
  assert.equal(fs.existsSync(file), true);
  assert.deepEqual(loadUpdatePrefs(file, 1000), {
    auto_check_enabled: false,
    snooze_until: 500,
    skipped_version: '0.4.0',
  });
  assert.equal(shouldAutoCheck(loadUpdatePrefs(file, 1000)), false);
  assert.equal(setAutoCheckEnabled(file, true).auto_check_enabled, true);
});

test('업데이트 알림 억제: 7일 보류와 버전 건너뛰기는 일반 알림만 막고 긴급 알림은 통과한다', () => {
  const file = prefsFile();
  const now = 1_000_000;
  const newVersion = { kind: 'new_version', latest: '0.4.0', required: false };
  const force = { kind: 'force_update', latest: '0.4.0', required: true };

  const snoozed = snoozeUpdateAlerts(file, 7, now);
  assert.equal(snoozed.snooze_until, now + 7 * 86_400);
  assert.equal(shouldShowUpdateAlert(newVersion, loadUpdatePrefs(file, now), { now }), false);
  assert.equal(shouldShowUpdateAlert(force, loadUpdatePrefs(file, now), { now }), true);
  assert.equal(shouldShowUpdateAlert(newVersion, loadUpdatePrefs(file, now), { manual: true, now }), true);

  skipUpdateVersion(file, 'v0.4.0');
  assert.equal(shouldShowUpdateAlert(newVersion, loadUpdatePrefs(file, now + 8 * 86_400), { now: now + 8 * 86_400 }), false);
  assert.equal(
    shouldShowUpdateAlert({ ...newVersion, latest: '0.5.0' }, loadUpdatePrefs(file, now + 8 * 86_400), { now: now + 8 * 86_400 }),
    true,
  );
});

test('업데이트 안내 문구: 버전 변화 · 태그 · 릴리스 노트와 억제 상태를 보여 준다', () => {
  const { formatUpdateNotice } = loadTs(path.join(__dirname, '..', 'src', 'utils', 'updateFormat.ts'));
  const text = formatUpdateNotice('0.3.1', {
    kind: 'new_version',
    message: '새 버전 v0.4.0이 있습니다.',
    latest: '0.4.0',
    release_tag: 'v0.4.0',
    release_notes: '재생 안정성 수정\n자막 표시 개선',
    required: false,
  }, {
    auto_check_enabled: false,
    snooze_until: 2_000,
    skipped_version: null,
  }, 1_000);
  assert.match(text, /버전: 0\.3\.1 → 0\.4\.0/);
  assert.match(text, /릴리스 태그: v0\.4\.0/);
  assert.match(text, /재생 안정성 수정\n자막 표시 개선/);
  assert.match(text, /자동 업데이트 확인이 꺼져 있습니다/);
});

test('공개 순서: 저장소의 version.json 이 아직 만들지 않은 버전을 알리지 않는다', () => {
  const root = path.join(__dirname, '..');
  const read = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
  const result = decideUpdate(read('package.json').version, read('version.json'));
  assert.equal(result.kind, 'uptodate');
});
