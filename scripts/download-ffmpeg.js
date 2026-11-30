'use strict';

// ============================================================
// CJH VIDEO EDITOR - FFmpeg downloader
// Downloads FFmpeg for Windows (64-bit) and puts ffmpeg.exe and
// ffprobe.exe into resources/ffmpeg/. The editor uses them to
// read media files and to render and export videos.
//
// How to run (from the project folder):
//   npm run download-ffmpeg              (GPL build, recommended)
//   npm run download-ffmpeg -- --lgpl    (LGPL build)
//   npm run download-ffmpeg -- --force   (download again)
//
// Source: the public BtbN FFmpeg-Builds project on GitHub.
// ============================================================

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const extract = require('extract-zip');

// ------------------------------------------------------------
// Settings
// ------------------------------------------------------------
const BASE_URL = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest';
const FILES = {
  gpl: 'ffmpeg-master-latest-win64-gpl.zip',
  lgpl: 'ffmpeg-master-latest-win64-lgpl.zip'
};

const args = process.argv.slice(2);
const useLgpl = args.includes('--lgpl');
const force = args.includes('--force');
const variant = useLgpl ? 'lgpl' : 'gpl';

const ROOT = path.resolve(__dirname, '..');
const TARGET_DIR = path.join(ROOT, 'resources', 'ffmpeg');
const FFMPEG_EXE = path.join(TARGET_DIR, 'ffmpeg.exe');
const FFPROBE_EXE = path.join(TARGET_DIR, 'ffprobe.exe');

const MAX_REDIRECTS = 8;
const TIMEOUT_MS = 60000;

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------
function say(message) {
  console.log(`[ffmpeg] ${message}`);
}

function megabytes(bytes) {
  return (bytes / 1024 / 1024).toFixed(1);
}

// Downloads a file and follows redirects (GitHub uses several)
function download(url, destination, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > MAX_REDIRECTS) {
      reject(new Error('Too many redirects while downloading.'));
      return;
    }

    const request = https.get(
      url,
      { headers: { 'User-Agent': 'cjh-video-editor-setup' } },
      (response) => {
        const status = response.statusCode || 0;

        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          response.resume();
          const next = new URL(response.headers.location, url).toString();
          download(next, destination, redirects + 1).then(resolve, reject);
          return;
        }

        if (status !== 200) {
          response.resume();
          reject(new Error(`Download failed with HTTP status ${status}.`));
          return;
        }

        const total = Number(response.headers['content-length']) || 0;
        let received = 0;
        let lastPercent = -1;
        const file = fs.createWriteStream(destination);

        response.on('data', (chunk) => {
          received += chunk.length;
          if (total > 0) {
            const percent = Math.floor((received / total) * 100);
            if (percent !== lastPercent) {
              lastPercent = percent;
              process.stdout.write(
                `\r[ffmpeg] Downloading... ${percent}% (${megabytes(received)} of ${megabytes(total)} MB)   `
              );
            }
          }
        });

        response.pipe(file);

        file.on('finish', () => {
          file.close(() => {
            process.stdout.write('\n');
            resolve();
          });
        });
        file.on('error', reject);
        response.on('error', reject);
      }
    );

    request.setTimeout(TIMEOUT_MS, () => {
      request.destroy(new Error('The download timed out. Check your internet connection.'));
    });
    request.on('error', reject);
  });
}

// Looks inside a folder (and its sub-folders) for a file name
function findFile(folder, name) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, name);
      if (found) return found;
    } else if (entry.name.toLowerCase() === name.toLowerCase()) {
      return full;
    }
  }
  return null;
}

function removeFolder(folder) {
  try {
    fs.rmSync(folder, { recursive: true, force: true });
  } catch {
    // a leftover temporary folder is not a problem
  }
}

// Runs "ffmpeg -version" to make sure the program really works
function checkProgram(exePath) {
  const output = execFileSync(exePath, ['-version'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20000
  });
  return output.split(/\r?\n/)[0];
}

// ------------------------------------------------------------
// Main
// ------------------------------------------------------------
async function main() {
  if (process.platform !== 'win32') {
    say('This downloader gives Windows programs (.exe), so it only works on Windows.');
    say('CJH VIDEO EDITOR is a Windows application. Nothing was downloaded.');
    process.exit(1);
  }

  if (!force && fs.existsSync(FFMPEG_EXE) && fs.existsSync(FFPROBE_EXE)) {
    say('FFmpeg is already installed in resources/ffmpeg. Nothing to do.');
    say('Use "npm run download-ffmpeg -- --force" to download it again.');
    return;
  }

  const zipName = FILES[variant];
  const url = `${BASE_URL}/${zipName}`;
  const workFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'cjh-ffmpeg-'));
  const zipPath = path.join(workFolder, zipName);
  const unpackFolder = path.join(workFolder, 'unpacked');

  try {
    say(`Variant: ${variant.toUpperCase()} build`);
    say(`Source: ${url}`);
    say('The file is large (over 100 MB). Please wait...');

    await download(url, zipPath);

    say('Unpacking...');
    fs.mkdirSync(unpackFolder, { recursive: true });
    await extract(zipPath, { dir: unpackFolder });

    const ffmpegSource = findFile(unpackFolder, 'ffmpeg.exe');
    const ffprobeSource = findFile(unpackFolder, 'ffprobe.exe');
    if (!ffmpegSource || !ffprobeSource) {
      throw new Error('ffmpeg.exe or ffprobe.exe was not found inside the downloaded file.');
    }

    fs.mkdirSync(TARGET_DIR, { recursive: true });
    fs.copyFileSync(ffmpegSource, FFMPEG_EXE);
    fs.copyFileSync(ffprobeSource, FFPROBE_EXE);

    // Keep the license text next to the programs
    const licenseSource = findFile(unpackFolder, 'LICENSE.txt');
    if (licenseSource) {
      fs.copyFileSync(licenseSource, path.join(TARGET_DIR, 'FFMPEG-LICENSE.txt'));
    }
    fs.writeFileSync(
      path.join(TARGET_DIR, 'FFMPEG-INFO.txt'),
      [
        'FFmpeg build used by CJH VIDEO EDITOR',
        `Variant: ${variant.toUpperCase()}`,
        `Downloaded from: ${url}`,
        `Downloaded on: ${new Date().toISOString()}`,
        'FFmpeg is a separate program. Source code: https://ffmpeg.org/ and https://github.com/BtbN/FFmpeg-Builds',
        ''
      ].join('\n')
    );

    say('Testing the downloaded program...');
    say(checkProgram(FFMPEG_EXE));
    say(checkProgram(FFPROBE_EXE));

    say('Done. FFmpeg is ready in resources/ffmpeg');
    if (variant === 'lgpl') {
      say('Note: the LGPL build has no x264 encoder. H.264 export will use other encoders.');
    }
  } finally {
    removeFolder(workFolder);
  }
}

main().catch((error) => {
  console.error('');
  console.error(`[ffmpeg] FAILED: ${error.message}`);
  console.error('[ffmpeg] Check your internet connection and run the command again.');
  process.exit(1);
});
