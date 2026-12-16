import { useEffect, useState, type KeyboardEvent } from 'react';
import InfoTab from './InfoTab';
import CapturesTab from './CapturesTab';
import FolderTab from './FolderTab';
import NotesTab, { type NoteExportFormat } from './NotesTab';
import { useCaptureStore, type Capture } from '../store/captureStore';
import { usePlaylistStore } from '../store/playlistStore';
import { useCurrentMedia } from '../store/playerStore';
import { useNotesStore } from '../store/notesStore';
import { useSettingsStore } from '../store/settingsStore';
import { matchesMedia } from '../utils/mediaIdentity';

interface Props {
  onPreviewCapture: (c: Capture) => void;
  onExportXmp: () => void;
  onCopied: () => void;
  onSaved: (saved: SavedFile) => void;
  onOpenFile: (path: string) => void;
  onOpenFolder: () => void;
  onAddNote: () => void;
  onExportNotes: (format: NoteExportFormat) => void;
}

type Tab = 'info' | 'captures' | 'folder' | 'notes';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'folder', label: '재생목록' },
  { id: 'notes', label: '메모' },
  { id: 'captures', label: '캡처' },
  { id: 'info', label: '정보' },
];

export default function SidePanel({
  onPreviewCapture,
  onExportXmp,
  onCopied,
  onSaved,
  onOpenFile,
  onOpenFolder,
  onAddNote,
  onExportNotes,
}: Props) {
  const [tab, setTab] = useState<Tab>('folder');
  const media = useCurrentMedia();
  const captureCount = useCaptureStore(
    (s) => s.captures.filter((c) => matchesMedia(c, media)).length,
  );
  const noteCount = useNotesStore((s) => s.notes.filter((n) => matchesMedia(n, media)).length);
  const lastAddedNote = useNotesStore((s) => s.lastAddedId);
  const folder = usePlaylistStore((s) => s.folder);
  const fileCount = usePlaylistStore((s) => s.files.length);
  const secret = useSettingsStore((s) => s.secret);

  // Jump to the folder tab whenever a folder is loaded.
  useEffect(() => {
    if (folder) setTab('folder');
  }, [folder]);

  // Jump to the notes tab whenever a note is added.
  useEffect(() => {
    if (lastAddedNote) setTab('notes');
  }, [lastAddedNote]);

  const tabClass = (t: Tab) =>
    `flex h-9 items-center justify-center gap-1 whitespace-nowrap rounded-full px-2.5 text-sm font-bold transition-colors ${
      tab === t ? 'bg-accent-soft text-accent-ink' : 'text-mute hover:bg-fog hover:text-ink'
    }`;

  const counts: Partial<Record<Tab, number>> = { folder: fileCount, notes: noteCount, captures: captureCount };

  // WAI-ARIA 탭: Tab 키로는 고른 탭 하나만 지나가고, 화살표 · Home · End 로 옮긴다.
  const handleTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((t) => t.id === tab);
    const last = TABS.length - 1;
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setTab(TABS[next].id);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next].focus();
  };

  return (
    <aside className="daylight flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-paper text-ink">
      <div
        className="flex shrink-0 justify-between gap-0.5 px-2 pb-2 pt-3"
        role="tablist"
        aria-label="사이드 패널"
        onKeyDown={handleTabKey}
      >
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            id={`side-tab-${id}`}
            role="tab"
            aria-selected={tab === id}
            aria-controls="side-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            className={tabClass(id)}
          >
            {label} {!!counts[id] && <span className="text-[13px] font-semibold tabular-nums">{counts[id]}</span>}
          </button>
        ))}
      </div>
      {secret && tab !== 'info' && (
        <p role="status" className="mx-3 mb-2 rounded-2xl bg-fog px-3 py-2 text-[13px] leading-snug text-mute">
          시크릿 모드예요. {tab === 'folder' ? '재생목록은' : tab === 'notes' ? '새 메모는' : '새 캡처 목록은'} 저장하지 않아서
          앱을 끄면 사라져요.{tab === 'captures' && ' 캡처한 이미지 파일은 캡처 폴더에 남아요.'}
        </p>
      )}
      <div
        id="side-panel"
        role="tabpanel"
        aria-labelledby={`side-tab-${tab}`}
        className="flex-1 min-h-0 overflow-hidden"
      >
        {tab === 'info' && <InfoTab />}
        {tab === 'notes' && <NotesTab onAddNote={onAddNote} onExportNotes={onExportNotes} />}
        {tab === 'captures' && (
          <CapturesTab
            onPreview={onPreviewCapture}
            onExportXmp={onExportXmp}
            onCopied={onCopied}
            onSaved={onSaved}
          />
        )}
        {tab === 'folder' && <FolderTab onOpen={onOpenFile} onOpenFolder={onOpenFolder} />}
      </div>
    </aside>
  );
}
