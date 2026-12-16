import type { Banner } from '../data/promos';

interface Props {
  banner: Banner;
  className?: string;
  /** AD 표시 자리. 가로 배너는 글자가 끝까지 차 있어 그림 밖 왼쪽에 둔다. */
  badge?: 'inside' | 'outside';
}

export default function PromoBanner({ banner, className = 'w-full', badge = 'inside' }: Props) {
  return (
    <button
      onClick={() => void window.offcut.shell.openExternal(banner.url).catch(() => {})}
      className={`relative block rounded-xl ${className}`}
      title="광고 · 클릭하여 자세히 보기"
    >
      <img
        src={banner.image}
        alt="광고: OFFCUT 사이트 열기"
        width={banner.width}
        height={banner.height}
        draggable={false}
        className="block h-auto w-full rounded-xl"
      />
      {/* 이미지와 무관하게 항상 보이는 광고 표시. 화면 읽기에는 위 대체 텍스트가 알린다. */}
      <span
        aria-hidden="true"
        className={`absolute rounded-md px-1.5 py-1 text-[13px] font-bold leading-none tracking-normal ${
          badge === 'inside' ? 'left-1.5 top-1.5 bg-ink text-white' : 'right-full top-1/2 mr-2.5 -translate-y-1/2 border border-current opacity-80'
        }`}
      >
        AD
      </span>
    </button>
  );
}
