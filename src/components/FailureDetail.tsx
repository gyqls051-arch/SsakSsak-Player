import type { FailureInfo } from '../utils/errors';

/** 실패 원인 · 해결 방법 · 접힌 기술 정보. 실패 창과 변환 창이 함께 쓴다. */
export default function FailureDetail({ cause, remedy, leftover, detail }: FailureInfo) {
  return (
    <div className="space-y-2 text-[15px] leading-relaxed">
      <p className="font-semibold">{cause}</p>
      <p className="text-mute">{remedy}</p>
      {leftover && (
        <div className="rounded-2xl bg-warn-soft p-3 text-sm text-warn">
          <p>{leftover.label}</p>
          <p className="mt-1 select-text break-all font-bold">{leftover.path}</p>
        </div>
      )}
      <details className="text-sm text-mute">
        <summary className="w-fit cursor-pointer rounded py-1 hover:text-ink">자세한 오류 내용</summary>
        <pre className="mt-1 max-h-32 select-text overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-fog p-3 font-sans text-[13px] text-ink">
          {detail}
        </pre>
      </details>
    </div>
  );
}
