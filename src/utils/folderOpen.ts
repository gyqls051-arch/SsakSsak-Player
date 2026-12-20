/**
 * 폴더의 영상 목록을 먼저 저장하고, 앞의 몇 개만 자동으로 열어 본다.
 * 첫 파일들이 손상돼도 목록은 열려 있어 사용자가 정상 영상을 직접 고를 수 있다.
 * open 이 false 를 돌려주면 그사이 다른 파일을 열려고 한 것이므로(취소) 멈춘다.
 */
export interface FolderOpenResult {
  opened: boolean;
  failure: unknown;
  cancelled: boolean;
}

export async function openFolderList({
  folder,
  files,
  tries,
  save,
  open,
}: {
  folder: string;
  files: string[];
  tries: number;
  save: (folder: string, files: string[]) => void;
  open: (file: string) => Promise<boolean>;
}): Promise<FolderOpenResult> {
  save(folder, files);
  let failure: unknown = null;
  for (const file of files.slice(0, Math.max(1, tries))) {
    try {
      if (await open(file)) return { opened: true, failure: null, cancelled: false };
      return { opened: false, failure: null, cancelled: true };
    } catch (error) {
      failure ??= error;
    }
  }
  return {
    opened: false,
    failure: failure ?? new Error('영상을 열지 못했습니다'),
    cancelled: false,
  };
}
