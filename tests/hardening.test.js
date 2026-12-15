// 외부 링크 · 수동 업데이트 확인 · XMP 저장 확인 · 공급망 고정 · 릴리스 자산 검증.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createExternalOpener, parseOfficialUrl, RELEASES_URL } = require('../electron/external-url.js');
const { checkLatestRelease } = require('../electron/update-check.js');
const { chooseXmpTarget } = require('../electron/xmp.js');
const { prepareReleaseAssets } = require('../scripts/release-assets.js');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('외부 링크: 앱이 쓰는 공식 HTTPS 주소만 연다', () => {
  for (const ok of [RELEASES_URL, 'https://www.offcut.dev/', 'https://www.ssakkimchi.com/x?a=b#c']) {
    assert.equal(parseOfficialUrl(ok)?.href, ok);
  }
  const bad = [
    'http://www.offcut.dev', 'javascript:alert(1)', 'file:///C:/Windows', 'not a url', '', null, 42,
    'https://example.com/', 'https://localhost', 'https://home.arpa', 'https://x.home.arpa', 'https://127.0.0.1', 'https://[::1]',
    'https://offcut.dev.evil.com', 'https://evil.offcut.dev', 'https://github.com/other/repo',
    'https://github.com/gyqls051-arch/SsakSsak-Player-evil', 'https://github.com/gyqls051-arch/SsakSsak-Player/../../evil/repo',
    'https://www.offcut.dev:8443/', 'https://user@www.offcut.dev', 'https://user:pw@www.offcut.dev',
    'https://www.offcut.dev/\n', 'https://www.off\tcut.dev', ' https://www.offcut.dev', `https://www.offcut.dev/${'a'.repeat(2048)}`,
    `https://www.offcut.dev/${String.fromCharCode(0)}`, `https://www.offcut.dev/${String.fromCharCode(0x202e)}gnp.exe`,
  ];
  for (const value of bad) assert.equal(parseOfficialUrl(value), null, JSON.stringify(value));
});

test('외부 링크: 화면이 여는 주소는 모두 허용 목록에 있다', () => {
  const urls = [...read('src/data/promos.ts').matchAll(/'(https:[^']+)'/g)].map((m) => m[1]);
  assert.ok(urls.length > 0);
  for (const url of urls) assert.ok(parseOfficialUrl(url), url);
});

test('광고: 이미지와 별개로 AD 표시가 항상 보이고, 관계를 암시하는 말을 쓰지 않는다', () => {
  const banner = read('src/components/PromoBanner.tsx');
  assert.match(banner, /<span[^>]*absolute[^>]*>\s*AD\s*<\/span>/);
  assert.match(read('src/components/ExitAdModal.tsx'), /<PromoBanner /);
  const banned = String.fromCharCode(0xc790, 0xb9e4); // 저장소에 그 낱말 자체를 남기지 않는다
  for (const name of ['src/components/PromoBanner.tsx', 'src/components/ExitAdModal.tsx', 'src/data/promos.ts']) {
    assert.ok(!read(name).includes(banned), name);
  }
});

test('외부 링크: 연타는 한 번만 열고, 다른 주소는 거부한다', async () => {
  const opened = [];
  let time = 0;
  const open = createExternalOpener({ openExternal: async (href) => { opened.push(href); }, now: () => time });
  assert.deepEqual(await Promise.all([open(RELEASES_URL), open(RELEASES_URL), open(RELEASES_URL)]), [true, false, false]);
  time = 2_000;
  assert.equal(await open('https://www.offcut.dev/'), true);
  assert.deepEqual(opened, [RELEASES_URL, 'https://www.offcut.dev/']);
  await assert.rejects(open('https://example.com/'), /공식 사이트만/);
});

test('수동 업데이트 확인: 공개한 태그 형식, 버전 비교, 실패 전달', async () => {
  const check = (tag, currentVersion = '0.3.0', ok = true) => checkLatestRelease({
    currentVersion,
    fetchImpl: async () => ({ ok, status: ok ? 200 : 403, json: async () => ({ tag_name: tag }) }),
  });
  assert.deepEqual(await check('icons-20261024-v0.3.0'), { latestVersion: '0.3.0', updateAvailable: false });
  assert.deepEqual(await check('v0.10.0', '0.9.9'), { latestVersion: '0.10.0', updateAvailable: true });
  assert.equal((await check('v0.2.9')).updateAvailable, false);
  assert.equal((await check('manual-20261023-v0.3.0')).latestVersion, '0.3.0');
  assert.equal((await check('v0.3.1')).updateAvailable, true);
  for (const tag of ['nightly', 'beta-v9.9.9', 'icons-v9.9.9', 'evil-20261024-v9.9.9', 'v1.2.3-rc1', 'icons-20261024-9.9.9']) {
    await assert.rejects(check(tag), /버전 정보/, tag);
  }
  await assert.rejects(check('v1.0.0', '0.3.0', false), /HTTP 403/);
});

