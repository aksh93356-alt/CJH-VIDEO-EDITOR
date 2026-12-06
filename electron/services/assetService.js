'use strict';

// ============================================================
// CJH VIDEO EDITOR - Asset service
// Downloads asset packs (stickers, fonts, music, effects,
// transitions, templates) from a catalog that you host, checks
// them, and unpacks them into the editor's own folder.
//
// The catalog is a JSON file at an https address (set in the
// Asset Manager). Each pack in it is a .zip file with a SHA-256
// checksum. SAFETY:
//   - only https addresses are used
//   - the downloaded file must match the checksum in the catalog
//   - the zip is unpacked in a temporary folder with limits on
//     file count and size
//   - only file types allowed for that kind of pack are kept
//     (no programs, no scripts), links are refused
//   - the finished pack is moved into place in one step
// After installation a pack works offline.
//
// This file only downloads and unpacks. Registering the files in
// the database is done by assetHandlers.js (File 61).
// ============================================================

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const extract = require('extract-zip');

const databaseService = require('./databaseService');

const CATALOG_SETTING = 'catalogUrl';
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 30000;
const MAX_ENTRIES = 2000;
const MAX_UNPACKED_BYTES = 600 * 1024 * 1024;
const MAX_PACK_BYTES = 300 * 1024 * 1024;
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// What each kind of pack may contain
const PACK_TYPES = {
  sticker: ['.png', '.jpg', '.jpeg', '.gif', '.webp'],
  font: ['.ttf', '.otf'],
  music: ['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac', '.opus'],
  effect: ['.json'],
  transition: ['.json'],
  template: ['.json', '.png', '.jpg', '.jpeg']
};

let config = { paths: null, log: () => {} };
let activeDownload = null; // { request, response, cancelled }

function configure({ paths, log }) {
  config = { paths: paths || null, log: typeof log === 'function' ? log : () => {} };
  databaseService.configure({ paths, log });
}

function makeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// ------------------------------------------------------------
// The catalog address
// ------------------------------------------------------------
function normalizeHttpsUrl(text) {
  let url;
  try {
    url = new URL(String(text || '').trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return url.toString();
}

function getCatalogUrl() {
  return databaseService.getSetting(CATALOG_SETTING, '') || '';
}

// An empty text removes the address
function setCatalogUrl(text) {
  const value = String(text || '').trim();
  if (value === '') {
    databaseService.deleteSetting(CATALOG_SETTING);
    return '';
  }
  if (value.length > 500) throw makeError('BAD_URL', 'The address is too long.');
  const url = normalizeHttpsUrl(value);
  if (!url) throw makeError('BAD_URL', 'The catalog address must start with https://');
  databaseService.setSetting(CATALOG_SETTING, url);
  return url;
}

// ------------------------------------------------------------
// Downloading (https only, follows a few redirects)
// ------------------------------------------------------------
function openResponse(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const safe = normalizeHttpsUrl(url);
    if (!safe) {
      reject(makeError('BAD_URL', 'Only https addresses are allowed.'));
      return;
    }
    if (redirects > MAX_REDIRECTS) {
      reject(makeError('DOWNLOAD_FAILED', 'Too many redirects.'));
      return;
    }

    const request = https.get(safe, { headers: { 'User-Agent': 'cjh-video-editor' } }, (response) => {
      const status = response.statusCode || 0;

      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.resume();
        const next = new URL(response.headers.location, safe).toString();
        openResponse(next, redirects + 1).then(resolve, reject);
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(makeError('DOWNLOAD_FAILED', `The server answered with status ${status}.`));
        return;
      }
      activeDownload = { request, response, cancelled: false };
      resolve({ response, request });
    });

    request.setTimeout(TIMEOUT_MS, () => {
      request.destroy(makeError('DOWNLOAD_FAILED', 'The download timed out. Check your internet connection.'));
    });
    request.on('error', (error) => {
      reject(error.code && error.code.startsWith('DOWNLOAD') ? error : makeError('DOWNLOAD_FAILED', `Could not connect: ${error.message}`));
    });
  });
}

