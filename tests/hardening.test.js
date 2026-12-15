// 외부 링크 · 수동 업데이트 확인 · XMP 저장 확인 · 공급망 고정 · 릴리스 자산 검증.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createExternalOpener, isOfficialUrl, parseExternalUrl, RELEASES_URL } = require('../electron/external-url.js');
const { checkLatestRelease } = require('../electron/update-check.js');
const { chooseXmpTarget } = require('../electron/xmp.js');
const { prepareReleaseAssets } = require('../scripts/release-assets.js');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('외부 링크: 로컬 · 사설망 · 자격증명 · 제어문자 주소를 거부한다', () => {
  const bad = [
    'http://example.com', 'javascript:alert(1)', 'file:///C:/Windows', 'not a url', '', null, 42,
    'https://localhost', 'https://LOCALHOST.', 'https://a.localhost', 'https://router', 'https://nas.local', 'https://x.home.arpa',
    'https://127.0.0.1', 'https://2130706433', 'https://0x7f.1', 'https://10.0.0.1', 'https://172.16.0.1', 'https://172.31.255.255',
    'https://192.168.0.1', 'https://169.254.169.254', 'https://100.64.0.1', 'https://0.0.0.0', 'https://224.0.0.1',
    'https://[::1]', 'https://[::]', 'https://[fc00::1]', 'https://[fe80::1]', 'https://[::ffff:127.0.0.1]', 'https://[2002:7f00:1::]',
    'https://user@example.com', 'https://user:pw@example.com',
    'https://example.com/\n', 'https://exa\tmple.com', 'https://example.com/\u0000', 'https://example.com/\u202egnp.exe', ' https://example.com',
    `https://example.com/${'a'.repeat(2048)}`,
  ];
  for (const value of bad) assert.equal(parseExternalUrl(value), null, JSON.stringify(value));
  for (const value of ['https://example.com/a?b=c#d', 'https://172.32.0.1/', 'https://8.8.8.8/', 'https://[2606:4700::1111]/']) {
    assert.equal(parseExternalUrl(value)?.href, value);
  }
});

test('외부 링크: 공식 주소만 확인창 없이 연다', () => {
  const official = (value) => isOfficialUrl(new URL(value));
  for (const ok of ['https://www.offcut.dev', RELEASES_URL, 'https://www.ssakkimchi.com/x']) assert.equal(official(ok), true, ok);
  for (const no of [
    'https://offcut.dev.evil.com', 'https://github.com/other/repo', 'https://github.com/gyqls051-arch/SsakSsak-Player-evil',
    'https://github.com/gyqls051-arch/SsakSsak-Player/../../evil/repo', 'https://www.offcut.dev:8443/',
  ]) assert.equal(official(no), false, no);
});

test('외부 링크: 비공식 주소는 확인받고, 연타와 중복 확인창은 무시한다', async () => {
  const opened = [];
  let time = 0;
  let answer = false;
  let asked = 0;
  const open = createExternalOpener({
    openExternal: async (href) => { opened.push(href); },
    confirm: async () => { asked += 1; return answer; },
    now: () => time,
  });
  assert.equal(await open('https://example.com/'), false);
  assert.equal(asked, 1);
  answer = true;
  // 동시에 두 번 요청하면 확인창은 하나만 뜬다.
  assert.deepEqual(await Promise.all([open('https://example.com/'), open('https://example.com/')]), [true, false]);
  assert.equal(asked, 2);
  assert.equal(await open('https://www.offcut.dev/'), false); // 2초 안의 연타
  time = 2_000;
  assert.equal(await open('https://www.offcut.dev/'), true);
  assert.equal(asked, 2);
  assert.deepEqual(opened, ['https://example.com/', 'https://www.offcut.dev/']);
  await assert.rejects(open('https://localhost/'), /열 수 없는 주소/);
});

test('수동 업데이트 확인: 두 가지 태그 형식, 버전 비교, 실패 전달', async () => {
  const check = (tag, currentVersion = '0.3.0', ok = true) => checkLatestRelease({
    currentVersion,
    fetchImpl: async () => ({ ok, status: ok ? 200 : 403, json: async () => ({ tag_name: tag }) }),
  });
  assert.deepEqual(await check('icons-20261024-v0.3.0'), { latestVersion: '0.3.0', updateAvailable: false });
  assert.deepEqual(await check('v0.10.0', '0.9.9'), { latestVersion: '0.10.0', updateAvailable: true });
  assert.equal((await check('v0.2.9')).updateAvailable, false);
  await assert.rejects(check('nightly'), /버전 정보/);
  await assert.rejects(check('v1.0.0', '0.3.0', false), /HTTP 403/);
});

test('XMP 저장: 새 파일 안내, 덮어쓰기 선택, 취소', async () => {
  const run = async (exists, choice) => {
    let prompt;
    const target = await chooseXmpTarget({
      videoPath: 'D:\\영상\\여행.final.mp4',
      exists: () => exists,
      uniquePath: (p) => p,
      ask: async (options) => { prompt = options; return choice; },
    });
    return { prompt, target };
  };
  const fresh = await run(false, 0);
  assert.deepEqual(fresh.target, { path: 'D:\\영상\\여행.final.xmp', overwrite: false });
  assert.ok(fresh.prompt.detail.includes('D:\\영상\\여행.final.xmp'));
  assert.equal((await run(false, fresh.prompt.cancelId)).target, null);

  assert.deepEqual((await run(true, 0)).target, { path: 'D:\\영상\\여행.final.ssakssak.xmp', overwrite: false });
  const overwrite = await run(true, 1);
  assert.deepEqual(overwrite.target, { path: 'D:\\영상\\여행.final.xmp', overwrite: true });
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
    const feed = `version: 1.2.3\nfiles:\n  - url: SsakSsak-Player-Setup.exe\n    sha512: ${sha512}\n    size: ${exe.length}\npath: SsakSsak-Player-Setup.exe\nsha512: ${sha512}\nreleaseDate: '2026-12-16T00:00:00.000Z'\n`;
    put('release/latest.yml', feed);

    const run = (tag) => prepareReleaseAssets({ root: work, dir, tag });
    const { assets } = run('v1.2.3');
    assert.equal(assets.length, 7);
    for (const asset of assets) assert.ok(fs.existsSync(asset), asset);
    const sha256 = createHash('sha256').update(exe).digest('hex');
    const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8');
    assert.ok(sums.includes(`${sha256}  SsakSsak-Player-Setup.exe\n`));
    assert.ok(sums.includes(`${sha256}  SsakSsak-Player-Setup-1.2.3.exe\n`));

    assert.throws(() => run('v1.2.4'), /태그/);
    assert.throws(() => run('icons-v1.2.3'), /태그/);
    put('release/latest.yml', feed.replace('version: 1.2.3', 'version: 1.2.2'));
    assert.throws(() => run('v1.2.3'), /latest\.yml 버전/);
    put('release/latest.yml', feed);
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
