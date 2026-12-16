import { useCallback, useEffect } from 'react';
import { usePlaylistStore } from '../store/playlistStore';
import { useSettingsStore } from '../store/settingsStore';

const RECHECK_MS = 10_000;

/**
 * 폴더 목록을 실제 폴더와 맞춘다. 시작할 때와 창으로 돌아올 때 다시 읽고, 찾을 수 없는 항목이
 * 있는 동안에는 주기적으로 확인해 드라이브가 다시 연결되면 살아나게 한다.
 */
export function usePlaylistSync() {
  const folder = usePlaylistStore((s) => s.folder);
  const hasMissing = usePlaylistStore((s) => s.missing.size > 0);
  const secret = useSettingsStore((s) => s.secret);

  const rescan = useCallback(async () => {
    const { folder: target, applyScan } = usePlaylistStore.getState();
    if (!target) return;
    const present = await window.offcut.scanPlaylist(target).catch(() => null);
    applyScan(target, present);
  }, []);

  useEffect(
    () => useSettingsStore.subscribe((s, prev) => {
      if (s.secret !== prev.secret) usePlaylistStore.getState().reload();
    }),
    [],
  );

  useEffect(() => {
    if (!folder) return;
    let running = false;
    const run = async () => {
      if (running) return; // 응답이 늦은 네트워크 드라이브에 요청을 쌓지 않는다
      running = true;
      await rescan();
      running = false;
    };
    void run();
    const onFocus = () => void run();
    window.addEventListener('focus', onFocus);
    const timer = hasMissing ? window.setInterval(onFocus, RECHECK_MS) : null;
    return () => {
      window.removeEventListener('focus', onFocus);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [folder, hasMissing, secret, rescan]);

  return rescan;
}