function wasCancelled() {
  return Boolean(activeDownload && activeDownload.cancelled);
}

function cancelDownload() {
  if (!activeDownload) return false;
  activeDownload.cancelled = true;
  activeDownload.request.destroy();
  return true;
}

async function downloadBuffer(url, maxBytes) {
  const { response } = await openResponse(url);
  try {
    return await new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          response.destroy(makeError('DOWNLOAD_FAILED', 'The file is larger than allowed.'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
      response.on('aborted', () => reject(makeError('DOWNLOAD_FAILED', 'The download was interrupted.')));
    });
  } finally {
    activeDownload = null;
  }
}

// Saves to a file and returns the SHA-256 of what was saved
async function downloadFile(url, destination, maxBytes, onProgress) {
  const { response } = await openResponse(url);
  const total = Number(response.headers['content-length']) || 0;
  if (total > maxBytes) {
    response.destroy();
    activeDownload = null;
    throw makeError('TOO_LARGE', 'The pack is larger than allowed.');
  }

  try {
    return await new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      const file = fs.createWriteStream(destination);
      let received = 0;
      let lastReport = 0;

      const fail = (error) => {
        file.destroy();
        reject(error);
      };

      response.on('data', (chunk) => {
        received += chunk.length;
        if (received > maxBytes) {
          response.destroy(makeError('TOO_LARGE', 'The pack is larger than allowed.'));
          return;
        }
        hash.update(chunk);
        const now = Date.now();
        if (onProgress && now - lastReport > 200) {
          lastReport = now;
          onProgress({ received, total, percent: total > 0 ? (received / total) * 100 : 0 });
        }
      });
      response.pipe(file);
      file.on('finish', () => file.close(() => resolve(hash.digest('hex'))));
      file.on('error', fail);
      response.on('error', fail);
      response.on('aborted', () => fail(makeError('DOWNLOAD_FAILED', 'The download was interrupted.')));
    });
  } finally {
    activeDownload = null;
  }
}

// ------------------------------------------------------------
// The catalog
// {
//   "version": 1,
//   "packs": [{ "id", "type", "name", "version", "description",
//               "url", "sha256", "size" }]
// }
// Returns the packs that are valid. Invalid entries are skipped.
// ------------------------------------------------------------
function normalizePack(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.id !== 'string' || !ID_PATTERN.test(entry.id)) return null;
  if (!PACK_TYPES[entry.type]) return null;
  if (typeof entry.name !== 'string' || entry.name.trim() === '') return null;

  const url = normalizeHttpsUrl(entry.url);
  if (!url) return null;
  if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.sha256)) return null;

  const size = Number(entry.size);
  return {
    id: entry.id,
    type: entry.type,
    name: entry.name.trim().slice(0, 80),
    version: String(entry.version || '1').slice(0, 20),
    description: String(entry.description || '').slice(0, 300),
    url,
    sha256: entry.sha256.toLowerCase(),
    size: Number.isFinite(size) && size > 0 ? size : 0
  };
}

