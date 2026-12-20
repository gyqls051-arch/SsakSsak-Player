'use strict';
// '문제 보내기' 주소. 앱은 아무것도 보내지 않고, 이 페이지를 기본 브라우저로 열 뿐이다.
// 값은 '#' 뒤에만 넣는다. 오류 문구는 아래에 정해 둔 글과 알려진 오류 코드만 넣는다.
// 원문(파일 이름 · 경로 · 주소가 섞인다)은 넣지 않는다.

const BASE = 'https://www.ssakkimchi.com/report.html';
const APP_ID = 'player';
const MAX_FRAGMENT = 1600;
const MAX_ERROR = 600;

// 실패 창의 제목. showFailure() 에 새 제목을 쓰면 여기에도 더한다 (시험이 잡는다).
const TITLES = new Set([
  '저장은 했지만 이전 파일의 이름이 바뀌었어요', '영상을 열지 못했어요', '재생이 멈췄어요',
  '폴더의 영상을 열지 못했어요', '폴더를 열지 못했어요', '끌어다 놓은 파일을 열 수 없어요',
  '화면을 캡처하지 못했어요', '화면을 복사하지 못했어요', '싱크를 조절하지 못했어요',
  '구간을 잘라내지 못했어요', '구간을 내보내지 못했어요', 'GIF/WebP로 내보내지 못했어요',
  '마커 파일을 저장하지 못했어요', '메모를 내보내지 못했어요', '자막을 열지 못했어요', '자막 인코딩을 바꾸지 못했어요',
  '컨택트 시트를 저장하지 못했어요', '캡처를 복사하지 못했어요', '캡처 폴더를 열지 못했어요',
  '캡처 파일을 드래그하지 못했어요', '릴리스 페이지를 열지 못했어요', '업데이트 알림 설정을 저장하지 못했어요',
]);

// [원문 무늬, 오류 종류, 정해 둔 글]. 위에서부터 첫 번째만 쓴다.
const RULES = [
  [/not found in resources|(?:ffmpeg|ffprobe|mpv)\.exe not found/i, 'install', '구성 파일 없음'],
  [/ENOSPC|no space left/i, 'file-access', '저장 공간 부족'],
  [/EACCES|EPERM|EBUSY|EROFS|permission denied|access is denied/i, 'permission', '권한 없음 또는 사용 중'],
  [/ENOENT|no such file|찾을 수 없/i, 'file-access', '파일이나 폴더를 찾지 못함'],
  [/invalid data|moov atom|could not find codec|허용되지 않은 입력 형식|지원하지 않는/i, 'playback', '손상됐거나 지원하지 않는 형식'],
  [/net::|fetch failed|HTTP \d|ENOTFOUND|ECONNRESET/i, 'network', '인터넷 연결 실패'],
  [/초과되었|timed? ?out|abort/i, 'other', '시간 초과'],
];

const CODES = /\b(?:ENOSPC|EACCES|EPERM|EBUSY|EROFS|ENOENT|ENOTFOUND|ECONNRESET|ETIMEDOUT)\b|\bHTTP [1-5]\d\d\b|\bexit code -?\d{1,10}\b/g;

/** 창 제목과 원문에서 오류 종류와 짧은 오류 문구를 만든다. */
function describeReport(title, detail) {
  if (!TITLES.has(title)) return { kind: 'other', error: '' };
  const text = typeof detail === 'string' ? detail : '';
  const rule = RULES.find(([pattern]) => pattern.test(text));
  const codes = [...new Set(text.match(CODES) ?? [])].slice(0, 3);
  const error = [title, rule?.[2], codes.join(', ')].filter(Boolean).join(' / ');
  const fallback = title === '재생이 멈췄어요' || title.includes('영상') ? 'playback' : 'other';
  return { kind: rule?.[1] ?? fallback, error };
}

function windowsVersion(release) {
  const build = Number(String(release).split('.')[2]);
  return Number.isInteger(build) ? `Windows ${build >= 22000 ? 11 : 10} build ${build}` : '모름';
}

function buildReportUrl({ version, osVersion, kind = 'other', error = '' }) {
  const params = new URLSearchParams({ v: '1', app: APP_ID, av: version, os: osVersion.slice(0, 80), kind });
  const chars = Array.from(error).slice(0, MAX_ERROR);
  for (let size = chars.length; ; size -= 1) {
    params.set('err', chars.slice(0, size).join(''));
    const fragment = params.toString();
    if (fragment.length <= MAX_FRAGMENT || size === 0) return `${BASE}#${fragment}`;
  }
}

/** 브라우저로 연다. 'opened' | 'skipped'(방금 열었음) | 'copied' | 'failed' */
async function sendReport({ request, version, release, open, copy }) {
  const { kind, error } = describeReport(request?.title, request?.detail);
  const osVersion = windowsVersion(release);
  const url = buildReportUrl({ version, osVersion, kind, error });
  try {
    return (await open(url)) ? 'opened' : 'skipped';
  } catch {
    try {
      copy(`싹싹김치 문제 신고\n앱: 싹싹플레이어\n버전: ${version}\nWindows: ${osVersion}\n오류 내용: ${error || '(비어 있음)'}\n\n나중에 열 주소:\n${url}`);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
}

module.exports = { BASE, TITLES, buildReportUrl, describeReport, sendReport, windowsVersion };
