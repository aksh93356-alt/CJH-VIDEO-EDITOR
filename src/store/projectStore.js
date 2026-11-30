// ============================================================
// CJH VIDEO EDITOR - Project store
// The central memory for the project: its name, video settings
// (size and frame rate), and the media library.
// The timeline has its own store (timelineStore.js, coming next
// phase) and undo/redo has historyStore.js.
// Uses Zustand, a small and fast state library.
// ============================================================

import { create } from 'zustand';
import { createId, getBaseName, getMediaType, DEFAULT_IMAGE_DURATION } from '../utils/fileHelpers';
import { clamp } from '../utils/timeFormat';

// Version number written into every saved project file.
// If the format ever changes, this lets us upgrade old projects.
export const PROJECT_FORMAT_VERSION = 1;

// ------------------------------------------------------------
// Canvas presets: the shape of the video being made
// ------------------------------------------------------------
export const CANVAS_PRESETS = [
  { id: '16:9', label: 'Landscape 16:9', width: 1920, height: 1080 },
  { id: '9:16', label: 'Vertical 9:16', width: 1080, height: 1920 },
  { id: '1:1', label: 'Square 1:1', width: 1080, height: 1080 },
  { id: '4:5', label: 'Portrait 4:5', width: 1080, height: 1350 },
  { id: '4:3', label: 'Classic 4:3', width: 1440, height: 1080 },
  { id: '21:9', label: 'Cinema 21:9', width: 2560, height: 1080 }
];

export const ALLOWED_FPS = [24, 30, 50, 60];

export const DEFAULT_SETTINGS = {
  canvasId: '16:9',
  width: 1920,
  height: 1080,
  fps: 30,
  backgroundColor: '#000000',
  sampleRate: 48000
};

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------
function createEmptyProject() {
  const now = Date.now();
  return {
    id: createId('project'),
    name: 'Untitled Project',
    filePath: null, // where the project is saved on disk (null = never saved)
    createdAt: now,
    updatedAt: now,
    settings: { ...DEFAULT_SETTINGS },
    media: []
  };
}

// Makes sure a media item has every field the editor expects.
// The info comes from FFmpeg (media handler) after import.
export function normalizeMediaItem(info = {}) {
  const path = String(info.path || '');
  const type = info.type || getMediaType(path);

  let duration = Number(info.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    duration = type === 'image' ? DEFAULT_IMAGE_DURATION : 0;
  }

  return {
    id: info.id || createId('media'),
    type, // 'video' | 'audio' | 'image'
    name: info.name || getBaseName(path) || 'Untitled',
    path,
    duration,
    width: Number(info.width) || 0,
    height: Number(info.height) || 0,
    fps: Number(info.fps) || 0,
    hasAudio: Boolean(info.hasAudio),
    hasVideo: info.hasVideo === undefined ? type !== 'audio' : Boolean(info.hasVideo),
    codec: info.codec || '',
    size: Number(info.size) || 0,
    thumbnail: info.thumbnail || '', // file path of a small preview picture
    waveform: info.waveform || null, // volume peaks for audio clips
    missing: Boolean(info.missing), // true when the file was moved or deleted
    addedAt: info.addedAt || Date.now()
  };
}

