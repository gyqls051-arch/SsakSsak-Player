import { useEffect, useRef, useState } from 'react';
import { usePlayerStore } from '../store/playerStore';

const HIDE_AFTER_MS = 2500;

/**
 * Auto-hides the header / controls while playback is running and the mouse
 * is idle. Moving focus or using a focused control with the keyboard also counts as activity. Returns whether the UI should currently be visible.
 */
export function useAutoHideUI(filename: string | null, paused: boolean) {
  const [visible, setVisible] = useState(true);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!filename) {
      setVisible(true);
      return;
    }
    const show = () => {
      setVisible(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      if (!usePlayerStore.getState().paused) {
        timerRef.current = window.setTimeout(() => {
          if (!usePlayerStore.getState().paused) setVisible(false);
        }, HIDE_AFTER_MS);
      }
    };
    // 키보드로 단추를 옮겨 다닐 때도 조작 막대가 보여야 한다.
    const showForKeyboard = (e: Event) => {
      if (e.type === 'focusin' || e.target !== document.body) show();
    };
    show();
    window.addEventListener('mousemove', show);
    window.addEventListener('focusin', showForKeyboard);
    window.addEventListener('keydown', showForKeyboard);
    return () => {
      window.removeEventListener('mousemove', show);
      window.removeEventListener('focusin', showForKeyboard);
      window.removeEventListener('keydown', showForKeyboard);
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [filename, paused]);

  return visible;
}
