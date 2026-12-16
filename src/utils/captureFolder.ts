/** 캡처가 저장되는 폴더를 탐색기로 연다. */
export async function openCaptureFolder(): Promise<void> {
  const dir = await window.offcut.capture.getDir();
  if (dir) await window.offcut.shell.openPath(dir);
}
