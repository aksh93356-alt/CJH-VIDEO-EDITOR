'use strict';

// ============================================================
// CJH VIDEO EDITOR - FFmpeg service
// Everything that talks to FFmpeg lives here:
//   - finds ffmpeg.exe and ffprobe.exe
//   - reads information about a media file (length, size, codec)
//   - makes thumbnails and audio waveforms
//   - runs FFmpeg jobs with progress and cancel (the export
//     engine in Phase 9 uses runFfmpeg)
// Uses only CPU. No graphics card is needed.
// ============================================================

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');

// ------------------------------------------------------------
// Settings
// ------------------------------------------------------------
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);

const THUMBNAIL_WIDTH = 320;
const WAVEFORM_PEAKS = 240; // number of bars saved for an audio waveform
const WAVEFORM_SAMPLE_RATE = 8000; // low rate = fast on old PCs
const PROBE_TIMEOUT_MS = 30000;
const THUMBNAIL_TIMEOUT_MS = 30000;
const WAVEFORM_TIMEOUT_MS = 180000;

let config = { paths: null, log: () => {} };
const binaryCache = {};
const activeJobs = new Map();
let jobCounter = 0;

// ------------------------------------------------------------
// Setup (called once by the media handler)
// ------------------------------------------------------------
function configure({ paths, log }) {
  config = {
    paths: paths || null,
    log: typeof log === 'function' ? log : () => {}
  };
  delete binaryCache.ffmpeg;
  delete binaryCache.ffprobe;
}

function makeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// ------------------------------------------------------------
// Finding the programs
// 1. resources/ffmpeg (downloaded by npm run download-ffmpeg)
// 2. ffmpeg installed on the computer (PATH)
// ------------------------------------------------------------
function findBinary(name) {
  if (binaryCache[name] && fs.existsSync(binaryCache[name])) return binaryCache[name];

  const fileName = process.platform === 'win32' ? `${name}.exe` : name;

  if (config.paths && config.paths.ffmpeg) {
    const local = path.join(config.paths.ffmpeg, fileName);
    if (fs.existsSync(local)) {
      binaryCache[name] = local;
      return local;
    }
  }

  try {
    const finder = process.platform === 'win32' ? 'where' : 'which';
    const output = execFileSync(finder, [name], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000
    });
    const first = output.split(/\r?\n/).find((line) => line.trim() !== '');
    if (first && fs.existsSync(first.trim())) {
      binaryCache[name] = first.trim();
      return binaryCache[name];
    }
  } catch {
    // not installed on the computer: that is fine
  }
  return null;
}

function requireBinary(name) {
  const found = findBinary(name);
  if (!found) {
    throw makeError(
      'FFMPEG_MISSING',
      `${name} was not found. Run "npm run download-ffmpeg" in the project folder, then restart the editor.`
    );
  }
  return found;
}

function getStatus() {
  const ffmpegPath = findBinary('ffmpeg');
  const ffprobePath = findBinary('ffprobe');
  let version = '';
  if (ffmpegPath) {
    try {
      version = execFileSync(ffmpegPath, ['-version'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 15000
      }).split(/\r?\n/)[0];
    } catch {
      version = '';
    }
  }
  return {
    available: Boolean(ffmpegPath && ffprobePath),
    ffmpegPath: ffmpegPath || '',
    ffprobePath: ffprobePath || '',
    version
  };
}

