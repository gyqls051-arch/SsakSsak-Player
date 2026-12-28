const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const state = require('./state.js');
const {
  commitOutput,
  createTempPath,
  recordGeneratedPath,
  spawnTracked,
} = require('./utils.js');

const TRANSCODE_TIMEOUT_MS = 6 * 60 * 60 * 1_000;
const MAX_STDERR_BYTES = 256 * 1024;

// ---------- helpers ----------

// 긴 변을 maxDim 안으로 줄인다 (세로 영상은 높이 기준). 원본보다 키우지 않고 짝수로 맞춘다. 싹싹압축기와 같다.
function scaleFilter(maxDim) {
  const long = (side) => `max(2,trunc(min(${maxDim},${side})/2)*2)`;
  return `scale='if(gte(iw,ih),${long('iw')},-2)':'if(gte(iw,ih),-2,${long('ih')})':flags=lanczos`;
}

// H.264 는 짝수 크기만 받는 인코더가 많다. 홀수면 끝 한 줄만 자르고, 짝수면 그대로 둔다.
const EVEN_SIZE = 'crop=trunc(iw/2)*2:trunc(ih/2)*2';
// 10비트 · 4:4:4 원본(아이폰 HDR 등)을 그대로 넘기면 인코더가 실패하거나, 흔한 기기에서 재생되지 않는 파일이 된다.
const COMMON_PIXELS = 'format=yuv420p|nv12';

