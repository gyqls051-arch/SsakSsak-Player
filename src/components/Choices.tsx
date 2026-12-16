import type { KeyboardEvent } from 'react';

/** 하나만 고르는 칸 묶음. Tab 은 고른 칸만 지나가고 화살표로 옮긴다. */
export default function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const handleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const index = options.findIndex((o) => o.value === value);
    const next = (index + step + options.length) % options.length;
    onChange(options[next].value);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next].focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={handleKey} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1}
          onClick={() => onChange(o.value)}
          className={`h-9 rounded-full px-3.5 text-sm font-semibold transition-colors ${
            value === o.value ? 'bg-accent text-white' : 'bg-fog text-ink hover:bg-fog-2'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
