import { useEffect, useRef, useState } from 'react';
import { showFailure } from '../store/dialogStore';
import { describeFailure, type FailureInfo } from '../utils/errors';
import { formatUpdateNotice } from '../utils/updateFormat';
import { prepareForUpdate } from '../utils/updatePrepare';
import { createUpdateSession, EMPTY_UPDATE_VIEW, type UpdateView } from '../utils/updateSession';
import FailureDetail from './FailureDetail';
import Icon, { Spinner } from './Icon';

interface Props {
  initialCheck?: UpdateCheckResult | null;
  /** 창을 띄울 때 '지금 확인'에 처음 초점을 둔다. */
  autoFocus?: boolean;
  /** 알림을 미루거나 건너뛴 뒤 창을 닫는다. */
  onClose: () => void;
  /** 방금 업데이트를 마치고 켜졌으면 그 버전. */
  doneVersion?: string | null;
}

const NEWER = ['new_version', 'manual_update', 'force_update'];

/** 버전 · 시작할 때 확인 · 지금 확인. 설정 창과 새 버전 알림 창이 같은 것을 쓴다. */
export default function UpdateSection({ initialCheck = null, autoFocus = false, onClose, doneVersion = null }: Props) {
  const [view, setView] = useState<UpdateView<FailureInfo>>(() => ({
    ...EMPTY_UPDATE_VIEW,
    prefs: initialCheck?.prefs ?? null,
    check: initialCheck ? { state: 'done', response: initialCheck } : { state: 'idle' },
  }));
  const [actionBusy, setActionBusy] = useState(false);
  /** 앱 안 업데이트 진행: null 이면 하지 않는 중, percent 가 null 이면 받기 전·설치 시작. */
  const [install, setInstall] = useState<{ percent: number | null; launching: boolean } | null>(null);
  const [installFailure, setInstallFailure] = useState<{ message: string; fallback: boolean } | null>(null);
  const sessionRef = useRef<ReturnType<typeof createUpdateSession<FailureInfo>> | null>(null);

  useEffect(() => {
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
  }, [initialCheck]);

  useEffect(
    () => window.offcut.updates.onProgress(({ percent }) => setInstall((prev) => (prev ? { ...prev, percent } : prev))),
    [],
  );

  const { info, infoFailed, prefs, check, alreadyOpened } = view;
  const checking = check.state === 'checking';
  const result = check.state === 'done' ? check.response.result : null;
  const suppressible = !!result && (result.kind === 'new_version' || result.kind === 'manual_update') && !result.required;
  const autoCheck = prefs?.auto_check_enabled ?? true;
  const inApp = info?.autoUpdate === true && !installFailure?.fallback;
  const pending = inApp ? info?.reinstall ?? null : null;
  const newer = !!result && NEWER.includes(result.kind);
  // 끝내지 못한 설치가 있어도 더 새 버전이 있는지는 계속 확인한다. 새 버전이 있으면 그쪽이 앞 단추다.
  const mode: 'page' | 'inapp' | 'reinstall' = pending && !newer ? 'reinstall' : inApp && newer ? 'inapp' : 'page';
  const installing = install !== null;

  useEffect(() => {
    if (pending && check.state === 'idle') void sessionRef.current?.runCheck();
  }, [pending, check.state]);

  const runInstall = async (kind: 'update' | 'reinstall') => {
    if (installing) return;
    setInstallFailure(null);
    const prep = await prepareForUpdate();
    if (!prep.proceed) return;
    setInstall({ percent: null, launching: false });
    try {
      const response = kind === 'reinstall'
        ? await window.offcut.updates.reinstall()
        : await window.offcut.updates.updateNow(result?.latest || undefined);
      if (response.ok) {
        // 설치 프로그램이 플레이어를 끝내고 새 버전으로 다시 켠다.
        setInstall({ percent: 100, launching: true });
        return;
      }
      prep.resume();
      setInstallFailure({ message: response.message || '업데이트하지 못했어요.', fallback: response.fallback === true });
      void sessionRef.current?.loadInfo();
    } catch (e) {
      prep.resume();
      setInstallFailure({ message: describeFailure(e).cause, fallback: false });
    }
    setInstall(null);
  };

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

  const resultTone = !result
    ? ''
    : result.kind === 'killswitch' || result.kind === 'force_update' || (result.kind === 'manual_update' && result.required)
      ? 'bg-danger-soft text-danger'
      : result.kind === 'error'
        ? 'bg-warn-soft text-warn'
        : result.kind === 'uptodate'
          ? 'bg-done-soft text-done'
          : 'bg-fog text-ink';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2">
          현재 버전
          <b className="tabular-nums tracking-normal">
            {info?.version ?? (infoFailed ? '읽지 못했어요' : '확인 중…')}
          </b>
          {infoFailed && !info && (
            <button onClick={() => void sessionRef.current?.loadInfo()} className="btn btn-text h-8 text-sm">
              다시 읽기
            </button>
          )}
        </p>
        <button
          data-autofocus={autoFocus || undefined}
          onClick={() => {
            if (!checking) void sessionRef.current?.runCheck();
          }}
          aria-disabled={checking}
          className={`btn btn-line ${checking ? 'cursor-not-allowed opacity-50' : ''}`}
        >
          {checking ? <Spinner /> : <Icon name="retry" size={17} />}
          {check.state === 'failed' ? '다시 확인' : '지금 확인'}
        </button>
      </div>

      <div className="flex items-center justify-between gap-4">
        <span>
          시작할 때 확인
          <span className="block text-[13px] text-mute">
            끄면 시작할 때 인터넷에 연결하지 않아요. 지금 확인은 언제나 할 수 있어요.
          </span>
        </span>
        <button
          role="switch"
          aria-checked={autoCheck}
          aria-label="시작할 때 업데이트 확인"
          disabled={actionBusy}
          onClick={() => void runPrefAction(() => sessionRef.current?.setAutoCheck(!autoCheck) ?? Promise.resolve(), false)}
          className="switch"
        />
      </div>

      <div role="status" aria-live="polite" className="space-y-2 empty:hidden">
        {checking && <p className="text-mute">새 버전을 확인하는 중…</p>}
        {result && (
          <div className={`select-text whitespace-pre-wrap break-words rounded-2xl px-4 py-3 leading-relaxed ${resultTone}`}>
            {formatUpdateNotice(info?.version ?? '', result, prefs)}
          </div>
        )}
        {check.state === 'failed' && (
          <div className="space-y-2 rounded-2xl bg-danger-soft px-4 py-3">
            <p className="font-bold text-danger">업데이트를 확인하지 못했어요</p>
            <FailureDetail {...check.failure} />
          </div>
        )}
        {alreadyOpened && <p>방금 브라우저에서 열었어요. 보이지 않으면 잠시 뒤 다시 눌러 주세요.</p>}
        {doneVersion && !installing && (
          <p className="rounded-2xl bg-done-soft px-4 py-3 text-done">업데이트했어요. 지금 v{doneVersion} 이에요.</p>
        )}
        {pending && !installing && (
          <div className="space-y-1 rounded-2xl bg-warn-soft px-4 py-3 text-warn">
            <p className="font-bold">지난 업데이트를 마치지 못했어요</p>
            <p>
              {pending.canReinstall
                ? `v${pending.version} 설치가 끝나지 않았어요. 다시 설치하면 이어서 마쳐요.`
                : `v${pending.version} 설치가 끝나지 않았어요. 받아 둔 파일이 없어 새로 받아야 해요.`}
            </p>
          </div>
        )}
        {install && (
          <p className="tabular-nums">
            {install.launching
              ? '설치 프로그램을 시작했어요. 곧 플레이어가 꺼졌다가 다시 켜져요.'
              : install.percent === null
                ? '새 버전을 준비하는 중…'
                : `새 버전을 받는 중이에요… ${install.percent}%`}
          </p>
        )}
        {installFailure && (
          <div className="space-y-1 rounded-2xl bg-danger-soft px-4 py-3">
            <p className="font-bold text-danger">업데이트하지 못했어요</p>
            <p className="text-danger">{installFailure.message}</p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {mode === 'inapp' && (
          <button disabled={installing} onClick={() => void runInstall('update')} className="btn btn-primary">
            {installing ? <Spinner /> : null}
            지금 업데이트
          </button>
        )}
        {mode === 'reinstall' && (
          <button disabled={installing} onClick={() => void runInstall(pending?.canReinstall ? 'reinstall' : 'update')} className="btn btn-primary">
            {installing ? <Spinner /> : null}
            {pending?.canReinstall ? '다시 설치하기' : '다시 받아 설치하기'}
          </button>
        )}
        <button
          disabled={installing}
          onClick={() => void sessionRef.current?.openReleases()}
          className={`btn ${suppressible && mode === 'page' ? 'btn-primary' : ''}`}
        >
          릴리스 페이지 열기
        </button>
        {suppressible && (
          <>
            <button
              disabled={actionBusy}
              onClick={() => void runPrefAction(() => sessionRef.current?.snooze() ?? Promise.resolve(), true)}
              className="btn"
            >
              7일 동안 안 보기
            </button>
            {result?.latest && (
              <button
                disabled={actionBusy}
                onClick={() => void runPrefAction(() => sessionRef.current?.skipVersion(result.latest) ?? Promise.resolve(), true)}
                className="btn btn-text"
              >
                이 버전 건너뛰기
              </button>
            )}
          </>
        )}
      </div>
      <p className="text-[13px] text-mute">
        {inApp
          ? '"지금 업데이트"를 누르면 새 버전을 받아 설치하고 플레이어를 다시 켜요. 누르기 전에는 아무것도 설치되지 않아요.'
          : '새 버전은 저절로 설치되지 않아요. 공식 릴리스 페이지에서 직접 받아 설치해 주세요.'}
      </p>
    </div>
  );
}
