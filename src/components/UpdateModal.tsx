import { useEffect, useRef, useState } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { showFailure } from '../store/dialogStore';
import { describeFailure, type FailureInfo } from '../utils/errors';
import { formatUpdateNotice } from '../utils/updateFormat';
import { createUpdateSession, EMPTY_UPDATE_VIEW, type UpdateView } from '../utils/updateSession';
import FailureDetail from './FailureDetail';

interface Props {
  open: boolean;
  onClose: () => void;
  initialCheck?: UpdateCheckResult | null;
}

export default function UpdateModal({ open, onClose, initialCheck = null }: Props) {
  const [view, setView] = useState<UpdateView<FailureInfo>>(EMPTY_UPDATE_VIEW);
  const [actionBusy, setActionBusy] = useState(false);
  const sessionRef = useRef<ReturnType<typeof createUpdateSession<FailureInfo>> | null>(null);
  const ref = useModalFocus<HTMLDivElement>(open, onClose);

  useEffect(() => {
    if (!open) return;
    setView({
      ...EMPTY_UPDATE_VIEW,
      prefs: initialCheck?.prefs ?? null,
      check: initialCheck ? { state: 'done', response: initialCheck } : { state: 'idle' },
    });
    setActionBusy(false);
    const session = createUpdateSession<FailureInfo>({
      initialCheck,
      api: window.offcut.updates,
      onChange: setView,
      onOpenFailure: (e) => showFailure('릴리스 페이지를 열지 못했어요', e),
      describe: describeFailure,
    });
    sessionRef.current = session;
    void session.loadInfo();
    return () => session.dispose();
  }, [open, initialCheck]);

  if (!open) return null;
  const { info, infoFailed, prefs, check, alreadyOpened } = view;
  const checking = check.state === 'checking';
  const response = check.state === 'done' ? check.response : null;
  const result = response?.result ?? null;
  const suppressible = !!result && (result.kind === 'new_version' || result.kind === 'manual_update') && !result.required;

  const runPrefAction = async (action: () => Promise<unknown>, closeAfter: boolean) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await action();
      if (closeAfter) onClose();
    } catch (e) {
      showFailure('업데이트 알림 설정을 저장하지 못했어요', e);
    } finally {
      setActionBusy(false);
    }
  };

  const toggleAutoCheck = (enabled: boolean) => {
    void runPrefAction(() => sessionRef.current?.setAutoCheck(enabled) ?? Promise.resolve(), false);
  };

  const resultTone = !result
    ? 'border-white/10 bg-white/5 text-white/90'
    : result.kind === 'killswitch' || result.kind === 'force_update' || (result.kind === 'manual_update' && result.required)
      ? 'border-red-500/40 bg-red-950/60 text-red-50'
      : result.kind === 'error'
        ? 'border-amber-500/30 bg-amber-950/40 text-amber-50'
        : 'border-white/10 bg-white/5 text-white/90';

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
        className="w-[480px] max-w-[92vw] max-h-[90vh] overflow-y-auto overscroll-contain bg-bg-surface border border-white/10 rounded-lg shadow-2xl"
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
          <p className="text-white/70">
            새 버전은 자동으로 설치하지 않고 알림만 보여 줍니다. 설치는 공식 릴리스 페이지에서 직접 받아 진행해 주세요.
          </p>
          <label className="flex items-center gap-2 rounded bg-white/5 px-3 py-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={prefs?.auto_check_enabled ?? true}
              disabled={actionBusy}
              onChange={(e) => toggleAutoCheck(e.target.checked)}
              className="accent-accent"
            />
            <span>
              시작할 때 업데이트 자동 확인
              <span className="block text-[10px] text-white/40">끄면 시작 시 네트워크 확인을 하지 않습니다. 수동 확인은 언제나 가능합니다.</span>
            </span>
          </label>
          <div role="status" aria-live="polite" className="space-y-2">
            {checking && (
              <p className="flex items-center gap-2 text-white/80">
                <span className="animate-spin w-3 h-3 border-2 border-white/20 border-t-accent rounded-full" />
                새 버전을 확인하는 중…
              </p>
            )}
            {result && info && (
              <div className={`rounded border px-3 py-2 whitespace-pre-wrap ${resultTone}`}>
                {formatUpdateNotice(info.version, result, prefs)}
              </div>
            )}
            {result && !info && (
              <div className={`rounded border px-3 py-2 whitespace-pre-wrap ${resultTone}`}>
                {formatUpdateNotice('', result, prefs)}
              </div>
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
          {suppressible && (
            <>
              <button
                disabled={actionBusy}
                onClick={() => void runPrefAction(() => sessionRef.current?.snooze() ?? Promise.resolve(), true)}
                className="dialog-btn disabled:opacity-40"
              >
                7일 동안 안 보기
              </button>
              {result?.latest && (
                <button
                  disabled={actionBusy}
                  onClick={() => void runPrefAction(() => sessionRef.current?.skipVersion(result.latest) ?? Promise.resolve(), true)}
                  className="dialog-btn disabled:opacity-40"
                >
                  이 버전 건너뛰기
                </button>
              )}
            </>
          )}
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
