const { createHash } = require('node:crypto');
const fs = require('node:fs');

const SAMPLE_BYTES = 256 * 1024;

function samplePositions(size) {
  if (size <= SAMPLE_BYTES) return [0];
  const middle = Math.max(0, Math.floor(size / 2 - SAMPLE_BYTES / 2));
  const end = size - SAMPLE_BYTES;
  return [...new Set([0, middle, end])];
}

async function mediaIdentity(filePath) {
  let handle = null;
  try {
    const st = await fs.promises.stat(filePath);
    if (!st.isFile()) return null;
    handle = await fs.promises.open(filePath, 'r');
    const hash = createHash('sha256');
    hash.update(String(st.size));
    for (const position of samplePositions(st.size)) {
      const length = Math.min(SAMPLE_BYTES, st.size - position);
      hash.update(String(position));
      if (length > 0) {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, position);
        hash.update(buffer.subarray(0, bytesRead));
      }
    }
    return `${st.size}:${hash.digest('hex')}`;
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

module.exports = { mediaIdentity };
