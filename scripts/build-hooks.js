'use strict';
// electron-builder 훅.
//  afterPack             : 설치본에 실제로 담긴 bin 폴더가 잠금 파일과 정확히 같은지 검사하고,
//                          제거할 때 지울 파일 목록(app-files.nsh)을 만든다
//  afterSign             : 실행 파일의 설명 · 제품 이름만 화면 이름(싹싹플레이어)으로 바꾼다
//  afterAllArtifactBuild : 이 빌드의 커밋 · 버전 · 설치 파일 해시를 build-info.json 에 남김
//                          → release-assets.js 가 예전 빌드의 설치 파일을 걸러 낸다
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { assertAllListed, renderAppFilesNsh } = require('./nsis-app-files.js');
const { writeVideoExtensionsNsh } = require('./nsis-video-extensions.js');
const { FIXED_NAME, currentSource, hashFile } = require('./release-assets.js');

const BOM = String.fromCharCode(0xfeff);
const root = path.resolve(__dirname, '..');

async function afterPack(context) {
  execFileSync('pwsh', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'setup-binaries.ps1'),
    '-VerifyOnly', '-BinDir', path.join(context.appOutDir, 'resources', 'bin'),
  ], { stdio: 'inherit' });

  const nsh = path.join(context.outDir, 'app-files.nsh');
  const text = renderAppFilesNsh(context.appOutDir, context.packager.appInfo.productFilename);
  fs.writeFileSync(nsh, BOM + text); // makensis 가 UTF-8 로 읽도록 BOM 을 붙인다
  process.env.SSAKSSAK_APP_FILES_NSH = nsh; // build/installer.nsh 의 !include 가 읽는다

  const extsNsh = path.join(context.outDir, 'video-extensions.nsh');
  writeVideoExtensionsNsh(extsNsh);
  process.env.SSAKSSAK_VIDEO_EXTS_NSH = extsNsh;
}

// 탐색기의 '연결 프로그램'은 실행 파일의 FileDescription 을 보여 준다. productName 을 바꾸면 실행 파일 ·
// 설치 폴더 이름까지 바뀌므로, electron-builder 가 값을 다 쓴 뒤(afterSign) 두 문자열만 덮어쓴다.
function displayNameArgs(context) {
  const exe = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const name = context.packager.config.nsis.shortcutName;
  return [exe, '--set-version-string', 'FileDescription', name, '--set-version-string', 'ProductName', name];
}

async function afterSign(context) {
  const { executeAppBuilder } = require('builder-util');
  await executeAppBuilder(['rcedit', '--args', JSON.stringify(displayNameArgs(context))]);
}

async function afterAllArtifactBuild({ outDir, artifactPaths = [] }) {
  // 이번 빌드가 만든 설치 파일만 기록한다. --dir 처럼 만들지 않은 빌드가 폴더에 남아 있던
  // 예전 설치 파일을 지금 커밋의 것으로 적으면 안 된다.
  const installer = path.resolve(outDir, FIXED_NAME);
  if (!artifactPaths.some((file) => path.relative(installer, path.resolve(file)) === '')) return [];

  // afterPack 뒤에 electron-builder 가 더한 파일까지 제거 목록에 있는지 확인한다.
  assertAllListed(path.join(outDir, 'win-unpacked'), fs.readFileSync(path.join(outDir, 'app-files.nsh'), 'utf8'));

  fs.writeFileSync(
    path.join(outDir, 'build-info.json'),
    `${JSON.stringify({ ...currentSource(root), installerSha512: hashFile(installer, 'sha512', 'base64') }, null, 2)}\n`,
  );
  return [];
}

module.exports = { afterPack, afterSign, displayNameArgs, afterAllArtifactBuild };
