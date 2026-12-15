// 종료 팝업: 사용자가 고르기 전에는 닫히지 않고, 작업 중단은 반드시 확인받는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createQuitPrompt } = require('../electron/quit-prompt.js');

function setup({ working = false, native = async () => false } = {}) {
  const log = { prompts: [], closed: 0, asked: 0 };
  const timers = new Map();
  let nextId = 1;
  const env = { work: working ? 1 : 0 };
  const id = () => log.prompts.at(-1).promptId;
  const prompt = createQuitPrompt({
    showPrompt: (info) => log.prompts.push(info),
    currentWork: () => env.work,
    confirmNative: () => { log.asked += 1; return native(); },
    close: () => { log.closed += 1; },
    setTimer: (fn) => { timers.set(nextId, fn); return nextId++; },
    clearTimer: (id) => timers.delete(id),
  });
  // 10초가 지난 것과 같다: 걸려 있는 타이머를 모두 실행한다.
  const elapse = async () => {
    for (const [id, fn] of [...timers]) { timers.delete(id); fn(); }
    await new Promise(setImmediate);
  };
  return { prompt, log, timers, env, elapse, id };
}

test('팝업이 떠 있을 때 X 를 여러 번 눌러도 타이머가 다시 걸리지 않고 닫히지 않는다', async () => {
  const { prompt, log, timers, elapse, id } = setup({ working: true });
  assert.equal(prompt.request(), false);
  assert.equal(timers.size, 1);
  prompt.shown(id());
  assert.equal(timers.size, 0);
  for (let i = 0; i < 3; i += 1) assert.equal(prompt.request(), false);
  assert.equal(timers.size, 0, '두 번째 닫기가 타이머를 되살리면 안 된다');
  assert.equal(log.prompts.length, 1, '닫기 요청은 하나로 합친다');
  await elapse();
  assert.equal(log.closed, 0);
});

test('취소하면 처음 상태로 돌아가고, 다음 닫기는 새로 묻는다', async () => {
  const { prompt, log, timers, elapse, id } = setup();
  prompt.request();
  prompt.shown(id());
  prompt.cancel(id());
  await elapse();
  assert.equal(log.closed, 0);
  assert.equal(prompt.phase, 'idle');
  prompt.request();
  assert.equal(log.prompts.length, 2);
  assert.equal(timers.size, 1);
  prompt.shown(id());
  prompt.confirm(id());
  prompt.confirm(id());
  assert.equal(log.closed, 1);
  assert.equal(prompt.request(), true, '확정 뒤에는 창이 닫히게 둔다');
});

test('응답 전에 취소해도 타이머가 남지 않는다', async () => {
  const { prompt, log, elapse, id } = setup();
  prompt.request();
  prompt.cancel(id());
  await elapse();
  assert.equal(log.closed, 0);
});

test('화면이 멈추면: 작업이 없으면 닫고, 작업 중이면 네이티브 확인을 받는다', async () => {
  const idle = setup();
  idle.prompt.request();
  await idle.elapse();
  assert.equal(idle.log.closed, 1);
  assert.equal(idle.log.asked, 0);

  const keep = setup({ working: true });
  keep.prompt.request();
  await keep.elapse();
  assert.deepEqual([keep.log.asked, keep.log.closed, keep.prompt.phase], [1, 0, 'idle']);

  const stop = setup({ working: true, native: async () => true });
  stop.prompt.request();
  await stop.elapse();
  assert.deepEqual([stop.log.asked, stop.log.closed], [1, 1]);
});

test('네이티브 확인창이 떠 있는 동안의 닫기 · 늦은 신호도 중복 확인이나 강제 종료로 이어지지 않는다', async () => {
  let answer;
  const { prompt, log, timers, elapse, id } = setup({
    working: true,
    native: () => new Promise((resolve) => { answer = resolve; }),
  });
  prompt.request();
  await elapse();
  assert.equal(prompt.request(), false);
  prompt.shown(id());
  assert.equal(timers.size, 0);
  answer(false);
  await new Promise(setImmediate);
  assert.equal(prompt.phase, 'idle');
  assert.deepEqual([log.asked, log.closed], [1, 0]);
});

test('네이티브에서 계속 작업을 고르면 늦게 뜬 이전 팝업의 종료는 무시하고, 다음 닫기는 새로 묻는다', async () => {
  let answer;
  const { prompt, log, env, elapse, id } = setup({ native: () => new Promise((resolve) => { answer = resolve; }) });
  prompt.request(); // 작업이 없다고 알린 질문
  const old = id();
  env.work = 5;
  await elapse();
  prompt.shown(old);
  answer(false);
  await new Promise(setImmediate);
  prompt.shown(old);
  prompt.confirm(old);
  assert.equal(log.closed, 0);

  prompt.request();
  assert.equal(log.prompts.at(-1).working, true);
  prompt.confirm(old);
  assert.equal(log.closed, 0);
  prompt.confirm(id());
  assert.equal(log.closed, 1);
});

test('화면이 새로 로드되면 이전 팝업 상태를 버린다', () => {
  const { prompt, log, id } = setup();
  prompt.request();
  prompt.shown(id());
  prompt.reset();
  prompt.request();
  assert.equal(log.prompts.length, 2);
});

test('팝업을 띄운 뒤 작업이 시작되면 종료를 눌러도 닫지 않고 작업 중단을 다시 묻는다', async () => {
  const { prompt, log, timers, env, elapse, id } = setup();
  prompt.request();
  prompt.shown(id());
  const first = id();
  assert.equal(log.prompts[0].working, false);

  env.work = 7; // 저장 창이 닫히며 내보내기가 시작됐다
  prompt.confirm(first);
  assert.equal(log.closed, 0);
  assert.equal(log.prompts.length, 2);
  assert.equal(log.prompts[1].working, true);
  assert.notEqual(id(), first);
  assert.equal(timers.size, 1, '다시 묻는 팝업도 화면이 멈추면 네이티브로 묻는다');

  prompt.shown(id());
  prompt.confirm(first); // 이전 질문에 대한 늦은 응답
  prompt.cancel(first);
  assert.deepEqual([log.closed, prompt.phase], [0, 'shown']);

  env.work = 8; // 중단을 허락한 작업이 끝나고 다른 작업이 시작됐다
  prompt.confirm(id());
  assert.deepEqual([log.closed, log.prompts.length], [0, 3]);
  prompt.confirm(id());
  assert.equal(log.closed, 1);
  await elapse();
  assert.equal(log.closed, 1);
});

test('작업이 끝난 뒤 종료를 누르면 다시 묻지 않고 닫는다', () => {
  const { prompt, log, env, id } = setup({ working: true });
  prompt.request();
  prompt.shown(id());
  env.work = 0;
  prompt.confirm(id());
  assert.deepEqual([log.closed, log.prompts.length], [1, 1]);
});

test('10초 타이머도 그 순간의 작업 상태를 다시 읽고, 묻는 사이 바뀐 작업은 다시 확인받는다', async () => {
  const answers = [];
  const { prompt, log, env, elapse } = setup({ native: () => new Promise((resolve) => answers.push(resolve)) });
  prompt.request(); // 이때는 작업이 없었다
  env.work = 3;
  await elapse();
  assert.deepEqual([log.asked, log.closed], [1, 0]);
  env.work = 4;
  answers[0](true);
  await new Promise(setImmediate);
  assert.deepEqual([log.asked, log.closed], [2, 0]);
  answers[1](true);
  await new Promise(setImmediate);
  assert.equal(log.closed, 1);
});
