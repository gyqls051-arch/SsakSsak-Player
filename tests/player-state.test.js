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
    files: ['D:\\새폴더\\c.mp4'],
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

test('메모 · 캡처: 경로만 있던 기록은 처음 열 때 식별값을 얻고, 같은 내용은 새 경로로 다시 연결한다', () => {
  installLocalStorage({
    'offcut.player.notes': JSON.stringify([
      { id: 'n1', videoPath: 'D:\\old.mp4', time: 12, frame: 288, text: '고치기', createdAt: 1 },
    ]),
    'offcut.player.captures': JSON.stringify([
      { id: 'c1', videoPath: 'D:\\old.mp4', path: 'C:\\cap.png', time: 12, frame: 288, createdAt: 1 },
    ]),
  });
  const notesModule = loadTs(src('store', 'notesStore.ts'));
  const capturesModule = loadTs(src('store', 'captureStore.ts'));
  const notes = notesModule.useNotesStore;
  const captures = capturesModule.useCaptureStore;

  assert.equal(notes.getState().claimLegacyVideo('D:\\old.mp4', 'content-1'), 1);
  assert.equal(captures.getState().claimLegacyVideo('D:\\old.mp4', 'content-1'), 1);
  assert.equal(notes.getState().notes[0].videoId, 'content-1');
  assert.equal(captures.getState().captures[0].videoId, 'content-1');

  notes.getState().relinkVideo('D:\\new-name.mp4', 'content-1', 'content-1');
  captures.getState().relinkVideo('D:\\new-name.mp4', 'content-1', 'content-1');
  assert.equal(notes.getState().notes[0].videoPath, 'D:\\new-name.mp4');
  assert.equal(captures.getState().captures[0].videoPath, 'D:\\new-name.mp4');
  assert.equal(notes.getState().notes[0].videoId, 'content-1');

  notes.getState().relinkVideo('D:\\new-name.mp4', 'content-1', 'content-2');
  captures.getState().relinkVideo('D:\\new-name.mp4', 'content-1', 'content-2');
  assert.equal(notes.getState().notes[0].videoId, 'content-2');
  assert.equal(captures.getState().captures[0].videoId, 'content-2');

  notes.getState().clearVideo('content-2');
  captures.getState().clearVideo('content-2');
  assert.equal(notes.getState().notes.length, 0);
  assert.equal(captures.getState().captures.length, 0);
});

test('미디어 키: 식별값을 우선 쓰고 없는 예전 기록만 경로로 본다', () => {
  installLocalStorage();
  const { mediaKeyOf, matchesMedia, currentMediaKey } = loadTs(src('utils', 'mediaIdentity.ts'));
  assert.equal(mediaKeyOf({ videoPath: 'D:\\a.mp4', videoId: 'id-1' }), 'id-1');
  assert.equal(mediaKeyOf({ videoPath: 'D:\\a.mp4', videoId: null }), 'D:\\a.mp4');
  assert.equal(currentMediaKey('id-1', 'D:\\a.mp4'), 'id-1');
  assert.equal(currentMediaKey(null, 'D:\\a.mp4'), 'D:\\a.mp4');
  assert.equal(matchesMedia({ videoPath: 'D:\\a.mp4', videoId: 'id-1' }, 'id-1'), true);
  assert.equal(matchesMedia({ videoPath: 'D:\\a.mp4', videoId: 'id-1' }, 'D:\\a.mp4'), false);
});
