// 단추에 포커스가 남아 글자 단축키가 안 듣던 문제의 회귀 시험 (useKeyBindings.ts).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./ts-require.js');

// 시험에 필요한 만큼의 선택자(태그, a[href], [role="x"], [contenteditable])만 흉내 낸다.
class FakeElement {
  constructor(tag, { role, parent } = {}) {
    Object.assign(this, { tag, role, parent, blurred: 0 });
  }
  matches(selector) {
    return selector.split(',').map((part) => part.trim()).some((part) => {
      const role = /^\[role="(\w+)"\]$/.exec(part);
      if (role) return this.role === role[1];
      return part.replace('a[href]', 'a') === this.tag;
    });
  }
  closest(selector) {
    for (let node = this; node; node = node.parent) if (node.matches(selector)) return node;
    return null;
  }
  blur() { this.blurred += 1; }
}

function boot(filename = 'a.mp4') {
  const listeners = {};
  const calls = [];
  global.Element = FakeElement;
  global.window = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: () => {},
    offcut: {
      mpv: { command: (name) => calls.push(name) },
      window: {
        isFullscreen: () => Promise.resolve(true),
        toggleFullscreen: () => { calls.push('fullscreen'); return Promise.resolve(false); },
      },
    },
  };
  const { useKeyBindings } = loadTs(path.join(__dirname, '..', 'src', 'hooks', 'useKeyBindings.ts'), {
    react: { useRef: (value) => ({ current: value }), useEffect: (fn) => fn() },
    '../store/playerStore': { usePlayerStore: { getState: () => ({ filename, speed: 1, volume: 50, duration: 100 }) } },
    '../utils/playbackCommands': { setSpeed: () => {}, setVolume: () => calls.push('volume'), toggleMute: () => calls.push('mute') },
  });
  const noop = (name) => () => calls.push(name);
  useKeyBindings({ onAddNote: noop('note'), onCapture: noop('capture'), onSetInPoint: noop('in'), onSetOutPoint: noop('out') });
  const press = (target, key, code) => {
    calls.length = 0;
    listeners.keydown({ target, key, code, preventDefault: () => {} });
    return calls.join();
  };
  return { press, calls, click: (target, detail) => listeners.click({ target, detail }), fire: (type, target) => listeners[type]({ target }) };
}

const LETTERS = [['m', 'KeyM', 'mute'], ['f', 'KeyF', 'fullscreen'], ['s', 'KeyS', 'capture'], ['n', 'KeyN', 'note'], ['i', 'KeyI', 'in'], ['o', 'KeyO', 'out']];

test('단축키: 단추 · 탭에 포커스가 있어도 글자 키는 듣고, Space · Enter · 방향키는 단추에 남긴다', () => {
  const { press } = boot();
  for (const target of [new FakeElement('button'), new FakeElement('button', { role: 'tab' }), new FakeElement('span', { parent: new FakeElement('button') })]) {
    for (const [key, code, action] of LETTERS) assert.equal(press(target, key, code), action);
    for (const [key, code] of [[' ', 'Space'], ['Enter', 'Enter'], ['ArrowUp', 'ArrowUp']]) assert.equal(press(target, key, code), '');
  }
  assert.equal(press(new FakeElement('div'), ' ', 'Space'), 'togglePause');
});

test('단축키: 글 입력칸 · 선택 상자 · 확인 창 · 메뉴에서는 막는다', () => {
  const { press } = boot();
  const dialog = new FakeElement('div', { role: 'alertdialog' });
  const blocked = [
    new FakeElement('input'), new FakeElement('textarea'), new FakeElement('select'), new FakeElement('div', { role: 'slider' }),
    new FakeElement('button', { parent: dialog }), new FakeElement('button', { role: 'menuitem' }),
  ];
  for (const target of blocked) {
    for (const [key, code] of LETTERS) assert.equal(press(target, key, code), '', `${target.tag} ${target.role} ${key}`);
    assert.equal(press(target, ' ', 'Space'), '');
  }
});

test('전체 화면: 첫 화면(영상 없음)과 열기 실패 뒤에도 단추에 포커스가 있어도 Esc 로 전체 화면을 나간다', async () => {
  for (const filename of [null, 'a.mp4']) {
    for (const target of [new FakeElement('div'), new FakeElement('button')]) {
      const { press, calls } = boot(filename);
      assert.equal(press(target, 'Escape', 'Escape'), '');
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(calls.join(), 'fullscreen', `${filename} ${target.tag}`);
    }
  }
});

test('포커스: 마우스로 누른 단추만 포커스를 놓고, 키보드로 누른 단추와 창 안 단추는 그대로 둔다', () => {
  const { click } = boot();
  const mouse = new FakeElement('button');
  click(new FakeElement('span', { parent: mouse }), 1);
  assert.equal(mouse.blurred, 1);
  const keyboard = new FakeElement('button');
  click(keyboard, 0);
  assert.equal(keyboard.blurred, 0);
  const inDialog = new FakeElement('button', { parent: new FakeElement('div', { role: 'dialog' }) });
  click(inDialog, 1);
  assert.equal(inDialog.blurred, 0);
});

test('포커스: 마우스로 만진 음량 막대 · 배속 상자 · 진행 막대는 포커스를 놓고, 키보드로 옮겨 온 것과 창 안의 것은 그대로 둔다', async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const { fire } = boot();
  for (const bar of [new FakeElement('input[type="range"]'), new FakeElement('div', { role: 'slider' })]) {
    fire('pointerdown', bar);
    fire('change', bar);
    assert.equal(bar.blurred, 0, '끄는 동안에는 놓지 않는다');
    fire('pointerup', new FakeElement('div')); // 막대 밖에서 손을 떼도 놓는다
    await settle();
    assert.equal(bar.blurred, 1);
  }
  const select = new FakeElement('select');
  fire('pointerdown', select);
  fire('pointerup', select);
  await settle();
  assert.equal(select.blurred, 0, '목록이 열려 있는 동안에는 놓지 않는다');
  fire('change', select);
  assert.equal(select.blurred, 1);
  fire('change', select); // 다음 변경은 키보드로 한 것
  assert.equal(select.blurred, 1);
  const inDialog = new FakeElement('select', { parent: new FakeElement('div', { role: 'dialog' }) });
  fire('pointerdown', inDialog);
  fire('change', inDialog);
  assert.equal(inDialog.blurred, 0);
});
