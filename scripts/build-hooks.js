'use strict';
// electron-builder 훅.
//  afterPack             : 설치본에 실제로 담긴 bin 폴더가 잠금 파일과 정확히 같은지 검사
//  afterAllArtifactBuild : 이 빌드의 커밋 · 버전 · 설치 파일 해시를 build-info.json 에 남김
//                          → release-assets.js 가 예전 빌드의 설치 파일을 걸러 낸다
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { FIXED_NAME, currentSource, hashFile } = require('./release-assets.js');

const root = path.resolve(__dirname, '..');

async function afterPack(context) {
  execFileSync('pwsh', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'setup-binaries.ps1'),
    '-VerifyOnly', '-BinDir', path.join(context.appOutDir, 'resources', 'bin'),
  ], { stdio: 'inherit' });
}

async function afterAllArtifactBuild({ outDir }) {
  const installer = path.join(outDir, FIXED_NAME);
  if (!fs.existsSync(installer)) return []; // --dir 처럼 설치 파일을 만들지 않는 빌드
  fs.writeFileSync(
    path.join(outDir, 'build-info.json'),
    `${JSON.stringify({ ...currentSource(root), installerSha512: hashFile(installer, 'sha512', 'base64') }, null, 2)}\n`,
  );
  return [];
}

module.exports = { afterPack, afterAllArtifactBuild };
