import { create } from 'zustand';
import { describeFailure, type FailureInfo } from '../utils/errors';

interface ConfirmRequest {
  title: string;
  body: string;
  /** 구체적인 동사로 쓴다. 예: "메모 삭제하기" */
  confirmLabel: string;
  cancelLabel?: string;
  resolve: (ok: boolean) => void;
}

interface FailureRequest extends FailureInfo {
  title: string;
  retry?: () => void;
}

interface DialogState {
  confirm: ConfirmRequest | null;
  failure: FailureRequest | null;
}

export const useDialogStore = create<DialogState>(() => ({ confirm: null, failure: null }));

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
  useDialogStore.setState({ failure: { title, retry, ...describeFailure(error) } });
}

export function closeFailure() {
  useDialogStore.setState({ failure: null });
}
