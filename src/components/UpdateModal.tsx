import { useEffect, useRef, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { showFailure } from '../store/dialogStore';
import { describeFailure, type FailureInfo } from '../utils/errors';
import { createUpdateSession, EMPTY_UPDATE_VIEW, type UpdateView } from '../utils/updateSession';
import FailureDetail from './FailureDetail';

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function UpdateModal({ open, onClose }: Props) {
  const [view, setView] = useState<UpdateView<FailureInfo>>(EMPTY_UPDATE_VIEW);
  const sessionRef = useRef<ReturnType<typeof createUpdateSession<FailureInfo>> | null>(null);
  const ref = useModalFocus<HTMLDivElement>(open, onClose);

  useEffect(() => {
    if (!open) return;
    setView(EMPTY_UPDATE_VIEW);
    const session = createUpdateSession<FailureInfo>({
      api: window.offcut.updates,
      onChange: setView,
      onOpenFailure: (e) => showFailure('릴리스 페이지를 열지 못했어요', e),
      describe: describeFailure,
    });
    sessionRef.current = session;
    void session.loadInfo();
    return () => session.dispose();
  }, [open]);

  if (!open) return null;
  const { info, infoFailed, check, alreadyOpened } = view;
  const checking = check.state === 'checking';

  return (
    <div
      className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4"
      onClick={onClose}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-[440px] max-w-[92vw] max-h-[90vh] overflow-y-auto overscroll-contain bg-bg-surface border border-white/10 rounded-lg shadow-2xl"
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-white/5">
          <h2 id="update-title" className="text-sm font-semibold">
            버전 · 업데이트
          </h2>
          <button
            onClick={onClose}
            aria-label="닫기"
            className="text-white/60 hover:text-white text-lg"
          >
            ✕
          </button>
        </div>
        <div className="p-5 space-y-4 text-xs leading-relaxed">
          <p className="text-sm">
            현재 버전{' '}
            <span className="font-semibold tabular-nums">
              {info?.version ?? (infoFailed ? '읽지 못했어요' : '확인 중…')}
            </span>
            {infoFailed && !info && (
              <button onClick={() => void sessionRef.current?.loadInfo()} className="ml-2 text-xs underline underline-offset-4">
                다시 읽기
              </button>
            )}
          </p>
          {info && (
            <p className="text-white/70">
              {info.autoUpdate
                ? '이 설치본은 새 버전을 자동으로 받아, 앱을 종료할 때 설치해요.'
                : '이 설치본은 자동 업데이트를 사용하지 않아요. 새 버전이 나오면 공식 릴리스 페이지에서 설치 파일을 받아 실행해 주세요.'}
            </p>
          )}
          <div role="status" aria-live="polite">
            {checking && (
              <p className="flex items-center gap-2 text-white/80">
                <span className="animate-spin w-3 h-3 border-2 border-white/20 border-t-accent rounded-full" />
                새 버전을 확인하는 중…
              </p>
            )}
            {check.state === 'done' && (
              <p className="rounded bg-white/5 px-3 py-2 text-white/90">
                {check.updateAvailable
                  ? `새 버전 ${check.latestVersion}이 나왔어요. 릴리스 페이지에서 받을 수 있어요.`
                  : '최신 버전을 쓰고 있어요.'}
              </p>
            )}
            {check.state === 'failed' && (
              <div className="rounded border border-red-500/30 bg-red-900/30 p-3 space-y-2">
                <p className="font-semibold">업데이트를 확인하지 못했어요</p>
                <FailureDetail {...check.failure} />
              </div>
            )}
            {alreadyOpened && (
              <p className="mt-2 text-white/80">
                방금 브라우저에서 열었어요. 보이지 않으면 잠시 뒤 다시 눌러 주세요.
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t border-white/5">
          <button onClick={() => void sessionRef.current?.openReleases()} className="dialog-btn">
            릴리스 페이지 열기
          </button>
          <button
            data-autofocus
            onClick={() => {
              if (!checking) void sessionRef.current?.runCheck();
            }}
            aria-disabled={checking}
            className={`dialog-btn dialog-btn-primary ${checking ? 'opacity-40 cursor-not-allowed' : ''}`}
          >
            {check.state === 'failed' ? '다시 확인' : '업데이트 확인'}
          </button>
        </div>
      </div>
    </div>
  );
}
