import { useCallback, useEffect, useState } from 'react';
import { EXIT_BANNER } from '../data/promos';
import { useModalFocus } from '../hooks/useModalFocus';
import PromoBanner from './PromoBanner';
import SaveWarning from './SaveWarning';

interface Props extends ExitPrompt {
  /** 떠 있던 팝업이 작업 중단 확인으로 바뀐 것인지. */
  switched: boolean;
  onClose: () => void;
}

/** 바뀐 질문을 읽기 전에 두 번째 클릭이 '중단하고 종료'를 누르지 않게 잠깐 막는다. */
const SWITCH_GUARD_MS = 700;

/** 물을 때마다 key={promptId} 로 새로 띄워, 포커스가 항상 '계속' 쪽에서 시작한다. */
export default function ExitAdModal({ promptId, working, switched, onClose }: Props) {
  const [guarded, setGuarded] = useState(switched);
  const cancelQuit = useCallback(() => {
    void window.offcut.app.cancelQuit(promptId);
    onClose();
  }, [promptId, onClose]);
  const ref = useModalFocus<HTMLDivElement>(true, cancelQuit);

  useEffect(() => {
    void window.offcut.app.quitPromptShown(promptId);
  }, [promptId]);

  useEffect(() => {
    if (!switched) return;
    const id = window.setTimeout(() => setGuarded(false), SWITCH_GUARD_MS);
    return () => window.clearTimeout(id);
  }, [switched]);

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
          <SaveWarning className="rounded" />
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
            onClick={() => window.offcut.app.confirmQuit(promptId)}
            disabled={guarded}
            className="flex-1 py-3 text-sm font-semibold text-white bg-white/5 hover:bg-white/10 -outline-offset-2 disabled:opacity-40"
          >
            {working ? '중단하고 종료' : '종료'}
          </button>
        </div>
      </div>
    </div>
  );
}