test('XMP 저장: 새 파일 안내, 덮어쓰기 선택, 취소', async () => {
  const run = async (exists, choice) => {
    let prompt;
    const target = await chooseXmpTarget({
      videoPath: 'D:\\영상\\여행.final.mp4',
      identify: () => (exists ? 'id-1' : null),
      uniquePath: (p) => p,
      ask: async (options) => { prompt = options; return choice; },
      verify: () => {},
    });
    return { prompt, target };
  };
  const fresh = await run(false, 0);
  assert.deepEqual(fresh.target, { path: 'D:\\영상\\여행.final.xmp', replace: null });
  assert.ok(fresh.prompt.detail.includes('D:\\영상\\여행.final.xmp'));
  assert.equal((await run(false, fresh.prompt.cancelId)).target, null);

  assert.deepEqual((await run(true, 0)).target, { path: 'D:\\영상\\여행.final.ssakssak.xmp', replace: null });
  const overwrite = await run(true, 1);
  assert.deepEqual(overwrite.target, { path: 'D:\\영상\\여행.final.xmp', replace: 'id-1' });
  assert.notEqual(overwrite.prompt.defaultId, 1, 'Enter 만 눌러서 덮어쓰면 안 된다');
  assert.equal((await run(true, overwrite.prompt.cancelId)).target, null);
});

