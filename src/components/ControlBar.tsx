import { useCallback, useEffect, useRef, useState } from 'react';
import { useCurrentMedia, usePlayerStore } from '../store/playerStore';
import { PLAYMODE_LABEL, useSettingsStore, type PlayMode } from '../store/settingsStore';
import { useCaptureStore } from '../store/captureStore';
import { useNotesStore } from '../store/notesStore';
import { SPEED_STEPS } from '../hooks/useKeyBindings';
import { formatTime, formatTimeMs } from '../utils/format';
import { useSeekThumbnail } from '../hooks/useSeekThumbnail';
import { useWaveform } from '../hooks/useWaveform';
import { setSpeed as setPlaybackSpeed, setVolume as setPlaybackVolume, toggleMute } from '../utils/playbackCommands';
import { matchesMedia } from '../utils/mediaIdentity';
import Icon, { type IconName } from './Icon';

function snapSpeed(value: number): number {
  let nearest = SPEED_STEPS[0];
  let best = Math.abs(value - nearest);
  for (const s of SPEED_STEPS) {
    const d = Math.abs(value - s);
    if (d < best) {
      best = d;
      nearest = s;
    }
  }
  return nearest;
}

const PLAYMODE_ICON: Record<PlayMode, IconName> = {
  none: 'stopAfter',
  next: 'playNext',
  'loop-all': 'repeat',
  'loop-one': 'repeatOne',
};
/** 진행 막대 위 소리 파형 색 (tailwind 의 onstage.mute). */
const WAVEFORM_RGB = '180,178,184';

// Map upward mouse distance (px) to a sensitivity factor for fine scrubbing —
// near the bar = 1.0 (normal), far above = down to ~0.05 (frame-by-frame feel).
function sensitivityFromDistance(distancePx: number): number {
  const clamped = Math.max(0, distancePx);
  return Math.max(0.05, 1 - (clamped / 250) * 0.95);
}

interface Props {
  onCapture: () => void;
  onCopyFrame: () => void;
  onAddNote: () => void;
  capturePulse: number;
  copyPulse: number;
  onTogglePanel: () => void;
  panelOpen: boolean;
  isFullscreen: boolean;
  /** 재생목록의 앞 · 뒤 영상. 없으면 null. */
  onPrevFile: (() => void) | null;
  onNextFile: (() => void) | null;
  onToggleLoopAB: () => void;
  onClearAB: () => void;
  onExtractClip: () => void;
  onExportClip: () => void;
  onExportGif: () => void;
}

