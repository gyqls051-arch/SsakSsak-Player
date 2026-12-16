import { create } from 'zustand';

interface FailedSave {
  /** 화면에 보일 이름. 예: "메모" */
  label: string;
  retry: () => boolean;
}

interface StorageState {
  /** 화면에는 있지만 저장하지 못한 것들. 저장에 성공하면 사라진다. */
  failed: Record<string, FailedSave>;
}

export const useStorageStore = create<StorageState>(() => ({ failed: {} }));

/**
 * localStorage 에 저장하고 성공했는지 알려 준다. 실패하면 화면의 '저장하지 못했어요' 안내에
 * 올리고, 다시 시도할 때는 그 순간의 최신 내용(current)을 저장한다.
 */
export function saveJson(key: string, label: string, value: unknown, current: () => unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    const retry = () => saveJson(key, label, current(), current);
    useStorageStore.setState((s) => ({ failed: { ...s.failed, [key]: { label, retry } } }));
    return false;
  }
  if (useStorageStore.getState().failed[key]) {
    useStorageStore.setState((s) => {
      const { [key]: _saved, ...rest } = s.failed;
      void _saved;
      return { failed: rest };
    });
  }
  return true;
}

/** 저장하지 못한 것을 모두 다시 저장한다. 전부 성공하면 true. */
export function retryFailedSaves(): boolean {
  return Object.values(useStorageStore.getState().failed)
    .map(({ retry }) => retry())
    .every(Boolean);
}
