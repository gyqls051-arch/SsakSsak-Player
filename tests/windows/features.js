'use strict';
// 실제 앱(메인 · 화면 · mpv · ffmpeg)을 켜고 단추와 단축키로 써 보면서 결과 파일과 mpv 가 알려 주는 값을 확인한다.
// 저장 창 · 열기 창 · 확인창만 미리 정한 답으로 바꾼다. run-features.js 가 단계마다 따로 켠다.
const { app, dialog, clipboard, desktopCapturer, screen, nativeImage } = require('electron');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const APP = process.env.SSAK_APP;
const WORK = process.env.SSAK_WORK;
const PHASE = process.env.SSAK_PHASE;
const BIN = path.join(APP, 'resources', 'bin');
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const write = (line) => fs.appendFileSync(process.env.SSAK_LOG, `${line}\n`);
const round = (n, d = 2) => (Number.isFinite(n) ? Number(n.toFixed(d)) : n);

// ---- 설치된 앱과 같은 조건으로 맞춘다 ----
app.setPath('userData', path.join(WORK, 'profile'));
fs.mkdirSync(path.join(WORK, '사진'), { recursive: true });
app.setPath('pictures', path.join(WORK, '사진'));
Object.defineProperty(app, 'isPackaged', { get: () => true });
Object.defineProperty(process, 'resourcesPath', { value: path.join(APP, 'resources') });
process.argv = [process.execPath];

const answers = { save: [], open: [], asked: [] };
dialog.showSaveDialog = async (_win, opts) => {
  answers.lastSave = opts;
  const filePath = answers.save.shift();
  return { canceled: !filePath, filePath };
};
dialog.showOpenDialog = async () => {
  const p = answers.open.shift();
  return { canceled: !p, filePaths: p ? [p] : [] };
};
dialog.showMessageBox = async (_win, opts) => { answers.asked.push(opts); return { response: 0 }; };

const state = require(path.join(APP, 'electron', 'state.js'));
require(path.join(APP, 'electron', 'main.js'));

// ---- 앱 다루기 ----
const page = (code) => state.mainWindow.webContents.executeJavaScript(code, true);
const mpv = (prop) => state.mpv.mpv.getProperty(prop).catch(() => null);
const menu = (action) => state.mainWindow.webContents.send('menu:action', action);
async function until(test, ms = 15_000, step = 100) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value || Date.now() > end) return value;
    await sleep(step);
  }
}
async function key(keyCode, ...modifiers) {
  const contents = state.mainWindow.webContents;
  contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await sleep(350);
}
const dialogText = () => page(`[...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].map((e) => e.innerText).join(' / ')`);
const noticeText = () => page(`[...document.querySelectorAll('[role="status"]')].map((e) => e.innerText).join(' / ')`);
const press = (label) => page(`(() => {
  const b = [...document.querySelectorAll('button')].filter((x) => !x.disabled).reverse()
    .find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)} || x.innerText.trim() === ${JSON.stringify(label)});
  if (b) b.click(); return !!b; })()`);
async function open(file, ms = 25_000) {
  const before = state.mpv?.lastStatus.loadId ?? 0;
  state.mainWindow.webContents.send('app:open-file', file);
  const ok = await until(async () => {
    const s = state.mpv?.lastStatus;
    if (s && s.loadId > before && !s.loading && s.filename === file && s.duration > 0) return 'open';
    return (await dialogText()) || null;
  }, ms);
  if (ok !== 'open') throw new Error(`open failed: ${ok}`);
  await sleep(600); // 앱이 연 뒤 스스로 재생을 시작하는 명령까지 끝난 다음에 조작한다
}
async function closeDialogs() {
  for (let i = 0; i < 5 && (await dialogText()); i += 1) { await press('닫기'); await sleep(200); }
}
async function seek(sec) {
  await page(`window.offcut.mpv.command('pause')`);
  await page(`window.offcut.mpv.command('seek', ${sec}, 'absolute')`);
  await until(async () => (await mpv('seeking')) === false && Math.abs((await mpv('time-pos')) - sec) < 0.1, 5000);
  await sleep(300); // 화면이 쓰는 위치는 상태 알림으로 온다
}

// ---- 파일 만들고 재기 ----
function ff(args, input) {
  const r = spawnSync(path.join(BIN, 'ffmpeg.exe'), ['-v', 'error', '-y', ...args], { input, maxBuffer: 1 << 30, windowsHide: true });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.slice(-1)}: ${r.stderr.toString().slice(-300)}`);
  return r.stdout;
}
function probe(file) {
  const r = spawnSync(path.join(BIN, 'ffprobe.exe'), ['-v', 'error', '-count_packets', '-show_format', '-show_streams', '-of', 'json', file], { windowsHide: true, maxBuffer: 1 << 26 });
  const data = JSON.parse(r.stdout.toString() || '{}');
  const video = data.streams?.find((s) => s.codec_type === 'video');
  const audio = (data.streams ?? []).filter((s) => s.codec_type === 'audio');
  return { video, audio, frames: Number(video?.nb_read_packets) || 0, duration: Number(data.format?.duration), size: fs.statSync(file).size };
}
const W = 96;
const H = 54;
const SMALL = W * H * 3;
/** 모든 프레임을 작게 풀어 내용 비교에 쓴다. */
const frames = (file) => ff(['-i', file, '-map', '0:v:0', '-fps_mode', 'passthrough', '-vf', `scale=${W}:${H}:flags=area,format=rgb24`, '-f', 'rawvideo', '-']);
function difference(a, ai, b, bi) {
  let sum = 0;
  for (let i = 0; i < SMALL; i += 1) sum += Math.abs(a[ai * SMALL + i] - b[bi * SMALL + i]);
  return sum / SMALL;
}
/** shot 의 index 번째 그림이 source 의 몇 번째 프레임인지. */
function match(shot, index, source, from = 0, to = Infinity) {
  let best = { frame: -1, diff: Infinity };
  const last = Math.min(source.length / SMALL, to);
  for (let i = Math.max(0, from); i < last; i += 1) {
    const diff = difference(shot, index, source, i);
    if (diff < best.diff) best = { frame: i, diff: round(diff) };
  }
  return best;
}
/** 소리의 크기(RMS)와 주파수. 시험 영상은 매초 100 Hz 씩 올라간다. */
function sound(file, at = 0, seconds = 0.5) {
  const raw = ff(['-ss', String(at), '-t', String(seconds), '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-']);
  const n = raw.length >> 1;
  let sum = 0;
  let crossings = 0;
  for (let i = 0; i < n; i += 1) {
    const v = raw.readInt16LE(i * 2);
    sum += v * v;
    if (i && v >= 0 !== raw.readInt16LE(i * 2 - 2) >= 0) crossings += 1;
  }
  return { rms: n ? Math.round(Math.sqrt(sum / n)) : 0, hz: n ? Math.round((crossings / 2) / (n / 16000)) : 0 };
}
const TONE = (sec) => `aevalsrc='0.3*sin(2*PI*(400+100*mod(floor(t),10))*t)':s=48000:d=${sec}`;
const make = (file, { size = '640x360', sec = 4, v, a = ['-c:a', 'aac', '-b:a', '128k'], extra = [], noise = false }) => {
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  ff(['-f', 'lavfi', '-i', `testsrc2=s=${size}:r=25:d=${sec}${noise ? ',noise=alls=30:allf=t' : ''}`, '-f', 'lavfi', '-i', TONE(sec),
    ...v, ...a, '-shortest', ...extra, file]);
  return file;
};
const H264 = (rate = '1500k', gop = 50) => ['-c:v', 'libopenh264', '-b:v', rate, '-g', String(gop), '-pix_fmt', 'yuv420p'];
const dir = (...parts) => path.join(WORK, '영상 모음', ...parts);

async function check(name, run) {
  answers.save.length = 0;
  answers.open.length = 0;
  try {
    const [ok, proof] = await run();
    write(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${String(proof).replace(/\s+/g, ' ')}`);
  } catch (error) {
    write(`FAIL | ${name} | ${String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 500)}`);
  }
}

