import { useEffect, useRef, useState } from 'react';

const OVERSCAN = 8;

/**
 * 아주 긴 목록에서 보이는 줄만 그린다. 모든 줄의 높이가 rowHeight 로 같아야 한다.
 * ref 는 스크롤되는 요소에, spacer 는 그 안의 목록 전체 높이에 쓴다.
 */
export function useRowWindow<T extends HTMLElement>(count: number, rowHeight: number) {
  const ref = useRef<T>(null);
  const [view, setView] = useState({ top: 0, height: 600 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setView({ top: el.scrollTop, height: el.clientHeight });
    update();
    el.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, []);

  const first = Math.max(0, Math.min(count, Math.floor(view.top / rowHeight)) - OVERSCAN);
  const last = Math.min(count, Math.ceil((view.top + view.height) / rowHeight) + OVERSCAN);
  return { ref, first, last, spacer: count * rowHeight };
}
