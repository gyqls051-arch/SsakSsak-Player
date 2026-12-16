import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { currentMedia } from '../utils/mediaIdentity';

export interface Chapter {
  title: string;
  time: number;
}

interface PlayerState extends MpvStatus {
  ffprobe: FfprobeInfo | null;
  /** 정보 읽기에 실패하면 true (정보 탭이 무한 로딩에 머물지 않게). */
  ffprobeFailed: boolean;
  /** 현재 파일의 챕터 목록 (없으면 빈 배열). */
  chapters: Chapter[];

  // A-B loop / clip range
  inPoint: number | null;
  outPoint: number | null;
  loopAB: boolean;

  setStatus: (status: MpvStatus) => void;
  setFfprobe: (info: FfprobeInfo | null, failed?: boolean) => void;
  setChapters: (c: Chapter[]) => void;

  setInPoint: (t: number | null) => void;
  setOutPoint: (t: number | null) => void;
  setLoopAB: (v: boolean) => void;
  clearAB: () => void;
}

const selectMedia = (s: PlayerState) => currentMedia(s);
/** 지금 열린 영상. 값이 같으면 같은 객체처럼 다뤄 다시 그리지 않는다. */
export const useCurrentMedia = () => usePlayerStore(useShallow(selectMedia));

export const usePlayerStore = create<PlayerState>((set) => ({
  loadId: 0,
  filename: null,
  videoId: null,
  videoStamp: null,
  duration: 0,
  position: 0,
  paused: true,
  speed: 1,
  volume: 100,
  muted: false,
  eofReached: false,
  loading: false,
  error: null,
  ffprobe: null,
  ffprobeFailed: false,
  chapters: [],
  inPoint: null,
  outPoint: null,
  loopAB: false,
  setStatus: (status) =>
    set((state) => {
      if (status.loadId < state.loadId) return {};
      return status;
    }),
  setFfprobe: (info, failed = false) => set({ ffprobe: info, ffprobeFailed: failed }),
  setChapters: (c) => set({ chapters: c }),
  setInPoint: (t) => set({ inPoint: t }),
  setOutPoint: (t) => set({ outPoint: t }),
  setLoopAB: (v) => set({ loopAB: v }),
  clearAB: () => set({ inPoint: null, outPoint: null, loopAB: false }),
}));
