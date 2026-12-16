import { useState } from 'react';
import { useCaptureStore, type Capture } from '../store/captureStore';
import { useCurrentMedia } from '../store/playerStore';
import { askConfirm, showFailure } from '../store/dialogStore';
import { useSettingsStore } from '../store/settingsStore';
import { formatTime, captureUrl } from '../utils/format';
import { matchesMedia } from '../utils/mediaIdentity';
import { openCaptureFolder } from '../utils/captureFolder';
import Choices from './Choices';
import Icon from './Icon';

interface Props {
  onPreview: (c: Capture) => void;
  onExportXmp: () => void;
  onCopied: () => void;
  onSaved: (saved: SavedFile) => void;
}

// Render the given captures into a single grid image and save it to disk.
// 저장한 결과를, 취소하면 null 을 돌려준다.
async function exportContactSheet(caps: Capture[]): Promise<SavedFile | null> {
  const loaded = (
    await Promise.all(
      caps.map(async (c) => {
        try {
          const dataUrl = await window.offcut.capture.readDataUrl(c.path);
          return await new Promise<{ im: HTMLImageElement; c: Capture } | null>((res) => {
            const im = new Image();
            im.onload = () => res({ im, c });
            im.onerror = () => res(null);
            im.src = dataUrl;
          });
        } catch {
          return null;
        }
      }),
    )
  ).filter((x): x is { im: HTMLImageElement; c: Capture } => x !== null);
  if (loaded.length === 0) throw new Error('캡처 이미지 파일을 찾을 수 없습니다');
  const missing = caps.length - loaded.length;
  if (missing > 0) {
    const ok = await askConfirm({
      title: `캡처 ${caps.length}개 중 ${missing}개를 읽지 못했어요`,
      body: '이미지 파일이 이동되거나 지워졌을 수 있어요. 읽은 캡처만으로 시트를 만들까요?',
      confirmLabel: `${loaded.length}개로 만들기`,
      harmless: true,
    });
    if (!ok) return null;
  }

  const cols = Math.min(3, loaded.length);
  const cellW = 480;
  const pad = 8;
  const labelH = 22;
  const ar = loaded[0].im.naturalHeight / loaded[0].im.naturalWidth || 9 / 16;
  const cellH = Math.round(cellW * ar);
  const rows = Math.ceil(loaded.length / cols);
  const W = cols * cellW + (cols + 1) * pad;
  const H = rows * (cellH + labelH) + (rows + 1) * pad;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('시트 이미지를 만들 수 없습니다');
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.font = '14px monospace';
  ctx.textBaseline = 'middle';
  loaded.forEach(({ im, c }, i) => {
    const r = Math.floor(i / cols);
    const col = i % cols;
    const x = pad + col * (cellW + pad);
    const y = pad + r * (cellH + labelH + pad);
    ctx.drawImage(im, x, y, cellW, cellH);
    ctx.fillText(formatTime(c.time), x + 4, y + cellH + labelH / 2);
  });

  const out = await window.offcut.saveFileDialog({
    title: '컨택트 시트 저장',
    defaultPath: 'contact_sheet.png',
    filters: [{ name: 'PNG', extensions: ['png'] }],
  });
  if (!out) return null;
  return window.offcut.capture.saveImage(canvas.toDataURL('image/png'), out);
}

