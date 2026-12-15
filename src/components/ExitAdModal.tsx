import { useCallback, useEffect } from 'react';
import { EXIT_BANNER } from '../data/promos';
import { useModalFocus } from '../hooks/useModalFocus';
import PromoBanner from './PromoBanner';

interface Props {
  open: boolean;
  /** 닫기 요청마다 바뀌는 번호. 이미 떠 있어도 '팝업이 떴다'고 다시 알린다. */
  requestId: number;
  /** 변환 · 내보내기가 진행 중이면 종료 시 중단된다고 알린다. */
  working: boolean;
  onClose: () => void;
}

export default function ExitAdModal({ open, requestId, working, onClose }: Props) {
  const cancelQuit = useCallback(() => {
    void window.offcut.app.cancelQuit();
    onClose();
  }, [onClose]);
  const ref = useModalFocus<HTMLDivElement>(open, cancelQuit);

  useEffect(() => {
    if (open) void window.offcut.app.quitPromptShown();
  }, [open, requestId]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[60] p-4">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="exit-title"
        aria-describedby={working ? 'exit-working' : undefined}
        tabIndex={-1}
        className="w-[420px] max-w-[92vw] max-h-[92vh] flex flex-col bg-bg-surface border border-white/10 rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="p-4 space-y-3 min-h-0 overflow-y-auto">
          <h2 id="exit-title" className="text-sm font-semibold">
            {working ? '작업을 중단하고 종료할까요?' : '싹싹김치 플레이어를 종료할까요?'}
          </h2>
          {working && (
            <p id="exit-working" className="text-xs leading-relaxed text-white/80">
              영상을 내보내는 중이에요. 지금 종료하면 작업이 중단되고 만들던 파일은 저장되지 않아요.
            </p>
          )}
          <PromoBanner banner={EXIT_BANNER} rounded="rounded-lg" />
        </div>
        <div className="flex border-t border-white/5 shrink-0">
          <button
            data-autofocus
            onClick={cancelQuit}
            className="flex-1 py-3 text-sm text-white/80 hover:bg-white/5 -outline-offset-2"
          >
            {working ? '계속 작업' : '계속 사용'}
          </button>
          <button
            onClick={() => window.offcut.app.confirmQuit()}
            className="flex-1 py-3 text-sm font-semibold text-white bg-white/5 hover:bg-white/10 -outline-offset-2"
          >
            {working ? '중단하고 종료' : '종료'}
          </button>
        </div>
      </div>
    </div>
  );
}
