'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const SNOOZE_DAYS = 7;
const MAX_SNOOZE_DAYS = 30;
const MAX_PREFS_BYTES = 65_536;
const MAX_SNOOZE_HORIZON_SECONDS = (MAX_SNOOZE_DAYS + 1) * 86_400;

function nowSeconds() {
  return Date.now() / 1000;
}

function cleanVersion(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 64 || [...text].some((ch) => ch < ' ' || ch === '\u007f')) return null;
  return text.replace(/^[vV](?=\d)/, '') || null;
}

function cleanSnoozeUntil(value, now = nowSeconds()) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  if (!Number.isFinite(now)) return null;
  return value > now + MAX_SNOOZE_HORIZON_SECONDS ? null : value;
}

function normalizePrefs(data, now = nowSeconds()) {
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return {
    auto_check_enabled: typeof source.auto_check_enabled === 'boolean' ? source.auto_check_enabled : true,
    snooze_until: cleanSnoozeUntil(source.snooze_until, now),
    skipped_version: cleanVersion(source.skipped_version),
  };
}

function loadUpdatePrefs(filePath, now = nowSeconds()) {
  try {
    const st = fs.lstatSync(filePath);
    if (!st.isFile() || st.size > MAX_PREFS_BYTES) return normalizePrefs(null, now);
    const text = fs.readFileSync(filePath, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > MAX_PREFS_BYTES) return normalizePrefs(null, now);
    return normalizePrefs(JSON.parse(text), now);
  } catch {
    return normalizePrefs(null, now);
  }
}

function saveUpdatePrefs(filePath, prefs, now = nowSeconds()) {
  const normalized = normalizePrefs(prefs, now);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
  );
  let fd = null;
  try {
    fd = fs.openSync(tempPath, 'wx');
    fs.writeSync(fd, `${JSON.stringify(normalized, null, 2)}\n`, null, 'utf8');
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
  return normalized;
}

function setAutoCheckEnabled(filePath, enabled) {
  const prefs = loadUpdatePrefs(filePath);
  prefs.auto_check_enabled = !!enabled;
  return saveUpdatePrefs(filePath, prefs);
}

function snoozeUpdateAlerts(filePath, days = SNOOZE_DAYS, now = nowSeconds()) {
  if (typeof days !== 'number' || !Number.isFinite(days) || days < 1 || days > MAX_SNOOZE_DAYS) {
    throw new Error(`days must be between 1 and ${MAX_SNOOZE_DAYS}`);
  }
  if (!Number.isFinite(now) || now < 0) throw new Error('now must be a non-negative finite number');
  const prefs = loadUpdatePrefs(filePath, now);
  prefs.snooze_until = now + days * 86_400;
  return saveUpdatePrefs(filePath, prefs, now);
}

function skipUpdateVersion(filePath, version) {
  const prefs = loadUpdatePrefs(filePath);
  prefs.skipped_version = cleanVersion(version);
  return saveUpdatePrefs(filePath, prefs);
}

function clearUpdateSuppression(filePath) {
  const prefs = loadUpdatePrefs(filePath);
  prefs.snooze_until = null;
  prefs.skipped_version = null;
  return saveUpdatePrefs(filePath, prefs);
}

function isSnoozed(prefs, now = nowSeconds()) {
  const normalized = normalizePrefs(prefs, now);
  return normalized.snooze_until !== null && now < normalized.snooze_until;
}

function shouldAutoCheck(prefs) {
  return normalizePrefs(prefs).auto_check_enabled;
}

/** 미루거나 건너뛸 수 없는 안내인지. */
function isRequiredAlert(result) {
  return result?.kind === 'killswitch' || result?.kind === 'force_update' ||
    (result?.kind === 'manual_update' && result.required === true);
}

function shouldShowUpdateAlert(result, prefs, { manual = false, now = nowSeconds() } = {}) {
  if (!result) return false;
  if (manual) return true;
  const kind = typeof result.kind === 'string' ? result.kind : '';
  if (isRequiredAlert(result)) return true;
  if (kind !== 'new_version' && kind !== 'manual_update') return false;
  const normalized = normalizePrefs(prefs, now);
  const latest = cleanVersion(result.latest || result.latest_version || '');
  if (normalized.skipped_version && latest && normalized.skipped_version === latest) return false;
  return !isSnoozed(normalized, now);
}

module.exports = {
  MAX_SNOOZE_DAYS,
  SNOOZE_DAYS,
  cleanVersion,
  clearUpdateSuppression,
  isRequiredAlert,
  isSnoozed,
  loadUpdatePrefs,
  normalizePrefs,
  saveUpdatePrefs,
  setAutoCheckEnabled,
  shouldAutoCheck,
  shouldShowUpdateAlert,
  skipUpdateVersion,
  snoozeUpdateAlerts,
};
