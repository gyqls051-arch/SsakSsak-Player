'use strict';
// electron-builder 훅.
//  afterPack             : 설치본에 실제로 담긴 bin 폴더가 잠금 파일과 정확히 같은지 검사하고,
//                          제거할 때 지울 파일 목록(app-files.nsh)을 만든다
//  afterAllArtifactBuild : 이 빌드의 커밋 · 버전 · 설치 파일 해시를 build-info.json 에 남김
//                          → release-assets.js 가 예전 빌드의 설치 파일을 걸러 낸다
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { assertAllListed, renderAppFilesNsh } = require('./nsis-app-files.js');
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

module.exports = { afterPack, afterAllArtifactBuild };
