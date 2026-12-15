import { useState, useEffect, useRef } from 'react';
import { useRecentFiles } from '../hooks/useRecentFiles';
import { askConfirm } from '../store/dialogStore';
import { focusAfterRemove, removeLabel } from '../utils/recentList';

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

export default function RecentFilesMenu({ onOpen }: { onOpen: (p: string) => void }) {
  const { files, remove, clear } = useRecentFiles();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // 시크릿 모드에서는 useRecentFiles 가 빈 목록을 준다.
  if (files.length === 0) return null;

  return (
    <div className="relative" ref={rootRef}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="text-xs px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-white/70"
      >
        최근 ▾
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 w-80 bg-bg-elevated border border-white/10 rounded shadow-lg overflow-hidden z-50">
          <div className="max-h-80 overflow-y-auto">
            {files.map((f, i) => (
              <div
                key={f}
                className="group flex items-center hover:bg-white/5"
              >
                <button
                  onClick={() => {
                    onOpen(f);
                    setOpen(false);
                  }}
                  className="flex-1 min-w-0 truncate text-left text-xs pl-3 py-2 -outline-offset-2"
                  title={f}
                >
                  {basename(f)}
                </button>
                <button
                  data-recent-remove
                  onClick={() => {
                    remove(f);
                    focusAfterRemove(rootRef.current, i);
                  }}
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-white/60 hover:text-white text-xs px-3 py-2 -outline-offset-2"
                  aria-label={removeLabel(f)}
                  title="목록에서 제거 (파일은 지우지 않음)"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
          <div className="border-t border-white/5 px-3 py-1.5">
            <button
              onClick={async () => {
                setOpen(false);
                const ok = await askConfirm({
                  title: '최근 파일 목록을 모두 지울까요?',
                  body: '목록만 지워지고 영상 파일은 그대로 남아요.',
                  confirmLabel: '목록 지우기',
                });
                if (ok) clear();
              }}
              className="text-xs text-white/60 hover:text-white">
              전체 지우기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
