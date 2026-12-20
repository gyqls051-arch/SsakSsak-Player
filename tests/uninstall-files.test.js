// 설치본 제거: 설치한 파일만 지우고 사용자가 설치 폴더에 넣어 둔 것은 남긴다. 빌드 기록도 함께 시험한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { assertAllListed, listAppFiles, renderAppFilesNsh } = require('../scripts/nsis-app-files.js');
const { renderVideoExtensionsNsh, videoExtensions } = require('../scripts/nsis-video-extensions.js');
const { afterAllArtifactBuild } = require('../scripts/build-hooks.js');

const root = path.join(__dirname, '..');
const BUILDER_INCLUDE = path.join(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'include');
const writeExtsNsh = (dir) => {
  const file = path.join(dir, 'video-extensions.nsh');
  fs.writeFileSync(file, String.fromCharCode(0xfeff) + renderVideoExtensionsNsh());
  return file;
};
const PRODUCT = '싹싹플레이어';
const LEGACY_PRODUCT = '싹싹김치 플레이어';
const LEGACY_EXE = `${LEGACY_PRODUCT}.exe`;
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
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const { build } = pkg;
  assert.equal(build.nsis.include, 'build/installer.nsh');
  // 설정 폴더(name) · appId · 설치 파일 이름은 그대로라 기존 설정과 업데이트 주소가 유지된다.
  assert.equal(pkg.name, 'ssaksaak-kimchi-player');
  assert.equal(build.appId, 'com.ssaksaak.player');
  assert.equal(build.nsis.artifactName, 'SsakSsak-Player-Setup.${ext}');
  // 화면 · 실행 파일 · 작업 관리자 제품 이름 · 바로가기 · 앱 목록 이름은 모두 싹싹플레이어다.
  assert.equal(build.productName, PRODUCT);
  assert.equal(build.nsis.shortcutName, PRODUCT);
  assert.equal(build.nsis.uninstallDisplayName, PRODUCT, '앱 목록 이름에 버전 숫자를 붙이지 않는다');
  const nsh = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
  assert.equal(build.fileAssociations, undefined, '기본 파일 연결을 덮어쓰는 electron-builder fileAssociations 는 쓰지 않는다');
  assert.match(
    nsh,
    /!macro customHeader[\s\S]*!pragma warning disable 6029[\s\S]*Name "싹싹플레이어" "싹싹플레이어"[\s\S]*BrandingText "싹싹플레이어 \$\{VERSION\}"[\s\S]*!pragma warning default 6029/,
  );
  assert.match(nsh, /!macro ssakRemoveLegacyShortcut LINK[\s\S]*ssakMatchShortcutTarget "\$\{LINK\}" "\$INSTDIR\\\$\{SSAK_LEGACY_EXE_NAME\}"[\s\S]*Delete "\$\{LINK\}"/);
  assert.match(nsh, /!macro customInstall[\s\S]*ssakRemoveLegacyShortcut "\$DESKTOP\\\$\{SSAK_LEGACY_SHORTCUT_NAME\}\.lnk"[\s\S]*ssakRemoveLegacyShortcut "\$SMPROGRAMS\\\$\{SSAK_LEGACY_SHORTCUT_NAME\}\.lnk"/);
  assert.match(nsh, /!macro customInstall[\s\S]*ssakRepointShortcut "\$DESKTOP\\\$\{SSAK_PRODUCT_NAME\}\.lnk" "\$INSTDIR\\\$\{SSAK_LEGACY_EXE_NAME\}"[\s\S]*ssakRepointShortcut "\$SMPROGRAMS\\\$\{SSAK_PRODUCT_NAME\}\.lnk"/);
  assert.match(nsh, /!macro ssakDeleteOldExeIfOurs FILE[\s\S]*ssakReadProductName "\$\{FILE\}"[\s\S]*\$R9 == "\$\{SSAK_PRODUCT_NAME\}"[\s\S]*\$R9 == "\$\{SSAK_LEGACY_PRODUCT_NAME\}"[\s\S]*Delete "\$\{FILE\}"/);
  assert.match(nsh, /!define SSAK_LEGACY_EXE_NAME "싹싹김치 플레이어\.exe"/);
  assert.match(nsh, /!define SSAK_LEGACY_UNINSTALL_NAME "Uninstall 싹싹김치 플레이어\.exe"/);
  assert.match(nsh, /!insertmacro ssakRegisterVideoExtensions/);
  assert.match(nsh, /!insertmacro ssakUnregisterVideoExtensions/);
  assert.match(nsh, /!insertmacro ssakCleanLegacyVideoExtensions/);
  const exts = videoExtensions();
  for (const ext of ['3gp', 'ogv']) assert.ok(exts.includes(ext), ext);
  const extsNsh = renderVideoExtensionsNsh();
  for (const ext of exts) {
    assert.ok(extsNsh.includes(`!insertmacro ssakRegisterOpenWith "${ext}"`), ext);
    assert.ok(extsNsh.includes(`!insertmacro ssakUnregisterOpenWith "${ext}"`), ext);
    assert.ok(extsNsh.includes(`!insertmacro ssakCleanLegacyExt "${ext}"`), ext);
  }
  assert.doesNotMatch(nsh, /WriteRegStr\s+SHELL_CONTEXT\s+"Software\\Classes\\\.\$\{EXT\}"/);
  // 경로를 따옴표 없는 명령 문자열에 이어 붙여 실행하지 않는다.
  assert.doesNotMatch(nsh, /^\s*(Exec|ExecWait|ExecShell)\b/im);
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
  const extsNsh = writeExtsNsh(work);

  // 레지스트리 · 바로가기 없이 customRemoveFiles 만 실행하는 작은 프로그램.
  const exe = path.join(work, 'remove.exe');
  const script = `
Unicode true
OutFile "${exe}"
RequestExecutionLevel user
SilentInstall silent
!addincludedir "${BUILDER_INCLUDE}"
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
    env: { ...process.env, NSISDIR: nsisDir, SSAKSSAK_APP_FILES_NSH: nsh, SSAKSSAK_VIDEO_EXTS_NSH: extsNsh },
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
  const extsNsh = writeExtsNsh(work);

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
!addincludedir "${BUILDER_INCLUDE}"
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
    env: { ...process.env, NSISDIR: nsisDir, SSAKSSAK_APP_FILES_NSH: nsh, SSAKSSAK_VIDEO_EXTS_NSH: extsNsh },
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

test('옛 이름 정리: 우리 옛 실행 파일만 지우고, 옛 실행 파일을 가리키는 바로가기만 새 실행 파일로 바꾼다', { skip: !makensis && 'makensis 가 없다' }, (t) => {
  const work = temp(t);
  const nsisDir = path.dirname(path.dirname(makensis));
  const resourcesDir = path.join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache', 'nsis', 'nsis-resources-3.4.1', 'plugins', 'x86-unicode');
  const app = path.join(work, 'app');
  fs.mkdirSync(app);
  const nsh = path.join(work, 'app-files.nsh');
  fs.writeFileSync(nsh, String.fromCharCode(0xfeff) + renderAppFilesNsh(app, PRODUCT));
  const extsNsh = writeExtsNsh(work);
  const ourExe = path.join(app, `${PRODUCT}.exe`);
  put(app, [`${PRODUCT}.exe`]);

  const stub = (name, productName) => {
    const out = path.join(work, name);
    const lines = [
      'Unicode true',
      `Name "stub"`,
      `OutFile "${out}"`,
      'RequestExecutionLevel user',
      'SilentInstall silent',
    ];
    if (productName !== null) {
      lines.push(
        'VIProductVersion "0.3.1.0"',
        `VIAddVersionKey "ProductName" "${productName}"`,
        `VIAddVersionKey "FileDescription" "${productName}"`,
        'VIAddVersionKey "FileVersion" "0.3.1"',
        'VIAddVersionKey "ProductVersion" "0.3.1"',
        'VIAddVersionKey "CompanyName" "싹싹김치"',
        'VIAddVersionKey "LegalCopyright" "Copyright"',
      );
    }
    lines.push('Section', 'SectionEnd', '');
    execFileSync(makensis, ['-WX', '-INPUTCHARSET', 'UTF8', '-'], {
      input: lines.join('\n'),
      cwd: work,
      env: { ...process.env, NSISDIR: nsisDir },
    });
    return out;
  };
  const place = (dirName, source, targetName) => {
    const dir = path.join(work, dirName);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(source, path.join(dir, targetName));
    return path.join(dir, targetName);
  };
  const oursOld = place('ours-old', stub('our-old.exe', LEGACY_PRODUCT), LEGACY_EXE);
  const oursNew = place('ours-new', stub('our-new.exe', PRODUCT), LEGACY_EXE);
  const foreign = place('foreign', stub('foreign.exe', '다른 프로그램'), LEGACY_EXE);
  const noVersion = place('no-version', stub('no-version.exe', null), LEGACY_EXE);
  const oldExe = path.join(app, LEGACY_EXE);
  fs.copyFileSync(stub('old-exe.exe', LEGACY_PRODUCT), oldExe);
  const otherExe = path.join(work, 'other.exe');
  fs.copyFileSync(stub('other-stub.exe', '다른 프로그램'), otherExe);

  const links = path.join(work, 'links');
  fs.mkdirSync(links);
  const link = (name) => path.join(links, name);
  const checker = path.join(work, 'check-legacy.exe');
  const resultFile = path.join(work, 'result.txt');
  const script = `
