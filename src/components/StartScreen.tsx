import { useRef } from 'react';
import character from '../assets/brand/character.svg';
import { useRecentFiles } from '../hooks/useRecentFiles';
import { useSettingsStore } from '../store/settingsStore';
import { focusAfterRemove } from '../utils/recentList';
import { VIDEO_FORMAT_HINT } from '../utils/mediaExtensions';
import Icon from './Icon';
import RecentRow from './RecentRow';

const HINTS: Array<[string, string]> = [
  ['Ctrl+O', '파일 열기'],
  ['S · Ctrl+E', '프레임 캡처'],
  ['I / O', '구간 시작 / 끝'],
  ['Ctrl+Shift+S', '구간 무손실 자르기'],
  ['F1', '단축키 도움말'],
];

interface Props {
  onOpenDialog: () => void;
  onOpenFolder: () => void;
  onOpenFile: (path: string) => void;
  onOpenUpdates: () => void;
}

export default function StartScreen({ onOpenDialog, onOpenFolder, onOpenFile, onOpenUpdates }: Props) {
  const { files, remove } = useRecentFiles();
  const secret = useSettingsStore((s) => s.secret);
  const listRef = useRef<HTMLDivElement>(null);

  return (
    <div className="absolute inset-0 overflow-y-auto bg-paper text-ink">
      <div className="mx-auto flex min-h-full w-full max-w-[920px] flex-col gap-6 px-6 pb-6 pt-5 [@media(min-height:700px)]:pt-8">
        <section className="flex shrink-0 items-center justify-between gap-6 overflow-hidden rounded-[28px] bg-fog px-8 py-7 [@media(min-height:700px)]:py-10">
          <div className="min-w-0">
            <h1 className="text-[28px] font-extrabold leading-tight tracking-tighter [@media(min-height:700px)_and_(min-width:900px)]:text-[36px]">
              영상 파일을 열거나
              <br />
              끌어다 놓으세요
            </h1>
            <div className="mt-5 flex flex-wrap gap-2">
              <button data-open-file onClick={onOpenDialog} className="btn btn-primary h-12 px-6 text-base">
                <Icon name="film" />
                영상 파일 열기
              </button>
              <button onClick={onOpenFolder} className="btn btn-line h-12 px-5 text-base">
                <Icon name="folder" />
                폴더 열기
              </button>
            </div>
            <p className="mt-4 text-[13px] tracking-normal text-mute">{VIDEO_FORMAT_HINT}</p>
          </div>
          <span
            aria-hidden="true"
            className="hidden h-[120px] w-[120px] shrink-0 items-center justify-center rounded-[36px] bg-accent min-[640px]:flex [@media(min-height:700px)_and_(min-width:900px)]:h-[148px] [@media(min-height:700px)_and_(min-width:900px)]:w-[148px]"
          >
            <img src={character} alt="" draggable={false} className="w-[88%] -rotate-6" />
          </span>
        </section>

        {secret && (
          <p className="text-center text-sm text-mute">시크릿 모드라서 최근 파일을 표시하지 않아요</p>
        )}

        {files.length > 0 && (
          <section>
            <h2 className="mb-1 flex items-baseline gap-2 text-[19px] font-extrabold tracking-tight">
              최근 파일 <span className="text-sm font-semibold text-mute">{files.length}개</span>
            </h2>
            <div ref={listRef} className="-mx-3 grid grid-cols-1 min-[860px]:grid-cols-2 min-[860px]:gap-x-2">
              {files.map((f, i) => (
                <RecentRow
                  key={f}
                  path={f}
                  onOpen={() => onOpenFile(f)}
                  onRemove={() => {
                    remove(f);
                    focusAfterRemove(listRef.current, i);
                  }}
                />
              ))}
            </div>
          </section>
        )}

        <section className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-rule pt-4 text-[13px] text-mute">
          <h2 className="sr-only">빠른 단축키</h2>
          {HINTS.map(([k, label]) => (
            <span key={k} className="flex items-center gap-1.5 whitespace-nowrap">
              <kbd className="rounded-md bg-fog px-1.5 py-0.5 font-sans font-bold tracking-normal text-ink">{k}</kbd>
              {label}
            </span>
          ))}
          <button onClick={onOpenUpdates} className="btn btn-text ml-auto h-8 text-[13px]">
            버전 · 업데이트 확인
          </button>
        </section>
      </div>
    </div>
  );
}
