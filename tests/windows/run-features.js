'use strict';
// 앱을 Electron 으로 여러 번 켜서 features.js 의 단계를 차례로 돌리고 결과를 모은다.
//   node run-features.js <앱 폴더> <작업 폴더>
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const app = path.resolve(process.argv[2]);
const work = path.resolve(process.argv[3]);
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
const log = path.join(work, 'result.log');
fs.writeFileSync(log, '');
const electron = require(path.join(app, 'node_modules', 'electron'));

for (const phase of ['play', 'subtitles', 'folder', 'resume-first', 'resume-second', 'export', 'reduce']) {
  const from = fs.statSync(log).size;
  const started = Date.now();
  const r = spawnSync(electron, [path.join(__dirname, 'features.js')], {
    env: { ...process.env, SSAK_APP: app, SSAK_WORK: work, SSAK_PHASE: phase, SSAK_LOG: log },
    timeout: 420_000,
    stdio: 'ignore',
  });
  process.stdout.write(`\n== ${phase} (${Math.round((Date.now() - started) / 1000)} s, exit ${r.status ?? r.signal ?? r.error})\n`);
  process.stdout.write(fs.readFileSync(log).subarray(from).toString('utf8'));
  if (r.status !== 0) fs.appendFileSync(log, `FAIL | ${phase}: ended early | exit ${r.status ?? r.signal ?? r.error}\n`);
}
const lines = fs.readFileSync(log, 'utf8').split('\n');
const failed = lines.filter((l) => l.startsWith('FAIL'));
console.log(`\n== summary: ${lines.filter((l) => l.startsWith('PASS')).length} passed, ${failed.length} failed`);
for (const line of failed) console.log(line);
process.exit(failed.length ? 1 : 0);
