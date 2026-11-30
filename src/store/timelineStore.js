// ============================================================
// CJH VIDEO EDITOR - Timeline store
// The memory of the timeline: tracks, clips, the playhead, zoom
// and selection. It also holds every editing action: add, move,
// trim, split, delete, duplicate, speed, reverse, keyframes,
// effects and transitions.
//
// Times are in seconds. Keyframe times are relative to the
// start of their clip.
// ============================================================

import { create } from 'zustand';
import { createId, DEFAULT_IMAGE_DURATION } from '../utils/fileHelpers';
import { clamp, snapToFrame } from '../utils/timeFormat';
import { useProjectStore } from './projectStore';

// ------------------------------------------------------------
// Limits and defaults
// ------------------------------------------------------------
export const MIN_CLIP_DURATION = 0.1;
export const MIN_ZOOM = 4; // pixels per second
export const MAX_ZOOM = 600;
export const DEFAULT_ZOOM = 60;
export const MIN_SPEED = 0.1; // slow motion
export const MAX_SPEED = 16;

const EPS = 1e-6;

export const TRACK_TYPES = ['video', 'audio', 'text', 'sticker'];

const TRACK_NAMES = {
  video: 'Video',
  audio: 'Audio',
  text: 'Text',
  sticker: 'Sticker'
};

// Which kind of clip may sit on which kind of track
const CLIP_TO_TRACK = {
  video: 'video',
  image: 'video',
  audio: 'audio',
  text: 'text',
  sticker: 'sticker'
};

export function canPlaceOnTrack(clipType, trackType) {
  return CLIP_TO_TRACK[clipType] === trackType;
}

const DEFAULT_TRANSFORM = { x: 0, y: 0, scale: 1, rotation: 0, flipH: false, flipV: false };
const DEFAULT_CROP = { left: 0, top: 0, right: 0, bottom: 0 }; // percent, 0 to 100
const DEFAULT_ADJUST = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  hue: 0,
  blur: 0
};
const DEFAULT_CHROMA = { enabled: false, color: '#00ff00', similarity: 0.3, smoothness: 0.1 };
const DEFAULT_TEXT = {
  content: 'Your text',
  fontFamily: 'Segoe UI',
  fontSize: 72,
  color: '#ffffff',
  bold: false,
  italic: false,
  align: 'center',
  letterSpacing: 0,
  strokeColor: '#000000',
  strokeWidth: 0,
  backgroundColor: '',
  shadow: true,
  animationIn: 'none',
  animationOut: 'none',
  animationDuration: 0.5
};

// ------------------------------------------------------------
// Small helpers
// ------------------------------------------------------------
function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function getFps() {
  return useProjectStore.getState().project.settings.fps || 30;
}

// Moves a time to the nearest frame (never below zero)
function frame(seconds) {
  return snapToFrame(Math.max(0, num(seconds, 0)), getFps());
}

