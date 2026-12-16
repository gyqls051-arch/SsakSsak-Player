import { create } from 'zustand';
import { mediaKeyOf } from '../utils/mediaIdentity';

export interface Capture {
  id: string;
  /** Absolute path of the video this frame was captured from (scoping). */
  videoPath: string;
  videoId: string | null;
  path: string;
  time: number;
  frame: number | null;
  createdAt: number;
}

const KEY = 'offcut.player.captures';

function load(): Capture[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr
          .filter((c) => c && typeof c.path === 'string' && typeof c.videoPath === 'string')
          .map((c) => ({ ...c, videoId: typeof c.videoId === 'string' ? c.videoId : null }))
      : [];
  } catch {
    return [];
  }
}

function persist(caps: Capture[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(caps));
  } catch {
    /* storage unavailable — keep in-memory only */
  }
}

interface CaptureState {
  captures: Capture[];
  add: (c: Omit<Capture, 'id' | 'createdAt'>) => void;
  remove: (id: string) => void;
  /** Clear all captures belonging to one video. */
  clearVideo: (mediaKey: string) => void;
  claimLegacyVideo: (videoPath: string, videoId: string) => number;
  relinkVideo: (videoPath: string, fromVideoId: string, toVideoId: string) => number;
}

function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function sortCaptures(captures: Capture[]): Capture[] {
  return [...captures].sort((a, b) => {
    const ka = mediaKeyOf(a);
    const kb = mediaKeyOf(b);
    if (ka !== kb) return ka.localeCompare(kb);
    return a.time - b.time;
  });
}

export const useCaptureStore = create<CaptureState>((set, get) => ({
  captures: load(),
  add: (c) =>
    set((s) => {
      const next = sortCaptures([...s.captures, { ...c, id: uid(), createdAt: Date.now() }]);
      persist(next);
      return { captures: next };
    }),
  remove: (id) =>
    set((s) => {
      const next = s.captures.filter((c) => c.id !== id);
      persist(next);
      return { captures: next };
    }),
  clearVideo: (mediaKey) =>
    set((s) => {
      const next = s.captures.filter((c) => mediaKeyOf(c) !== mediaKey);
      persist(next);
      return { captures: next };
    }),
  claimLegacyVideo: (videoPath, videoId) => {
    const count = get().captures.filter(
      (c) => c.videoPath === videoPath && c.videoId == null,
    ).length;
    if (!count) return 0;
    set((s) => {
      const next = sortCaptures(
        s.captures.map((c) =>
          c.videoPath === videoPath && c.videoId == null ? { ...c, videoId } : c,
        ),
      );
      persist(next);
      return { captures: next };
    });
    return count;
  },
  relinkVideo: (videoPath, fromVideoId, toVideoId) => {
    const count = get().captures.filter((c) => c.videoId === fromVideoId).length;
    if (!count) return 0;
    set((s) => {
      const next = sortCaptures(
        s.captures.map((c) =>
          c.videoId === fromVideoId ? { ...c, videoPath, videoId: toVideoId } : c,
        ),
      );
      persist(next);
      return { captures: next };
    });
    return count;
  },
}));