test('공급망: 바이너리가 정확한 태그 + SHA-256 으로 고정되고 고지 문서와 일치한다', () => {
  const { archives } = JSON.parse(read('scripts/binaries.lock.json'));
  const notice = read('THIRD_PARTY_LICENSES.md');
  assert.deepEqual(archives.map((a) => a.id), ['ffmpeg', 'mpv']);
  for (const a of archives) {
    assert.match(a.sha256, /^[0-9a-f]{64}$/);
    for (const hash of Object.values(a.files)) assert.match(hash, /^[0-9a-f]{64}$/);
    assert.match(a.url, /^https:\/\/github\.com\//);
    assert.ok(a.url.endsWith(`/releases/download/${a.tag}/${a.file}`), a.url);
    assert.doesNotMatch(a.url, /latest/);
    for (const value of [a.version, a.file, a.sha256, a.sourceCommit]) {
      assert.ok(notice.includes(value), `THIRD_PARTY_LICENSES.md 에 ${a.id} ${value} 가 없습니다`);
    }
  }
  assert.doesNotMatch(read('scripts/setup-binaries.ps1'), /releases\/latest|winget/);
});

test('패키징: 잠금 파일에 있는 바이너리와 라이선스만 설치본에 담고, 담은 뒤 다시 검사한다', () => {
  const lock = JSON.parse(read('scripts/binaries.lock.json'));
  const { build } = JSON.parse(read('package.json'));
  const bin = build.extraResources.find((entry) => entry.to === 'bin');
  const expected = [...lock.archives.flatMap((a) => Object.keys(a.files)), ...Object.keys(lock.licenses)];
  assert.deepEqual([...bin.filter].sort(), expected.sort());
  const hooks = require('../scripts/build-hooks.js');
  for (const name of ['afterPack', 'afterAllArtifactBuild']) {
    assert.equal(build[name], 'scripts/build-hooks.js');
    assert.equal(typeof hooks[name], 'function');
  }
});

test('고지: 대응 소스가 확보되기 전에는 완료로 적지 않는다', () => {
  const { correspondingSource } = JSON.parse(read('scripts/binaries.lock.json'));
  const notice = read('THIRD_PARTY_LICENSES.md');
  if (correspondingSource.status === 'complete') {
    assert.match(correspondingSource.archiveUrl, /^https:\/\//);
    assert.ok(notice.includes(correspondingSource.archiveUrl));
    assert.doesNotMatch(notice, /대응 소스 상태: 미완료/);
  } else {
    assert.equal(correspondingSource.status, 'incomplete');
    assert.equal(correspondingSource.archiveUrl, null);
    assert.match(notice, /대응 소스 상태: 미완료/);
    assert.match(notice, /오너 결정 항목/);
  }
});

test('버전: package · lock · README · 변경 이력 · 설치된 라이브러리 고지가 서로 맞는다', () => {
  const { version } = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.ok(read('README.md').includes(`**v${version} `));
  assert.match(read('CHANGELOG.md'), new RegExp(`^## v${version.replaceAll('.', '\\.')} `, 'm'));
  const notice = read('THIRD_PARTY_LICENSES.md');
  for (const name of ['node-mpv', 'electron', 'react', 'zustand']) {
    const installed = lock.packages[`node_modules/${name}`].version;
    assert.ok(notice.includes(`\`${name} ${installed}\``), `${name} ${installed}`);
  }
});

test('릴리스 자산: 버전 · 해시가 모두 맞을 때만 통과한다', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ssakssak-release-'));
  try {
    const dir = path.join(work, 'release');
    fs.mkdirSync(dir);
    const put = (name, data) => fs.writeFileSync(path.join(work, name), data);
    put('package.json', JSON.stringify({ version: '1.2.3' }));
    put('package-lock.json', JSON.stringify({ version: '1.2.3', packages: { '': { version: '1.2.3' } } }));
    put('LICENSE', 'license');
    put('THIRD_PARTY_LICENSES.md', 'notices');
    const exe = Buffer.from('installer bytes');
    put('release/SsakSsak-Player-Setup.exe', exe);
    put('release/SsakSsak-Player-Setup.exe.blockmap', 'map');
    const sha512 = createHash('sha512').update(exe).digest('base64');
    const feed = { version: '1.2.3', url: 'SsakSsak-Player-Setup.exe', fileSha: sha512, size: exe.length, path: 'SsakSsak-Player-Setup.exe', topSha: sha512, extra: '' };
    const putFeed = (change) => {
      const f = { ...feed, ...change };
      put('release/latest.yml', `version: ${f.version}\nfiles:\n  - url: ${f.url}\n    sha512: ${f.fileSha}\n    size: ${f.size}\n${f.extra}path: ${f.path}\nsha512: ${f.topSha}\nreleaseDate: '2026-12-16T00:00:00.000Z'\n`);
    };
    const source = { version: '1.2.3', commit: 'c1', dirty: false, binariesLockSha256: 'b1', licenseSha256: 'l1', noticesSha256: 'n1' };
    const putInfo = (change) => put('release/build-info.json', JSON.stringify({ ...source, installerSha512: sha512, ...change }));
    putFeed();
    putInfo();

    const run = (tag, current = source) => prepareReleaseAssets({ root: work, dir, tag, source: current });
    const { assets } = run('v1.2.3');
    assert.equal(assets.length, 7);
    for (const asset of assets) assert.ok(fs.existsSync(asset), asset);
    const sha256 = createHash('sha256').update(exe).digest('hex');
    const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8');
    assert.ok(sums.includes(`${sha256}  SsakSsak-Player-Setup.exe\n`));
    assert.ok(sums.includes(`${sha256}  SsakSsak-Player-Setup-1.2.3.exe\n`));

    assert.throws(() => run('v1.2.4'), /태그/);
    assert.throws(() => run('icons-v1.2.3'), /태그/);

    // electron-updater 가 실제로 쓰는 files 항목과 호환용 최상위 항목을 각각 망가뜨려 본다.
    const wrongSha = createHash('sha512').update('x').digest('base64');
    for (const [change, message] of [
      [{ version: '1.2.2' }, /latest\.yml 버전/],
      [{ url: 'other.exe' }, /files\[0\]\.url/],
      [{ fileSha: wrongSha }, /files\[0\] SHA-512/],
      [{ size: 1 }, /files\[0\] 크기/],
      [{ path: 'other.exe' }, /파일명/],
      [{ topSha: wrongSha }, /latest\.yml SHA-512/],
      [{ extra: '  - url: second.exe\n    sha512: x\n    size: 1\n' }, /files 개수/],
    ]) {
      putFeed(change);
      assert.throws(() => run('v1.2.3'), message);
    }
    putFeed();

    // 예전 빌드의 설치 파일, 다른 커밋 · 바이너리 · 고지로 만든 설치 파일을 거부한다.
    for (const key of ['version', 'commit', 'binariesLockSha256', 'licenseSha256', 'noticesSha256', 'installerSha512']) {
      putInfo({ [key]: 'old' });
      assert.throws(() => run('v1.2.3'), /빌드 기록/, key);
    }
    putInfo({ dirty: true });
    assert.throws(() => run('v1.2.3'), /커밋하지 않은 변경/);
    fs.rmSync(path.join(dir, 'build-info.json'));
    assert.throws(() => run('v1.2.3'), /빌드 기록이 없습니다/);
    putInfo();
    run('v1.2.3');

    put('release/SsakSsak-Player-Setup.exe', 'tampered bytes!');
    assert.throws(() => run('v1.2.3'), /SHA-512/);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('워크플로가 올리는 파일 이름이 자산 스크립트 · package.json 과 같다', () => {
  const workflow = read('.github/workflows/release.yml');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.build.nsis.artifactName, 'SsakSsak-Player-Setup.${ext}');
  for (const name of ['SsakSsak-Player-Setup.exe', 'SsakSsak-Player-Setup-$version.exe', 'SsakSsak-Player-Setup.exe.blockmap', 'latest.yml', 'LICENSE', 'THIRD_PARTY_LICENSES.md', 'SHA256SUMS.txt']) {
    assert.ok(workflow.includes(`release/${name}`), name);
  }
});
