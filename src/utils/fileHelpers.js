// ============================================================
// CJH VIDEO EDITOR - File helpers
// Detects file types (video, audio, image, font), formats file
// sizes, reads the real paths of dropped files, and builds the
// addresses the preview player uses to play local files.
// The extension lists match the ones allowed in electron/main.js.
// ============================================================

// ------------------------------------------------------------
// Supported file types
// ------------------------------------------------------------
export const VIDEO_EXTENSIONS = [
  '.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v', '.wmv', '.flv', '.mpg', '.mpeg', '.ts'
];

export const AUDIO_EXTENSIONS = [
  '.mp3', '.wav', '.aac', '.m4a', '.ogg', '.flac', '.wma', '.opus'
];

export const IMAGE_EXTENSIONS = [
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'
];

export const FONT_EXTENSIONS = ['.ttf', '.otf', '.woff', '.woff2'];

export const MEDIA_EXTENSIONS = [
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
  ...IMAGE_EXTENSIONS
];

// Pictures that are shown for a few seconds on the timeline
export const DEFAULT_IMAGE_DURATION = 5;

// ------------------------------------------------------------
// Names and extensions
// ------------------------------------------------------------

// "C:\Videos\holiday.MP4"  ->  ".mp4"
export function getExtension(filePath) {
  if (typeof filePath !== 'string') return '';
  const name = getFileName(filePath);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

// "C:\Videos\holiday.mp4"  ->  "holiday.mp4"   (works with \ and /)
export function getFileName(filePath) {
  if (typeof filePath !== 'string') return '';
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

// "C:\Videos\holiday.mp4"  ->  "holiday"
export function getBaseName(filePath) {
  const name = getFileName(filePath);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

// "C:\Videos\holiday.mp4"  ->  "C:\Videos"
export function getFolder(filePath) {
  if (typeof filePath !== 'string') return '';
  const index = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
  return index > 0 ? filePath.slice(0, index) : '';
}

// ------------------------------------------------------------
// File type detection
// Returns: 'video' | 'audio' | 'image' | 'font' | 'unknown'
// ------------------------------------------------------------
export function getMediaType(filePath) {
  const extension = getExtension(filePath);
  if (VIDEO_EXTENSIONS.includes(extension)) return 'video';
  if (AUDIO_EXTENSIONS.includes(extension)) return 'audio';
  if (IMAGE_EXTENSIONS.includes(extension)) return 'image';
  if (FONT_EXTENSIONS.includes(extension)) return 'font';
  return 'unknown';
}

export function isMediaFile(filePath) {
  const type = getMediaType(filePath);
  return type === 'video' || type === 'audio' || type === 'image';
}

// Text for the file picker dialog, e.g. "Videos (*.mp4, *.mov)"
export function describeExtensions(extensions) {
  return extensions.map((extension) => `*${extension}`).join(', ');
}

// ------------------------------------------------------------
// File size:  1536  ->  "1.5 KB"
// ------------------------------------------------------------
export function formatFileSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const size = value / 1024 ** index;

  return `${size >= 100 || index === 0 ? Math.round(size) : size.toFixed(1)} ${units[index]}`;
}

// Resolution as a short label:  1920 x 1080  ->  "1080p"
export function formatResolution(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return '';

  // Vertical videos are named by their shorter side
  const shortSide = Math.min(w, h);
  const known = [2160, 1440, 1080, 720, 480];
  const match = known.find((value) => shortSide >= value * 0.98);
  return match ? `${match}p` : `${w}x${h}`;
}

// ------------------------------------------------------------
// Dropped files
// Takes the files from a drag-and-drop event and returns the
// real paths on the user's disk (only supported media files).
// ------------------------------------------------------------
export function getDroppedPaths(dataTransfer) {
  if (!dataTransfer || !dataTransfer.files) return [];

  const paths = [];
  for (const file of Array.from(dataTransfer.files)) {
    const filePath = window.cjh ? window.cjh.getPathForFile(file) : '';
    if (filePath && isMediaFile(filePath)) paths.push(filePath);
  }
  return paths;
}

// True when the user is dragging files (not text or a clip)
export function isFileDrag(event) {
  const types = event && event.dataTransfer ? Array.from(event.dataTransfer.types || []) : [];
  return types.includes('Files');
}

// ------------------------------------------------------------
// Preview address
// Turns a file on disk into an address the video, audio and
// image elements can play. Uses the safe bridge from preload.js.
// ------------------------------------------------------------
export function getPlayableUrl(filePath) {
  if (!filePath) return '';
  return window.cjh ? window.cjh.mediaUrl(filePath) : '';
}

// ------------------------------------------------------------
// Unique ids for media, clips, tracks and effects
// ------------------------------------------------------------
export function createId(prefix = 'id') {
  const random =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${random}`;
}
