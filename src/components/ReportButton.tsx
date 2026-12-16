import { useState } from 'react';

const MESSAGES = {
  copied: '브라우저를 열지 못했어요. 내용을 복사했으니 브라우저를 열고 붙여 넣어 주세요.',
  failed: '브라우저를 열지 못했어요. www.ssakkimchi.com/report.html 에서 직접 적어 주세요.',
};

/** 문제 보내기 페이지를 브라우저로 연다. 보내는 것은 사용자가 페이지에서 한다. */
export default function ReportButton({ title, detail, className }: { title?: string; detail?: string; className: string }) {
  const [message, setMessage] = useState('');
  const send = () => {
    setMessage('');
    void window.offcut.report
      .send({ title, detail })
      .catch(() => 'failed' as const)
      .then((result) => setMessage(result === 'copied' || result === 'failed' ? MESSAGES[result] : ''));
  };
  return (
    <>
      <button onClick={send} className={className}>
        문제 보내기
      </button>
      {message && (
        <p role="status" className="basis-full select-text text-[13px] text-mute">
          {message}
        </p>
      )}
    </>
  );
}