// ------------------------------------------------------------
// Running a program and collecting its text output
// ------------------------------------------------------------
function runProcess(exe, args, { timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let finished = false;

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill();
      reject(makeError('TIMEOUT', 'The file took too long to read.'));
    }, timeout);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-8000);
    });
    child.on('error', (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

// ------------------------------------------------------------
// Reading information about a media file
// Returns the same fields the media library expects
// (see normalizeMediaItem in src/store/projectStore.js).
// ------------------------------------------------------------
function parseRate(text) {
  if (typeof text !== 'string' || !text.includes('/')) return Number(text) || 0;
  const [top, bottom] = text.split('/').map(Number);
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || bottom === 0) return 0;
  return top / bottom;
}

function getRotation(stream) {
  let rotation = 0;
  if (stream.tags && stream.tags.rotate) rotation = Number(stream.tags.rotate) || 0;
  const sideData = (stream.side_data_list || []).find((item) => item.rotation !== undefined);
  if (sideData) rotation = Number(sideData.rotation) || 0;
  return rotation;
}

async function probeMedia(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw makeError('BAD_PATH', 'The file path is not valid.');
  }
  if (!fs.existsSync(filePath)) {
    throw makeError('NOT_FOUND', `File not found: ${filePath}`);
  }

  const ffprobe = requireBinary('ffprobe');
  const { code, stdout, stderr } = await runProcess(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: PROBE_TIMEOUT_MS }
  );
  if (code !== 0) {
    throw makeError('PROBE_FAILED', `This file could not be read: ${stderr.trim() || 'unknown error'}`);
  }

  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    throw makeError('PROBE_FAILED', 'FFprobe returned unreadable data.');
  }

  const streams = Array.isArray(data.streams) ? data.streams : [];
  const format = data.format || {};
  const videoStream = streams.find(
    (stream) =>
      stream.codec_type === 'video' && !(stream.disposition && stream.disposition.attached_pic)
  );
  const audioStream = streams.find((stream) => stream.codec_type === 'audio');
  const extension = path.extname(filePath).toLowerCase();

  let type;
  if (IMAGE_EXTENSIONS.has(extension) && videoStream) type = 'image';
  else if (videoStream) type = 'video';
  else if (audioStream) type = 'audio';
  else throw makeError('UNSUPPORTED', 'This file has no video, image or audio that can be used.');

  let width = 0;
  let height = 0;
  if (videoStream) {
    width = Number(videoStream.width) || 0;
    height = Number(videoStream.height) || 0;
    // Phone videos are often stored sideways with a rotation tag
    if (Math.abs(getRotation(videoStream)) % 180 === 90) {
      [width, height] = [height, width];
    }
  }

  let duration = Number(format.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    const stream = videoStream || audioStream;
    duration = stream ? Number(stream.duration) || 0 : 0;
  }
  if (type === 'image') duration = 0; // the editor gives pictures a default length

  const stat = fs.statSync(filePath);
  const fps = videoStream
    ? parseRate(videoStream.avg_frame_rate) || parseRate(videoStream.r_frame_rate)
    : 0;

  return {
    path: filePath,
    type,
    name: path.parse(filePath).name,
    duration,
    width,
    height,
    fps: type === 'video' ? Math.round(fps * 100) / 100 : 0,
    hasVideo: type !== 'audio',
    hasAudio: type !== 'image' && Boolean(audioStream),
    codec: (videoStream && videoStream.codec_name) || (audioStream && audioStream.codec_name) || '',
    audioCodec: audioStream ? audioStream.codec_name || '' : '',
    sampleRate: audioStream ? Number(audioStream.sample_rate) || 0 : 0,
    channels: audioStream ? Number(audioStream.channels) || 0 : 0,
    bitrate: Number(format.bit_rate) || 0,
    size: stat.size
  };
}

// ------------------------------------------------------------
// Thumbnails (small pictures for the media library)
// Saved in userData/cache/thumbnails and reused next time.
// ------------------------------------------------------------
function cacheKey(filePath) {
  const stat = fs.statSync(filePath);
  return crypto
    .createHash('md5')
    .update(`${filePath}|${stat.size}|${stat.mtimeMs}`)
    .digest('hex');
}

// Returns the thumbnail path, or '' when it could not be made
async function createThumbnail(filePath, type, duration = 0) {
  if (type !== 'video' && type !== 'image') return '';
  if (!config.paths) return '';

  try {
    const ffmpeg = requireBinary('ffmpeg');
    const folder = path.join(config.paths.cache, 'thumbnails');
    fs.mkdirSync(folder, { recursive: true });

    const output = path.join(folder, `${cacheKey(filePath)}.jpg`);
    if (fs.existsSync(output) && fs.statSync(output).size > 0) return output;

    // Take the picture one second in, to skip black first frames
    const seek = type === 'video' && duration > 2 ? ['-ss', '1'] : [];
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      ...seek,
      '-i',
      filePath,
      '-frames:v',
      '1',
      '-vf',
      `scale=${THUMBNAIL_WIDTH}:-2`,
      '-q:v',
      '5',
      output
    ];
    const { code } = await runProcess(ffmpeg, args, { timeout: THUMBNAIL_TIMEOUT_MS });
    if (code === 0 && fs.existsSync(output) && fs.statSync(output).size > 0) return output;
  } catch (error) {
    config.log('Thumbnail failed:', filePath, error);
  }
  return '';
}

