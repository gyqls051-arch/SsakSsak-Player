import { usePlayerStore } from '../store/playerStore';
import { SUBTITLE_CODEPAGE, useSettingsStore } from '../store/settingsStore';

export function clampVolume(value: number): number {
  return Math.max(0, Math.min(150, Number.isFinite(value) ? value : 100));
}

export function clampSpeed(value: number): number {
  return Math.max(0.25, Math.min(4, Number.isFinite(value) ? value : 1));
}

export function setVolume(value: number): Promise<unknown> {
  const next = clampVolume(Number(value));
  return window.offcut.mpv.command('volume', next).then((result) => {
    useSettingsStore.getState().setVolume(next);
    return result;
  });
}

export function setSpeed(value: number): Promise<unknown> {
  const next = clampSpeed(Number(value));
  return window.offcut.mpv.command('speed', next).then((result) => {
    useSettingsStore.getState().setSpeed(next);
    return result;
  });
}

export function toggleMute(): Promise<unknown> {
  const next = !usePlayerStore.getState().muted;
  return window.offcut.mpv.command('mute').then((result) => {
    useSettingsStore.getState().setMuted(next);
    return result;
  });
}

export async function applyPlaybackPrefs(): Promise<void> {
  const prefs = useSettingsStore.getState();
  await Promise.allSettled([
    window.offcut.mpv.setProperty('volume', prefs.volume),
    window.offcut.mpv.setProperty('speed', prefs.speed),
    window.offcut.mpv.setProperty('mute', prefs.muted),
    window.offcut.mpv.setProperty('sub-codepage', SUBTITLE_CODEPAGE[prefs.subtitleEncoding]),
  ]);
}