// ---- 단계 ----
const phases = {
  async play() {
    const AAC = ['-c:a', 'aac'];
    const MP2 = ['-c:a', 'mp2', '-ar', '48000'];
    const kinds = [
      ['h264.mp4', H264(), AAC], ['h264.m4v', H264(), AAC], ['h264 mp3.mkv', H264(), ['-c:a', 'libmp3lame']],
      ['h264.flv', H264(), AAC], ['h264.ts', H264(), AAC], ['h264.mts', H264(), ['-c:a', 'ac3'], ['-f', 'mpegts']],
      ['h264.m2ts', H264(), ['-c:a', 'ac3'], ['-f', 'mpegts']], ['h264.3gp', H264(), AAC],
      ['prores.mov', ['-c:v', 'prores_ks', '-profile:v', '0'], ['-c:a', 'pcm_s16le']],
      ['mpeg4 mp3.avi', ['-c:v', 'mpeg4', '-q:v', '3'], ['-c:a', 'libmp3lame']],
      ['wmv2.wmv', ['-c:v', 'wmv2', '-b:v', '2M'], ['-c:a', 'wmav2']],
      ['mpeg2.mpg', ['-c:v', 'mpeg2video', '-b:v', '3M'], MP2], ['mpeg1.mpeg', ['-c:v', 'mpeg1video', '-b:v', '3M'], MP2],
      ['vp9 opus.webm', ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M'], ['-c:a', 'libopus']],
      ['vp8 vorbis.webm', ['-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '1M'], ['-c:a', 'libvorbis']],
      ['av1.mkv', ['-c:v', 'libsvtav1', '-preset', '10', '-b:v', '1M'], ['-c:a', 'libopus']],
      ['theora.ogv', ['-c:v', 'libtheora', '-q:v', '7'], ['-c:a', 'libvorbis']],
      ['dnxhr.mov', ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_lb', '-pix_fmt', 'yuv422p'], ['-c:a', 'pcm_s16le']],
      ['hevc-sample.mp4', null], // 번들 ffmpeg 에는 HEVC 인코더가 없어 만들어 둔 파일을 쓴다
    ];
    // 실행기에는 소리 장치가 없다. 소리를 풀고 시간에 맞춰 내보내는 데까지는 가짜 장치로 확인한다.
    await state.mpv.mpv.setProperty('ao', 'null');
    for (const [name, v, a, extra] of kinds) {
      await check(`format ${name}`, async () => {
        const file = v ? make(dir('여러 형식', name), { v, a, extra }) : path.join(__dirname, name);
        await open(file);
        const first = await mpv('time-pos');
        await sleep(1500);
        const moved = (await mpv('time-pos')) - first;
        const [duration, w, h, codec, ao, vo, out] = await Promise.all(['duration', 'width', 'height', 'video-codec', 'audio-codec-name', 'vo-configured', 'dwidth'].map(mpv));
        const ok = Math.abs(duration - 4) < 0.15 && w === 640 && h === 360 && moved > 1 && moved < 2.2 && vo === true && !!ao && out > 0;
        return [ok, `${w}x${h}, ${round(duration)} s, moved ${round(moved)} s in 1.5 s, ${codec}, ${ao}, picture ${vo}`];
      });
      await closeDialogs();
    }

    const long = make(dir('탐색 시험.mp4'), { sec: 60, v: H264('2M', 250), a: ['-c:a', 'aac'] });
    const source = frames(long);
    await check('picture on the screen is the frame at the position', async () => {
      await open(long);
      await seek(20);
      await sleep(800);
      const bounds = state.videoWindow.getBounds();
      const display = screen.getPrimaryDisplay();
      const { width, height } = display.size;
      const [shot] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
      const [vw, vh] = [bounds.width, bounds.height];
      const ph = Math.min(vh, Math.round((vw * 9) / 16));
      const pw = Math.round((ph * 16) / 9);
      const crop = shot.thumbnail.crop({ x: bounds.x + ((vw - pw) >> 1), y: bounds.y + ((vh - ph) >> 1), width: pw, height: ph });
      const png = path.join(WORK, 'screen.png');
      fs.writeFileSync(png, crop.toPNG());
      const best = match(frames(png), 0, source);
      return [Math.abs(best.frame - 500) <= 1 && best.diff < 15, `video window ${vw}x${vh}, looks like frame ${best.frame} (expected 500), difference ${best.diff}/255`];
    });
    const where = async () => { await sleep(500); return round(await mpv('time-pos'), 3); };
    for (const [name, keys, from, to] of [
      ['Shift+Right moves 1 s', ['Right', 'shift'], 20, 21], ['Shift+Left moves back 1 s', ['Left', 'shift'], 21, 20],
      ['Ctrl+Right moves 5 s', ['Right', 'control'], 20, 25], ['Ctrl+Left moves back 5 s', ['Left', 'control'], 27, 22],
      ['L moves 5 s', ['L'], 31, 36], ['J moves back 5 s', ['J'], 36, 31],
      ['digit 5 goes to the middle', ['5'], 3, 30], ['Right moves one frame', ['Right'], 12, 12.04], ['Left moves one frame back', ['Left'], 12, 11.96],
    ]) {
      await check(`seek: ${name}`, async () => {
        await seek(from);
        await key(...keys);
        const at = await where();
        return [Math.abs(at - to) < 0.05, `${from} -> ${at} (expected ${to})`];
      });
    }
    for (const [name, v, a, extra] of [
      ['h264.ts', H264('1500k', 50), AAC], ['h264.mts', H264('1500k', 50), ['-c:a', 'ac3'], ['-f', 'mpegts']], ['h264.m2ts', H264('1500k', 50), ['-c:a', 'ac3'], ['-f', 'mpegts']],
      ['mpeg2.mpg', ['-c:v', 'mpeg2video', '-b:v', '3M', '-g', '50'], MP2], ['mpeg1.mpeg', ['-c:v', 'mpeg1video', '-b:v', '3M', '-g', '50'], MP2],
      ['wmv2.wmv', ['-c:v', 'wmv2', '-b:v', '2M', '-g', '50'], ['-c:a', 'wmav2']], ['theora.ogv', ['-c:v', 'libtheora', '-q:v', '7', '-g', '50'], ['-c:a', 'libvorbis']],
      ['mpeg4.avi', ['-c:v', 'mpeg4', '-q:v', '3', '-g', '50'], ['-c:a', 'libmp3lame']], ['h264.flv', H264('1500k', 50), AAC], ['h264.mkv', H264('1500k', 50), AAC],
      ['h264.3gp', H264('1500k', 50), AAC], ['vp8.webm', ['-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '1M', '-g', '50'], ['-c:a', 'libvorbis']],
    ]) {
      await check(`seek position in ${name}, key frame every 2 s`, async () => {
        const file = make(dir('이동', name), { sec: 12, v, a, extra });
        await open(file);
        const seen = [];
        for (const at of [5.52, 9, 3]) { await seek(at); await sleep(300); seen.push(round(await mpv('time-pos'), 3)); }
        await seek(8); await key('Left', 'shift'); await key('Left', 'shift'); await sleep(400);
        const back = round(await mpv('time-pos'), 3);
        await seek(5.52);
        const png = path.join(WORK, 'seek.png');
        await state.mpv.screenshotToFile(png);
        const best = match(frames(png), 0, frames(file));
        const ok = [5.52, 9, 3].every((at, i) => Math.abs(seen[i] - at) < 0.09) && Math.abs(back - 6) < 0.13 && Math.abs(best.frame - 138) <= 2;
        return [ok, `5.52 -> ${seen[0]}, 9 -> ${seen[1]}, 3 -> ${seen[2]}, 8 back twice by 1 s -> ${back}, picture at 5.52 is frame ${best.frame} (expected 138)`];
      });
      await closeDialogs();
    }
    await check('time one jump takes in a 1080p TS', async () => {
      await open(make(dir('이동', '큰 방송.ts'), { sec: 30, size: '1920x1080', v: H264('8M', 50) }));
      await page(`window.offcut.mpv.command('pause')`);
      const took = [];
      for (const at of [21, 11, 25.5, 7.3]) {
        const from = Date.now();
        void page(`window.offcut.mpv.command('seek', ${at}, 'absolute')`);
        await sleep(20);
        await until(async () => (await mpv('seeking')) === false, 8000, 10);
        took.push(Date.now() - from);
      }
      return [Math.max(...took) < 3000, `${took.join(', ')} ms without a graphics card`];
    });
    await open(long);
    await check('screenshot: S saves the frame on screen as PNG', async () => {
      await seek(33.2);
      const folder = path.join(WORK, '사진', '싹싹김치 플레이어');
      const before = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
      await key('S');
      const name = await until(() => fs.existsSync(folder) && fs.readdirSync(folder).find((f) => !before.includes(f) && !f.startsWith('.') && f.endsWith('.png')), 8000);
      await sleep(500);
      const file = path.join(folder, name);
      const size = nativeImage.createFromPath(file).getSize();
      const best = match(frames(file), 0, source);
      return [size.width === 640 && size.height === 360 && best.frame === 830 && best.diff < 8, `${name}, ${size.width}x${size.height}, frame ${best.frame} (expected 830), difference ${best.diff}/255`];
    });
    await check('screenshot: copy to the clipboard', async () => {
      await seek(10);
      menu('copyFrame');
      const text = await until(async () => (await noticeText()).includes('클립보드에 복사') || (await dialogText()), 8000);
      const formats = clipboard.availableFormats ? await clipboard.availableFormats() : [];
      return [text === true, `notice shown ${text}, formats ${JSON.stringify(formats)}`];
    });
    await closeDialogs();
    await check('speed: C raises it and playback follows', async () => {
      await seek(5);
      await key('C'); await key('C');
      const speed = await mpv('speed');
      await key('Space');
      await sleep(500);
      const [a, t] = [await mpv('time-pos'), Date.now()];
      await sleep(3000);
      const rate = ((await mpv('time-pos')) - a) / ((Date.now() - t) / 1000);
      await key('V');
      return [speed > 1 && Math.abs(rate - speed) < speed * 0.08 && (await mpv('speed')) === 1, `set ${speed}x, measured ${round(rate)}x, V back to ${await mpv('speed')}x`];
    });
    await check('A-B repeat stays inside the range', async () => {
      await seek(10); await key('I'); await seek(11); await key('O');
      await key('R', 'control');
      const marks = `${await mpv('ab-loop-a')}-${await mpv('ab-loop-b')}`;
      await seek(10.2); await key('Space');
      const seen = [];
      for (let i = 0; i < 60; i += 1) { seen.push(round(await mpv('time-pos'))); await sleep(100); }
      const wraps = seen.filter((v, i) => i && v < seen[i - 1]).length;
      await key('R', 'control');
      await key('Backspace', 'shift');
      return [Math.min(...seen) > 9.9 && Math.max(...seen) < 11.1 && wraps >= 4, `marks ${marks}, positions ${Math.min(...seen)}-${Math.max(...seen)}, jumped back ${wraps} times in about 6 s${Math.max(...seen) < 11.1 ? '' : `: ${seen.join(' ')}`}`];
    });
    await check('always on top (Ctrl+T)', async () => {
      await key('T', 'control');
      const on = state.mainWindow.isAlwaysOnTop();
      await key('T', 'control');
      return [on && !state.mainWindow.isAlwaysOnTop(), `on ${on}, then off ${!state.mainWindow.isAlwaysOnTop()}`];
    });
    await check('full screen (F) and back', async () => {
      await key('F'); await sleep(900);
      const b = state.mainWindow.getBounds();
      const s = screen.getPrimaryDisplay().size;
      const full = state.mainWindow.isFullScreen();
      await key('Escape'); await sleep(900);
      return [full && b.width === s.width && b.height === s.height && !state.mainWindow.isFullScreen(), `window ${b.width}x${b.height}, screen ${s.width}x${s.height}`];
    });
    await check('rotate, aspect, sound delay', async () => {
      menu('rotate'); await sleep(400);
      const rotated = await mpv('video-rotate');
      menu('aspect:4:3'); await sleep(400);
      const aspect = await mpv('video-aspect-override');
      await key('D'); await key('D');
      const delay = await mpv('audio-delay');
      return [rotated === 90 && Math.abs(aspect - 4 / 3) < 0.01 && Math.abs(delay + 0.2) < 1e-6, `rotate ${rotated}, aspect ${aspect}, sound delay ${delay}`];
    });
    await check('chapters: PageDown and PageUp', async () => {
      const meta = path.join(WORK, 'chapters.txt');
      fs.writeFileSync(meta, `;FFMETADATA1\n${[[0, 20, '처음'], [20, 40, '둘째'], [40, 60, '끝']].map(([a, b, t]) => `[CHAPTER]\nTIMEBASE=1/1\nSTART=${a}\nEND=${b}\ntitle=${t}\n`).join('')}`);
      const file = dir('챕터 있는 영상.mkv');
      ff(['-i', long, '-i', meta, '-map', '0', '-map_metadata', '1', '-c', 'copy', file]);
      await open(file); await sleep(500); await seek(2);
      await key('PageDown'); const a = await where();
      await key('PageDown'); const b = await where();
      await key('PageUp'); const c = await where();
      const ticks = await page(`[...document.querySelectorAll('[title^="챕터:"]')].map((e) => e.title).join(', ')`);
      return [Math.abs(a - 20) < 0.1 && Math.abs(b - 40) < 0.1 && Math.abs(c - 20) < 0.1 && ticks.includes('둘째'), `2 -> ${a} -> ${b} -> back ${c}; marks: ${ticks}`];
    });
    await check('seek bar preview picture and waveform', async () => {
      const [thumb, wave] = await page(`Promise.all([window.offcut.preview.thumbnail({ input: ${JSON.stringify(long)}, time: 42, width: 192 }), window.offcut.preview.waveform({ input: ${JSON.stringify(long)}, width: 600, height: 60 })])`);
      const file = path.join(WORK, 'thumb.jpg');
      fs.writeFileSync(file, Buffer.from(thumb.split(',')[1], 'base64'));
      const best = match(frames(file), 0, source);
      const size = nativeImage.createFromDataURL(wave).getSize();
      return [Math.abs(best.frame - 1050) <= 1 && size.width === 600, `preview at 42 s is frame ${best.frame} (expected 1050), waveform ${size.width}x${size.height}`];
    });
    await check('a damaged file says so and the app goes on', async () => {
      const bad = dir('깨진 파일.mp4');
      fs.writeFileSync(bad, Buffer.alloc(50_000, 7));
      const text = await open(bad).then(() => 'opened', (e) => e.message);
      await closeDialogs();
      await open(long);
      return [text.includes('열지 못했어요'), text.replace(/\s+/g, ' ').slice(0, 120)];
    });
  },

  async subtitles() {
    const line = '안녕하세요 반갑습니다 똠방각하';
    const second = '두 번째 줄이에요';
    const long = Array.from({ length: 12 }, (_, i) => [6 + i, `오늘은 날씨가 참 좋네요 ${i + 1}`]);
    const all = [[1, line], [3, second], ...long];
    const ts = (s, sep = ',') => `00:00:${String(s).padStart(2, '0')}${sep}000`;
    const text = {
      srt: all.map(([s, t], i) => `${i + 1}\r\n${ts(s)} --> ${ts(s + 1)}\r\n${t}\r\n`).join('\r\n'),
      smi: `<SAMI><HEAD><TITLE>t</TITLE><STYLE TYPE="text/css"><!-- P {font-family:굴림;} .KRCC {Name:Korean; lang:ko-KR; SAMIType:CC;} --></STYLE></HEAD><BODY>\r\n${
        all.map(([s, t]) => `<SYNC Start=${s * 1000}><P Class=KRCC>${t}\r\n<SYNC Start=${s * 1000 + 990}><P Class=KRCC>&nbsp;\r\n`).join('')}</BODY></SAMI>\r\n`,
      ass: `[Script Info]\r\nScriptType: v4.00+\r\nPlayResX: 640\r\nPlayResY: 360\r\n\r\n[V4+ Styles]\r\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\r\nStyle: Default,맑은 고딕,24,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\r\n\r\n[Events]\r\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r\n${
        all.map(([s, t]) => `Dialogue: 0,0:00:${String(s).padStart(2, '0')}.00,0:00:${String(s + 1).padStart(2, '0')}.00,Default,,0,0,0,,${t}\r\n`).join('')}`,
    };
    const cp949 = (value) => {
      const from = path.join(WORK, 'u8.txt');
      const to = path.join(WORK, 'k.txt');
      fs.writeFileSync(from, value, 'utf8');
      const r = spawnSync('pwsh', ['-NoProfile', '-Command', '[Text.Encoding]::RegisterProvider([Text.CodePagesEncodingProvider]::Instance); [IO.File]::WriteAllBytes($env:TO, [Text.Encoding]::GetEncoding(949).GetBytes([IO.File]::ReadAllText($env:FROM)))'], { env: { ...process.env, FROM: from, TO: to } });
      if (r.status !== 0) throw new Error(`cp949: ${r.stderr}`);
      return fs.readFileSync(to);
    };
    const encode = {
      'utf-8': (v) => Buffer.from(v, 'utf8'),
      'utf-8 bom': (v) => Buffer.from(`\uFEFF${v}`, 'utf8'),
      cp949,
      'utf-16le bom': (v) => Buffer.from(`\uFEFF${v}`, 'utf16le'),
      'utf-16be bom': (v) => Buffer.from(`\uFEFF${v}`, 'utf16le').swap16(),
    };
    const base = make(dir('자막', '원본.mp4'), { sec: 20, v: H264() });
    const read = async (at) => { await seek(at); return until(() => mpv('sub-text'), 1500); };
    for (const type of ['srt', 'smi', 'ass']) {
      for (const [enc, to] of Object.entries(encode)) {
        await check(`subtitle ${type} ${enc}, found by name`, async () => {
          const folder = dir('자막', `${type} ${enc}`);
          fs.mkdirSync(folder, { recursive: true });
          const video = path.join(folder, '우리 영상 1화.mp4');
          fs.copyFileSync(base, video);
          fs.writeFileSync(path.join(folder, `우리 영상 1화.kor.${type}`), to(text[type]));
          await open(video);
          const [a, b] = [await read(1.5), await read(3.5)];
          return [a === line && b === second, `"${a}" then "${b}"`];
        });
        await closeDialogs();
      }
    }
    await check('short cp949 srt (3 lines), automatic, then chosen by hand', async () => {
      const folder = dir('자막', '짧은');
      fs.mkdirSync(folder, { recursive: true });
      const video = path.join(folder, '짧은.mp4');
      fs.copyFileSync(base, video);
      fs.writeFileSync(path.join(folder, '짧은.srt'), cp949(`1\r\n00:00:01,000 --> 00:00:02,000\r\n${line}\r\n`));
      await open(video);
      const auto = await read(1.5);
      menu('subcodepage:cp949'); await sleep(900);
      const chosen = await read(1.5);
      menu('subcodepage:auto'); await sleep(500);
      return [chosen === line, `automatic "${auto}", chosen "${chosen}"`];
    });
    await check('subs folder next to the video', async () => {
      const folder = dir('자막', '폴더');
      fs.mkdirSync(path.join(folder, 'subs'), { recursive: true });
      const video = path.join(folder, '여행.mp4');
      fs.copyFileSync(base, video);
      fs.writeFileSync(path.join(folder, 'subs', '여행.srt'), text.srt);
      await open(video);
      const a = await read(1.5);
      return [a === line, `"${a}"`];
    });
    await check('subtitle file chosen by hand', async () => {
      await open(base);
      const none = await read(1.5);
      const file = path.join(dir('자막', 'srt utf-8'), '우리 영상 1화.kor.srt');
      answers.open.push(file);
      menu('loadSub'); await sleep(900);
      const a = await read(1.5);
      return [!none && a === line, `before "${none ?? ''}", after "${a}"`];
    });
    await check('subtitle delay (Z / Shift+Z) moves the text', async () => {
      await seek(1.05);
      const before = await mpv('sub-text');
      await key('Z', 'shift'); // +0.1 s: 자막이 늦게 나온다
      await sleep(400);
      const after = await mpv('sub-text');
      const delay = await mpv('sub-delay');
      await key('Z', 'alt');
      return [before === line && !after && Math.abs(delay - 0.1) < 1e-6 && (await mpv('sub-delay')) === 0, `at 1.05 s "${before}", with +${delay} s "${after ?? ''}", reset ${await mpv('sub-delay')}`];
    });
    await check('subtitle is drawn on the picture', async () => {
      await seek(1.5);
      const a = path.join(WORK, 'sub-on.png');
      const b = path.join(WORK, 'sub-off.png');
      await state.mpv.mpv.command('screenshot-to-file', [a.replace(/\\/g, '/'), 'subtitles']);
      await state.mpv.mpv.command('screenshot-to-file', [b.replace(/\\/g, '/'), 'video']);
      const [x, y] = [a, b].map((f) => nativeImage.createFromPath(f).toBitmap());
      let changed = 0;
      for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) > 60) changed += 1;
      return [changed > 800 && changed < 60_000, `${changed} of ${x.length / 4} pixels differ`];
    });
  },

  async folder() {
    const folder = dir('여행 폴더');
    for (const [name, size] of [['영상 10.mp4', '480x270'], ['영상 2.mkv', '320x180'], ['영상 1.mp4', '640x360']]) make(path.join(folder, name), { sec: 3, size, v: H264('800k') });
    fs.writeFileSync(path.join(folder, '메모.txt'), 'x');
    const rows = () => page(`[...document.querySelectorAll('button[title]')].map((b) => b.title).filter((t) => t.startsWith(${JSON.stringify(folder)}) && /\\.(mp4|mkv)$/.test(t)).map((t) => t.split('\\\\').pop())`);
    const playing = () => path.basename(state.mpv?.lastStatus.filename ?? '');
    await check('folder opens as a list in natural order and plays the first', async () => {
      await sleep(1500);
      answers.open.push(folder);
      if (!(await press('폴더 열기'))) return [false, 'no folder button'];
      await until(() => playing() === '영상 1.mp4', 10_000);
      await sleep(400);
      await page(`(() => { const t = [...document.querySelectorAll('button,[role="tab"]')].find((e) => /폴더|목록/.test(e.innerText) && e.getAttribute('role') === 'tab'); if (t) t.click(); })()`);
      await sleep(300);
      const list = await rows();
      return [playing() === '영상 1.mp4' && list.join() === '영상 1.mp4,영상 2.mkv,영상 10.mp4', `playing ${playing()}, list ${list.join(', ')}`];
    });
    await check('goes on to the next file by itself, in order, and stops at the end', async () => {
      const seen = [playing()];
      const end = Date.now() + 20_000;
      while (Date.now() < end) {
        if (playing() !== seen.at(-1)) seen.push(playing());
        if (seen.length === 3 && state.mpv.lastStatus.eofReached) break;
        await sleep(100);
      }
      await sleep(1000);
      return [seen.join() === '영상 1.mp4,영상 2.mkv,영상 10.mp4' && playing() === '영상 10.mp4', seen.join(' -> ')];
    });
    await check('previous / next buttons', async () => {
      const seen = [playing()];
      for (const label of ['이전 영상', '이전 영상', '다음 영상']) {
        const from = playing();
        await press(label);
        await until(() => playing() !== from, 6000);
        seen.push(playing());
        await page(`window.offcut.mpv.command('pause')`);
      }
      return [seen.join() === '영상 10.mp4,영상 2.mkv,영상 1.mp4,영상 2.mkv', seen.join(' -> ')];
    });
    await check('Space plays again after the end', async () => {
      await page(`window.offcut.mpv.setProperty('loop-file', 'no')`);
      for (let i = 0; i < 4 && !(await page(`!!document.querySelector('[aria-label="재생이 끝나면: 재생 후 정지"]')`)); i += 1) {
        await page(`document.querySelector('[aria-label^="재생이 끝나면"]').click()`); await sleep(300);
      }
      await open(path.join(folder, '영상 1.mp4'));
      await until(() => state.mpv.lastStatus.eofReached, 8000);
      const end = await mpv('time-pos');
      await key('Space');
      await sleep(900);
      const again = await mpv('time-pos');
      return [end > 2.5 && again > 0.3 && again < 2 && (await mpv('pause')) === false, `ended at ${round(end)}, after Space ${round(again)}`];
    });
  },

  async 'resume-first'() {
    const file = make(dir('긴 영상 이어보기.mp4'), { sec: 200, size: '320x180', v: H264('300k') });
    await check('resume: watch, then quit with the window button', async () => {
      await open(file);
      await seek(95);
      await key('Space');
      await sleep(2500);
      const at = await mpv('time-pos');
      fs.writeFileSync(path.join(WORK, 'left-at.txt'), String(at));
      state.mainWindow.close();
      const text = await until(async () => (await dialogText()).includes('종료할까요') && dialogText(), 8000);
      if (!text) return [false, 'no quit window'];
      const quit = new Promise((resolve) => { app.once('will-quit', () => resolve(true)); });
      const proc = state.mpv.mpv.mpvPlayer;
      setTimeout(() => void press('종료').catch(() => {}), 50);
      const gone = await Promise.race([quit, sleep(12_000).then(() => false)]);
      return [gone && proc.exitCode !== null, `left at ${round(at)} s, quit ${gone}, mpv ended ${proc.exitCode !== null}`];
    });
  },
  async 'resume-second'() {
    await check('resume: the next start goes on from there', async () => {
      const left = Number(fs.readFileSync(path.join(WORK, 'left-at.txt'), 'utf8'));
      await sleep(1000);
      await open(dir('긴 영상 이어보기.mp4'));
      const text = await until(async () => { const n = await noticeText(); return n.includes('이어보기') && n; }, 6000);
      const at = await until(async () => { const t = await mpv('time-pos'); return t > 30 && t; }, 4000);
      await press('처음부터'); await sleep(700);
      const start = await mpv('time-pos');
      return [Math.abs(at - left) < 3 && !!text && start < 3, `left ${round(left)}, opened at ${round(at)}, notice "${text}", from the start: ${round(start)}`];
    });
    await check('resume: a short look at the first seconds is not kept', async () => {
      const file = make(dir('짧게 본 영상.mp4'), { sec: 120, size: '320x180', v: H264('300k') });
      await open(file); await seek(10); await key('Space'); await sleep(5500);
      await open(dir('긴 영상 이어보기.mp4')); await sleep(500);
      await open(file); await sleep(1500);
      const at = await mpv('time-pos');
      return [at < 4, `opened at ${round(at)}`];
    });
  },

  async export() {
    const long = make(dir('자르기 원본.mp4'), { sec: 30, v: H264('2M', 50) }); // 2 초마다 키프레임
    const source = frames(long);
    const total = source.length / SMALL;
    const range = async (a, b) => {
      const seen = [];
      for (const [at, k] of [[a, 'I'], [b, 'O']]) { await seek(at); seen.push(round(await mpv('time-pos'), 3)); await key(k); }
      const marks = await page(`[...document.querySelectorAll('[title^="구간 시작:"],[title^="구간 끝:"]')].map((e) => e.title).join(', ')`);
      if (Math.abs(seen[0] - a) > 0.05 || Math.abs(seen[1] - b) > 0.05 || marks.split(',').length !== 2) throw new Error(`range ${a}-${b}: mpv at ${seen.join(' / ')}, screen shows ${marks || 'nothing'}, focus ${await page('document.activeElement?.outerHTML?.slice(0, 120)')}, dialog "${await dialogText()}"`);
    };
    const run = async (action, name) => {
      const out = path.join(WORK, '결과', name);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      answers.save.push(out);
      menu(action);
      let last = '';
      const text = await until(async () => {
        const d = await dialogText();
        if (d) return `FAILED: ${d.replace(/\s+/g, ' ').slice(0, 200)}`;
        const n = await noticeText();
        if (n) last = n;
        return n.includes('저장했어요') && n.includes(name.replace(/\.[^.]+$/, '')) && fs.existsSync(out) && n;
      }, 60_000);
      await closeDialogs();
      if (!text || text.startsWith('FAILED')) throw new Error(text || `nothing happened: ${last}`);
      return out;
    };
    const ends = (out, src = source) => { const f = frames(out); return [match(f, 0, src), match(f, f.length / SMALL - 1, src), f.length / SMALL]; };

    await check('lossless clip mp4, 5.0-9.0 s', async () => {
      await open(long); await range(5, 9);
      const out = await run('extractClip', '무손실 조각.mp4');
      const p = probe(out);
      const [a, b, n] = ends(out);
      const heard = sound(out, 0.1, 0.3);
      const ok = p.video.codec_name === 'h264' && a.diff < 0.5 && b.diff < 0.5 && a.frame >= 100 && a.frame <= 125 && Math.abs(b.frame - 225) <= 3 && p.duration > 3.9 && p.duration < 5.2 && heard.rms > 3000;
      return [ok, `length ${round(p.duration)} s, ${n} frames = source ${a.frame}-${b.frame} (${a.frame / 25}-${b.frame / 25} s), difference ${a.diff}, ${p.video.codec_name}/${p.audio[0]?.codec_name}, sound ${heard.rms} rms ${heard.hz} Hz`];
    });
    await check('re-encoded clip mp4, 5.0-9.0 s, exact', async () => {
      await range(5, 9);
      const out = await run('exportClip', '재인코딩 조각.mp4');
      const p = probe(out);
      const [a, b, n] = ends(out);
      const heard = [0.2, 3.2].map((t) => sound(out, t, 0.5));
      const ok = Math.abs(p.duration - 4) < 0.1 && n >= 99 && n <= 101 && Math.abs(a.frame - 125) <= 1 && Math.abs(b.frame - 224) <= 1 && a.diff < 6 && p.video.width === 640 && Math.abs(heard[0].hz - 900) < 40 && Math.abs(heard[1].hz - 1200) < 40;
      return [ok, `length ${round(p.duration)} s, ${n} frames = source ${a.frame}-${b.frame}, difference ${a.diff}, ${p.video.width}x${p.video.height} ${p.video.pix_fmt}, sound ${heard.map((h) => `${h.hz} Hz`).join(' / ')} (expected 900 / 1200)`];
    });
    await check('GIF, 5.0-8.0 s', async () => {
      await range(5, 8);
      const out = await run('exportGif', '움짤.gif');
      const p = probe(out);
      const [a, b, n] = ends(out);
      const ok = p.video.codec_name === 'gif' && p.video.width === 480 && p.video.height === 270 && Math.abs(p.duration - 3) < 0.15 && Math.abs(n - 45) <= 1 && Math.abs(a.frame - 125) <= 1 && b.frame > 220 / 1.12 && b.frame <= 201 && a.diff < 15;
      return [ok, `${p.video.width}x${p.video.height}, ${round(p.duration)} s, ${n} frames, source ${a.frame}-${b.frame}, difference ${a.diff}, ${Math.round(p.size / 1024)} KB`];
    });
    await check('WebP, 5.0-8.0 s', async () => {
      const out = await run('exportGif', '움짤.webp');
      const b = fs.readFileSync(out);
      let at = 12; let n = 0; let ms = 0; let size = '';
      while (at + 8 <= b.length) {
        const id = b.toString('latin1', at, at + 4); const len = b.readUInt32LE(at + 4);
        if (id === 'VP8X') size = `${b.readUIntLE(at + 12, 3) + 1}x${b.readUIntLE(at + 15, 3) + 1}`;
        if (id === 'ANMF') { n += 1; ms += b.readUIntLE(at + 8 + 12, 3); }
        at += 8 + len + (len & 1);
      }
      const shown = await page(`new Promise((r) => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = 'data:image/webp;base64,${b.length < 8e6 ? b.toString('base64') : ''}'; })`).catch(() => 'blocked');
      return [size === '480x270' && n >= 40 && Math.abs(ms - 3000) < 150, `${size}, ${n} frames, ${ms} ms, ${Math.round(b.length / 1024)} KB, browser width ${shown}`];
    });
    await check('lossless clip keeps both sound tracks (mkv)', async () => {
      const two = dir('두 소리.mkv');
      ff(['-i', long, '-f', 'lavfi', '-i', 'sine=2000:d=30', '-map', '0:v', '-map', '0:a', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', two]);
      await open(two); await range(4, 8);
      const p = probe(await run('extractClip', '두 소리 조각.mkv'));
      return [p.audio.length === 2 && p.frames >= 99 && Math.abs(p.duration - 4) < 0.3, `${p.audio.length} sound tracks, ${p.frames} frames, ${round(p.duration)} s`];
    });
    await check('lossless clip of a short TS range never saves a file without picture', async () => {
      const ts = make(dir('방송.ts'), { sec: 12, v: H264('2M', 50) });
      await open(ts);
      const start = `${await mpv('demuxer-start-time')}, length ${await mpv('duration')}`;
      await range(4.5, 5.5);
      try {
        const p = probe(await run('extractClip', '방송 조각.ts'));
        return [p.frames > 0, `saved, ${p.frames} frames, start ${start}`];
      } catch (error) {
        return [error.message.includes('FAILED') && !fs.existsSync(path.join(WORK, '결과', '방송 조각.ts')), `refused: ${error.message}`];
      }
    });
    await check('lossless clip of a longer TS range (3.0-9.0 s)', async () => {
      const ts = dir('방송.ts');
      await range(3, 9);
      const out = await run('extractClip', '방송 긴 조각.ts');
      const [a, b, n] = ends(out, frames(ts));
      return [n >= 125 && a.frame <= 101 && b.frame >= 220, `${n} frames = source ${a.frame / 25}-${b.frame / 25} s`];
    });
    await check('re-encoded clip of an odd-sized video (641x361)', async () => {
      const odd = make(dir('홀수.webm'), { sec: 6, size: '641x361', v: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-pix_fmt', 'yuv420p'], a: ['-c:a', 'libopus'] });
      await open(odd); await range(1, 3);
      const p = probe(await run('exportClip', '홀수 조각.mp4'));
      return [p.video.width === 640 && p.video.height === 360 && Math.abs(p.duration - 2) < 0.1, `${p.video.width}x${p.video.height}, ${round(p.duration)} s, ${p.frames} frames`];
    });
    await check('re-encoded clip of a 10-bit video plays everywhere (8-bit 4:2:0)', async () => {
      const ten = make(dir('10비트.mkv'), { sec: 6, v: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-pix_fmt', 'yuv420p10le'], a: ['-c:a', 'libopus'] });
      await open(ten); await range(1, 3);
      const p = probe(await run('exportClip', '10비트 조각.mp4'));
      return [p.video.pix_fmt === 'yuv420p' && Math.abs(p.duration - 2) < 0.1, `${p.video.pix_fmt} ${p.video.profile}, ${round(p.duration)} s`];
    });
    await check('note (N) and marker files', async () => {
      await open(long); await seek(12); await key('S'); await sleep(600);
      const xmp = await page(`window.offcut.markers.exportXmp({ videoPath: ${JSON.stringify(long)}, captures: [{ time: 12, name: 'Capture 1' }], fps: 25 })`);
      const body = fs.readFileSync(xmp, 'utf8');
      return [path.dirname(xmp).toLowerCase() === path.dirname(long).toLowerCase() && /startTime[=>"]+300\b/.test(body), `${xmp}, ${(body.match(/startTime[^/]{0,20}/) ?? [''])[0]}`];
    });
    write(`INFO | source frames ${total}`);
  },

  async reduce() {
    const run = async (key_, name) => {
      await sleep(600);
      if (!(await press('용량 줄이기'))) throw new Error('no 용량 줄이기 button');
      await until(() => page(`!!document.querySelector('input[name="preset"][value="${key_}"]')`), 5000);
      await page(`document.querySelector('input[name="preset"][value="${key_}"]').click()`);
      await sleep(300);
      await page(`(() => { const set = (label, v) => { const e = document.querySelector('[aria-label="' + label + '"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); };
        set('저장할 폴더', ${JSON.stringify(path.join(WORK, '결과'))}); set('저장할 파일 이름', ${JSON.stringify(name)}); })()`);
      await sleep(200);
      const promise = await page(`(document.querySelector('.dialog-foot')?.innerText ?? '').split('\\n')[0]`);
      const started = Date.now();
      await press('변환 시작');
      const text = await until(async () => { const t = await dialogText(); return /변환을 마쳤어요|변환하지 못했어요|변환하지 않았어요/.test(t) && t; }, 200_000, 300);
      const seconds = Math.round((Date.now() - started) / 1000);
      await press('닫기'); await sleep(300);
      await closeDialogs();
      if (!text || !text.includes('변환을 마쳤어요')) throw new Error((text || 'no end in 200 s').replace(/\s+/g, ' ').slice(-400));
      const out = path.join(WORK, '결과', name);
      return { out, promise, seconds, warning: /목표 용량을 넘었|원본\(/.exec(text)?.[0] ?? '', ...probe(out) };
    };
    fs.mkdirSync(path.join(WORK, '결과'), { recursive: true });
    const { detectEncoders } = require(path.join(APP, 'electron', 'transcode.js'));
    write(`INFO | encoders on this machine: ${(await detectEncoders(path.join(BIN, 'ffmpeg.exe'))).join(', ')}`);
    const big = make(dir('큰 영상.mp4'), { sec: 40, size: '1920x1080', noise: true, v: H264('12M', 50), a: ['-c:a', 'aac', '-b:a', '192k'] });
    const src = probe(big);
    const mb = (n) => round(n / 1048576);
    write(`INFO | source ${mb(src.size)} MB, ${round(src.duration)} s, 1920x1080`);
    const describe = (r) => `${mb(r.size)} MB of ${mb(src.size)} MB, promised "${r.promise}", ${r.video?.width}x${r.video?.height} ${r.video?.pix_fmt}, ${round(r.duration)} s, ${r.frames} frames, took ${r.seconds} s ${r.warning}`;
    const same = (r) => { const heard = sound(r.out, 3.2, 0.5); return Math.abs(r.duration - src.duration) < 0.2 && heard.rms > 2000 && Math.abs(heard.hz - 700) < 40; };
    await open(big); await page(`window.offcut.mpv.command('pause')`);
    await until(() => page(`document.body.innerText.length > 0`), 1000); await sleep(1500);
    await check('size fit: Discord 8 MB', async () => { const r = await run('discord-8mb', '디스코드 8.mp4'); return [r.size <= 8 * 1048576 && r.size > 3 * 1048576 && same(r) && r.frames > 0, describe(r)]; });
    await check('size fit: Discord 25 MB', async () => { const r = await run('discord-25mb', '디스코드 25.mp4'); return [r.size <= 25 * 1048576 && r.size > 5 * 1048576 && same(r), `${round((r.size / 25 / 1048576) * 100, 0)} % of the limit | ${describe(r)}`]; });
    await check('size fit: KakaoTalk 300 MB on a smaller source does not grow', async () => { const r = await run('kakao-300mb', '카톡.mp4'); return [r.size <= src.size && same(r), describe(r)]; });
    await check('half bitrate keeps size of picture and halves the file', async () => { const r = await run('bitrate-half', '절반.mp4'); const ratio = r.size / src.size; return [ratio > 0.35 && ratio < 0.58 && r.video.width === 1920 && r.frames === src.frames && same(r), `${round(ratio * 100, 1)} % | ${describe(r)}`]; });
    await check('web 720p', async () => { const r = await run('preview-720p', '웹.mp4'); return [r.video.width === 1280 && r.video.height === 720 && same(r), describe(r)]; });
    await check('YouTube 1080p', async () => { const r = await run('youtube-1080p', '유튜브.mp4'); return [r.video.width === 1920 && r.video.height === 1080 && same(r), describe(r)]; });
    await check('sound only MP3', async () => { const r = await run('audio-mp3', '소리.mp3'); return [!r.video && r.audio[0].codec_name === 'mp3' && same(r), `${mb(r.size)} MB, ${r.audio[0].bit_rate} bit/s, ${round(r.duration)} s`]; });
    await check('size fit: Discord 25 MB on an ordinary, calmer video', async () => {
      const calm = make(dir('보통 영상.mp4'), { sec: 60, size: '1920x1080', v: H264('8M', 50) });
      await open(calm); await sleep(1500);
      const r = await run('discord-25mb', '보통 25.mp4');
      return [r.size <= 25 * 1048576 && Math.abs(r.duration - 60) < 0.2, `${mb(r.size)} MB of ${mb(fs.statSync(calm).size)} MB, promised "${r.promise}", ${r.video.width}x${r.video.height}, took ${r.seconds} s`];
    });
    await check('portrait video to 720p', async () => {
      await open(make(dir('세로.mp4'), { sec: 5, size: '1080x1920', v: H264('4M') })); await sleep(1500);
      const r = await run('preview-720p', '세로 웹.mp4');
      return [r.video.width === 720 && r.video.height === 1280, `${r.video.width}x${r.video.height}`];
    });
    await check('odd-sized 10-bit video, half bitrate', async () => {
      await open(make(dir('홀수 10비트.mkv'), { sec: 5, size: '641x361', noise: true, v: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '4M', '-pix_fmt', 'yuv420p10le'], a: ['-c:a', 'libopus'] })); await sleep(1500);
      const r = await run('bitrate-half', '홀수 절반.mp4');
      return [r.video.width === 640 && r.video.height === 360 && r.video.pix_fmt === 'yuv420p', `${r.video.width}x${r.video.height} ${r.video.pix_fmt}, ${mb(r.size)} MB of ${mb(fs.statSync(dir('홀수 10비트.mkv')).size)} MB`];
    });
    await check('output name Windows does not allow is refused before converting', async () => {
      const text = await run('preview-720p', '이상한:이름.mp4').then(() => 'converted', (e) => e.message);
      return [text.includes('쓸 수 없는'), text.slice(-200)];
    });
  },
};

process.on('uncaughtException', (error) => { write(`FAIL | ${PHASE}: main process error | ${error.stack?.replace(/\s+/g, ' ').slice(0, 500)}`); });
app.whenReady().then(async () => {
  await until(() => state.rendererReady && state.mpv?.started, 40_000);
  if (!state.rendererReady || !state.mpv?.started) write(`FAIL | ${PHASE}: start | screen ready ${state.rendererReady}, mpv started ${state.mpv?.started}`);
  await sleep(1500);
  try { await phases[PHASE](); } catch (error) { write(`FAIL | ${PHASE}: stopped | ${error.stack?.replace(/\s+/g, ' ').slice(0, 500)}`); }
  const proc = state.mpv?.mpv?.mpvPlayer;
  try { proc?.kill(); } catch { /* 이미 끝났다 */ }
  app.exit(0);
});
