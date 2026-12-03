'use strict';

// ============================================================
// CJH VIDEO EDITOR - Media handlers (IPC)
// Connects the interface to ffmpegService.js. Adds these
// commands, which the interface calls with window.cjh.invoke():
//
//   media:getStatus        is FFmpeg installed?
//   media:openDialog       shows the file picker, then imports
//   media:import           imports files by path (drag and drop)
//   media:checkFiles       finds files that were moved or deleted
//   media:pickReplacement  file picker for relinking a missing file
//   media:saveRecording    NEW: saves a voice-over recording made
//                          with the microphone, converts it to WAV
//                          and imports it
//
// While files are imported, the main process sends progress
// messages on the channel "media:importProgress".
//
// electron/main.js loads this file automatically and calls
// register(context).
// ============================================================

const fs = require('node:fs');
const path = require('node:path');
const { dialog } = require('electron');
const ffmpegService = require('../services/ffmpegService');

// Same lists as src/utils/fileHelpers.js and electron/main.js
const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg', 'ts'];
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'aac', 'm4a', 'ogg', 'flac', 'wma', 'opus'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'];

const ALLOWED = new Set(
  [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...IMAGE_EXTENSIONS].map((ext) => `.${ext}`)
);

const FILE_FILTERS = [
  {
    name: 'All media',
    extensions: [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...IMAGE_EXTENSIONS]
  },
  { name: 'Videos', extensions: VIDEO_EXTENSIONS },
  { name: 'Audio', extensions: AUDIO_EXTENSIONS },
  { name: 'Images', extensions: IMAGE_EXTENSIONS }
];

const MAX_FILES_PER_IMPORT = 200;
const MAX_RECORDING_BYTES = 300 * 1024 * 1024; // far more than an hour of voice

// Imports run one after another. Two imports at the same time
// would make an old PC slow, so the second waits for the first.
let queue = Promise.resolve();

function runInQueue(task) {
  const result = queue.then(task, task);
  queue = result.catch(() => {});
  return result;
}

function pad(number) {
  return String(number).padStart(2, '0');
}

