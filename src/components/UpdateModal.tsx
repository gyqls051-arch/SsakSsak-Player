import Dialog from './Dialog';
import UpdateSection from './UpdateSection';

interface Props {
  onClose: () => void;
  initialCheck: UpdateCheckResult | null;
  doneVersion?: string | null;
}

/** 시작할 때 새 버전이 있으면 저절로 뜨는 알림 창. 직접 확인할 때도 같은 창을 쓴다. */
export default function UpdateModal({ onClose, initialCheck, doneVersion = null }: Props) {
  return (
    <Dialog id="update" title="업데이트" onClose={onClose} closeOnBackdrop width="max-w-[520px]">
      <UpdateSection initialCheck={initialCheck} onClose={onClose} autoFocus doneVersion={doneVersion} />
    </Dialog>
  );
}
