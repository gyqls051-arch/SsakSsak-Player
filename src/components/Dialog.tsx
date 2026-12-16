import type { ReactNode } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import Icon from './Icon';

interface Props {
  id: string;
  title: string;
  onClose: () => void;
  /** 작업 중처럼 닫으면 안 될 때 닫기 단추를 막는다. */
  closeDisabled?: boolean;
  /** 바깥을 눌러도 닫는다. */
  closeOnBackdrop?: boolean;
  width?: string;
  footer?: ReactNode;
  children: ReactNode;
}

/** 제목 · 내용 · 아래 단추로 된 공용 창. 내용이 길면 가운데만 스크롤된다. */
export default function Dialog({
  id,
  title,
  onClose,
  closeDisabled = false,
  closeOnBackdrop = false,
  width = 'max-w-[560px]',
  footer,
  children,
}: Props) {
  const ref = useModalFocus<HTMLDivElement>(true, onClose);
  return (
    <div className="dialog-backdrop" onClick={closeOnBackdrop ? onClose : undefined}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`dialog ${width}`}
      >
        <div className="dialog-head">
          <h2 id={`${id}-title`} className="dialog-title">
            {title}
          </h2>
          <button onClick={onClose} disabled={closeDisabled} aria-label="닫기" title="닫기 (Esc)" className="icon-btn -mr-2">
            <Icon name="close" />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}
