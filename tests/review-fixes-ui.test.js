// 검토에서 막힌 항목의 화면 쪽 회귀 시험. 실제 저장소 코드를 가짜 localStorage 로 돌린다.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./ts-require.js');

const entry = path.join(__dirname, 'review-fixes-ui.entry.ts');

// 한 묶음으로 불러와야 저장소들이 서로 같은 인스턴스를 쓴다.
function boot(initial = {}) {
  const data = new Map(Object.entries(initial));
  const storage = { full: false, writes: [] };
  global.localStorage = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => {
      if (storage.full) throw new DOMException('꽉 참', 'QuotaExceededError');
      storage.writes.push(key);
      data.set(key, String(value));
    },
    removeItem: (key) => { storage.writes.push(key); data.delete(key); },
  };
  const app = loadTs(entry);
  return { data, storage, ...app };
}
const json = (value) => JSON.stringify(value);
const note = (extra = {}) => ({ id: 'n1', videoPath: 'D:\\A.avi', videoId: 'same-sample', stamp: 1, time: 3, frame: 72, text: '메모', createdAt: 1, ...extra });
const media = (extra = {}) => ({ path: 'D:\\B.avi', videoId: 'same-sample', stamp: 9, ...extra });

// ---------- 1. 다른 영상의 메모 합쳐짐 ----------

test('메모 연결: 표본이 같아도 내용이 다르면 합치지 않고, 같을 때만 바로 옮긴다', async () => {
  for (const [result, asks, moved] of [['different', 0, false], ['same', 0, true], ['missing', 1, false], ['unknown', 1, false]]) {
    const app = boot({ 'offcut.player.notes': json([note()]) });
    let asked = 0;
    await app.reconcileRecords({
      media: media(),
      compare: async () => result,
      ask: async (question) => { asked += 1; assert.equal(question.kind, 'moved'); return false; },
      isCurrent: () => true,
    });
    assert.equal(asked, asks, result);
    assert.equal(app.useNotesStore.getState().notes[0].videoPath, moved ? 'D:\\B.avi' : 'D:\\A.avi', result);
    assert.equal(app.useNotesStore.getState().notes.filter((n) => app.matchesMedia(n, media())).length, moved ? 1 : 0);
  }
});

test('메모 연결: 사용자가 허락하면 옮기고, 거절하면 이번 실행에서 다시 묻지 않으며, 그새 다른 영상을 열면 그만둔다', async () => {
  const app = boot({ 'offcut.player.notes': json([note()]) });
  let answer = false;
  let asked = 0;
  const run = (isCurrent = () => true, target = media()) => app.reconcileRecords({
    media: target, compare: async () => 'missing', ask: async () => { asked += 1; return answer; }, isCurrent,
  });
  await run();
  await run();
  assert.equal(asked, 1);
  answer = true;
  let current = true;
  await run(() => { const was = current; current = false; return was; }, media({ path: 'D:\\C.avi' }));
  assert.equal(app.useNotesStore.getState().notes[0].videoPath, 'D:\\A.avi');
  await run(() => true, media({ path: 'D:\\C.avi' }));
  assert.equal(app.useNotesStore.getState().notes[0].videoPath, 'D:\\C.avi');
});

test('메모 연결: 같은 경로에 다른 영상이 놓이면 비교하지 않고 사용자에게 묻는다', async () => {
  const app = boot({ 'offcut.player.notes': json([note()]) });
  const questions = [];
  await app.reconcileRecords({
    media: media({ path: 'D:\\A.avi', videoId: 'other' }),
    compare: async () => assert.fail('비교할 이전 파일이 없다'),
    ask: async (question) => { questions.push(question); return false; },
    isCurrent: () => true,
  });
  assert.deepEqual(questions, [{ kind: 'replaced', count: 1, from: 'D:\\A.avi' }]);
  assert.equal(app.useNotesStore.getState().notes[0].videoId, 'same-sample');
});

// ---------- 3. 시크릿 ----------

test('시크릿: 폴더 · 메모 · 캡처 · 최근 파일 · 이어보기 어디에도 경로를 저장하지 않고, 있던 저장도 건드리지 않는다', () => {
  const saved = { folder: 'D:\\공개', names: ['a.mp4'] };
  const app = boot({ 'offcut.player.playlist': json(saved), 'offcut.player.notes': json([note()]) });
  app.useSettingsStore.getState().setSecret?.(true);
  if (!app.useSettingsStore.getState().secret) app.useSettingsStore.getState().toggleSecret();
  app.usePlaylistStore.getState().reload();
  assert.equal(app.usePlaylistStore.getState().folder, null, '시크릿에서는 저장된 목록을 감춘다');

  app.usePlaylistStore.getState().setPlaylist('D:\\비밀폴더', ['D:\\비밀폴더\\x.mp4', 'D:\\비밀폴더\\y.mp4']);
  app.usePlaylistStore.getState().applyScan('D:\\비밀폴더', ['D:\\비밀폴더\\x.mp4', 'D:\\비밀폴더\\z.mp4']);
  app.usePlaylistStore.getState().removeFile('D:\\비밀폴더\\x.mp4');
  const tag = { videoPath: 'D:\\비밀폴더\\y.mp4', videoId: 's', stamp: 1, time: 50, frame: 1 };
  app.useNotesStore.getState().add({ ...tag, text: '비밀 메모' });
  app.useCaptureStore.getState().add({ ...tag, path: 'C:\\비밀폴더\\cap.png' });
  app.savePosition({ path: tag.videoPath, videoId: 's', stamp: 1 }, 100, 1000);
  app.usePlaylistStore.getState().clear();
  // 시크릿을 끄고 다른 메모를 저장해도 시크릿에서 만든 것은 따라 저장되지 않는다.
  app.useSettingsStore.getState().toggleSecret();
  app.usePlaylistStore.getState().reload();
  app.useNotesStore.getState().update('n1', '고친 메모');

  assert.equal([...app.data].some(([key, value]) => `${key}${value}`.includes('비밀')), false);
  assert.deepEqual(JSON.parse(app.data.get('offcut.player.playlist')), saved);
  assert.equal(app.usePlaylistStore.getState().folder, 'D:\\공개');
  assert.equal(JSON.parse(app.data.get('offcut.player.notes'))[0].text, '고친 메모');
});

