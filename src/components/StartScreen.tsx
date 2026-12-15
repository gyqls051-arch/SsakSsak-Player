import { useRef } from 'react';
import { useRecentFiles } from '../hooks/useRecentFiles';
import { useSettingsStore } from '../store/settingsStore';
import { focusAfterRemove, removeLabel } from '../utils/recentList';

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}
function dirname(p: string): string {
  const parts = p.split(/[\\/]/);
  parts.pop();
  return parts.join('\\');
}

const HINTS: Array<[string, string]> = [
  ['Ctrl+O', '파일 열기'],
  ['S · Ctrl+E', '프레임 캡처'],
  ['I / O', '구간 In / Out'],
  ['Ctrl+Shift+S', '구간 무손실 추출'],
  ['F1', '단축키 도움말'],
];

interface Props {
  onOpenDialog: () => void;
  onOpenFile: (path: string) => void;
  onOpenUpdates: () => void;
}

export default function StartScreen({ onOpenDialog, onOpenFile, onOpenUpdates }: Props) {
  const { files, remove } = useRecentFiles();
  const secret = useSettingsStore((s) => s.secret);
  const listRef = useRef<HTMLDivElement>(null);

  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="min-h-full flex flex-col items-center justify-center px-8 py-10">
        <div className="w-full max-w-4xl space-y-8">
          <div className="text-center space-y-4">
            <div className="inline-flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-accent" />
              <span className="text-xl font-semibold tracking-wide">싹싹김치 플레이어</span>
            </div>
            <p className="text-sm text-white/70">영상 파일을 열거나 끌어다 놓으세요</p>
            <button
              data-open-file
              onClick={onOpenDialog}
              className="px-6 py-3 rounded-md bg-accent hover:bg-accent-hover text-black font-semibold transition"
            >
              영상 파일 열기
            </button>
            <p className="text-[11px] text-white/60 pt-2">
              MP4 · MKV · MOV · AVI · WebM · WMV · FLV · TS · MPEG
            </p>
          </div>

          {secret && (
            <p className="text-xs text-white/60 text-center">
              시크릿 모드라서 최근 파일을 표시하지 않아요
            </p>
          )}

          {files.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-[10px] uppercase tracking-wider text-white/60">최근 파일</h2>
                <span className="text-[10px] text-white/60">{files.length}개</span>
              </div>
              <div ref={listRef} className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {files.map((f, i) => (
                  <div
                    key={f}
                    className="group relative min-w-0 rounded-md bg-white/5 hover:bg-white/10 border border-transparent hover:border-accent/40 transition"
                  >
                    <button
                      onClick={() => onOpenFile(f)}
                      className="w-full flex items-center gap-3 pl-3 pr-12 py-2.5 rounded-md text-left"
                      title={f}
                    >
                      <span
                        aria-hidden="true"
                        className="w-10 h-10 shrink-0 rounded bg-black/40 border border-white/5 flex items-center justify-center text-white/40 text-lg"
                      >
                        ▶
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm text-white truncate">{basename(f)}</span>
                        <span className="block text-[11px] text-white/60 truncate">{dirname(f)}</span>
                      </span>
                    </button>
                    <button
                      data-recent-remove
                      onClick={() => {
                        remove(f);
                        focusAfterRemove(listRef.current, i);
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-white/60 hover:text-white text-xs rounded hover:bg-white/10"
                      aria-label={removeLabel(f)}
                      title="목록에서 제거 (파일은 지우지 않음)"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="border-t border-white/5 pt-6">
            <h2 className="text-[10px] uppercase tracking-wider text-white/60 mb-3 text-center">
              빠른 단축키
            </h2>
            <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-xs text-white/60">
              {HINTS.map(([k, label]) => (
                <span key={k} className="flex items-center gap-1.5">
                  <kbd className="inline-block bg-white/5 border border-white/10 rounded px-1.5 py-0.5 text-[10px] text-white/80">
                    {k}
                  </kbd>
                  <span>{label}</span>
                </span>
              ))}
            </div>
            <div className="mt-6 text-center">
              <button
                onClick={onOpenUpdates}
                className="text-xs text-white/60 hover:text-white underline underline-offset-4"
              >
                버전 · 업데이트 확인
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
