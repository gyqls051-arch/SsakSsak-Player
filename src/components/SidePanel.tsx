import { useEffect, useState } from 'react';
import InfoTab from './InfoTab';
import CapturesTab from './CapturesTab';
import FolderTab from './FolderTab';
import NotesTab, { type NoteExportFormat } from './NotesTab';
import { useCaptureStore, type Capture } from '../store/captureStore';
import { usePlaylistStore } from '../store/playlistStore';
import { usePlayerStore } from '../store/playerStore';
import { useNotesStore } from '../store/notesStore';

interface Props {
  onPreviewCapture: (c: Capture) => void;
  onExportXmp: () => void;
  onCopied: () => void;
  onSaved: (path: string) => void;
  onOpenFile: (path: string) => void;
  onOpenFolder: () => void;
  onAddNote: () => void;
  onExportNotes: (format: NoteExportFormat) => void;
}

type Tab = 'info' | 'captures' | 'folder' | 'notes';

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
  const captureCount = useCaptureStore(
    (s) => s.captures.filter((c) => c.videoPath === filename).length,
  );
  const noteCount = useNotesStore((s) => s.notes.filter((n) => n.videoPath === filename).length);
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
        : 'text-white/40 hover:text-white/70'
    }`;

  return (
    <aside className="w-80 shrink-0 border-l border-white/10 bg-bg-surface flex flex-col">
      <div className="flex border-b border-white/5" role="tablist" aria-label="사이드 패널">
        <button
          role="tab"
          aria-selected={tab === 'info'}
          onClick={() => setTab('info')}
          className={tabClass('info')}
        >
          정보
        </button>
        <button
          role="tab"
          aria-selected={tab === 'notes'}
          onClick={() => setTab('notes')}
          className={tabClass('notes')}
        >
          메모 {noteCount > 0 && <span className="text-accent">{noteCount}</span>}
        </button>
        <button
          role="tab"
          aria-selected={tab === 'captures'}
          onClick={() => setTab('captures')}
          className={tabClass('captures')}
        >
          캡처 {captureCount > 0 && <span className="text-accent">{captureCount}</span>}
        </button>
        <button
          role="tab"
          aria-selected={tab === 'folder'}
          onClick={() => setTab('folder')}
          className={tabClass('folder')}
        >
          폴더
        </button>
      </div>
      <div className="flex-1 overflow-hidden">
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
