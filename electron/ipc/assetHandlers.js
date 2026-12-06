'use strict';

// ============================================================
// CJH VIDEO EDITOR - Asset handlers (IPC)
// Your own stickers, fonts and music, plus downloadable packs.
// Commands the interface calls with window.cjh.invoke():
//
//   asset:list            { type }        installed assets of one kind
//   asset:import          { type }        file picker, copies files in
//   asset:remove          { type, key }   removes one asset record
//
//   asset:getCatalogUrl                   the saved catalog address
//   asset:setCatalogUrl   { url }         saves it ("" clears it)
//   asset:fetchCatalog                    packs offered by the catalog,
//                                         each marked installed or not
//   asset:listPacks                       packs installed on this PC
//   asset:installPack     { type, id }    downloads, checks, unpacks
//   asset:removePack      { type, id }    deletes an installed pack
//   asset:cancelDownload                  stops a running download
//
// type is 'sticker', 'font' or 'music' for asset:list, import and
// remove. Packs can also be 'effect', 'transition' or 'template';
// those are stored for later use.
//
// During a download the main process sends progress on the
// channel "asset:downloadProgress":
//   { type, id, stage: 'downloading' | 'unpacking', percent }
//
// Imported and downloaded files are COPIED into the editor's own
// folder, so they work offline. Every command answers
// { ok: true, ... } or { ok: false, code, message }.
//
// electron/main.js loads this file automatically.
// ============================================================

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { dialog } = require('electron');
const databaseService = require('../services/databaseService');
const assetService = require('../services/assetService');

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
  },
  music: {
    folder: 'music',
    extensions: ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac', 'opus'],
    filterName: 'Music',
    maxBytes: 150 * 1024 * 1024,
    dialogTitle: 'Import music'
  }
};

const MAX_FILES_PER_IMPORT = 100;
const INSTALLED_PACKS_SETTING = 'installedPacks';
const MAX_JSON_ASSET_BYTES = 1024 * 1024;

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
  if (!info) throw makeError('BAD_TYPE', 'This kind of asset is not supported.');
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

function looksLikeAudio(header) {
  if (header.length < 4) return false;
  const tag = header.toString('latin1', 0, 4);
  const mp3Tag = header.toString('latin1', 0, 3) === 'ID3';
  const frameSync = header[0] === 0xff && (header[1] & 0xe0) === 0xe0; // MP3 and AAC (ADTS)
  const wav = tag === 'RIFF' && header.length >= 12 && header.toString('latin1', 8, 12) === 'WAVE';
  const ogg = tag === 'OggS';
  const flac = tag === 'fLaC';
  const mp4 = header.length >= 8 && header.toString('latin1', 4, 8) === 'ftyp';
  return mp3Tag || frameSync || wav || ogg || flac || mp4;
}

