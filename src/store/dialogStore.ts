import { create } from 'zustand';
import { describeFailure, type FailureInfo } from '../utils/errors';

interface ConfirmRequest {
  title: string;
  body: string;
  /** 구체적인 동사로 쓴다. 예: "메모 삭제하기" */
  confirmLabel: string;
  cancelLabel?: string;
  /** 지우거나 멈추는 일이 아니면 true. 확인 단추를 붉게 칠하지 않는다. */
  harmless?: boolean;
  resolve: (ok: boolean) => void;
}

interface FailureRequest extends FailureInfo {
  title: string;
  retry?: () => void;
}

interface DialogState {
  confirm: ConfirmRequest | null;
  /** 아직 닫지 않은 실패 안내. 맨 앞 하나만 보여 주고 나머지는 순서대로 기다린다. */
  failures: FailureRequest[];
}

export const useDialogStore = create<DialogState>(() => ({ confirm: null, failures: [] }));

/** 되돌리기 어려운 동작 전에 묻는다. 확인하면 true. */
export function askConfirm(request: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  useDialogStore.getState().confirm?.resolve(false);
  return new Promise((resolve) => {
    useDialogStore.setState({
      confirm: {
        ...request,
        resolve: (ok) => {
          useDialogStore.setState({ confirm: null });
          resolve(ok);
        },
      },
    });
  });
}

/** 무엇이 실패했는지 + 원인 + 해결 방법 + 다시 시도 + 접힌 상세. */
export function showFailure(title: string, error: unknown, retry?: () => void) {
  const next: FailureRequest = { title, retry, ...describeFailure(error) };
  useDialogStore.setState(({ failures }) => {
    // 같은 실패가 반복되면 창을 쌓지 않고 최신 것으로 바꾼다.
    const same = failures.findIndex((f) => f.title === next.title && f.detail === next.detail);
    return { failures: same < 0 ? [...failures, next] : failures.map((f, i) => (i === same ? next : f)) };
  });
}

export function closeFailure() {
  useDialogStore.setState(({ failures }) => ({ failures: failures.slice(1) }));
}
