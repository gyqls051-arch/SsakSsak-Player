import { useState, useEffect, useMemo, useCallback } from 'react';
import { usePlayerStore } from '../store/playerStore';
import { askConfirm } from '../store/dialogStore';
import { formatTime, formatBytes } from '../utils/format';
import { describeFailure, type FailureInfo } from '../utils/errors';
import Dialog from './Dialog';
import FailureDetail from './FailureDetail';
import FileName from './FileName';
import Icon from './Icon';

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
  /** 목표보다 커서 다시 변환하는 중이면 그 안내. */
  const [retryNote, setRetryNote] = useState<string | null>(null);
  const [result, setResult] = useState<{ path: string; renamed: boolean; backup?: string; warning?: string } | null>(null);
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
    // 원본이 목표보다 작으면 원본보다 작게 만든다 (electron/transcode.js 의 planTargetSize).
    const targetSize = (mb: number) =>
      Math.min(mb * 1024 * 1024 * 0.92, inputSize > 0 ? inputSize * 0.9 : Infinity);
    switch (presetKey) {
      case 'discord-8mb':
        return targetSize(8);
      case 'discord-25mb':
        return targetSize(25);
      case 'kakao-300mb':
        return targetSize(300);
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
  }, [presetKey, duration, inputSize, inputBitrate]);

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
      if (data.retry) {
        setRetryNote(data.retry);
        setStartedAt(Date.now());
      }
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
    setRetryNote(null);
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
      setResult({ path: done.output, renamed: done.renamed, backup: done.backup, warning: done.warning });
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

  if (!open) return null;

  const running = phase === 'running';
  const percent = Math.round((progress?.ratio ?? 0) * 100);

  const footer = (
    <>
      {phase === 'config' && (
        <>
          {estimatedSize !== null && (
            <p className="mr-auto self-center text-sm text-mute">
              예상 크기{' '}
              <b className="text-base tabular-nums tracking-normal text-ink">약 {formatBytes(estimatedSize)}</b>
              {inputSize > 0 && (
                <span className="ml-1.5">원본의 {Math.round((estimatedSize / inputSize) * 100)}%</span>
              )}
            </p>
          )}
          <button onClick={handleClose} className="btn">
            닫기
          </button>
          <button
            onClick={handleStart}
            disabled={!filename || !outputDir || !outputName}
            className="btn btn-primary"
          >
            변환 시작
          </button>
        </>
      )}
      {running && (
        <button onClick={handleCancel} disabled={cancelling || committing} className="btn btn-danger">
          변환 중단
        </button>
      )}
      {phase === 'done' && result && (
        <>
          <button onClick={() => window.offcut.capture.reveal(result.path)} className="btn">
            폴더 열기
          </button>
          <button onClick={() => window.offcut.shell.openPath(result.path)} className="btn">
            파일 열기
          </button>
          <button onClick={handleClose} className="btn btn-primary">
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
            className="btn"
          >
            설정 바꾸기
          </button>
          <button onClick={handleStart} className="btn btn-primary">
            다시 시도
          </button>
        </>
      )}
    </>
  );

  return (
    <Dialog
      id="transcode"
      title="용량 줄이기"
      onClose={handleClose}
      closeDisabled={running}
      width="max-w-[640px]"
      footer={footer}
    >
      {!filename ? (
        <p className="py-8 text-center text-mute">먼저 영상 파일을 여세요</p>
      ) : (
        <div className="space-y-5">
          <div className="rounded-2xl bg-fog px-4 py-3">
            <div title={filename}>
              <FileName name={basename(filename)} className="font-bold" />
            </div>
            <p className="text-sm tabular-nums tracking-normal text-mute">
              {duration > 0 && formatTime(duration)}
              {duration > 0 && inputSize > 0 && ' · '}
              {inputSize > 0 && formatBytes(inputSize)}
            </p>
          </div>

          {running && progress && (
            <div className="space-y-2">
              <div className="flex items-end justify-between">
                <b className="text-[28px] font-extrabold leading-none tabular-nums">{percent}%</b>
                <span className="text-sm">
                  {committing
                    ? '파일 저장 중…'
                    : cancelling
                      ? '중단하는 중…'
                      : eta !== null
                        ? `남은 시간 ${formatTime(eta)}`
                        : '변환 준비 중…'}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="변환 진행률"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="h-2 overflow-hidden rounded-full bg-fog-2"
              >
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-300"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <p className="text-sm tabular-nums tracking-normal text-mute">
                {formatTime(progress.seconds)} / {formatTime(duration)}
              </p>
              {retryNote && <p role="status" className="text-sm">{retryNote}</p>}
            </div>
          )}

          {phase === 'done' && result && (
            <div className="space-y-2 rounded-2xl bg-done-soft px-4 py-3">
              <p className="flex items-start gap-2 font-bold text-done" role="status">
                <Icon name="check" />
                {result.renamed
                  ? '변환을 마쳤어요. 그사이 같은 이름의 파일이 생겨서 다른 이름으로 저장했어요'
                  : '변환을 마쳤어요'}
              </p>
              <div title={result.path}>
                <FileName name={basename(result.path)} className="text-sm" />
              </div>
              {result.warning && (
                <p role="alert" className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">
                  {result.warning}
                </p>
              )}
              {result.backup && (
                <p role="alert" className="break-all rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">
                  이전 파일을 원래 이름으로 되돌리지 못했어요. 이 파일에 그대로 있어요: {result.backup}
                </p>
              )}
            </div>
          )}

          {phase === 'error' && failure && (
            <div role="alert" className="space-y-2 rounded-2xl bg-danger-soft px-4 py-3">
              <p className="font-bold text-danger">영상을 변환하지 못했어요</p>
              <FailureDetail {...failure} />
            </div>
          )}

          {notice && phase === 'config' && (
            <p role="status" className="rounded-2xl bg-fog px-4 py-3">
              {notice}
            </p>
          )}

          {(phase === 'config' || running) && (
            <>
              <fieldset disabled={running} className={running ? 'opacity-50' : ''}>
                <legend className="section-title mb-2">어디에 쓸 영상인가요?</legend>
                <div className="grid gap-2 min-[560px]:grid-cols-2">
                  {presets.map((p) => (
                    <label
                      key={p.key}
                      className={`flex cursor-pointer gap-2.5 rounded-2xl px-3.5 py-3 outline-offset-2 transition-colors has-[:focus-visible]:[outline:3px_solid_var(--focus)] ${
                        presetKey === p.key ? 'bg-accent-soft' : 'bg-fog hover:bg-fog-2'
                      }`}
                    >
                      <input
                        type="radio"
                        name="preset"
                        value={p.key}
                        checked={presetKey === p.key}
                        onChange={(e) => setPresetKey(e.target.value)}
                        className="mt-0.5 h-4 w-4 shrink-0 outline-none"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-bold">{p.label}</span>
                        <span className="block text-[13px] leading-snug text-mute">{p.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset disabled={running} className={running ? 'opacity-50' : ''}>
                <legend className="section-title mb-2">저장 위치</legend>
                <div className="flex gap-2">
                  <input
                    value={outputDir}
                    aria-label="저장할 폴더"
                    spellCheck={false}
                    onChange={(e) => setCustomDir(e.target.value)}
                    className="field flex-1"
                  />
                  <button onClick={handleChooseDir} className="btn h-11">
                    찾아보기
                  </button>
                </div>
                <input
                  value={outputName}
                  aria-label="저장할 파일 이름"
                  spellCheck={false}
                  onChange={(e) => setOutputName(e.target.value)}
                  className="field mt-2 w-full"
                />
              </fieldset>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
