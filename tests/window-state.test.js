const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadWindowState, saveWindowState, validateWindowState } = require('../electron/window-state.js');

const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];

test('창 상태: 화면 안의 크기와 위치만 복원 후보로 인정한다', () => {
  assert.deepEqual(validateWindowState({ x: 100, y: 80, width: 1280, height: 800, maximized: true }, displays), {
    x: 100,
    y: 80,
    width: 1280,
    height: 800,
    maximized: true,
  });
  assert.equal(validateWindowState({ x: 5000, y: 80, width: 1280, height: 800 }, displays), null);
  assert.equal(validateWindowState({ x: 100, y: 80, width: 100, height: 800 }, displays), null);
  assert.equal(validateWindowState({ x: 100, y: 80, width: Number.NaN, height: 800 }, displays), null);
});

test('창 상태: 손상된 파일은 무시하고 저장은 임시 파일을 거쳐 읽히는 JSON 이다', () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ssakssak-window-state-')));
  const file = path.join(dir, 'window-state.json');
  assert.equal(loadWindowState(file, displays), null);
  fs.writeFileSync(file, '{broken');
  assert.equal(loadWindowState(file, displays), null);

  saveWindowState(file, { x: 10.4, y: 20.5, width: 1280, height: 800, maximized: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    x: 10,
    y: 21,
    width: 1280,
    height: 800,
    maximized: false,
  });
  assert.deepEqual(loadWindowState(file, displays), {
    x: 10,
    y: 21,
    width: 1280,
    height: 800,
    maximized: false,
  });
  assert.equal(fs.readdirSync(dir).filter((name) => name.endsWith('.tmp')).length, 0);
});

test('창 상태: 위쪽 모니터를 빼서 제목 줄이 화면 밖에 남는 위치는 복원하지 않는다', () => {
  const saved = { x: 100, y: -690, width: 1280, height: 800 };
  const upper = { workArea: { x: 0, y: -1080, width: 1920, height: 1040 } };
  assert.equal(validateWindowState(saved, displays), null);
  assert.ok(validateWindowState(saved, [...displays, upper]), '위쪽 모니터가 있으면 그대로 연다');
  assert.ok(validateWindowState({ ...saved, y: -8 }, displays));
  assert.ok(validateWindowState({ ...saved, y: -70 }, [...displays, upper]), '두 모니터에 걸친 창');
});
