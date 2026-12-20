// 설치본: 현재 사용자용 기본 설치·제거, 파일 연결, 옛 이름 바로가기·실행 파일 정리, 빌드 기록.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { renderVideoExtensionsNsh, videoExtensions } = require('../scripts/nsis-video-extensions.js');
const { afterAllArtifactBuild } = require('../scripts/build-hooks.js');

const root = path.join(__dirname, '..');
const BUILDER_INCLUDE = path.join(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'include');
const PRODUCT = '싹싹플레이어';
const LEGACY_PRODUCT = '싹싹김치 플레이어';
const LEGACY_EXE = `${LEGACY_PRODUCT}.exe`;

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
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

test('설치 설정: 현재 사용자 한 가지, 폴더 고르기 없음, 기본 제거, 필요한 정리만 남긴다', () => {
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
  // INSTALLER-RECIPE: 현재 사용자용 한 가지, 설치 폴더 고르기 없음, 권한 상승 없음.
  assert.equal(build.nsis.oneClick, false);
  assert.equal(build.nsis.perMachine, false);
  assert.equal(build.nsis.allowElevation, false);
  assert.equal(build.nsis.allowToChangeInstallationDirectory, false);
  // 파일 목록 생성은 없앴고, 묶은 bin 확인(afterPack)과 화면 이름 · 빌드 기록은 남긴다.
  assert.equal(build.afterPack, 'scripts/build-hooks.js');
  assert.match(fs.readFileSync(path.join(root, 'scripts', 'build-hooks.js'), 'utf8'), /async function afterPack[\s\S]*-VerifyOnly[\s\S]*resources.*bin/);
  assert.equal(build.afterSign, 'scripts/build-hooks.js');
  assert.equal(build.afterAllArtifactBuild, 'scripts/build-hooks.js');
  assert.equal(fs.existsSync(path.join(root, 'scripts', 'nsis-app-files.js')), false);

  const nsh = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
  assert.equal(build.fileAssociations, undefined, '기본 파일 연결을 덮어쓰는 electron-builder fileAssociations 는 쓰지 않는다');
  assert.match(nsh, /!macro customInstallMode\s+StrCpy \$isForceCurrentInstall "1"\s+!macroend/);
  assert.match(
    nsh,
    /!macro customInit[\s\S]*ReadRegStr \$0 HKLM "\$\{UNINSTALL_REGISTRY_KEY\}" UninstallString[\s\S]*ReadRegStr \$1 HKLM "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation[\s\S]*MessageBox MB_OK\|MB_ICONINFORMATION\|MB_SETFOREGROUND "예전에 모든 사용자용으로 설치한 싹싹플레이어가 있어요\.[^"]*" \/SD IDOK[\s\S]*SetErrorLevel \$\{SSAK_EXIT_PER_MACHINE\}[\s\S]*Quit/,
  );
  assert.match(nsh, /!define SSAK_EXIT_PER_MACHINE 5/);
  // 새 설치에서 가끔 System.dll 0xc0000005: electron-builder 가 새 설치 위치를 정할 때 8192자를 읽는 줄을 피한다.
  assert.match(nsh, /!macro preInit[\s\S]*ReadRegStr \$0 HKCU "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation[\s\S]*\$\{If\} \$0 == ""[\s\S]*WriteRegStr HKCU "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation "\$LOCALAPPDATA\\Programs\\\$\{APP_FILENAME\}"[\s\S]*StrCpy \$ssakTempInstallKey "1"/);
  assert.match(nsh, /!macro customInit\s+\$\{If\} \$ssakTempInstallKey == "1"\s+DeleteRegValue HKCU "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation\s+DeleteRegKey \/ifempty HKCU "\$\{INSTALL_REGISTRY_KEY\}"/);
  // UAC 로 올라간 실행만 옛 제거기를 부르기 전에 막는다: 토큰 TokenElevationType(18) 값 2. 못 읽으면 관리자일 때만. 토큰 핸들은 닫는다.
  const elev = nsh.match(/!macro SSAK_BLOCK_UAC_ELEVATED EXIT_CODE[\s\S]*?!macroend/)[0];
  assert.match(elev, /OpenProcessToken\(p r2, i 8, \*p \.r3\)/);
  assert.match(elev, /GetTokenInformation\(p r3, i 18, \*i \.r5, i 4,/);
  assert.match(elev, /CloseHandle\(p r3\)/);
  assert.match(elev, /\$5 == "0"\s+\$\{AndIf\} \$\{UAC_IsAdmin\}\s+StrCpy \$5 "2"/);
  assert.match(elev, /\$\{If\} \$5 == "2"[\s\S]*관리자 권한 없이 설치해 주세요\. 설치 파일을 그냥 두 번 누르면 돼요\.[\s\S]*SetErrorLevel \$\{EXIT_CODE\}[\s\S]*Quit/);
  assert.equal(nsh.replace(elev, '').includes('UAC_IsAdmin'), false);
  assert.match(nsh, /!macro customInit[\s\S]*?!insertmacro SSAK_BLOCK_UAC_ELEVATED \$\{SSAK_EXIT_PER_MACHINE\}\s[\s\S]*ReadRegStr \$0 HKLM/);
  assert.match(nsh, /!macro customInit[\s\S]*GetParameters[\s\S]*GetOptions\} \$0 "\/allusers"[\s\S]*SetErrorLevel \$\{SSAK_EXIT_PER_MACHINE\}[\s\S]*Quit/);
  assert.match(
    nsh,
    /!macro customHeader[\s\S]*!pragma warning disable 6029[\s\S]*Name "싹싹플레이어" "싹싹플레이어"[\s\S]*BrandingText "싹싹플레이어 \$\{VERSION\}"[\s\S]*!pragma warning default 6029/,
  );
  // 걷어 낸 조각: 파일 목록 include, 제거 목록, 넓게 프로세스를 끄는 실행 중 검사.
  for (const gone of ['customRemoveFiles', 'customCheckAppRunning', 'ssakStashFile', 'ssakRejectReparse', 'SSAKSSAK_APP_FILES_NSH', 'FIND_PROCESS', 'KILL_PROCESS']) {
    assert.equal(nsh.includes(gone), false, `${gone} 는 없어야 한다`);
  }
  // 남긴 정리: 옛 이름 바로가기·실행 파일, 파일 연결.
  assert.match(nsh, /!macro ssakRemoveLegacyShortcut LINK[\s\S]*ssakMatchShortcutTarget "\$\{LINK\}" "\$INSTDIR\\\$\{SSAK_LEGACY_EXE_NAME\}"[\s\S]*Delete "\$\{LINK\}"/);
  assert.match(nsh, /!macro customInstall[\s\S]*ssakRemoveLegacyShortcut "\$DESKTOP\\\$\{SSAK_LEGACY_SHORTCUT_NAME\}\.lnk"[\s\S]*ssakRemoveLegacyShortcut "\$SMPROGRAMS\\\$\{SSAK_LEGACY_SHORTCUT_NAME\}\.lnk"/);
  assert.match(nsh, /!macro customInstall[\s\S]*ssakRepointShortcut "\$DESKTOP\\\$\{SSAK_PRODUCT_NAME\}\.lnk" "\$INSTDIR\\\$\{SSAK_LEGACY_EXE_NAME\}"[\s\S]*ssakRepointShortcut "\$SMPROGRAMS\\\$\{SSAK_PRODUCT_NAME\}\.lnk"/);
  assert.match(nsh, /!macro ssakDeleteOldExeIfOurs FILE[\s\S]*ssakReadProductName "\$\{FILE\}"[\s\S]*\$R9 == "\$\{SSAK_PRODUCT_NAME\}"[\s\S]*\$R9 == "\$\{SSAK_LEGACY_PRODUCT_NAME\}"[\s\S]*Delete "\$\{FILE\}"/);
  assert.match(nsh, /!define SSAK_LEGACY_EXE_NAME "싹싹김치 플레이어\.exe"/);
  assert.match(nsh, /!define SSAK_LEGACY_UNINSTALL_NAME "Uninstall 싹싹김치 플레이어\.exe"/);
  assert.match(nsh, /!insertmacro ssakCleanLegacyVideoFile/);
  assert.match(nsh, /!insertmacro ssakRegisterVideoExtensions/);
  assert.match(nsh, /!insertmacro ssakUnregisterVideoExtensions/);
  assert.match(nsh, /!insertmacro ssakCleanLegacyVideoExtensions/);
  // 확장자 목록은 media-extensions.json 한 곳에서 만들어 build/video-extensions.nsh 에 둔다.
  assert.ok(nsh.includes('!include "${__FILEDIR__}\\video-extensions.nsh"'));
  const exts = videoExtensions();
  for (const ext of ['3gp', 'ogv']) assert.ok(exts.includes(ext), ext);
  const generated = fs.readFileSync(path.join(root, 'build', 'video-extensions.nsh'), 'utf8');
  assert.equal(generated, String.fromCharCode(0xfeff) + renderVideoExtensionsNsh(), 'npm run nsis:extensions 로 다시 만든다');
  for (const ext of exts) {
    assert.ok(generated.includes(`!insertmacro ssakRegisterOpenWith "${ext}"`), ext);
    assert.ok(generated.includes(`!insertmacro ssakUnregisterOpenWith "${ext}"`), ext);
    assert.ok(generated.includes(`!insertmacro ssakCleanLegacyExt "${ext}"`), ext);
  }
  assert.doesNotMatch(nsh, /WriteRegStr\s+SHELL_CONTEXT\s+"Software\\Classes\\\.\$\{EXT\}"/);
  // 경로를 따옴표 없는 명령 문자열에 이어 붙여 실행하지 않는다.
  assert.doesNotMatch(nsh, /^\s*(Exec|ExecWait|ExecShell)\b/im);

  // 전자 electron-builder 템플릿: 우리 매크로가 없으므로 기본 제거(RMDir /r)와 기본 실행 중 검사를 쓴다.
  const template = fs.readFileSync(path.join(root, 'node_modules/app-builder-lib/templates/nsis/uninstaller.nsh'), 'utf8');
  assert.match(template, /!ifmacrodef customRemoveFiles\s+!insertmacro customRemoveFiles\s+!else[\s\S]*RMDir \/r \$INSTDIR\s+!endif/);
  const running = fs.readFileSync(path.join(BUILDER_INCLUDE, 'allowOnlyOneInstallerInstance.nsh'), 'utf8');
  assert.match(running, /!ifmacrodef customCheckAppRunning\s+!insertmacro customCheckAppRunning\s+!else\s+!insertmacro IS_POWERSHELL_AVAILABLE\s+!insertmacro _CHECK_APP_RUNNING\s+!endif/);
});

// electron-builder 가 받아 둔 makensis. 없으면(새 CI 등) 실행 시험만 건너뛴다.
function findMakensis() {
  const cache = path.join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache');
  if (process.platform !== 'win32' || !fs.existsSync(cache)) return null;
  const found = fs.readdirSync(cache, { recursive: true }).find((name) => /nsis-3[^\\]*\\Bin\\makensis\.exe$/i.test(name));
  return found ? path.join(cache, found) : null;
}
const makensis = findMakensis();
const nsisDir = makensis ? path.dirname(path.dirname(makensis)) : null;
const compile = (work, input) => execFileSync(makensis, ['-WX', '-INPUTCHARSET', 'UTF8', '-'], {
  input,
  cwd: work,
  env: { ...process.env, NSISDIR: nsisDir },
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
  compile(work, script);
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
  const resourcesDir = path.join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache', 'nsis', 'nsis-resources-3.4.1', 'plugins', 'x86-unicode');
  const app = path.join(work, 'app');
  fs.mkdirSync(app);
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
    compile(work, lines.join('\n'));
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
  compile(work, script);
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

test('현재 사용자 고정: electron-builder 의 검사 이름(customInstallmode)에 우리 매크로가 잡힌다', { skip: !makensis && 'makensis 가 없다' }, (t) => {
  const nsh = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
  const macro = nsh.match(/!macro customInstallMode[\s\S]*?!macroend/)[0];
  const template = fs.readFileSync(path.join(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'multiUserUi.nsh'), 'utf8');
  // 템플릿이 쓰는 이름 그대로 검사하고 부른다(대소문자가 달라도 같은 매크로여야 한다).
  assert.match(template, /!ifmacrodef customInstallmode\s+!insertmacro customInstallMode/);
  const work = temp(t);
  const run = (check) => compile(work, `
Unicode true
Name "t"
OutFile "${path.join(work, 't.exe')}"
SilentInstall silent
Var isForceCurrentInstall
${macro}
!ifmacrodef ${check}
  Section
    !insertmacro customInstallMode
    StrCmp $isForceCurrentInstall "1" +2
      Abort
  SectionEnd
!else
  !error "macro not seen"
!endif
`);
  run('customInstallmode');
  assert.throws(() => run('customInstallModeX'), /macro not seen/);
});

test('빌드 기록: 이번 빌드가 설치 파일을 만들었을 때만 쓴다', async (t) => {
  const out = temp(t);
  const installer = path.join(out, 'SsakSsak-Player-Setup.exe');
  put(out, ['SsakSsak-Player-Setup.exe', 'win-unpacked/LICENSE']);
  const info = path.join(out, 'build-info.json');
  fs.writeFileSync(info, '이전 기록');

  for (const artifactPaths of [[], undefined, [path.join(out, 'other.exe'), `${installer}.blockmap`]]) {
    assert.deepEqual(await afterAllArtifactBuild({ outDir: out, artifactPaths }), []);
    assert.equal(fs.readFileSync(info, 'utf8'), '이전 기록');
  }
  await afterAllArtifactBuild({ outDir: out, artifactPaths: [installer] });
  assert.match(JSON.parse(fs.readFileSync(info, 'utf8')).commit, /^[0-9a-f]{40}$/);
});
