import { closeFailure, useDialogStore } from '../store/dialogStore';
import { useModalFocus } from '../hooks/useModalFocus';
import FailureDetail from './FailureDetail';

const PANEL =
  'w-[420px] max-w-[92vw] max-h-[90vh] overflow-y-auto overscroll-contain bg-bg-surface border border-white/10 rounded-lg shadow-2xl';
const BACKDROP = 'fixed inset-0 bg-black/70 flex items-center justify-center z-[55] p-4';

interface Props {
  /** 종료 팝업이 떠 있는 동안에는 숨기고, 닫히면 이어서 보여 준다. */
  suspended: boolean;
}

/**
 * askConfirm() · showFailure() 로 부르는 공용 확인창과 실패 창.
 * 한 번에 하나만 띄운다: 종료 팝업 > 확인창 > 실패 안내(먼저 생긴 순서).
 * 그래야 눈에 보이는 맨 위 창과 키보드가 듣는 창이 항상 같다.
 */
export default function DialogHost({ suspended }: Props) {
  const confirm = useDialogStore((s) => (suspended ? null : s.confirm));
  const failure = useDialogStore((s) => (suspended || s.confirm ? null : (s.failures[0] ?? null)));
  const confirmRef = useModalFocus<HTMLDivElement>(confirm, () => confirm?.resolve(false));
  const failureRef = useModalFocus<HTMLDivElement>(failure, closeFailure);

  return (
    <>
      {failure && (
        <div className={BACKDROP}>
          <div
            ref={failureRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="failure-title"
            aria-describedby="failure-body"
            tabIndex={-1}
            className={PANEL}
          >
            <div className="p-5 space-y-3">
              <h2 id="failure-title" className="text-sm font-semibold">
                {failure.title}
              </h2>
              <div id="failure-body">
                <FailureDetail cause={failure.cause} remedy={failure.remedy} detail={failure.detail} />
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-white/5">
              <button
                data-autofocus={failure.retry ? undefined : true}
                onClick={closeFailure}
                className="dialog-btn"
              >
                닫기
              </button>
              {failure.retry && (
                <button
                  data-autofocus
                  onClick={() => {
                    closeFailure();
                    failure.retry?.();
                  }}
                  className="dialog-btn dialog-btn-primary"
                >
                  다시 시도
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {confirm && (
        <div className={BACKDROP}>
          <div
            ref={confirmRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-body"
            tabIndex={-1}
            className={PANEL}
          >
            <div className="p-5 space-y-2">
              <h2 id="confirm-title" className="text-sm font-semibold">
                {confirm.title}
              </h2>
              <p id="confirm-body" className="text-xs leading-relaxed text-white/70 break-words">
                {confirm.body}
              </p>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-white/5">
              <button data-autofocus onClick={() => confirm.resolve(false)} className="dialog-btn">
                {confirm.cancelLabel ?? '취소'}
              </button>
              <button onClick={() => confirm.resolve(true)} className="dialog-btn dialog-btn-danger">
                {confirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
