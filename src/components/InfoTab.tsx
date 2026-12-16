import { usePlayerStore } from '../store/playerStore';
import { Spinner } from './Icon';
import { evalRate, formatBytes, formatBitrate, isHDR } from '../utils/format';

function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3 border-b border-rule/70 py-1.5 text-sm">
      <dt className="shrink-0 text-mute">{label}</dt>
      <dd
        className={`min-w-0 select-text truncate text-right tabular-nums tracking-normal ${strong ? 'font-bold text-accent-ink' : 'text-ink'}`}
        title={typeof value === 'string' ? value : undefined}
      >
        {value}
      </dd>
    </div>
  );
}

function formatDuration(s?: string): string {
  const sec = Number(s);
  if (!Number.isFinite(sec)) return '-';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = Math.floor(sec % 60);
  return `${h}:${m.toString().padStart(2, '0')}:${ss.toString().padStart(2, '0')}`;
}

export default function InfoTab() {
  const info = usePlayerStore((s) => s.ffprobe);
  const failed = usePlayerStore((s) => s.ffprobeFailed);
  const filename = usePlayerStore((s) => s.filename);

  const retry = async () => {
    const { filename: target, setFfprobe } = usePlayerStore.getState();
    if (!target) return;
    setFfprobe(null);
    const result = await window.offcut.ffprobe.info(target).catch(() => null);
    if (usePlayerStore.getState().filename === target) setFfprobe(result, !result);
  };

  if (!filename) {
    return <div className="p-6 text-center text-sm text-mute">파일이 열려있지 않습니다</div>;
  }
  if (failed) {
    return (
      <div className="space-y-4 p-6 text-center text-sm text-mute">
        <p>
          영상 정보를 읽지 못했어요.
          <br />
          파일이 손상되었거나 사용 중일 수 있어요.
          <br />
          재생은 계속할 수 있어요.
        </p>
        <button onClick={retry} className="btn">
          다시 읽기
        </button>
      </div>
    );
  }
  if (!info) {
    return (
      <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-mute">
        <Spinner />
        <p>영상 정보를 읽는 중…</p>
      </div>
    );
  }

  const video = info.streams.find((s) => s.codec_type === 'video');
  const audios = info.streams.filter((s) => s.codec_type === 'audio');
  const subs = info.streams.filter((s) => s.codec_type === 'subtitle');
  const fmt = info.format;
  const fps = video ? evalRate(video.r_frame_rate) || evalRate(video.avg_frame_rate) : 0;

  return (
    <div className="h-full space-y-5 overflow-y-auto px-4 pb-5 pt-2">
      <section>
        <h3 className="section-title mb-1">파일</h3>
        <Row label="형식" value={fmt.format_long_name || fmt.format_name || '-'} />
        <Row label="길이" value={formatDuration(fmt.duration)} />
        <Row label="크기" value={fmt.size ? formatBytes(Number(fmt.size)) : '-'} />
        <Row label="전체 비트레이트" value={formatBitrate(fmt.bit_rate)} />
      </section>

      {video && (
        <section>
          <h3 className="section-title mb-1">영상</h3>
          <Row label="코덱" value={video.codec_long_name || video.codec_name || '-'} />
          <Row
            label="해상도"
            value={video.width && video.height ? `${video.width} × ${video.height}` : '-'}
          />
          <Row label="FPS" value={fps > 0 ? fps.toFixed(3) : '-'} />
          <Row label="비트레이트" value={formatBitrate(video.bit_rate)} />
          <Row label="픽셀 포맷" value={video.pix_fmt || '-'} />
          <Row
            label="색공간"
            value={
              [video.color_space, video.color_primaries, video.color_transfer]
                .filter(Boolean)
                .join(' / ') || '-'
            }
          />
          {isHDR(video) && <Row label="HDR" value={`있음 (${video.color_transfer})`} strong />}
        </section>
      )}

      {audios.length > 0 && (
        <section>
          <h3 className="section-title mb-1">
            소리 · 트랙 {audios.length}개
          </h3>
          {audios.map((a, i) => (
            <div key={a.index} className={i > 0 ? 'mt-2' : ''}>
              <div className="text-[13px] font-bold text-mute">{i + 1}번 트랙</div>
              <Row label="코덱" value={a.codec_long_name || a.codec_name || '-'} />
              <Row label="샘플레이트" value={a.sample_rate ? `${a.sample_rate} Hz` : '-'} />
              <Row
                label="채널"
                value={a.channel_layout || (a.channels ? `${a.channels}ch` : '-')}
              />
              <Row label="비트레이트" value={formatBitrate(a.bit_rate)} />
            </div>
          ))}
        </section>
      )}

      {subs.length > 0 && (
        <section>
          <h3 className="section-title mb-1">
            자막 · 트랙 {subs.length}개
          </h3>
          {subs.map((s, i) => (
            <Row
              key={s.index}
              label={`${i + 1}번 트랙`}
              value={s.codec_long_name || s.codec_name || '-'}
            />
          ))}
        </section>
      )}
    </div>
  );
}