// ------------------------------------------------------------
// Audio waveform: a list of numbers from 0 to 1 that the
// timeline draws as sound bars. Audio is decoded as mono at a
// low sample rate, so this is quick even on old computers.
// ------------------------------------------------------------
function createWaveform(filePath, duration, peaks = WAVEFORM_PEAKS) {
  return new Promise((resolve) => {
    let ffmpeg;
    try {
      ffmpeg = requireBinary('ffmpeg');
    } catch {
      resolve(null);
      return;
    }
    if (!Number.isFinite(duration) || duration <= 0) {
      resolve(null);
      return;
    }

    const totalSamples = Math.max(1, Math.round(duration * WAVEFORM_SAMPLE_RATE));
    const bucketSize = Math.max(1, Math.ceil(totalSamples / peaks));
    const result = [];

    let bucketMax = 0;
    let bucketCount = 0;
    let leftover = null; // an odd byte left over between two chunks
    let finished = false;

    const child = spawn(
      ffmpeg,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        filePath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        String(WAVEFORM_SAMPLE_RATE),
        '-f',
        's16le',
        '-'
      ],
      { windowsHide: true }
    );

    const done = (value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => {
      child.kill();
      done(null);
    }, WAVEFORM_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      let buffer = chunk;
      if (leftover !== null) {
        buffer = Buffer.concat([Buffer.from([leftover]), chunk]);
        leftover = null;
      }
      const usable = buffer.length - (buffer.length % 2);
      if (usable !== buffer.length) leftover = buffer[buffer.length - 1];

      for (let i = 0; i < usable; i += 2) {
        const level = Math.abs(buffer.readInt16LE(i)) / 32768;
        if (level > bucketMax) bucketMax = level;
        bucketCount += 1;
        if (bucketCount >= bucketSize) {
          result.push(bucketMax);
          bucketMax = 0;
          bucketCount = 0;
        }
      }
    });

    child.on('error', () => done(null));
    child.on('close', (code) => {
      if (bucketCount > 0) result.push(bucketMax);
      if (code !== 0 || result.length === 0) {
        done(null);
        return;
      }
      // Make quiet files visible: scale so the loudest bar reaches 1
      const loudest = Math.max(...result, 0.0001);
      done(result.map((value) => Math.round((value / loudest) * 100) / 100));
    });
  });
}

// ------------------------------------------------------------
// Import one file: info + thumbnail + waveform (audio only)
// The result can go straight into projectStore.addMedia().
// ------------------------------------------------------------
async function importFile(filePath) {
  const info = await probeMedia(filePath);
  const thumbnail = await createThumbnail(filePath, info.type, info.duration);
  const waveform = info.type === 'audio' ? await createWaveform(filePath, info.duration) : null;
  return { ...info, thumbnail, waveform };
}

// ------------------------------------------------------------
// Running an FFmpeg job with live progress (used for export)
//   const job = runFfmpeg(args, { duration, onProgress });
//   job.cancel();             stops it
//   await job.promise;        resolves when finished
// "duration" is the length of the output in seconds, which is
// needed to calculate the percentage.
// ------------------------------------------------------------
function runFfmpeg(args, { duration = 0, onProgress } = {}) {
  const ffmpeg = requireBinary('ffmpeg');
  const id = `job_${(jobCounter += 1)}`;
  const fullArgs = [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-progress',
    'pipe:1',
    '-nostats',
    ...args
  ];

  const child = spawn(ffmpeg, fullArgs, { windowsHide: true });
  const job = { id, child, cancelled: false };
  activeJobs.set(id, job);

  let stderrTail = '';
  let lineBuffer = '';
  let state = {};

  child.stdout.on('data', (chunk) => {
    lineBuffer += chunk.toString();
    const lines = lineBuffer.split(/\r?\n/);
    lineBuffer = lines.pop();

    for (const line of lines) {
      const separator = line.indexOf('=');
      if (separator < 0) continue;
      const key = line.slice(0, separator).trim();
      const value = line.slice(separator + 1).trim();
      state[key] = value;

      // "progress=continue" or "progress=end" closes one report
      if (key === 'progress') {
        const micro = Number(state.out_time_us || state.out_time_ms);
        const seconds = Number.isFinite(micro) && micro > 0 ? micro / 1e6 : 0;
        const percent =
          duration > 0
            ? Math.min(100, Math.max(0, (seconds / duration) * 100))
            : 0;
        if (typeof onProgress === 'function') {
          onProgress({
            seconds,
            percent: value === 'end' ? 100 : percent,
            speed: Number.parseFloat(state.speed) || 0,
            fps: Number(state.fps) || 0,
            done: value === 'end'
          });
        }
        state = {};
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-8000);
  });

  const promise = new Promise((resolve, reject) => {
    child.on('error', (error) => {
      activeJobs.delete(id);
      reject(error);
    });
    child.on('close', (code) => {
      activeJobs.delete(id);
      if (job.cancelled) {
        resolve({ code, cancelled: true, log: stderrTail });
      } else if (code === 0) {
        resolve({ code, cancelled: false, log: stderrTail });
      } else {
        const error = makeError('FFMPEG_FAILED', `FFmpeg stopped with an error (code ${code}).`);
        error.log = stderrTail;
        reject(error);
      }
    });
  });

  return {
    id,
    promise,
    cancel: () => {
      job.cancelled = true;
      child.kill();
    }
  };
}

function cancelJob(id) {
  const job = activeJobs.get(id);
  if (!job) return false;
  job.cancelled = true;
  job.child.kill();
  return true;
}

// Stops every running job (called when the editor closes)
function cancelAllJobs() {
  for (const job of activeJobs.values()) {
    job.cancelled = true;
    job.child.kill();
  }
}

module.exports = {
  configure,
  getStatus,
  findBinary,
  probeMedia,
  createThumbnail,
  createWaveform,
  importFile,
  runFfmpeg,
  cancelJob,
  cancelAllJobs
};
