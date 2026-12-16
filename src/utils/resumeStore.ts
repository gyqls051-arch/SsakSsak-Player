import { useSettingsStore } from '../store/settingsStore';
import { normPath, type MediaRef } from './mediaIdentity';

const KEY = 'offcut.player.positions';
const MAX_ENTRIES = 200;
const MIN_RESUME_SEC = 30; // 이보다 앞이면 저장/복원 안 함
const TAIL_GUARD_SEC = 60; // 끝에서 60초 이내면 "다 본 것"으로 간주해 기록 삭제

export interface SavedPosition {
  position: number;
  duration: number;
  updatedAt: number;
  /** 어느 파일에서 남긴 위치인지. 예전 버전의 기록에는 없다. */
  videoId?: string | null;
  stamp?: number | null;
}

type PositionMap = Record<string, SavedPosition>;

function load(): PositionMap {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? (obj as PositionMap) : {};
  } catch {
    return {};
  }
}

function persist(map: PositionMap) {
  try {
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    /* storage unavailable — 이어보기 없이 동작 */
  }
}

export function savePosition(media: MediaRef, position: number, duration: number): void {
  if (useSettingsStore.getState().secret) return; // 시크릿 모드에서는 아무 기록도 남기지 않는다
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return;
  const map = load();
  const k = normPath(media.path);
  if (position < MIN_RESUME_SEC || position > duration - TAIL_GUARD_SEC) {
    // 앞부분이거나 끝까지 본 파일은 기록을 남기지 않는다 (있던 기록도 삭제).
    if (map[k]) {
      delete map[k];
      persist(map);
    }
    return;
  }
  map[k] = { position, duration, updatedAt: Date.now(), videoId: media.videoId, stamp: media.stamp };
  // LRU 캡: 오래된 항목부터 제거.
  const keys = Object.keys(map);
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => map[a].updatedAt - map[b].updatedAt)
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((old) => delete map[old]);
  }
  persist(map);
}

/** 이 경로에 남아 있는 위치. 지금 파일의 것인지는 fitsMedia 로 확인한 뒤에 쓴다. */
export function lookupPosition(path: string): SavedPosition | null {
  return load()[normPath(path)] ?? null;
}

/** 저장된 위치가 지금 파일에서 남긴 것인지. 같은 경로에 다른 영상이 놓였으면 false. */
export function fitsMedia(saved: SavedPosition, media: MediaRef, duration: number): boolean {
  if (saved.videoId) return saved.videoId === media.videoId && saved.stamp === media.stamp;
  // 식별값이 없는 예전 기록은 영상 길이로만 확인할 수 있다.
  return Math.abs(saved.duration - duration) < 1;
}

export function removePosition(path: string): void {
  const map = load();
  const k = normPath(path);
  if (map[k]) {
    delete map[k];
    persist(map);
  }
}
