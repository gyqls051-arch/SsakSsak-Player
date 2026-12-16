import { isSameRef, matchesMedia, normPath, readTag, refOf, samePath, type MediaRef, type MediaTagged } from '../utils/mediaIdentity';

/** 메모와 캡처가 함께 쓰는 규칙: 어느 영상의 기록인지, 무엇을 저장하는지. */
export interface MediaRecord extends MediaTagged {
  id: string;
  time: number;
  createdAt: number;
  /** 시크릿 모드에서 만든 기록. 앱을 끄면 사라지고, 나중에 시크릿을 꺼도 저장하지 않는다. */
  secret?: true;
}

export interface RecordActions {
  remove: (id: string) => void;
  clearVideo: (media: MediaRef) => void;
  /** 식별값을 읽기 전에 이번 재생에서 만든 기록에 식별값을 붙인다. */
  identify: (media: MediaRef, openedAt: number) => void;
  /** from 의 기록을 to 로 옮긴다. 내용을 확인했거나 사용자가 허락한 뒤에만 부른다. */
  relink: (from: MediaRef, to: MediaRef) => void;
}

export function loadRecords<T extends MediaRecord>(key: string, textField: keyof T): T[] {
  try {
    const arr = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((r) => r && typeof r.videoPath === 'string' && typeof r[textField] === 'string')
      .map((r) => ({ ...r, ...readTag(r) }));
  } catch {
    return [];
  }
}

export function storable<T extends MediaRecord>(records: T[]): T[] {
  return records.filter((r) => !r.secret);
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function sortRecords<T extends MediaRecord>(records: T[]): T[] {
  const key = (r: T) => `${normPath(r.videoPath)}|${r.videoId ?? ''}`;
  return [...records].sort((a, b) => key(a).localeCompare(key(b)) || a.time - b.time);
}

const tagged = <T extends MediaRecord>(record: T, media: MediaRef): T => ({
  ...record,
  videoPath: media.path,
  videoId: media.videoId,
  stamp: media.stamp,
});

/** 바뀐 것이 있을 때만 apply(다음 목록)를 부른다. */
export function recordActions<T extends MediaRecord>(read: () => T[], apply: (next: T[]) => void): RecordActions {
  const change = (next: T[]) => {
    const before = read();
    if (next.length !== before.length || next.some((r, i) => r !== before[i])) apply(next);
  };
  return {
    remove: (id) => change(read().filter((r) => r.id !== id)),
    clearVideo: (media) => change(read().filter((r) => !matchesMedia(r, media))),
    identify: (media, openedAt) =>
      change(
        read().map((r) =>
          r.videoId === null && r.createdAt >= openedAt && samePath(r.videoPath, media.path) ? tagged(r, media) : r,
        ),
      ),
    relink: (from, to) => change(read().map((r) => (isSameRef(refOf(r), from) ? tagged(r, to) : r))),
  };
}
