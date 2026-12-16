import { create } from 'zustand';

const KEY = 'offcut.player.playlist';
const MAX_PLAYLIST_ITEMS = 5000;

interface StoredPlaylist {
  folder: string | null;
  files: string[];
}

function load(): StoredPlaylist {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { folder: null, files: [] };
    const data = JSON.parse(raw);
    if (!data || typeof data.folder !== 'string' || !Array.isArray(data.files)) {
      return { folder: null, files: [] };
    }
    const files = data.files.filter((f: unknown) => typeof f === 'string').slice(0, MAX_PLAYLIST_ITEMS);
    return files.length ? { folder: data.folder, files } : { folder: null, files: [] };
  } catch {
    return { folder: null, files: [] };
  }
}

function persist(folder: string | null, files: string[]) {
  try {
    if (!folder || files.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ folder, files }));
  } catch (error) {
    void error;
  }
}

interface PlaylistState {
  /** Absolute path of the opened folder, or null when no folder is loaded. */
  folder: string | null;
  /** Absolute paths of the playable video files in the folder, sorted. */
  files: string[];
  setPlaylist: (folder: string, files: string[]) => void;
  clear: () => void;
}

const initial = load();

export const usePlaylistStore = create<PlaylistState>((set) => ({
  folder: initial.folder,
  files: initial.files,
  setPlaylist: (folder, files) => {
    const next = files.slice(0, MAX_PLAYLIST_ITEMS);
    persist(folder, next);
    set({ folder, files: next });
  },
  clear: () => {
    persist(null, []);
    set({ folder: null, files: [] });
  },
}));
