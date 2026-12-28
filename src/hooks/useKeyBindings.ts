import { useEffect, useRef } from 'react';
import { usePlayerStore } from '../store/playerStore';
import { setSpeed as setPlaybackSpeed, setVolume as setPlaybackVolume, toggleMute } from '../utils/playbackCommands';

const SPEED_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

function nextSpeed(current: number, dir: 1 | -1): number {
  let idx = SPEED_STEPS.findIndex((s) => Math.abs(s - current) < 1e-3);
  if (idx < 0) {
    idx = SPEED_STEPS.findIndex((s) => s >= current);
    if (idx < 0) idx = SPEED_STEPS.length - 1;
  }
  const next = Math.max(0, Math.min(SPEED_STEPS.length - 1, idx + dir));
  return SPEED_STEPS[next];
}

interface Opts {
  enabled?: boolean;
  onOpenFile: () => void;
  onCapture: () => void;
  onToggleHelp: () => void;
  onSetInPoint: () => void;
  onSetOutPoint: () => void;
  onToggleLoopAB: () => void;
  onClearAB: () => void;
  onExtractClip: () => void;
  onAddNote: () => void;
  /** 자막 싱크 조절 (delta 초, null=리셋) */
  onSubDelay: (delta: number | null) => void;
  /** 오디오 싱크 조절 (delta 초, null=리셋) */
  onAudioDelay: (delta: number | null) => void;
  /** 항상 위 토글 (Ctrl+T) */
  onTogglePin: () => void;
  /** 이전(-1)/다음(+1) 챕터 이동 (PgUp/PgDn) */
  onChapterJump: (dir: 1 | -1) => void;
}

const WIDGET_SELECTOR = [
  'input',
  'textarea',
  'select',
  'button',
  'a[href]',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="textbox"]',
  '[role="tree"]',
  '[role="treeitem"]',
].join(',');

/** 눌러서 쓰는 단추. 포커스가 있어도 글자 단축키는 듣는다. */
const BUTTON_SELECTOR = 'button, a[href], [role="button"]';
/** 이 안에서는 단추라도 모든 단축키를 막는다 (확인 창 · 메뉴 · 목록 상자). */
const BLOCKING_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="combobox"]';

/** 키보드로 단추를 누르거나 옮겨 다니는 키는 단추에 남겨 둔다. */
function belongsToWidget(target: Element, key: string): boolean {
  const widget = target.closest(WIDGET_SELECTOR);
  if (!widget) return false;
  if (!widget.matches(BUTTON_SELECTOR) || target.closest(BLOCKING_SELECTOR)) return true;
  return key === ' ' || key === 'Enter' || key.startsWith('Arrow');
}

/**
 * 마우스로 누른 단추에는 포커스를 남기지 않는다 — 그다음 Space 가 재생/멈춤이 된다.
 * 키보드(Enter · Space)로 누른 클릭은 detail 이 0 이라 건드리지 않는다. 창 안 단추는 창의 포커스를 지킨다.
 */
function releaseMouseFocus(e: MouseEvent) {
  if (e.detail === 0 || !(e.target instanceof Element)) return;
  const button = e.target.closest<HTMLElement>(BUTTON_SELECTOR);
  if (!button || button.closest(BLOCKING_SELECTOR)) return;
  button.blur();
}

/** 마우스로 만진 뒤 포커스가 남으면 Space 와 글자 단축키를 막는 조절 막대 · 선택 상자. */
const MOUSE_CONTROL_SELECTOR = 'input[type="range"], select, [role="slider"]';

/**
 * 마우스로 만진 막대는 손을 뗄 때, 선택 상자는 값을 고른 뒤 포커스를 놓는다.
 * Tab 으로 옮겨 온 막대 · 상자는 건드리지 않아 방향키로 계속 조절할 수 있다.
 */
