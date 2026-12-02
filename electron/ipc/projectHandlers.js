'use strict';

// ============================================================
// CJH VIDEO EDITOR - Project handlers (IPC)
// Connects the interface to projectService.js and shows the
// Windows Save and Open dialogs. Commands the interface can call
// with window.cjh.invoke():
//
//   project:save            save (asks for a location if the
//                           project was never saved)
//   project:saveAs          always asks for a location
//   project:open            shows the Open dialog, then opens
//   project:openPath        opens a known file (recent list)
//   project:getRecent       list of recent projects
//   project:removeRecent    remove one entry from the list
//   project:clearRecent     empty the list
//   project:autosave        write the autosave file
//   project:clearAutosave   delete the autosave file
//   project:listAutosaves   autosaves that can be recovered
//   project:readAutosave    read one autosave
//
// Every command answers { ok: true, ... } or
// { ok: false, code, message }, so the interface never has to
// deal with a crash.
//
// electron/main.js loads this file automatically and calls
// register(context).
// ============================================================

const path = require('node:path');
const { dialog } = require('electron');
const projectService = require('../services/projectService');
const databaseService = require('../services/databaseService');

const PROJECT_FILTERS = [{ name: 'CJH VIDEO EDITOR project', extensions: ['cjhproj'] }];

function failure(error) {
  return {
    ok: false,
    code: (error && error.code) || 'ERROR',
    message: (error && error.message) || 'Something went wrong.'
  };
}

function register({ ipcMain, app, log, paths, getMainWindow }) {
  projectService.configure({ paths, log });

  // Close the database cleanly when the editor quits
  app.on('before-quit', () => databaseService.close());

  // Runs a command and turns any error into { ok: false, ... }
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

  // Shows the Save dialog. Returns the chosen path or null.
  async function askSaveLocation(data, currentPath) {
    const name = data && data.project ? data.project.name : '';
    const defaultPath =
      currentPath ||
      path.join(projectService.getDefaultProjectFolder(), projectService.suggestFileName(name));

    const result = await dialog.showSaveDialog(getMainWindow(), {
      title: 'Save project',
      defaultPath,
      filters: PROJECT_FILTERS
    });
    return result.canceled || !result.filePath ? null : result.filePath;
  }

  // ----------------------------------------------------------
  // project:save  { data, filePath }  ->  { ok, filePath, name, savedAt }
  // ----------------------------------------------------------
  handle('project:save', async ({ data, filePath }) => {
    let target = typeof filePath === 'string' && filePath !== '' ? filePath : null;
    if (!target) {
      target = await askSaveLocation(data, null);
      if (!target) return { ok: true, canceled: true };
    }
    return { ok: true, canceled: false, ...projectService.saveProject(target, data) };
  });

  // ----------------------------------------------------------
  // project:saveAs  { data, filePath }  ->  same answer
  // "filePath" is only used as the starting point of the dialog.
  // ----------------------------------------------------------
  handle('project:saveAs', async ({ data, filePath }) => {
    const target = await askSaveLocation(data, typeof filePath === 'string' ? filePath : null);
    if (!target) return { ok: true, canceled: true };
    return { ok: true, canceled: false, ...projectService.saveProject(target, data) };
  });

  // ----------------------------------------------------------
  // project:open  ->  { ok, canceled, filePath, data }
  // ----------------------------------------------------------
  handle('project:open', async () => {
    const result = await dialog.showOpenDialog(getMainWindow(), {
      title: 'Open project',
      defaultPath: projectService.getDefaultProjectFolder() || undefined,
      properties: ['openFile'],
      filters: PROJECT_FILTERS
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: true, canceled: true };
    }
    return { ok: true, canceled: false, ...projectService.openProject(result.filePaths[0]) };
  });

  // ----------------------------------------------------------
  // project:openPath  { filePath }  ->  { ok, filePath, data }
  // If the file is gone, it is removed from the recent list.
  // ----------------------------------------------------------
  handle('project:openPath', async ({ filePath }) => {
    try {
      return { ok: true, canceled: false, ...projectService.openProject(filePath) };
    } catch (error) {
      if (error.code === 'NOT_FOUND') projectService.removeRecentProject(filePath);
      throw error;
    }
  });

  // ----------------------------------------------------------
  // Recent projects
  // ----------------------------------------------------------
  handle('project:getRecent', () => ({ ok: true, items: projectService.getRecentProjects() }));

  handle('project:removeRecent', ({ filePath }) => ({
    ok: true,
    removed: projectService.removeRecentProject(filePath)
  }));

  handle('project:clearRecent', () => ({ ok: true, cleared: projectService.clearRecentProjects() }));

  // ----------------------------------------------------------
  // Autosave and recovery
  // ----------------------------------------------------------
  handle('project:autosave', ({ data }) => ({ ok: true, ...projectService.writeAutosave(data) }));

  handle('project:clearAutosave', ({ projectId }) => ({
    ok: true,
    cleared: projectService.clearAutosave(projectId)
  }));

  handle('project:listAutosaves', () => ({ ok: true, items: projectService.listAutosaves() }));

  handle('project:readAutosave', ({ projectId }) => ({
    ok: true,
    data: projectService.readAutosave(projectId)
  }));
}

module.exports = { register };