function touchProject() {
  useProjectStore.getState().setDirty();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function clipEnd(clip) {
  return clip.start + clip.duration;
}

function isClipLocked(tracks, clip) {
  const track = tracks.find((item) => item.id === clip.trackId);
  return !track || track.locked;
}

function createTrack(type, name) {
  return {
    id: createId('track'),
    type,
    name,
    muted: false,
    locked: false,
    hidden: false,
    volume: 1
  };
}

function normalizeEffect(effect) {
  return {
    id: effect.id || createId('fx'),
    enabled: effect.enabled !== false,
    type: String(effect.type || 'unknown'),
    name: effect.name || String(effect.type || 'Effect'),
    params: { ...(effect.params || {}) }
  };
}

// Builds a complete clip. Missing fields get safe defaults.
function createClip(fields) {
  const type = fields.type;
  return {
    id: fields.id || createId('clip'),
    trackId: fields.trackId,
    type, // 'video' | 'audio' | 'image' | 'text' | 'sticker'
    mediaId: fields.mediaId || null,
    name: fields.name || '',

    // Position on the timeline
    start: Math.max(0, num(fields.start, 0)),
    duration: Math.max(MIN_CLIP_DURATION, num(fields.duration, MIN_CLIP_DURATION)),

    // Which part of the source file is used
    sourceIn: Math.max(0, num(fields.sourceIn, 0)),
    sourceDuration: Math.max(0, num(fields.sourceDuration, 0)), // 0 = unlimited
    speed: clamp(num(fields.speed, 1), MIN_SPEED, MAX_SPEED),
    reverse: Boolean(fields.reverse),

    // Audio
    volume: clamp(num(fields.volume, 1), 0, 4),
    muted: Boolean(fields.muted),
    fadeIn: Math.max(0, num(fields.fadeIn, 0)),
    fadeOut: Math.max(0, num(fields.fadeOut, 0)),

    // Picture
    opacity: clamp(num(fields.opacity, 1), 0, 1),
    transform: { ...DEFAULT_TRANSFORM, ...(fields.transform || {}) },
    crop: { ...DEFAULT_CROP, ...(fields.crop || {}) },
    adjust: { ...DEFAULT_ADJUST, ...(fields.adjust || {}) },
    chroma: { ...DEFAULT_CHROMA, ...(fields.chroma || {}) },

    // Extras
    effects: Array.isArray(fields.effects) ? fields.effects.map(normalizeEffect) : [],
    transitionIn:
      fields.transitionIn && fields.transitionIn.type
        ? {
            type: String(fields.transitionIn.type),
            duration: Math.max(0.1, num(fields.transitionIn.duration, 0.5))
          }
        : null,
    keyframes:
      fields.keyframes && typeof fields.keyframes === 'object' ? clone(fields.keyframes) : {},
    text: type === 'text' ? { ...DEFAULT_TEXT, ...(fields.text || {}) } : null,
    sticker: type === 'sticker' && fields.sticker ? { ...fields.sticker } : null
  };
}

// ------------------------------------------------------------
// Placement helpers (clips on one track can never overlap)
// ------------------------------------------------------------

// Finds the closest start time to "desired" where a clip of the
// given length fits on the track. Returns null if impossible.
export function findFreeStart(clips, trackId, desired, duration, ignoreIds = []) {
  const ignore = new Set(ignoreIds);
  const others = clips
    .filter((clip) => clip.trackId === trackId && !ignore.has(clip.id))
    .sort((a, b) => a.start - b.start);

  const gaps = [];
  let cursor = 0;
  for (const clip of others) {
    gaps.push([cursor, clip.start]);
    cursor = Math.max(cursor, clipEnd(clip));
  }
  gaps.push([cursor, Infinity]);

  let best = null;
  let bestDistance = Infinity;
  for (const [gapStart, gapEnd] of gaps) {
    const latest = gapEnd - duration;
    if (latest < gapStart - EPS) continue;
    const start = clamp(desired, gapStart, Math.max(gapStart, latest));
    const distance = Math.abs(start - desired);
    if (distance < bestDistance) {
      best = start;
      bestDistance = distance;
    }
  }
  return best;
}

// The end of the clip before and the start of the clip after
function getNeighbours(clips, clip) {
  let prevEnd = 0;
  let nextStart = Infinity;
  for (const other of clips) {
    if (other.id === clip.id || other.trackId !== clip.trackId) continue;
    if (clipEnd(other) <= clip.start + EPS) {
      prevEnd = Math.max(prevEnd, clipEnd(other));
    } else if (other.start >= clipEnd(clip) - EPS) {
      nextStart = Math.min(nextStart, other.start);
    }
  }
  return { prevEnd, nextStart };
}

// How many seconds a clip can still grow at one edge before it
// runs out of source video. Images, text and stickers have no limit.
function availableExtend(clip, edge) {
  if (!clip.sourceDuration) return Infinity;
  const head = clip.sourceIn / clip.speed;
  const tail =
    (clip.sourceDuration - clip.sourceIn - clip.duration * clip.speed) / clip.speed;
  // A reversed clip plays its source backwards, so the edges swap sides
  const useHead = (edge === 'start') !== clip.reverse;
  return Math.max(0, useHead ? head : tail);
}

// ------------------------------------------------------------
// Keyframe helpers
// ------------------------------------------------------------
function shiftKeyframes(keyframes, delta) {
  const result = {};
  for (const [property, list] of Object.entries(keyframes || {})) {
    result[property] = list.map((item) => ({ ...item, time: item.time + delta }));
  }
  return result;
}

function scaleKeyframes(keyframes, factor) {
  const result = {};
  for (const [property, list] of Object.entries(keyframes || {})) {
    result[property] = list.map((item) => ({ ...item, time: item.time * factor }));
  }
  return result;
}

function splitKeyframes(keyframes, at) {
  const left = {};
  const right = {};
  for (const [property, list] of Object.entries(keyframes || {})) {
    const first = list.filter((item) => item.time <= at + EPS).map((item) => ({ ...item }));
    const second = list
      .filter((item) => item.time >= at - EPS)
      .map((item) => ({ ...item, time: item.time - at }));
    if (first.length > 0) left[property] = first;
    if (second.length > 0) right[property] = second;
  }
  return { left, right };
}

// A copy of a clip with new ids (used by split and duplicate)
function copyClip(clip, overrides = {}) {
  const copy = clone(clip);
  copy.effects = copy.effects.map((effect) => ({ ...effect, id: createId('fx') }));
  return { ...copy, id: createId('clip'), ...overrides };
}

// ------------------------------------------------------------
// A fresh, empty timeline
// ------------------------------------------------------------
function createEmptyTimeline() {
  return {
    tracks: [createTrack('video', 'Video 1'), createTrack('audio', 'Audio 1')],
    clips: []
  };
}

// ------------------------------------------------------------
// The store
// ------------------------------------------------------------
export const useTimelineStore = create((set, get) => {
  // Changes one clip. Does nothing when the clip is missing or locked.
  const changeClip = (clipId, updater) => {
    const { clips, tracks } = get();
    const clip = clips.find((item) => item.id === clipId);
    if (!clip || isClipLocked(tracks, clip)) return false;
    const updated = updater(clip);
    if (!updated) return false;
    set({ clips: clips.map((item) => (item.id === clipId ? updated : item)) });
    touchProject();
    return true;
  };

  return {
    ...createEmptyTimeline(),

    // View and playback state
    playhead: 0,
    isPlaying: false,
    zoom: DEFAULT_ZOOM, // pixels per second
    snapEnabled: true,

    // Selection
    selectedClipIds: [],

    // ----------------------------------------------------------
    // Reading
    // ----------------------------------------------------------
    getClipById: (id) => get().clips.find((clip) => clip.id === id) || null,

    getTrackById: (id) => get().tracks.find((track) => track.id === id) || null,

    getClipsOnTrack: (trackId) =>
      get()
        .clips.filter((clip) => clip.trackId === trackId)
        .sort((a, b) => a.start - b.start),

    // Total length of the video: the end of the last clip
    getTimelineDuration: () =>
      get().clips.reduce((longest, clip) => Math.max(longest, clipEnd(clip)), 0),

    // ----------------------------------------------------------
    // Tracks
    // ----------------------------------------------------------

    // Video, text and sticker tracks are added on top (they draw over
    // the others). Audio tracks are added at the bottom.
    addTrack: (type = 'video', index) => {
      if (!TRACK_TYPES.includes(type)) return null;
      const { tracks } = get();
      const count = tracks.filter((track) => track.type === type).length + 1;
      const track = createTrack(type, `${TRACK_NAMES[type]} ${count}`);
      const position = Number.isInteger(index)
        ? clamp(index, 0, tracks.length)
        : type === 'audio'
        ? tracks.length
        : 0;
      const next = [...tracks];
      next.splice(position, 0, track);
      set({ tracks: next });
      touchProject();
      return track.id;
    },

    removeTrack: (trackId) => {
      const { tracks, clips, selectedClipIds } = get();
      if (!tracks.some((track) => track.id === trackId)) return false;
      const removedClipIds = new Set(
        clips.filter((clip) => clip.trackId === trackId).map((clip) => clip.id)
      );
      set({
        tracks: tracks.filter((track) => track.id !== trackId),
        clips: clips.filter((clip) => clip.trackId !== trackId),
        selectedClipIds: selectedClipIds.filter((id) => !removedClipIds.has(id))
      });
      touchProject();
      return true;
    },

    updateTrack: (trackId, changes = {}) => {
      set((state) => ({
        tracks: state.tracks.map((track) => {
          if (track.id !== trackId) return track;
          const next = { ...track };
          if (typeof changes.name === 'string' && changes.name.trim()) {
            next.name = changes.name.trim().slice(0, 40);
          }
          if (typeof changes.muted === 'boolean') next.muted = changes.muted;
          if (typeof changes.locked === 'boolean') next.locked = changes.locked;
          if (typeof changes.hidden === 'boolean') next.hidden = changes.hidden;
          if (changes.volume !== undefined) next.volume = clamp(num(changes.volume, 1), 0, 4);
          return next;
        })
      }));
      touchProject();
    },

    moveTrack: (trackId, newIndex) => {
      const { tracks } = get();
      const from = tracks.findIndex((track) => track.id === trackId);
      if (from < 0) return false;
      const next = [...tracks];
      const [track] = next.splice(from, 1);
      next.splice(clamp(Math.round(newIndex), 0, next.length), 0, track);
      set({ tracks: next });
      touchProject();
      return true;
    },

    // ----------------------------------------------------------
    // Adding clips
    // ----------------------------------------------------------

    // Puts an imported media item on the timeline.
    // options: { trackId, start }. Returns the new clip id, or null.
    addMediaClip: (media, options = {}) => {
      if (!media || !media.type) return null;
      const clipType = media.type; // 'video' | 'audio' | 'image'
      if (!CLIP_TO_TRACK[clipType]) return null;
      const trackType = CLIP_TO_TRACK[clipType];

      let trackId = null;
      const wanted = options.trackId
        ? get().tracks.find((track) => track.id === options.trackId)
        : null;
      if (wanted && wanted.type === trackType && !wanted.locked) {
        trackId = wanted.id;
      } else {
        const found = get().tracks.find((track) => track.type === trackType && !track.locked);
        trackId = found ? found.id : get().addTrack(trackType);
      }
      if (!trackId) return null;

      const duration = Math.max(
        MIN_CLIP_DURATION,
        num(media.duration, 0) || DEFAULT_IMAGE_DURATION
      );

      const { clips } = get();
      const onTrack = clips.filter((clip) => clip.trackId === trackId);
      const defaultStart = onTrack.reduce((end, clip) => Math.max(end, clipEnd(clip)), 0);
      const desired = options.start !== undefined ? frame(options.start) : defaultStart;
      const start = findFreeStart(clips,
