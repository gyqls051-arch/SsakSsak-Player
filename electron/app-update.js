'use strict';
/**
 * 플레이어 쪽 앱 안 업데이트 연결부. 공용 UpdateFlow(update-flow.js)에 이 앱의 "지금 하는 일"과
 * "설치 프로그램을 띄우기 전에 mpv 를 완전히 끝내기"만 붙인다. 공용 파일은 고치지 않는다.
 *
 * mpv 를 끝내는 방법: 공용 쪽은 설치 프로그램을 deps.spawn 으로 동기 실행한다. 여기서는 그 자리에
 * "미룬 실행"을 넣는다. 가짜 child 를 바로 돌려 주고, mpv 가 프로세스까지 완전히 끝난 뒤에 진짜 설치
 * 프로그램을 띄운다. 받는 동안에는 재생을 그대로 둔다(느린 인터넷에서 영상이 끊기지 않게).
 */
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { UpdateFlow } = require('./update-flow');

const BUSY_EXPORT = '구간을 자르는 중에는 업데이트할 수 없어요. 끝난 뒤에 다시 눌러 주세요.';
const BUSY_CAPTURE = '화면을 저장하는 중에는 업데이트할 수 없어요. 잠시 뒤에 다시 눌러 주세요.';
/** 설치 프로그램을 띄운 뒤 앱이 닫히기까지의 짧은 틈에는 구간 자르기·화면 저장·재생을 시작하지 않는다. */
const UPDATING = '업데이트를 마치는 중이라 지금은 시작할 수 없어요. 플레이어가 다시 켜지면 눌러 주세요.';

function assertNotUpdating(state) {
  if (state.updateInstalling) throw new Error(UPDATING);
}

/** 업데이트를 시작하면 안 되는 이유(없으면 null). 재생 중인 것은 이유가 아니다(화면이 물어본 뒤 진행). */
function busyReasonOf(state) {
  if (state.currentJob || state.activeExports > 0) return BUSY_EXPORT;
  if (state.capturing > 0) return BUSY_CAPTURE;
  return null;
}

/**
 * deps.spawn 자리에 넣는 함수. 호출 즉시 child 를 돌려 주고, mpv 가 완전히 끝난 뒤에 설치 프로그램을 띄운다.
 * 띄우지 못하거나 그 사이 작업이 시작됐으면 'error' 로 알리고 mpv 를 다시 쓸 수 있게 되돌린다.
 */
function createDeferredSpawn({ state, busyReason, spawnImpl = spawn }) {
  return (file, args, options) => {
    const child = new EventEmitter();
    let real = null;
    child.unref = () => real && real.unref && real.unref();
    const abort = (error) => {
      state.updateInstalling = false;
      setImmediate(() => child.emit('error', error));
    };
    const busy = busyReason();
    if (busy) {
      const error = new Error(busy);
      error.code = 'EBUSY';
      abort(error);
      return child;
    }
    // 이 순간부터 mpv 를 새로 만들지 못한다(ensureMpv). 작업이 새로 시작되지 못하게 하는 자리이기도 하다.
    state.updateInstalling = true;
    (async () => {
      const mpv = state.mpv;
      state.mpv = null;
      if (mpv) await mpv.dispose();
      const late = busyReason();
      if (late) {
        const error = new Error(late);
        error.code = 'EBUSY';
        throw error;
      }
      real = spawnImpl(file, args, options);
      real.once('error', (error) => child.emit('error', error));
      real.once('exit', (code, signal) => {
        state.updateInstalling = false;
        child.emit('exit', code, signal);
      });
      real.once('spawn', () => child.emit('spawn'));
    })().catch(abort);
    return child;
  };
}

/** main 에서 한 번 만든다. send(channel, payload): 화면으로 보내기. */
function createAppUpdate({ app, state, product, send, deps = {}, spawnImpl, execPath, installed }) {
  const busyReason = () => busyReasonOf(state);
  const path = require('node:path');
  return new UpdateFlow({
    product,
    current: app.getVersion(),
    root: path.join(app.getPath('userData'), 'updates'),
    packaged: app.isPackaged,
    busyReason,
    quit: () => app.quit(),
    send,
    deps: { spawn: createDeferredSpawn({ state, busyReason, spawnImpl }), ...deps },
    ...(execPath ? { execPath } : {}),
    ...(installed === undefined ? {} : { installed }),
  });
}

module.exports = { createAppUpdate, createDeferredSpawn, busyReasonOf, assertNotUpdating, BUSY_EXPORT, BUSY_CAPTURE, UPDATING };