Unicode true
Name "checker"
OutFile "${checker}"
RequestExecutionLevel user
SilentInstall silent
!addplugindir /x86-unicode "${resourcesDir}"
!addincludedir "${BUILDER_INCLUDE}"
!include LogicLib.nsh
!include FileFunc.nsh
!define VERSION "0.3.1"
Var appExe
!include "${path.join(root, 'build', 'installer.nsh')}"
!define APP_ID "com.ssaksaak.player"
Section
  StrCpy $appExe "${ourExe}"
  StrCpy $INSTDIR "${app}"

  CreateShortCut "${link('current-from-old.lnk')}" "${oldExe}"
  CreateShortCut "${link('legacy-from-old.lnk')}" "${oldExe}"
  CreateShortCut "${link('legacy-from-other.lnk')}" "${otherExe}"
  CreateShortCut "${link('current-from-other.lnk')}" "${otherExe}"

  !insertmacro ssakRepointShortcut "${link('current-from-old.lnk')}" "${oldExe}"
  !insertmacro ssakRepointShortcut "${link('current-from-other.lnk')}" "${oldExe}"
  Push $R8
  StrCpy $R8 "0"
  !insertmacro ssakRemoveLegacyShortcut "${link('legacy-from-old.lnk')}"
  !insertmacro ssakRemoveLegacyShortcut "${link('legacy-from-other.lnk')}"
  Pop $R8

  !insertmacro ssakDeleteOldExeIfOurs "${oursOld}"
  !insertmacro ssakDeleteOldExeIfOurs "${oursNew}"
  !insertmacro ssakDeleteOldExeIfOurs "${foreign}"
  !insertmacro ssakDeleteOldExeIfOurs "${noVersion}"

  FileOpen $R0 "${resultFile}" w
  !insertmacro ssakMatchShortcutTarget "${link('current-from-old.lnk')}" "${ourExe}" $R9
  FileWrite $R0 "repointed=$R9$\\n"
  !insertmacro ssakMatchShortcutTarget "${link('current-from-other.lnk')}" "${otherExe}" $R9
  FileWrite $R0 "otherKept=$R9$\\n"
  \${if} \${FileExists} "${link('legacy-from-old.lnk')}"
    StrCpy $R9 "exists"
  \${else}
    StrCpy $R9 "gone"
  \${endif}
  FileWrite $R0 "legacyFromOld=$R9$\\n"
  \${if} \${FileExists} "${link('legacy-from-other.lnk')}"
    StrCpy $R9 "exists"
  \${else}
    StrCpy $R9 "gone"
  \${endif}
  FileWrite $R0 "legacyFromOther=$R9$\\n"
  \${if} \${FileExists} "${oursOld}"
    StrCpy $R9 "kept"
  \${else}
    StrCpy $R9 "deleted"
  \${endif}
  FileWrite $R0 "oursOld=$R9$\\n"
  \${if} \${FileExists} "${oursNew}"
    StrCpy $R9 "kept"
  \${else}
    StrCpy $R9 "deleted"
  \${endif}
  FileWrite $R0 "oursNew=$R9$\\n"
  \${if} \${FileExists} "${foreign}"
    StrCpy $R9 "kept"
  \${else}
    StrCpy $R9 "deleted"
  \${endif}
  FileWrite $R0 "foreign=$R9$\\n"
  \${if} \${FileExists} "${noVersion}"
    StrCpy $R9 "kept"
  \${else}
    StrCpy $R9 "deleted"
  \${endif}
  FileWrite $R0 "noVersion=$R9$\\n"
  FileClose $R0