function watchMouseControls(): () => void {
  let held: HTMLElement | null = null;
  const onPointerDown = (e: PointerEvent) => {
    const control = e.target instanceof Element ? e.target.closest<HTMLElement>(MOUSE_CONTROL_SELECTOR) : null;
    held = control && !control.closest(BLOCKING_SELECTOR) ? control : null;
  };
  const onPointerUp = () => {
    const control = held;
    if (!control || control.matches('select')) return;
    held = null;
    // 막대가 마지막 값을 정한 다음에 놓는다.
    setTimeout(() => control.blur());
  };
  const onChange = (e: Event) => {
    if (!held || e.target !== held || !held.matches('select')) return;
    held.blur();
    held = null;
  };
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('change', onChange);
  return () => {
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('change', onChange);
  };
}

/**
 * Key resolution uses `event.code` (physical key, layout-independent) for letter
 * keys so the shortcuts work even when the user is in a Korean IME mode. Special
 * keys (Space / Enter / Arrow* / F1) use `event.key` which is unaffected by IME.
 */
export function useKeyBindings(opts: Opts) {
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || optsRef.current.enabled === false) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;
      const alt = e.altKey;
      const code = e.code;
      const key = e.key;

      // 전체 화면 나가기: 영상이 없거나(첫 화면 · 열기 실패 직후) 단추에 포커스가 있어도 듣는다.
      // 팝업이 떠 있을 때는 enabled 가 false 라 팝업 쪽 Esc 처리에 맡긴다.
      if (key === 'Escape' && !ctrl && !alt && !shift) {
        e.preventDefault();
        if (!e.repeat) {
          void window.offcut.window
            .isFullscreen()
            .then((isFs) => {
              if (isFs) return window.offcut.window.toggleFullscreen();
            })
            .catch(() => {});
        }
        return;
      }

      const target = e.target;
      if (target instanceof Element && belongsToWidget(target, e.key)) return;
      const runOnce = (action: () => void) => {
        e.preventDefault();
        if (!e.repeat) action();
      };

      // ---- Modifier combos first ----
      if (ctrl && !alt) {
        switch (code) {
          case 'KeyO':
            if (!shift) runOnce(optsRef.current.onOpenFile);
            return;
          case 'KeyS':
            if (shift) runOnce(optsRef.current.onExtractClip);
            return;
          case 'KeyE':
            runOnce(optsRef.current.onCapture);
            return;
          case 'KeyR':
            runOnce(optsRef.current.onToggleLoopAB);
            return;
          case 'KeyT':
            runOnce(optsRef.current.onTogglePin);
            return;
          case 'ArrowLeft':
            e.preventDefault();
            window.offcut.mpv.command('seek', -5, 'relative');
            return;
          case 'ArrowRight':
            e.preventDefault();
            window.offcut.mpv.command('seek', 5, 'relative');
            return;
        }
        return;
      }

      // 명시적으로 처리하지 않는 Alt 콤보는 평문 바인딩으로 흘리지 않는다.
      if (alt && !ctrl) {
        if (key === 'Enter') {
          runOnce(() => void window.offcut.window.toggleFullscreen());
          return;
        }
        switch (code) {
          case 'KeyZ':
            runOnce(() => optsRef.current.onSubDelay(null));
            return;
          case 'KeyD':
            runOnce(() => optsRef.current.onAudioDelay(null));
            return;
        }
        return;
      }
      if (ctrl || alt) return;

      // ---- Global keys (work without a file) ----
      if (key === 'F1' || key === '?' || (shift && code === 'Slash')) {
        runOnce(optsRef.current.onToggleHelp);
        return;
      }

      const { filename, speed, volume, duration } = usePlayerStore.getState();
      if (!filename) return;
      const cmd = window.offcut.mpv.command;

      // ---- Special keys (use e.key, IME-safe) ----
      switch (key) {
        case ' ':
          runOnce(() => void cmd('togglePause'));
          return;
        case 'Enter':
          runOnce(() => void window.offcut.window.toggleFullscreen());
          return;
        case 'ArrowLeft':
          e.preventDefault();
          if (shift) cmd('seek', -1, 'relative');
          else cmd('frameBackStep');
          return;
        case 'ArrowRight':
          e.preventDefault();
          if (shift) cmd('seek', 1, 'relative');
          else cmd('frameStep');
          return;
        case 'ArrowUp':
          e.preventDefault();
          void setPlaybackVolume(Math.min(150, volume + 5));
          return;
        case 'ArrowDown':
          e.preventDefault();
          void setPlaybackVolume(Math.max(0, volume - 5));
          return;
        case 'Backspace':
          if (shift) runOnce(optsRef.current.onClearAB);
          return;
        case 'PageUp':
          runOnce(() => optsRef.current.onChapterJump(-1));
          return;
        case 'PageDown':
          runOnce(() => optsRef.current.onChapterJump(1));
          return;
      }

      // ---- Letter keys via e.code (layout-independent) ----
      switch (code) {
        case 'KeyK':
          runOnce(() => void cmd('togglePause'));
          return;
        case 'KeyJ':
          e.preventDefault();
          cmd('seek', shift ? -1 : -5, 'relative');
          return;
        case 'KeyL':
          e.preventDefault();
          cmd('seek', shift ? 1 : 5, 'relative');
          return;
        case 'KeyF':
          runOnce(() => void window.offcut.window.toggleFullscreen());
          return;
        case 'KeyM':
          runOnce(() => void toggleMute());
          return;
        case 'KeyN':
          runOnce(optsRef.current.onAddNote);
          return;
        case 'KeyS':
          runOnce(optsRef.current.onCapture);
          return;
        case 'KeyI':
        case 'KeyR':
          runOnce(optsRef.current.onSetInPoint);
          return;
        case 'KeyO':
        case 'KeyT':
          runOnce(optsRef.current.onSetOutPoint);
          return;
        case 'KeyC':
          runOnce(() => void setPlaybackSpeed(nextSpeed(speed, 1)));
          return;
        case 'KeyX':
          runOnce(() => void setPlaybackSpeed(nextSpeed(speed, -1)));
          return;
        case 'KeyV':
          runOnce(() => void setPlaybackSpeed(1));
          return;
        case 'KeyZ':
          runOnce(() => optsRef.current.onSubDelay(shift ? 0.1 : -0.1));
          return;
        case 'KeyD':
          runOnce(() => optsRef.current.onAudioDelay(shift ? 0.1 : -0.1));
          return;
      }

      // ---- Symbol keys (use e.code; works on any layout) ----
      switch (code) {
        case 'Comma':
          e.preventDefault();
          cmd('frameBackStep');
          return;
        case 'Period':
          e.preventDefault();
          cmd('frameStep');
          return;
        case 'BracketLeft':
          runOnce(() => void setPlaybackSpeed(nextSpeed(speed, -1)));
          return;
        case 'BracketRight':
          runOnce(() => void setPlaybackSpeed(nextSpeed(speed, 1)));
          return;
      }

      // ---- Digit 0-9: percent jump (use e.code, works regardless of IME) ----
      const digitMatch = /^Digit(\d)$/.exec(code);
      if (digitMatch && duration > 0) {
        runOnce(() => {
          const pct = parseInt(digitMatch[1], 10) * 10;
          void cmd('seek', (duration * pct) / 100, 'absolute');
        });
      }
    };

    window.addEventListener('keydown', handler);
    // 캡처 단계: 단추가 확인 창을 열어도 그 창이 단추로 포커스를 되돌리지 않는다.
    window.addEventListener('click', releaseMouseFocus, true);
    const unwatchControls = watchMouseControls();
    return () => {
      unwatchControls();
      window.removeEventListener('keydown', handler);
      window.removeEventListener('click', releaseMouseFocus, true);
    };
  }, []);
}

export { SPEED_STEPS };