// ---------- 4. 목록 ----------

test('목록: 찾을 수 없는 항목을 지우지 않고 남기며, 다시 연결되면 살아나고, 직접 뺀 것만 사라진다', () => {
  const files = ['a', 'b', 'c'].map((name) => `E:\\영상\\${name}.mp4`);
  const app = boot();
  const list = () => app.usePlaylistStore.getState();
  list().setPlaylist('E:\\영상', files);
  const stored = app.data.get('offcut.player.playlist');

  list().applyScan('E:\\영상', null); // 드라이브 분리
  assert.deepEqual([list().files, list().missing.size], [files, 3]);
  assert.equal(app.data.get('offcut.player.playlist'), stored);
  const restarted = boot({ 'offcut.player.playlist': stored });
  assert.deepEqual(restarted.usePlaylistStore.getState().files, files);

  list().applyScan('E:\\영상', [files[0], files[2]]);
  assert.deepEqual([...list().missing], [files[1].toLowerCase()]);
  assert.equal(app.neighborOf(list(), files[0], 1), files[2], '없는 항목은 건너뛰고 재생한다');
  list().applyScan('E:\\영상', files);
  assert.equal(list().missing.size, 0);

  list().removeFile(files[1]);
  list().applyScan('E:\\영상', files);
  assert.deepEqual(list().files, [files[0], files[2]], '직접 뺀 항목은 폴더를 다시 읽어도 돌아오지 않는다');
});

test('목록: 5,000개가 넘어도 자르지 않고 저장하고 그대로 불러온다', () => {
  const files = Array.from({ length: 12_000 }, (_, i) => `D:\\긴 폴더 이름\\영상 ${i}.mp4`);
  const app = boot();
  app.usePlaylistStore.getState().setPlaylist('D:\\긴 폴더 이름', files);
  const again = boot(Object.fromEntries(app.data));
  assert.equal(again.usePlaylistStore.getState().files.length, 12_000);
  assert.equal(again.usePlaylistStore.getState().files[11_999], files[11_999]);
});

// ---------- 6. 저장 실패 · 이어보기 ----------

test('저장 실패: 화면의 메모를 잃지 않고 알리며, 다시 시도하면 그 순간의 내용을 저장한다', () => {
  const app = boot();
  app.storage.full = true;
  const id = app.useNotesStore.getState().add({ videoPath: 'D:\\a.mp4', videoId: 'x', stamp: 1, time: 1, frame: 1, text: '처음' });
  assert.equal(app.useNotesStore.getState().notes.length, 1);
  assert.deepEqual(Object.values(app.useStorageStore.getState().failed).map((f) => f.label), ['메모']);
  app.useNotesStore.getState().update(id, '고침');
  assert.equal(app.retryFailedSaves(), false);
  app.storage.full = false;
  assert.equal(app.retryFailedSaves(), true);
  assert.equal(JSON.parse(app.data.get('offcut.player.notes'))[0].text, '고침');
  assert.deepEqual(app.useStorageStore.getState().failed, {});
});

test('자막 인코딩: 고른 값을 저장해 다시 불러오고, 잘못된 값은 자동으로 돌린다', () => {
  const app = boot();
  assert.equal(app.useSettingsStore.getState().subtitleEncoding, 'auto');
  app.useSettingsStore.getState().setSubtitleEncoding('cp949');
  const again = boot(Object.fromEntries(app.data));
  assert.equal(again.useSettingsStore.getState().subtitleEncoding, 'cp949');
  again.useSettingsStore.getState().setSubtitleEncoding('bogus');
  assert.equal(again.useSettingsStore.getState().subtitleEncoding, 'auto');
});

test('이어보기: 같은 경로에 다른 영상이 놓이면 이전 위치로 가지 않는다', () => {
  const app = boot();
  const first = { path: 'D:\\a.mp4', videoId: 'v1', stamp: 1 };
  app.savePosition(first, 300, 1000);
  const saved = app.lookupPosition('d:/A.mp4');
  assert.equal(saved.position, 300);
  assert.equal(app.fitsMedia(saved, first, 1000), true);
  assert.equal(app.fitsMedia(saved, { ...first, videoId: 'v2' }, 1000), false, '길이가 같아도 다른 영상이다');
  assert.equal(app.fitsMedia(saved, { ...first, stamp: 2 }, 1000), false);
  const legacy = { position: 300, duration: 1000, updatedAt: 1 };
  assert.equal(app.fitsMedia(legacy, first, 1000.4), true);
  assert.equal(app.fitsMedia(legacy, first, 800), false);
});
