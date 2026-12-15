'use strict';
// 릴리스 자산 준비: 버전 · 커밋 · 업데이트 피드 일치 확인 → 버전 포함 사본 → SHA256SUMS.txt → 재검증.
//   node scripts/release-assets.js [--tag v0.3.1] [--dir release]
// 하나라도 어긋나면 종료 코드 1 로 끝나 게시 단계로 넘어가지 않는다.
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const FIXED_NAME = 'SsakSsak-Player-Setup.exe'; // 공홈의 releases/latest/download 링크가 쓰는 이름

function hashFile(file, algorithm, encoding) {
  const hash = createHash(algorithm);
  const fd = fs.openSync(file, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (let read; (read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0; ) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest(encoding);
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label} 불일치: 기대값 ${expected}, 실제값 ${actual}`);
}

/** 지금 저장소의 상태. 빌드할 때 build-info.json 에 남기고, 자산을 준비할 때 다시 비교한다. */
function currentSource(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  return {
    version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
    commit: git('rev-parse', 'HEAD'),
    dirty: git('status', '--porcelain', '--untracked-files=no') !== '',
    binariesLockSha256: hashFile(path.join(root, 'scripts', 'binaries.lock.json'), 'sha256', 'hex'),
    licenseSha256: hashFile(path.join(root, 'LICENSE'), 'sha256', 'hex'),
    noticesSha256: hashFile(path.join(root, 'THIRD_PARTY_LICENSES.md'), 'sha256', 'hex'),
  };
}

// electron-updater 는 files 배열을 먼저 쓰고 최상위 path · sha512 는 구버전 호환용이다. 둘 다 본다.
function assertFeed(text, { version, installer }) {
  const feed = yaml.load(text);
  const sha512 = hashFile(installer, 'sha512', 'base64');
  assertEqual(feed?.version, version, 'latest.yml 버전');
  assertEqual(feed.files?.length, 1, 'latest.yml files 개수');
  const [file] = feed.files;
  assertEqual(file.url, FIXED_NAME, 'latest.yml files[0].url');
  assertEqual(file.sha512, sha512, 'latest.yml files[0] SHA-512');
  assertEqual(file.size, fs.statSync(installer).size, 'latest.yml files[0] 크기');
  assertEqual(feed.path, FIXED_NAME, 'latest.yml 파일명');
  assertEqual(feed.sha512, sha512, 'latest.yml SHA-512');
}

// 폴더에 남아 있던 예전 설치 파일이나 다른 커밋에서 만든 파일을 걸러 낸다.
function assertBuildInfo({ dir, installer, tag, source }) {
  const file = path.join(dir, 'build-info.json');
  if (!fs.existsSync(file)) throw new Error(`빌드 기록이 없습니다 (npm run electron:build 로 다시 빌드하세요): ${file}`);
  const info = JSON.parse(fs.readFileSync(file, 'utf8'));
  assertEqual(info.installerSha512, hashFile(installer, 'sha512', 'base64'), '빌드 기록 ↔ 설치 파일 SHA-512');
  for (const key of ['version', 'commit', 'binariesLockSha256', 'licenseSha256', 'noticesSha256']) {
    assertEqual(info[key], source[key], `빌드 기록 ${key}`);
  }
  if (tag !== undefined && (info.dirty || source.dirty)) {
    throw new Error('커밋하지 않은 변경이 있는 상태로 만든 설치 파일은 릴리스할 수 없습니다');
  }
}

function prepareReleaseAssets({ root, dir, tag, source = currentSource(root) }) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error(`package.json 버전 형식 오류: ${pkg.version}`);
  if (tag !== undefined) assertEqual(tag, `v${pkg.version}`, '태그 ↔ package.json 버전');
  assertEqual(lock.version, pkg.version, 'package-lock.json ↔ package.json 버전');
  assertEqual(lock.packages[''].version, pkg.version, 'package-lock.json 루트 ↔ package.json 버전');

  const installer = path.join(dir, FIXED_NAME);
  if (!fs.existsSync(installer)) throw new Error(`설치 파일이 없습니다: ${installer}`);

  assertFeed(fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8'), { version: pkg.version, installer });
  assertBuildInfo({ dir, installer, tag, source });

  const versionedName = `SsakSsak-Player-Setup-${pkg.version}.exe`;
  fs.copyFileSync(installer, path.join(dir, versionedName));
  for (const name of ['LICENSE', 'THIRD_PARTY_LICENSES.md']) {
    fs.copyFileSync(path.join(root, name), path.join(dir, name));
  }

  const names = [FIXED_NAME, versionedName, `${FIXED_NAME}.blockmap`, 'latest.yml', 'LICENSE', 'THIRD_PARTY_LICENSES.md'];
  const sumsPath = path.join(dir, 'SHA256SUMS.txt');
  fs.writeFileSync(
    sumsPath,
    names.map((name) => `${hashFile(path.join(dir, name), 'sha256', 'hex')}  ${name}\n`).join(''),
  );

  // 게시 직전 상태를 파일에서 다시 읽어 확인한다.
  const sums = new Map(
    fs.readFileSync(sumsPath, 'utf8').trim().split('\n').map((line) => line.split('  ').reverse()),
  );
  assertEqual([...sums.keys()].join(), names.join(), 'SHA256SUMS.txt 목록');
  for (const [name, sum] of sums) assertEqual(hashFile(path.join(dir, name), 'sha256', 'hex'), sum, name);
  assertEqual(sums.get(versionedName), sums.get(FIXED_NAME), '고정 이름 ↔ 버전 포함 설치 파일');

  return { version: pkg.version, assets: [...names, 'SHA256SUMS.txt'].map((name) => path.join(dir, name)) };
}

module.exports = { FIXED_NAME, currentSource, hashFile, prepareReleaseAssets };

if (require.main === module) {
  const option = (name) => {
    const index = process.argv.indexOf(`--${name}`);
    if (index < 0) return undefined;
    if (!process.argv[index + 1]) throw new Error(`--${name} 값이 비어 있습니다`);
    return process.argv[index + 1];
  };
  const root = path.resolve(__dirname, '..');
  const { version, assets } = prepareReleaseAssets({
    root,
    dir: path.resolve(root, option('dir') ?? 'release'),
    tag: option('tag'),
  });
  console.log(`릴리스 ${version} 자산 검증 완료:`);
  for (const asset of assets) console.log(`  ${path.basename(asset)}`);
}
