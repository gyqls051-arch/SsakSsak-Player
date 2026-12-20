export interface FailureInfo {
  cause: string;
  remedy: string;
  /** 되돌리지 못한 이전 파일이나 덜 쓴 파일이 남아 있는 위치. 접지 않고 보여 준다. */
  leftover?: { label: string; path: string };
  /** 접어 두는 기술 정보 (원문). */
  detail: string;
}

const RULES: Array<[RegExp, string, string]> = [
  [
    /not found in resources|(?:ffmpeg|ffprobe|mpv)\.exe not found/i,
    '재생 · 변환에 필요한 구성 파일이 설치 폴더에 없어요. 백신이 격리했거나 설치가 덜 끝났을 수 있어요.',
    '백신 격리 목록을 확인한 뒤 공식 릴리스 페이지의 설치 파일로 다시 설치해 주세요.',
  ],
  [
    /ENOSPC|no space left/i,
    '저장할 드라이브의 공간이 부족해요.',
    '파일을 정리하거나 다른 드라이브를 골라 다시 시도해 주세요.',
  ],
  [
    /파일에 접근할 수 없|접근이 거부/i,
    '파일에 접근할 권한이 없거나 다른 프로그램이 파일을 사용하고 있어요.',
    '파일 권한과 드라이브 연결을 확인한 뒤 다시 시도해 주세요.',
  ],
  [
    /EACCES|EPERM|EBUSY|EROFS|permission denied|access is denied/i,
    '이 위치에 쓸 권한이 없거나 다른 프로그램이 파일을 사용하고 있어요.',
    '파일을 쓰는 프로그램을 닫거나 다른 폴더를 골라 다시 시도해 주세요.',
  ],
  [
    /ENOENT|no such file|찾을 수 없/i,
    '파일이나 폴더가 이동 · 삭제되었거나 드라이브 연결이 끊겼어요.',
    '파일 위치와 드라이브 연결을 확인한 뒤 다시 시도해 주세요.',
  ],
  [
    /invalid data|moov atom|could not find codec|허용되지 않은 입력 형식|지원하지 않는/i,
    '파일이 손상되었거나 지원하지 않는 형식이에요.',
    '다른 영상으로 확인해 보거나 원본 파일을 다시 받아 주세요.',
  ],
  [
    /HTTP 403|HTTP 429/i,
    'GitHub 에 짧은 시간 동안 요청이 너무 많았어요.',
    '잠시 뒤 다시 확인하거나 릴리스 페이지를 직접 열어 주세요.',
  ],
  [
    /net::|fetch failed|HTTP \d|GitHub/i,
    '인터넷 연결이 끊겼거나 GitHub 가 응답하지 않아요.',
    '연결을 확인한 뒤 다시 시도하거나 릴리스 페이지를 직접 열어 주세요.',
  ],
  [
    /초과되었|timed? ?out|abort/i,
    '정해진 시간 안에 응답이 없었어요.',
    '다른 작업을 줄인 뒤 다시 시도해 주세요.',
  ],
];

const LEFTOVERS: Array<[RegExp, string]> = [
  [/이 파일에 그대로 있습니다: (.+)$/m, '이전 파일은 이 이름으로 남아 있어요. 지우지 말고 원래 이름으로 바꿔 주세요.'],
  [/이 위치에 남은 파일을 확인해 주세요: (.+)$/m, '덜 저장된 파일이 남아 있어요. 확인한 뒤 지워 주세요.'],
];

function findLeftover(detail: string): Pick<FailureInfo, 'leftover'> {
  for (const [pattern, label] of LEFTOVERS) {
    const path = pattern.exec(detail)?.[1];
    if (path) return { leftover: { label, path } };
  }
  return {};
}

export function rawMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error invoking remote method '[^']*':\s*(?:\w*Error:\s*)?/, '');
}

/** 원문 오류를 '원인 + 해결 방법'으로 바꾼다. 원문은 detail 에 남긴다. */
export function describeFailure(error: unknown): FailureInfo {
  const detail = rawMessage(error);
  const rule = RULES.find(([pattern]) => pattern.test(detail));
  if (rule) return { cause: rule[1], remedy: rule[2], ...findLeftover(detail), detail };
  // 앱이 직접 쓴 한 줄짜리 한국어 안내는 그대로 원인으로 보여 준다.
  const ownMessage = /^[^\n]{1,120}$/.test(detail) && /[가-힣]/.test(detail);
  return {
    cause: ownMessage ? `${detail.replace(/[.\s]+$/, '')}.` : '정확한 원인을 알아내지 못했어요.',
    remedy: '다시 시도해 보고, 계속되면 앱을 다시 실행해 주세요.',
    ...findLeftover(detail),
    detail,
  };
}