SectionEnd
`;
  execFileSync(makensis, ['-WX', '-INPUTCHARSET', 'UTF8', '-'], {
    input: script,
    cwd: work,
    env: { ...process.env, NSISDIR: nsisDir, SSAKSSAK_APP_FILES_NSH: nsh, SSAKSSAK_VIDEO_EXTS_NSH: extsNsh },
  });
  const run = spawnSync(checker, [], { windowsVerbatimArguments: true });
  assert.equal(run.status, 0);
  const actual = Object.fromEntries(
    fs.readFileSync(resultFile, 'utf8').trim().split(/\r?\n/).map((line) => line.split('=')),
  );
  assert.deepEqual(actual, {
    repointed: '1',
    otherKept: '1',
    legacyFromOld: 'gone',
    legacyFromOther: 'exists',
    oursOld: 'deleted',
    oursNew: 'deleted',
    foreign: 'kept',
    noVersion: 'kept',
  });
});

test('실행 중 검사: 새 이름과 옛 이름(싹싹김치 플레이어.exe)을 모두 검사하는 매크로가 실제 NSIS 로 컴파일된다', { skip: !makensis && 'makensis 가 없다' }, (t) => {
  const work = temp(t);
  const app = path.join(work, 'app');
  fs.mkdirSync(app);
  const nsh = path.join(work, 'app-files.nsh');
  fs.writeFileSync(nsh, String.fromCharCode(0xfeff) + renderAppFilesNsh(app, PRODUCT));
  const extsNsh = writeExtsNsh(work);
  const out = path.join(work, 'check-running.exe');
  const nsisDir = path.dirname(path.dirname(makensis));
  const script = `