async function fetchCatalog() {
  const url = getCatalogUrl();
  if (!url) {
    throw makeError('NO_CATALOG', 'No catalog address is set. Paste the address of your catalog.json first.');
  }

  const buffer = await downloadBuffer(url, MAX_CATALOG_BYTES);
  let data;
  try {
    data = JSON.parse(buffer.toString('utf8'));
  } catch {
    throw makeError('BAD_CATALOG', 'The catalog is not a valid JSON file.');
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.packs)) {
    throw makeError('BAD_CATALOG', 'The catalog has no list of packs.');
  }

  const seen = new Set();
  const packs = [];
  for (const entry of data.packs) {
    const pack = normalizePack(entry);
    if (!pack) continue;
    const key = `${pack.type}/${pack.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    packs.push(pack);
  }
  return packs;
}

// ------------------------------------------------------------
// Cleaning an unpacked pack: no links, only allowed file types
// Returns the kept files (paths relative to the folder).
// ------------------------------------------------------------
function cleanFolder(root, allowed) {
  const kept = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder)) {
      const full = path.join(folder, entry);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) throw makeError('BAD_PACK', 'The pack contains a link, so it was refused.');
      if (stat.isDirectory()) {
        walk(full);
      } else if (allowed.includes(path.extname(entry).toLowerCase())) {
        kept.push(path.relative(root, full));
      } else {
        fs.unlinkSync(full); // a file type that is not allowed here
      }
    }
  };
  walk(root);
  return kept;
}

function removeQuietly(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    // a leftover temporary file is not a problem
  }
}

function packFolder(type, id) {
  return path.join(config.paths.assets, 'packs', type, id);
}

// ------------------------------------------------------------
// Installing a pack
// pack: one entry returned by fetchCatalog
// Returns { folder, files: [full paths] }
// ------------------------------------------------------------
async function installPack(pack, onProgress) {
  if (!config.paths) throw makeError('NOT_CONFIGURED', 'The asset service was not configured.');
  const clean = normalizePack(pack);
  if (!clean) throw makeError('BAD_PACK', 'This pack is not valid.');

  const allowed = PACK_TYPES[clean.type];
  fs.mkdirSync(config.paths.cache, { recursive: true });
  const stamp = `${clean.id}-${Date.now()}`;
  const zipPath = path.join(config.paths.cache, `pack-${stamp}.zip`);
  const workFolder = path.join(config.paths.cache, `pack-${stamp}`);

  try {
    const checksum = await downloadFile(clean.url, zipPath, MAX_PACK_BYTES, onProgress);
    if (checksum !== clean.sha256) {
      throw makeError('BAD_CHECKSUM', 'The downloaded file does not match the catalog, so it was refused.');
    }

    if (onProgress) onProgress({ stage: 'unpacking', percent: 100 });
    fs.mkdirSync(workFolder, { recursive: true });

    let entries = 0;
    let unpacked = 0;
    await extract(zipPath, {
      dir: workFolder,
      onEntry: (entry) => {
        entries += 1;
        unpacked += Number(entry.uncompressedSize) || 0;
        if (entries > MAX_ENTRIES || unpacked > MAX_UNPACKED_BYTES) {
          throw makeError('BAD_PACK', 'The pack is too large or has too many files.');
        }
      }
    });

    const kept = cleanFolder(workFolder, allowed);
    if (kept.length === 0) {
      throw makeError('BAD_PACK', 'The pack has no files of the expected kind.');
    }

    const finalFolder = packFolder(clean.type, clean.id);
    removeQuietly(finalFolder); // replaces an older version
    fs.mkdirSync(path.dirname(finalFolder), { recursive: true });
    fs.renameSync(workFolder, finalFolder);

    return { folder: finalFolder, files: kept.map((file) => path.join(finalFolder, file)) };
  } catch (error) {
    if (wasCancelled()) throw makeError('CANCELLED', 'The download was cancelled.');
    throw error;
  } finally {
    activeDownload = null;
    removeQuietly(zipPath);
    removeQuietly(workFolder);
  }
}

// Deletes the files of an installed pack (only inside the packs folder)
function removePackFiles(type, id) {
  if (!config.paths || !PACK_TYPES[type] || !ID_PATTERN.test(String(id))) return false;
  const root = path.resolve(config.paths.assets, 'packs') + path.sep;
  const target = path.resolve(packFolder(type, id));
  if (!target.startsWith(root)) return false;
  removeQuietly(target);
  return true;
}

module.exports = {
  PACK_TYPES,
  configure,
  getCatalogUrl,
  setCatalogUrl,
  fetchCatalog,
  installPack,
  removePackFiles,
  cancelDownload
};
