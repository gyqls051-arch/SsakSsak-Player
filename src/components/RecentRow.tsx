import { removeLabel } from '../utils/recentList';
import FileName from './FileName';
import Icon from './Icon';

interface Props {
  path: string;
  onOpen: () => void;
  onRemove: () => void;
}

/** 최근 파일 한 줄. 시작 화면과 최근 파일 창이 함께 쓴다. */
export default function RecentRow({ path, onOpen, onRemove }: Props) {
  const parts = path.split(/[\\/]/);
  const name = parts.pop() ?? path;
  const dot = name.lastIndexOf('.');
  return (
    <div className="group flex min-w-0 items-center rounded-2xl hover:bg-fog">
      <button
        onClick={onOpen}
        title={path}
        className="focus-inset flex h-16 min-w-0 flex-1 items-center gap-3 rounded-2xl pl-3 text-left"
      >
        <span
          aria-hidden="true"
          className="flex h-10 w-12 shrink-0 items-center justify-center rounded-xl bg-fog-2 text-[13px] font-bold tracking-normal text-mute"
        >
          {dot > 0 ? name.slice(dot + 1, dot + 5).toUpperCase() : ''}
        </span>
        <span className="min-w-0 flex-1">
          <FileName name={name} className="text-[15px] font-bold" />
          <span className="block truncate text-[13px] text-mute">{parts.join('\\')}</span>
        </span>
      </button>
      <button
        data-recent-remove
        onClick={onRemove}
        className="icon-btn mx-1.5 text-mute opacity-0 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
        aria-label={removeLabel(path)}
        title="목록에서 제거 (파일은 지우지 않음)"
      >
        <Icon name="close" size={17} />
      </button>
    </div>
  );
}
