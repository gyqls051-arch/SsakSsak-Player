'use strict';
// electron-builder 훅.
//  afterPack             : 설치본에 실제로 담긴 bin 폴더(mpv · FFmpeg)가 잠금 파일과 정확히 같은지 검사하고
//                          포장 파일 목록(해시)을 만든다
//  afterSign             : 실행 파일의 설명 · 제품 이름만 화면 이름(싹싹플레이어)으로 바꾼 뒤 포장 파일 목록을 다시 만든다
//  afterAllArtifactBuild : 이 빌드의 커밋 · 버전 · 설치 파일 해시를 build-info.json 에 남김
//                          → release-assets.js 가 예전 빌드의 설치 파일을 걸러 낸다
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FIXED_NAME, currentSource, hashFile } = require('./release-assets.js');

const root = path.resolve(__dirname, '..');
const INSTALLER_ICON = path.join(root, 'resources', 'brand', 'app.ico');

async function digestFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function packagedFiles(appOutDir, relative = '') {
  const names = await fs.promises.readdir(path.join(appOutDir, relative));
  const files = [];
  for (const name of names.sort()) {
    const rel = path.join(relative, name);
    const full = path.join(appOutDir, rel);
    const entry = await fs.promises.lstat(full);
    if (entry.isDirectory()) files.push(...await packagedFiles(appOutDir, rel));
    else if (entry.isFile() && entry.nlink === 1) files.push({ path: rel.replaceAll('\\', '/'), sha256: await digestFile(full) });
    else throw new Error(`Unsupported packaged file: ${rel}`);
  }
  return files;
}

// 제거기는 설치본에 들어 있는 파일 중 설치기가 만든 항목(완료 표시 · 제거기 아이콘 · 제거기 자신)도
// 해시로 확인해 지운다. 제거기 자신은 safe-install-guard.nsh 가 실행 중인 사본과 해시를 비교한다.
async function writeOwnedManifest(context) {
  if (context.electronPlatformName !== 'win32') return;
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ssak-player-owned-files-'));
  const filename = path.join(dir, 'owned-files.json');
  const files = await packagedFiles(context.appOutDir);
  const marker = createHash('sha256').update(context.packager.appInfo.version, 'ascii').digest('hex');
  files.push({ path: 'install-complete.txt', sha256: marker });
  const iconEntry = await fs.promises.lstat(INSTALLER_ICON).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (iconEntry !== null) {
    if (!iconEntry.isFile() || iconEntry.nlink !== 1) throw new Error('Unsupported installer icon');
    files.push({ path: 'uninstallerIcon.ico', sha256: await digestFile(INSTALLER_ICON) });
  }
  await fs.promises.writeFile(filename, JSON.stringify(files), { flag: 'wx' });
  process.env.SSAK_NSIS_OWNED_FILES = filename;
}

async function afterPack(context) {
  execFileSync('pwsh', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'setup-binaries.ps1'),
    '-VerifyOnly', '-BinDir', path.join(context.appOutDir, 'resources', 'bin'),
  ], { stdio: 'inherit' });
  await writeOwnedManifest(context);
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
  await writeOwnedManifest(context);
}

async function afterAllArtifactBuild({ outDir, artifactPaths = [] }) {
  // 이번 빌드가 만든 설치 파일만 기록한다. --dir 처럼 만들지 않은 빌드가 폴더에 남아 있던
  // 예전 설치 파일을 지금 커밋의 것으로 적으면 안 된다.
  const installer = path.resolve(outDir, FIXED_NAME);
  if (!artifactPaths.some((file) => path.relative(installer, path.resolve(file)) === '')) return [];

  fs.writeFileSync(
    path.join(outDir, 'build-info.json'),
    `${JSON.stringify({ ...currentSource(root), installerSha512: hashFile(installer, 'sha512', 'base64') }, null, 2)}\n`,
  );
  return [];
}

module.exports = { afterPack, afterSign, displayNameArgs, afterAllArtifactBuild, writeOwnedManifest, packagedFiles };