function formatMB(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------- target size ----------
// 목표 용량 프리셋의 계획 · 재시도. 규칙과 값은 싹싹압축기와 같다.

const SAFETY_MARGIN = 0.92; // 컨테이너와 비트레이트 오차 몫을 남긴다
const SOURCE_CAP_RATIO = 0.9; // 원본이 목표보다 작으면 원본보다 커지지 않게 한다
const MIN_VIDEO_KBPS = 80;
const MIN_AUDIO_KBPS = 48;
const MAX_VIDEO_KBPS = 50_000;
const MAX_OPENH264_KBPS = 25_000;
const MAX_TARGET_RETRIES = 3;
const WIDTH_LADDER = [1920, 1280, 854, 640, 480, 426, 320, 240];
const FPS_LADDER = [30, 24, 15, 12, 10];

function widthForBitrate(kbps) {
  if (kbps >= 1500) return 1920;
  if (kbps >= 700) return 1280;
  if (kbps >= 200) return 854;
  if (kbps >= 130) return 640;
  if (kbps >= 90) return 480;
  return 426;
}

// Infinity 는 원본의 프레임 수를 그대로 둔다는 뜻이다.
function fpsForBitrate(kbps) {
  if (kbps >= 250) return Infinity;
  if (kbps >= 160) return 24;
  if (kbps >= 100) return 15;
  return 12;
}

const nextRung = (ladder, current) => ladder.find((value) => value < current) ?? ladder.at(-1);

/** 첫 변환의 비트레이트 · 화면 크기 · 프레임 수. inputSize 를 모르면 0. */
function planTargetSize({ targetBytes, audioKbps, durationSec, inputSize }) {
  if (!durationSec || durationSec <= 0) {
    throw new Error('비트레이트 계산을 위한 영상 길이가 없습니다');
  }
  const kbpsOf = (bytes) => (bytes * 8) / durationSec / 1000;
  const budget = kbpsOf(targetBytes * SAFETY_MARGIN);
  const total = inputSize > 0 ? Math.min(budget, kbpsOf(inputSize) * SOURCE_CAP_RATIO) : budget;
  let audio = audioKbps;
  if (total < 400) audio = MIN_AUDIO_KBPS;
  else if (total < 600) audio = Math.min(audio, 64);
  const clamp = (kbps) => Math.min(MAX_VIDEO_KBPS, Math.max(MIN_VIDEO_KBPS, Math.floor(kbps)));
  // 원본이 작아 비트레이트를 낮춘 것이면 화면 크기와 프레임 수는 그대로 둔다.
  const room = clamp(budget - audio);
  return { videoKbps: clamp(total - audio), audioKbps: audio, maxWidth: widthForBitrate(room), fps: fpsForBitrate(room) };
}

/** 결과가 한도보다 클 때 다시 할 계획. 더 낮출 것이 없으면 null. */
function planRetry(plan, actualBytes, limitBytes) {
  const scale = Math.min(0.85, Math.max(0.25, (limitBytes * 0.88) / actualBytes));
  const videoKbps = Math.max(MIN_VIDEO_KBPS, Math.floor(plan.videoKbps * scale));
  const audioKbps = Math.min(plan.audioKbps, videoKbps < 300 ? MIN_AUDIO_KBPS : 64);
  let maxWidth = Math.min(plan.maxWidth, widthForBitrate(videoKbps));
  let fps = Math.min(plan.fps, fpsForBitrate(videoKbps));
  if (scale < 0.8) {
    maxWidth = Math.min(maxWidth, nextRung(WIDTH_LADDER, plan.maxWidth));
    fps = Math.min(fps, nextRung(FPS_LADDER, plan.fps));
  }
  const next = { videoKbps, audioKbps, maxWidth, fps };
  return Object.keys(next).some((key) => next[key] < plan[key]) ? next : null;
}

const COMMON_OUT = (output) => ['-movflags', '+faststart', '-y', output];

// ---------- encoder detection ----------
// LGPL ffmpeg 빌드에는 libx264(GPL)가 없다. 컴파일 목록만이 아니라 실제 짧은
// 인코드를 돌려보고 되는 인코더만 남긴다 (GPU/드라이버 없으면 nvenc 등은 실행 시 사망).

const ENCODER_PRIORITY = [
  'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf', 'libopenh264', 'libx264',
];

const PROBE_TIMEOUT_MS = 8_000;

let _encoderCache = null;

// 조사용 ffmpeg 도 본 작업과 같은 추적 목록에 넣어, 취소 · 종료 때 함께 멈추게 한다.
function _runProbe(ffmpegBin, args, task) {
  return new Promise((resolve) => {
    let out = '';
    const proc = spawnTracked(
      ffmpegBin,
      ['-hide_banner', ...args],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
      PROBE_TIMEOUT_MS,
    );
    if (task) task.proc = proc;
    const finish = (ok) => {
      if (task?.proc === proc) task.proc = null;
      resolve({ ok, out });
    };
    proc.stdout.on('data', (c) => (out += c.toString()));
    proc.on('error', () => finish(false));
    proc.on('close', (code) => finish(code === 0));
  });
}

/**
 * 실제로 동작하는 H.264 인코더를 우선순위대로 최대 2개 돌려준다.
 * task.cancelled 가 켜지거나 앱이 종료 중이면 남은 조사를 건너뛰고 빈 배열을 돌려준다.
 */
async function detectEncoders(ffmpegBin, task) {
  if (_encoderCache) return _encoderCache;
  const stopped = () => !!task?.cancelled || state.isQuitting;
  if (stopped()) return [];
  const { out } = await _runProbe(ffmpegBin, ['-encoders'], task);
  const list = ENCODER_PRIORITY.filter((e) => new RegExp(`\\b${e}\\b`).test(out));
  const working = [];
  for (const enc of list.length ? list : ['libopenh264']) {
    if (stopped()) return [];
    const { ok } = await _runProbe(ffmpegBin, [
      '-f', 'lavfi', '-i', 'testsrc=duration=0.1:size=128x128:rate=1', '-c:v', enc, '-f', 'null', '-',
    ], task);
    if (ok) working.push(enc);
    if (working.length >= 2) break;
  }
  if (stopped()) return [];
  if (!working.length) return ['libopenh264']; // 일시적인 실패일 수 있으니 기억하지 않는다
  _encoderCache = working;
  return working;
}

/**
 * 변환 한 건의 등록표. 인코더를 조사하기 전부터 state.currentJob 에 올려,
 * 준비 중에도 종료 경고 · 취소 · 중복 시작 차단이 똑같이 동작하게 한다.
 *
 *   취소 가능(조사 · 변환) ──ffmpeg 성공──▶ 저장 중(committing)
 *
 * 취소를 받아들였으면(true) 파일은 저장되지 않고, 저장 중이면 취소를 거절한다(false).
 */
function createTranscodeTask() {
  return {
    jobId: randomUUID(),
    cancelled: false,
    proc: null,
    job: null,
    cancel() {
      if (this.job?.committing) return false;
      this.cancelled = true;
      this.job?.cancel();
      try { this.proc?.kill(); } catch { /* already exited */ }
      return true;
    },
  };
}

// 품질 모드 인자 — 인코더별 문법 차이 흡수.
function encQualityArgs(enc, crf) {
  switch (enc) {
    case 'libx264':      return ['-preset', 'medium', '-crf', String(crf)];
    case 'h264_nvenc':   return ['-preset', 'p5', '-rc', 'vbr', '-cq', String(crf)];
    case 'h264_qsv':     return ['-global_quality', String(crf)];
    case 'h264_amf':     return ['-quality', 'balanced', '-rc', 'qvbr', '-qvbr_quality_level', String(crf)];
    case 'h264_mf':      return ['-quality', '70'];
    default:             return ['-q:v', String(crf)];
  }
}

// 비트레이트 모드 인자 — 모든 인코더가 -b:v 를 받는다.
function encRateArgs(enc, kbps) {
  const base = ['-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`];
  if (enc === 'libopenh264') return [...base, '-profile:v', 'high'];
  return base;
}

// h264_mf 는 낮은 비트레이트에서 요청을 크게 넘기므로, 목표 용량 프리셋에서는 openh264 를 먼저 쓴다.
function preferBitrateEncoder(encoders) {
  if (!encoders.includes('libopenh264') || !encoders.includes('h264_mf')) return encoders;
  return [...encoders.filter((e) => e !== 'libopenh264' && e !== 'h264_mf'), 'libopenh264', 'h264_mf'];
}

function buildTargetSizeArgs({ input, output, enc, plan }) {
  const kbps = enc === 'libopenh264' ? Math.min(plan.videoKbps, MAX_OPENH264_KBPS) : plan.videoKbps;
  const rateControl = { libopenh264: ['-rc_mode', 'bitrate'], h264_mf: ['-rate_control', 'cbr'] }[enc] || [];
  const fps = Number.isFinite(plan.fps) ? `fps='min(${plan.fps},source_fps)',` : '';
  return [
    '-i', input,
    '-c:v', enc || 'libopenh264', ...encRateArgs(enc, kbps), ...rateControl,
    '-vf', `${fps}${scaleFilter(plan.maxWidth)},${COMMON_PIXELS}`,
    '-c:a', 'aac', '-b:a', `${plan.audioKbps}k`,
    ...COMMON_OUT(output),
  ];
}

// ---------- presets ----------
// Each entry is self-contained: declare what inputs you need + how to build
// the FFmpeg args. To add a new preset, just add one entry below.

const PRESET_MAP = {
  'youtube-1080p': {
    label: '유튜브 1080p (H.264 · CRF 23)',
    description: '1080p 다운스케일, 품질 우선, 사이즈 가변',
    ext: '.mp4',
    needs: {},
    buildArgs: ({ input, output, enc }) => [
      '-i', input,
      '-c:v', enc || 'libopenh264', ...encQualityArgs(enc, 23),
      '-vf', `${scaleFilter(1920)},${COMMON_PIXELS}`,
      '-c:a', 'aac', '-b:a', '192k',
      ...COMMON_OUT(output),
    ],
  },

  'preview-720p': {
    label: '웹 미리보기 720p (H.264 · CRF 28)',
    description: '720p 다운스케일, 작은 사이즈',
    ext: '.mp4',
    needs: {},
    buildArgs: ({ input, output, enc }) => [
      '-i', input,
      '-c:v', enc || 'libopenh264', ...encQualityArgs(enc, 28),
      '-vf', `${scaleFilter(1280)},${COMMON_PIXELS}`,
      '-c:a', 'aac', '-b:a', '128k',
      ...COMMON_OUT(output),
    ],
  },

  'kakao-300mb': {
    label: '카카오톡 300MB (PC 첨부 한도)',
    description: '300MB 안으로 줄임 · 영상이 길면 해상도도 낮춤',
    ext: '.mp4',
    needs: { duration: true },
    targetBytes: 300 * 1024 * 1024,
    audioKbps: 128,
    buildArgs: buildTargetSizeArgs,
  },

  'discord-8mb': {
    label: '디스코드 8MB (Nitro 없음)',
    description: '8MB 안으로 줄임 · 영상이 길면 해상도도 낮춤',
    ext: '.mp4',
    needs: { duration: true },
    targetBytes: 8 * 1024 * 1024,
    audioKbps: 96,
    buildArgs: buildTargetSizeArgs,
  },

  'discord-25mb': {
    label: '디스코드 25MB (Nitro Basic)',
    description: '25MB 안으로 줄임 · 영상이 길면 해상도도 낮춤',
    ext: '.mp4',
    needs: { duration: true },
    targetBytes: 25 * 1024 * 1024,
    audioKbps: 96,
    buildArgs: buildTargetSizeArgs,
  },

  'bitrate-half': {
    label: '비트레이트 절반 (해상도 유지)',
    description: '원본 비트레이트의 50% · 해상도/FPS 그대로',
    ext: '.mp4',
    needs: { inputBitrate: true },
    buildArgs: ({ input, output, inputBitrate, enc }) => {
      if (!inputBitrate || inputBitrate <= 0) {
        throw new Error('원본 영상의 비트레이트 정보가 없습니다 (ffprobe 결과 누락)');
      }
      const totalKbps = inputBitrate / 1000;
      const targetKbps = Math.max(200, Math.floor(totalKbps * 0.5 - 96));
      return [
        '-i', input,
        '-c:v', enc || 'libopenh264', ...encRateArgs(enc, targetKbps),
        '-vf', `${EVEN_SIZE},${COMMON_PIXELS}`,
        '-c:a', 'aac', '-b:a', '96k',
        ...COMMON_OUT(output),
      ];
    },
  },

  'audio-mp3': {
    label: '오디오만 추출 (MP3 192k)',
    description: '비디오 제거, MP3 변환',
    ext: '.mp3',
    needs: {},
    buildArgs: ({ input, output }) => [
      '-i', input,
      '-vn', '-c:a', 'libmp3lame', '-b:a', '192k',
      '-y', output,
    ],
  },
};

function listPresets() {
  return Object.entries(PRESET_MAP).map(([key, p]) => ({
    key,
    label: p.label,
    description: p.description,
    ext: p.ext,
    needsDuration: !!p.needs.duration,
    needsInputBitrate: !!p.needs.inputBitrate,
  }));
}

// ---------- job ----------

class TranscodeJob {
  constructor({ ffmpegBin, input, output, replace = null, presetKey, duration, inputBitrate, encoders, onProgress, onCommitting }) {
    const preset = PRESET_MAP[presetKey];
    if (!preset) throw new Error(`Unknown preset: ${presetKey}`);

    this.ffmpegBin = ffmpegBin;
    this.preset = preset;
    this.input = input;
    this.output = output;
    /** 덮어쓰기를 허락받은 기존 파일의 식별값 (utils.fileIdentity). 없으면 새 파일로만 저장. */
    this.replace = replace;
    this._inputBitrate = inputBitrate;
    // encoders: 우선순위 후보 배열 — 시작 직후 사망하면 다음 인코더로 재시도.
    const candidates = Array.isArray(encoders) && encoders.length ? encoders : ['libopenh264'];
    this.encoders = preset.targetBytes ? preferBitrateEncoder(candidates) : candidates;
    this.duration = duration;
    this.onProgress = onProgress;
    this.onCommitting = onCommitting;
    this.proc = null;
    this.cancelled = false;
    /** 최종 파일을 저장하는 중. 이때부터는 취소할 수 없다. */
    this.committing = false;
    this.stderrTail = [];
    this.usedEncoder = null;
    /** 목표 용량이나 원본 크기를 넘긴 채 저장했을 때 화면에 보여 줄 말. */
    this.warning = null;
  }

  // ffmpeg 를 한 번 돌려 temp 에 쓴다. 실패 · 취소하면 temp 를 지우고 던진다.
  _runOnce(enc, temp, plan) {
    // Restrict ffmpeg to local file/pipe protocols so a crafted input path
    // can't be interpreted as a network/concat/subfile protocol URL. The
    // whitelist must precede the first -i, so prepend it to the preset args.
    const args = ['-protocol_whitelist', 'file,pipe',
      ...this.preset.buildArgs({ input: this.input, output: temp, duration: this.duration, inputBitrate: this._inputBitrate, enc, plan })];
    this.stderrTail = [];
    return new Promise((resolve, reject) => {
      const started = Date.now();
      let settled = false;
      const rejectOnce = async (error) => {
        if (settled) return;
        settled = true;
        this.proc = null;
        await fs.promises.unlink(temp).catch(() => {});
        reject(error);
      };
      const resolveOnce = (value) => {
        if (settled) return;
        settled = true;
        this.proc = null;
        resolve(value);
      };

      this.proc = spawnTracked(
        this.ffmpegBin,
        args,
        { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
        TRANSCODE_TIMEOUT_MS,
      );

      this.proc.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue;
          this.stderrTail.push(line.slice(-4_096));
          while (Buffer.byteLength(this.stderrTail.join('\n'), 'utf8') > MAX_STDERR_BYTES) {
            this.stderrTail.shift();
          }
        }
        const tm = text.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (tm) {
          const seconds = +tm[1] * 3600 + +tm[2] * 60 + parseFloat(tm[3]);
          const ratio = this.duration > 0 ? Math.min(1, seconds / this.duration) : 0;
          this.onProgress?.({ seconds, ratio });
        }
      });

      this.proc.on('error', (error) => {
        if (!error.earlyDeath) error.earlyDeath = true;
        void rejectOnce(error);
      });

      this.proc.on('close', (code) => {
        const proc = this.proc;
        const wasCancelled = this.cancelled;
        if (wasCancelled) {
          void rejectOnce(new Error('사용자에 의해 취소됨'));
        } else if (proc?.ssakssakTimedOut) {
          void rejectOnce(new Error('트랜스코딩 실행 시간이 초과되었습니다'));
        } else if (code === 0) {
          this.usedEncoder = enc;
          resolveOnce(temp);
        } else {
          const tail = this.stderrTail.slice(-8).join('\n');
          const err = new Error(`ffmpeg exited ${code}\n${tail}`);
          err.earlyDeath = Date.now() - started < 3000;
          void rejectOnce(err);
        }
      });
    });
  }

  async _runWithEncoders(plan) {
    let lastErr = null;
    for (const enc of this.encoders) {
      if (this.cancelled) break;
      try {
        return await this._runOnce(enc, createTempPath(this.output), plan);
      } catch (e) {
        lastErr = e;
        if (this.cancelled || !e.earlyDeath) break;
      }
    }
    throw lastErr || new Error('사용자에 의해 취소됨');
  }

  /**
   * 목표 용량에 맞춰 변환하고 가장 작은 결과의 임시 파일을 돌려준다. 목표(원본이 더 작으면 원본)보다
   * 크면 비트레이트 · 화면 크기 · 프레임 수를 낮춰 최대 3번 다시 한다. 그래도 크면 warning 에 남긴다.
   */
  async _runToTarget() {
    const { targetBytes, audioKbps } = this.preset;
    const inputSize = fs.statSync(this.input).size;
    const limit = inputSize > 0 ? Math.min(inputSize, targetBytes) : targetBytes;
    let plan = planTargetSize({ targetBytes, audioKbps, durationSec: this.duration, inputSize });
    let best = await this._runWithEncoders(plan);
    try {
      let size = fs.statSync(best).size;
      for (let retry = 1; retry <= MAX_TARGET_RETRIES && size > limit; retry += 1) {
        plan = planRetry(plan, size, limit);
        if (!plan || this.cancelled || state.isQuitting) break;
        this.onProgress?.({
          seconds: 0,
          ratio: 0,
          retry: size > targetBytes
            ? `목표보다 커서 ${retry + 1}번째로 더 줄이고 있어요`
            : `원본보다 커지지 않게 ${retry + 1}번째로 더 줄이고 있어요`,
        });
        let next;
        try {
          next = await this._runWithEncoders(plan);
        } catch (error) {
          if (this.cancelled || state.isQuitting) throw error;
          break; // 다시 하다 실패하면 앞의 결과를 쓴다
        }
        const nextSize = fs.statSync(next).size;
        const worse = nextSize < size ? best : next;
        if (worse === best) [best, size] = [next, nextSize];
        await fs.promises.unlink(worse).catch(() => {});
        if (worse === next) break;
      }
      if (size > targetBytes) {
        this.warning = `목표 용량을 넘었어요 (실제 ${formatMB(size)} / 목표 ${formatMB(targetBytes)}). 영상 길이를 줄이거나 더 큰 프리셋을 골라 주세요.`;
      } else if (inputSize > 0 && size > inputSize) {
        this.warning = `결과 파일(${formatMB(size)})이 원본(${formatMB(inputSize)})보다 커졌어요. 원본 파일을 그대로 쓰는 편이 좋아요.`;
      }
      return best;
    } catch (error) {
      await fs.promises.unlink(best).catch(() => {});
      throw error;
    }
  }

  async run() {
    const temp = await (this.preset.targetBytes ? this._runToTarget() : this._runWithEncoders());
    try {
      if (this.cancelled) throw new Error('사용자에 의해 취소됨');
      this.committing = true;
      this.onCommitting?.();
      this.target = { path: this.output, replace: this.replace };
      return recordGeneratedPath(await commitOutput(temp, this.target));
    } catch (error) {
      await fs.promises.unlink(temp).catch(() => {});
      throw error;
    }
  }

  cancel() {
    if (this.committing) return;
    this.cancelled = true;
    if (this.proc) {
      // The child may have already exited between the close event and here.
      try { this.proc.kill('SIGTERM'); } catch { /* already dead */ }
      setTimeout(() => {
        if (this.proc) {
          try { this.proc.kill('SIGKILL'); } catch { /* already dead */ }
        }
      }, 2000);
    }
  }
}

module.exports = { EVEN_SIZE, TranscodeJob, createTranscodeTask, listPresets, detectEncoders, encQualityArgs, scaleFilter, planTargetSize, planRetry };
