import { create } from 'zustand';
import { normPath } from '../utils/mediaIdentity';
import { useSettingsStore } from './settingsStore';
import { saveJson } from './storageStore';

const KEY = 'offcut.player.playlist';
const NAME_ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

interface Playlist {
  /** Absolute path of the opened folder, or null when no folder is loaded. */
  folder: string | null;
  /** 목록에 있는 영상의 절대 경로. 지금 찾을 수 없는 것도 남아 있다. */
  files: string[];
  /** 사용자가 목록에서 뺀 파일 이름. 폴더를 다시 읽어도 되살아나지 않게 기억한다. */
  removed: string[];
}

interface PlaylistState extends Playlist {
  /** 지금 찾을 수 없는 파일 (normPath). 다시 연결되면 빠진다. */
  missing: ReadonlySet<string>;
  setPlaylist: (folder: string, files: string[]) => void;
  /** 폴더를 다시 읽은 결과를 반영한다. present 가 null 이면 폴더를 읽을 수 없는 것이다. */
  applyScan: (folder: string, present: string[] | null) => void;
  /** 사용자가 직접 한 항목을 목록에서 뺀다. 파일은 지우지 않는다. */
  removeFile: (file: string) => void;
  /** 사용자가 직접 목록을 지운다. */
  clear: () => void;
  /** 시크릿을 켜면 저장된 목록을 감추고, 끄면 다시 불러온다. */
  reload: () => void;
}

const EMPTY: Playlist = { folder: null, files: [], removed: [] };
const NONE: ReadonlySet<string> = new Set();
const baseOf = (p: string) => p.split(/[\\/]/).pop() ?? p;
const join = (folder: string, name: string) => `${folder.replace(/[\\/]+$/, '')}\\${name}`;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];

function load(): Playlist {
  if (useSettingsStore.getState().secret) return EMPTY;
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!data || typeof data.folder !== 'string') return EMPTY;
    // names: 폴더 안 이름만 저장해 긴 목록도 저장 한도에 들어가게 한다. files: 예전 형식(전체 경로).
    const files = Array.isArray(data.names)
      ? strings(data.names).map((name) => join(data.folder, name))
      : strings(data.files);
    return files.length ? { folder: data.folder, files, removed: strings(data.removed) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

function toStored({ folder, files, removed }: Playlist) {
  if (!folder || files.length === 0) return null;
  return { folder, names: files.map(baseOf), ...(removed.length ? { removed } : {}) };
}

export const usePlaylistStore = create<PlaylistState>((set, get) => {
  const apply = (next: Playlist, missing: ReadonlySet<string>) => {
    set({ ...next, missing });
    // 시크릿 모드에서는 저장된 목록을 바꾸지도 지우지도 않는다.
    if (useSettingsStore.getState().secret) return;
    saveJson(KEY, '폴더 목록', toStored(next), () => toStored(get()));
  };
  return {
    ...load(),
    missing: NONE,
    setPlaylist: (folder, files) => apply({ folder, files, removed: [] }, NONE),
    applyScan: (folder, present) => {
      const state = get();
      if (state.folder !== folder) return;
      const here = new Set((present ?? []).map(normPath));
      const known = new Set(state.files.map(normPath));
      const removed = new Set(state.removed.map((name) => name.toLowerCase()));
      const added = (present ?? []).filter((f) => !known.has(normPath(f)) && !removed.has(baseOf(f).toLowerCase()));
      const files = added.length ? [...state.files, ...added].sort(NAME_ORDER.compare) : state.files;
      const missing = new Set(files.map(normPath).filter((f) => !here.has(f)));
      if (added.length) apply({ folder, files, removed: state.removed }, missing);
      else if (missing.size !== state.missing.size || [...missing].some((f) => !state.missing.has(f))) set({ missing });
    },
    removeFile: (file) => {
      const { folder, files, removed, missing } = get();
      const next = files.filter((f) => f !== file);
      if (next.length === files.length) return;
      const left = new Set(missing);
      left.delete(normPath(file));
      if (next.length === 0) apply(EMPTY, NONE);
      else apply({ folder, files: next, removed: [...removed, baseOf(file)] }, left);
    },
    clear: () => apply(EMPTY, NONE),
    reload: () => set({ ...load(), missing: NONE }),
  };
});

/** file 다음(+1) 또는 이전(-1)에 있는, 지금 재생할 수 있는 항목. 없으면 null. */
export function neighborOf(
  { files, missing }: Pick<PlaylistState, 'files' | 'missing'>,
  file: string | null,
  step: 1 | -1,
): string | null {
  if (!file) return null;
  const current = normPath(file);
  const index = files.findIndex((f) => normPath(f) === current);
  if (index < 0) return null;
  for (let i = index + step; i >= 0 && i < files.length; i += step) {
    if (!missing.has(normPath(files[i]))) return files[i];
  }
  return null;
}
