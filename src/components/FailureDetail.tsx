import type { FailureInfo } from '../utils/errors';

/** 실패 원인 · 해결 방법 · 접힌 기술 정보. 실패 창과 변환 창이 함께 쓴다. */
export default function FailureDetail({ cause, remedy, detail }: FailureInfo) {
  return (
    <div className="space-y-2 text-xs leading-relaxed text-white/80">
      <p>{cause}</p>
      <p>{remedy}</p>
      <details className="text-white/60">
        <summary className="cursor-pointer w-fit hover:text-white">자세한 오류 내용</summary>
        <pre className="mt-2 max-h-32 overflow-auto rounded bg-black/40 p-2 text-[11px] whitespace-pre-wrap break-all select-text">
          {detail}
        </pre>
      </details>
    </div>
  );
}
