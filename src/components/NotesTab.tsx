import { useEffect } from 'react';
import { askConfirm } from '../store/dialogStore';
import { useNotesStore } from '../store/notesStore';
import { useCurrentMedia, usePlayerStore } from '../store/playerStore';
import { formatTime } from '../utils/format';
import { matchesMedia } from '../utils/mediaIdentity';
import Icon from './Icon';

export type NoteExportFormat = 'txt' | 'xmp' | 'csv' | 'srt';

const EXPORTS: Array<{ format: NoteExportFormat; label: string; hint: string }> = [
  { format: 'xmp', label: 'Premiere (XMP)', hint: 'Premiere / AE 가 타임라인 마커로 인식 (메모 텍스트 = 마커 이름)' },
  { format: 'txt', label: '텍스트 (.txt)', hint: '사람이 읽기 쉬운 텍스트' },
  { format: 'srt', label: '자막 (.srt)', hint: '자막 트랙으로 올려 메모를 영상 위에 표시' },
  { format: 'csv', label: '표 (.csv)', hint: '엑셀 / 스프레드시트' },
];

interface Props {
  onAddNote: () => void;
  onExportNotes: (format: NoteExportFormat) => void;
}

export default function NotesTab({ onAddNote, onExportNotes }: Props) {
  const filename = usePlayerStore((s) => s.filename);
  const media = useCurrentMedia();
  const allNotes = useNotesStore((s) => s.notes);
  const lastAddedId = useNotesStore((s) => s.lastAddedId);
  const update = useNotesStore((s) => s.update);
  const remove = useNotesStore((s) => s.remove);
  const clearVideo = useNotesStore((s) => s.clearVideo);

  const notes = media ? allNotes.filter((n) => matchesMedia(n, media)) : [];

  // Focus the editor of a freshly added note.
  useEffect(() => {
    if (!lastAddedId) return;
    const el = document.getElementById(`note-${lastAddedId}`);
    if (!el) return;
    (el as HTMLTextAreaElement).focus();
    // 한 번만 잡는다. 전체 화면을 나와 이 탭이 다시 그려질 때 Space 가 메모에 적히지 않게 한다.
    useNotesStore.setState({ lastAddedId: null });
  }, [lastAddedId]);

  return (
    <div className="flex h-full flex-col [@media(max-height:600px)]:overflow-y-auto">
      <div className="shrink-0 px-3 pb-2 pt-1">
        <button
          onClick={onAddNote}
          disabled={!filename}
          className="btn btn-primary w-full"
          title="현재 재생 위치에 메모 추가 (N)"
        >
          <Icon name="plus" size={18} />
          현재 위치에 메모 (N)
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3 [@media(max-height:600px)]:flex-none [@media(max-height:600px)]:overflow-visible">
        {notes.length === 0 ? (
          <div className="px-2 py-8 text-center text-sm text-mute">
            아직 메모가 없어요.
            <br />
            영상을 보다가 고칠 곳에서 <b className="text-ink">N</b> 을 누르면
            <br />그 장면에 메모를 남겨요.
          </div>
        ) : (
          notes.map((n) => (
            <div key={n.id} className="rounded-2xl bg-fog p-2">
              <div className="mb-1 flex items-center">
                <button
                  onClick={() => window.offcut.mpv.command('seek', n.time, 'absolute')}
                  className="rounded-lg px-1.5 py-1 text-sm font-bold tabular-nums tracking-normal text-accent-ink hover:underline"
                  title="이 위치로 이동"
                >
                  {formatTime(n.time)}
                  {n.frame != null && <span className="font-medium text-mute"> · {n.frame}프레임</span>}
                </button>
                <button
                  onClick={async () => {
                    const ok =
                      !n.text.trim() ||
                      (await askConfirm({
                        title: '이 메모를 삭제할까요?',
                        body: `${formatTime(n.time)} 위치의 메모가 사라지고 되돌릴 수 없어요.`,
                        confirmLabel: '메모 삭제하기',
                      }));
                    if (ok) remove(n.id);
                  }}
                  aria-label={`${formatTime(n.time)} 메모 삭제`}
                  className="icon-btn ml-auto h-8 w-8 text-mute"
                  title="메모 삭제"
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
              <textarea
                id={`note-${n.id}`}
                value={n.text}
                aria-label={`${formatTime(n.time)} 메모 내용`}
                onChange={(e) => update(n.id, e.target.value)}
                placeholder="고칠 내용을 적어 주세요"
                rows={2}
                className="block w-full resize-y rounded-xl bg-white px-2.5 py-2 text-sm text-ink placeholder:text-mute"
              />
            </div>
          ))
        )}
      </div>

      {notes.length > 0 && (
        <div className="shrink-0 space-y-2 border-t border-rule px-3 py-3">
          <div className="flex items-center justify-between text-sm">
            <span className="font-bold">
              내보내기 <span className="font-medium text-mute">메모 {notes.length}개</span>
            </span>
            <button
              onClick={async () => {
                if (!media) return;
                const ok = await askConfirm({
                  title: `이 영상의 메모 ${notes.length}개를 모두 삭제할까요?`,
                  body: '삭제한 메모는 되돌릴 수 없어요. 필요하면 먼저 텍스트로 내보내 주세요.',
                  confirmLabel: '모두 삭제하기',
                });
                if (ok) clearVideo(media);
              }}
              className="btn btn-text -mr-1 h-8 text-sm"
            >
              전체 지우기
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {EXPORTS.map(({ format, label, hint }) => (
              <button key={format} onClick={() => onExportNotes(format)} className="btn h-9 px-2 text-sm" title={hint}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