Unicode true
Name "checker"
OutFile "${out}"
RequestExecutionLevel user
SilentInstall silent
!addincludedir "${BUILDER_INCLUDE}"
!include LogicLib.nsh
!include FileFunc.nsh
!define APP_EXECUTABLE_FILENAME "${PRODUCT}.exe"
!define PRODUCT_NAME "${PRODUCT}"
!define PRODUCT_FILENAME "${PRODUCT}"
!define VERSION "0.3.1"
!define APP_ID "com.ssaksaak.player"
Var updated
!macro _isUpdated _a _b _t _f
  StrCmp $updated "1" \`\${_t}\` \`\${_f}\`
!macroend
!define isUpdated \`"" isUpdated ""\`
LangString appRunning 1033 "running"
LangString appCannotBeClosed 1033 "cannot close"
LangString appClosing 1033 "closing"
!include "${path.join(root, 'build', 'installer.nsh')}"
!include "allowOnlyOneInstallerInstance.nsh"
Section
  ReadEnvStr $updated SSAK_TEST_UPDATED
  StrCpy $ssakLegacyVideoFile "0"
  StrCpy $INSTDIR "${app}"
  !insertmacro CHECK_APP_RUNNING
SectionEnd
`;
  execFileSync(makensis, ['-WX', '-INPUTCHARSET', 'UTF8', '-'], {
    input: script,
    cwd: work,
    env: { ...process.env, NSISDIR: nsisDir, SSAKSSAK_APP_FILES_NSH: nsh, SSAKSSAK_VIDEO_EXTS_NSH: extsNsh },
  });
  assert.ok(fs.existsSync(out));
  const source = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
  assert.match(source, /!macro customCheckAppRunning[\s\S]*!insertmacro _CHECK_APP_RUNNING[\s\S]*SSAK_LEGACY_EXE_NAME/);
  assert.match(source, /!insertmacro FIND_PROCESS "\$\{SSAK_LEGACY_EXE_NAME\}" \$R0/);
  assert.match(source, /!insertmacro KILL_PROCESS "\$\{SSAK_LEGACY_EXE_NAME\}" 0/);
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
