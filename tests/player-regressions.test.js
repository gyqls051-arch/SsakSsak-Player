const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'src', 'App.tsx'), 'utf8');
const capturesSource = fs.readFileSync(path.join(root, 'src', 'components', 'CapturesTab.tsx'), 'utf8');
const ipcSource = fs.readFileSync(path.join(root, 'electron', 'ipc.js'), 'utf8');
const mpvSource = fs.readFileSync(path.join(root, 'electron', 'mpv-controller.js'), 'utf8');
const windowsSource = fs.readFileSync(path.join(root, 'electron', 'windows.js'), 'utf8');
const autoHideSource = fs.readFileSync(path.join(root, 'src', 'hooks', 'useAutoHideUI.ts'), 'utf8');

test('P1: 파일 하나를 열어도 폴더 목록을 지우지 않고, 폴더 목록은 첫 자동 재생 전에 저장한다', () => {
  const start = appSource.indexOf('const openTarget = useCallback(');
  const end = appSource.indexOf('const performOpenRef = useRef(performOpen);');
  assert.ok(start >= 0 && end > start);
  const opening = appSource.slice(start, end);
  assert.ok(opening.includes('await window.offcut.mpv.open(target)'), 'mpv.open 호출을 찾는다');
  assert.equal(/usePlaylistStore|setPlaylist|\.clear\(\)/.test(opening), false, '목록은 사용자가 직접 지울 때만 지운다');
  const folder = appSource.slice(appSource.indexOf('const openFolder = useCallback('), appSource.indexOf('const openPlaylistFile = useCallback('));
  assert.match(folder, /openFolderList\(\{/, '앞 영상이 깨져도 목록을 먼저 저장하는 공용 흐름을 쓴다');
  assert.match(folder, /save: \(folder, files\) => usePlaylistStore\.getState\(\)\.setPlaylist\(folder, files\)/);
  assert.match(folder, /showFailure\('폴더의 영상을 열지 못했어요'/);
});

test('P2: 파일을 바꾸기 직전 현재 위치를 저장하고 저장된 재생 설정을 먼저 적용한다', () => {
  const checkpoint = appSource.indexOf('await checkpointPosition();');
  const applyPrefs = appSource.indexOf('await applyPlaybackPrefs();');
  const openCall = appSource.indexOf('const result = await window.offcut.mpv.open(target);');
  assert.ok(checkpoint > 0);
  assert.ok(applyPrefs > checkpoint);
  assert.ok(openCall > applyPrefs);
  assert.match(appSource, /getProperty\('time-pos'\)/);
  assert.match(mpvSource, /case 'seek': \{[\s\S]*await this\._refreshPosition\(\)/);
  assert.match(mpvSource, /case 'frameStep': \{[\s\S]*await this\._refreshPosition\(\)/);
});

test('P5: 사라진 캡처 파일은 오류 표시를 하고 드래그 실패를 조용히 삼키지 않는다', () => {
  assert.match(capturesSource, /onError=\{\(\) => markMissing\(c\.id\)\}/);
  assert.match(capturesSource, /캡처 파일을 찾을 수 없어요/);
  assert.match(capturesSource, /startDrag\(c\.path\)\.catch/);
  assert.match(ipcSource, /캡처 파일을 찾을 수 없습니다/);
});

test('P4: 내용이 같으면 새 경로로 다시 연결하고, 같은 경로의 예전 기록은 확인 없이 붙이지 않는다', () => {
  // 동작은 review-fixes-ui.test.js 가 실제 저장소로 확인한다. 여기서는 화면이 그 규칙만 쓰는지 본다.
  const start = appSource.indexOf('const settleMedia = useCallback(');
  const end = appSource.indexOf('// ---- Handlers ----');
  assert.ok(start >= 0 && end > start);
  const settle = appSource.slice(start, end);
  assert.match(settle, /await reconcileRecords\(\{/);
  assert.match(settle, /compare: \(previous\) => window\.offcut\.compareMedia\(previous\)/);
  assert.match(settle, /askConfirm\(/);
  assert.equal(appSource.includes('.relink('), false, '확인을 거치지 않고 직접 옮기지 않는다');
});

test('P6: mpv 임베딩 창은 Chromium 이 덧칠하지 않도록 투명하게 만든다', () => {
  const videoWindow = windowsSource.slice(
    windowsSource.indexOf('state.videoWindow = new BrowserWindow({'),
    windowsSource.indexOf('// Intentionally no loadURL'),
  );
  assert.match(videoWindow, /transparent:\s*true/);
  assert.match(videoWindow, /backgroundColor:\s*'#00000000'/);
});

test('P7: 전체 화면 재생 UI는 mpv 창과 겹치지 않게 높이를 비워 둔다', () => {
  assert.match(appSource, /const fullscreenChrome = isFullscreen && !hideUI/);
  assert.match(appSource, /bottom:\s*fullscreenChrome \? controlbarHeight : 0/);
  assert.match(appSource, /top:\s*noticeRow \|\| fullscreenChrome \? 52 : 0/);
  assert.match(appSource, /fullscreenChrome}-\$\{controlbarHeight\}/);
});

test('P8: 일시정지를 풀면 전체 화면 UI 숨김 타이머가 다시 시작된다', () => {
  assert.match(autoHideSource, /\}, \[filename, paused\]\);/);
  assert.match(autoHideSource, /if \(!usePlayerStore\.getState\(\)\.paused\) \{\s*timerRef\.current = window\.setTimeout/);
});

test('P9: 파일 드롭 안내가 뜨는 동안 mpv 창을 숨긴다', () => {
  assert.match(appSource, /setOverlayActive\(overlayOpen \|\| dragOver\)/);
});

test('P10: Electron 45에서는 MIME ClipboardItem으로 이미지를 클립보드에 쓴다', () => {
  const helperStart = ipcSource.indexOf('async function writeClipboardImage');
  assert.ok(helperStart >= 0, '클립보드 이미지 helper가 있다');
  const helperEnd = ipcSource.indexOf('// Copy the current frame', helperStart);
  const helper = ipcSource.slice(helperStart, helperEnd);
  assert.match(helper, /new ClipboardItem\(\{\s*'image\/png':/);
  assert.match(helper, /await clipboard\.write\(\[item\]\)/);
  assert.ok(
    helper.indexOf("typeof clipboard.write === 'function'") < helper.indexOf("typeof clipboard.writeImage === 'function'"),
    'Electron 45 API를 레거시 writeImage보다 먼저 사용한다',
  );
  assert.match(ipcSource, /capture:copyCurrent[\s\S]*await writeClipboardImage\(img\)/);
  assert.match(ipcSource, /capture:copyFile[\s\S]*await writeClipboardImage\(img\)/);
});

test('P11: 컨택트 시트는 다른 출처 이미지를 canvas에 올리지 않고 검증된 data URL을 쓴다', () => {
  const exportStart = capturesSource.indexOf('async function exportContactSheet');
  const exportEnd = capturesSource.indexOf('export default function CapturesTab', exportStart);
  assert.ok(exportStart >= 0 && exportEnd > exportStart);
  const contactSheet = capturesSource.slice(exportStart, exportEnd);
  assert.match(contactSheet, /capture\.readDataUrl\(c\.path\)/);
  assert.equal(contactSheet.includes('captureUrl('), false, 'offcut-cap 이미지를 canvas에 직접 그리면 tainted 상태가 된다');
  assert.match(ipcSource, /capture:readDataUrl[\s\S]*isPathInsideCaptureDir\(canonical\)/);
  assert.match(ipcSource, /capture:readDataUrl[\s\S]*MAX_CAPTURE_IMAGE_BYTES/);
  assert.match(ipcSource, /capture:readDataUrl[\s\S]*PNG\/JPG 캡처만 읽을 수 있습니다/);
});

test('P12: IPC 거절은 Error 로 바꿔 보내고 캡처는 mpv 전에 쓰기 가능을 직접 확인한다', () => {
  const handleStart = ipcSource.indexOf('function secureHandle');
  const handleEnd = ipcSource.indexOf('function createCoalescingRunner', handleStart);
  assert.ok(handleStart >= 0 && handleEnd > handleStart);
  const secure = ipcSource.slice(handleStart, handleEnd);
  assert.match(secure, /asError\(cause\)/, 'Error 가 아닌 거절이 IPC 경계를 넘으면 안 된다');
  const asErrorStart = ipcSource.indexOf('function asError');
  assert.ok(asErrorStart >= 0 && asErrorStart < handleStart);
  assert.match(ipcSource.slice(asErrorStart, handleStart), /errmessage/);
  const captureStart = ipcSource.indexOf("secureHandle('capture:now'");
  const captureEnd = ipcSource.indexOf("secureHandle('capture:copyCurrent'", captureStart);
  const capture = ipcSource.slice(captureStart, captureEnd);
  const probe = capture.indexOf("fs.promises.open(tempPath, 'w')");
  const shot = capture.indexOf('m.screenshotToFile(tempPath)');
  assert.ok(probe > 0 && shot > probe, '쓰기 시험이 mpv 호출보다 먼저여야 원인을 알 수 있다');
});

test('포장: 작업 표시줄 ID 는 설치 ID 와 같고, 기본 파일 연결은 덮어쓰지 않고 OpenWithProgids 로만 등록한다', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const main = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  const nsh = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
  assert.equal(pkg.build.appId, 'com.ssaksaak.player');
  assert.ok(main.includes(`setAppUserModelId('${pkg.build.appId}')`));
  assert.ok(!/app\.setName\(/.test(main));
  assert.equal(pkg.build.fileAssociations, undefined, 'electron-builder fileAssociations 는 확장자 기본값을 덮어쓰므로 쓰지 않는다');
  assert.match(nsh, /WriteRegNone SHELL_CONTEXT "Software\\Classes\\\.\$\{EXT\}\\OpenWithProgids" "Ssgkimchi\.SsakPlayer\.\$\{EXT\}"/);
  assert.doesNotMatch(nsh, /WriteRegStr\s+SHELL_CONTEXT\s+"Software\\Classes\\\.\$\{EXT\}"/);
});

test('자막 인코딩: 선택된 외부 자막이 있을 때만 다시 읽는다', () => {
  const start = appSource.indexOf('const handleSubtitleEncoding = useCallback(');
  const end = appSource.indexOf('// 영상 위 휠', start);
  assert.ok(start >= 0 && end > start);
  const handler = appSource.slice(start, end);
  assert.match(handler, /getTracks\(\)\.catch\(\(\) => \[\]\)/);
  assert.match(handler, /if \(tracks\.some\(\(t\) => t\.type === 'sub' && t\.external && t\.selected\)\) \{\s*await window\.offcut\.mpv\.command\('reloadSubs'\);/);
});

test('포장: 글꼴은 앱 안에서 읽고 라이선스를 함께 담는다', () => {
  const css = fs.readFileSync(path.join(root, 'src', 'index.css'), 'utf8');
  assert.doesNotMatch(css, /https?:\/\//);
  assert.match(css, /PretendardVariable\.woff2/);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const brand = pkg.build.extraResources.find((entry) => entry.from === 'resources/brand');
  assert.ok(brand.filter.includes('Pretendard-OFL.txt'));
});

test('메모 SRT: 메모 안의 빈 줄 때문에 뒤의 내용이나 다음 자막이 사라지지 않는다', () => {
  const ts = require('typescript');
  const source = appSource.slice(appSource.indexOf('function srtTimecode('), appSource.indexOf('/** 이 안에 식별값이'));
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
  const build = new Function('formatTime', `${outputText}; return buildNotesContent;`)(String);
  const srt = build('srt', [{ time: 1, text: '첫 줄\n\n \n둘째 줄\n' }, { time: 5, text: ' \n' }]);
  assert.deepEqual(srt.trimEnd().split('\n\n'), [
    '1\n00:00:01,000 --> 00:00:04,000\n첫 줄\n둘째 줄',
    '2\n00:00:05,000 --> 00:00:08,000\n메모',
  ]);
});
