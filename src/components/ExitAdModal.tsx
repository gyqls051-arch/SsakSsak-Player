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
    <div className="dialog-backdrop z-[60]">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="exit-title"
        aria-describedby={working ? 'exit-working' : undefined}
        tabIndex={-1}
        className="dialog max-w-[440px]"
      >
        <div className="dialog-head">
          <h2 id="exit-title" className="dialog-title">
            {working ? '작업을 중단하고 종료할까요?' : '싹싹플레이어를 종료할까요?'}
          </h2>
        </div>
        <div className="dialog-body space-y-3">
          {working && (
            <p id="exit-working">
              영상을 내보내는 중이에요. 지금 종료하면 작업이 중단되고 만들던 파일은 저장되지 않아요.
            </p>
          )}
          <SaveWarning className="rounded-2xl" />
          {/* 내보내기 중에는 작업 손실 안내와 결정 단추가 먼저 보이도록 광고를 넣지 않는다.
              낮은 창에서는 그림을 줄여 아래 단추와 제목이 함께 보이게 한다. */}
          {!working && (
            <PromoBanner banner={EXIT_BANNER} className="mx-auto w-[min(100%,calc((100vh-230px)*1.2))]" />
          )}
        </div>
        <div className="dialog-foot">
          <button data-autofocus onClick={cancelQuit} className="btn h-11 flex-1">
            {working ? '계속 작업' : '계속 사용'}
          </button>
          <button
            onClick={() => window.offcut.app.confirmQuit(promptId)}
            disabled={guarded}
            className={`btn h-11 flex-1 ${working ? 'btn-danger' : 'btn-primary'}`}
          >
            {working ? '중단하고 종료' : '종료'}
          </button>
        </div>
      </div>
    </div>
  );
}
