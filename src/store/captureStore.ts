import { create } from 'zustand';
import { loadRecords, recordActions, sortRecords, storable, uid, type MediaRecord, type RecordActions } from './mediaRecords';
import { useSettingsStore } from './settingsStore';
import { saveJson } from './storageStore';

export interface Capture extends MediaRecord {
  /** 저장된 캡처 이미지의 경로. */
  path: string;
  frame: number | null;
}

const KEY = 'offcut.player.captures';

interface CaptureState extends RecordActions {
  captures: Capture[];
  add: (c: Omit<Capture, 'id' | 'createdAt' | 'secret'>) => void;
}

export const useCaptureStore = create<CaptureState>((set, get) => {
  const apply = (captures: Capture[]) => {
    set({ captures });
    saveJson(KEY, '캡처 목록', storable(captures), () => storable(get().captures));
  };
  return {
    captures: loadRecords<Capture>(KEY, 'path'),
    ...recordActions(() => get().captures, (next) => apply(sortRecords(next))),
    add: (c) => {
      const secret = useSettingsStore.getState().secret ? { secret: true as const } : {};
      apply(sortRecords([...get().captures, { ...c, ...secret, id: uid(), createdAt: Date.now() }]));
    },
  };
});
