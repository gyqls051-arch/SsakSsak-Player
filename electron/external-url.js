'use strict';
// 기본 브라우저로 넘길 수 있는 공개 HTTPS 주소인지 검사하는 순수 함수 모음.
const { isIP } = require('node:net');

const MAX_URL_LENGTH = 2_048;
const OPEN_INTERVAL_MS = 2_000;
const RELEASES_URL = 'https://github.com/gyqls051-arch/SsakSsak-Player/releases';

// 확인창 없이 여는 공식 주소. 그 밖의 공개 주소는 사용자에게 먼저 묻는다.
const OFFICIAL_HOSTS = new Set(['offcut.dev', 'www.offcut.dev', 'ssakkimchi.com', 'www.ssakkimchi.com']);
const OFFICIAL_REPO_PATH = '/gyqls051-arch/ssakssak-player';

function isPrivateIpv4(host) {
  const [a, b, c] = host.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

function isLocalHostname(hostname) {
  const host = hostname.replace(/\.$/, '').toLowerCase();
  if (host.startsWith('[')) {
    // 공개 인터넷에 배정된 IPv6(2000::/3)만 허용한다. ::1, fc00::/7, fe80::/10,
    // IPv4-mapped(::ffff:…) 는 이 범위 밖이고, IPv4 를 감싸는 6to4(2002::)도 막는다.
    return !/^\[(?!2002:)[23][0-9a-f]{3}:/.test(host);
  }
  if (isIP(host) === 4) return isPrivateIpv4(host);
  // 점이 없는 이름(localhost, 공유기 이름 등)과 사설망 전용 접미사.
  return !host.includes('.') || /\.(?:localhost|local|lan|home|internal|intranet|home\.arpa)$/.test(host);
}

/** 안전한 공개 HTTPS 주소면 URL, 아니면 null. */
function parseExternalUrl(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_URL_LENGTH) return null;
  // eslint-disable-next-line no-control-regex -- 제어문자가 섞인 주소를 거부하는 것이 목적
  if (/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (url.href.length > MAX_URL_LENGTH || isLocalHostname(url.hostname)) return null;
  return url;
}

function isOfficialUrl(url) {
  if (url.port) return false;
  if (OFFICIAL_HOSTS.has(url.hostname)) return true;
  const pathname = url.pathname.toLowerCase();
  return url.hostname === 'github.com' &&
    (pathname === OFFICIAL_REPO_PATH || pathname.startsWith(`${OFFICIAL_REPO_PATH}/`));
}

/**
 * 검사 → 연타 제한 → (공식 주소가 아니면) 확인 → 열기.
 * 확인창이 떠 있는 동안 들어온 요청도 무시한다.
 */
function createExternalOpener({ openExternal, confirm, now = Date.now }) {
  let lastOpenedAt = -Infinity;
  let pending = false;
  return async (value) => {
    const url = parseExternalUrl(value);
    if (!url) throw new Error('열 수 없는 주소입니다. 공개된 HTTPS 주소만 열 수 있습니다');
    if (pending || now() - lastOpenedAt < OPEN_INTERVAL_MS) return false;
    pending = true;
    try {
      if (!isOfficialUrl(url) && !(await confirm(url))) return false;
      lastOpenedAt = now();
      await openExternal(url.href);
      return true;
    } finally {
      pending = false;
    }
  };
}

module.exports = { RELEASES_URL, createExternalOpener, isOfficialUrl, parseExternalUrl };