// "Voice-over 2026-12-03 14-05-09"
function recordingName() {
  const d = new Date();
  return (
    `Voice-over ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
  );
}

function register({ ipcMain, app, log, paths, getMainWindow }) {
  ffmpegService.configure({ paths, log });

  // Stop any FFmpeg process still running when the editor closes
  app.on('before-quit', () => ffmpegService.cancelAllJobs());

  function sendProgress(data) {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('media:importProgress', data);
    }
  }

  // Checks a list of paths from the interface. Returns the good
  // ones and a list of problems, so one bad file never stops the rest.
  function cleanPaths(list) {
    const good = [];
    const errors = [];
    const seen = new Set();

    for (const item of Array.isArray(list) ? list : []) {
      if (typeof item !== 'string' || !path.isAbsolute(item)) {
        errors.push({ path: String(item), message: 'The file path is not valid.' });
        continue;
      }
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      if (!ALLOWED.has(path.extname(item).toLowerCase())) {
        errors.push({ path: item, message: 'This file type is not supported.' });
        continue;
      }
      if (!fs.existsSync(item)) {
        errors.push({ path: item, message: 'The file was not found.' });
        continue;
      }
      good.push(item);
    }

    if (good.length > MAX_FILES_PER_IMPORT) {
      for (const extra of good.splice(MAX_FILES_PER_IMPORT)) {
        errors.push({
          path: extra,
          message: `Too many files at once. Import up to ${MAX_FILES_PER_IMPORT} at a time.`
        });
      }
    }
    return { good, errors };
  }

  // Imports files one by one and reports progress
  async function importPaths(list) {
    const { good, errors } = cleanPaths(list);
    const items = [];

    for (let i = 0; i < good.length; i += 1) {
      const filePath = good[i];
      sendProgress({ done: i, total: good.length, current: path.basename(filePath) });
      try {
        items.push(await ffmpegService.importFile(filePath));
      } catch (error) {
        log('Import failed:', filePath, error);
        errors.push({
          path: filePath,
          code: error.code || 'IMPORT_FAILED',
          message: error.message || 'This file could not be imported.'
        });
      }
    }

    sendProgress({ done: good.length, total: good.length, current: '' });
    return { ok: true, items, errors };
  }

  // ----------------------------------------------------------
  // media:getStatus
  // ----------------------------------------------------------
  ipcMain.handle('media:getStatus', () => ffmpegService.getStatus());

  // ----------------------------------------------------------
  // media:openDialog  ->  { ok, canceled, items, errors }
  // ----------------------------------------------------------
  ipcMain.handle('media:openDialog', async () => {
    try {
      const win = getMainWindow();
      const result = await dialog.showOpenDialog(win, {
        title: 'Import media',
        properties: ['openFile', 'multiSelections'],
        filters: FILE_FILTERS
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: true, canceled: true, items: [], errors: [] };
      }
      const imported = await runInQueue(() => importPaths(result.filePaths));
      return { ...imported, canceled: false };
    } catch (error) {
      log('media:openDialog failed:', error);
      return { ok: false, canceled: false, items: [], errors: [], message: error.message };
    }
  });

  // ----------------------------------------------------------
  // media:import  { paths: [...] }  ->  { ok, items, errors }
  // Used when files are dropped into the editor.
  // ----------------------------------------------------------
  ipcMain.handle('media:import', async (_event, payload) => {
    try {
      const list = payload && Array.isArray(payload.paths) ? payload.paths : [];
      return await runInQueue(() => importPaths(list));
    } catch (error) {
      log('media:import failed:', error);
      return { ok: false, items: [], errors: [], message: error.message };
    }
  });

  // ----------------------------------------------------------
  // media:checkFiles  { files: [{ id, path }] }  ->  { missingIds }
  // Called when a project is opened.
  // ----------------------------------------------------------
  ipcMain.handle('media:checkFiles', (_event, payload) => {
    const files = payload && Array.isArray(payload.files) ? payload.files : [];
    const missingIds = [];
    for (const file of files) {
      if (!file || typeof file.path !== 'string' || !fs.existsSync(file.path)) {
        missingIds.push(file ? file.id : null);
      }
    }
    return { missingIds: missingIds.filter(Boolean) };
  });

  // ----------------------------------------------------------
  // media:pickReplacement  ->  { ok, canceled, path }
  // The user picks the new location of a moved file.
  // ----------------------------------------------------------
  ipcMain.handle('media:pickReplacement', async () => {
    try {
      const result = await dialog.showOpenDialog(getMainWindow(), {
        title: 'Locate the missing file',
        properties: ['openFile'],
        filters: FILE_FILTERS
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: true, canceled: true, path: '' };
      }
      return { ok: true, canceled: false, path: result.filePaths[0] };
    } catch (error) {
      log('media:pickReplacement failed:', error);
      return { ok: false, canceled: false, path: '', message: error.message };
    }
  });

  // ----------------------------------------------------------
  // media:saveRecording  { data, mimeType }  ->  { ok, item }
  // "data" is the recording made with the microphone (WebM or
  // Ogg). It is saved in userData/recordings, converted to a
  // mono 48 kHz WAV file (WAV always has a correct length, which
  // microphone recordings in WebM do not), and imported, so the
  // result can go straight into projectStore.addMedia().
  // ----------------------------------------------------------
  ipcMain.handle('media:saveRecording', async (_event, payload) => {
    let rawPath = '';
    try {
      const raw = payload && payload.data;
      if (!raw || !(raw instanceof Uint8Array || raw instanceof ArrayBuffer)) {
        return { ok: false, message: 'No recording was received.' };
      }
      const buffer = Buffer.from(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
      if (buffer.length < 1000) {
        return { ok: false, message: 'The recording is empty. Check your microphone.' };
      }
      if (buffer.length > MAX_RECORDING_BYTES) {
        return { ok: false, message: 'The recording is too large.' };
      }

      const folder = path.join(paths.userData, 'recordings');
      fs.mkdirSync(folder, { recursive: true });

      const name = recordingName();
      const mime = String((payload && payload.mimeType) || '');
      rawPath = path.join(folder, `${name}.raw${mime.includes('ogg') ? '.ogg' : '.webm'}`);
      const wavPath = path.join(folder, `${name}.wav`);
      fs.writeFileSync(rawPath, buffer);

      const item = await runInQueue(async () => {
        const job = ffmpegService.runFfmpeg([
          '-i',
          rawPath,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '48000',
          '-c:a',
          'pcm_s16le',
          wavPath
        ]);
        await job.promise;
        return ffmpegService.importFile(wavPath);
      });

      return { ok: true, item };
    } catch (error) {
      log('media:saveRecording failed:', error);
      return {
        ok: false,
        code: error.code || 'RECORDING_FAILED',
        message: error.message || 'The recording could not be saved.'
      };
    } finally {
      // The raw microphone file is not needed after conversion
      if (rawPath) {
        try {
          fs.unlinkSync(rawPath);
        } catch {
          // already gone
        }
      }
    }
  });
}

module.exports = { register };
