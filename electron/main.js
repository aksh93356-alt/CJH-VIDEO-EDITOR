'use strict';

// ============================================================
// CJH VIDEO EDITOR - Electron main process
// Starts the app, creates the window, secures it, and loads
// the IPC handler files from electron/ipc/ as they are added.
// ============================================================

const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  protocol,
  net,
  session,
  shell,
  screen
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

// ------------------------------------------------------------
// Basic settings
// ------------------------------------------------------------
const isDev = process.env.NODE_ENV === 'development';
const DEV_URL = 'http://127.0.0.1:5173';
const APP_SCHEME = 'cjh-app'; // serves the built interface in the installed app
const MEDIA_SCHEME = 'cjh-media'; // serves the user's local media files to the preview

const DIST_DIR = path.join(app.getAppPath(), 'dist');

// Media types the preview is allowed to read from disk
const ALLOWED_MEDIA_EXTENSIONS = new Set([
  // video
  '.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v', '.wmv', '.flv', '.mpg', '.mpeg', '.ts',
  // audio
  '.mp3', '.wav', '.aac', '.m4a', '.ogg', '.flac', '.wma', '.opus',
  // images
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg',
  // fonts
  '.ttf', '.otf', '.woff', '.woff2'
]);

// These must be registered before the app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
  },
  {
    scheme: MEDIA_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

// ------------------------------------------------------------
// Folders used by the app
// ------------------------------------------------------------
function buildPaths() {
  const userData = app.getPath('userData');
  const resources = isDev
    ? path.join(app.getAppPath(), 'resources')
    : process.resourcesPath;

  return {
    userData,
    projects: path.join(userData, 'projects'),
    autosave: path.join(userData, 'autosave'),
    downloads: path.join(userData, 'downloads'),
    assets: path.join(userData, 'assets'),
    cache: path.join(userData, 'cache'),
    logs: path.join(userData, 'logs'),
    models: path.join(userData, 'models'),
    resources,
    ffmpeg: path.join(resources, 'ffmpeg')
  };
}

let paths = null;

function ensureFolders() {
  const folders = [
    paths.projects,
    paths.autosave,
    paths.downloads,
    paths.assets,
    paths.cache,
    paths.logs,
    paths.models
  ];
  for (const folder of folders) {
    fs.mkdirSync(folder, { recursive: true });
  }
}

// ------------------------------------------------------------
// Simple log file (userData/logs/main.log)
// ------------------------------------------------------------
function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts
    .map((p) => (p instanceof Error ? p.stack || p.message : String(p)))
    .join(' ')}\n`;
  if (isDev) process.stdout.write(line);
  try {
    if (paths) fs.appendFileSync(path.join(paths.logs, 'main.log'), line);
  } catch {
    // logging must never crash the app
  }
}

process.on('uncaughtException', (error) => log('uncaughtException:', error));
process.on('unhandledRejection', (reason) => log('unhandledRejection:', reason));

// ------------------------------------------------------------
// Security: Content-Security-Policy
// ------------------------------------------------------------
function buildCsp() {
  const scriptSrc = isDev ? "'self' 'unsafe-inline'" : "'self'";
  const connectSrc = isDev
    ? `'self' ws://127.0.0.1:5173 https: ${MEDIA_SCHEME}:`
    : `'self' https: ${MEDIA_SCHEME}:`;

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${MEDIA_SCHEME}:`,
    `media-src 'self' blob: ${MEDIA_SCHEME}:`,
    `font-src 'self' data: ${MEDIA_SCHEME}:`,
    `connect-src ${connectSrc}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-src 'none'"
  ].join('; ');
}

// ------------------------------------------------------------
// Custom protocols
// ------------------------------------------------------------

// cjh-app://app/index.html  ->  files inside the "dist" folder
async function handleAppProtocol(request) {
  try {
    const url = new URL(request.url);
    let relative = decodeURIComponent(url.pathname);
    if (relative === '/' || relative === '') relative = '/index.html';

    const filePath = path.normalize(path.join(DIST_DIR, relative));
    if (!filePath.startsWith(DIST_DIR + path.sep)) {
      return new Response('Forbidden', { status: 403 });
    }

    const result = await net.fetch(pathToFileURL(filePath).toString(), {
      bypassCustomProtocolHandlers: true
    });
    const headers = new Headers(result.headers);
    headers.set('Content-Security-Policy', buildCsp());
    return new Response(result.body, { status: result.status, headers });
  } catch (error) {
    log('App protocol error:', error);
    return new Response('Not found', { status: 404 });
  }
}

// cjh-media://local/<encoded absolute path>  ->  a media file on the user's disk
async function handleMediaProtocol(request)
