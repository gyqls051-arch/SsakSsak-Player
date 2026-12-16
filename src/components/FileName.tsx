/** 긴 이름은 가운데를 줄여, 끝에 붙는 번호와 확장자가 항상 보이게 한다. */
export default function FileName({ name, className = '' }: { name: string; className?: string }) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 6 ? name.length - dot : 0;
  const chars = [...name];
  const tail = chars.length > 16 ? ext + 4 : 0;
  return (
    <span className={`flex min-w-0 ${className}`}>
      <span className="truncate">{chars.slice(0, chars.length - tail).join('')}</span>
      {tail > 0 && <span className="shrink-0 whitespace-pre">{chars.slice(-tail).join('')}</span>}
    </span>
  );
}
