/** 동명 파일을 구분할 수 있게 폴더까지 넣은 삭제 버튼 이름. */
export function removeLabel(path: string): string {
  const parts = path.split(/[\\/]/);
  const name = parts.pop() ?? path;
  return `${name} (${parts.join('\\')}) 최근 목록에서 제거`;
}

/**
 * 항목을 지운 뒤 포커스를 이웃 항목의 삭제 버튼으로 옮긴다.
 * 남은 항목이 없으면 화면의 '파일 열기' 버튼으로 보낸다.
 */
export function focusAfterRemove(list: HTMLElement | null, index: number) {
  // 화면이 다시 그려진 뒤에 찾는다. (rAF 는 창이 가려지면 멈추므로 쓰지 않는다.)
  setTimeout(() => {
    const buttons = list?.isConnected
      ? [...list.querySelectorAll<HTMLElement>('[data-recent-remove]')]
      : [];
    const target =
      buttons[Math.min(index, buttons.length - 1)] ??
      document.querySelector<HTMLElement>('[data-open-file]');
    target?.focus();
  });
}
