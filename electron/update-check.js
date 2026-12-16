'use strict';

const INFO_URL = 'https://raw.githubusercontent.com/gyqls051-arch/SsakSsak-Player/main/version.json';
const RELEASE_PAGE_URL = 'https://github.com/gyqls051-arch/SsakSsak-Player/releases/latest';
const TIMEOUT_MS = 4_000;
const MAX_BYTES = 10_000;
const STRICT_VERSION = /^(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}$/;
function parseLenientVersion(value) {
  const parts = String(value ?? '').trim().replace(/^[vV]/, '').split('.').map((token) => {
    const match = /^\d+/.exec(token);
    return match ? Number(match[0]) : 0;
  });
  return parts.length ? parts : [0];
}

function compareVersions(a, b) {
  const left = parseLenientVersion(a);
  const right = parseLenientVersion(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const av = left[i] || 0;
    const bv = right[i] || 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }
  return 0;
}

function plainText(value) {
  if (typeof value !== 'string') return '';
  return [...value]
    .filter((ch) => ch === '\n' || (ch >= ' ' && ch !== '\u007f'))
    .join('')
    .trim()
    .slice(0, 1000)
    .replace(/</g, '‹')
    .replace(/>/g, '›');
}

function isSafeReleaseUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[?#\s]/.test(value)) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port) return false;
  return /^\/gyqls051-arch\/SsakSsak-Player\/releases\/[A-Za-z0-9._+/-]+$/.test(url.pathname);
}

function decision(fields) {
  return {
    kind: 'error',
    message: '',
    latest: '',
    download_url: '',
    release_notes: '',
    release_tag: '',
    sha256: '',
    reason: '',
    manual_url: RELEASE_PAGE_URL,
    required: false,
    ...fields,
  };
}

function decideUpdate(current, data) {
  const source = data && typeof data === 'object' ? data : {};
  const notes = plainText(source.release_notes) || plainText(source.notes);
  const downloadUrl = isSafeReleaseUrl(source.download_url) ? source.download_url : '';

  if (source.killswitch) {
    return decision({
      kind: 'killswitch',
      message: plainText(source.killswitch_message) || '중요한 문제가 발견되어 이 버전은 사용이 중지되었습니다.',
      download_url: downloadUrl,
      release_notes: notes,
    });
  }

  const latest = typeof source.latest_version === 'string' ? source.latest_version : '';
  const validVersion = STRICT_VERSION.test(latest);
  const required = compareVersions(current, String(source.min_supported_version ?? '0')) < 0;
  const tag = validVersion ? `v${latest}` : '';
  const sha = source.sha256;
  const validHash = typeof sha === 'string' && /^[0-9a-fA-F]{64}$/.test(sha);
  const validTag = validVersion && (source.release_tag === undefined || source.release_tag === tag);

  if (!required && (!latest || (validVersion && compareVersions(latest, current) <= 0))) {
    return decision({
      kind: 'uptodate',
      latest,
      release_notes: notes,
      release_tag: validTag ? tag : '',
      sha256: validHash ? sha.toLowerCase() : '',
    });
  }

  const result = decision({
    kind: required ? 'force_update' : 'new_version',
    message: required
      ? '이 버전은 지원이 종료되었습니다. 새 버전을 설치해 주세요.'
      : `새 버전 ${tag}이 있습니다.`,
    latest: validVersion ? latest : '',
    download_url: downloadUrl,
    release_notes: notes,
    required,
  });
  if (!validTag) {
    result.kind = 'manual_update';
    result.reason = 'tag_mismatch';
    result.message = '배포 정보와 버전 번호가 맞지 않아 자동 설치할 수 없습니다. 공식 릴리스 페이지에서 최신 버전을 직접 받아 주세요.';
  } else if ('sha256' in source && !validHash) {
    result.kind = 'manual_update';
    result.reason = 'hash_mismatch';
    result.message = '배포 파일의 확인 값이 올바르지 않아 자동 설치할 수 없습니다. 공식 릴리스 페이지에서 배포 정보를 확인해 주세요.';
  } else {
    result.release_tag = tag;
    result.sha256 = typeof sha === 'string' ? sha.toLowerCase() : '';
  }
  return result;
}

async function readLimited(response, maxBytes) {
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('version.json oversized');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).length > maxBytes) throw new Error('version.json oversized');
  return text;
}

async function fetchVersionJson(fetchImpl, { infoUrl = INFO_URL, timeoutMs = TIMEOUT_MS } = {}) {
  if (infoUrl !== INFO_URL) throw new Error('Untrusted version metadata URL');
  const response = await fetchImpl(infoUrl, {
    headers: { 'User-Agent': 'ssakssak-player-update-check' },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
  });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.network = true;
    throw error;
  }
  const text = await readLimited(response, MAX_BYTES);
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('version.json is not an object');
  return data;
}

async function checkForUpdate({ currentVersion, fetchImpl, timeoutMs = TIMEOUT_MS, infoUrl = INFO_URL }) {
  try {
    const data = await fetchVersionJson(fetchImpl, { infoUrl, timeoutMs });
    return decideUpdate(currentVersion, data);
  } catch (error) {
    const network = error?.network === true || error?.name === 'AbortError' || error?.name === 'TimeoutError' || error instanceof TypeError;
    return decision({
      kind: 'error',
      reason: network ? 'network_error' : 'unknown',
      message: network
        ? '업데이트 서버에 연결하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
        : '업데이트 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.',
    });
  }
}

module.exports = {
  INFO_URL,
  RELEASE_PAGE_URL,
  TIMEOUT_MS,
  checkForUpdate,
  compareVersions,
  decideUpdate,
  fetchVersionJson,
  plainText,
};
