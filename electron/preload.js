'use strict';

// ============================================================
// CJH VIDEO EDITOR - Preload script
// The safe bridge between the React interface and the app.
// The interface can only use what is exposed here as
// window.cjh. It never gets direct access to your computer.
// ============================================================

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const MEDIA_SCHEME = 'cjh-media';

// Only channels that start with these prefixes are allowed.
// This matches the handler files in electron/ipc/.
const INVOKE_PREFIXES = ['app:', 'window:', 'media:', 'project:', 'export:', 'asset:', 'ai:'];
const EVENT_PREFIXES = ['app:', 'media:', 'project:', 'export:', 'asset:', 'ai:'];

function isAllowed(channel, prefixes) {
  return typeof channel === 'string' && prefixes.some((prefix) => channel.startsWith(prefix));
}

const cjh = {
  // ----------------------------------------------------------
  // App information and small helpers (handled in main.js)
  // ----------------------------------------------------------
  getInfo: () => ipcRenderer.invoke('app:getInfo'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  showInFolder: (filePath) => ipcRenderer.invoke('app:showInFolder', filePath),
  toggleFullscreen: () => ipcRenderer.invoke('window:toggleFullscreen'),

  // ----------------------------------------------------------
  // Drag and drop: gives the real disk path of a dropped file.
  // (Needed for importing videos, images and audio.)
  // ----------------------------------------------------------
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },

  // ----------------------------------------------------------
  // Turns a file path on disk into an address the preview
  // player can play, for example C:\Videos\clip.mp4
  // ----------------------------------------------------------
  mediaUrl: (filePath) => {
    if (typeof filePath !== 'string' || filePath === '') return '';
    return `${MEDIA_SCHEME}://local/${encodeURIComponent(filePath)}`;
  },

  // ----------------------------------------------------------
  // Ask the main process to do something (feature handlers)
  // Example: await window.cjh.invoke('media:import', { ... })
  // ----------------------------------------------------------
  invoke: (channel, payload) => {
    if (!isAllowed(channel, INVOKE_PREFIXES)) {
      return Promise.reject(new Error(`Blocked IPC channel: ${String(channel)}`));
    }
    return ipcRenderer.invoke(channel, payload);
  },

  // ----------------------------------------------------------
  // Listen for messages from the main process, such as export
  // progress. Returns a function that stops listening.
  // ----------------------------------------------------------
  on: (channel, callback) => {
    if (!isAllowed(channel, EVENT_PREFIXES) || typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
};

contextBridge.exposeInMainWorld('cjh', Object.freeze(cjh));
