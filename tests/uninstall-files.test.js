// 설치본 제거: 설치한 파일만 지우고 사용자가 설치 폴더에 넣어 둔 것은 남긴다. 빌드 기록도 함께 시험한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { assertAllListed, listAppFiles, renderAppFilesNsh } = require('../scripts/nsis-app-files.js');
const { afterAllArtifactBuild } = require('../scripts/build-hooks.js');

const root = path.join(__dirname, '..');
const PRODUCT = '싹싹김치 플레이어';
const APP_FILES = [
  `${PRODUCT}.exe`, 'LICENSE', 'locales/ko.pak', 'resources/app.asar', 'resources/bin/mpv.exe',
  'resources/app.asar.unpacked/node_modules/a/$b & c.node',
];
const ADDED = ['resources/app-update.yml', 'resources/elevate.exe', 'uninstallerIcon.ico', `Uninstall ${PRODUCT}.exe`];

function temp(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ssakssak-설치-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(dir, names, text = 'app') {
  for (const name of names) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
}
const win = (name) => name.replaceAll('/', '\\');

test('제거 목록: 포장한 파일을 하나씩 지우고, 폴더는 안쪽부터 비어 있을 때만 지운다', (t) => {
  const app = temp(t);
  put(app, APP_FILES);
  fs.mkdirSync(path.join(app, '빈 폴더'));
  const nsh = renderAppFilesNsh(app, PRODUCT);

  const deleted = [...nsh.matchAll(/^ {2}Delete "\$INSTDIR\\(.+)"$/gm)].map((m) => m[1]);
  assert.deepEqual(deleted.sort(), [...APP_FILES, ...ADDED].map((n) => win(n).replace('$', '$$$$')).sort());

  const removed = [...nsh.matchAll(/^ {2}RMDir "\$INSTDIR\\?(.*)"$/gm)].map((m) => m[1]);
  assert.equal(removed.at(-1), '', '설치 폴더 자체는 마지막에');
  assert.ok(removed.includes('빈 폴더'));
  for (const dir of removed.slice(0, -1)) {
    const parent = dir.includes('\\') ? dir.slice(0, dir.lastIndexOf('\\')) : '';
    assert.ok(removed.indexOf(parent) > removed.indexOf(dir), `${dir} 는 ${parent || '$INSTDIR'} 보다 먼저`);
  }

  // 정션 검사는 설치 폴더부터 바깥 → 안쪽 순서로 모든 폴더에 한다.
  const checked = [...nsh.matchAll(/ssakRejectReparse "\$INSTDIR\\?(.*)"$/gm)].map((m) => m[1]);
  assert.deepEqual(checked, ['', ...removed.slice(0, -1).reverse()]);

  // 통째로 지우는 명령과 와일드카드 삭제가 어디에도 없다.
  const script = `${nsh}\n${fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8')}`.replace(/^\s*#.*$/gm, '');
  assert.doesNotMatch(script, /RMDir\s+\/r/i);
  assert.doesNotMatch(script, /Delete\s+"[^"]*[*?]/i);

  assertAllListed(app, nsh);
  put(app, ['resources/나중에 생긴 파일']);
  assert.throws(() => assertAllListed(app, nsh), /나중에 생긴 파일/);
  assert.equal(listAppFiles(app).files.length, APP_FILES.length + 1);
});

test('제거 설정: package.json 과 electron-builder 템플릿이 사용자 정의 제거를 쓴다', () => {
  const { build } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(build.nsis.include, 'build/installer.nsh');
  // productName · appId · artifactName 은 설정 폴더와 설치 경로 유지를 위해 그대로 둔다.
  assert.equal(build.productName, PRODUCT);
  assert.equal(build.appId, 'com.ssaksaak.player');
  assert.equal(build.nsis.artifactName, 'SsakSsak-Player-Setup.${ext}');
  // 사용자에게 보이는 바로가기 · 프로그램 목록 이름은 싹싹플레이어를 쓴다.
  assert.equal(build.nsis.shortcutName, '싹싹플레이어');
  assert.equal(build.nsis.uninstallDisplayName, '싹싹플레이어 ${version}');
  const nsh = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
  assert.equal(build.fileAssociations, undefined, '기본 파일 연결을 덮어쓰는 electron-builder fileAssociations 는 쓰지 않는다');
  assert.match(
    nsh,
    /!macro customHeader[\s\S]*!pragma warning disable 6029[\s\S]*Name "싹싹플레이어" "싹싹플레이어"[\s\S]*BrandingText "싹싹플레이어 \$\{VERSION\}"[\s\S]*!pragma warning default 6029/,
  );
  assert.match(nsh, /!macro ssakRemoveLegacyShortcut LINK[\s\S]*!insertmacro ssakMatchShortcutTarget "\$\{LINK\}" "\$appExe"[\s\S]*Delete "\$\{LINK\}"/);
  assert.match(nsh, /!macro customInstall[\s\S]*!insertmacro ssakRemoveLegacyShortcut "\$DESKTOP\\싹싹김치 플레이어\.lnk"[\s\S]*!insertmacro ssakRemoveLegacyShortcut "\$SMPROGRAMS\\싹싹김치 플레이어\.lnk"/);
  for (const ext of ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'ts', 'mts', 'm2ts', 'mpg', 'mpeg']) {
    assert.match(nsh, new RegExp(`!insertmacro ssakRegisterOpenWith "${ext}"`));
    assert.match(nsh, new RegExp(`!insertmacro ssakUnregisterOpenWith "${ext}"`));
  }
  assert.doesNotMatch(nsh, /WriteRegStr\s+SHELL_CONTEXT\s+"Software\\Classes\\\.\$\{EXT\}"/);
  const template = fs.readFileSync(path.join(root, 'node_modules/app-builder-lib/templates/nsis/uninstaller.nsh'), 'utf8');
  // 이 매크로가 있으면 기본 동작(RMDir /r $INSTDIR)은 !else 쪽이라 컴파일되지 않는다.
  assert.match(template, /!ifmacrodef customRemoveFiles\s+!insertmacro customRemoveFiles\s+!else[\s\S]*RMDir \/r \$INSTDIR\s+!endif/);
});

