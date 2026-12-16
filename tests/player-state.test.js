const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadTs } = require('./ts-require.js');

const root = path.join(__dirname, '..');
const src = (...parts) => path.join(root, 'src', ...parts);

function installLocalStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  global.localStorage = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    clear: () => data.clear(),
  };
  return data;
}

test('재생 설정: 저장값이 없으면 음량 100 · 배속 1 · 음소거 해제로 시작한다', () => {
  installLocalStorage();
  const { useSettingsStore } = loadTs(src('store', 'settingsStore.ts'));
  assert.equal(useSettingsStore.getState().volume, 100);
  assert.equal(useSettingsStore.getState().speed, 1);
  assert.equal(useSettingsStore.getState().muted, false);
});

test('재생 설정: 저장된 음량 · 배속 · 음소거를 복원하고 범위 밖 값을 자른다', () => {
  const storage = installLocalStorage({
    'offcut.player.volume': '42.5',
    'offcut.player.speed': '1.5',
    'offcut.player.muted': '1',
  });
  const { useSettingsStore } = loadTs(src('store', 'settingsStore.ts'));
  assert.equal(useSettingsStore.getState().volume, 42.5);
  assert.equal(useSettingsStore.getState().speed, 1.5);
  assert.equal(useSettingsStore.getState().muted, true);

  useSettingsStore.getState().setVolume(999);
  useSettingsStore.getState().setSpeed(0.01);
  useSettingsStore.getState().setMuted(false);
  assert.equal(useSettingsStore.getState().volume, 150);
  assert.equal(useSettingsStore.getState().speed, 0.25);
  assert.equal(storage.get('offcut.player.volume'), '150');
  assert.equal(storage.get('offcut.player.speed'), '0.25');
  assert.equal(storage.get('offcut.player.muted'), '0');
});

test('폴더 재생목록: localStorage 에 저장하고 잘못된 데이터는 버린다', () => {
  const storage = installLocalStorage({
    'offcut.player.playlist': JSON.stringify({ folder: 'D:\\영상', files: ['D:\\영상\\a.mp4', 'D:\\영상\\b.mp4'] }),
  });
  const { usePlaylistStore } = loadTs(src('store', 'playlistStore.ts'));
  assert.equal(usePlaylistStore.getState().folder, 'D:\\영상');
  assert.deepEqual(usePlaylistStore.getState().files, ['D:\\영상\\a.mp4', 'D:\\영상\\b.mp4']);

  usePlaylistStore.getState().setPlaylist('D:\\새폴더', ['D:\\새폴더\\c.mp4']);
  assert.deepEqual(JSON.parse(storage.get('offcut.player.playlist')), {
    folder: 'D:\\새폴더',
    names: ['c.mp4'],
  });
  usePlaylistStore.getState().clear();
  assert.equal(storage.has('offcut.player.playlist'), false);

  installLocalStorage({ 'offcut.player.playlist': '{"folder":123,"files":"bad"}' });
  const corrupted = loadTs(src('store', 'playlistStore.ts'));
  assert.deepEqual(
    { folder: corrupted.usePlaylistStore.getState().folder, files: corrupted.usePlaylistStore.getState().files },
    { folder: null, files: [] },
  );
});

test('메모 · 캡처: 경로만 있던 예전 기록을 잃지 않고, 확인한 뒤에만 지금 영상으로 옮긴다', () => {
  installLocalStorage({
    'offcut.player.notes': JSON.stringify([
      { id: 'n1', videoPath: 'D:\\old.mp4', time: 12, frame: 288, text: '고치기', createdAt: 1 },
    ]),
    'offcut.player.captures': JSON.stringify([
      { id: 'c1', videoPath: 'D:\\old.mp4', path: 'C:\\cap.png', time: 12, frame: 288, createdAt: 1 },
    ]),
  });
  const notes = loadTs(src('store', 'notesStore.ts')).useNotesStore;
  const captures = loadTs(src('store', 'captureStore.ts')).useCaptureStore;
  const legacy = { path: 'D:\\old.mp4', videoId: null, stamp: null };
  const now = { path: 'D:\\new-name.mp4', videoId: 'content-1', stamp: 5 };
  const rows = () => [notes.getState().notes[0], captures.getState().captures[0]];

  for (const store of [notes, captures]) store.getState().identify({ ...now, path: 'D:\\old.mp4' }, 1000);
  assert.deepEqual(rows().map((r) => r.videoId), [null, null], '이번 재생 전에 만든 기록에는 식별값을 붙이지 않는다');

  for (const store of [notes, captures]) store.getState().relink(legacy, now);
  for (const row of rows()) assert.deepEqual([row.videoPath, row.videoId, row.stamp], ['D:\\new-name.mp4', 'content-1', 5]);

  for (const store of [notes, captures]) store.getState().clearVideo({ ...now, videoId: 'content-2' });
  assert.equal(rows().filter(Boolean).length, 2, '다른 영상의 기록은 지우지 않는다');
  for (const store of [notes, captures]) store.getState().clearVideo(now);
  assert.equal(rows().filter(Boolean).length, 0);
});

test('영상 구분: 경로 · 식별값 · 수정 시각이 모두 맞아야 같은 파일로 본다', () => {
  installLocalStorage();
  const { matchesMedia } = loadTs(src('utils', 'mediaIdentity.ts'));
  const item = { videoPath: 'D:\\a.mp4', videoId: 'id-1', stamp: 5 };
  const media = { path: 'd:/A.mp4', videoId: 'id-1', stamp: 5 };
  assert.equal(matchesMedia(item, media), true, '구분자와 대소문자는 가리지 않는다');
  assert.equal(matchesMedia(item, { ...media, path: 'D:\\b.mp4' }), false, '식별값이 같아도 다른 경로면 아니다');
  assert.equal(matchesMedia(item, { ...media, videoId: 'id-2' }), false);
  assert.equal(matchesMedia(item, { ...media, stamp: 6 }), false);
  assert.equal(matchesMedia(item, { ...media, videoId: null, stamp: null }), true, '식별값을 읽기 전에는 경로로 본다');
});
