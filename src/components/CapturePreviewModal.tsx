import type { Capture } from '../store/captureStore';
import { useModalFocus } from '../hooks/useModalFocus';
import Icon from './Icon';
import FileName from './FileName';
import { captureUrl, formatTimeMs } from '../utils/format';

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

interface Props {
  capture: Capture | null;
  onClose: () => void;
  onRevealInFolder: (path: string) => void;
}

export default function CapturePreviewModal({ capture, onClose, onRevealInFolder }: Props) {
  const ref = useModalFocus<HTMLDivElement>(!!capture, onClose);

  if (!capture) return null;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label="캡처 크게 보기"
      tabIndex={-1}
      className="stage no-drag fixed inset-0 z-50 flex cursor-zoom-out flex-col items-center gap-3 bg-[#0f0f11] p-4 text-onstage"
      onClick={onClose}
    >
      <div className="flex w-full shrink-0 items-center justify-between gap-3 pr-[130px]">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <b className="tabular-nums tracking-normal">{formatTimeMs(capture.time)}</b>
          <FileName name={basename(capture.path)} className="text-onstage-mute" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRevealInFolder(capture.path);
            }}
            className="stage-btn"
          >
            <Icon name="folder" size={17} />
            폴더 열기
          </button>
          <button onClick={onClose} className="icon-btn bg-stage-2" title="닫기 (Esc)" aria-label="닫기">
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>
      <img
        src={captureUrl(capture.path, capture.createdAt)}
        alt=""
        className="min-h-0 max-w-full flex-1 rounded-2xl object-contain"
        onClick={(e) => e.stopPropagation()}
      />
      <p className="shrink-0 text-[13px] text-onstage-mute">빈 곳을 누르거나 Esc 로 닫기</p>
    </div>
  );
}
