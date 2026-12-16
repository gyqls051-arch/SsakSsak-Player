import { useEffect } from 'react';
import { askConfirm } from '../store/dialogStore';
import { neighborOf, usePlaylistStore } from '../store/playlistStore';
import { usePlayerStore } from '../store/playerStore';
import { useRowWindow } from '../hooks/useRowWindow';
import { normPath } from '../utils/mediaIdentity';
import FileName from './FileName';
import Icon from './Icon';

const ROW_HEIGHT = 52;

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
      <div className="flex flex-col items-center gap-4 px-5 py-10 text-center text-sm text-mute">
        <p>
          폴더를 열면 그 안의 영상을
          <br />
          목록으로 보고 이어서 재생해요.
        </p>
        <button onClick={onOpenFolder} className="btn btn-primary">
          <Icon name="folder" size={18} />
          폴더 열기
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
  const paused = usePlayerStore((s) => s.paused);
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
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-0.5 pb-1 pl-4 pr-2">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={folder}>
          {basename(folder)}
        </span>
        <span className="mr-1 shrink-0 text-[13px] tabular-nums tracking-normal text-mute">
          {idx >= 0 ? `${idx + 1} / ${files.length}` : `${files.length}개`}
        </span>
        <button
          disabled={!prev}
          onClick={() => prev && onOpen(prev)}
          className="icon-btn h-8 w-8"
          title="이전 영상"
          aria-label="이전 영상"
        >
          <Icon name="prev" size={15} />
        </button>
        <button
          disabled={!next}
          onClick={() => next && onOpen(next)}
          className="icon-btn h-8 w-8"
          title="다음 영상"
          aria-label="다음 영상"
        >
          <Icon name="next" size={15} />
        </button>
        <button onClick={onOpenFolder} className="icon-btn h-8 w-8" title="다른 폴더 열기" aria-label="다른 폴더 열기">
          <Icon name="folder" size={17} />
        </button>
      </div>
      {missing.size > 0 && (
        <p role="status" className="mx-3 mb-2 rounded-2xl bg-warn-soft px-3 py-2 text-[13px] leading-snug text-warn">
          {missing.size === files.length ? '폴더를 지금 찾을 수 없어요.' : `${missing.size}개를 지금 찾을 수 없어요.`} 드라이브를
          다시 연결하면 이어서 쓸 수 있어요.
        </p>
      )}
      <div ref={ref} className="min-h-0 flex-1 overflow-y-auto px-2">
        <div className="relative" style={{ height: spacer }}>
          {files.slice(first, last).map((f, offset) => {
            const i = first + offset;
            const gone = missing.has(normPath(f));
            const now = i === idx;
            const status = gone ? '찾을 수 없음' : now ? (paused ? '일시 정지' : '재생 중') : null;
            return (
              <div
                key={f}
                style={{ top: i * ROW_HEIGHT, height: ROW_HEIGHT }}
                className={`group absolute inset-x-0 flex items-center rounded-2xl ${
                  now ? 'bg-accent-soft text-accent-ink' : 'hover:bg-fog'
                }`}
              >
                <button
                  onClick={() => onOpen(f)}
                  aria-current={now ? 'true' : undefined}
                  className="focus-inset flex h-full min-w-0 flex-1 items-center gap-2 rounded-2xl pl-2 text-left text-sm"
                  title={gone ? `${f}\n지금 찾을 수 없는 파일이에요` : f}
                >
                  <span className="flex min-w-7 shrink-0 justify-center text-[13px] tabular-nums tracking-normal text-mute">
                    {now ? <Icon name={paused ? 'pause' : 'play'} size={15} /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <FileName name={basename(f)} className={gone ? 'text-mute' : now ? 'font-bold' : 'font-semibold'} />
                    {status && (
                      <span className={`block text-[13px] leading-tight ${gone ? 'text-warn' : ''}`}>{status}</span>
                    )}
                  </span>
                </button>
                <button
                  onClick={() => removeFile(f)}
                  aria-label={`${basename(f)} 목록에서 빼기`}
                  title="목록에서 빼기 (파일은 지우지 않음)"
                  className="icon-btn mx-0.5 h-8 w-8 text-mute opacity-0 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
      <div className="shrink-0 px-2 py-2">
        <button
          onClick={async () => {
            const ok = await askConfirm({
              title: '재생목록을 비울까요?',
              body: '목록만 비워지고 영상 파일은 그대로 남아요.',
              confirmLabel: '목록 비우기',
            });
            if (ok) clear();
          }}
          className="btn btn-text h-9 text-sm"
        >
          <Icon name="bin" size={17} />
          목록 비우기
        </button>
      </div>
    </div>
  );
}
