'use strict';
// 기본 브라우저로 넘기는 주소는 앱이 실제로 쓰는 공식 사이트로 고정한다.
// 호스트 이름만 보고 "공개된 주소인지" 추측하지 않는다 (DNS · 리디렉션은 판별할 수 없다).
// 새 배너나 링크를 추가하면 여기 목록도 함께 늘린다.

const MAX_URL_LENGTH = 2_048;
const OPEN_INTERVAL_MS = 2_000;
const RELEASES_URL = 'https://github.com/gyqls051-arch/SsakSsak-Player/releases';

const OFFICIAL_HOSTS = new Set(['offcut.dev', 'www.offcut.dev', 'ssakkimchi.com', 'www.ssakkimchi.com']);
const OFFICIAL_REPO_PATH = '/gyqls051-arch/ssakssak-player';

/** 공식 HTTPS 주소면 URL, 아니면 null. */
function parseOfficialUrl(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_URL_LENGTH) return null;
  // eslint-disable-next-line no-control-regex -- 제어문자가 섞인 주소를 거부하는 것이 목적
  if (/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (OFFICIAL_HOSTS.has(url.hostname)) return url;
  const pathname = url.pathname.toLowerCase();
  const isRepo = pathname === OFFICIAL_REPO_PATH || pathname.startsWith(`${OFFICIAL_REPO_PATH}/`);
  return url.hostname === 'github.com' && isRepo ? url : null;
}

/** 검사 → 연타 제한 → 열기. 방금 열어서 건너뛰었으면 false. */
function createExternalOpener({ openExternal, now = Date.now }) {
  let lastOpenedAt = -Infinity;
  return async (value) => {
    const url = parseOfficialUrl(value);
    if (!url) throw new Error('열 수 없는 주소입니다. 공식 사이트만 열 수 있습니다');
    if (now() - lastOpenedAt < OPEN_INTERVAL_MS) return false;
    lastOpenedAt = now();
    await openExternal(url.href);
    return true;
  };
}

module.exports = { RELEASES_URL, createExternalOpener, parseOfficialUrl };
