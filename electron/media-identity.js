const { createHash } = require('node:crypto');
const fs = require('node:fs');

const SAMPLE_BYTES = 256 * 1024;
const COMPARE_CHUNK_BYTES = 1024 * 1024;
const IDENTITY_TIMEOUT_MS = 10_000;
const COMPARE_TIMEOUT_MS = 60_000;

const STOPPED = Symbol('stopped');

// 시간이 지나거나 취소되면 STOPPED 로 끝나는 제한. 느린 디스크의 read 하나가 돌아오지 않아도
// 기다리는 쪽은 바로 풀려난다 (남은 read 는 뒤에서 끝난 뒤 파일을 닫는다).
function createLimit(timeoutMs, signal) {
  let stopped = !!signal?.aborted;
  let stop;
  const done = new Promise((resolve) => {
    stop = () => {
      stopped = true;
      resolve(STOPPED);
    };
  });
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener('abort', stop, { once: true });
  if (stopped) stop();
  return {
    get stopped() { return stopped; },
    race: (promise) => Promise.race([promise, done]),
    clear: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    },
  };
}

function samplePositions(size) {
  if (size <= SAMPLE_BYTES) return [0];
  const middle = Math.max(0, Math.floor(size / 2 - SAMPLE_BYTES / 2));
  const end = size - SAMPLE_BYTES;
  return [...new Set([0, middle, end])];
}

async function readSamples(filePath, limit) {
  let handle = null;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const st = await handle.stat();
    if (!st.isFile()) return null;
    const hash = createHash('sha256');
    hash.update(String(st.size));
    for (const position of samplePositions(st.size)) {
      if (limit.stopped) return null;
      const length = Math.min(SAMPLE_BYTES, st.size - position);
      hash.update(String(position));
      if (length > 0) {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, position);
        hash.update(buffer.subarray(0, bytesRead));
      }
    }
    return { videoId: `${st.size}:${hash.digest('hex')}`, stamp: Math.round(st.mtimeMs) };
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

/**
 * 영상의 후보 식별값. 크기와 세 구간 표본만 보므로 '같을 수 있다'는 뜻일 뿐이며, 이 값만으로
 * 다른 경로의 기록을 옮기면 안 된다 (compareMedia 또는 사용자 확인이 필요하다).
 * 읽지 못했거나 시간이 지나거나 취소되면 null.
 */
async function mediaIdentity(filePath, { timeoutMs = IDENTITY_TIMEOUT_MS, signal } = {}) {
  const limit = createLimit(timeoutMs, signal);
  try {
    const result = await limit.race(readSamples(filePath, limit));
    return result === STOPPED ? null : result;
  } finally {
    limit.clear();
  }
}

async function compareAll(first, second, limit) {
  const handles = [];
  try {
    for (const file of [first, second]) handles.push(await fs.promises.open(file, 'r'));
    const [a, b] = handles;
    const [sa, sb] = await Promise.all([a.stat({ bigint: true }), b.stat({ bigint: true })]);
    if (!sa.isFile() || !sb.isFile()) return 'missing';
    if (sa.size !== sb.size) return 'different';
    if (sa.ino !== 0n && sa.ino === sb.ino && sa.dev === sb.dev) return 'same';
    const left = Buffer.allocUnsafe(COMPARE_CHUNK_BYTES);
    const right = Buffer.allocUnsafe(COMPARE_CHUNK_BYTES);
    for (let position = 0; position < Number(sa.size);) {
      if (limit.stopped) return 'unknown';
      const [ra, rb] = await Promise.all([
        a.read(left, 0, left.length, position),
        b.read(right, 0, right.length, position),
      ]);
      const length = Math.min(ra.bytesRead, rb.bytesRead);
      if (length === 0) return 'unknown'; // 읽는 사이 파일이 줄었다
      if (left.compare(right, 0, length, 0, length) !== 0) return 'different';
      position += length;
      // 재생이 쓰는 디스크를 독차지하지 않도록 조각마다 잠깐 쉰다.
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    // 비교하는 사이 덧붙거나 다시 쓰였으면 같다고 말하지 않는다.
    const [ea, eb] = await Promise.all([a.stat({ bigint: true }), b.stat({ bigint: true })]);
    const unchanged = ea.size === sa.size && eb.size === sb.size && ea.mtimeNs === sa.mtimeNs && eb.mtimeNs === sb.mtimeNs;
    return unchanged ? 'same' : 'unknown';
  } catch (error) {
    return ['ENOENT', 'ENOTDIR', 'ENODEV', 'ENXIO'].includes(error.code) ? 'missing' : 'unknown';
  } finally {
    await Promise.all(handles.map((handle) => handle.close().catch(() => {})));
  }
}

/**
 * 두 파일의 내용을 끝까지 비교한다.
 * same · different · missing(한쪽이 없음) · unknown(시간 초과 · 취소 · 읽기 실패)
 */
async function compareMedia(first, second, { timeoutMs = COMPARE_TIMEOUT_MS, signal } = {}) {
  const limit = createLimit(timeoutMs, signal);
  try {
    const result = await limit.race(compareAll(first, second, limit));
    return result === STOPPED ? 'unknown' : result;
  } finally {
    limit.clear();
  }
}

module.exports = { compareMedia, mediaIdentity };
