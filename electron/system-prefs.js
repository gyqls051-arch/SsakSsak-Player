const { execFile } = require('node:child_process');
const path = require('node:path');

// 윈도우 기본값. 레지스트리를 읽지 못해도 이 값으로 동작한다.
const DEFAULT_DOUBLE_CLICK_MS = 500;
const MIN_DOUBLE_CLICK_MS = 100;
const MAX_DOUBLE_CLICK_MS = 5000; // GetDoubleClickTime 의 최대값

/** reg query 결과에서 DoubleClickSpeed(ms)를 읽는다. 없거나 이상하면 null. */
function parseDoubleClickTime(output) {
  const match = /^\s*DoubleClickSpeed\s+\S+\s+(\d+)\s*$/im.exec(String(output || ''));
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  return Math.max(MIN_DOUBLE_CLICK_MS, Math.min(MAX_DOUBLE_CLICK_MS, value));
}

/** 제어판의 마우스 더블클릭 시간(ms). Windows 레지스트리에서 한 번 읽는다. */
function getDoubleClickTime() {
  if (process.platform !== 'win32') return Promise.resolve(DEFAULT_DOUBLE_CLICK_MS);
  const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  return new Promise((resolve) => {
    execFile(
      reg,
      ['query', 'HKCU\\Control Panel\\Mouse', '/v', 'DoubleClickSpeed'],
      { encoding: 'utf8', windowsHide: true, timeout: 2000, maxBuffer: 64 * 1024 },
      (error, stdout) => {
        resolve(error ? DEFAULT_DOUBLE_CLICK_MS : (parseDoubleClickTime(stdout) ?? DEFAULT_DOUBLE_CLICK_MS));
      },
    );
  });
}

module.exports = { DEFAULT_DOUBLE_CLICK_MS, parseDoubleClickTime, getDoubleClickTime };