// electron-builder 가 받아 둔 makensis. 없으면(새 CI 등) 실행 시험만 건너뛴다.
function findMakensis() {
  const cache = path.join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache');
  if (process.platform !== 'win32' || !fs.existsSync(cache)) return null;
  const found = fs.readdirSync(cache, { recursive: true }).find((name) => /nsis-3[^\\]*\\Bin\\makensis\.exe$/i.test(name));
  return found ? path.join(cache, found) : null;
}
const makensis = findMakensis();

test('제거 실행: 실제 NSIS 로 만든 제거기가 사용자 파일을 남기고, 업데이트 중 막히면 되돌린다', { skip: !makensis && 'makensis 가 없다' }, (t) => {
  const work = temp(t);
  const app = path.join(work, 'app');
  put(app, APP_FILES);
  const nsh = path.join(work, 'app-files.nsh');
  fs.writeFileSync(nsh, String.fromCharCode(0xfeff) + renderAppFilesNsh(app, PRODUCT));

  // 레지스트리 · 바로가기 없이 customRemoveFiles 만 실행하는 작은 프로그램.
  const exe = path.join(work, 'remove.exe');
  const script = `
Unicode true
OutFile "${exe}"
RequestExecutionLevel user
SilentInstall silent
!include LogicLib.nsh
!include FileFunc.nsh
Var updated
!macro _isUpdated _a _b _t _f
  StrCmp $updated "1" \`\${_t}\` \`\${_f}\`
!macroend
!define isUpdated \`"" isUpdated ""\`
!define VERSION "0.3.1"
Name "${PRODUCT}"
!include "${path.join(root, 'build', 'installer.nsh')}"
!insertmacro customHeader
Section
  ReadEnvStr $updated SSAK_TEST_UPDATED
  !insertmacro customRemoveFiles
SectionEnd
`;
  const nsisDir = path.dirname(path.dirname(makensis));
  execFileSync(makensis, ['-WX', '-INPUTCHARSET', 'UTF8', '-'], {
    input: script,
    cwd: work,
    env: { ...process.env, NSISDIR: nsisDir, SSAKSSAK_APP_FILES_NSH: nsh },
  });

  const USER_FILES = ['내 영상.mp4', 'my-tool.exe', 'resources/메모.txt', 'resources/bin/다른도구.exe', '내 폴더/a.txt'];
  const install = () => {
    const dir = path.join(work, `설치 ${fs.readdirSync(work).length}`);
    put(dir, [...APP_FILES, ...ADDED]);
    return dir;
  };
  const run = (dir, updated) => spawnSync(exe, [`/D=${dir}`], {
    windowsVerbatimArguments: true,
    env: { ...process.env, SSAK_TEST_UPDATED: updated ? '1' : '0' },
  }).status;
  const files = (dir) => listAppFiles(dir).files;
  // 정션이 섞인 폴더용: 정션 안까지 포함한 모든 이름.
  const allNames = (dir) => fs.readdirSync(dir, { recursive: true }).sort();

  for (const updated of [false, true]) {
    const mixed = install();
    put(mixed, USER_FILES, 'mine');
    assert.equal(run(mixed, updated), 0);
    assert.deepEqual(files(mixed), USER_FILES.map(win).sort());
    for (const name of USER_FILES) assert.equal(fs.readFileSync(path.join(mixed, name), 'utf8'), 'mine');
    assert.ok(!fs.existsSync(path.join(mixed, 'locales')), '비게 된 앱 폴더는 지운다');

    const clean = install();
    assert.equal(run(clean, updated), 0);
    assert.ok(!fs.existsSync(clean), '앱 파일만 있었으면 설치 폴더까지 사라진다');
  }

  // 설치 폴더나 그 안의 폴더가 정션이면 제거 · 업데이트 모두 한 개도 지우지 않고 멈춘다.
  for (const updated of [false, true]) {
    for (const linked of ['', 'locales', 'resources', 'resources/bin', 'resources/app.asar.unpacked/node_modules']) {
      const dir = install();
      put(dir, USER_FILES, 'mine');
      const outside = path.join(work, `바깥 ${fs.readdirSync(work).length}`);
      const inside = path.join(dir, linked);
      fs.renameSync(inside, outside);
      fs.symlinkSync(outside, inside, 'junction');
      const all = () => [files(outside), linked ? allNames(dir) : []];
      const before = all();
      assert.ok(before[0].length > 0);
      assert.equal(run(dir, updated), 2, `${linked || '설치 폴더'} 정션`);
      assert.deepEqual(all(), before);
      assert.ok(fs.lstatSync(inside).isSymbolicLink());
      fs.unlinkSync(inside);
    }
  }

  // 앱 파일 하나가 사용 중이면 업데이트를 멈추고 모두 제자리에 되돌린다.
  const busy = install();
  put(busy, USER_FILES, 'mine');
  const before = files(busy);
  const locked = path.join(busy, 'resources', 'bin', 'mpv.exe');
  const status = execFileSync('pwsh', ['-NoProfile', '-Command', `
    $lock = [IO.File]::Open('${locked}', 'Open', 'Read', 'None')
    try { $p = Start-Process -FilePath '${exe}' -ArgumentList '/D=${busy}' -Wait -PassThru; $p.ExitCode } finally { $lock.Dispose() }`,
  ], { env: { ...process.env, SSAK_TEST_UPDATED: '1' }, encoding: 'utf8' }).trim();
  assert.notEqual(status, '0');
  assert.deepEqual(files(busy), before);
});

