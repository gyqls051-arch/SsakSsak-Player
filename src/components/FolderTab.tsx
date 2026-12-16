import { useEffect } from 'react';
import { askConfirm } from '../store/dialogStore';
import { neighborOf, usePlaylistStore } from '../store/playlistStore';
import { usePlayerStore } from '../store/playerStore';
import { useRowWindow } from '../hooks/useRowWindow';
import { normPath } from '../utils/mediaIdentity';

const ROW_HEIGHT = 32;

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

interface Props {
  onOpen: (path: string) => void;
  onOpenFolder: () => void;
}

export default function FolderTab({ onOpen, onOpenFolder }: Props) {
  const folder = usePlaylistStore((s) => s.folder);

  if (!folder) {
    return (
      <div className="p-5 text-center text-xs text-white/40 flex flex-col items-center gap-3">
        <p className="leading-relaxed">
          폴더를 열면 그 안의 영상들을
          <br />
          목록으로 보고 하나씩 재생합니다.
        </p>
        <button
          onClick={onOpenFolder}
          className="px-3 py-1.5 rounded bg-accent hover:bg-accent-hover text-black font-semibold"
        >
          📁 폴더 열기
        </button>
      </div>
    );
  }
  return <FolderList folder={folder} onOpen={onOpen} onOpenFolder={onOpenFolder} />;
}

function FolderList({ folder, onOpen, onOpenFolder }: Props & { folder: string }) {
  const files = usePlaylistStore((s) => s.files);
  const missing = usePlaylistStore((s) => s.missing);
  const removeFile = usePlaylistStore((s) => s.removeFile);
  const clear = usePlaylistStore((s) => s.clear);
  const current = usePlayerStore((s) => s.filename);
  const currentKey = current ? normPath(current) : null;
  const idx = currentKey ? files.findIndex((f) => normPath(f) === currentKey) : -1;
  const prev = neighborOf({ files, missing }, current, -1);
  const next = neighborOf({ files, missing }, current, 1);
  const { ref, first, last, spacer } = useRowWindow<HTMLDivElement>(files.length, ROW_HEIGHT);

  // 지금 영상이 바뀌면 목록에서 보이는 자리로 맞춘다.
  useEffect(() => {
    const el = ref.current;
    if (!el || idx < 0) return;
    const top = idx * ROW_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
  }, [idx, ref]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-1 px-2 py-1.5 border-b border-white/5">
        <span className="flex-1 truncate text-[11px] text-white/50" title={folder}>
          📁 {basename(folder)}
        </span>
        <span className="text-[10px] text-white/30 mr-1 tabular-nums">
          {idx >= 0 ? `${idx + 1}/${files.length}` : files.length}
        </span>
        <button
          disabled={!prev}
          onClick={() => prev && onOpen(prev)}
          className="ctrl-btn w-7 h-7 text-xs"
          title="이전 영상"
        >
          ◀
        </button>
        <button
          disabled={!next}
          onClick={() => next && onOpen(next)}
          className="ctrl-btn w-7 h-7 text-xs"
          title="다음 영상"
        >
          ▶
        </button>
        <button onClick={onOpenFolder} className="ctrl-btn w-7 h-7 text-xs" title="다른 폴더 열기">
          📁
        </button>
      </div>
      {missing.size > 0 && (
        <p role="status" className="px-3 py-2 text-[11px] leading-relaxed text-white/60 border-b border-white/5">
          {missing.size === files.length ? '폴더를 지금 찾을 수 없어요.' : `${missing.size}개를 지금 찾을 수 없어요.`} 드라이브를
          다시 연결하면 이어서 쓸 수 있어요.
        </p>
      )}
      <div ref={ref} className="flex-1 overflow-y-auto">
        <div className="relative" style={{ height: spacer }}>
          {files.slice(first, last).map((f, offset) => {
            const i = first + offset;
            const gone = missing.has(normPath(f));
            return (
              <div
                key={f}
                style={{ top: i * ROW_HEIGHT, height: ROW_HEIGHT }}
                className={`group absolute inset-x-0 flex items-center ${
                  i === idx ? 'bg-accent/15 text-accent' : 'hover:bg-white/5 text-white/70'
                }`}
              >
                <button
                  onClick={() => onOpen(f)}
                  aria-current={i === idx ? 'true' : undefined}
                  className={`flex-1 min-w-0 h-full -outline-offset-2 text-left flex items-center gap-2 pl-3 text-xs ${
                    gone ? 'opacity-45' : ''
                  }`}
                  title={gone ? `${f}\n지금 찾을 수 없는 파일이에요` : f}
                >
                  <span className="text-white/25 tabular-nums shrink-0">{i + 1}</span>
                  <span className="truncate">{basename(f)}</span>
                  {gone && <span className="shrink-0 text-[10px]">찾을 수 없음</span>}
                </button>
                <button
                  onClick={() => removeFile(f)}
                  aria-label={`${basename(f)} 목록에서 빼기`}
                  title="목록에서 빼기 (파일은 지우지 않음)"
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 shrink-0 h-full px-3 text-xs text-white/60 hover:text-white -outline-offset-2"
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      </div>
      <div className="border-t border-white/5 px-3 py-2 text-right text-xs">
        <button
          onClick={async () => {
            const ok = await askConfirm({
              title: '폴더 목록을 지울까요?',
              body: '목록만 비워지고 영상 파일은 그대로 남아요.',
              confirmLabel: '목록 지우기',
            });
            if (ok) clear();
          }}
          className="text-white/60 hover:text-white"
        >
          목록 지우기
        </button>
      </div>
    </div>
  );
}
