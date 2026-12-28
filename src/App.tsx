import { useCallback, useEffect, useRef, useState } from 'react';
import { usePlayerStore } from './store/playerStore';
import {
  SUBTITLE_CODEPAGE,
  SUBTITLE_ENCODING_LABEL,
  useSettingsStore,
  type SubtitleEncoding,
} from './store/settingsStore';
import { neighborOf, usePlaylistStore } from './store/playlistStore';
import { useNotesStore, type Note } from './store/notesStore';
import type { NoteExportFormat } from './components/NotesTab';
import { useCaptureStore, type Capture } from './store/captureStore';
import appIcon from './assets/brand/icon.svg';
import ControlBar from './components/ControlBar';
import FileName from './components/FileName';
import Icon, { Spinner } from './components/Icon';
import RecentFilesModal from './components/RecentFilesModal';
import SettingsModal from './components/SettingsModal';
import SidePanel from './components/SidePanel';
import TranscodeModal from './components/TranscodeModal';
import HelpModal from './components/HelpModal';
import CapturePreviewModal from './components/CapturePreviewModal';
import StartScreen from './components/StartScreen';
import ExitAdModal from './components/ExitAdModal';
import UpdateModal from './components/UpdateModal';
import DialogHost from './components/DialogHost';
import PromoBanner from './components/PromoBanner';
import SaveWarning from './components/SaveWarning';
import { HORIZONTAL_BANNER } from './data/promos';
import { askConfirm, showFailure, useDialogStore } from './store/dialogStore';
import { useKeyBindings } from './hooks/useKeyBindings';
import { useRecentFiles } from './hooks/useRecentFiles';
import { useAutoHideUI } from './hooks/useAutoHideUI';
import { useVideoEmbed } from './hooks/useVideoEmbed';
import { useABLoopSync } from './hooks/useABLoopSync';
import { useFfprobeOnFile } from './hooks/useFfprobeOnFile';
import { useFullscreenSync } from './hooks/useFullscreenSync';
import { useDragDrop } from './hooks/useDragDrop';
import { usePlaylistSync } from './hooks/usePlaylistSync';
import { evalRate, formatTime, formatTimeForFilename } from './utils/format';
import { openFolderList } from './utils/folderOpen';
import { fitsMedia, savePosition, lookupPosition, removePosition } from './utils/resumeStore';
import { reconcileRecords } from './utils/relink';
import {
  applyPlaybackPrefs,
  setVolume as setPlaybackVolume,
} from './utils/playbackCommands';
import { currentMedia, matchesMedia, normPath, type MediaRef } from './utils/mediaIdentity';

function basename(p: string | null) {
  if (!p) return '';
  return p.split(/[\\/]/).pop() ?? p;
}

function srtTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.floor((s % 1) * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(ss)},${p(ms, 3)}`;
}

// SRT 에서는 빈 줄이 자막 하나의 끝이다. 메모 안의 빈 줄을 그대로 두면 뒤의 내용을 버리는 편집기가 있다.
function srtText(text: string): string {
  return text.split(/\r?\n/).filter((line) => line.trim()).join('\n') || '메모';
}

// Build the export payload for text-based note formats (txt / csv / srt).
function buildNotesContent(format: NoteExportFormat, notes: Note[]): string {
  if (format === 'csv') {
    const rows = ['time_sec,timecode,frame,note'];
    for (const n of notes) {
      const text = (n.text || '').replace(/"/g, '""');
      rows.push(`${n.time.toFixed(3)},${formatTime(n.time)},${n.frame ?? ''},"${text}"`);
    }
    // 엑셀이 한글을 UTF-8 로 읽게 BOM 을 붙인다.
    return `\uFEFF${rows.join('\r\n')}`;
  }
  if (format === 'srt') {
    return notes
      .map(
        (n, i) =>
          `${i + 1}\n${srtTimecode(n.time)} --> ${srtTimecode(n.time + 3)}\n${srtText(n.text)}\n`,
      )
      .join('\n');
  }
  // txt
  return notes
    .map((n) => `[${formatTime(n.time)}${n.frame != null ? ` / ${n.frame}f` : ''}] ${n.text || ''}`)
    .join('\r\n');
}

/** 이 안에 식별값이 나오면 바로 이어보고, 늦으면 사용자가 고르게 한다. */
const RESUME_JUMP_MS = 2500;
/** 폴더를 열 때 앞에서부터 몇 개까지 재생을 시도할지. */
const FOLDER_OPEN_TRIES = 3;

type Notice = {
  kind: 'info' | 'success';
  text: string;
  action?: { label: string; onClick: () => void };
};

export default function App() {
  // ---- Store accessors ----
  const setStatus = usePlayerStore((s) => s.setStatus);
  const filename = usePlayerStore((s) => s.filename);
  const duration = usePlayerStore((s) => s.duration);
  const paused = usePlayerStore((s) => s.paused);
  const inPoint = usePlayerStore((s) => s.inPoint);
  const outPoint = usePlayerStore((s) => s.outPoint);
  const loopAB = usePlayerStore((s) => s.loopAB);
  const setInPoint = usePlayerStore((s) => s.setInPoint);
  const setOutPoint = usePlayerStore((s) => s.setOutPoint);
  const setLoopAB = usePlayerStore((s) => s.setLoopAB);
  const clearAB = usePlayerStore((s) => s.clearAB);

  const addCapture = useCaptureStore((s) => s.add);
  const { add: addRecent, files: recentFiles } = useRecentFiles();
  const secret = useSettingsStore((s) => s.secret);
  const toggleSecret = useSettingsStore((s) => s.toggleSecret);

  // ---- Local state ----
  const [notice, setNotice] = useState<Notice | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [transcodeOpen, setTranscodeOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const closeRecent = useCallback(() => setRecentOpen(false), []);
  const playlist = usePlaylistStore();
  const [previewCapture, setPreviewCapture] = useState<Capture | null>(null);
  const [updateOpen, setUpdateOpen] = useState(false);
  const updateOpenRef = useRef(updateOpen);
  updateOpenRef.current = updateOpen;
  const [updateInitialCheck, setUpdateInitialCheck] = useState<UpdateCheckResult | null>(null);
  const [updateDoneVersion, setUpdateDoneVersion] = useState<string | null>(null);
  /** switched: 종료를 누른 사이 작업이 시작돼 같은 자리에서 다시 묻는 경우. */
  const [exitPrompt, setExitPrompt] = useState<(ExitPrompt & { switched: boolean }) | null>(null);
  const dialogOpen = useDialogStore((s) => s.confirm !== null || s.failures.length > 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [capturePulse, setCapturePulse] = useState(0);
  const [copyPulse, setCopyPulse] = useState(0);
  const [pinned, setPinned] = useState(false);

  // Transient notice that auto-dismisses (used for capture/copy confirmations).
  const noticeTimer = useRef<number | null>(null);
  const showTransient = useCallback((n: Notice, ms = 1500) => {
    setNotice(n);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), ms);
  }, []);

  // 완료 안내: 저장된 파일이 있는 폴더를 바로 열 수 있게 한다.
  const showSaved = useCallback(({ path, renamed, backup }: SavedFile, extra = '') => {
    if (backup) {
      // 새 결과는 저장됐지만 교체하려던 이전 파일이 다른 이름으로 남았다. 놓치면 안 되므로 창으로 알린다.
      showFailure(
        '저장은 했지만 이전 파일의 이름이 바뀌었어요',
        `새 파일: ${path}\n이 파일에 그대로 있습니다: ${backup}`,
      );
    }
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice({
      kind: 'success',
      text: renamed
        ? `그사이 같은 이름의 파일이 생겨서 다른 이름으로 저장했어요: ${path.split(/[\\/]/).pop()}`
        : `저장했어요: ${path.split(/[\\/]/).pop()}${extra}`,
      action: {
        label: '폴더 열기',
        onClick: () => {
          window.offcut.capture
            .reveal(path)
            .catch((e) => showFailure('폴더를 열지 못했어요', e));
        },
      },
    });
  }, []);

  // ---- mpv status subscription ----
  useEffect(() => window.offcut.mpv.onStatus(setStatus), [setStatus]);

  // 시작할 때 지난 업데이트의 결과: 끝냈으면 알려 주고, 못 끝냈으면 다시 설치하기를 바로 보인다.
  useEffect(
    () =>
      window.offcut.updates.onOutcome((outcome) => {
        setUpdateDoneVersion(outcome.kind === 'done' ? outcome.version : null);
        setUpdateInitialCheck(null);
        setUpdateOpen(true);
      }),
    [],
  );

  const openUpdatesManually = useCallback(() => {
    setUpdateDoneVersion(null);
    setUpdateInitialCheck(null);
    setUpdateOpen(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const response = await window.offcut.updates.autoCheck();
          if (cancelled || !response.show || !response.result) return;
          // 이미 업데이트 창을 열어 보고 있으면 화면을 바꾸지 않는다. 필수 안내만 예외다.
          const urgent = ['killswitch', 'force_update'].includes(response.result.kind) || response.result.required;
          if (updateOpenRef.current && !urgent) return;
          setUpdateInitialCheck({
            result: response.result,
            show: response.show,
            prefs: response.prefs,
          });
          setUpdateOpen(true);
        } catch (error) {
          void error;
        }
      })();
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const rescanPlaylist = usePlaylistSync();

  // ---- Exit popup (self-promo) before the window closes ----
  useEffect(
    () =>
      window.offcut.app.onExitAd((info) => {
        // 종료 직전 이어보기 위치를 한 번 더 저장 (5초 주기 저장의 공백 보완).
        const s = usePlayerStore.getState();
        const media = currentMedia(s);
        if (media) savePosition(media, s.position, s.duration);
        setExitPrompt((prev) => ({ ...info, switched: prev !== null }));
      }),
    [],
  );

  // ---- 이어보기: 재생 위치 자동 저장 (5초 주기 + 파일 전환 시) ----
  // 시크릿 모드에서 본 파일은 여기에도 남기지 않는다 (나중에 시크릿을 꺼도 저장되지 않게).
  const lastPosRef = useRef<{ media: MediaRef; pos: number; dur: number } | null>(null);
  const checkpointPosition = useCallback(async () => {
    const s = usePlayerStore.getState();
    const media = currentMedia(s);
    if (!media || useSettingsStore.getState().secret) {
      lastPosRef.current = null;
      return;
    }
    let position = s.position;
    try {
      const fresh = await window.offcut.mpv.getProperty('time-pos');
      if (typeof fresh === 'number' && Number.isFinite(fresh)) position = fresh;
    } catch { /* 조회 실패 시 마지막 렌더 위치 사용 */ }
    lastPosRef.current = { media, pos: position, dur: s.duration };
    savePosition(media, position, s.duration);
  }, []);
  useEffect(() => {
    const tick = () => {
      const s = usePlayerStore.getState();
      const media = currentMedia(s);
      if (useSettingsStore.getState().secret) {
        lastPosRef.current = null;
        return;
      }
      // 파일이 바뀌었으면 이전 파일의 마지막 위치를 먼저 기록.
      const prev = lastPosRef.current;
      if (prev && prev.media.path !== media?.path) savePosition(prev.media, prev.pos, prev.dur);
      lastPosRef.current = media && { media, pos: s.position, dur: s.duration };
      if (media && !s.paused) savePosition(media, s.position, s.duration);
    };
    const id = window.setInterval(tick, 5000);
    window.addEventListener('beforeunload', tick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('beforeunload', tick);
    };
  }, []);

  // ---- Hooks (effects) ----
  const isFullscreen = useFullscreenSync();
  const uiVisible = useAutoHideUI(filename, paused);
  const hideUI = filename && !uiVisible;
  useABLoopSync(filename, loopAB, inPoint, outPoint);
  useFfprobeOnFile(filename);

  const overlayOpen =
    transcodeOpen ||
    helpOpen ||
    settingsOpen ||
    recentOpen ||
    updateOpen ||
    previewCapture !== null ||
    exitPrompt !== null ||
    dialogOpen;
  // 변환 창이 영상을 가리는 동안 소리만 계속 나지 않게 멈춘다.
  useEffect(() => {
    if (transcodeOpen && usePlayerStore.getState().filename) void window.offcut.mpv.command('pause');
  }, [transcodeOpen]);

  const overlayOpenRef = useRef(overlayOpen);
  overlayOpenRef.current = overlayOpen;

  // 재생 엔진이 도중에 꺼지면 시작 화면으로 돌아가므로 이유를 알려 준다.
  // (파일 열기 실패는 performOpen 이 다시 시도 버튼과 함께 안내한다.)
  const engineError = usePlayerStore((s) => s.error);
  const lastFileRef = useRef<string | null>(null);
  if (filename) lastFileRef.current = filename;

  // 큰 파일 · 느린 드라이브에서 여는 동안 아무 반응이 없어 보이지 않게 한다.
  const loading = usePlayerStore((s) => s.loading);
  const [slowLoading, setSlowLoading] = useState(false);
  useEffect(() => {
    if (!loading) {
      setSlowLoading(false);
      return;
    }
    const id = window.setTimeout(() => setSlowLoading(true), 300);
    return () => window.clearTimeout(id);
  }, [loading]);

  // 전체 화면에서는 영상이 맨 위까지 차지해 알림이 mpv 창 뒤로 숨는다. 알림이 있는 동안만
  // 창 모드의 제목 줄과 같은 52px 을 비워 둔다.
  const noticeShown = notice !== null || busy !== null || slowLoading;
  const noticeRow = isFullscreen && noticeShown;
  const controlbarRef = useRef<HTMLDivElement>(null);
  const [controlbarHeight, setControlbarHeight] = useState(0);
  useEffect(() => {
    const el = controlbarRef.current;
    if (!el) return;
    const update = () => setControlbarHeight(el.getBoundingClientRect().height);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fullscreenChrome = isFullscreen && !hideUI;
  const videoAreaStyle = isFullscreen
    ? {
        top: noticeRow || fullscreenChrome ? 52 : 0,
        bottom: fullscreenChrome ? controlbarHeight : 0,
      }
    : undefined;
  const videoAreaRef = useVideoEmbed(
    filename,
    overlayOpen,
    `${panelOpen}-${isFullscreen}-${noticeRow}-${fullscreenChrome}-${controlbarHeight}`,
  );

  const openRequestRef = useRef(0);

  /**
   * 재생을 시작한 뒤에 할 일: 식별값이 나오면 예전 메모 · 캡처를 확인해 연결하고 이어보기 위치로 옮긴다.
   * 느린 디스크에서는 식별값이 늦게 오므로 재생은 기다리지 않는다.
   */
  const settleMedia = useCallback(
    async (requestId: number, loadId: number, opened: string, openedAt: number) => {
      const saved = useSettingsStore.getState().secret ? null : lookupPosition(opened);
      const isCurrent = () =>
        requestId === openRequestRef.current && usePlayerStore.getState().filename === opened;
      const identity = await window.offcut.mpv.identity(loadId).catch(() => null);
      if (!isCurrent()) return;
      const media: MediaRef = { path: opened, videoId: identity?.videoId ?? null, stamp: identity?.stamp ?? null };

      const resume = () => {
        if (!isCurrent() || !saved) return;
        void window.offcut.mpv.command('seek', saved.position, 'absolute');
      };
      if (saved && fitsMedia(saved, media, usePlayerStore.getState().duration)) {
        const at = formatTime(saved.position);
        if (Date.now() - openedAt < RESUME_JUMP_MS) {
          resume();
          showTransient(
            {
              kind: 'info',
              text: `${at}부터 이어보기`,
              action: {
                label: '처음부터',
                onClick: () => {
                  if (!isCurrent()) return;
                  void window.offcut.mpv.command('seek', 0, 'absolute');
                  removePosition(opened);
                  setNotice(null);
                },
              },
            },
            6000,
          );
        } else {
          // 이미 보고 있는 화면을 갑자기 옮기지 않고 고르게 한다.
          showTransient(
            {
              kind: 'info',
              text: `지난번에 ${at}까지 봤어요`,
              action: { label: '이어보기', onClick: () => { resume(); setNotice(null); } },
            },
            8000,
          );
        }
      }

      if (!identity) return;
      useCaptureStore.getState().identify(media, openedAt);
      useNotesStore.getState().identify(media, openedAt);
      // 시크릿 모드에서는 예전 기록을 새 위치로 옮겨 적지 않는다.
      if (useSettingsStore.getState().secret) return;
      await reconcileRecords({
        media,
        isCurrent,
        compare: (previous) => window.offcut.compareMedia(previous),
        ask: ({ kind, count, from }) =>
          askConfirm(
            kind === 'replaced'
              ? {
                  title: '이 경로의 영상 파일이 바뀌었어요',
                  body: `이 경로에 연결된 캡처·메모 ${count}개가 있습니다. 바뀐 영상에도 이어서 연결할까요? 연결하지 않으면 이전 항목은 숨겨진 채 보관됩니다.`,
                  confirmLabel: '현재 영상에 연결',
                  harmless: true,
                  cancelLabel: '연결하지 않기',
                }
              : {
                  title: '예전에 메모한 영상과 같은 영상인가요?',
                  body: `크기와 일부 내용이 같은 영상에서 남긴 캡처·메모 ${count}개가 있습니다. 이전 위치: ${from} — 이름이나 위치를 바꾼 같은 영상이면 연결하세요. 연결하지 않아도 이전 항목은 그대로 보관됩니다.`,
                  confirmLabel: '같은 영상이에요, 연결',
                  harmless: true,
                  cancelLabel: '연결하지 않기',
                },
          ),
      });
    },
    [showTransient],
  );

  // ---- Handlers ----
  const beginOpen = useCallback(() => {
    if (noticeTimer.current) {
      clearTimeout(noticeTimer.current);
      noticeTimer.current = null;
    }
    setNotice(null);
    return ++openRequestRef.current;
  }, []);

  /** 파일 하나를 연다. 그사이 다른 것을 열었으면 false. 열지 못하면 던진다. */
  const openTarget = useCallback(
    async (target: string, requestId: number) => {
      await checkpointPosition();
      await applyPlaybackPrefs();
      if (requestId !== openRequestRef.current) return false;
      const openedAt = Date.now();
      const result = await window.offcut.mpv.open(target);
      if (requestId !== openRequestRef.current || result.stale) return false;

      // 폴더 목록은 사용자가 직접 지우거나 다른 폴더를 열 때만 바뀐다.
      addRecent(target);
      void settleMedia(requestId, result.loadId, usePlayerStore.getState().filename ?? target, openedAt);
      // 이전 파일의 화면 조정(회전/비율/줌)이 다음 파일에 남지 않게 리셋.
      await Promise.allSettled([
        window.offcut.mpv.setProperty('video-rotate', 0),
        window.offcut.mpv.setProperty('video-aspect-override', '-1'),
        window.offcut.mpv.setProperty('video-zoom', 0),
      ]);
      return true;
    },
    [addRecent, checkpointPosition, settleMedia],
  );

  const performOpen = useCallback(
    async (path?: string) => {
      const requestId = beginOpen();
      let target: string | null = path ?? null;
      try {
        target ??= await window.offcut.openVideoDialog({ secret: useSettingsStore.getState().secret });
        if (!target || requestId !== openRequestRef.current) return;
        await openTarget(target, requestId);
      } catch (e) {
        if (requestId !== openRequestRef.current) return;
        const failed = target;
        showFailure(
          '영상을 열지 못했어요',
          e,
          failed ? () => void performOpenRef.current(failed) : undefined,
        );
      }
    },
    [beginOpen, openTarget],
  );

  const performOpenRef = useRef(performOpen);
  performOpenRef.current = performOpen;

  useEffect(() => {
    const last = lastFileRef.current;
    if (!engineError?.startsWith('mpv가') || !last) return;
    showFailure('재생이 멈췄어요', engineError, () => void performOpenRef.current(last));
  }, [engineError]);

  const openFolder = useCallback(async () => {
    const requestId = beginOpen();
    try {
      const r = await window.offcut.openFolder({ secret: useSettingsStore.getState().secret });
      if (!r || requestId !== openRequestRef.current) return;
      if (r.files.length === 0) {
        setNotice({ kind: 'info', text: '이 폴더에 재생 가능한 영상이 없습니다' });
        return;
      }
      // 첫 파일이 손상돼도 목록은 먼저 저장한다. 앞의 몇 개만 자동으로 열어 보고,
      // 모두 실패해도 목록은 남겨 두어 정상 영상을 직접 고를 수 있게 한다.
      const result = await openFolderList({
        folder: r.folder,
        files: r.files,
        tries: FOLDER_OPEN_TRIES,
        save: (folder, files) => usePlaylistStore.getState().setPlaylist(folder, files),
        open: (file) => openTarget(file, requestId),
      });
      if (result.cancelled || requestId !== openRequestRef.current) return;
      if (!result.opened) showFailure('폴더의 영상을 열지 못했어요', result.failure);
    } catch (e) {
      if (requestId === openRequestRef.current) showFailure('폴더를 열지 못했어요', e);
    }
  }, [beginOpen, openTarget]);

  /** 목록에서 흐리게 보이는 파일을 눌렀을 때: 그새 돌아왔는지 보고, 돌아왔으면 연다. */
  const openPlaylistFile = useCallback(
    async (path: string) => {
      const isMissing = () => usePlaylistStore.getState().missing.has(normPath(path));
      if (isMissing()) {
        await rescanPlaylist();
        if (isMissing()) {
          showTransient(
            { kind: 'info', text: '지금 찾을 수 없는 영상이에요. 드라이브 연결이나 파일 위치를 확인해 주세요.' },
            4000,
          );
          return;
        }
      }
      await performOpen(path);
    },
    [performOpen, rescanPlaylist, showTransient],
  );

  const handleDropError = useCallback(
    (message: string) => showFailure('끌어다 놓은 파일을 열 수 없어요', message),
    [],
  );
  const dragOver = useDragDrop(!overlayOpen, performOpen, handleDropError);
  useEffect(() => {
    void window.offcut.video.setOverlayActive(overlayOpen || dragOver);
  }, [overlayOpen, dragOver]);

  const handleCapture = useCallback(async () => {
    try {
      const format = useSettingsStore.getState().captureFormat;
      const r = await window.offcut.capture.now({ format });
      addCapture({
        videoPath: r.videoPath,
        videoId: r.videoId,
        stamp: r.stamp,
        path: r.path,
        time: r.time,
        frame: r.frame,
      });
      setCapturePulse((n) => n + 1);
      showTransient({ kind: 'success', text: '캡처했어요' });
    } catch (e) {
      showFailure('화면을 캡처하지 못했어요', e);
    }
  }, [addCapture, showTransient]);

  const handleCopyFrame = useCallback(async () => {
    try {
      await window.offcut.capture.copyCurrent();
      setCopyPulse((n) => n + 1);
      showTransient({ kind: 'success', text: '클립보드에 복사했어요' });
    } catch (e) {
      showFailure('화면을 복사하지 못했어요', e);
    }
  }, [showTransient]);

  // 항상 위 토글 — 세션 한정, 재시작 시 초기화.
  const handleTogglePin = useCallback(async () => {
    const next = await window.offcut.window.setAlwaysOnTop(!pinned);
    setPinned(next);
  }, [pinned]);

  // 자막/오디오 싱크 조절. delta=null 이면 0으로 리셋.
  const adjustDelay = useCallback(
    async (prop: 'sub-delay' | 'audio-delay', delta: number | null) => {
      if (!usePlayerStore.getState().filename) return;
      try {
        let next = 0;
        if (delta !== null) {
          const cur = Number(await window.offcut.mpv.getProperty(prop)) || 0;
          next = Math.round((cur + delta) * 10) / 10;
        }
        await window.offcut.mpv.setProperty(prop, next);
        const name = prop === 'sub-delay' ? '자막' : '오디오';
        showTransient({
          kind: 'info',
          text: `${name} 싱크 ${next > 0 ? '+' : ''}${next.toFixed(1)}s${delta === null ? ' (리셋)' : ''}`,
        });
      } catch (e) {
        showFailure('싱크를 조절하지 못했어요', e);
      }
    },
    [showTransient],
  );

  const handleLoadSubtitle = useCallback(() => {
    window.offcut
      .openSubtitle({ secret: useSettingsStore.getState().secret })
      .then((p) => (p ? window.offcut.mpv.command('addSub', p) : undefined))
      .catch((e) => showFailure('자막을 열지 못했어요', e));
  }, []);

  // 자막 글자가 깨질 때 자동/UTF-8/CP949 를 고른다. 고르면 지금 자막을 다시 읽는다.
  const handleSubtitleEncoding = useCallback(
    async (encoding: SubtitleEncoding) => {
      useSettingsStore.getState().setSubtitleEncoding(encoding);
      const label = SUBTITLE_ENCODING_LABEL[encoding];
      if (!usePlayerStore.getState().filename) {
        showTransient({ kind: 'info', text: `자막 글자 인코딩: ${label}` });
        return;
      }
      try {
        await window.offcut.mpv.setProperty('sub-codepage', SUBTITLE_CODEPAGE[encoding]);
        // 자막이 없으면 mpv 가 sub-reload 를 거부하므로, 선택된 외부 자막이 있을 때만 다시 읽는다.
        const tracks = await window.offcut.mpv.getTracks().catch(() => []);
        if (tracks.some((t) => t.type === 'sub' && t.external && t.selected)) {
          await window.offcut.mpv.command('reloadSubs');
        }
        showTransient({ kind: 'info', text: `자막 글자 인코딩: ${label}` });
      } catch (e) {
        showFailure('자막 인코딩을 바꾸지 못했어요', e);
      }
    },
    [showTransient],
  );

  // 영상 위 휠 = 볼륨 ±5. mpv 자식 창이 클릭스루라 휠이 이 div에 그대로 온다.
  const handleVideoWheel = useCallback(
    (e: React.WheelEvent) => {
      if (!usePlayerStore.getState().filename) return;
      const cur = usePlayerStore.getState().volume;
      const next = Math.max(0, Math.min(150, Math.round(cur + (e.deltaY < 0 ? 5 : -5))));
      void setPlaybackVolume(next);
      showTransient({ kind: 'info', text: `볼륨 ${next}%` });
    },
    [showTransient],
  );

  const handleSetIn = useCallback(() => {
    setInPoint(usePlayerStore.getState().position);
  }, [setInPoint]);

  const handleSetOut = useCallback(() => {
    setOutPoint(usePlayerStore.getState().position);
  }, [setOutPoint]);

  const handleToggleLoopAB = useCallback(() => {
    const s = usePlayerStore.getState();
    if (s.inPoint === null || s.outPoint === null || s.outPoint <= s.inPoint) {
      setNotice({ kind: 'info', text: '구간 시작(I)과 끝(O)을 먼저 정하세요' });
      return;
    }
    setLoopAB(!s.loopAB);
  }, [setLoopAB]);

  const handleClearAB = useCallback(() => clearAB(), [clearAB]);

  const handleExtractClip = useCallback(async () => {
    const s = usePlayerStore.getState();
    if (!s.filename || s.inPoint === null || s.outPoint === null || s.outPoint <= s.inPoint) {
      setNotice({ kind: 'info', text: '구간 시작(I)과 끝(O)을 먼저 정하세요' });
      return;
    }
    const ext = s.filename.match(/\.[^.]+$/)?.[0] ?? '.mp4';
    const defaultPath = s.filename.replace(
      /\.[^.]+$/,
      `_clip_${formatTimeForFilename(s.inPoint)}-${formatTimeForFilename(s.outPoint)}${ext}`,
    );
    const out = await window.offcut.saveFileDialog({
      title: '구간 저장 (무손실)',
      defaultPath,
      filters: [{ name: 'Video', extensions: [ext.replace('.', '') || 'mp4'] }],
    });
    if (!out) return;
    setBusy(`잘라내는 중… ${basename(s.filename)}`);
    try {
      const r = await window.offcut.clip.extract({
        input: s.filename,
        output: out,
        start: s.inPoint,
        end: s.outPoint,
      });
      showSaved(r);
    } catch (e) {
      showFailure('구간을 잘라내지 못했어요', e);
    } finally {
      setBusy(null);
    }
  }, [showSaved]);

  const handleExportClip = useCallback(async () => {
    const s = usePlayerStore.getState();
    if (!s.filename || s.inPoint === null || s.outPoint === null || s.outPoint <= s.inPoint) {
      setNotice({ kind: 'info', text: '구간 시작(I)과 끝(O)을 먼저 정하세요' });
      return;
    }
    const defaultPath = s.filename.replace(
      /\.[^.]+$/,
      `_export_${formatTimeForFilename(s.inPoint)}-${formatTimeForFilename(s.outPoint)}.mp4`,
    );
    const out = await window.offcut.saveFileDialog({
      title: '구간 내보내기 (재인코딩 · MP4)',
      defaultPath,
      filters: [{ name: 'MP4', extensions: ['mp4'] }],
    });
    if (!out) return;
    setBusy(`내보내는 중… ${basename(s.filename)}`);
    try {
      const r = await window.offcut.clip.export({
        input: s.filename,
        output: out,
        start: s.inPoint,
        end: s.outPoint,
      });
      showSaved(r);
    } catch (e) {
      showFailure('구간을 내보내지 못했어요', e);
    } finally {
      setBusy(null);
    }
  }, [showSaved]);

  const handleExportGif = useCallback(async () => {
    const s = usePlayerStore.getState();
    if (!s.filename || s.inPoint === null || s.outPoint === null || s.outPoint <= s.inPoint) {
      setNotice({ kind: 'info', text: '구간 시작(I)과 끝(O)을 먼저 정하세요' });
      return;
    }
    if (s.outPoint - s.inPoint > 30) {
      setNotice({ kind: 'info', text: 'GIF/WebP는 최대 30초까지 지원합니다. 구간을 줄여주세요.' });
      return;
    }
    const defaultPath = s.filename.replace(
      /\.[^.]+$/,
      `_clip_${formatTimeForFilename(s.inPoint)}-${formatTimeForFilename(s.outPoint)}.gif`,
    );
    const out = await window.offcut.saveFileDialog({
      title: 'GIF/WebP로 내보내기',
      defaultPath,
      filters: [
        { name: 'GIF', extensions: ['gif'] },
        { name: 'WebP', extensions: ['webp'] },
      ],
    });
    if (!out) return;
    setBusy(`GIF 생성 중… ${basename(s.filename)}`);
    try {
      const r = await window.offcut.clip.gif({
        input: s.filename,
        output: out,
        start: s.inPoint,
        end: s.outPoint,
      });
      showSaved(r);
    } catch (e) {
      showFailure('GIF/WebP로 내보내지 못했어요', e);
    } finally {
      setBusy(null);
    }
  }, [showSaved]);

  const handleExportXmp = useCallback(async () => {
    const s = usePlayerStore.getState();
    if (!s.filename) return;
    // Only this video's captures become markers.
    const media = currentMedia(s);
    const captures = useCaptureStore.getState().captures.filter((c) => matchesMedia(c, media));
    if (captures.length === 0) {
      setNotice({ kind: 'info', text: '내보낼 캡처가 없습니다. S 키로 먼저 캡처하세요.' });
      return;
    }
    const v = s.ffprobe?.streams.find((x) => x.codec_type === 'video');
    const fps = (v && (evalRate(v.r_frame_rate) || evalRate(v.avg_frame_rate))) || 30;
    try {
      const xmpPath = await window.offcut.markers.exportXmp({
        videoPath: s.filename,
        captures: captures.map((c, i) => ({ time: c.time, name: `Capture ${i + 1}` })),
        fps,
      });
      if (xmpPath) showSaved({ path: xmpPath, renamed: false }, '\n원본 영상과 같은 폴더에 있어요.');
    } catch (e) {
      showFailure('마커 파일을 저장하지 못했어요', e);
    }
  }, [showSaved]);

  const handleAddNote = useCallback(() => {
    const s = usePlayerStore.getState();
    if (!s.filename) return;
    const v = s.ffprobe?.streams.find((x) => x.codec_type === 'video');
    const fps = (v && (evalRate(v.r_frame_rate) || evalRate(v.avg_frame_rate))) || 0;
    const frame = fps > 0 ? Math.round(s.position * fps) : null;
    useNotesStore.getState().add({
      videoPath: s.filename,
      videoId: s.videoId,
      stamp: s.videoStamp,
      time: s.position,
      frame,
      text: '',
    });
    setPanelOpen(true);
  }, []);

  const handleExportNotes = useCallback(
    async (format: NoteExportFormat) => {
      const s = usePlayerStore.getState();
      if (!s.filename) return;
      const media = currentMedia(s);
      const notes = useNotesStore.getState().notes.filter((n) => matchesMedia(n, media));
      if (notes.length === 0) {
        setNotice({ kind: 'info', text: '내보낼 메모가 없습니다.' });
        return;
      }
      const v = s.ffprobe?.streams.find((x) => x.codec_type === 'video');
      const fps = (v && (evalRate(v.r_frame_rate) || evalRate(v.avg_frame_rate))) || 30;
      try {
        if (format === 'xmp') {
          const xmpPath = await window.offcut.markers.exportXmp({
            videoPath: s.filename,
            captures: notes.map((n) => ({ time: n.time, name: n.text || '메모' })),
            fps,
          });
          if (xmpPath) showSaved({ path: xmpPath, renamed: false }, '\n원본 영상과 같은 폴더에 있어요.');
          return;
        }
        const baseName = s.filename.replace(/\.[^.]+$/, '').split(/[\\/]/).pop() ?? 'notes';
        const out = await window.offcut.saveFileDialog({
          title: '메모 내보내기',
          defaultPath: `${baseName}_메모.${format}`,
          filters: [{ name: format.toUpperCase(), extensions: [format] }],
        });
        if (!out) return;
        const r = await window.offcut.notes.exportText(buildNotesContent(format, notes), out);
        showSaved(r);
      } catch (e) {
        showFailure('메모를 내보내지 못했어요', e);
      }
    },
    [showSaved],
  );

  // ---- 재생 모드: loop-file 동기화 + EOF 자동 진행 ----
  const playMode = useSettingsStore((s) => s.playMode);
  useEffect(() => {
    // '한 파일 반복'은 mpv 네이티브 루프(loop-file) — 파일 재로드 없이 끊김 없음.
    window.offcut.mpv.setProperty('loop-file', playMode === 'loop-one' ? 'inf' : 'no');
  }, [playMode]);

  const eofReached = usePlayerStore((s) => s.eofReached);
  const advanceWaiting = useRef(false);
  useEffect(() => {
    if (!eofReached) advanceWaiting.current = false;
  }, [eofReached]);
  const advance = useCallback(() => {
    const mode = useSettingsStore.getState().playMode;
    if (mode === 'none' || mode === 'loop-one') return;
    if (usePlayerStore.getState().loopAB) return; // A-B 루프 중엔 진행 금지
    const playlist = usePlaylistStore.getState();
    const cur = usePlayerStore.getState().filename;
    if (!cur) return;
    const next = neighborOf(playlist, cur, 1);
    if (next) {
      void openPlaylistFile(next);
      return;
    }
    if (mode === 'loop-all') {
      const first = playlist.files.find((f) => !playlist.missing.has(normPath(f)));
      if (first && playlist.files.some((f) => normPath(f) === normPath(cur))) {
        void openPlaylistFile(first);
        return;
      }
      // 재생목록 없이 단일 파일 → 처음부터 재생.
      window.offcut.mpv.command('seek', 0, 'absolute');
      window.offcut.mpv.command('play');
    }
  }, [openPlaylistFile]);
  // 창이 떠 있는 동안 파일이 끝나면 다음 파일로 바꾸지 않고, 창을 닫은 뒤에 넘어간다.
  useEffect(() => {
    if (!eofReached) return;
    if (overlayOpenRef.current) advanceWaiting.current = true;
    else advance();
  }, [eofReached, advance]);
  useEffect(() => {
    if (overlayOpen || !advanceWaiting.current) return;
    advanceWaiting.current = false;
    advance();
  }, [overlayOpen, advance]);

  // ---- 챕터: duration이 도착하면(=로드 완료) 챕터 목록을 읽는다 ----
  const hasDuration = duration > 0;
  useEffect(() => {
    const setChapters = usePlayerStore.getState().setChapters;
    if (!filename || !hasDuration) {
      setChapters([]);
      return;
    }
    let cancelled = false;
    window.offcut.mpv
      .getProperty('chapter-list')
      .then((list) => {
        if (cancelled || !Array.isArray(list)) return;
        setChapters(
          list.map((c: { title?: string; time?: number }) => ({
            title: c.title || '',
            time: Number(c.time) || 0,
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setChapters([]);
      });
    return () => {
      cancelled = true;
    };
  }, [filename, hasDuration]);

  // 이전(-1)/다음(+1) 챕터로 이동 (PgUp/PgDn).
  const jumpChapter = useCallback(
    (dir: 1 | -1) => {
      const { chapters, position } = usePlayerStore.getState();
      if (chapters.length === 0) return;
      const target =
        dir === 1
          ? chapters.find((c) => c.time > position + 0.5)
          : [...chapters].reverse().find((c) => c.time < position - 2);
      if (target) {
        window.offcut.mpv.command('seek', target.time, 'absolute');
        showTransient({ kind: 'info', text: `챕터: ${target.title || formatTime(target.time)}` });
      }
    },
    [showTransient],
  );

  // ---- OS에서 넘어온 파일 열기 (파일 연결 / 두 번째 인스턴스) ----
  // 창(종료 확인 · 변환 등)이 떠 있으면 마지막 요청만 기억했다가 닫힌 뒤에 연다.
  const pendingOpen = useRef<string | null>(null);
  useEffect(() => {
    if (overlayOpen || !pendingOpen.current) return;
    const next = pendingOpen.current;
    pendingOpen.current = null;
    void performOpen(next);
  }, [overlayOpen, performOpen]);
  useEffect(() => {
    const off = window.offcut.app.onOpenFile((p) => {
      if (overlayOpenRef.current) pendingOpen.current = p;
      else void performOpen(p);
    });
    const offFailure = window.offcut.app.onOpenFailure((message) => {
      showFailure('영상을 열지 못했어요', message);
    });
    // 구독 등록 후 준비 신고 → main이 대기 중이던 argv 파일을 흘려보낸다.
    window.offcut.app.rendererReady();
    return () => {
      off();
      offFailure();
    };
  }, [performOpen]);

  // ---- Video click interactions ----
  // The mpv child window is click-through (setIgnoreMouseEvents), so these fire
  // on the React video div beneath it. Single click toggles pause; a delay as
  // long as Windows' own double-click time lets a double-click (→ fullscreen)
  // cancel the pending pause toggle so the picture doesn't flicker.
  const clickTimer = useRef<number | null>(null);
  const doubleClickMs = useRef(500);

  useEffect(() => {
    let alive = true;
    window.offcut.window
      .getDoubleClickTime()
      .then((ms) => {
        if (alive && Number.isFinite(ms)) doubleClickMs.current = Math.max(100, Math.min(5000, ms));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const handleVideoClick = useCallback(() => {
    if (clickTimer.current !== null) return;
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null;
      window.offcut.mpv.command('togglePause');
    }, doubleClickMs.current);
  }, []);

  const handleVideoDoubleClick = useCallback(() => {
    if (clickTimer.current !== null) {
      clearTimeout(clickTimer.current);
      clickTimer.current = null;
    }
    window.offcut.window.toggleFullscreen();
  }, []);

  const handleVideoContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const s = usePlayerStore.getState();
    window.offcut.menu.showVideo({
      paused: s.paused,
      canExtract: s.inPoint !== null && s.outPoint !== null && s.outPoint > s.inPoint,
      encoding: useSettingsStore.getState().subtitleEncoding,
    });
  }, []);

  // Dispatch native context-menu actions back to the existing handlers.
  useEffect(() => {
    return window.offcut.menu.onAction((action) => {
      if (action.startsWith('audio:')) {
        window.offcut.mpv.command('setAudio', Number(action.slice(6)));
        return;
      }
      if (action === 'sub:no') {
        window.offcut.mpv.command('setSub', 'no');
        return;
      }
      if (action.startsWith('sub:')) {
        window.offcut.mpv.command('setSub', Number(action.slice(4)));
        return;
      }
      if (action === 'loadSub') {
        handleLoadSubtitle();
        return;
      }
      if (action.startsWith('subcodepage:')) {
        void handleSubtitleEncoding(action.slice(12) as SubtitleEncoding);
        return;
      }
      if (action.startsWith('subdelay:')) {
        const v = action.slice(9);
        void adjustDelay('sub-delay', v === '0' ? null : Number(v));
        return;
      }
      if (action.startsWith('audiodelay:')) {
        const v = action.slice(11);
        void adjustDelay('audio-delay', v === '0' ? null : Number(v));
        return;
      }
      if (action.startsWith('subscale:')) {
        window.offcut.mpv.setProperty('sub-scale', Number(action.slice(9)));
        return;
      }
      if (action.startsWith('seekto:')) {
        window.offcut.mpv.command('seek', Number(action.slice(7)), 'absolute');
        return;
      }
      if (action === 'rotate') {
        window.offcut.mpv.getProperty('video-rotate').then((cur) => {
          window.offcut.mpv.setProperty('video-rotate', ((Number(cur) || 0) + 90) % 360);
        });
        return;
      }
      if (action.startsWith('aspect:')) {
        window.offcut.mpv.setProperty('video-aspect-override', action.slice(7)); // '-1' = 자동
        return;
      }
      if (action.startsWith('zoom:')) {
        const v = action.slice(5);
        if (v === '0') {
          window.offcut.mpv.setProperty('video-zoom', 0);
          return;
        }
        // video-zoom 은 log2 스케일: ±0.1 ≈ ±7%
        window.offcut.mpv.getProperty('video-zoom').then((cur) => {
          const next = +((Number(cur) || 0) + (v === '+' ? 0.1 : -0.1)).toFixed(2);
          window.offcut.mpv.setProperty('video-zoom', next);
        });
        return;
      }
      switch (action) {
        case 'togglePause':
        case 'frameStep':
        case 'frameBackStep':
          window.offcut.mpv.command(action);
          break;
        case 'capture':
          handleCapture();
          break;
        case 'copyFrame':
          handleCopyFrame();
          break;
        case 'addNote':
          handleAddNote();
          break;
        case 'setIn':
          handleSetIn();
          break;
        case 'setOut':
          handleSetOut();
          break;
        case 'extractClip':
          handleExtractClip();
          break;
        case 'exportClip':
          handleExportClip();
          break;
        case 'exportGif':
          handleExportGif();
          break;
        case 'fullscreen':
          window.offcut.window.toggleFullscreen();
          break;
        case 'open':
          performOpen();
          break;
      }
    });
  }, [
    handleCapture,
    handleCopyFrame,
    handleAddNote,
    handleSetIn,
    handleSetOut,
    handleExtractClip,
    handleExportClip,
    handleExportGif,
    handleLoadSubtitle,
    handleSubtitleEncoding,
    performOpen,
    adjustDelay,
  ]);

  // ---- Keyboard ----
  useKeyBindings({
    enabled: !overlayOpen,
    onOpenFile: () => performOpen(),
    onCapture: handleCapture,
    onToggleHelp: () => setHelpOpen((o) => !o),
    onSetInPoint: handleSetIn,
    onSetOutPoint: handleSetOut,
    onToggleLoopAB: handleToggleLoopAB,
    onClearAB: handleClearAB,
    onExtractClip: handleExtractClip,
    onAddNote: handleAddNote,
    onSubDelay: (d) => void adjustDelay('sub-delay', d),
    onAudioDelay: (d) => void adjustDelay('audio-delay', d),
    onTogglePin: () => void handleTogglePin(),
    onChapterJump: jumpChapter,
  });

  // ---- Render ----
  // 시작 화면에서는 이어서 볼 목록이 있을 때만 옆 목록을 편다. 메모 · 캡처 · 정보는 영상마다 따로다.
  const hasPanel = !isFullscreen && (filename !== null || playlist.folder !== null);
  const panelShown = hasPanel && panelOpen;
  const prevFile = neighborOf(playlist, filename, -1);
  const nextFile = neighborOf(playlist, filename, 1);
  const playing = filename !== null;

  // 영상을 여는 순간부터 창 둘레가 어두워진다. 창 단추 색도 함께 바꾼다.
  useEffect(() => {
    void window.offcut.window.setTheme(playing ? 'dark' : 'light');
  }, [playing]);

  return (
    <div
      className={`relative flex h-screen w-screen flex-col ${
        playing ? 'stage bg-stage text-onstage' : 'bg-fog text-ink'
      } ${hideUI ? 'cursor-none' : ''}`}
    >
      <header
        className={`drag window-controls-gap flex h-[52px] shrink-0 items-center gap-2 pl-4 transition-opacity duration-300 ${
          hideUI ? 'pointer-events-none opacity-0' : 'opacity-100'
        } ${isFullscreen ? 'absolute inset-x-0 top-0 z-30 bg-stage' : ''}`}
      >
        {/* 알림이 이 자리에 뜨는 동안에는 이름과 글자가 겹치지 않게 비켜 준다. */}
        <img
          src={appIcon}
          alt=""
          width={26}
          height={26}
          draggable={false}
          className={noticeShown ? 'invisible' : ''}
        />
        <span
          className={`shrink-0 text-[15px] font-extrabold ${playing ? 'max-[1000px]:hidden' : ''} ${
            noticeShown ? 'invisible' : ''
          }`}
        >
          싹싹플레이어
        </span>
        <div
          className={`flex min-w-0 flex-1 px-2 text-[15px] min-[1000px]:justify-center min-[1000px]:px-4 ${
            playing ? 'text-onstage-mute' : ''
          } ${noticeShown ? 'max-[1000px]:invisible' : ''}`}
          title={filename ?? ''}
        >
          <FileName name={basename(filename)} />
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            data-open-file
            onClick={() => performOpen()}
            className="icon-btn w-auto gap-1.5 px-3 text-[15px] font-bold"
            title="파일 열기 (Ctrl+O)"
          >
            <Icon name="film" />
            <span className={playing ? 'max-[860px]:hidden' : ''}>파일 열기</span>
          </button>
          <button
            onClick={openFolder}
            className="icon-btn"
            title="폴더 열기 — 폴더 안 영상들을 목록으로"
            aria-label="폴더 열기"
          >
            <Icon name="folder" />
          </button>
          {/* 시크릿 모드에서는 useRecentFiles 가 빈 목록을 준다. */}
          {recentFiles.length > 0 && (
            <button onClick={() => setRecentOpen(true)} className="icon-btn" title="최근 파일" aria-label="최근 파일">
              <Icon name="recent" />
            </button>
          )}
          {playing && (
            <button
              onClick={() => setTranscodeOpen(true)}
              className="icon-btn"
              title="용량 줄이기"
              aria-label="용량 줄이기"
            >
              <Icon name="compress" />
            </button>
          )}
          <button
            onClick={handleTogglePin}
            className="icon-btn"
            aria-pressed={pinned}
            aria-label="항상 위"
            title={pinned ? '항상 위 켜짐 (Ctrl+T)' : '항상 위 꺼짐 (Ctrl+T)'}
          >
            <Icon name="pin" />
          </button>
          <button
            onClick={toggleSecret}
            className="icon-btn"
            aria-pressed={secret}
            aria-label="시크릿 모드"
            title={
              secret
                ? '시크릿 모드 켜짐 — 최근 기록을 남기지 않습니다 (클릭하여 끄기)'
                : '시크릿 모드 꺼짐 — 클릭하면 이후 연 영상을 기록하지 않습니다'
            }
          >
            <Icon name="secret" />
          </button>
          {!playing && hasPanel && (
            <button
              onClick={() => setPanelOpen((o) => !o)}
              className="icon-btn"
              title={panelOpen ? '옆 목록 접기' : '옆 목록 펴기'}
              aria-label="옆 목록"
              aria-pressed={panelOpen}
            >
              <Icon name="list" />
            </button>
          )}
          <button onClick={() => setSettingsOpen(true)} className="icon-btn" title="설정" aria-label="설정">
            <Icon name="gear" />
          </button>
        </div>
      </header>

      {/* 넓은 창은 영상과 조작 막대 옆에 목록이 끝까지 서고, 좁은 창은 조작 막대가 아래를 다 쓴다. */}
      <div
        className={`grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] ${
          panelShown
            ? 'grid-cols-[minmax(0,1fr)_268px] min-[960px]:grid-cols-[minmax(0,1fr)_320px]'
            : 'grid-cols-[minmax(0,1fr)]'
        }`}
      >
        <main className={`relative col-start-1 row-start-1 min-w-0 ${playing ? 'bg-black' : 'bg-paper'}`}>
          {!playing ? (
            <StartScreen
              onOpenDialog={() => performOpen()}
              onOpenFolder={openFolder}
              onOpenFile={performOpen}
              onOpenUpdates={openUpdatesManually}
            />
          ) : (
            <div
              ref={videoAreaRef}
              className={`absolute inset-x-0 bottom-0 bg-black ${noticeRow ? 'top-[52px]' : 'top-0'}`}
              style={videoAreaStyle}
              onClick={handleVideoClick}
              onDoubleClick={handleVideoDoubleClick}
              onContextMenu={handleVideoContextMenu}
              onWheel={handleVideoWheel}
            />
          )}
        </main>
        {panelShown && (
          <div
            className={`col-start-2 row-start-1 min-h-0 px-2.5 min-[1080px]:row-span-2 ${
              playing ? 'pb-1 min-[1080px]:pb-2.5' : 'pb-2.5'
            } transition-opacity duration-300 ${hideUI ? 'opacity-[.16] focus-within:opacity-100' : ''}`}
          >
            <SidePanel
              onPreviewCapture={setPreviewCapture}
              onExportXmp={handleExportXmp}
              onCopied={() => showTransient({ kind: 'success', text: '클립보드에 복사했어요' })}
              onSaved={showSaved}
              onOpenFile={openPlaylistFile}
              onOpenFolder={openFolder}
              onAddNote={handleAddNote}
              onExportNotes={handleExportNotes}
            />
          </div>
        )}
        <div
          ref={controlbarRef}
          className={`row-start-2 transition-opacity duration-300 ${playing ? '' : 'hidden'} ${
            panelShown ? 'col-span-2 col-start-1 min-[1080px]:col-span-1' : 'col-start-1'
          } ${hideUI ? 'pointer-events-none opacity-0' : 'opacity-100'} ${
            isFullscreen ? 'absolute inset-x-0 bottom-0 z-30 bg-stage' : ''
          }`}
        >
          <ControlBar
            onCapture={handleCapture}
            onCopyFrame={handleCopyFrame}
            onAddNote={handleAddNote}
            capturePulse={capturePulse}
            copyPulse={copyPulse}
            onTogglePanel={() => setPanelOpen((o) => !o)}
            panelOpen={panelOpen}
            isFullscreen={isFullscreen}
            onPrevFile={prevFile ? () => void openPlaylistFile(prevFile) : null}
            onNextFile={nextFile ? () => void openPlaylistFile(nextFile) : null}
            onToggleLoopAB={handleToggleLoopAB}
            onClearAB={handleClearAB}
            onExtractClip={handleExtractClip}
            onExportClip={handleExportClip}
            onExportGif={handleExportGif}
          />
        </div>
      </div>

      <SaveWarning className="shrink-0" />

      {!isFullscreen && (
        <div className={`flex shrink-0 justify-center px-3 py-1.5 ${playing ? 'bg-stage-2' : 'bg-fog'}`}>
          {/* 배너는 원래 비율을 지키면서, 창이 낮으면 함께 작아진다. */}
          <PromoBanner banner={HORIZONTAL_BANNER} badge="outside" className="w-[min(100%,504px,64vh)] min-w-[300px]" />
        </div>
      )}

      {dragOver && (
        <div className="pointer-events-none absolute inset-0 z-40 bg-paper p-4 text-ink">
          <div className="flex h-full flex-col items-center justify-center gap-3 rounded-[28px] border-[3px] border-dashed border-accent bg-fog">
            <Icon name="film" size={44} />
            <p className="text-[28px] font-extrabold tracking-tighter">여기에 놓으면 바로 재생해요</p>
          </div>
        </div>
      )}

      {/* 알림은 제목 줄 자리에 둔다. 영상 영역 위에 두면 mpv 자식 창에 가려 보이지 않는다.
          (전체 화면에서는 noticeRow 가 같은 높이를 비워 준다.) */}
      <div className="no-drag absolute left-2 top-1.5 z-40 flex max-w-[calc(100%-160px)] items-center gap-2">
        {notice && (
          <div
            role="status"
            className="flex h-10 min-w-0 items-center gap-2 rounded-full bg-[#34343a] pl-4 pr-1 text-sm font-semibold text-white"
          >
            {notice.kind === 'success' && <Icon name="check" size={17} />}
            <span className="truncate" title={notice.text}>
              {notice.text}
            </span>
            {notice.action && (
              <button
                onClick={notice.action.onClick}
                className="h-8 shrink-0 rounded-full bg-white px-3 text-[13px] font-bold text-ink hover:bg-fog-2"
              >
                {notice.action.label}
              </button>
            )}
            <button onClick={() => setNotice(null)} aria-label="알림 닫기" className="icon-btn h-8 w-8">
              <Icon name="close" size={14} />
            </button>
          </div>
        )}

        {(busy || slowLoading) && (
          <div className="flex h-10 min-w-0 items-center gap-2.5 rounded-full bg-[#34343a] px-4 text-sm font-semibold text-white">
            <Spinner />
            <span className="truncate" role="status">
              {busy ?? '영상 여는 중…'}
            </span>
          </div>
        )}
      </div>

      <TranscodeModal open={transcodeOpen} onClose={() => setTranscodeOpen(false)} />
      {recentOpen && <RecentFilesModal onOpen={performOpen} onClose={closeRecent} />}
      {settingsOpen && (
        <SettingsModal
          pinned={pinned}
          onTogglePin={() => void handleTogglePin()}
          onOpenHelp={() => {
            setSettingsOpen(false);
            setHelpOpen(true);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {helpOpen && (
        <HelpModal
          onClose={() => setHelpOpen(false)}
          onOpenUpdates={() => {
            setHelpOpen(false);
            openUpdatesManually();
          }}
        />
      )}
      {updateOpen && <UpdateModal onClose={() => setUpdateOpen(false)} initialCheck={updateInitialCheck} doneVersion={updateDoneVersion} />}
      <CapturePreviewModal
        capture={previewCapture}
        onClose={() => setPreviewCapture(null)}
        onRevealInFolder={(p) => window.offcut.capture.reveal(p)}
      />
      <DialogHost suspended={exitPrompt !== null} />
      {exitPrompt && (
        <ExitAdModal key={exitPrompt.promptId} {...exitPrompt} onClose={() => setExitPrompt(null)} />
      )}
    </div>
  );
}
