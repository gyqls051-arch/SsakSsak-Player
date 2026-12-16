const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compareMedia, mediaIdentity } = require('../electron/media-identity.js');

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

  const idOf = async (file) => (await mediaIdentity(file)).videoId;
  const first = await idOf(original);
  assert.ok(first);
  fs.renameSync(original, renamed);
  assert.equal(await idOf(renamed), first);
  fs.copyFileSync(renamed, copy);
  assert.equal(await idOf(copy), first);

  const fd = fs.openSync(copy, 'r+');
  fs.writeSync(fd, Buffer.from([255]), 0, 1, 450_000);
  fs.closeSync(fd);
  assert.notEqual(await idOf(copy), first);
});

test('영상 식별값: 작은 파일 · 빈 파일 · 없는 파일도 안전하게 처리한다', async () => {
  const dir = workspace();
  const small = path.join(dir, 'small.mp4');
  const empty = path.join(dir, 'empty.mp4');
  fs.writeFileSync(small, 'abc');
  fs.writeFileSync(empty, '');
  assert.ok(await mediaIdentity(small));
  assert.ok(await mediaIdentity(empty));
  assert.notEqual((await mediaIdentity(small)).videoId, (await mediaIdentity(empty)).videoId);
  assert.equal(await mediaIdentity(path.join(dir, 'missing.mp4')), null);
  assert.equal(await mediaIdentity(dir), null);
});

// 머리 · 가운데 · 끝 표본은 같고 그 사이만 다른 파일. 표본만 보면 같은 영상으로 보인다.
function lookalikes(dir) {
  const first = path.join(dir, 'A.avi');
  const second = path.join(dir, 'B.avi');
  const bytes = sampleBytes(3_000_000);
  fs.writeFileSync(first, bytes);
  bytes[700_000] ^= 0xff;
  fs.writeFileSync(second, bytes);
  return { first, second };
}

test('내용 비교: 표본이 같아도 사이가 다르면 다른 영상이고, 복사본은 끝까지 읽어 같다고 한다', async () => {
  const { first, second } = lookalikes(workspace());
  assert.equal((await mediaIdentity(first)).videoId, (await mediaIdentity(second)).videoId, '시험 자료는 표본이 겹쳐야 한다');
  assert.equal(await compareMedia(first, second), 'different');
  const copy = `${first}.copy`;
  fs.copyFileSync(first, copy);
  assert.equal(await compareMedia(first, copy), 'same');
  assert.equal(await compareMedia(first, `${first}.없음`), 'missing');
});

test('내용 비교와 식별: 응답 없는 디스크에서도 시간 제한과 취소로 바로 풀려난다', async (t) => {
  const { first, second } = lookalikes(workspace());
  const { open } = fs.promises;
  const waiting = [];
  t.mock.method(fs.promises, 'open', async (...args) => {
    const handle = await open(...args);
    const { read } = handle;
    handle.read = async (...readArgs) => {
      await new Promise((resolve) => waiting.push(resolve));
      return read.apply(handle, readArgs);
    };
    return handle;
  });
  const started = Date.now();
  assert.equal(await compareMedia(first, second, { timeoutMs: 60 }), 'unknown');
  assert.equal(await mediaIdentity(first, { timeoutMs: 60 }), null);
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 30);
  assert.equal(await compareMedia(first, second, { signal: abort.signal }), 'unknown');
  assert.ok(Date.now() - started < 3000);
  t.mock.restoreAll();
  // 멈춰 있던 읽기를 돌려보내 열린 파일이 닫히게 한다.
  for (let i = 0; i < 20; i += 1) {
    waiting.splice(0).forEach((resolve) => resolve());
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
});
