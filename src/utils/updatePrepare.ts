import { askConfirm } from '../store/dialogStore';
import { usePlayerStore } from '../store/playerStore';
import { currentMedia } from './mediaIdentity';
import { savePosition } from './resumeStore';

export type UpdatePrep = { proceed: false } | { proceed: true; resume: () => void };

/**
 * 앱 안 업데이트를 시작하기 전 준비. 영상이 열려 있으면 먼저 묻고, 그렇다고 하면 재생을 멈춘 채
 * 지금 위치를 이어보기에 저장한다(설치 프로그램이 플레이어를 끝내기 때문). 업데이트가 실패해
 * 앱이 계속 켜져 있으면 resume() 으로 보던 상태로 되돌린다.
 */
export async function prepareForUpdate(): Promise<UpdatePrep> {
  const s = usePlayerStore.getState();
  if (!s.filename) return { proceed: true, resume: () => {} };
  const ok = await askConfirm({
    title: '보던 영상을 닫고 업데이트할까요?',
    body: '설치하는 동안 플레이어가 잠시 꺼져요. 보던 위치는 저장돼서 다시 켜면 이어서 볼 수 있어요.',
    confirmLabel: '닫고 업데이트하기',
    cancelLabel: '나중에',
    harmless: true,
  });
  if (!ok) return { proceed: false };
  const wasPlaying = !usePlayerStore.getState().paused;
  try {
    await window.offcut.mpv.setProperty('pause', true);
  } catch { /* 이미 멈춰 있거나 mpv 가 없으면 그대로 진행 */ }
  const now = usePlayerStore.getState();
  const media = currentMedia(now);
  if (media) {
    let position = now.position;
    try {
      const fresh = await window.offcut.mpv.getProperty('time-pos');
      if (typeof fresh === 'number' && Number.isFinite(fresh)) position = fresh;
    } catch { /* 조회 실패 시 마지막 화면 위치를 쓴다 */ }
    savePosition(media, position, now.duration);
  }
  return {
    proceed: true,
    resume: () => {
      if (wasPlaying) void window.offcut.mpv.setProperty('pause', false).catch(() => {});
    },
  };
}
