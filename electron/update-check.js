'use strict';
// 사용자가 버튼을 눌렀을 때만 실행되는 수동 업데이트 확인.
// 새 버전 번호만 읽고, 내려받기 · 설치는 공식 릴리스 페이지에서 사용자가 직접 한다.

const LATEST_API = 'https://api.github.com/repos/gyqls051-arch/SsakSsak-Player/releases/latest';
const TIMEOUT_MS = 10_000;

function parseVersion(value) {
  // 앱 버전(0.3.1)과 실제로 공개한 태그 형태(v0.3.0 · icons-20261024-v0.3.0 ·
  // manual-20261023-v0.3.0)만 읽는다. 그 밖의 이름은 버전으로 추측하지 않는다.
  const match = /^(?:(?:(?:icons|manual)-\d{8}-)?v)?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(String(value || ''));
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
