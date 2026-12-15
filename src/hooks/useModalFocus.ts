import { useEffect, useRef } from 'react';

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, a[href], [tabindex]:not([tabindex="-1"])';

/** 열려 있는 모달 순서. 겹쳐 떠 있을 때 맨 위 모달만 키보드에 반응한다. */
const stack: symbol[] = [];

/**
 * 모달 공통 키보드 동작: 열릴 때 안쪽으로 포커스 이동, Tab 가두기, Esc 닫기,
 * 닫힐 때 원래 위치로 포커스 복원. 반환한 ref 를 role="dialog" 요소에 단다.
 * 처음 포커스할 요소는 data-autofocus 로 지정한다.
 */
export function useModalFocus<T extends HTMLElement>(open: boolean, onEscape: () => void) {
  const ref = useRef<T>(null);
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    const root = ref.current;
    if (!open || !root) return;
    const id = Symbol('modal');
    stack.push(id);
    const previous = document.activeElement;
    const focusables = () => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
    (root.querySelector<HTMLElement>('[data-autofocus]') ?? focusables()[0] ?? root).focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id || e.isComposing || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        escapeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables();
      const index = items.indexOf(document.activeElement as HTMLElement);
      const last = items.length - 1;
      if (items.length === 0) {
        e.preventDefault();
      } else if (e.shiftKey ? index <= 0 : index === -1 || index === last) {
        e.preventDefault();
        items[e.shiftKey ? last : 0].focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      stack.splice(stack.indexOf(id), 1);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);

  return ref;
}
