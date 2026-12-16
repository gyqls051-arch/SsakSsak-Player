const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mediaIdentity } = require('../electron/media-identity.js');

function workspace() {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ssakssak-media-id-')));
}

function sampleBytes(size) {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) bytes[i] = (i * 31 + 17) % 251;
  return bytes;
}

test('영상 식별값: 이름 변경과 복사본에서는 같고, 내용이 바뀌면 달라진다', async () => {
  const dir = workspace();
  const original = path.join(dir, '원본 영상.mp4');
  const renamed = path.join(dir, '이름 바뀐 영상.mp4');
  const copy = path.join(dir, '복사본 영상.mp4');
  fs.writeFileSync(original, sampleBytes(900_000));

  const first = await mediaIdentity(original);
  assert.ok(first);
  fs.renameSync(original, renamed);
  assert.equal(await mediaIdentity(renamed), first);
  fs.copyFileSync(renamed, copy);
  assert.equal(await mediaIdentity(copy), first);

  const fd = fs.openSync(copy, 'r+');
  fs.writeSync(fd, Buffer.from([255]), 0, 1, 450_000);
  fs.closeSync(fd);
  assert.notEqual(await mediaIdentity(copy), first);
});

test('영상 식별값: 작은 파일 · 빈 파일 · 없는 파일도 안전하게 처리한다', async () => {
  const dir = workspace();
  const small = path.join(dir, 'small.mp4');
  const empty = path.join(dir, 'empty.mp4');
  fs.writeFileSync(small, 'abc');
  fs.writeFileSync(empty, '');
  assert.ok(await mediaIdentity(small));
  assert.ok(await mediaIdentity(empty));
  assert.notEqual(await mediaIdentity(small), await mediaIdentity(empty));
  assert.equal(await mediaIdentity(path.join(dir, 'missing.mp4')), null);
  assert.equal(await mediaIdentity(dir), null);
});
