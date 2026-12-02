'use strict';

// ============================================================
// CJH VIDEO EDITOR - Project service
// Reads and writes project files (.cjhproj) and handles
// autosave and crash recovery.
//
// SAFE SAVING: a project is first written to a temporary file,
// forced onto the disk, and only then renamed over the real
// file. If the PC loses power or the editor crashes in the
// middle of saving, the old project file is still intact.
// The previous version is also kept as "name.cjhproj.bak".
//
// The project data comes from the interface:
//   {
//     formatVersion, app,
//     project:  { id, name, settings, media, ... },   (projectStore)
//     timeline: { tracks, clips }                      (timelineStore)
//   }
//
// File pickers (Save as, Open) are shown by projectHandlers.js
// (next file). This file only works with paths.
// ============================================================

const fs = require('node:fs');
const path = require('node:path');

const databaseService = require('./databaseService');

const PROJECT_EXTENSION = '.cjhproj';
const AUTOSAVE_SUFFIX = '.cjhproj.autosave';
const BACKUP_SUFFIX = '.bak';

// Same number as PROJECT_FORMAT_VERSION in src/store/projectStore.js
const SUPPORTED_FORMAT_VERSION = 1;

const MAX_PROJECT_BYTES = 100 * 1024 * 1024; // 100 MB is far more than any real project
const AUTOSAVE_KEEP_DAYS = 30;

let config = { paths: null, log: () => {} };

// ------------------------------------------------------------
// Setup (called once by the project handler)
// ------------------------------------------------------------
function configure({ paths, log }) {
  config = {
    paths: paths || null,
    log: typeof log === 'function' ? log : () => {}
  };
  databaseService.configure({ paths, log });
}

function makeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function autosaveFolder() {
  if (!config.paths || !config.paths.autosave) {
    throw makeError('NOT_CONFIGURED', 'The project service was not configured.');
  }
  fs.mkdirSync(config.paths.autosave, { recursive: true });
  return config.paths.autosave;
}

// ------------------------------------------------------------
// File names
// ------------------------------------------------------------

// "My: project?" -> "My project"  (Windows forbids  \ / : * ? " < > |)
function safeFileName(name) {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100);

  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  if (cleaned === '' || reserved.test(cleaned)) return 'Untitled Project';
  return cleaned;
}

// Makes sure a path ends with .cjhproj
function withProjectExtension(filePath) {
  return path.extname(filePath).toLowerCase() === PROJECT_EXTENSION
    ? filePath
    : `${filePath}${PROJECT_EXTENSION}`;
}

// The folder where the Save dialog starts
function getDefaultProjectFolder() {
  return config.paths && config.paths.projects ? config.paths.projects : '';
}

function suggestFileName(projectName) {
  return `${safeFileName(projectName)}${PROJECT_EXTENSION}`;
}

// ------------------------------------------------------------
// Checking project data
// Never trust data from a file or from the interface.
// ------------------------------------------------------------
function validateProjectData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw makeError('BAD_PROJECT', 'This is not a CJH VIDEO EDITOR project.');
  }
  if (!data.project || typeof data.project !== 'object') {
    throw makeError('BAD_PROJECT', 'The project data is missing.');
  }

  const version = Number(data.formatVersion);
  if (!Number.isFinite(version) || version < 1) {
    throw makeError('BAD_PROJECT', 'The project file has no valid version number.');
  }
  if (version > SUPPORTED_FORMAT_VERSION) {
    throw makeError(
      'NEWER_VERSION',
      'This project was made with a newer version of CJH VIDEO EDITOR. Please update the editor to open it.'
    );
  }

  if (data.project.media !== undefined && !Array.isArray(data.project.media)) {
    throw makeError('BAD_PROJECT', 'The media list in the project is damaged.');
  }

  const timeline = data.timeline === undefined ? {} : data.timeline;
  if (!timeline || typeof timeline !== 'object' || Array.isArray(timeline)) {
    throw makeError('BAD_PROJECT', 'The timeline in the project is damaged.');
  }
  if (timeline.tracks !== undefined && !Array.isArray(timeline.tracks)) {
    throw makeError('BAD_PROJECT', 'The tracks in the project are damaged.');
  }
  if (timeline.clips !== undefined && !Array.isArray(timeline.clips)) {
    throw makeError('BAD_PROJECT', 'The clips in the project are damaged.');
  }

  // Returned in a complete shape, so the interface can rely on it
  return {
    ...data,
    formatVersion: version,
    timeline: {
      tracks: timeline.tracks || [],
      clips: timeline.clips || []
    }
  };
}

