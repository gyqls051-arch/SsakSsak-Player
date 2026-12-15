'use strict';
// 릴리스 자산 준비: 버전 일치 확인 → 버전 포함 사본 → SHA256SUMS.txt → 재검증.
//   node scripts/release-assets.js [--tag v0.3.0] [--dir release]
// 하나라도 어긋나면 종료 코드 1 로 끝나 게시 단계로 넘어가지 않는다.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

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

function prepareReleaseAssets({ root, dir, tag }) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error(`package.json 버전 형식 오류: ${pkg.version}`);
  if (tag !== undefined) assertEqual(tag, `v${pkg.version}`, '태그 ↔ package.json 버전');
  assertEqual(lock.version, pkg.version, 'package-lock.json ↔ package.json 버전');
  assertEqual(lock.packages[''].version, pkg.version, 'package-lock.json 루트 ↔ package.json 버전');

  const installer = path.join(dir, FIXED_NAME);
  if (!fs.existsSync(installer)) throw new Error(`설치 파일이 없습니다: ${installer}`);

  // latest.yml 은 자동 업데이트가 읽는 파일이라 실제 설치 파일과 정확히 맞아야 한다.
  const feed = fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8');
  const field = (name) => new RegExp(`^${name}: *['"]?(.+?)['"]? *$`, 'm').exec(feed)?.[1];
  assertEqual(field('version'), pkg.version, 'latest.yml 버전');
  assertEqual(field('path'), FIXED_NAME, 'latest.yml 파일명');
  assertEqual(field('sha512'), hashFile(installer, 'sha512', 'base64'), 'latest.yml SHA-512');
  assertEqual(/^ +size: *(\d+) *$/m.exec(feed)?.[1], String(fs.statSync(installer).size), 'latest.yml 크기');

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

module.exports = { prepareReleaseAssets };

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