export default function CapturesTab({ onPreview, onExportXmp, onCopied, onSaved }: Props) {
  const media = useCurrentMedia();
  const allCaptures = useCaptureStore((s) => s.captures);
  const remove = useCaptureStore((s) => s.remove);
  const clearVideo = useCaptureStore((s) => s.clearVideo);
  const format = useSettingsStore((s) => s.captureFormat);
  const setFormat = useSettingsStore((s) => s.setCaptureFormat);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());

  // Only show captures from the currently open video.
  const captures = media ? allCaptures.filter((c) => matchesMedia(c, media)) : [];

  const markMissing = (id: string) => {
    setMissing((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  };

  const handleContactSheet = async () => {
    setSheetBusy(true);
    try {
      const saved = await exportContactSheet(captures);
      if (saved) onSaved(saved);
    } catch (e) {
      showFailure('컨택트 시트를 저장하지 못했어요', e, handleContactSheet);
    } finally {
      setSheetBusy(false);
    }
  };

  const handleCopy = async (path: string) => {
    try {
      await window.offcut.capture.copyFile(path);
      onCopied();
    } catch (e) {
      showFailure('캡처를 복사하지 못했어요', e, () => handleCopy(path));
    }
  };

  const openFolder = () => openCaptureFolder().catch((e) => showFailure('캡처 폴더를 열지 못했어요', e));

  if (captures.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 px-5 py-10 text-center text-sm text-mute">
        <p>
          이 영상에서 캡처한 장면이 없어요.
          <br />
          <b className="text-ink">S</b> 를 누르면 지금 장면을 저장해요.
        </p>
        <button onClick={() => void openFolder()} className="btn">
          <Icon name="folder" size={18} />
          캡처 폴더 열기
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col [@media(max-height:600px)]:overflow-y-auto">
      <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 content-start gap-2 overflow-y-auto px-3 pb-3 pt-1 [@media(max-height:600px)]:flex-none [@media(max-height:600px)]:overflow-visible">
        {captures.map((c) => (
          <div
            key={c.id}
            className="group relative aspect-video overflow-hidden rounded-xl bg-fog"
          >
            {missing.has(c.id) ? (
              <div className="absolute inset-0 flex items-center px-2 pt-3 text-center text-[13px] leading-tight text-warn">
                <span>캡처 파일을 찾을 수 없어요</span>
              </div>
            ) : (
              <img
                src={captureUrl(c.path, c.createdAt)}
                role="button"
                tabIndex={0}
                alt={`${formatTime(c.time)} 캡처 위치로 이동`}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  window.offcut.mpv.command('seek', c.time, 'absolute');
                }}
                draggable
                onDragStart={(e) => {
                  // Hand off to a native OS drag so it can be dropped into other apps.
                  e.preventDefault();
                  void window.offcut.capture.startDrag(c.path).catch((error) => {
                    markMissing(c.id);
                    showFailure('캡처 파일을 드래그하지 못했어요', error);
                  });
                }}
                onError={() => markMissing(c.id)}
                className="focus-inset absolute inset-0 h-full w-full cursor-pointer rounded-xl bg-stage object-contain"
                onClick={() => window.offcut.mpv.command('seek', c.time, 'absolute')}
                onDoubleClick={() => onPreview(c)}
                title={`클릭: ${formatTime(c.time)} 점프\n더블클릭: 크게 보기\n드래그: 다른 앱으로 내보내기`}
              />
            )}
            <div className="absolute top-1 right-1 flex gap-1">
              {!missing.has(c.id) && (
                <>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onPreview(c);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-ink/85 text-white opacity-0 hover:bg-ink focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                    aria-label={`${formatTime(c.time)} 캡처 크게 보기`}
                    title="크게 보기"
                  >
                    <Icon name="zoom" size={15} />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleCopy(c.path);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-ink/85 text-white opacity-0 hover:bg-ink focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                    aria-label={`${formatTime(c.time)} 캡처 클립보드 복사`}
                    title="클립보드 복사"
                  >
                    <Icon name="copy" size={15} />
                  </button>
                </>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  remove(c.id);
                }}
                className={`${
                  missing.has(c.id)
                    ? 'opacity-100'
                    : 'opacity-0 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100'
                } flex h-8 w-8 items-center justify-center rounded-full bg-ink/85 text-white hover:bg-ink`}
                aria-label={`${formatTime(c.time)} 캡처 목록에서 제거`}
                title="목록에서 제거"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            <span className="pointer-events-none absolute bottom-1 left-1 rounded-md bg-ink/85 px-1.5 text-[13px] font-semibold tabular-nums tracking-normal text-white">
              {formatTime(c.time)}
            </span>
          </div>
        ))}
      </div>
      <div className="shrink-0 space-y-2 border-t border-rule px-3 py-3 text-sm">
        <div className="flex items-center justify-between">
          <span className="font-bold">캡처 {captures.length}개</span>
          <span className="flex">
            <button onClick={() => void openFolder()} className="btn btn-text h-8 text-sm">
              폴더 열기
            </button>
            <button
              onClick={async () => {
                if (!media) return;
                const ok = await askConfirm({
                  title: `이 영상의 캡처 ${captures.length}개를 목록에서 지울까요?`,
                  body: '목록만 비워지고 저장된 이미지 파일은 캡처 폴더에 남아요.',
                  confirmLabel: '목록 지우기',
                });
                if (ok) clearVideo(media);
              }}
              className="btn btn-text -mr-1 h-8 text-sm"
            >
              전체 지우기
            </button>
          </span>
        </div>
        <button
          onClick={onExportXmp}
          className="btn h-9 w-full px-2 text-sm"
          title="원본 영상과 같은 폴더에 .xmp 마커 파일을 만듭니다 (저장 전에 확인창이 뜹니다)"
        >
          Premiere 마커로 내보내기 (XMP)
        </button>
        <button
          onClick={handleContactSheet}
          disabled={sheetBusy}
          className="btn h-9 w-full px-2 text-sm"
          title="모든 캡처를 한 장의 격자 이미지로 저장"
        >
          <Icon name="grid" size={16} />
          {sheetBusy ? '시트 만드는 중…' : '컨택트 시트 내보내기'}
        </button>
        <div className="flex items-center justify-between">
          <span className="text-mute">저장 형식</span>
          <Choices
            label="캡처 저장 형식"
            value={format}
            options={[
              { value: 'png', label: 'PNG' },
              { value: 'jpg', label: 'JPG' },
            ]}
            onChange={setFormat}
          />
        </div>
      </div>
    </div>
  );
}
