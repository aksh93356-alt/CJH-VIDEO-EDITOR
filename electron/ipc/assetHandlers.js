'use strict';

// ============================================================
// CJH VIDEO EDITOR - Asset handlers (IPC)
// Lets you import your own stickers and fonts, and lists what is
// installed. Commands the interface calls with window.cjh.invoke():
//
//   asset:list     { type }          installed stickers or fonts
//   asset:import   { type }          shows a file picker, copies the
//                                    chosen files into the editor's
//                                    own folder, and registers them
//   asset:remove   { type, key }     removes one asset
//
// type is 'sticker' or 'font' for now. Downloads, effects, music
// and transitions are added to this file in Phase 10.
//
// Imported files are COPIED into userData/assets/<type>s, so they
// keep working offline even if you later move or delete the
// original file. The database record (databaseService.js) holds
// the list.
//
// Every command answers { ok: true, ... } or
// { ok: false, code, message }.
//
// electron/main.js loads this file automatically.
// ============================================================

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { dialog } = require('electron');
const databaseService = require('../services/databaseService');

// What each type accepts. Fonts are limited to TrueType and
// OpenType, because FFmpeg cannot use WOFF files when exporting.
const TYPES = {
  sticker: {
    folder: 'stickers',
    extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'],
    filterName: 'Images',
    maxBytes: 25 * 1024 * 1024,
    dialogTitle: 'Import stickers'
  },
  font: {
    folder: 'fonts',
    extensions: ['ttf', 'otf'],
    filterName: 'Fonts',
    maxBytes: 30 * 1024 * 1024,
    dialogTitle: 'Import fonts'
  }
};

const MAX_FILES_PER_IMPORT = 100;

function failure(error) {
  return {
    ok: false,
    code: (error && error.code) || 'ERROR',
    message: (error && error.message) || 'Something went wrong.'
  };
}

function makeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function getTypeInfo(type) {
  const info = TYPES[type];
  if (!info) throw makeError('BAD_TYPE', 'This kind of asset is not supported yet.');
  return info;
}

// ------------------------------------------------------------
// Checking that a file really is what its name says
// ------------------------------------------------------------
function readHeader(filePath, length = 12) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const read = fs.readSync(fd, buffer, 0, length, 0);
    return buffer.subarray(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

function looksLikeImage(header) {
  if (header.length < 4) return false;
  const png = header[0] === 0x89 && header.toString('latin1', 1, 4) === 'PNG';
  const jpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  const gif = header.toString('latin1', 0, 3) === 'GIF';
  const webp =
    header.length >= 12 &&
    header.toString('latin1', 0, 4) === 'RIFF' &&
    header.toString('latin1', 8, 12) === 'WEBP';
  return png || jpeg || gif || webp;
}

function looksLikeFont(header) {
  if (header.length < 4) return false;
  const tag = header.toString('latin1', 0, 4);
  const trueType = header[0] === 0 && header[1] === 1 && header[2] === 0 && header[3] === 0;
  return trueType || tag === 'true' || tag === 'OTTO';
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha1');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').slice(0, 16)));
  });
}

