// scripts/setup-binaries.ps1 을 임시 저장소에서 실제로 실행한다 (내려받기는 로컬 서버).
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile, execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

test('바이너리 설치: 목록에 있는 이름만 바꾸고 다른 파일은 건드리지 않는다', { skip: process.platform !== 'win32' }, async (t) => {
  // CI 의 임시 폴더는 줄임 이름(RUNNER~1)이라, 스크립트가 쓰는 긴 이름으로 맞춘다.
  const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ssakssak-setup-')));
  const bin = path.join(work, 'resources', 'bin');
  const inBin = (name) => path.join(bin, name);
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.join(work, 'scripts'));
  const script = path.join(work, 'scripts', 'setup-binaries.ps1');
  fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'setup-binaries.ps1'), script);

  // 필요한 파일과, 꺼내면 안 되는 파일이 함께 든 압축 파일
  const zipDir = path.join(work, 'zip', 'pkg');
  fs.mkdirSync(zipDir, { recursive: true });
  fs.writeFileSync(path.join(zipDir, 'tool.exe'), 'tool v2');
  fs.writeFileSync(path.join(zipDir, 'tool.dll'), 'dll v2');
  fs.writeFileSync(path.join(zipDir, 'extra.exe'), 'not listed');
  const zip = path.join(work, 'pkg.zip');
  execFileSync('pwsh', ['-NoProfile', '-Command', `Compress-Archive -Path '${zipDir}' -DestinationPath '${zip}'`]);
  const zipBytes = fs.readFileSync(zip);

  let requests = 0;
  const server = http.createServer((_req, res) => { requests += 1; res.end(zipBytes); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    fs.rmSync(work, { recursive: true, force: true });
  });

  const writeLock = (change = {}) => fs.writeFileSync(path.join(work, 'scripts', 'binaries.lock.json'), JSON.stringify({
    licenses: { 'LICENSE.txt': sha256('license\n') },
    archives: [{
      id: 'pkg', version: 'v2', url: `http://127.0.0.1:${server.address().port}/pkg.zip`, sha256: sha256(zipBytes),
      files: { 'tool.exe': sha256('tool v2'), 'tool.dll': sha256('dll v2') },
      ...change,
    }],
  }));
  const quote = (value) => (value.startsWith('-') ? value : `'${value}'`);
  let prelude = ''; // 스크립트보다 먼저 실행할 PowerShell
  const run = (...args) => promisify(execFile)('pwsh', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `${prelude} $PSStyle.OutputRendering = 'PlainText'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; & ${[`'${script}'`, ...args.map(quote)].join(' ')}`,
  ]);
  const fails = (pattern, ...args) => assert.rejects(run(...args), (error) => {
    // PowerShell 은 오류 글을 창 너비에 맞춰 접으므로 공백과 테두리를 빼고 비교한다.
    const text = `${error.stdout}${error.stderr}`.replace(/[\s|]/g, '');
    assert.match(text, pattern);
    return true;
  });
  const snapshot = () => fs.readdirSync(bin).sort().map((name) => `${name}=${fs.statSync(inBin(name)).isDirectory() ? 'dir' : fs.readFileSync(inBin(name), 'utf8')}`);

  writeLock();
  fs.writeFileSync(inBin('LICENSE.txt'), 'license\r\n'); // git 이 줄바꿈을 바꿔도 같은 전문이다
  fs.writeFileSync(inBin('.gitkeep'), '');
  fs.writeFileSync(inBin('tool.exe'), 'tool v1');
  fs.writeFileSync(inBin('my-tool.exe'), '남의 도구');

  // 모르는 파일이 있으면 내려받기도 하기 전에 멈추고 아무것도 바꾸지 않는다.
  const before = snapshot();
  await fails(/목록에없는파일.*my-tool\.exe/);
  assert.deepEqual(snapshot(), before);
  assert.equal(requests, 0);
  fs.renameSync(inBin('my-tool.exe'), path.join(work, 'my-tool.exe'));

  // 다른 폴더는 검사만 할 수 있다.
  await fails(/-BinDir는검사/, '-BinDir', bin);

  // 압축 파일이 다르면 기존 파일이 그대로 남는다.
  writeLock({ sha256: sha256('other') });
  await fails(/신뢰할수없어/);
  assert.equal(fs.readFileSync(inBin('tool.exe'), 'utf8'), 'tool v1');
  writeLock();

  // 배치하기 직전에 다른 프로그램이 같은 이름의 파일을 만들면: 그 파일도, 옮겨 둔 이전 파일도 지우지 않는다.
  const backups = path.join(work, 'resources', 'bin-backup');
  const intrude = (name) => `$global:done = $false; function Move-Item { param($LiteralPath, $Destination)
    if ($Destination -eq '${inBin(name)}' -and -not $global:done) { $global:done = $true; Set-Content -NoNewline -LiteralPath $Destination 'another tool' }
    Microsoft.PowerShell.Management\\Move-Item -LiteralPath $LiteralPath -Destination $Destination };`;
  prelude = intrude('tool.dll'); // 원래 없던 이름. 먼저 배치한 tool.exe 는 이전 파일로 되돌린다
  await fails(/자동으로되돌리지못했습니다.*현재파일:.*tool\.dll/);
  assert.deepEqual(snapshot(), ['.gitkeep=', 'LICENSE.txt=license\r\n', 'tool.dll=another tool', 'tool.exe=tool v1']);
  fs.rmSync(inBin('tool.dll'));
  fs.rmSync(backups, { recursive: true });

  prelude = intrude('tool.exe'); // 이전 파일을 백업으로 옮긴 자리
  await fails(/현재파일:.*tool\.exe.*이전파일\(백업\):.*bin-backup.*tool\.exe/);
  assert.deepEqual(snapshot(), ['.gitkeep=', 'LICENSE.txt=license\r\n', 'tool.exe=another tool']);
  assert.equal(fs.readFileSync(path.join(backups, fs.readdirSync(backups)[0], 'tool.exe'), 'utf8'), 'tool v1');
  fs.writeFileSync(inBin('tool.exe'), 'tool v1');
  fs.rmSync(backups, { recursive: true });

  // 되돌리는 중 해시를 확인한 직후 같은 이름의 파일이 생기면: 그 파일과 이전 파일을 모두 남긴다.
  const backupFiles = () => {
    const dir = path.join(backups, fs.readdirSync(backups)[0]);
    return fs.readdirSync(dir).sort().map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')]);
  };
  prelude = `${intrude('tool.dll')} function Get-FileHash { param($LiteralPath, $Algorithm)
    $result = Microsoft.PowerShell.Utility\\Get-FileHash -LiteralPath $LiteralPath -Algorithm $Algorithm
    if ($global:done -and $LiteralPath -like '*tool.exe*') { Set-Content -NoNewline -LiteralPath '${inBin('tool.exe')}' 'swapped' }
    $result };`;
  const honest = /^(?!.*아무파일도지우지않았습니다).*현재파일:.*tool\.exe.*이전파일\(백업\):.*tool\.exe/s;
  await fails(honest);
  assert.equal(fs.readFileSync(inBin('tool.exe'), 'utf8'), 'swapped');
  assert.equal(fs.readFileSync(inBin('tool.dll'), 'utf8'), 'another tool');
  assert.deepEqual(backupFiles(), [['tool.exe', 'tool v1']]);
  fs.rmSync(inBin('tool.dll'));
  fs.writeFileSync(inBin('tool.exe'), 'tool v1');
  fs.rmSync(backups, { recursive: true });

  // 되돌리기 직전에 바뀐 파일은 옮긴 자리에 그대로 두고, 이전 파일과 함께 위치를 알린다.
  prelude = intrude('tool.dll').replace('Microsoft.PowerShell', `if ($global:done -and $LiteralPath -eq '${inBin('tool.exe')}') { Set-Content -NoNewline -LiteralPath $LiteralPath 'swapped' }
    Microsoft.PowerShell`);
  await fails(/^(?!.*아무파일도지우지않았습니다).*바뀐파일\(옮겨둠\):.*tool\.exe\.undo-.*이전파일\(백업\):.*tool\.exe/s);
  const [saved, aside] = backupFiles();
  assert.deepEqual(saved, ['tool.exe', 'tool v1']);
  assert.match(aside[0], /^tool\.exe\.undo-/);
  assert.equal(aside[1], 'swapped');
  assert.ok(!fs.existsSync(inBin('tool.exe')));
  fs.rmSync(inBin('tool.dll'));

  prelude = '';
  fs.writeFileSync(inBin('tool.exe'), 'tool v1');
  fs.rmSync(backups, { recursive: true });

  // 정상 설치: 목록의 파일만 꺼내고, 바뀐 파일의 이전 내용은 백업에 남는다.
  await run();
  assert.deepEqual(snapshot(), ['.gitkeep=', 'LICENSE.txt=license\r\n', 'tool.dll=dll v2', 'tool.exe=tool v2']);
  const [stamp] = fs.readdirSync(backups);
  assert.deepEqual(fs.readdirSync(path.join(backups, stamp)), ['tool.exe']);
  assert.equal(fs.readFileSync(path.join(backups, stamp, 'tool.exe'), 'utf8'), 'tool v1');
  assert.deepEqual(fs.readdirSync(path.join(work, 'resources')).sort(), ['bin', 'bin-backup'], '준비 폴더를 남기지 않는다');

  // 두 번 실행해도 다시 받지 않는다.
  const downloaded = requests;
  await run();
  assert.equal(requests, downloaded);

  // 검사: 하위 폴더 · 숨김 파일 · 설정 · 라이선스 누락까지 잡는다.
  await run('-VerifyOnly', '-BinDir', bin);
  fs.mkdirSync(inBin('portable_config'));
  await fails(/목록에없는폴더.*portable_config/, '-VerifyOnly');
  fs.rmdirSync(inBin('portable_config'));
  fs.writeFileSync(inBin('mpv.conf'), '');
  execFileSync('attrib', ['+h', inBin('mpv.conf')]);
  await fails(/목록에없는파일.*mpv\.conf/, '-VerifyOnly');
  fs.rmSync(inBin('mpv.conf'), { force: true });
  fs.writeFileSync(inBin('LICENSE.txt'), 'changed');
  await fails(/라이선스전문이잠금파일과다름/, '-VerifyOnly');
  fs.rmSync(inBin('LICENSE.txt'));
  await fails(/라이선스전문없음/, '-VerifyOnly');
});
