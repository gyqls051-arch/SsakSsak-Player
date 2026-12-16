import { useState, useEffect, useMemo, useCallback } from 'react';
import { usePlayerStore } from '../store/playerStore';
import { askConfirm } from '../store/dialogStore';
import { useModalFocus } from '../hooks/useModalFocus';
import { formatTime, formatBytes } from '../utils/format';
import { describeFailure, type FailureInfo } from '../utils/errors';
import FailureDetail from './FailureDetail';

interface Props {
  open: boolean;
  onClose: () => void;
}

type Phase = 'config' | 'running' | 'done' | 'error';

interface Source {
  filename: string | null;
  duration: number;
  inputSize: number;
  inputBitrate: number;
}

function dirOf(p: string): string {
  const idx = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  return idx >= 0 ? p.slice(0, idx) : '';
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

function joinPath(dir: string, file: string): string {
  if (!dir) return file;
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.endsWith(sep) ? `${dir}${file}` : `${dir}${sep}${file}`;
}

export default function TranscodeModal({ open, onClose }: Props) {
  const openFilename = usePlayerStore((s) => s.filename);
  const openDuration = usePlayerStore((s) => s.duration);
  const fmtInfo = usePlayerStore((s) => s.ffprobe?.format);

  const [presets, setPresets] = useState<TranscodePreset[]>([]);
  const [presetKey, setPresetKey] = useState<string>('youtube-1080p');
  /** 사용자가 직접 고르거나 적은 폴더. null 이면 원본 영상의 폴더를 따라간다. */
  const [customDir, setCustomDir] = useState<string | null>(null);
  /** 변환을 시작할 때의 입력. 결과를 볼 때까지 화면과 다시 시도가 이 값을 쓴다. */
  const [source, setSource] = useState<Source | null>(null);
  const [outputName, setOutputName] = useState<string>('');
  const [phase, setPhase] = useState<Phase>('config');
  const [progress, setProgress] = useState<TranscodeProgress | null>(null);
  const [failure, setFailure] = useState<FailureInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [result, setResult] = useState<{ path: string; renamed: boolean; backup?: string } | null>(null);
  const [startedAt, setStartedAt] = useState<number>(0);

  const current: Source = source ?? {
    filename: openFilename,
    duration: openDuration,
    inputSize: fmtInfo?.size ? Number(fmtInfo.size) : 0,
    inputBitrate: fmtInfo?.bit_rate ? Number(fmtInfo.bit_rate) : 0,
  };
  const { filename, duration, inputSize, inputBitrate } = current;
  const outputDir = customDir ?? (filename ? dirOf(filename) : '');
  const selected = presets.find((p) => p.key === presetKey);

  const estimatedSize = useMemo(() => {
    if (!duration || duration <= 0) return null;
    switch (presetKey) {
      case 'discord-8mb':
        return 8 * 1024 * 1024 * 0.97;
      case 'discord-25mb':
        return 25 * 1024 * 1024 * 0.97;
      case 'kakao-300mb':
        return 300 * 1024 * 1024 * 0.97;
      case 'bitrate-half':
        if (!inputBitrate) return null;
        return ((inputBitrate / 2) * duration) / 8;
      case 'youtube-1080p':
        // CRF 23 1080p H.264 평균 약 7.5 Mbps
        return ((7500 * 1000) * duration) / 8;
      case 'preview-720p':
        // CRF 28 720p 평균 약 2.5 Mbps
        return ((2500 * 1000) * duration) / 8;
      case 'audio-mp3':
        return ((192 * 1000) * duration) / 8;
      default:
        return null;
    }
  }, [presetKey, duration, inputBitrate]);

  useEffect(() => {
    if (!open) return;
    window.offcut.transcode.presets().then(setPresets).catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open || !filename) return;
    const base = stripExt(basename(filename));
    const ext = selected?.ext || '.mp4';
    const tag = presetKey.split('-')[0];
    setOutputName(`${base}_${tag}${ext}`);
  }, [open, filename, presetKey, selected]);

  useEffect(() => {
    if (phase !== 'running') return;
    return window.offcut.transcode.onProgress((data) => {
      setProgress(data);
      if (data.committing) setCommitting(true);
    });
  }, [phase]);

  const outputPath = useMemo(() => joinPath(outputDir, outputName), [outputDir, outputName]);

  const eta = useMemo(() => {
    if (!progress || progress.ratio <= 0 || phase !== 'running') return null;
    const elapsed = (Date.now() - startedAt) / 1000;
    const total = elapsed / progress.ratio;
    return Math.max(0, total - elapsed);
  }, [progress, phase, startedAt]);

  const handleChooseDir = async () => {
    const dir = await window.offcut.chooseDirectory(outputDir);
    if (dir) setCustomDir(dir);
  };

  const handleStart = useCallback(async () => {
    if (!filename || !outputDir || !outputName) return;
    if (selected?.needsDuration && (!duration || duration <= 0)) {
      setNotice('이 프리셋은 영상 길이가 필요해요. 정보 탭에서 영상 정보를 다시 읽거나 다른 프리셋을 골라 주세요.');
      return;
    }
    if (selected?.needsInputBitrate && (!inputBitrate || inputBitrate <= 0)) {
      setNotice('이 프리셋은 원본 비트레이트 정보가 필요해요. 정보 탭에서 영상 정보를 다시 읽거나 다른 프리셋을 골라 주세요.');
      return;
    }
    setSource({ filename, duration, inputSize, inputBitrate });
    setFailure(null);
    setNotice(null);
    setCancelling(false);
    setCommitting(false);
    setProgress({ jobId: '', seconds: 0, ratio: 0 });
    setPhase('running');
    setStartedAt(Date.now());
    try {
      const done = await window.offcut.transcode.start({
        input: filename,
        output: outputPath,
        presetKey,
        duration,
        inputBitrate,
      });
      if ('cancelled' in done) {
        setSource(null);
        setPhase('config');
        setNotice('변환하지 않았어요. 원본 영상은 그대로예요.');
        return;
      }
      setResult({ path: done.output, renamed: done.renamed, backup: done.backup });
      setPhase('done');
    } catch (e) {
      setFailure(describeFailure(e));
      setPhase('error');
    }
  }, [filename, outputDir, outputName, outputPath, presetKey, duration, inputSize, inputBitrate, selected]);

  const handleCancel = useCallback(async () => {
    const ok = await askConfirm({
      title: '변환을 중단할까요?',
      body: '지금까지 변환한 내용은 저장되지 않아요.',
      confirmLabel: '변환 중단하기',
      cancelLabel: '계속 변환',
    });
    if (!ok) return;
    setCancelling(true);
    // 묻는 사이 저장 단계에 들어갔으면 취소되지 않는다. 중단하는 것처럼 보이지 않게 되돌린다.
    if (!(await window.offcut.transcode.cancel())) {
      setCancelling(false);
      setCommitting(true);
    }
  }, []);

  const handleClose = useCallback(() => {
    if (phase === 'running') return;
    setPhase('config');
    setSource(null);
    setProgress(null);
    setFailure(null);
    setNotice(null);
    setResult(null);
    onClose();
  }, [phase, onClose]);

  const ref = useModalFocus<HTMLDivElement>(open, handleClose);

  if (!open) return null;

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="transcode-title"
        tabIndex={-1}
        className="w-[560px] max-w-[90vw] max-h-[90vh] bg-bg-surface border border-white/10 rounded-lg shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-white/5 shrink-0">
          <h2 id="transcode-title" className="text-sm font-semibold">용량 줄이기 / 트랜스코딩</h2>
          <button
            onClick={handleClose}
            disabled={phase === 'running'}
            aria-label="닫기"
            className="text-white/60 hover:text-white text-lg disabled:opacity-30 disabled:cursor-not-allowed"
          >
            ✕
          </button>
        </div>

        <div className="p-5 space-y-4 text-sm overflow-y-auto flex-1 min-h-0">
          {!filename ? (
            <p className="text-white/40 text-center py-8">먼저 영상 파일을 여세요</p>
          ) : (
            <>
              <div>
                <div className="text-xs text-white/40 mb-2">입력</div>
                <div className="text-xs font-mono truncate text-white/70" title={filename}>
                  {basename(filename)}
                </div>
                <div className="text-[10px] text-white/30 mt-0.5">
                  {duration > 0 && `길이 ${formatTime(duration)} · `}
                  {inputSize > 0 && `크기 ${formatBytes(inputSize)}`}
                </div>
              </div>

              <div>
                <div className="text-xs text-white/40 mb-2">프리셋</div>
                <div className="space-y-1.5">
                  {presets.map((p) => (
                    <label
                      key={p.key}
                      className={`block cursor-pointer rounded px-3 py-2 border transition ${
                        presetKey === p.key
                          ? 'bg-accent/10 border-accent/50'
                          : 'bg-white/5 border-transparent hover:bg-white/10'
                      } ${phase === 'running' ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="preset"
                          value={p.key}
                          checked={presetKey === p.key}
                          onChange={(e) => setPresetKey(e.target.value)}
                          disabled={phase === 'running'}
                          className="accent-accent"
                        />
                        <span className="text-xs font-medium">{p.label}</span>
                      </div>
                      <p className="text-[10px] text-white/40 mt-0.5 ml-5">{p.description}</p>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs text-white/40 mb-2">출력 위치</div>
                <div className="flex gap-2">
                  <input
                    value={outputDir}
                    aria-label="저장할 폴더"
                    spellCheck={false}
                    onChange={(e) => setCustomDir(e.target.value)}
                    disabled={phase === 'running'}
                    className="flex-1 px-2 py-1.5 text-xs font-mono bg-white/5 border border-white/10 rounded outline-none focus:border-accent disabled:opacity-50"
                  />
                  <button
                    onClick={handleChooseDir}
                    disabled={phase === 'running'}
                    className="px-3 py-1 text-xs bg-white/5 hover:bg-white/10 rounded disabled:opacity-30"
                  >
                    찾아보기
                  </button>
                </div>
                <input
                  value={outputName}
                  aria-label="저장할 파일 이름"
                  spellCheck={false}
                  onChange={(e) => setOutputName(e.target.value)}
                  disabled={phase === 'running'}
                  className="w-full mt-2 px-2 py-1.5 text-xs font-mono bg-white/5 border border-white/10 rounded outline-none focus:border-accent disabled:opacity-50"
                />
              </div>

              {estimatedSize !== null && phase === 'config' && (
                <div className="flex items-center justify-between bg-white/5 rounded px-3 py-2 text-xs">
                  <span className="text-white/40">예상 결과 크기</span>
                  <span className="font-mono text-accent">
                    ~{formatBytes(estimatedSize)}
                    {inputSize > 0 && (
                      <span className="text-white/40 ml-2">
                        (원본의 {Math.round((estimatedSize / inputSize) * 100)}%)
                      </span>
                    )}
                  </span>
                </div>
              )}

              {phase === 'running' && progress && (
                <div className="space-y-2 pt-2">
                  <div
                    role="progressbar"
                    aria-label="변환 진행률"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress.ratio * 100)}
                    className="h-2 rounded-full bg-white/10 overflow-hidden"
                  >
                    <div
                      className="h-full bg-accent transition-[width] duration-300"
                      style={{ width: `${Math.round(progress.ratio * 100)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[11px] font-mono text-white/60">
                    <span>{Math.round(progress.ratio * 100)}%</span>
                    <span>
                      {formatTime(progress.seconds)} / {formatTime(duration)}
                    </span>
                    <span>
                      {committing
                        ? '파일 저장 중…'
                        : cancelling
                        ? '중단하는 중…'
                        : eta !== null
                          ? `남은 시간 ${formatTime(eta)}`
                          : '변환 준비 중…'}
                    </span>
                  </div>
                </div>
              )}

              {phase === 'done' && result && (
                <div className="bg-emerald-900/30 border border-emerald-500/30 rounded p-3 space-y-2">
                  <div className="text-xs text-emerald-300" role="status">
                    {result.renamed
                      ? '변환을 마쳤어요. 그사이 같은 이름의 파일이 생겨서 다른 이름으로 저장했어요'
                      : '변환을 마쳤어요'}
                  </div>
                  <div className="text-[10px] font-mono truncate text-white/70" title={result.path}>
                    {basename(result.path)}
                  </div>
                  {result.backup && (
                    <p role="alert" className="text-xs leading-relaxed text-amber-200 break-all">
                      이전 파일을 원래 이름으로 되돌리지 못했어요. 이 파일에 그대로 있어요: {result.backup}
                    </p>
                  )}
                </div>
              )}

              {notice && phase === 'config' && (
                <p
                  role="status"
                  className="bg-white/5 border border-white/10 rounded p-3 text-xs text-white/80"
                >
                  {notice}
                </p>
              )}

              {phase === 'error' && failure && (
                <div
                  role="alert"
                  className="bg-red-900/30 border border-red-500/30 rounded p-3 space-y-2"
                >
                  <p className="text-xs font-semibold">영상을 변환하지 못했어요</p>
                  <FailureDetail {...failure} />
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-white/5 flex justify-end gap-2 shrink-0">
          {phase === 'config' && (
            <>
              <button
                onClick={handleClose}
                className="px-4 py-1.5 text-xs rounded bg-white/5 hover:bg-white/10"
              >
                닫기
              </button>
              <button
                onClick={handleStart}
                disabled={!filename || !outputDir || !outputName}
                className="px-4 py-1.5 text-xs rounded bg-accent hover:bg-accent-hover text-black font-semibold disabled:opacity-30 disabled:cursor-not-allowed"
              >
                변환 시작
              </button>
            </>
          )}
          {phase === 'running' && (
            <button
              onClick={handleCancel}
              disabled={cancelling || committing}
              className="dialog-btn dialog-btn-danger disabled:opacity-40"
            >
              변환 중단
            </button>
          )}
          {phase === 'done' && result && (
            <>
              <button
                onClick={() => window.offcut.capture.reveal(result.path)}
                className="px-4 py-1.5 text-xs rounded bg-white/5 hover:bg-white/10"
              >
                폴더 열기
              </button>
              <button
                onClick={() => window.offcut.shell.openPath(result.path)}
                className="px-4 py-1.5 text-xs rounded bg-white/5 hover:bg-white/10"
              >
                파일 열기
              </button>
              <button
                onClick={handleClose}
                className="px-4 py-1.5 text-xs rounded bg-accent hover:bg-accent-hover text-black font-semibold"
              >
                닫기
              </button>
            </>
          )}
          {phase === 'error' && (
            <>
              <button
                onClick={() => {
                  setSource(null);
                  setPhase('config');
                }}
                className="px-4 py-1.5 text-xs rounded bg-white/5 hover:bg-white/10"
              >
                설정 바꾸기
              </button>
              <button onClick={handleStart} className="dialog-btn dialog-btn-primary">
                다시 시도
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