// ------------------------------------------------------------
// The store
// ------------------------------------------------------------
export const useProjectStore = create((set, get) => ({
  project: createEmptyProject(),

  // Media library interface state
  selectedMediaIds: [],
  mediaFilter: 'all', // 'all' | 'video' | 'audio' | 'image'

  // Saving state
  isDirty: false, // true when there are changes that are not saved
  lastSavedAt: null,

  // ----------------------------------------------------------
  // Project
  // ----------------------------------------------------------
  newProject: () => {
    set({
      project: createEmptyProject(),
      selectedMediaIds: [],
      mediaFilter: 'all',
      isDirty: false,
      lastSavedAt: null
    });
  },

  setProjectName: (name) => {
    const clean = String(name || '').trim().slice(0, 120) || 'Untitled Project';
    set((state) => ({
      project: { ...state.project, name: clean, updatedAt: Date.now() },
      isDirty: true
    }));
  },

  // Change size, frame rate, or background color
  updateSettings: (changes = {}) => {
    set((state) => {
      const next = { ...state.project.settings };

      if (changes.canvasId !== undefined) {
        const preset = CANVAS_PRESETS.find((item) => item.id === changes.canvasId);
        if (preset) {
          next.canvasId = preset.id;
          next.width = preset.width;
          next.height = preset.height;
        }
      }
      if (changes.width !== undefined && changes.height !== undefined) {
        // Video sizes must be even numbers for most codecs
        next.canvasId = 'custom';
        next.width = clamp(Math.round(Number(changes.width) / 2) * 2, 64, 7680);
        next.height = clamp(Math.round(Number(changes.height) / 2) * 2, 64, 7680);
      }
      if (changes.fps !== undefined && ALLOWED_FPS.includes(Number(changes.fps))) {
        next.fps = Number(changes.fps);
      }
      if (typeof changes.backgroundColor === 'string') {
        next.backgroundColor = changes.backgroundColor;
      }

      return {
        project: { ...state.project, settings: next, updatedAt: Date.now() },
        isDirty: true
      };
    });
  },

  // ----------------------------------------------------------
  // Media library
  // ----------------------------------------------------------

  // Adds imported files. Files already in the library are skipped.
  // Returns the list of items that were really added.
  addMedia: (items) => {
    const list = Array.isArray(items) ? items : [items];
    const existingPaths = new Set(get().project.media.map((item) => item.path.toLowerCase()));
    const added = [];

    for (const info of list) {
      if (!info || !info.path) continue;
      const key = String(info.path).toLowerCase();
      if (existingPaths.has(key)) continue;

      const type = info.type || getMediaType(info.path);
      if (type !== 'video' && type !== 'audio' && type !== 'image') continue;

      existingPaths.add(key);
      added.push(normalizeMediaItem({ ...info, type }));
    }

    if (added.length > 0) {
      set((state) => ({
        project: {
          ...state.project,
          media: [...state.project.media, ...added],
          updatedAt: Date.now()
        },
        isDirty: true
      }));
    }
    return added;
  },

  updateMedia: (id, changes) => {
    set((state) => ({
      project: {
        ...state.project,
        media: state.project.media.map((item) =>
          item.id === id ? { ...item, ...changes, id: item.id } : item
        ),
        updatedAt: Date.now()
      },
      isDirty: true
    }));
  },

  removeMedia: (ids) => {
    const remove = new Set(Array.isArray(ids) ? ids : [ids]);
    set((state) => ({
      project: {
        ...state.project,
        media: state.project.media.filter((item) => !remove.has(item.id)),
        updatedAt: Date.now()
      },
      selectedMediaIds: state.selectedMediaIds.filter((id) => !remove.has(id)),
      isDirty: true
    }));
  },

  // Points a missing file to its new location
  relinkMedia: (id, newPath) => {
    if (!newPath) return;
    get().updateMedia(id, { path: newPath, missing: false });
  },

  // Marks items as missing or found, after checking the disk
  setMediaMissing: (missingIds) => {
    const missing = new Set(missingIds || []);
    set((state) => ({
      project: {
        ...state.project,
        media: state.project.media.map((item) => ({ ...item, missing: missing.has(item.id) }))
      }
    }));
  },

  getMediaById: (id) => get().project.media.find((item) => item.id === id) || null,

  // ----------------------------------------------------------
  // Media library selection and filter
  // ----------------------------------------------------------
  selectMedia: (id, { additive = false } = {}) => {
    set((state) => {
      if (!additive) return { selectedMediaIds: id ? [id] : [] };
      const already = state.selectedMediaIds.includes(id);
      return {
        selectedMediaIds: already
          ? state.selectedMediaIds.filter((item) => item !== id)
          : [...state.selectedMediaIds, id]
      };
    });
  },

  clearMediaSelection: () => set({ selectedMediaIds: [] }),

  setMediaFilter: (filter) => {
    const allowed = ['all', 'video', 'audio', 'image'];
    set({ mediaFilter: allowed.includes(filter) ? filter : 'all' });
  },

  // ----------------------------------------------------------
  // Saving and opening
  // ----------------------------------------------------------

  // The data written to the project file. The timeline data is
  // added to this by the save function in a later file.
  getSerializable: () => {
    const { project } = get();
    return {
      formatVersion: PROJECT_FORMAT_VERSION,
      app: 'CJH VIDEO EDITOR',
      project: {
        id: project.id,
        name: project.name,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
        settings: project.settings,
        media: project.media
      }
    };
  },

  // Loads a project that was read from disk. Returns true on success.
  loadProject: (data, filePath = null) => {
    if (!data || typeof data !== 'object' || !data.project) return false;
    if (Number(data.formatVersion) > PROJECT_FORMAT_VERSION) return false; // made by a newer version

    const source = data.project;
    const settings = { ...DEFAULT_SETTINGS, ...(source.settings || {}) };

    set({
      project: {
        id: source.id || createId('project'),
        name: source.name || 'Untitled Project',
        filePath,
        createdAt: source.createdAt || Date.now(),
        updatedAt: source.updatedAt || Date.now(),
        settings,
        media: Array.isArray(source.media) ? source.media.map(normalizeMediaItem) : []
      },
      selectedMediaIds: [],
      mediaFilter: 'all',
      isDirty: false,
      lastSavedAt: filePath ? Date.now() : null
    });
    return true;
  },

  setDirty: () => set({ isDirty: true }),

  // Called after a successful save
  markSaved: (filePath) => {
    set((state) => ({
      project: filePath ? { ...state.project, filePath } : state.project,
      isDirty: false,
      lastSavedAt: Date.now()
    }));
  }
}));

// ------------------------------------------------------------
// Handy ready-made selectors (used by components)
//   const media = useProjectStore(selectMedia);
// ------------------------------------------------------------
export const selectMedia = (state) => state.project.media;
export const selectSettings = (state) => state.project.settings;
export const selectProjectName = (state) => state.project.name;
export const selectIsDirty = (state) => state.isDirty;
