import { create } from 'zustand';
import { loadRecords, recordActions, sortRecords, storable, uid, type MediaRecord, type RecordActions } from './mediaRecords';
import { useSettingsStore } from './settingsStore';
import { saveJson } from './storageStore';

export interface Note extends MediaRecord {
  frame: number | null;
  text: string;
}

const KEY = 'offcut.player.notes';

interface NotesState extends RecordActions {
  notes: Note[];
  /** Id of the most recently added note, so the UI can focus its editor once (cleared after). */
  lastAddedId: string | null;
  add: (n: Omit<Note, 'id' | 'createdAt' | 'secret'>) => string;
  update: (id: string, text: string) => void;
}

export const useNotesStore = create<NotesState>((set, get) => {
  const apply = (notes: Note[]) => {
    set({ notes });
    saveJson(KEY, '메모', storable(notes), () => storable(get().notes));
  };
  return {
    notes: loadRecords<Note>(KEY, 'text'),
    lastAddedId: null,
    ...recordActions(() => get().notes, (next) => apply(sortRecords(next))),
    add: (n) => {
      const id = uid();
      const secret = useSettingsStore.getState().secret ? { secret: true as const } : {};
      apply(sortRecords([...get().notes, { ...n, ...secret, id, createdAt: Date.now() }]));
      set({ lastAddedId: id });
      return id;
    },
    update: (id, text) => apply(get().notes.map((note) => (note.id === id ? { ...note, text } : note))),
  };
});
