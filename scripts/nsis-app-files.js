'use strict';
// 포장이 끝난 앱 폴더에서 '설치본이 설치하는 파일' 목록을 읽어 NSIS 매크로로 만든다.
// build/installer.nsh 가 이 파일을 포함해, 제거할 때 목록에 있는 이름만 지운다.
const fs = require('node:fs');
const path = require('node:path');

// afterPack 뒤에 electron-builder 가 더하거나 설치 중에 만드는 파일 (앱 폴더 기준).
const addedByBuilder = (productFilename) => [
  'resources\\app-update.yml',
  'resources\\elevate.exe',
  'uninstallerIcon.ico',
  `Uninstall ${productFilename}.exe`,
];

/** 폴더 안의 모든 파일과 폴더를 상대 경로(\ 구분)로 돌려준다. */
function listAppFiles(appDir) {
  const files = [];
  const dirs = [];
  const walk = (relative) => {
    for (const entry of fs.readdirSync(path.join(appDir, relative), { withFileTypes: true })) {
      const name = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        dirs.push(name);
        walk(name);
      } else if (entry.isFile()) {
        files.push(name);
      } else {
        throw new Error(`앱 폴더에 일반 파일이 아닌 항목이 있습니다: ${name}`);
      }
    }
  };
  walk('');
  const windows = (names) => names.map((name) => name.replaceAll('/', '\\')).sort();
  return { files: windows(files), dirs: windows(dirs) };
}

/** 제거할 때 지울 파일과 폴더. 폴더는 안쪽부터. */
function uninstallList(appDir, productFilename) {
  const { files, dirs } = listAppFiles(appDir);
  const depth = (name) => name.split('\\').length;
  return {
    files: [...new Set([...files, ...addedByBuilder(productFilename)])].sort(),
    dirs: [...new Set([...dirs, 'resources'])].sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : 1)),
  };
}

function nsisText(name) {
  // 따옴표 · 줄바꿈은 매크로를 벗어날 수 있고, 와일드카드는 다른 파일까지 지운다.
  // eslint-disable-next-line no-control-regex -- 제어문자를 거부하는 것이 목적
  if (/["'`*?\x00-\x1f]/.test(name) || name.split('\\').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`설치 목록에 쓸 수 없는 파일 이름입니다: ${JSON.stringify(name)}`);
  }
  return name.replaceAll('$', '$$$$'); // NSIS 의 $$ = 글자 $
}

function renderAppFilesNsh(appDir, productFilename) {
  const { files, dirs } = uninstallList(appDir, productFilename);
  const macro = (name, lines) => [`!macro ${name}`, ...lines.map((line) => `  ${line}`), '!macroend', ''];
  const each = (names, render) => names.map((name) => render(nsisText(name)));
  return [
    '# 자동 생성 (scripts/nsis-app-files.js) - 고치지 않는다.',
    ...macro('ssakCheckAppDirs', [
      '!insertmacro ssakRejectReparse "$INSTDIR"',
      ...each([...dirs].reverse(), (dir) => `!insertmacro ssakRejectReparse "$INSTDIR\\${dir}"`),
    ]),
    ...macro('ssakStashAppFiles', [
      ...each([...dirs].reverse(), (dir) => `CreateDirectory "$PLUGINSDIR\\old-install\\${dir}"`),
      ...each(files, (file) => `!insertmacro ssakStashFile "${file}"`),
    ]),
    ...macro('ssakRestoreAppFiles', each(files, (file) => `!insertmacro ssakRestoreFile "${file}"`)),
    ...macro('ssakDeleteAppFiles', each(files, (file) => `Delete "$INSTDIR\\${file}"`)),
    ...macro('ssakRemoveEmptyDirs', [
      ...each(dirs, (dir) => `RMDir "$INSTDIR\\${dir}"`),
      'RMDir "$INSTDIR"',
    ]),
  ].join('\n');
}

/** 만든 목록에 빠진 파일이 없는지 다시 확인한다. 빠진 파일은 제거한 뒤에도 남는다. */
function assertAllListed(appDir, nsh) {
  const missing = listAppFiles(appDir).files.filter((file) => !nsh.includes(`Delete "$INSTDIR\\${nsisText(file)}"\n`));
  if (missing.length) throw new Error(`제거 목록에 없는 파일이 설치본에 담겼습니다: ${missing.join(', ')}`);
}

module.exports = { assertAllListed, listAppFiles, renderAppFilesNsh };