// ------------------------------------------------------------
// Writing a file safely (temporary file, then rename)
// ------------------------------------------------------------
function atomicWrite(target, text) {
  const folder = path.dirname(target);
  fs.mkdirSync(folder, { recursive: true });

  const temporary = path.join(folder, `.${path.basename(target)}.${process.pid}.tmp`);
  let fd = null;

  try {
    fd = fs.openSync(temporary, 'w');
    fs.writeSync(fd, text, 0, 'utf8');
    fs.fsyncSync(fd); // really on the disk, not only in memory
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(temporary, target); // replaces the old file in one step
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
    try {
      fs.unlinkSync(temporary);
    } catch {
      // nothing to clean up
    }
    throw error;
  }
}

function readJsonFile(filePath) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    throw makeError('NOT_FOUND', `The file was not found: ${filePath}`);
  }
  if (!stat.isFile()) {
    throw makeError('BAD_PATH', 'This path is not a file.');
  }
  if (stat.size > MAX_PROJECT_BYTES) {
    throw makeError('TOO_LARGE', 'This file is too large to be a project.');
  }

  let text = fs.readFileSync(filePath, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // byte order mark
  try {
    return JSON.parse(text);
  } catch {
    throw makeError('BAD_PROJECT', 'The project file is damaged and cannot be read.');
  }
}

// ------------------------------------------------------------
// Save a project
// Returns { filePath, name, savedAt }
// ------------------------------------------------------------
function saveProject(filePath, data) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw makeError('BAD_PATH', 'The save location is not valid.');
  }
  const target = withProjectExtension(filePath);
  const clean = validateProjectData(data);

  const text = JSON.stringify(clean);
  if (Buffer.byteLength(text, 'utf8') > MAX_PROJECT_BYTES) {
    throw makeError('TOO_LARGE', 'The project is too large to save.');
  }

  // Keep the previous version as a backup (a failed backup never blocks saving)
  if (fs.existsSync(target)) {
    try {
      fs.copyFileSync(target, `${target}${BACKUP_SUFFIX}`);
    } catch (error) {
      config.log('Backup copy failed:', target, error);
    }
  }

  try {
    atomicWrite(target, text);
  } catch (error) {
    config.log('Save failed:', target, error);
    throw makeError('SAVE_FAILED', `The project could not be saved: ${error.message}`);
  }

  const name = String(clean.project.name || path.parse(target).name);
  rememberRecent(target, name);

  // The saved file is now the safe copy, so the autosave is not needed
  if (clean.project.id) clearAutosave(clean.project.id);

  return { filePath: target, name, savedAt: Date.now() };
}

// ------------------------------------------------------------
// Open a project
// Returns { filePath, data }  (data is checked and complete)
// ------------------------------------------------------------
function openProject(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw makeError('BAD_PATH', 'The project path is not valid.');
  }
  if (path.extname(filePath).toLowerCase() !== PROJECT_EXTENSION) {
    throw makeError('BAD_PATH', `Project files end with ${PROJECT_EXTENSION}.`);
  }

  const data = validateProjectData(readJsonFile(filePath));
  rememberRecent(filePath, data.project.name);
  return { filePath, data };
}

// A failing database must never stop saving or opening
function rememberRecent(filePath, name) {
  try {
    databaseService.addRecentProject(filePath, name);
  } catch (error) {
    config.log('Could not update the recent projects list:', error);
  }
}