test('옛 바로가기 정리: 대상이 우리 실행 파일인 바로가기만 일치로 판정하고 나머지는 남긴다', { skip: !makensis && 'makensis 가 없다' }, (t) => {
  const work = temp(t);
  const app = path.join(work, "O'Brien (test)");
  const otherDir = path.join(work, 'other');
  const ourExe = path.join(app, `${PRODUCT}.exe`);
  const sameNameOtherExe = path.join(otherDir, `${PRODUCT}.exe`);
  const otherExe = path.join(otherDir, 'other.exe');
  put(app, [`${PRODUCT}.exe`]);
  put(otherDir, [`${PRODUCT}.exe`, 'other.exe']);
  const nsh = path.join(work, 'app-files.nsh');
  fs.writeFileSync(nsh, String.fromCharCode(0xfeff) + renderAppFilesNsh(app, PRODUCT));

  const linksDir = path.join(work, 'links');
  fs.mkdirSync(linksDir);
  const corruptLnk = path.join(linksDir, 'corrupt.lnk');
  fs.writeFileSync(corruptLnk, 'not a real shortcut');
  const dirLnk = path.join(linksDir, 'folder.lnk');
  fs.mkdirSync(dirLnk);

  const checker = path.join(work, 'check-links.exe');
  const resultFile = path.join(work, 'result.txt');
  const script = `
Unicode true
OutFile "${checker}"
RequestExecutionLevel user
SilentInstall silent
!include LogicLib.nsh
!include FileFunc.nsh
!define VERSION "0.3.1"
!include "${path.join(root, 'build', 'installer.nsh')}"
Section
  CreateShortCut "${path.join(linksDir, 'ours.lnk')}" "${ourExe}"
  CreateShortCut "${path.join(linksDir, 'other.lnk')}" "${otherExe}"
  CreateShortCut "${path.join(linksDir, 'same-name-other-dir.lnk')}" "${sameNameOtherExe}"

  FileOpen $R0 "${resultFile}" w
  !insertmacro ssakMatchShortcutTarget "${path.join(linksDir, 'ours.lnk')}" "${ourExe}" $R9
  FileWrite $R0 "ours=$R9$\\n"
  !insertmacro ssakMatchShortcutTarget "${path.join(linksDir, 'other.lnk')}" "${ourExe}" $R9
  FileWrite $R0 "other=$R9$\\n"
  !insertmacro ssakMatchShortcutTarget "${path.join(linksDir, 'same-name-other-dir.lnk')}" "${ourExe}" $R9
  FileWrite $R0 "sameNameOtherDir=$R9$\\n"
  !insertmacro ssakMatchShortcutTarget "${corruptLnk}" "${ourExe}" $R9
  FileWrite $R0 "corrupt=$R9$\\n"
  !insertmacro ssakMatchShortcutTarget "${dirLnk}" "${ourExe}" $R9
  FileWrite $R0 "folder=$R9$\\n"
  !insertmacro ssakMatchShortcutTarget "${path.join(linksDir, 'missing.lnk')}" "${ourExe}" $R9
  FileWrite $R0 "missing=$R9$\\n"
  FileClose $R0
SectionEnd
`;
  const nsisDir = path.dirname(path.dirname(makensis));
  execFileSync(makensis, ['-WX', '-INPUTCHARSET', 'UTF8', '-'], {
    input: script,
    cwd: work,
    env: { ...process.env, NSISDIR: nsisDir, SSAKSSAK_APP_FILES_NSH: nsh },
  });
  const run = spawnSync(checker, [], { windowsVerbatimArguments: true });
  assert.equal(run.status, 0);
  const actual = Object.fromEntries(
    fs.readFileSync(resultFile, 'utf8').trim().split(/\r?\n/).map((line) => line.split('=')),
  );
  assert.deepEqual(actual, {
    ours: '1',
    other: '0',
    sameNameOtherDir: '0',
    corrupt: '0',
    folder: '0',
    missing: '0',
  });
});

