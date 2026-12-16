import { useCaptureStore } from '../store/captureStore';
import type { MediaRecord } from '../store/mediaRecords';
import { useNotesStore } from '../store/notesStore';
import { isSameRef, matchesMedia, refOf, samePath, type MediaRef } from './mediaIdentity';

export interface RelinkQuestion {
  kind: 'replaced' | 'moved';
  count: number;
  /** 이전 기록이 남아 있는 경로. */
  from: string;
}

interface Options {
  media: MediaRef;
  compare: (previous: MediaRef) => Promise<'same' | 'different' | 'missing' | 'unknown'>;
  ask: (question: RelinkQuestion) => Promise<boolean>;
  /** 아직 이 영상을 보고 있는지. 아니면 아무것도 옮기지 않는다. */
  isCurrent: () => boolean;
}

interface Group {
  ref: MediaRef;
  count: number;
}

// 이번 실행에서 '연결하지 않기'를 골랐거나 다른 영상으로 확인된 조합. 같은 것을 또 묻지 않는다.
const settled = new Set<string>();
const pairKey = (from: MediaRef, to: MediaRef) =>
  [from.path, from.videoId, from.stamp, to.path, to.videoId, to.stamp].join('|');

function groupsFor(media: MediaRef): Group[] {
  const groups: Group[] = [];
  const records: MediaRecord[] = [...useCaptureStore.getState().captures, ...useNotesStore.getState().notes];
  for (const record of records) {
    const ref = refOf(record);
    if (matchesMedia(record, media)) continue;
    if (!samePath(ref.path, media.path) && ref.videoId !== media.videoId) continue;
    if (settled.has(pairKey(ref, media))) continue;
    const group = groups.find((g) => isSameRef(g.ref, ref));
    if (group) group.count += 1;
    else groups.push({ ref, count: 1 });
  }
  return groups;
}

function move(group: Group, to: MediaRef) {
  useCaptureStore.getState().relink(group.ref, to);
  useNotesStore.getState().relink(group.ref, to);
}

const total = (groups: Group[]) => groups.reduce((sum, g) => sum + g.count, 0);

/**
 * 지금 영상의 것일 수 있는 예전 기록을 찾아 연결한다.
 *  - 다른 경로에 있고 후보 식별값이 같은 기록: 내용을 끝까지 비교해 같을 때만 바로 옮긴다.
 *    이전 파일이 없거나 시간 안에 확인하지 못하면 사용자에게 묻는다.
 *  - 같은 경로인데 파일이 바뀐 기록: 항상 사용자에게 묻는다.
 */
export async function reconcileRecords({ media, compare, ask, isCurrent }: Options): Promise<void> {
  if (!media.videoId) return;
  const askAbout = async (kind: RelinkQuestion['kind'], groups: Group[]) => {
    if (groups.length === 0 || !isCurrent()) return;
    const ok = await ask({ kind, count: total(groups), from: groups[0].ref.path });
    if (!isCurrent()) return;
    for (const group of groups) {
      if (ok) move(group, media);
      else settled.add(pairKey(group.ref, media));
    }
  };

  const groups = groupsFor(media);
  await askAbout('replaced', groups.filter((g) => samePath(g.ref.path, media.path)));
  for (const group of groups.filter((g) => !samePath(g.ref.path, media.path))) {
    if (!isCurrent()) return;
    const result = await compare(group.ref).catch(() => 'unknown' as const);
    if (!isCurrent()) return;
    if (result === 'same') move(group, media);
    else if (result === 'different') settled.add(pairKey(group.ref, media));
    else await askAbout('moved', [group]);
  }
}