// ------------------------------------------------------------
// Recent projects (the "Open recent" list)
// ------------------------------------------------------------
function getRecentProjects() {
  try {
    return databaseService.getRecentProjects();
  } catch (error) {
    config.log('Could not read the recent projects list:', error);
    return [];
  }
}

function removeRecentProject(filePath) {
  try {
    return databaseService.removeRecentProject(filePath);
  } catch (error) {
    config.log('Could not update the recent projects list:', error);
    return false;
  }
}

function clearRecentProjects() {
  try {
    return databaseService.clearRecentProjects();
  } catch (error) {
    config.log('Could not clear the recent projects list:', error);
    return false;
  }
}

// ------------------------------------------------------------
// Autosave
// One autosave file per project id, in userData/autosave.
// It is written every minute or so by the interface (useAutosave
// hook, later) and deleted when the project is saved normally.
// If the editor closes without saving, the file stays, and the
// next start can offer to recover it.
// ------------------------------------------------------------
function autosavePathFor(projectId) {
  const safeId = String(projectId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  if (safeId === '') throw makeError('BAD_PROJECT', 'The project has no id.');
  return path.join(autosaveFolder(), `${safeId}${AUTOSAVE_SUFFIX}`);
}

function writeAutosave(data) {
  const clean = validateProjectData(data);
  if (!clean.project.id) throw makeError('BAD_PROJECT', 'The project has no id.');

  const text = JSON.stringify(clean);
  if (Buffer.byteLength(text, 'utf8') > MAX_PROJECT_BYTES) {
    throw makeError('TOO_LARGE', 'The project is too large to autosave.');
  }

  const target = autosavePathFor(clean.project.id);
  try {
    atomicWrite(target, text);
  } catch (error) {
    config.log('Autosave failed:', error);
    throw makeError('AUTOSAVE_FAILED', `Autosave failed: ${error.message}`);
  }
  return { savedAt: Date.now() };
}

function clearAutosave(projectId) {
  try {
    fs.unlinkSync(autosavePathFor(projectId));
    return true;
  } catch {
    return false; // there was nothing to delete
  }
}

// Autosaves that can be recovered, newest first.
// Each item: { projectId, name, savedAt, filePath (the original, or null) }
function listAutosaves() {
  const folder = autosaveFolder();
  const result = [];
  const limit = Date.now() - AUTOSAVE_KEEP_DAYS * 24 * 60 * 60 * 1000;

  for (const entry of fs.readdirSync(folder)) {
    if (!entry.endsWith(AUTOSAVE_SUFFIX)) continue;
    const full = path.join(folder, entry);

    try {
      const stat = fs.statSync(full);

      // Old autosaves are removed, so the folder cannot grow forever
      if (stat.mtimeMs < limit) {
        fs.unlinkSync(full);
        continue;
      }

      const data = validateProjectData(readJsonFile(full));
      result.push({
        projectId: String(data.project.id || entry.slice(0, -AUTOSAVE_SUFFIX.length)),
        name: String(data.project.name || 'Untitled Project'),
        savedAt: stat.mtimeMs,
        filePath: data.project.filePath || null
      });
    } catch (error) {
      config.log('Skipped a damaged autosave:', entry, error);
    }
  }

  return result.sort((a, b) => b.savedAt - a.savedAt);
}

// Returns the project data of one autosave
function readAutosave(projectId) {
  const target = autosavePathFor(projectId);
  if (!fs.existsSync(target)) {
    throw makeError('NOT_FOUND', 'That autosave no longer exists.');
  }
  return validateProjectData(readJsonFile(target));
}

module.exports = {
  PROJECT_EXTENSION,
  configure,
  safeFileName,
  suggestFileName,
  withProjectExtension,
  getDefaultProjectFolder,
  validateProjectData,
  saveProject,
  openProject,
  getRecentProjects,
  removeRecentProject,
  clearRecentProjects,
  writeAutosave,
  clearAutosave,
  listAutosaves,
  readAutosave
};