test('빌드 기록: 이번 빌드가 설치 파일을 만들었을 때만 쓴다', async (t) => {
  const out = temp(t);
  const installer = path.join(out, 'SsakSsak-Player-Setup.exe');
  put(out, ['SsakSsak-Player-Setup.exe', 'win-unpacked/LICENSE']);
  fs.writeFileSync(path.join(out, 'app-files.nsh'), renderAppFilesNsh(path.join(out, 'win-unpacked'), PRODUCT));
  const info = path.join(out, 'build-info.json');
  fs.writeFileSync(info, '이전 기록');

  for (const artifactPaths of [[], undefined, [path.join(out, 'other.exe'), `${installer}.blockmap`]]) {
    assert.deepEqual(await afterAllArtifactBuild({ outDir: out, artifactPaths }), []);
    assert.equal(fs.readFileSync(info, 'utf8'), '이전 기록');
  }
  await afterAllArtifactBuild({ outDir: out, artifactPaths: [installer] });
  assert.match(JSON.parse(fs.readFileSync(info, 'utf8')).commit, /^[0-9a-f]{40}$/);

  // 제거 목록에 없는 파일이 담긴 설치본은 기록하지 않고 실패한다.
  put(out, ['win-unpacked/unlisted.dll']);
  await assert.rejects(afterAllArtifactBuild({ outDir: out, artifactPaths: [installer] }), /unlisted\.dll/);
});
