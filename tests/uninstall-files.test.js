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

test('설치 설정: 현재 사용자 한 가지, 폴더 고르기 없음, 포장 목록 제거, 필요한 정리만 남긴다', () => {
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
  assert.equal(build.nsis.packElevateHelper, false, '권한을 올리지 않으므로 쓰지 않는 resources/elevate.exe 를 담지 않는다');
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
  // 걷어 낸 조각: 넓게 프로세스를 끄는 실행 중 검사.
  for (const gone of ['customCheckAppRunning', 'ssakStashFile', 'ssakRejectReparse', 'SSAKSSAK_APP_FILES_NSH', 'FIND_PROCESS', 'KILL_PROCESS']) {
    assert.equal(nsh.includes(gone), false, `${gone} 는 없어야 한다`);
  }
  // 포장 목록 제거: 기존 설치가 있거나 설치 폴더에 내용이 있으면 옛 제거기를 부르기 전에 멈추고,
  // 새 제거기는 해시가 맞는 포장 파일과 빈 포장 폴더, 자기 제거기 사본만 지운다.
  const guard = fs.readFileSync(path.join(root, 'build', 'safe-install-guard.nsh'), 'utf8');
  assert.ok(nsh.includes('!include "${__FILEDIR__}\\safe-install-guard.nsh"'));
  const customInit = nsh.match(/!macro customInit[\s\S]*?!macroend/)[0];
  assert.equal(customInit.includes('SSAK_PREPARE_INSTALL'), false, '전환 준비는 설치 확정 전 .onInit 에서 하지 않는다');
  assert.match(guard, /!macro customCheckAppRunning\s+!insertmacro IS_POWERSHELL_AVAILABLE\s+!insertmacro _CHECK_APP_RUNNING\s+!ifndef BUILD_UNINSTALLER\s+!insertmacro SSAK_PREPARE_INSTALL/);
  assert.match(nsh, /!macro customInstall[\s\S]*!insertmacro SSAK_FINISH_TRANSITION/);
  assert.match(guard, /ReadRegStr \$0 HKCU "\$\{UNINSTALL_REGISTRY_KEY\}" UninstallString/);
  assert.match(guard, /SetErrorLevel 87\s+Quit/);
  assert.match(guard, /!macro customRemoveFiles\s+!insertmacro SSAK_RUN_FILE_GUARD RemoveOwned/);
  assert.match(guard, /!macro customRemoveFiles[\s\S]*!insertmacro SSAK_DELETE_OWN_UNINSTALLER/);
  assert.ok(guard.includes('-ExecutionPolicy Bypass'));
  assert.ok(guard.includes('${StdUtils.HashFile} $R8 "SHA2-256" "$EXEPATH"'));
  const guardPs = fs.readFileSync(path.join(root, 'build', 'safe-installed-files.ps1'), 'utf8');
  assert.ok(guardPs.includes('[System.IO.Directory]::Delete($directory, $false)'));
  const hooksText = fs.readFileSync(path.join(root, 'scripts', 'build-hooks.js'), 'utf8');
  assert.match(hooksText, /files\.push\(\{ path: 'install-complete\.txt', sha256: marker \}\)/);
  assert.match(hooksText, /files\.push\(\{ path: 'uninstallerIcon\.ico', sha256: await digestFile\(INSTALLER_ICON\) \}\)/);
  assert.match(hooksText, /process\.env\.SSAK_NSIS_OWNED_FILES = filename/);
  assert.equal(nsh.includes('RMDir /r'), false, '설치 스크립트가 직접 재귀 삭제하지 않는다');
  // 남긴 정리: 옛 이름 바로가기·실행 파일, 파일 연결.
  assert.match(nsh, /!macro ssakRemoveLegacyShortcut LINK[\s\S]*ssakMatchShortcutTarget "\$\{LINK\}" "\$INSTDIR\\\$\{SSAK_LEGACY_EXE_NAME\}"[\s\S]*Delete "\$\{LINK\}"/);
  assert.match(nsh, /!macro customInstall[\s\S]*ssakRemoveLegacyShortcut "\$DESKTOP\\\$\{SSAK_LEGACY_SHORTCUT_NAME\}\.lnk"[\s\S]*ssakRemoveLegacyShortcut "\$SMPROGRAMS\\\$\{SSAK_LEGACY_SHORTCUT_NAME\}\.lnk"/);
  assert.match(nsh, /!macro customInstall[\s\S]*ssakRepointShortcut "\$DESKTOP\\\$\{SSAK_PRODUCT_NAME\}\.lnk" "\$INSTDIR\\\$\{SSAK_LEGACY_EXE_NAME\}"[\s\S]*ssakRepointShortcut "\$SMPROGRAMS\\\$\{SSAK_PRODUCT_NAME\}\.lnk"/);
  assert.match(nsh, /!macro ssakDeleteOldExeIfOursImpl FILE STRICT[\s\S]*ssakReadProductName "\$\{FILE\}"[\s\S]*\$R9 == "\$\{SSAK_PRODUCT_NAME\}"[\s\S]*\$R9 == "\$\{SSAK_LEGACY_PRODUCT_NAME\}"[\s\S]*Delete "\$\{FILE\}"/);
  assert.match(nsh, /!macro ssakDeleteOldExeIfOursStrict FILE\s+!insertmacro ssakDeleteOldExeIfOursImpl "\$\{FILE\}" "1"/);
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

  // electron-builder 템플릿: 우리 customRemoveFiles 가 있으면 기본 재귀 삭제(RMDir /r)를 건너뛴다.
  const template = fs.readFileSync(path.join(root, 'node_modules/app-builder-lib/templates/nsis/uninstaller.nsh'), 'utf8');
  assert.match(template, /!ifmacrodef customRemoveFiles\s+!insertmacro customRemoveFiles\s+!else[\s\S]*RMDir \/r \$INSTDIR\s+!endif/);
  assert.ok(nsh.includes('!macro customRemoveFiles') === false, 'customRemoveFiles 는 safe-install-guard.nsh 가 정의한다');
  const running = fs.readFileSync(path.join(BUILDER_INCLUDE, 'allowOnlyOneInstallerInstance.nsh'), 'utf8');
  assert.match(running, /!ifmacrodef customCheckAppRunning\s+!insertmacro customCheckAppRunning\s+!else\s+!insertmacro IS_POWERSHELL_AVAILABLE\s+!insertmacro _CHECK_APP_RUNNING\s+!endif/);
});

