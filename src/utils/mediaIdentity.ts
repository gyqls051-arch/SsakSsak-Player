/**
 * 기록(메모 · 캡처 · 이어보기)이 어느 파일의 것인지.
 * videoId 는 크기와 세 구간 표본으로 만든 '후보' 값이라 서로 다른 영상에서도 같을 수 있다.
 * 그래서 경로와 수정 시각까지 맞아야 같은 파일로 보고, 경로가 다르면 내용을 끝까지 비교하거나
 * 사용자에게 물어본 뒤에만 옮긴다 (utils/relink.ts).
 */
export interface MediaRef {
  path: string;
  videoId: string | null;
  stamp: number | null;
}

export interface MediaTagged {
  videoPath: string;
  videoId: string | null;
  stamp: number | null;
}

// mpv 가 경로 구분자를 바꿔 돌려줄 수 있고 Windows 는 대소문자를 가리지 않는다.
export function normPath(p: string): string {
  return p.replace(/\//g, '\\').toLowerCase();
}

export function samePath(a: string, b: string): boolean {
  return a === b || normPath(a) === normPath(b);
}

export function refOf(item: MediaTagged): MediaRef {
  return { path: item.videoPath, videoId: item.videoId, stamp: item.stamp };
}

/** 이 기록이 지금 영상의 것인지. 식별값을 아직 읽지 못했으면 경로로만 본다. */
export function matchesMedia(item: MediaTagged, media: MediaRef | null): boolean {
  if (!media || !samePath(item.videoPath, media.path)) return false;
  if (media.videoId === null) return true;
  if (item.videoId !== media.videoId) return false;
  return item.stamp === null || media.stamp === null || item.stamp === media.stamp;
}

export function isSameRef(a: MediaRef, b: MediaRef): boolean {
  return samePath(a.path, b.path) && a.videoId === b.videoId && a.stamp === b.stamp;
}

export function currentMedia(state: {
  filename: string | null;
  videoId: string | null;
  videoStamp: number | null;
}): MediaRef | null {
  return state.filename ? { path: state.filename, videoId: state.videoId, stamp: state.videoStamp } : null;
}

/** 저장된 기록 한 줄에서 식별 정보를 읽는다. 예전 버전의 기록에는 경로만 있다. */
export function readTag(raw: { videoId?: unknown; stamp?: unknown }): { videoId: string | null; stamp: number | null } {
  return {
    videoId: typeof raw.videoId === 'string' ? raw.videoId : null,
    stamp: typeof raw.stamp === 'number' ? raw.stamp : null,
  };
}
