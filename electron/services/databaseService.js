'use strict';

// ============================================================
// CJH VIDEO EDITOR - Database service (SQLite)
// A small database file (userData/cjh-editor.sqlite) that
// remembers things between sessions:
//   - recent projects (the "Open recent" list)
//   - app settings (for example the last export options)
//   - installed assets: effects, transitions, stickers, fonts
//     and music (used by the asset manager in Phase 10)
//
// The project itself is NOT stored here. It is saved as a
// .cjhproj file, written by projectService.js (next file).
//
// Uses better-sqlite3 (MIT license), which works without a
// separate database server and without internet.
// ============================================================

const fs = require('node:fs');
const path = require('node:path');

const DB_FILE_NAME = 'cjh-editor.sqlite';
const SCHEMA_VERSION = 1;
const MAX_RECENT_PROJECTS = 20;
const ASSET_TYPES = ['effect', 'transition', 'sticker', 'font', 'music', 'template'];

let config = { paths: null, log: () => {} };
let db = null;

// ------------------------------------------------------------
// Setup (called once by the project handler)
// ------------------------------------------------------------
function configure({ paths, log }) {
  config = {
    paths: paths || null,
    log: typeof log === 'function' ? log : () => {}
  };
}

function makeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// ------------------------------------------------------------
// Creating and upgrading the tables
// PRAGMA user_version remembers which version the file has, so
// future versions of the editor can upgrade old databases.
// ------------------------------------------------------------
function migrate(database) {
  const current = database.pragma('user_version', { simple: true });
  if (current >= SCHEMA_VERSION) return;

  const upgrade = database.transaction(() => {
    if (current < 1) {
      database.exec(`
        CREATE TABLE IF NOT EXISTS recent_projects (
          path       TEXT PRIMARY KEY,
          name       TEXT NOT NULL,
          opened_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
          key    TEXT PRIMARY KEY,
          value  TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS assets (
          id            INTEGER PRIMARY KEY AUTOINCREMENT,
          type          TEXT NOT NULL,
          asset_key     TEXT NOT NULL,
          name          TEXT NOT NULL,
          path          TEXT NOT NULL,
          source        TEXT NOT NULL DEFAULT 'imported',
          version       TEXT NOT NULL DEFAULT '1',
          meta          TEXT NOT NULL DEFAULT '{}',
          installed_at  INTEGER NOT NULL,
          UNIQUE (type, asset_key)
        );

        CREATE INDEX IF NOT EXISTS idx_assets_type ON assets (type);
        CREATE INDEX IF NOT EXISTS idx_recent_opened ON recent_projects (opened_at DESC);
      `);
    }
    database.pragma(`user_version = ${SCHEMA_VERSION}`);
  });
  upgrade();
}

// ------------------------------------------------------------
// Opening the database. Safe to call many times.
// ------------------------------------------------------------
function open() {
  if (db) return db;
  if (!config.paths || !config.paths.userData) {
    throw makeError('DB_NOT_CONFIGURED', 'The database service was not configured.');
  }

  let Database;
  try {
    Database = require('better-sqlite3');
  } catch (error) {
    config.log('better-sqlite3 could not be loaded:', error);
    throw makeError(
      'DB_DRIVER_MISSING',
      'The database driver could not be loaded. Run "npm install" again in the project folder.'
    );
  }

  fs.mkdirSync(config.paths.userData, { recursive: true });
  const file = path.join(config.paths.userData, DB_FILE_NAME);

  try {
    db = new Database(file);
    db.pragma('journal_mode = WAL'); // faster, and safer if the app is closed suddenly
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    migrate(db);
    config.log(`Database ready: ${file}`);
  } catch (error) {
    db = null;
    config.log('Database failed to open:', error);
    throw makeError('DB_OPEN_FAILED', `The database could not be opened: ${error.message}`);
  }
  return db;
}

function close() {
  if (!db) return;
  try {
    db.close();
  } catch (error) {
    config.log('Database close error:', error);
  }
  db = null;
}

// ------------------------------------------------------------
// Recent projects
// ------------------------------------------------------------
function addRecentProject(filePath, name) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return false;
  const database = open();
  const cleanName = String(name || path.parse(filePath).name).slice(0, 120);

  database
    .prepare(
      `INSERT INTO recent_projects (path, name, opened_at) VALUES (?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET name = excluded.name, opened_at = excluded.opened_at`
    )
    .run(filePath, cleanName, Date.now());

  // Keep only the newest entries
  database
    .prepare(
      `DELETE FROM recent_projects WHERE path NOT IN (
         SELECT path FROM recent_projects ORDER BY opened_at DESC LIMIT ?
       )`
    )
    .run(MAX_RECENT_PROJECTS);
  return true;
}