// electron-builder 가 받아 둔 파일. 폴더 이름은 electron-builder 버전마다 달라 이름으로 찾는다.
function findInBuilderCache(pattern) {
  const cache = path.join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache');
  if (process.platform !== 'win32' || !fs.existsSync(cache)) return null;
  const found = fs.readdirSync(cache, { recursive: true }).find((name) => pattern.test(name));
  return found ? path.join(cache, found) : null;
}
// 없으면(새 CI 등) 실행 시험만 건너뛴다.
const makensis = findInBuilderCache(/nsis-3[^\\]*\\Bin\\makensis\.exe$/i);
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
  const winShell = findInBuilderCache(/x86-unicode\\WinShell\.dll$/i);
  assert.ok(winShell, 'WinShell 플러그인을 찾지 못했다');
  const resourcesDir = path.dirname(winShell);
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

test('포장 목록과 설치 보호: 해시가 맞는 포장 파일만 지우고 사용자 파일·바뀐 파일·링크 대상은 남긴다', { skip: process.platform !== 'win32' && 'Windows 전용' }, async (t) => {
  const { writeOwnedManifest } = require('../scripts/build-hooks.js');
  const { createHash } = require('node:crypto');
  const work = temp(t);
  const appOutDir = path.join(work, 'app-out');
  const installed = path.join(work, 'installed');
  const outside = path.join(work, 'outside');
  const packaged = {
    '싹싹플레이어.exe': 'fake exe',
    'resources/bin/mpv.exe': 'fake mpv',
    'resources/bin/LICENSE.txt': 'license',
    'resources/app.asar': 'asar bytes',
    'LICENSE': 'app license',
    'THIRD_PARTY_LICENSES.md': 'notices',
  };
  for (const [rel, content] of Object.entries(packaged)) {
    put(appOutDir, [rel], content);
    put(installed, [rel], content);
  }
  put(installed, ['resources/notes.txt'], 'user notes');
  put(installed, ['my-video.mp4'], 'user video');
  put(installed, ['resources/bin/mpv.exe'], 'user changed packaged file');
  put(outside, ['target.dat'], 'outside data');
  fs.symlinkSync(outside, path.join(installed, 'linked'), 'junction');

  const previous = process.env.SSAK_NSIS_OWNED_FILES;
  t.after(() => {
    if (previous === undefined) delete process.env.SSAK_NSIS_OWNED_FILES;
    else process.env.SSAK_NSIS_OWNED_FILES = previous;
  });
  await writeOwnedManifest({ electronPlatformName: 'win32', appOutDir, packager: { appInfo: { version: '0.3.3' } } });
  const manifest = process.env.SSAK_NSIS_OWNED_FILES;
  assert.ok(manifest && fs.existsSync(manifest));
  const records = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const paths = records.map((entry) => entry.path);
  for (const expected of ['싹싹플레이어.exe', 'resources/bin/mpv.exe', 'resources/app.asar', 'LICENSE', 'install-complete.txt', 'uninstallerIcon.ico']) {
    assert.ok(paths.includes(expected), expected);
  }
  assert.equal(records.find((entry) => entry.path === 'install-complete.txt').sha256, createHash('sha256').update('0.3.3', 'ascii').digest('hex'));
  assert.equal(records.find((entry) => entry.path === 'uninstallerIcon.ico').sha256, createHash('sha256').update(fs.readFileSync(path.join(root, 'resources/brand/app.ico'))).digest('hex'));

  fs.writeFileSync(path.join(installed, 'install-complete.txt'), '0.3.3');
  fs.copyFileSync(path.join(root, 'resources/brand/app.ico'), path.join(installed, 'uninstallerIcon.ico'));
  const recordsWithJunction = [...records, { path: 'linked/target.dat', sha256: createHash('sha256').update('outside data').digest('hex') }];
  const junctionManifest = path.join(work, 'junction-manifest.json');
  fs.writeFileSync(junctionManifest, JSON.stringify(recordsWithJunction));

  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const guardScript = path.join(root, 'build', 'safe-installed-files.ps1');
  const runGuard = (mode, rootPath, manifestPath) => spawnSync(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', guardScript, '-Mode', mode, ...(manifestPath ? ['-Manifest', manifestPath] : []),
  ], { env: { ...process.env, SSAK_INSTALL_GUARD_ROOT: rootPath }, encoding: 'utf8', windowsHide: true });

  const occupied = path.join(work, 'occupied');
  put(occupied, ['user.txt'], 'user');
  assert.equal(runGuard('CheckInstall', installed).status, 1);
  assert.equal(runGuard('CheckInstall', occupied).status, 1);
  const empty = path.join(work, 'empty');
  fs.mkdirSync(empty);
  assert.equal(runGuard('CheckInstall', empty).status, 0);
  assert.equal(runGuard('CheckInstall', path.join(installed, 'linked')).status, 1);

  const badManifest = path.join(work, 'bad.json');
  fs.writeFileSync(badManifest, JSON.stringify([...recordsWithJunction, { path: '../outside/target.dat', sha256: records[0].sha256 }]));
  assert.equal(runGuard('RemoveOwned', installed, badManifest).status, 1);
  assert.ok(fs.existsSync(path.join(installed, 'LICENSE')));

  assert.equal(runGuard('RemoveOwned', installed, junctionManifest).status, 0);
  for (const rel of ['싹싹플레이어.exe', 'resources/app.asar', 'LICENSE', 'THIRD_PARTY_LICENSES.md', 'resources/bin/LICENSE.txt', 'install-complete.txt', 'uninstallerIcon.ico']) {
    assert.equal(fs.existsSync(path.join(installed, rel)), false, rel);
  }
  assert.equal(fs.readFileSync(path.join(installed, 'resources/notes.txt'), 'utf8'), 'user notes');
  assert.equal(fs.readFileSync(path.join(installed, 'my-video.mp4'), 'utf8'), 'user video');
  assert.equal(fs.readFileSync(path.join(installed, 'resources/bin/mpv.exe'), 'utf8'), 'user changed packaged file');
  assert.equal(fs.readFileSync(path.join(outside, 'target.dat'), 'utf8'), 'outside data');
  assert.ok(fs.existsSync(path.join(installed, 'resources')));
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
