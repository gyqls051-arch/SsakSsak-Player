import type { ReactNode } from 'react';
import { showFailure } from '../store/dialogStore';
import { PLAY_MODES, PLAYMODE_LABEL, useSettingsStore } from '../store/settingsStore';
import { openCaptureFolder } from '../utils/captureFolder';
import Choices from './Choices';
import Dialog from './Dialog';
import Icon from './Icon';
import ReportButton from './ReportButton';
import UpdateSection from './UpdateSection';

interface Props {
  pinned: boolean;
  onTogglePin: () => void;
  onOpenHelp: () => void;
  onClose: () => void;
}

function SwitchRow({ title, hint, on, onToggle }: { title: string; hint: string; on: boolean; onToggle: () => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span>
        {title}
        <span className="block text-[13px] text-mute">{hint}</span>
      </span>
      <button role="switch" aria-checked={on} aria-label={title} onClick={onToggle} className="switch" />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-rule py-5 first:border-0 first:pt-1">
      <h3 className="section-title">{title}</h3>
      {children}
    </section>
  );
}

export default function SettingsModal({ pinned, onTogglePin, onOpenHelp, onClose }: Props) {
  const { playMode, setPlayMode, captureFormat, setCaptureFormat, secret, toggleSecret } = useSettingsStore();
  return (
    <Dialog id="settings" title="설정" onClose={onClose} closeOnBackdrop>
      <Section title="재생이 끝나면">
        <Choices
          label="재생이 끝나면"
          value={playMode}
          options={PLAY_MODES.map((value) => ({ value, label: PLAYMODE_LABEL[value] }))}
          onChange={setPlayMode}
        />
      </Section>
      <Section title="캡처">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="flex items-center gap-3">
            저장 형식
            <Choices
              label="캡처 저장 형식"
              value={captureFormat}
              options={[
                { value: 'png', label: 'PNG' },
                { value: 'jpg', label: 'JPG' },
              ]}
              onChange={setCaptureFormat}
            />
          </span>
          <button
            onClick={() => void openCaptureFolder().catch((e) => showFailure('캡처 폴더를 열지 못했어요', e))}
            className="btn btn-line"
          >
            <Icon name="folder" size={18} />
            캡처 폴더 열기
          </button>
        </div>
      </Section>
      <Section title="창과 기록">
        <SwitchRow title="항상 위" hint="다른 창보다 위에 둬요. 앱을 다시 켜면 꺼져요." on={pinned} onToggle={onTogglePin} />
        <SwitchRow
          title="시크릿 모드"
          hint="켠 뒤에 여는 영상은 최근 파일과 이어보기에 남기지 않아요."
          on={secret}
          onToggle={toggleSecret}
        />
      </Section>
      <Section title="업데이트">
        <UpdateSection onClose={onClose} />
      </Section>
      <Section title="도움말">
        <button onClick={onOpenHelp} className="btn btn-line">
          <Icon name="keyboard" size={18} />
          단축키 보기
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <ReportButton className="btn btn-line" />
        </div>
      </Section>
    </Dialog>
  );
}
