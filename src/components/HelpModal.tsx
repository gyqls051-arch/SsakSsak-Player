import Dialog from './Dialog';

interface Props {
  onClose: () => void;
  onOpenUpdates: () => void;
}

const SECTIONS: Array<{ title: string; items: Array<[string, string]> }> = [
  {
    title: '재생 · 일시정지',
    items: [
      ['Space · K', '재생 / 일시정지'],
      ['Enter · F · F11 · Alt+Enter', '전체 화면 켜기 / 끄기'],
      ['Esc', '전체 화면 끝내기'],
    ],
  },
  {
    title: '탐색',
    items: [
      ['← / , ', '1프레임 뒤'],
      ['→ / . ', '1프레임 앞'],
      ['Shift + ← →', '1초 이동'],
      ['Ctrl + ← →', '5초 이동'],
      ['J / L', '5초 뒤 / 앞'],
      ['0 – 9', '0% / 10% / … / 90% 위치로 점프'],
      ['PgUp / PgDn', '이전 / 다음 챕터'],
    ],
  },
  {
    title: '속도',
    items: [
      ['C · ]', '재생 속도 ↑'],
      ['X · [', '재생 속도 ↓'],
      ['V', '속도 1.0x 로 리셋'],
    ],
  },
  {
    title: '볼륨',
    items: [
      ['↑ / ↓', '볼륨 ±5'],
      ['M', '음소거 켜기 / 끄기'],
    ],
  },
  {
    title: '동기화',
    items: [
      ['Z / Shift+Z', '자막 싱크 −0.1s / +0.1s'],
      ['Alt+Z', '자막 싱크 리셋'],
      ['D / Shift+D', '오디오 싱크 −0.1s / +0.1s'],
      ['Alt+D', '오디오 싱크 리셋'],
    ],
  },
  {
    title: '캡처 · 메모 · 마커',
    items: [
      ['S · Ctrl+E', '현재 프레임 캡처 (PNG/JPG)'],
      ['N', '현재 위치에 메모 추가'],
      ['I · R', '구간 시작점'],
      ['O · T', '구간 끝점'],
      ['Ctrl+R', '구간 반복 켜기 / 끄기'],
      ['Shift+Backspace', '구간 지우기'],
      ['Ctrl+Shift+S', '구간 무손실 자르기'],
    ],
  },
  {
    title: '파일 · 도움말',
    items: [
      ['Ctrl+O', '영상 파일 열기'],
      ['Ctrl+T', '항상 위 켜기 / 끄기'],
      ['F1 · ?', '이 도움말 열기'],
      ['Ctrl + + / − / 0', '화면 크게 / 작게 / 원래대로'],
    ],
  },
  {
    title: '마우스',
    items: [
      ['클릭', '재생 / 일시정지 (영상 위)'],
      ['더블 클릭', '전체 화면 켜기 / 끄기'],
      ['휠 (영상 위)', '볼륨 ±5'],
      ['휠 (진행 막대 위)', '5초 이동'],
      ['진행 막대 위로 드래그', '정밀 스크럽 (멀어질수록 느려짐)'],
      ['진행 막대 호버', '썸네일 + 시각 미리보기'],
    ],
  },
];

export default function HelpModal({ onClose, onOpenUpdates }: Props) {
  return (
    <Dialog
      id="help"
      title="단축키"
      onClose={onClose}
      closeOnBackdrop
      width="max-w-[880px]"
      footer={
        <>
          <span className="mr-auto self-center text-[13px] text-mute">한글 입력 상태에서도 자판 위치대로 동작해요</span>
          <button onClick={onOpenUpdates} className="btn">
            버전 · 업데이트 확인
          </button>
        </>
      }
    >
      <div className="gap-x-10 min-[800px]:columns-2">
        {SECTIONS.map((sec) => (
          <section key={sec.title} className="mb-5 break-inside-avoid">
            <h3 className="section-title mb-1">{sec.title}</h3>
            <dl>
              {sec.items.map(([keys, desc]) => (
                <div key={keys} className="flex items-center justify-between gap-3 border-b border-rule/70 py-1.5 text-sm">
                  <dt className="flex shrink-0 flex-wrap gap-1">
                    {keys.split(' · ').map((k) => (
                      <kbd key={k} className="rounded-md bg-fog px-1.5 py-0.5 font-sans text-[13px] font-bold tracking-normal">
                        {k}
                      </kbd>
                    ))}
                  </dt>
                  <dd className="text-right text-mute">{desc}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
