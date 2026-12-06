'use strict';

// ============================================================
// CJH VIDEO EDITOR - Export handlers (IPC)
// Runs the FFmpeg job built by src/engine/exportPlan.js.
// Commands the interface calls with window.cjh.invoke():
//
//   export:chooseOutput  { suggestedName, extension }
//                        shows the Save dialog
//                        -> { ok, canceled, filePath }
//   export:start         { args, filterScript, duration,
//                          outputPath, extension }
//                        runs the export and answers when it is
//                        finished, failed or cancelled
//   export:cancel        stops the running export
//   export:getState      is an export running right now?
//
// While exporting, the main process sends progress messages on
// the channel "export:progress":
//   { percent, seconds, speed, fps, elapsed, remaining }
//
// SAFE OUTPUT: FFmpeg writes to "name.mp4.part". Only when it has
// finished without errors is the file renamed to its real name.
// A cancelled or failed export leaves nothing behind, and an
// existing file with the same name is never damaged.
//
// Only one export can run at a time.
//
// electron/main.js loads this file automatically and calls
// register(context).
// ============================================================

const fs = require('node:fs');
const path = require('node:path');
const { dialog, powerSaveBlocker } = require('electron');
const ffmpegService = require('../services/ffmpegService');

const FILTER_SCRIPT_TOKEN = '{{FILTER_SCRIPT}}';

const FORMATS = {
  mp4: { name: 'MP4 video', format: 'mp4' },
  webm: { name: 'WebM video', format: 'webm' }
};

const MAX_ARGS = 2000;
const MAX_ARG_LENGTH = 4000;
const MAX_SCRIPT_BYTES = 20 * 1024 * 1024;
const MAX_DURATION_SECONDS = 24 * 60 * 60;
const PROGRESS_INTERVAL_MS = 250;
const LOG_TAIL_LENGTH = 3000;

function failure(code, message, extra = {}) {
  return { ok: false, code, message, ...extra };
}

