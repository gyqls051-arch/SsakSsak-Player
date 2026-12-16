import { closeFailure, useDialogStore } from '../store/dialogStore';
import { useModalFocus } from '../hooks/useModalFocus';
import FailureDetail from './FailureDetail';
import ReportButton from './ReportButton';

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
        <div className="dialog-backdrop z-[55]">
          <div
            ref={failureRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="failure-title"
            aria-describedby="failure-body"
            tabIndex={-1}
            className="dialog max-w-[460px]"
          >
            <div className="dialog-body pt-6 space-y-3">
              <h2 id="failure-title" className="dialog-title text-[21px]">
                {failure.title}
              </h2>
              <div id="failure-body">
                <FailureDetail {...failure} />
              </div>
            </div>
            <div className="dialog-foot border-0 pt-0">
              <ReportButton
                key={`${failure.title}\n${failure.detail}`}
                title={failure.title}
                detail={failure.detail}
                className="btn btn-text mr-auto"
              />
              <button
                data-autofocus={failure.retry ? undefined : true}
                onClick={closeFailure}
                className="btn"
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
                  className="btn btn-primary"
                >
                  다시 시도
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {confirm && (
        <div className="dialog-backdrop z-[55]">
          <div
            ref={confirmRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-body"
            tabIndex={-1}
            className="dialog max-w-[460px]"
          >
            <div className="dialog-body pt-6 space-y-3">
              <h2 id="confirm-title" className="dialog-title text-[21px]">
                {confirm.title}
              </h2>
              <p id="confirm-body" className="break-words leading-relaxed text-mute">
                {confirm.body}
              </p>
            </div>
            <div className="dialog-foot border-0 pt-0">
              <button data-autofocus onClick={() => confirm.resolve(false)} className="btn">
                {confirm.cancelLabel ?? '취소'}
              </button>
              <button onClick={() => confirm.resolve(true)} className={`btn ${confirm.harmless ? 'btn-primary' : 'btn-danger'}`}>
                {confirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
