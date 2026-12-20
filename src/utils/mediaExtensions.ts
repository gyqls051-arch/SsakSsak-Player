// 영상 확장자 목록은 electron/media-extensions.json 한 곳에만 둔다.
// 메인 프로세스(열기 창 · 폴더 목록 · ffmpeg 검사)와 설치본(파일 연결)도 같은 파일을 쓴다.
import mediaExtensions from '../../electron/media-extensions.json';

export const VIDEO_EXTENSIONS: readonly string[] = mediaExtensions.video;

const VIDEO_EXT_SET = new Set(VIDEO_EXTENSIONS.map((ext) => `.${ext.toLowerCase()}`));

/** 경로의 확장자가 재생 가능한 영상 형식인지. */
export function isVideoPath(filePath: string): boolean {
  const match = /\.([^./\\]+)$/.exec(filePath);
  return match !== null && VIDEO_EXT_SET.has(`.${match[1].toLowerCase()}`);
}

/** 시작 화면에 보여 주는 형식 목록. */
export const VIDEO_FORMAT_HINT = VIDEO_EXTENSIONS.map((ext) => ext.toUpperCase()).join(' · ');
