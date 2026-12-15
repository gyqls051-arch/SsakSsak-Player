'use strict';
// 사용자가 버튼을 눌렀을 때만 실행되는 수동 업데이트 확인.
// 새 버전 번호만 읽고, 내려받기 · 설치는 공식 릴리스 페이지에서 사용자가 직접 한다.

const LATEST_API = 'https://api.github.com/repos/gyqls051-arch/SsakSsak-Player/releases/latest';
const TIMEOUT_MS = 10_000;

function parseVersion(value) {
  // 공개 태그에는 v0.3.0 과 icons-20261024-v0.3.0 두 형태가 있다.
  const match = /(?:^|-)v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(String(value || ''));
  return match ? match.slice(1).map(Number) : null;
}

function isNewer(candidate, current) {
  for (let i = 0; i < 3; i += 1) {
    if (candidate[i] !== current[i]) return candidate[i] > current[i];
  }
  return false;
}

async function checkLatestRelease({ currentVersion, fetchImpl, timeoutMs = TIMEOUT_MS }) {
  const current = parseVersion(currentVersion);
  if (!current) throw new Error('현재 버전을 확인할 수 없습니다');
  const response = await fetchImpl(LATEST_API, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`GitHub 응답 오류 (HTTP ${response.status})`);
  const latest = parseVersion((await response.json())?.tag_name);
  if (!latest) throw new Error('최신 릴리스의 버전 정보를 읽을 수 없습니다');
  return { latestVersion: latest.join('.'), updateAvailable: isNewer(latest, current) };
}

module.exports = { checkLatestRelease, isNewer, parseVersion };
