// '문제 보내기': 주소에 개인 정보가 안 들어가는지, 길이 제한, 한글 문구.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { BASE, TITLES, buildReportUrl, describeReport, sendReport, windowsVersion } = require('../electron/report-link.js');
const { parseOfficialUrl } = require('../electron/external-url.js');

const src = path.join(__dirname, '..', 'src');
const DETAIL = "ENOENT: no such file or directory, open 'C:\\Users\\minsu\\Videos\\내 비밀 영상.mp4' "
  + 'https://youtu.be/abc?token=abcdef123456 minsu@example.com';
const SECRETS = ['minsu', 'Users', 'Videos', '비밀', '.mp4', 'youtu', 'abcdef', 'token', 'example.com', '\\'];
const read = (url) => {
  const [base, fragment] = url.split('#');
  assert.equal(base, BASE);
  return { fragment, values: Object.fromEntries(new URLSearchParams(fragment)) };
};
const send = async (request, open) => {
  let opened;
  let copied;
  const result = await sendReport({
    request, version: '0.3.1', release: '10.0.26200',
    open: open ?? (async (url) => { opened = url; return true; }),
    copy: (text) => { copied = text; },
  });
  return { result, opened, copied };
};

test('문제 보내기: 허용한 값만 넣고 파일 이름 · 경로 · 주소 · 토큰은 넣지 않는다', async () => {
  const { result, opened } = await send({ title: '영상을 열지 못했어요', detail: DETAIL });
  assert.equal(result, 'opened');
  assert.ok(parseOfficialUrl(opened));
  const { values } = read(opened);
  assert.deepEqual(Object.keys(values).sort(), ['app', 'av', 'err', 'kind', 'os', 'v']);
  assert.deepEqual([values.v, values.app, values.av, values.os, values.kind],
    ['1', 'player', '0.3.1', 'Windows 11 build 26200', 'file-access']);
  assert.equal(values.err, '영상을 열지 못했어요 / 파일이나 폴더를 찾지 못함 / ENOENT');
  const decoded = decodeURIComponent(opened.replaceAll('+', ' '));
  for (const secret of SECRETS) assert.ok(!decoded.includes(secret), secret);
});

test('문제 보내기: 모르는 제목이면 오류 문구를 비우고, 설정의 단추는 아무 값도 넣지 않는다', async () => {
  assert.deepEqual(describeReport('C:\\Users\\minsu 실패', DETAIL), { kind: 'other', error: '' });
  const { opened } = await send({});
  assert.deepEqual([read(opened).values.kind, read(opened).values.err], ['other', '']);
  assert.equal(windowsVersion('10.0.19045'), 'Windows 10 build 19045');
});

test('문제 보내기: 긴 한글 문구는 전체 1600자 안으로 줄인다', () => {
  const { fragment, values } = read(buildReportUrl({ version: '0.3.1', osVersion: 'W'.repeat(200), error: '가'.repeat(2000) }));
  assert.ok(fragment.length <= 1600);
  assert.equal(values.os.length, 80);
  assert.ok(values.err.length > 100 && /^가+$/.test(values.err));
  assert.equal(read(buildReportUrl({ version: '0.3.1', osVersion: 'x', error: 'a'.repeat(2000) })).values.err.length, 600);
});

test('문제 보내기: 브라우저를 못 열면 복사하고, 방금 열었으면 다시 열지 않는다', async () => {
  const failed = await send({}, async () => { throw new Error('no browser'); });
  assert.equal(failed.result, 'copied');
  assert.ok(failed.copied.includes(`${BASE}#`));
  assert.equal((await send({}, async () => false)).result, 'skipped');
});

test('문제 보내기: 화면이 쓰는 실패 창 제목은 모두 등록되어 있다', () => {
  const files = fs.readdirSync(src, { recursive: true }).filter((f) => /\.tsx?$/.test(f));
  const used = files.flatMap((f) =>
    [...fs.readFileSync(path.join(src, f), 'utf8').matchAll(/(?<!function )showFailure\(\s*'([^']+)'/g)].map((m) => m[1]));
  assert.ok(used.length > 15);
  for (const title of used) assert.ok(TITLES.has(title), title);
});
