import { create } from 'zustand';
import { mediaKeyOf } from '../utils/mediaIdentity';

export interface Note {
  id: string;
  /** Absolute path of the video this note is anchored to. */
  videoPath: string;
  videoId: string | null;
  time: number;
  frame: number | null;
  text: string;
  createdAt: number;
}

const KEY = 'offcut.player.notes';

function load(): Note[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr
          .filter((n) => n && typeof n.videoPath === 'string' && typeof n.text === 'string')
          .map((n) => ({ ...n, videoId: typeof n.videoId === 'string' ? n.videoId : null }))
      : [];
  } catch {
    return [];
  }
}

function persist(notes: Note[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(notes));
  } catch {
    /* storage unavailable — keep in-memory only */
  }
}

function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => {
    const ka = mediaKeyOf(a);
    const kb = mediaKeyOf(b);
    if (ka !== kb) return ka.localeCompare(kb);
    return a.time - b.time;
  });
}

interface NotesState {
  notes: Note[];
  /** Id of the most recently added note, so the UI can focus its editor. */
  lastAddedId: string | null;
  add: (n: Omit<Note, 'id' | 'createdAt'>) => string;
  update: (id: string, text: string) => void;
  remove: (id: string) => void;
  clearVideo: (mediaKey: string) => void;
  claimLegacyVideo: (videoPath: string, videoId: string) => number;
  relinkVideo: (videoPath: string, fromVideoId: string, toVideoId: string) => number;
}

export const useNotesStore = create<NotesState>((set, get) => ({
  notes: load(),
  lastAddedId: null,
  add: (n) => {
    const id = uid();
    set((s) => {
      const next = sortNotes([...s.notes, { ...n, id, createdAt: Date.now() }]);
      persist(next);
      return { notes: next, lastAddedId: id };
    });
    return id;
  },
  update: (id, text) =>
    set((s) => {
      const next = s.notes.map((nt) => (nt.id === id ? { ...nt, text } : nt));
      persist(next);
      return { notes: next };
    }),
  remove: (id) =>
    set((s) => {
      const next = s.notes.filter((nt) => nt.id !== id);
      persist(next);
      return { notes: next };
    }),
  clearVideo: (mediaKey) =>
    set((s) => {
      const next = s.notes.filter((nt) => mediaKeyOf(nt) !== mediaKey);
      persist(next);
      return { notes: next };
    }),
  claimLegacyVideo: (videoPath, videoId) => {
    const count = get().notes.filter(
      (nt) => nt.videoPath === videoPath && nt.videoId == null,
    ).length;
    if (!count) return 0;
    set((s) => {
      const next = sortNotes(
        s.notes.map((nt) =>
          nt.videoPath === videoPath && nt.videoId == null ? { ...nt, videoId } : nt,
        ),
      );
      persist(next);
      return { notes: next };
    });
    return count;
  },
  relinkVideo: (videoPath, fromVideoId, toVideoId) => {
    const count = get().notes.filter((nt) => nt.videoId === fromVideoId).length;
    if (!count) return 0;
    set((s) => {
      const next = sortNotes(
        s.notes.map((nt) =>
          nt.videoId === fromVideoId ? { ...nt, videoPath, videoId: toVideoId } : nt,
        ),
      );
      persist(next);
      return { notes: next };
    });
    return count;
  },
}));