function matchesKind(kind, header) {
  if (kind === 'font') return looksLikeFont(header);
  if (kind === 'music') return looksLikeAudio(header);
  return looksLikeImage(header); // sticker (and template pictures)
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

// Two different fonts must never share one family name
function uniqueFamily(name, key) {
  const taken = new Set(
    databaseService
      .listAssets('font')
      .filter((item) => item.key !== key)
      .map((item) => item.meta && item.meta.family)
  );
  return taken.has(name) ? `${name} ${String(key).replace(/[^a-z0-9]/gi, '').slice(-4)}` : name;
}

// ------------------------------------------------------------
// Registering
// ------------------------------------------------------------
function register({ ipcMain, app, log, paths, getMainWindow }) {
  databaseService.configure({ paths, log });
  assetService.configure({ paths, log });

  // Stop a running download when the editor closes
  app.on('before-quit', () => assetService.cancelDownload());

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

  function send(channel, data) {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, data);
  }

  // ----------------------------------------------------------
  // Importing your own files
  // ----------------------------------------------------------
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

    if (!matchesKind(type, readHeader(filePath))) {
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
    if (type === 'font' && !meta.family) meta.family = uniqueFamily(name, key);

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

  handle('asset:list', ({ type }) => {
    getTypeInfo(type);
    return { ok: true, items: databaseService.listAssets(type).filter((item) => item.exists) };
  });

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
      errors.push({ path: '', message: `Only the first ${MAX_FILES_PER_IMPORT} files were imported.` });
    }
    return { ok: true, canceled: false, items, errors };
  });

  // Removes the record. Files are deleted only for imported assets,
  // and only inside the editor's own asset folder. Downloaded
  // assets are removed together with their pack (asset:removePack).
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

  // ----------------------------------------------------------
  // Catalog address
  // ----------------------------------------------------------
  handle('asset:getCatalogUrl', () => ({ ok: true, url: assetService.getCatalogUrl() }));

  handle('asset:setCatalogUrl', ({ url }) => ({ ok: true, url: assetService.setCatalogUrl(url) }));

  // ----------------------------------------------------------
  // Installed packs (kept in the settings table)
  // ----------------------------------------------------------
  const packKey = (type, id) => `${type}/${id}`;

  function readInstalledPacks() {
    const value = databaseService.getSetting(INSTALLED_PACKS_SETTING, {});
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function writeInstalledPacks(value) {
    databaseService.setSetting(INSTALLED_PACKS_SETTING, value);
  }

  // Removes the database records that belong to one pack
  function removePackRecords(type, id) {
    for (const asset of databaseService.listAssets(type)) {
      if (asset.source === 'downloaded' && asset.meta && asset.meta.packId === id) {
        databaseService.removeAsset(type, asset.key);
      }
    }
  }

  handle('asset:listPacks', () => ({ ok: true, items: Object.values(readInstalledPacks()) }));

  handle('asset:fetchCatalog', async () => {
    const packs = await assetService.fetchCatalog();
    const installed = readInstalledPacks();
    return {
      ok: true,
      packs: packs.map((pack) => {
        const have = installed[packKey(pack.type, pack.id)];
        return {
          ...pack,
          installedVersion: have ? have.version : null,
          updateAvailable: Boolean(have && have.version !== pack.version)
        };
      })
    };
  });

  // ----------------------------------------------------------
  // Installing a pack
  // The pack is looked up in the catalog again here, so the
  // download address always comes from the catalog and never
  // from the interface.
  // ----------------------------------------------------------
  let installing = false;

  function registerPackFiles(pack, folder, files) {
    let added = 0;
    for (const file of files) {
      try {
        const stat = fs.statSync(file);
        const extension = path.extname(file).toLowerCase();

        if (extension === '.json') {
          if (stat.size > MAX_JSON_ASSET_BYTES) throw new Error('too large');
          JSON.parse(fs.readFileSync(file, 'utf8'));
        } else if (!matchesKind(pack.type === 'template' ? 'sticker' : pack.type, readHeader(file))) {
          throw new Error('not the expected kind of file');
        }

        const relative = path.relative(folder, file).split(path.sep).join('/');
        const key = `${pack.id}:${relative}`;
        const name = cleanName(file);
        const meta = { packId: pack.id, packName: pack.name };
        if (pack.type === 'font') meta.family = uniqueFamily(name, key);

        databaseService.upsertAsset({
          type: pack.type,
          key,
          name,
          path: file,
          source: 'downloaded',
          version: pack.version,
          meta
        });
        added += 1;
      } catch (error) {
        log('Skipped a file from the pack:', file, error);
        try {
          fs.unlinkSync(file); // a file that is not valid is not kept
        } catch {
          // already gone
        }
      }
    }
    return added;
  }

  handle('asset:installPack', async ({ type, id }) => {
    if (installing) throw makeError('BUSY', 'A pack is already being installed.');
    installing = true;
    try {
      const catalog = await assetService.fetchCatalog();
      const pack = catalog.find((item) => item.type === type && item.id === id);
      if (!pack) throw makeError('NOT_FOUND', 'That pack is not in the catalog any more.');

      let installed;
      try {
        installed = await assetService.installPack(pack, (info) =>
          send('asset:downloadProgress', {
            type: pack.type,
            id: pack.id,
            stage: info.stage || 'downloading',
            percent: Math.round((info.percent || 0) * 10) / 10
          })
        );
      } catch (error) {
        if (error.code === 'CANCELLED') return { ok: true, cancelled: true };
        throw error;
      }

      // An older version of the same pack is replaced
      removePackRecords(pack.type, pack.id);
      const count = registerPackFiles(pack, installed.folder, installed.files);
      if (count === 0) {
        assetService.removePackFiles(pack.type, pack.id);
        throw makeError('BAD_PACK', 'The pack had no usable files, so nothing was installed.');
      }

      const all = readInstalledPacks();
      all[packKey(pack.type, pack.id)] = {
        id: pack.id,
        type: pack.type,
        name: pack.name,
        version: pack.version,
        count,
        installedAt: Date.now()
      };
      writeInstalledPacks(all);

      return { ok: true, cancelled: false, type: pack.type, id: pack.id, count };
    } finally {
      installing = false;
    }
  });

  handle('asset:cancelDownload', () => ({ ok: true, cancelling: assetService.cancelDownload() }));

  handle('asset:removePack', ({ type, id }) => {
    if (typeof type !== 'string' || typeof id !== 'string') {
      throw makeError('BAD_REQUEST', 'The pack is not valid.');
    }
    removePackRecords(type, id);
    assetService.removePackFiles(type, id);

    const all = readInstalledPacks();
    delete all[packKey(type, id)];
    writeInstalledPacks(all);
    return { ok: true };
  });
}

module.exports = { register };
