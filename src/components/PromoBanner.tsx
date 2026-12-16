import type { Banner } from '../data/promos';

interface Props {
  banner: Banner;
  rounded?: string;
}

export default function PromoBanner({ banner, rounded = 'rounded-md' }: Props) {
  return (
    <button
      onClick={() => void window.offcut.shell.openExternal(banner.url).catch(() => {})}
      className={`relative block w-full overflow-hidden ${rounded} border border-white/10 hover:border-white/25 transition`}
      title="광고 · 클릭하여 자세히 보기"
    >
      <img
        src={banner.image}
        alt="광고: OFFCUT 사이트 열기"
        width={banner.width}
        height={banner.height}
        draggable={false}
        className="block w-full h-auto"
      />
      {/* 이미지와 무관하게 항상 보이는 광고 표시. 화면 읽기에는 위 대체 텍스트가 알린다. */}
      <span
        aria-hidden="true"
        className="absolute top-2 left-2 rounded border border-white/40 bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white"
      >
        AD
      </span>
    </button>
  );
}
