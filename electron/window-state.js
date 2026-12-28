'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function visibleOnDisplay(bounds, display) {
  const area = display?.workArea || display?.bounds;
  if (!area) return false;
  const width = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
  const height = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
  return width >= Math.min(100, bounds.width) && height >= Math.min(100, bounds.height);
}

const TITLEBAR_HEIGHT = 52;

function titleOnDisplay(bounds, display) {
  const area = display?.workArea || display?.bounds;
  if (!area) return false;
  const width = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
  const height = Math.min(bounds.y + TITLEBAR_HEIGHT, area.y + area.height) - Math.max(bounds.y, area.y);
  return width > 0 && height >= 8;
}

function validateWindowState(raw, displays, { minWidth = 720, minHeight = 480 } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const width = finiteNumber(raw.width);
  const height = finiteNumber(raw.height);
  const x = finiteNumber(raw.x);
  const y = finiteNumber(raw.y);
  if (width === null || height === null || x === null || y === null) return null;
  const bounds = {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
  if (bounds.width < minWidth || bounds.height < minHeight || bounds.width > 10_000 || bounds.height > 10_000) return null;
  if (!Array.isArray(displays) || !displays.some((display) => visibleOnDisplay(bounds, display))) return null;
  // 위쪽 모니터를 뺀 뒤 제목 줄만 화면 밖에 남으면 창을 끌어 내릴 수 없다.
  if (!displays.some((display) => titleOnDisplay(bounds, display))) return null;
  return { ...bounds, maximized: raw.maximized === true };
}

function loadWindowState(filePath, displays, options) {
  try {
    const st = fs.lstatSync(filePath);
    if (!st.isFile() || st.size > 16_384) return null;
    return validateWindowState(JSON.parse(fs.readFileSync(filePath, 'utf8')), displays, options);
  } catch {
    return null;
  }
}

function saveWindowState(filePath, bounds) {
  const payload = {
    x: Math.round(Number(bounds.x)),
    y: Math.round(Number(bounds.y)),
    width: Math.round(Number(bounds.width)),
    height: Math.round(Number(bounds.height)),
    maximized: bounds.maximized === true,
  };
  if (![payload.x, payload.y, payload.width, payload.height].every(Number.isFinite)) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
  );
  let fd = null;
  try {
    fd = fs.openSync(tempPath, 'wx');
    fs.writeSync(fd, `${JSON.stringify(payload)}\n`, null, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (closeError) { void closeError; }
    }
    try { fs.unlinkSync(tempPath); } catch (unlinkError) { void unlinkError; }
    throw error;
  }
}

module.exports = { loadWindowState, saveWindowState, validateWindowState, visibleOnDisplay };
