import { create } from 'zustand';
import subtitleEncodingOptions from '../../electron/subtitle-encodings.json';

const SECRET_KEY = 'offcut.player.secret';
const CAPFMT_KEY = 'offcut.player.captureFormat';
const PLAYMODE_KEY = 'offcut.player.playMode';
const VOLUME_KEY = 'offcut.player.volume';
const SPEED_KEY = 'offcut.player.speed';
const MUTED_KEY = 'offcut.player.muted';
const SUBTITLE_ENCODING_KEY = 'offcut.player.subtitleEncoding';

export type CaptureFormat = 'png' | 'jpg';

/** 자막 글자 인코딩. 자동 감지가 틀리면 직접 고른다. 목록은 electron/subtitle-encodings.json 한 곳에 둔다. */
export type SubtitleEncoding = 'auto' | 'utf-8' | 'cp949';
export const SUBTITLE_ENCODINGS = subtitleEncodingOptions.map((o) => o.id as SubtitleEncoding);
export const SUBTITLE_ENCODING_LABEL = Object.fromEntries(
  subtitleEncodingOptions.map((o) => [o.id, o.label]),
) as Record<SubtitleEncoding, string>;
/** mpv --sub-codepage 값. 직접 고른 인코딩은 + 로 강제한다. */
export const SUBTITLE_CODEPAGE = Object.fromEntries(
  subtitleEncodingOptions.map((o) => [o.id, o.codepage]),
) as Record<SubtitleEncoding, string>;

/** 재생 종료 시 동작: 정지 / 다음 파일 / 전체 반복 / 한 파일 반복 */
export type PlayMode = 'none' | 'next' | 'loop-all' | 'loop-one';
export const PLAY_MODES: PlayMode[] = ['none', 'next', 'loop-all', 'loop-one'];
export const PLAYMODE_LABEL: Record<PlayMode, string> = {
  none: '재생 후 정지',
  next: '다음 파일 자동 재생',
  'loop-all': '전체 반복',
  'loop-one': '한 파일 반복',
};

function loadSecret(): boolean {
  try {
    return localStorage.getItem(SECRET_KEY) === '1';
  } catch {
    return false;
  }
}

function loadCaptureFormat(): CaptureFormat {
  try {
    return localStorage.getItem(CAPFMT_KEY) === 'jpg' ? 'jpg' : 'png';
  } catch {
    return 'png';
  }
}

function loadPlayMode(): PlayMode {
  try {
    const v = localStorage.getItem(PLAYMODE_KEY) as PlayMode | null;
    return v && PLAY_MODES.includes(v) ? v : 'next';
  } catch {
    return 'next';
  }
}

function loadSubtitleEncoding(): SubtitleEncoding {
  try {
    const v = localStorage.getItem(SUBTITLE_ENCODING_KEY) as SubtitleEncoding | null;
    return v && SUBTITLE_ENCODINGS.includes(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

function loadNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value)) return fallback;
    return Math.max(min, Math.min(max, value));
  } catch {
    return fallback;
  }
}

function loadBoolean(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function persist(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable — keep in-memory only */
  }
}

interface SettingsState {
  /** Secret (incognito) mode: when on, opened files are NOT recorded to the
   *  recent list and the recent menu is hidden. */
  secret: boolean;
  toggleSecret: () => void;
  /** Format used when saving frame captures to disk. */
  captureFormat: CaptureFormat;
  setCaptureFormat: (f: CaptureFormat) => void;
  /** 재생 종료 시 동작 (4단 순환 토글). */
  playMode: PlayMode;
  setPlayMode: (m: PlayMode) => void;
  cyclePlayMode: () => void;
  /** 다음에 여는 영상에도 적용할 재생 설정. */
  volume: number;
  speed: number;
  muted: boolean;
  setVolume: (v: number) => void;
  setSpeed: (v: number) => void;
  setMuted: (v: boolean) => void;
  subtitleEncoding: SubtitleEncoding;
  setSubtitleEncoding: (e: SubtitleEncoding) => void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  secret: loadSecret(),
  toggleSecret: () =>
    set((s) => {
      const next = !s.secret;
      persist(SECRET_KEY, next ? '1' : '0');
      return { secret: next };
    }),
  captureFormat: loadCaptureFormat(),
  setCaptureFormat: (f) =>
    set(() => {
      persist(CAPFMT_KEY, f);
      return { captureFormat: f };
    }),
  playMode: loadPlayMode(),
  setPlayMode: (m) =>
    set(() => {
      persist(PLAYMODE_KEY, m);
      return { playMode: m };
    }),
  cyclePlayMode: () =>
    set((s) => {
      const next = PLAY_MODES[(PLAY_MODES.indexOf(s.playMode) + 1) % PLAY_MODES.length];
      persist(PLAYMODE_KEY, next);
      return { playMode: next };
    }),
  volume: loadNumber(VOLUME_KEY, 100, 0, 150),
  speed: loadNumber(SPEED_KEY, 1, 0.25, 4),
  muted: loadBoolean(MUTED_KEY),
  setVolume: (v) =>
    set(() => {
      const next = Math.max(0, Math.min(150, Number.isFinite(v) ? v : 100));
      persist(VOLUME_KEY, String(next));
      return { volume: next };
    }),
  setSpeed: (v) =>
    set(() => {
      const next = Math.max(0.25, Math.min(4, Number.isFinite(v) ? v : 1));
      persist(SPEED_KEY, String(next));
      return { speed: next };
    }),
  setMuted: (v) =>
    set(() => {
      persist(MUTED_KEY, v ? '1' : '0');
      return { muted: !!v };
    }),
  subtitleEncoding: loadSubtitleEncoding(),
  setSubtitleEncoding: (e) =>
    set(() => {
      const next = SUBTITLE_ENCODINGS.includes(e) ? e : 'auto';
      persist(SUBTITLE_ENCODING_KEY, next);
      return { subtitleEncoding: next };
    }),
}));
