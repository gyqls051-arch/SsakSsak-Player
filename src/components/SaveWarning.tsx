import { retryFailedSaves, useStorageStore } from '../store/storageStore';

/** 화면에는 있지만 저장하지 못한 기록이 있을 때, 저장될 때까지 계속 보인다. */
export default function SaveWarning({ className = '' }: { className?: string }) {
  const failed = useStorageStore((s) => s.failed);
  const labels = Object.values(failed).map((f) => f.label);
  if (labels.length === 0) return null;
  return (
    <div
      role="alert"
      className={`flex items-center gap-3 bg-red-950 border border-red-500/50 px-3 py-2 text-xs text-white ${className}`}
    >
      <span className="min-w-0 flex-1 leading-relaxed">
        {labels.join(' · ')}을(를) 저장하지 못했어요. 앱을 끄면 방금 바꾼 내용이 사라져요.
      </span>
      <button onClick={retryFailedSaves} className="dialog-btn shrink-0">
        다시 저장
      </button>
    </div>
  );
}
