import { useEffect, useRef } from 'react';
import { useRecentFiles } from '../hooks/useRecentFiles';
import { askConfirm } from '../store/dialogStore';
import { focusAfterRemove } from '../utils/recentList';
import Dialog from './Dialog';
import Icon from './Icon';
import RecentRow from './RecentRow';

interface Props {
  onOpen: (path: string) => void;
  onClose: () => void;
}

/** 재생 중에도 최근 파일을 고를 수 있는 창. 영상 위에는 겹쳐 그릴 수 없어 창으로 띄운다. */
export default function RecentFilesModal({ onOpen, onClose }: Props) {
  const { files, remove, clear } = useRecentFiles();
  const listRef = useRef<HTMLDivElement>(null);

  const empty = files.length === 0;
  useEffect(() => {
    if (empty) onClose();
  }, [empty, onClose]);

  return (
    <Dialog
      id="recent"
      title="최근 파일"
      onClose={onClose}
      closeOnBackdrop
      footer={
        <button
          onClick={async () => {
            onClose();
            const ok = await askConfirm({
              title: '최근 파일 목록을 모두 지울까요?',
              body: '목록만 지워지고 영상 파일은 그대로 남아요.',
              confirmLabel: '목록 지우기',
            });
            if (ok) clear();
          }}
          className="btn btn-text mr-auto"
        >
          <Icon name="bin" size={18} />
          전체 지우기
        </button>
      }
    >
      <div ref={listRef} className="-mx-3">
        {files.map((f, i) => (
          <RecentRow
            key={f}
            path={f}
            onOpen={() => {
              onClose();
              onOpen(f);
            }}
            onRemove={() => {
              remove(f);
              focusAfterRemove(listRef.current, i);
            }}
          />
        ))}
      </div>
    </Dialog>
  );
}
