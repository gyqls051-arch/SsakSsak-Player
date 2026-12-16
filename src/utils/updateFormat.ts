function cleanVersion(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!text || text.length > 64 || [...text].some((ch) => ch < ' ' || ch === '\u007f')) return '';
  return text.replace(/^[vV](?=\d)/, '');
}

function plainText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return [...value]
    .filter((ch) => ch === '\n' || (ch >= ' ' && ch !== '\u007f'))
    .join('')
    .trim()
    .slice(0, 1000)
    .replace(/</g, '‹')
    .replace(/>/g, '›');
}

export function formatUpdateNotice(
  current: string,
  result: UpdateDecision,
  prefs?: UpdatePrefs | null,
  nowSeconds = Date.now() / 1000,
): string {
  const kind = result.kind;
  const cur = cleanVersion(current) || plainText(current);
  const lat = cleanVersion(result.latest) || plainText(result.latest);
  const tag = plainText(result.release_tag);
  const notes = plainText(result.release_notes);
  const message = plainText(result.message);
  const lines: string[] = [];

  if (kind === 'killswitch') {
    lines.push(message || '중요한 문제가 발견되어 이 버전은 사용이 중지되었습니다.');
  } else if (kind === 'force_update') {
    lines.push(message || '이 버전은 지원이 종료되었습니다. 새 버전을 설치해 주세요.');
  } else if (kind === 'new_version') {
    lines.push(message || (lat ? `새 버전 v${lat}이 있습니다.` : '새 버전이 있습니다.'));
  } else if (kind === 'manual_update') {
    if (result.required && !message.includes('지원')) {
      lines.push('이 버전은 지원이 종료되었습니다. 새 버전을 설치해 주세요.');
    }
    lines.push(message || '공식 릴리스 페이지에서 최신 버전을 직접 받아 주세요.');
  } else if (kind === 'uptodate') {
    lines.push(message || (cur ? `현재 최신 버전(${cur})을 사용 중입니다.` : '현재 최신 버전을 사용 중입니다.'));
  } else {
    lines.push(message || '업데이트 정보를 확인할 수 없습니다.');
  }

  if (cur && lat && kind !== 'uptodate') lines.push(`버전: ${cur} → ${lat}`);
  else if (lat && kind !== 'uptodate') lines.push(`새 버전: ${lat}`);
  else if (cur) lines.push(`현재 버전: ${cur}`);

  if (tag) lines.push(`릴리스 태그: ${tag}`);

  if (notes) {
    const summary = notes.length <= 500 ? notes : `${notes.slice(0, 499).trimEnd()}…`;
    lines.push('', '릴리스 노트:', summary);
  }

  if (prefs && (kind === 'new_version' || kind === 'manual_update') && !result.required) {
    const hints: string[] = [];
    if (prefs.snooze_until !== null && Number.isFinite(nowSeconds) && nowSeconds < prefs.snooze_until) {
      const days = Math.max(1, Math.ceil((prefs.snooze_until - nowSeconds) / 86_400));
      hints.push(`현재 7일 알림 보류 중입니다 (약 ${days}일 남음).`);
    }
    if (prefs.skipped_version && lat && prefs.skipped_version === lat) {
      hints.push(`이 버전(${lat})은 건너뛰기로 설정되어 있습니다.`);
    }
    if (!prefs.auto_check_enabled) hints.push('시작 시 자동 업데이트 확인이 꺼져 있습니다.');
    if (hints.length) lines.push('', ...hints.map((hint) => `※ ${hint}`));
  }

  return lines.join('\n');
}