function register({ ipcMain, app, log, paths, getMainWindow }) {
  ffmpegService.configure({ paths, log });

  // The one export that may be running
  let current = null; // { job, partPath, scriptPath, cancelRequested }

  function send(channel, data) {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, data);
  }

  function removeFile(filePath) {
    if (!filePath) return;
    try {
      fs.unlinkSync(filePath);
    } catch {
      // already gone
    }
  }

  // Stop a running export when the editor closes, and clean up
  app.on('before-quit', () => {
    if (!current) return;
    current.cancelRequested = true;
    try {
      current.job.cancel();
    } catch {
      // already stopped
    }
    removeFile(current.partPath);
    removeFile(current.scriptPath);
  });

  // ----------------------------------------------------------
  // Checking what the interface sent
  // ----------------------------------------------------------
  function validate(payload) {
    const { args, filterScript, duration, outputPath, extension } = payload || {};

    if (!FORMATS[extension]) return 'This export format is not supported.';
    if (!Array.isArray(args) || args.length === 0 || args.length > MAX_ARGS) {
      return 'The export settings are not valid.';
    }
    if (args.some((item) => typeof item !== 'string' || item.length > MAX_ARG_LENGTH)) {
      return 'The export settings are not valid.';
    }
    if (args.filter((item) => item === FILTER_SCRIPT_TOKEN).length !== 1) {
      return 'The export settings are not valid.';
    }
    if (typeof filterScript !== 'string' || filterScript.trim() === '') {
      return 'The export settings are not valid.';
    }
    if (Buffer.byteLength(filterScript, 'utf8') > MAX_SCRIPT_BYTES) {
      return 'The project is too large to export.';
    }
    if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_DURATION_SECONDS) {
      return 'The video length is not valid.';
    }
    if (typeof outputPath !== 'string' || !path.isAbsolute(outputPath)) {
      return 'The save location is not valid.';
    }
    if (path.extname(outputPath).toLowerCase() !== `.${extension}`) {
      return `The file name must end with .${extension}.`;
    }

    // The export must never overwrite a file the project uses
    const target = path.resolve(outputPath).toLowerCase();
    if (args.some((item) => path.isAbsolute(item) && path.resolve(item).toLowerCase() === target)) {
      return 'Choose a different file name. The export cannot replace a file used in the project.';
    }

    try {
      fs.accessSync(path.dirname(outputPath), fs.constants.W_OK);
    } catch {
      return 'The folder you chose cannot be written to. Choose another folder.';
    }
    return '';
  }

  // ----------------------------------------------------------
  // export:chooseOutput  ->  { ok, canceled, filePath }
  // ----------------------------------------------------------
  ipcMain.handle('export:chooseOutput', async (_event, payload) => {
    try {
      const extension = payload && FORMATS[payload.extension] ? payload.extension : 'mp4';
      const suggested = String((payload && payload.suggestedName) || 'My video')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
        .trim()
        .slice(0, 100);

      const folder = app.getPath('videos');
      const result = await dialog.showSaveDialog(getMainWindow(), {
        title: 'Export video',
        defaultPath: path.join(folder, `${suggested || 'My video'}.${extension}`),
        filters: [{ name: FORMATS[extension].name, extensions: [extension] }]
      });
      if (result.canceled || !result.filePath) return { ok: true, canceled: true, filePath: '' };

      let filePath = result.filePath;
      if (path.extname(filePath).toLowerCase() !== `.${extension}`) filePath += `.${extension}`;
      return { ok: true, canceled: false, filePath };
    } catch (error) {
      log('export:chooseOutput failed:', error);
      return failure('ERROR', error.message || 'The save dialog failed.');
    }
  });

  // ----------------------------------------------------------
  // export:getState  ->  { running }
  // ----------------------------------------------------------
  ipcMain.handle('export:getState', () => ({ ok: true, running: Boolean(current) }));

  // ----------------------------------------------------------
  // export:cancel  ->  { ok, cancelling }
  // ----------------------------------------------------------
  ipcMain.handle('export:cancel', () => {
    if (!current) return { ok: true, cancelling: false };
    current.cancelRequested = true;
    current.job.cancel();
    return { ok: true, cancelling: true };
  });

  // ----------------------------------------------------------
  // export:start  ->  { ok, cancelled, filePath, size, seconds }
  //                or { ok: false, code, message, log }
  // ----------------------------------------------------------
  ipcMain.handle('export:start', async (_event, payload) => {
    if (current) return failure('BUSY', 'An export is already running.');

    const problem = validate(payload);
    if (problem) return failure('BAD_REQUEST', problem);

    const { args, filterScript, duration, outputPath, extension } = payload;
    const partPath = `${outputPath}.part`;
    const scriptPath = path.join(paths.cache, `export-filter-${Date.now()}.txt`);
    let blockerId = null;

    try {
      fs.mkdirSync(paths.cache, { recursive: true });
      fs.writeFileSync(scriptPath, filterScript, 'utf8');

      const finalArgs = args.map((item) => (item === FILTER_SCRIPT_TOKEN ? scriptPath : item));
      finalArgs.push('-f', FORMATS[extension].format, partPath);

      const startedAt = Date.now();
      let lastSent = 0;

      let job;
      try {
        job = ffmpegService.runFfmpeg(finalArgs, {
          duration,
          onProgress: (info) => {
            const now = Date.now();
            if (!info.done && now - lastSent < PROGRESS_INTERVAL_MS) return;
            lastSent = now;

            const elapsed = (now - startedAt) / 1000;
            const remaining =
              info.percent > 2 && info.percent < 100
                ? (elapsed / info.percent) * (100 - info.percent)
                : 0;
            send('export:progress', {
              percent: Math.round(info.percent * 10) / 10,
              seconds: info.seconds,
              speed: info.speed,
              fps: info.fps,
              elapsed,
              remaining
            });
          }
        });
      } catch (error) {
        // FFmpeg is not installed
        removeFile(scriptPath);
        return failure(error.code || 'FFMPEG_MISSING', error.message);
      }

      current = { job, partPath, scriptPath, cancelRequested: false };
      blockerId = powerSaveBlocker.start('prevent-app-suspension'); // the PC must not sleep
      log(`Export started: ${outputPath}`);

      let outcome;
      try {
        outcome = await job.promise;
      } catch (error) {
        const tail = String(error.log || '').slice(-LOG_TAIL_LENGTH);
        log('Export failed:', error.message, tail);
        removeFile(partPath);
        return failure(error.code || 'FFMPEG_FAILED', 'The export failed.', { log: tail });
      }

      if (outcome.cancelled || current.cancelRequested) {
        removeFile(partPath);
        log('Export cancelled.');
        return { ok: true, cancelled: true };
      }

      // Finished: the .part file becomes the real file
      try {
        fs.renameSync(partPath, outputPath);
      } catch (error) {
        log('Could not finish the export file:', error);
        removeFile(partPath);
        return failure(
          'SAVE_FAILED',
          'The video was made, but it could not be saved. If a file with this name is open in another program, close it and export again.'
        );
      }

      const size = fs.statSync(outputPath).size;
      const seconds = (Date.now() - startedAt) / 1000;
      log(`Export finished: ${outputPath} (${size} bytes, ${Math.round(seconds)} s)`);
      send('export:progress', { percent: 100, seconds: duration, speed: 0, fps: 0, elapsed: seconds, remaining: 0 });
      return { ok: true, cancelled: false, filePath: outputPath, size, seconds };
    } catch (error) {
      log('export:start failed:', error);
      removeFile(partPath);
      return failure(error.code || 'ERROR', error.message || 'The export failed.');
    } finally {
      if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) {
        powerSaveBlocker.stop(blockerId);
      }
      removeFile(scriptPath);
      current = null;
    }
  });
}

module.exports = { register };