export default function ControlBar({
  onCapture,
  onCopyFrame,
  onAddNote,
  capturePulse,
  copyPulse,
  onTogglePanel,
  panelOpen,
  isFullscreen,
  onPrevFile,
  onNextFile,
  onToggleLoopAB,
  onClearAB,
  onExtractClip,
  onExportClip,
  onExportGif,
}: Props) {
  const {
    filename,
    paused,
    position,
    duration,
    speed,
    volume,
    muted,
    inPoint,
    outPoint,
    loopAB,
    chapters,
  } = usePlayerStore();
  const playMode = useSettingsStore((s) => s.playMode);
  const cyclePlayMode = useSettingsStore((s) => s.cyclePlayMode);
  const subtitleEncoding = useSettingsStore((s) => s.subtitleEncoding);
  const allCaptures = useCaptureStore((s) => s.captures);
  const media = useCurrentMedia();
  // Only this video's captures appear as seekbar markers.
  const captures = media ? allCaptures.filter((c) => matchesMedia(c, media)) : [];
  const allNotes = useNotesStore((s) => s.notes);
  const notes = media ? allNotes.filter((n) => matchesMedia(n, media)) : [];
  const seekRef = useRef<HTMLDivElement>(null);
  const scrubRef = useRef<{
    pointerId: number;
    startX: number;
    startTime: number;
    duration: number;
    rect: { left: number; top: number; width: number };
    lastSeekAt: number;
  } | null>(null);

  const [dragTime, setDragTime] = useState<number | null>(null);
  const [scrubSensitivity, setScrubSensitivity] = useState<number | null>(null);
  const [hoverState, setHoverState] = useState<{ time: number; x: number } | null>(null);
  const [flashCap, setFlashCap] = useState(false);
  const [flashCopy, setFlashCopy] = useState(false);

  useEffect(() => {
    if (!capturePulse) return;
    setFlashCap(true);
    const t = setTimeout(() => setFlashCap(false), 450);
    return () => clearTimeout(t);
  }, [capturePulse]);

  useEffect(() => {
    if (!copyPulse) return;
    setFlashCopy(true);
    const t = setTimeout(() => setFlashCopy(false), 450);
    return () => clearTimeout(t);
  }, [copyPulse]);

  const seekThumb = useSeekThumbnail(filename, hoverState?.time ?? null);
  const waveform = useWaveform(filename, WAVEFORM_RGB, duration);

  const disabled = !filename;
  const displayTime = dragTime ?? position;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0;

  const seekTo = (time: number) => {
    const clamped = Math.max(0, Math.min(duration, time));
    window.offcut.mpv.command('seek', clamped, 'absolute');
  };

  const timeFromPointer = (
    session: NonNullable<typeof scrubRef.current>,
    clientX: number,
    clientY: number,
  ) => {
    const deltaX = clientX - session.startX;
    const upwardDistance = Math.max(0, session.rect.top - clientY);
    const sensitivity = sensitivityFromDistance(upwardDistance);
    const ratioDelta = (deltaX / session.rect.width) * sensitivity;
    return {
      time: Math.max(
        0,
        Math.min(session.duration, session.startTime + ratioDelta * session.duration),
      ),
      sensitivity,
    };
  };

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (
      disabled ||
      duration <= 0 ||
      !e.isPrimary ||
      e.button !== 0 ||
      !seekRef.current
    ) {
      return;
    }
    e.preventDefault();
    const rect = seekRef.current.getBoundingClientRect();
    const startRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const startTime = startRatio * duration;
    scrubRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startTime,
      duration,
      rect: { left: rect.left, top: rect.top, width: rect.width },
      lastSeekAt: 0,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setHoverState(null);
    setDragTime(startTime);
    setScrubSensitivity(1);
    seekTo(startTime);
  };

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = scrubRef.current;
    if (session?.pointerId === e.pointerId) {
      const next = timeFromPointer(session, e.clientX, e.clientY);
      setDragTime(next.time);
      setScrubSensitivity(next.sensitivity);
      const now = Date.now();
      if (now - session.lastSeekAt >= 50) {
        session.lastSeekAt = now;
        seekTo(next.time);
      }
      return;
    }
    if (disabled || duration <= 0 || !seekRef.current) return;
    const rect = seekRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    setHoverState({ time: (x / rect.width) * duration, x });
  };

  const finishSeekPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = scrubRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    const final = timeFromPointer(session, e.clientX, e.clientY);
    seekTo(final.time);
    scrubRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragTime(null);
    setScrubSensitivity(null);
  };

  const cancelSeekPointer = useCallback((pointerId?: number) => {
    const session = scrubRef.current;
    if (!session || (pointerId !== undefined && session.pointerId !== pointerId)) return;
    const node = seekRef.current;
    if (node?.hasPointerCapture(session.pointerId)) node.releasePointerCapture(session.pointerId);
    scrubRef.current = null;
    setDragTime(null);
    setScrubSensitivity(null);
  }, []);

  // Blur, file changes, and unmount must not leave an active pointer capture.
  useEffect(() => {
    cancelSeekPointer();
    const node = seekRef.current;
    const handleBlur = () => cancelSeekPointer();
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('blur', handleBlur);
      const session = scrubRef.current;
      if (session && node?.hasPointerCapture(session.pointerId)) {
        node.releasePointerCapture(session.pointerId);
      }
      scrubRef.current = null;
      setDragTime(null);
      setScrubSensitivity(null);
    };
  }, [filename, cancelSeekPointer]);

  // Clear stale hover state when leaving the player area entirely (drag may
  // already have moved focus elsewhere).
  useEffect(() => {
    if (dragTime !== null) setHoverState(null);
  }, [dragTime]);

  // Drive the transparent overlay window that renders the hover thumbnail above
  // the mpv video window (an in-page element would be clipped behind it).
  // Re-runs on hover-move (position + time) and when the thumbnail resolves.
  useEffect(() => {
    if (disabled || !hoverState || !seekRef.current) {
      window.offcut.preview.overlayHide();
      return;
    }
    const rect = seekRef.current.getBoundingClientRect();
    const centerX = rect.left + Math.min(Math.max(48, hoverState.x), rect.width - 48);
    window.offcut.preview.overlayShow({
      dataUrl: seekThumb ?? '',
      label: formatTime(hoverState.time),
      centerX,
      bottomY: rect.top - 6,
    });
  }, [hoverState, seekThumb, disabled]);

  // Hide the overlay if the control bar unmounts (e.g. fullscreen layout swap).
  useEffect(() => () => void window.offcut.preview.overlayHide(), []);

  const showFineHint = scrubSensitivity !== null && scrubSensitivity < 0.85;
  const hasAB = inPoint !== null || outPoint !== null;
  const canExtract = inPoint !== null && outPoint !== null && outPoint > inPoint;

  return (
    <footer className="select-none px-4 pb-2.5 pt-3">
      {hasAB && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5 text-sm">
          <span className="mr-1.5 whitespace-nowrap tabular-nums tracking-normal">
            <span className="text-onstage-mute">구간</span>{' '}
            <b className="text-mark">
              {inPoint !== null ? formatTimeMs(inPoint) : '시작 없음'} – {outPoint !== null ? formatTimeMs(outPoint) : '끝 없음'}
            </b>
            {canExtract && <span className="ml-1.5 text-onstage-mute">{formatTimeMs(outPoint! - inPoint!)}</span>}
          </span>
          {canExtract && (
            <>
              <button
                onClick={onToggleLoopAB}
                aria-pressed={loopAB}
                className={`stage-btn ${loopAB ? 'bg-mark text-ink hover:bg-mark' : ''}`}
                title="A-B 구간 반복 (Ctrl+R)"
              >
                <Icon name="repeat" size={16} />
                {loopAB ? '반복 중' : '반복'}
              </button>
              <button
                onClick={onExtractClip}
                className="stage-btn"
                title="구간 무손실 자르기 — 빠름, 키프레임 단위 (Ctrl+Shift+S)"
              >
                <Icon name="cut" size={16} />
                무손실 자르기
              </button>
              <button
                onClick={onExportClip}
                className="stage-btn"
                title="구간 내보내기 — 재인코딩, 프레임 정확 · 호환 MP4"
              >
                <Icon name="save" size={16} />
                MP4
              </button>
              <button
                onClick={onExportGif}
                className="stage-btn"
                title="구간을 GIF/WebP 애니메이션으로 — 최대 30초 (디스코드/슬랙 첨부용)"
              >
                <Icon name="film" size={16} />
                GIF
              </button>
            </>
          )}
          <button
            onClick={onClearAB}
            className="stage-btn ml-auto bg-transparent text-onstage-mute"
            title="구간 지우기 (Shift+Backspace)"
          >
            지우기
          </button>
        </div>
      )}
      <div className="flex items-center gap-3">
        <b className="min-w-[42px] text-sm tabular-nums tracking-normal">{formatTime(displayTime)}</b>
        <div className="relative min-w-0 flex-1">
        {waveform && (
          <img
            src={waveform}
            alt=""
            className="pointer-events-none absolute inset-x-0 bottom-[13px] h-4 w-full select-none object-fill opacity-25"
            draggable={false}
          />
        )}
        <div
          ref={seekRef}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label="재생 위치"
          aria-disabled={disabled}
          aria-valuemin={0}
          aria-valuemax={Math.max(0, duration)}
          aria-valuenow={Math.max(0, Math.min(duration, displayTime))}
          aria-valuetext={`${formatTime(displayTime)} / ${formatTime(duration)}`}
          onPointerDown={handleSeekPointerDown}
          onPointerMove={handleSeekPointerMove}
          onPointerEnter={handleSeekPointerMove}
          onPointerUp={finishSeekPointer}
          onPointerCancel={(e) => cancelSeekPointer(e.pointerId)}
          onLostPointerCapture={(e) => cancelSeekPointer(e.pointerId)}
          onPointerLeave={() => {
            if (!scrubRef.current) setHoverState(null);
          }}
          onKeyDown={(e) => {
            if (disabled || duration <= 0) return;
            let next: number | null = null;
            if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = displayTime - 5;
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = displayTime + 5;
            if (e.key === 'Home') next = 0;
            if (e.key === 'End') next = duration;
            if (next === null) return;
            e.preventDefault();
            e.stopPropagation();
            seekTo(next);
          }}
          onWheel={(e) => {
            if (disabled || duration <= 0) return;
            e.preventDefault();
            window.offcut.mpv.command('seek', e.deltaY < 0 ? 5 : -5, 'relative');
          }}
          style={{ touchAction: 'none' }}
          className={`relative h-5 rounded-full ${disabled ? 'opacity-30' : 'cursor-pointer'}`}
        >
          <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-stage-3" />
          <div
            className="pointer-events-none absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-accent-dark"
            style={{ width: `${progressPct}%` }}
          />
          {duration > 0 && inPoint !== null && outPoint !== null && (
            <div
              className={`pointer-events-none absolute top-1/2 h-1.5 -translate-y-1/2 ${loopAB ? 'bg-mark/70' : 'bg-mark/40'}`}
              style={{
                left: `${(Math.min(inPoint, outPoint) / duration) * 100}%`,
                width: `${(Math.abs(outPoint - inPoint) / duration) * 100}%`,
              }}
            />
          )}
          {duration > 0 && inPoint !== null && (
            <div
              className="pointer-events-none absolute top-1/2 h-5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-mark"
              style={{ left: `${(inPoint / duration) * 100}%` }}
              title={`구간 시작: ${formatTime(inPoint)} (I)`}
            />
          )}
          {duration > 0 && outPoint !== null && (
            <div
              className="pointer-events-none absolute top-1/2 h-5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-mark"
              style={{ left: `${(outPoint / duration) * 100}%` }}
              title={`구간 끝: ${formatTime(outPoint)} (O)`}
            />
          )}
          {duration > 0 &&
            chapters.map((c, i) => (
              <div
                key={`ch-${i}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  seekTo(c.time);
                }}
                className="absolute top-1/2 h-2.5 w-0.5 -translate-y-1/2 cursor-pointer bg-onstage/70 transition-all hover:h-4 hover:bg-white"
                style={{ left: `${Math.min(100, Math.max(0, (c.time / duration) * 100))}%` }}
                title={`챕터: ${c.title || formatTime(c.time)}`}
              />
            ))}
          {duration > 0 &&
            captures.map((c) => {
              const left = Math.min(100, Math.max(0, (c.time / duration) * 100));
              return (
                <div
                  key={c.id}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    seekTo(c.time);
                  }}
                  className="absolute top-1/2 h-3.5 w-1 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full bg-onstage ring-2 ring-stage transition-all hover:h-5"
                  style={{ left: `${left}%` }}
                  title={`캡처: ${formatTime(c.time)}`}
                />
              );
            })}
          {duration > 0 &&
            notes.map((n) => {
              const left = Math.min(100, Math.max(0, (n.time / duration) * 100));
              return (
                <div
                  key={n.id}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    seekTo(n.time);
                  }}
                  className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full bg-memo ring-2 ring-stage transition-all hover:h-3.5 hover:w-3.5"
                  style={{ left: `${left}%` }}
                  title={`메모: ${n.text || formatTime(n.time)}`}
                />
              );
            })}
          {duration > 0 && (
            <div
              className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-onstage"
              style={{ left: `${progressPct}%` }}
            />
          )}
          {hoverState && (
            <div
              className="pointer-events-none absolute top-1/2 h-3.5 w-px -translate-y-1/2 bg-onstage/60"
              style={{ left: `${hoverState.x}px` }}
            />
          )}
        </div>
        {showFineHint && (
          <div className="pointer-events-none absolute -bottom-6 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-onstage px-3 py-0.5 text-[13px] font-bold tabular-nums text-ink">
            정밀 이동 ×{scrubSensitivity!.toFixed(2)}
          </div>
        )}
      </div>
        <span className="min-w-[42px] text-right text-sm tabular-nums tracking-normal text-onstage-mute">
          {formatTime(duration)}
        </span>
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => onPrevFile?.()}
            disabled={!onPrevFile}
            className="icon-btn"
            title="재생목록의 이전 영상"
            aria-label="이전 영상"
          >
            <Icon name="prev" />
          </button>
          <button
            onClick={(e) =>
              e.ctrlKey
                ? window.offcut.mpv.command('seek', -5, 'relative')
                : window.offcut.mpv.command('frameBackStep')
            }
            disabled={disabled}
            className="icon-btn"
            title="이전 프레임 (← / ,) · Ctrl+클릭: 5초 뒤로"
            aria-label="이전 프레임"
          >
            <Icon name="framePrev" />
          </button>
          <button
            onClick={() => window.offcut.mpv.command('togglePause')}
            disabled={disabled}
            className="mx-1 flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-accent-dark text-ink transition-colors hover:bg-[#b8aaea] disabled:opacity-35"
            title="재생/일시정지 (Space)"
            aria-label={paused ? '재생' : '일시정지'}
          >
            <Icon name={paused ? 'play' : 'pause'} size={24} />
          </button>
          <button
            onClick={(e) =>
              e.ctrlKey
                ? window.offcut.mpv.command('seek', 5, 'relative')
                : window.offcut.mpv.command('frameStep')
            }
            disabled={disabled}
            className="icon-btn"
            title="다음 프레임 (→ / .) · Ctrl+클릭: 5초 앞으로"
            aria-label="다음 프레임"
          >
            <Icon name="frameNext" />
          </button>
          <button
            onClick={() => onNextFile?.()}
            disabled={!onNextFile}
            className="icon-btn"
            title="재생목록의 다음 영상"
            aria-label="다음 영상"
          >
            <Icon name="next" />
          </button>
          <button
            onClick={() => void toggleMute()}
            disabled={disabled}
            className="icon-btn ml-2"
            title="음소거 (M)"
            aria-label="음소거"
            aria-pressed={muted}
          >
            <Icon name={muted ? 'muted' : 'volume'} />
          </button>
          <input
            type="range"
            min={0}
            max={150}
            value={volume}
            onChange={(e) => void setPlaybackVolume(Number(e.target.value))}
            disabled={disabled}
            aria-label="볼륨"
            style={{ '--fill': `${(volume / 150) * 100}%` } as React.CSSProperties}
            className="volume w-[84px] min-w-0 rounded-full"
            title={`볼륨 ${Math.round(volume)}% (↑↓)`}
          />
        </div>

        <div className="flex items-center gap-0.5">
          <button
            onClick={() => void window.offcut.menu.showSubtitle({ encoding: subtitleEncoding })}
            disabled={disabled}
            className="icon-btn"
            title="자막 — 파일 불러오기 · 글자가 깨질 때 인코딩 고르기"
            aria-label="자막"
            aria-haspopup="menu"
          >
            <Icon name="subtitle" />
          </button>
          <button
            onClick={onCapture}
            disabled={disabled}
            className={`icon-btn min-[1080px]:mr-1 min-[1080px]:w-auto min-[1080px]:gap-1.5 min-[1080px]:px-3.5 ${
              flashCap ? 'bg-accent-dark text-ink' : 'min-[1080px]:bg-stage-2 min-[1080px]:hover:bg-stage-3'
            }`}
            title="현재 프레임 캡처 (S)"
            aria-label="현재 프레임 캡처"
          >
            <Icon name="camera" />
            <span className="hidden text-sm font-semibold min-[1080px]:inline">캡처</span>
          </button>
          <button
            onClick={onCopyFrame}
            disabled={disabled}
            className={`icon-btn ${flashCopy ? 'bg-accent-dark text-ink' : ''}`}
            title="현재 프레임 클립보드 복사"
            aria-label="현재 프레임 클립보드 복사"
          >
            <Icon name="copy" />
          </button>
          <button
            onClick={onAddNote}
            disabled={disabled}
            className="icon-btn"
            title="현재 위치에 메모 (N)"
            aria-label="현재 위치에 메모"
          >
            <Icon name="note" />
          </button>
          <button
            onClick={cyclePlayMode}
            className="icon-btn"
            title={`재생이 끝나면: ${PLAYMODE_LABEL[playMode]} (클릭하여 변경)`}
            aria-label={`재생이 끝나면: ${PLAYMODE_LABEL[playMode]}`}
          >
            <Icon name={PLAYMODE_ICON[playMode]} />
          </button>
          <select
            value={snapSpeed(speed)}
            onChange={(e) => void setPlaybackSpeed(Number(e.target.value))}
            disabled={disabled}
            className="h-9 cursor-pointer appearance-none rounded-full bg-transparent px-2.5 text-center text-sm font-bold tabular-nums tracking-normal text-onstage hover:bg-stage-3 disabled:opacity-35"
            title="재생 속도 ([ ])"
            aria-label="재생 속도"
          >
            {SPEED_STEPS.map((s) => (
              <option key={s} value={s} className="bg-stage-2 text-onstage">
                {s}×
              </option>
            ))}
          </select>
          <button
            onClick={() => window.offcut.window.toggleFullscreen()}
            disabled={disabled}
            className="icon-btn"
            title="전체 화면 (F)"
            aria-label="전체 화면"
            aria-pressed={isFullscreen}
          >
            <Icon name={isFullscreen ? 'shrink' : 'expand'} />
          </button>
          {!isFullscreen && (
            <button
              onClick={onTogglePanel}
              className="icon-btn"
              title={panelOpen ? '옆 목록 접기' : '옆 목록 펴기'}
              aria-label="옆 목록"
              aria-pressed={panelOpen}
            >
              <Icon name="list" />
            </button>
          )}
        </div>
      </div>
    </footer>
  );
}
