'use strict';
// 창 닫기 요청 → 종료 팝업의 상태를 한 곳에서 관리한다.
//
//   idle ──X──▶ waiting ──팝업이 떴다는 신호──▶ shown ──취소──▶ idle
//                  │                                └──종료──▶ confirmed
//                  │                                     └ 그새 새 작업이 시작됐으면 → waiting (다시 물음)
//                  └─ 10초 동안 신호 없음 (화면이 멈춤)
//                        작업 없음 → confirmed
//                        작업 중   → asking (네이티브 확인창) → confirmed | shown | idle
//
// 타이머는 waiting 에서만 존재한다. 팝업이 떠 있는 동안 X 나 Alt+F4 를 다시 눌러도
// 요청을 합치기만 하므로, 사용자가 고르기 전에 앱이 닫히지 않는다.
//
// 물을 때마다 promptId 가 바뀌고, 지금 묻고 있는 번호의 응답만 받는다.
// currentWork() 는 진행 중인 작업이 없으면 0, 있으면 가장 최근에 시작한 작업의 번호다.
// 종료를 확정하기 직전에 항상 다시 읽어, 사용자가 중단을 허락하지 않은 작업이 있으면 닫지 않는다.

const PROMPT_TIMEOUT_MS = 10_000;

function createQuitPrompt({
  showPrompt,
  currentWork,
  confirmNative,
  close,
  timeoutMs = PROMPT_TIMEOUT_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let phase = 'idle';
  let timer = null;
  let rendererShown = false;
  let promptId = 0;
  /** 팝업이 '중단된다'고 알려 준 작업 번호. 0 이면 작업이 없다고 알려 준 것이다. */
  let askedWork = 0;

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const finish = () => {
    stopTimer();
    phase = 'confirmed';
    close();
  };

  const needsConsent = () => {
    const work = currentWork();
    return work !== 0 && work !== askedWork;
  };

  const ask = () => {
    stopTimer();
    phase = 'waiting';
    rendererShown = false;
    promptId += 1;
    askedWork = currentWork();
    timer = setTimer(() => void onTimeout(), timeoutMs);
    timer?.unref?.();
    showPrompt({ promptId, working: askedWork !== 0 });
  };

  const onTimeout = async () => {
    timer = null;
    if (phase !== 'waiting') return;
    if (currentWork() === 0) {
      finish();
      return;
    }
    phase = 'asking';
    const asked = promptId;
    const askedHere = () => phase === 'asking' && promptId === asked;
    let ok;
    do {
      askedWork = currentWork();
      ok = await Promise.resolve().then(confirmNative).catch(() => false);
      if (!askedHere()) return;
    } while (ok && needsConsent());
    if (ok) finish();
    else phase = rendererShown ? 'shown' : 'idle';
  };

  return {
    /** 창을 닫아도 되면 true. 아니면 팝업을 띄우고(이미 떠 있으면 그대로) false. */
    request() {
      if (phase === 'confirmed') return true;
      if (phase === 'idle') ask();
      return false;
    },
    /** 렌더러가 팝업을 실제로 그렸다. */
    shown(id) {
      if (id !== promptId) return;
      if (phase === 'waiting') {
        stopTimer();
        phase = 'shown';
      }
      rendererShown = phase === 'shown' || phase === 'asking';
    },
    /** 종료 버튼. 묻는 동안 새 작업이 시작됐으면 닫지 않고 작업 중단을 다시 확인받는다. */
    confirm(id) {
      if (id !== promptId || (phase !== 'waiting' && phase !== 'shown')) return;
      if (needsConsent()) ask();
      else finish();
    },
    /** 계속 사용. 네이티브 확인창이 떠 있으면 그쪽 답을 따른다. */
    cancel(id) {
      if (id !== promptId) return;
      rendererShown = false;
      if (phase !== 'waiting' && phase !== 'shown') return;
      stopTimer();
      phase = 'idle';
    },
    /** 화면이 새로 로드되거나 앱이 정리될 때. 이미 확정된 종료는 되돌리지 않는다. */
    reset() {
      stopTimer();
      rendererShown = false;
      if (phase !== 'confirmed') phase = 'idle';
    },
    get phase() {
      return phase;
    },
  };
}

module.exports = { createQuitPrompt };
