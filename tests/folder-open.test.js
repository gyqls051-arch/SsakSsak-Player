// 폴더 열기: 앞 영상들이 깨져도 목록을 먼저 저장해 정상 영상을 직접 고를 수 있어야 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./ts-require.js');

const { openFolderList } = loadTs(path.join(__dirname, '..', 'src', 'utils', 'folderOpen.ts'));
const files = ['01.mp4', '02.mp4', '03.mp4', '04.mp4'];

test('폴더 열기: 첫 세 영상이 깨져도 목록(네 번째 정상 영상 포함)을 저장하고 실패 이유를 남긴다', async () => {
  const order = [];
  const saved = [];
  const result = await openFolderList({
    folder: 'D:\\영상',
    files,
    tries: 3,
    save: (folder, list) => {
      order.push('save');
      saved.push([folder, list]);
    },
    open: async (file) => {
      order.push(`open:${file}`);
      throw new Error(`${file} 손상`);
    },
  });
  assert.deepEqual(order, ['save', 'open:01.mp4', 'open:02.mp4', 'open:03.mp4']);
  assert.deepEqual(saved, [['D:\\영상', files]]);
  assert.equal(result.opened, false);
  assert.equal(result.cancelled, false);
  assert.match(result.failure.message, /01\.mp4/);
});

test('폴더 열기: 정상 영상이 앞에 있으면 거기서 멈추고, 그사이 다른 파일을 열면 취소로 끝난다', async () => {
  const tried = [];
  const ok = await openFolderList({
    folder: 'D:\\영상',
    files,
    tries: 3,
    save: () => {},
    open: async (file) => {
      tried.push(file);
      if (file === '02.mp4') return true;
      throw new Error('손상');
    },
  });
  assert.deepEqual([tried, ok.opened, ok.cancelled, ok.failure], [['01.mp4', '02.mp4'], true, false, null]);

  const cancelled = await openFolderList({
    folder: 'D:\\영상',
    files,
    tries: 3,
    save: () => {},
    open: async () => false,
  });
  assert.deepEqual(cancelled, { opened: false, failure: null, cancelled: true });
});