// "My Font (v2).ttf" -> "My Font v2". Quotes and special characters
// are removed, because the name is used as a CSS font-family.
function cleanName(filePath) {
  const base = path.parse(filePath).name;
  const cleaned = base
    .replace(/[^\p{L}\p{N} _-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return cleaned || 'Untitled';
}

// ------------------------------------------------------------
// Registering
// ------------------------------------------------------------
function register({ ipcMain, app, log, paths, getMainWindow }) {
  databaseService.configure({ paths, log });

  function handle(channel, task) {
    ipcMain.handle(channel, async (_event, payload) => {
      try {
        return await task(payload || {});
      } catch (error) {
        log(`${channel} failed:`, error);
        return failure(error);
      }
    });
  }

  // Copies one file into the editor's folder and records it
  async function importOne(type, info, filePath) {
    const extension = path.extname(filePath).toLowerCase().slice(1);
    if (!info.extensions.includes(extension)) {
      throw makeError('BAD_FILE', 'This file type is not supported.');
    }

    const stat = fs.statSync(filePath);
    if (!stat.isFile()) throw makeError('BAD_FILE', 'This is not a file.');
    if (stat.size === 0) throw makeError('BAD_FILE', 'The file is empty.');
    if (stat.size > info.maxBytes) {
      throw makeError('TOO_LARGE', `The file is larger than ${Math.round(info.maxBytes / 1048576)} MB.`);
    }

    const header = readHeader(filePath);
    const valid = type === 'font' ? looksLikeFont(header) : looksLikeImage(header);
    if (!valid) {
      throw makeError('BAD_FILE', `This does not look like a real ${type} file.`);
    }

    const key = await hashFile(filePath);
    const folder = path.join(paths.assets, info.folder);
    fs.mkdirSync(folder, { recursive: true });
    const target = path.join(folder, `${key}.${extension}`);
    if (!fs.existsSync(target)) fs.copyFileSync(filePath, target);

    const existing = databaseService.getAsset(type, key);
    const name = existing ? existing.name : cleanName(filePath);
    const meta = existing ? existing.meta : {};

    if (type === 'font' && !meta.family) {
      // Two different fonts must never share one family name
      const taken = new Set(
        databaseService
          .listAssets('font')
          .filter((item) => item.key !== key)
          .map((item) => item.meta && item.meta.family)
      );
      meta.family = taken.has(name) ? `${name} ${key.slice(0, 4)}` : name;
    }

    return databaseService.upsertAsset({
      type,
      key,
      name,
      path: target,
      source: 'imported',
      version: '1',
      meta
    });
  }

  // ----------------------------------------------------------
  // asset:list  { type }  ->  { ok, items }
  // ----------------------------------------------------------
  handle('asset:list', ({ type }) => {
    getTypeInfo(type);
    const items = databaseService.listAssets(type).filter((item) => item.exists);
    return { ok: true, items };
  });

  // ----------------------------------------------------------
  // asset:import  { type }  ->  { ok, canceled, items, errors }
  // ----------------------------------------------------------
  handle('asset:import', async ({ type }) => {
    const info = getTypeInfo(type);

    const result = await dialog.showOpenDialog(getMainWindow(), {
      title: info.dialogTitle,
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: info.filterName, extensions: info.extensions }]
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: true, canceled: true, items: [], errors: [] };
    }

    const items = [];
    const errors = [];
    for (const filePath of result.filePaths.slice(0, MAX_FILES_PER_IMPORT)) {
      try {
        items.push(await importOne(type, info, filePath));
      } catch (error) {
        log('Asset import failed:', filePath, error);
        errors.push({ path: filePath, message: error.message || 'Could not import this file.' });
      }
    }
    if (result.filePaths.length > MAX_FILES_PER_IMPORT) {
      errors.push({
        path: '',
        message: `Only the first ${MAX_FILES_PER_IMPORT} files were imported.`
      });
    }
    return { ok: true, canceled: false, items, errors };
  });

  // ----------------------------------------------------------
  // asset:remove  { type, key }  ->  { ok, removed }
  // Only files inside the editor's own asset folder are deleted.
  // ----------------------------------------------------------
  handle('asset:remove', ({ type, key }) => {
    getTypeInfo(type);
    const asset = databaseService.getAsset(type, key);
    if (!asset) return { ok: true, removed: false };

    const removed = databaseService.removeAsset(type, key);

    const root = path.resolve(paths.assets) + path.sep;
    const file = path.resolve(asset.path);
    if (asset.source === 'imported' && file.startsWith(root)) {
      try {
        fs.unlinkSync(file);
      } catch (error) {
        log('Could not delete asset file:', file, error);
      }
    }
    return { ok: true, removed };
  });
}

module.exports = { register };
