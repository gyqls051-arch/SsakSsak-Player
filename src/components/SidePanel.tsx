import { useEffect, useState, type KeyboardEvent } from 'react';
import InfoTab from './InfoTab';
import CapturesTab from './CapturesTab';
import FolderTab from './FolderTab';
import NotesTab, { type NoteExportFormat } from './NotesTab';
import { useCaptureStore, type Capture } from '../store/captureStore';
import { usePlaylistStore } from '../store/playlistStore';
import { usePlayerStore } from '../store/playerStore';
import { useNotesStore } from '../store/notesStore';
import { currentMediaKey, matchesMedia } from '../utils/mediaIdentity';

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
  { id: 'info', label: '정보' },
  { id: 'notes', label: '메모' },
  { id: 'captures', label: '캡처' },
  { id: 'folder', label: '폴더' },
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
  const [tab, setTab] = useState<Tab>('info');
  const filename = usePlayerStore((s) => s.filename);
  const videoId = usePlayerStore((s) => s.videoId);
  const mediaKey = currentMediaKey(videoId, filename);
  const captureCount = useCaptureStore(
    (s) => s.captures.filter((c) => matchesMedia(c, mediaKey)).length,
  );
  const noteCount = useNotesStore((s) => s.notes.filter((n) => matchesMedia(n, mediaKey)).length);
  const lastAddedNote = useNotesStore((s) => s.lastAddedId);
  const folder = usePlaylistStore((s) => s.folder);

  // Jump to the folder tab whenever a folder is loaded.
  useEffect(() => {
    if (folder) setTab('folder');
  }, [folder]);

  // Jump to the notes tab whenever a note is added.
  useEffect(() => {
    if (lastAddedNote) setTab('notes');
  }, [lastAddedNote]);

  const tabClass = (t: Tab) =>
    `flex-1 py-2.5 text-xs transition -outline-offset-2 ${
      tab === t
        ? 'text-white border-b-2 border-accent -mb-px'
        : 'text-white/60 hover:text-white/80'
    }`;

  const counts: Partial<Record<Tab, number>> = { notes: noteCount, captures: captureCount };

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
    <aside className="w-80 shrink-0 border-l border-white/10 bg-bg-surface flex flex-col">
      <div
        className="flex border-b border-white/5"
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
            {label} {!!counts[id] && <span className="text-accent">{counts[id]}</span>}
          </button>
        ))}
      </div>
      <div
        id="side-panel"
        role="tabpanel"
        aria-labelledby={`side-tab-${tab}`}
        className="flex-1 overflow-hidden"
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