// Newest first. Each item: { path, name, openedAt, exists }
function getRecentProjects() {
  const rows = open()
    .prepare('SELECT path, name, opened_at FROM recent_projects ORDER BY opened_at DESC LIMIT ?')
    .all(MAX_RECENT_PROJECTS);

  return rows.map((row) => ({
    path: row.path,
    name: row.name,
    openedAt: row.opened_at,
    exists: fs.existsSync(row.path)
  }));
}

function removeRecentProject(filePath) {
  const result = open().prepare('DELETE FROM recent_projects WHERE path = ?').run(String(filePath));
  return result.changes > 0;
}

function clearRecentProjects() {
  open().prepare('DELETE FROM recent_projects').run();
  return true;
}

// ------------------------------------------------------------
// Settings (any value that can be written as JSON)
// ------------------------------------------------------------
function getSetting(key, fallback = null) {
  const row = open().prepare('SELECT value FROM settings WHERE key = ?').get(String(key));
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}

function setSetting(key, value) {
  if (typeof key !== 'string' || key.trim() === '' || key.length > 100) {
    throw makeError('BAD_SETTING', 'The setting name is not valid.');
  }
  const text = JSON.stringify(value === undefined ? null : value);
  if (text.length > 100000) {
    throw makeError('BAD_SETTING', 'The setting value is too large.');
  }
  open()
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .run(key, text);
  return true;
}

function getAllSettings() {
  const result = {};
  for (const row of open().prepare('SELECT key, value FROM settings').all()) {
    try {
      result[row.key] = JSON.parse(row.value);
    } catch {
      // a damaged value is skipped
    }
  }
  return result;
}

function deleteSetting(key) {
  return open().prepare('DELETE FROM settings WHERE key = ?').run(String(key)).changes > 0;
}

// ------------------------------------------------------------
// Installed assets (effects, transitions, stickers, fonts, music)
// asset: { type, key, name, path, source, version, meta }
//   source: 'builtin' | 'downloaded' | 'imported'
// The asset manager (Phase 10) uses these functions.
// ------------------------------------------------------------
function rowToAsset(row) {
  let meta = {};
  try {
    meta = JSON.parse(row.meta);
  } catch {
    meta = {};
  }
  return {
    id: row.id,
    type: row.type,
    key: row.asset_key,
    name: row.name,
    path: row.path,
    source: row.source,
    version: row.version,
    meta,
    installedAt: row.installed_at,
    exists: fs.existsSync(row.path)
  };
}

function upsertAsset(asset) {
  if (!asset || !ASSET_TYPES.includes(asset.type)) {
    throw makeError('BAD_ASSET', 'The asset type is not valid.');
  }
  if (!asset.key || !asset.name || !asset.path) {
    throw makeError('BAD_ASSET', 'An asset needs a key, a name and a file path.');
  }

  open()
    .prepare(
      `INSERT INTO assets (type, asset_key, name, path, source, version, meta, installed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(type, asset_key) DO UPDATE SET
         name = excluded.name,
         path = excluded.path,
         source = excluded.source,
         version = excluded.version,
         meta = excluded.meta,
         installed_at = excluded.installed_at`
    )
    .run(
      asset.type,
      String(asset.key),
      String(asset.name).slice(0, 120),
      String(asset.path),
      String(asset.source || 'imported'),
      String(asset.version || '1'),
      JSON.stringify(asset.meta || {}),
      Date.now()
    );

  return getAsset(asset.type, asset.key);
}

function getAsset(type, key) {
  const row = open()
    .prepare('SELECT * FROM assets WHERE type = ? AND asset_key = ?')
    .get(String(type), String(key));
  return row ? rowToAsset(row) : null;
}

// type is optional. Without it, all assets are returned.
function listAssets(type) {
  const database = open();
  const rows = type
    ? database.prepare('SELECT * FROM assets WHERE type = ? ORDER BY name COLLATE NOCASE').all(String(type))
    : database.prepare('SELECT * FROM assets ORDER BY type, name COLLATE NOCASE').all();
  return rows.map(rowToAsset);
}

function removeAsset(type, key) {
  return (
    open()
      .prepare('DELETE FROM assets WHERE type = ? AND asset_key = ?')
      .run(String(type), String(key)).changes > 0
  );
}

module.exports = {
  ASSET_TYPES,
  configure,
  open,
  close,
  addRecentProject,
  getRecentProjects,
  removeRecentProject,
  clearRecentProjects,
  getSetting,
  setSetting,
  getAllSettings,
  deleteSetting,
  upsertAsset,
  getAsset,
  listAssets,
  removeAsset
};
