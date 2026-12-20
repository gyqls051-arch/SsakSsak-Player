// 앱 안에 넣은 선 아이콘. 24×24 격자에 1.9 두께로 그린다.
const PATHS = {
  close: 'M5 5l14 14M5 19L19 5',
  plus: 'M5 12h14M12 5v14',
  check: 'M4 12l5 5L20 6',
  alert: 'M12 3 2.5 20h19ZM12 10v4M12 17v.1',
  gear: 'M10 2h4l.8 2.4 2.1 1.2 2.5-.4 2 3.5-1.7 2v2.6l1.7 2-2 3.5-2.5-.4-2.1 1.2L14 22h-4l-.8-2.4-2.1-1.2-2.5.4-2-3.5 1.7-2v-2.6l-1.7-2 2-3.5 2.5.4 2.1-1.2ZM15.5 12a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0',
  film: 'M3 5h18v14H3ZM8 5v14M16 5v14M3 12h18',
  folder: 'M2 7Q2 4 5 4h5l3 3h6q3 0 3 3v7q0 3-3 3H5q-3 0-3-3ZM2 10h20',
  recent: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3.5 2',
  compress: 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7',
  pin: 'M12 17v5M8 3h8M9 3v7l-3 4v3h12v-3l-3-4V3',
  secret: 'M2 11h20M6 11l2-7h8l2 7M10 16.5a3 3 0 1 1-6 0a3 3 0 1 1 6 0M20 16.5a3 3 0 1 1-6 0a3 3 0 1 1 6 0M10 16q2-1.4 4 0',
  play: 'M6 4L19 12 6 20Z',
  pause: 'M7 5h3v14H7ZM14 5h3v14h-3Z',
  next: 'M5 5l10 7-10 7ZM19 5v14',
  prev: 'M19 5 9 12l10 7ZM5 5v14',
  frameNext: 'M5 5v14M11 6l7 6-7 6',
  framePrev: 'M19 5v14M13 6l-7 6 7 6',
  camera: 'M3 8q0-2 2-2h2.5L9 3.5h6L16.5 6H19q2 0 2 2v10q0 2-2 2H5q-2 0-2-2ZM16 13a4 4 0 1 1-8 0a4 4 0 1 1 8 0',
  copy: 'M8 8h12v13H8ZM16 8V3H4v13h4',
  note: 'M4 4h16v11l-5 5H4ZM20 15h-5v5M8 9h8M8 13h4',
  volume: 'M3 9h4l5-5v16l-5-5H3ZM16 9q3 3 0 6m3-9q6 6 0 12',
  muted: 'M3 9h4l5-5v16l-5-5H3ZM16 9.5l5 5M21 9.5l-5 5',
  stopAfter: 'M4 12h10M10 7l5 5-5 5M20 5v14',
  playNext: 'M4 5l8 7-8 7ZM12 5l8 7-8 7Z',
  repeat: 'M17 2l4 4-4 4M3 11V9q0-3 3-3h15M7 22l-4-4 4-4M21 13v2q0 3-3 3H3',
  repeatOne: 'M17 2l4 4-4 4M3 11V9q0-3 3-3h15M7 22l-4-4 4-4M21 13v2q0 3-3 3H3M11 10.5l1.5-1v5',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  shrink: 'M9 3v6H3M15 3v6h6M21 15h-6v6M3 15h6v6',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1',
  cut: 'M9 6a3 3 0 1 1-6 0a3 3 0 1 1 6 0M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0M8.5 8 20 18M8.5 16 20 6',
  save: 'M12 2v13m-5-5 5 5 5-5M4 16v5h16v-5',
  bin: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  zoom: 'M17 10.5a6.5 6.5 0 1 1-13 0a6.5 6.5 0 1 1 13 0M15.3 15.3 21 21',
  grid: 'M3 3h8v8H3ZM13 3h8v8h-8ZM3 13h8v8H3ZM13 13h8v8h-8Z',
  retry: 'M3 4v6h6M3 10a9 9 0 1 1 1 7',
  keyboard: 'M2 6h20v12H2ZM6 10h.1M10 10h.1M14 10h.1M18 10h.1M7 14h10',
  subtitle: 'M3 5h18v14H3ZM7 10h4M7 14h10M13 10h4',
} as const;

const FILLED: ReadonlySet<string> = new Set(['play', 'pause', 'next', 'prev', 'playNext']);

export type IconName = keyof typeof PATHS;

export default function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={FILLED.has(name) ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="inline-block shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}
