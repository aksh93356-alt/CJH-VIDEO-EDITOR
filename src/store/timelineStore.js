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
      const start = findFreeStart(clips, trackId, desired, duration);
      if (start === null) return null;

      const clip = createClip({
        trackId,
        type: clipType,
        mediaId: media.id,
        name: media.name,
        start,
        duration,
        sourceDuration: clipType === 'image' ? 0 : num(media.duration, 0)
      });

      set({ clips: [...clips, clip], selectedClipIds: [clip.id] });
      touchProject();
      return clip.id;
    },

    // Adds a text clip at the playhead (or at options.start)
    addTextClip: (options = {}) => {
      let track = get().tracks.find((item) => item.type === 'text' && !item.locked);
      const trackId = track ? track.id : get().addTrack('text');
      const duration = Math.max(MIN_CLIP_DURATION, num(options.duration, 5));
      const { clips, playhead } = get();
      const desired = frame(options.start !== undefined ? options.start : playhead);
      const start = findFreeStart(clips, trackId, desired, duration);
      if (start === null) return null;

      const clip = createClip({
        trackId,
        type: 'text',
        name: 'Text',
        start,
        duration,
        text: options.text || {}
      });
      set({ clips: [...clips, clip], selectedClipIds: [clip.id] });
      touchProject();
      return clip.id;
    },

    // Adds a sticker (an image file) at the playhead
    // sticker: { path, name }
    addStickerClip: (sticker, options = {}) => {
      if (!sticker || !sticker.path) return null;
      const track = get().tracks.find((item) => item.type === 'sticker' && !item.locked);
      const trackId = track ? track.id : get().addTrack('sticker');
      const duration = Math.max(MIN_CLIP_DURATION, num(options.duration, 5));
      const { clips, playhead } = get();
      const desired = frame(options.start !== undefined ? options.start : playhead);
      const start = findFreeStart(clips, trackId, desired, duration);
      if (start === null) return null;

      const clip = createClip({
        trackId,
        type: 'sticker',
        name: sticker.name || 'Sticker',
        start,
        duration,
        transform: { scale: 0.4 },
        sticker: { path: sticker.path, name: sticker.name || '' }
      });
      set({ clips: [...clips, clip], selectedClipIds: [clip.id] });
      touchProject();
      return clip.id;
    },

    // ----------------------------------------------------------
    // Moving and trimming
    // ----------------------------------------------------------

    // Moves one clip, and optionally to another track of the same kind.
    // If the spot is taken, the clip goes to the closest free spot.
    moveClip: (clipId, newStart, newTrackId) => {
      const { clips, tracks } = get();
      const clip = clips.find((item) => item.id === clipId);
      if (!clip || isClipLocked(tracks, clip)) return false;

      let trackId = clip.trackId;
      if (newTrackId && newTrackId !== clip.trackId) {
        const target = tracks.find((track) => track.id === newTrackId);
        if (target && !target.locked && canPlaceOnTrack(clip.type, target.type)) {
          trackId = target.id;
        }
      }

      const start = findFreeStart(clips, trackId, frame(newStart), clip.duration, [clip.id]);
      if (start === null) return false;

      set({
        clips: clips.map((item) => (item.id === clipId ? { ...item, trackId, start } : item))
      });
      touchProject();
      return true;
    },

    // Moves several clips together by the same amount of time.
    // Nothing moves if one of them would hit a clip that stays behind.
    moveClips: (clipIds, deltaSeconds) => {
      const { clips, tracks } = get();
      const ids = new Set(clipIds);
      const moving = clips.filter((clip) => ids.has(clip.id) && !isClipLocked(tracks, clip));
      if (moving.length === 0) return false;

      const earliest = Math.min(...moving.map((clip) => clip.start));
      const fps = getFps();
      const delta = Math.round(Math.max(num(deltaSeconds, 0), -earliest) * fps) / fps;
      if (delta === 0) return true;

      const movingIds = new Set(moving.map((clip) => clip.id));
      for (const clip of moving) {
        const newStart = clip.start + delta;
        const newEnd = newStart + clip.duration;
        const blocked = clips.some(
          (other) =>
            !movingIds.has(other.id) &&
            other.trackId === clip.trackId &&
            newStart < clipEnd(other) - EPS &&
            newEnd > other.start + EPS
        );
        if (blocked) return false;
      }

      set({
        clips: clips.map((clip) =>
          movingIds.has(clip.id) ? { ...clip, start: Math.max(0, clip.start + delta) } : clip
        )
      });
      touchProject();
      return true;
    },

    // Drags one edge of a clip. edge: 'start' or 'end'. time: the new
    // edge position on the timeline. Cannot go past neighbours or the
    // end of the source video.
    trimClip: (clipId, edge, time) =>
      changeClip(clipId, (clip) => {
        const { clips } = get();
        const { prevEnd, nextStart } = getNeighbours(clips, clip);
        const available = availableExtend(clip, edge);
        const wanted = frame(time);
        const oldEnd = clipEnd(clip);

        let start = clip.start;
        let duration = clip.duration;
        let sourceIn = clip.sourceIn;
        let keyframes = clip.keyframes;

        if (edge === 'start') {
          const minStart = Math.max(prevEnd, clip.start - available);
          const maxStart = Math.max(minStart, oldEnd - MIN_CLIP_DURATION);
          const newStart = clamp(wanted, minStart, maxStart);
          const delta = newStart - clip.start;
          start = newStart;
          duration = oldEnd - newStart;
          if (!clip.reverse) sourceIn = clip.sourceIn + delta * clip.speed;
          keyframes = shiftKeyframes(clip.keyframes, -delta);
        } else if (edge === 'end') {
          const minEnd = clip.start + MIN_CLIP_DURATION;
          const maxEnd = Math.max(minEnd, Math.min(nextStart, oldEnd + available));
          const newEnd = clamp(wanted, minEnd, maxEnd);
          duration = newEnd - clip.start;
          if (clip.reverse) sourceIn = clip.sourceIn + (clip.duration - duration) * clip.speed;
        } else {
          return null;
        }

        return {
          ...clip,
          start,
          duration,
          sourceIn: Math.max(0, sourceIn),
          keyframes,
          fadeIn: Math.min(clip.fadeIn, duration),
          fadeOut: Math.min(clip.fadeOut, duration)
        };
      }),

    // ----------------------------------------------------------
    // Split, delete, duplicate
    // ----------------------------------------------------------

    // Cuts one clip in two at a time on the timeline.
    // Returns the id of the new right-hand clip, or null.
    splitClip: (clipId, time, { select = true } = {}) => {
      const { clips, tracks, selectedClipIds } = get();
      const clip = clips.find((item) => item.id === clipId);
      if (!clip || isClipLocked(tracks, clip)) return null;

      const at = frame(time);
      if (at - clip.start < MIN_CLIP_DURATION - EPS) return null;
      if (clipEnd(clip) - at < MIN_CLIP_DURATION - EPS) return null;

      const leftDuration = at - clip.start;
      const rightDuration = clip.duration - leftDuration;
      const keyframes = splitKeyframes(clip.keyframes, leftDuration);

      // The source part each half uses depends on the play direction
      let leftSourceIn = clip.sourceIn;
      let rightSourceIn = clip.sourceIn + leftDuration * clip.speed;
      if (clip.reverse) {
        rightSourceIn = clip.sourceIn;
        leftSourceIn = clip.sourceIn + rightDuration * clip.speed;
      }

      const left = {
        ...clip,
        duration: leftDuration,
        sourceIn: leftSourceIn,
        fadeIn: Math.min(clip.fadeIn, leftDuration),
        fadeOut: 0,
        keyframes: keyframes.left
      };
      const right = copyClip(clip, {
        start: at,
        duration: rightDuration,
        sourceIn: rightSourceIn,
        fadeIn: 0,
        fadeOut: Math.min(clip.fadeOut, rightDuration),
        transitionIn: null,
        keyframes: keyframes.right
      });

      const next = [];
      for (const item of clips) {
        if (item.id === clip.id) {
          next.push(left, right);
        } else {
          next.push(item);
        }
      }

      set({
        clips: next,
        selectedClipIds: select ? [right.id] : selectedClipIds
      });
      touchProject();
      return right.id;
    },

    // The "Split" button: cuts the selected clips at the playhead.
    // With nothing selected, it cuts every unlocked clip under the playhead.
    splitAtPlayhead: () => {
      const { clips, tracks, selectedClipIds, playhead } = get();
      const selected = new Set(selectedClipIds);
      const candidates = clips.filter((clip) => {
        if (isClipLocked(tracks, clip)) return false;
        if (selected.size > 0 && !selected.has(clip.id)) return false;
        return playhead > clip.start + EPS && playhead < clipEnd(clip) - EPS;
      });

      let count = 0;
      const created = [];
      for (const clip of candidates) {
        const newId = get().splitClip(clip.id, playhead, { select: false });
        if (newId) {
          count += 1;
          created.push(newId);
        }
      }
      if (created.length > 0) set({ selectedClipIds: created });
      return count;
    },

    deleteClips: (clipIds) => {
      const { clips, tracks, selectedClipIds } = get();
      const wanted = new Set(Array.isArray(clipIds) ? clipIds : [clipIds]);
      const removable = new Set(
        clips.filter((clip) => wanted.has(clip.id) && !isClipLocked(tracks, clip)).map((c) => c.id)
      );
      if (removable.size === 0) return false;
      set({
        clips: clips.filter((clip) => !removable.has(clip.id)),
        selectedClipIds: selectedClipIds.filter((id) => !removable.has(id))
      });
      touchProject();
      return true;
    },

    // Deletes clips and closes the gap they leave on their tracks
    rippleDeleteClips: (clipIds) => {
      const { clips, tracks, selectedClipIds } = get();
      const wanted = new Set(Array.isArray(clipIds) ? clipIds : [clipIds]);
      const removed = clips
        .filter((clip) => wanted.has(clip.id) && !isClipLocked(tracks, clip))
        .sort((a, b) => b.start - a.start); // last clip first
      if (removed.length === 0) return false;

      const removedIds = new Set(removed.map((clip) => clip.id));
      let result = clips.filter((clip) => !removedIds.has(clip.id));
      for (const gone of removed) {
        result = result.map((clip) =>
          clip.trackId === gone.trackId && clip.start >= clipEnd(gone) - EPS
            ? { ...clip, start: Math.max(0, clip.start - gone.duration) }
            : clip
        );
      }

      set({
        clips: result,
        selectedClipIds: selectedClipIds.filter((id) => !removedIds.has(id))
      });
      touchProject();
      return true;
    },

    // Copies clips and places each copy right after its original
    duplicateClips: (clipIds) => {
      const { clips, tracks } = get();
      const wanted = new Set(Array.isArray(clipIds) ? clipIds : [clipIds]);
      let working = [...clips];
      const newIds = [];

      for (const original of clips.filter((clip) => wanted.has(clip.id))) {
        if (isClipLocked(tracks, original)) continue;
        const start = findFreeStart(working, original.trackId, clipEnd(original), original.duration);
        if (start === null) continue;
        const copy = copyClip(original, { start });
        working.push(copy);
        newIds.push(copy.id);
      }

      if (newIds.length === 0) return [];
      set({ clips: working, selectedClipIds: newIds });
      touchProject();
      return newIds;
    },

    // ----------------------------------------------------------
    // Speed and reverse
    // ----------------------------------------------------------

    // 0.1 = slow motion, 1 = normal, 2 = double speed
    setClipSpeed: (clipId, speed) =>
      changeClip(clipId, (clip) => {
        if (clip.type !== 'video' && clip.type !== 'audio') return null;
        const value = num(speed, NaN);
        if (!Number.isFinite(value)) return null;
        const newSpeed = clamp(value, MIN_SPEED, MAX_SPEED);

        // The part of the source that is used stays the same,
        // so the clip gets shorter or longer on the timeline.
        const sourceWindow = clip.duration * clip.speed;
        const { nextStart } = getNeighbours(get().clips, clip);
        let duration = sourceWindow / newSpeed;
        duration = Math.min(duration, nextStart - clip.start);
        duration = Math.max(MIN_CLIP_DURATION, duration);

        return {
          ...clip,
          speed: newSpeed,
          duration,
          keyframes: scaleKeyframes(clip.keyframes, duration / clip.duration),
          fadeIn: Math.min(clip.fadeIn, duration),
          fadeOut: Math.min(clip.fadeOut, duration)
        };
      }),

    setClipReverse: (clipId, reverse) =>
      changeClip(clipId, (clip) => {
        if (clip.type !== 'video' && clip.type !== 'audio') return null;
        return { ...clip, reverse: Boolean(reverse) };
      }),

    // ----------------------------------------------------------
    // Clip properties (volume, opacity, position, crop, colors...)
    // ----------------------------------------------------------
    updateClip: (clipId, changes = {}) =>
      changeClip(clipId, (clip) => {
        const next = { ...clip };

        if (typeof changes.name === 'string') next.name = changes.name.slice(0, 120);
        if (changes.volume !== undefined) next.volume = clamp(num(changes.volume, 1), 0, 4);
        if (changes.opacity !== undefined) next.opacity = clamp(num(changes.opacity, 1), 0, 1);
        if (typeof changes.muted === 'boolean') next.muted = changes.muted;
        if (changes.fadeIn !== undefined) {
          next.fadeIn = clamp(num(changes.fadeIn, 0), 0, clip.duration);
        }
        if (changes.fadeOut !== undefined) {
          next.fadeOut = clamp(num(changes.fadeOut, 0), 0, clip.duration);
        }

        // Groups of settings are merged, so { transform: { x: 10 } }
        // changes only x and keeps the rest.
        for (const key of ['transform', 'crop', 'adjust', 'chroma']) {
          if (changes[key] && typeof changes[key] === 'object') {
            next[key] = { ...clip[key], ...changes[key] };
          }
        }
        if (clip.type === 'text' && changes.text && typeof changes.text === 'object') {
          next.text = { ...clip.text, ...changes.text };
        }
        return next;
      }),

    // ----------------------------------------------------------
    // Keyframes (animation)
    // property examples: 'x', 'y', 'scale', 'rotation', 'opacity', 'volume'
    // time is in seconds from the start of the clip
    // ----------------------------------------------------------
    setKeyframe: (clipId, property, time, value, easing = 'linear') =>
      changeClip(clipId, (clip) => {
        if (!property || !Number.isFinite(Number(value))) return null;
        const fps = getFps();
        const at = clamp(Math.round(num(time, 0) * fps) / fps, 0, clip.duration);
        const list = [...(clip.keyframes[property] || [])];

        // A keyframe on the same frame is replaced
        const index = list.findIndex((item) => Math.abs(item.time - at) < 0.5 / fps);
        const keyframe = { time: at, value: Number(value), easing };
        if (index >= 0) list[index] = keyframe;
        else list.push(keyframe);
        list.sort((a, b) => a.time - b.time);

        return { ...clip, keyframes: { ...clip.keyframes, [property]: list } };
      }),

    removeKeyframe: (clipId, property, time) =>
      changeClip(clipId, (clip) => {
        const list = clip.keyframes[property];
        if (!list) return null;
        const fps = getFps();
        const remaining = list.filter((item) => Math.abs(item.time - time) >= 0.5 / fps);
        const keyframes = { ...clip.keyframes };
        if (remaining.length > 0) keyframes[property] = remaining;
        else delete keyframes[property];
        return { ...clip, keyframes };
      }),

    // Removes the animation of one property, or of all properties
    clearKeyframes: (clipId, property) =>
      changeClip(clipId, (clip) => {
        if (!property) return { ...clip, keyframes: {} };
        const keyframes = { ...clip.keyframes };
        delete keyframes[property];
        return { ...clip, keyframes };
      }),

    // ----------------------------------------------------------
    // Effects and transitions
    // effect: { type, name, params }
    // ----------------------------------------------------------
    addClipEffect: (clipId, effect) => {
      if (!effect || !effect.type) return null;
      const entry = normalizeEffect(effect);
      const done = changeClip(clipId, (clip) => ({ ...clip, effects: [...clip.effects, entry] }));
      return done ? entry.id : null;
    },

    updateClipEffect: (clipId, effectId, changes = {}) =>
      changeClip(clipId, (clip) => ({
        ...clip,
        effects: clip.effects.map((effect) => {
          if (effect.id !== effectId) return effect;
          return {
            ...effect,
            enabled: typeof changes.enabled === 'boolean' ? changes.enabled : effect.enabled,
            params: changes.params ? { ...effect.params, ...changes.params } : effect.params
          };
        })
      })),

    removeClipEffect: (clipId, effectId) =>
      changeClip(clipId, (clip) => ({
        ...clip,
        effects: clip.effects.filter((effect) => effect.id !== effectId)
      })),

    // The transition played at the start of a clip, blending from the
    // clip before it. Pass null to remove it.
    setClipTransition: (clipId, transition) =>
      changeClip(clipId, (clip) => {
        if (!transition || !transition.type) return { ...clip, transitionIn: null };
        return {
          ...clip,
          transitionIn: {
            type: String(transition.type),
            duration: clamp(num(transition.duration, 0.5), 0.1, clip.duration)
          }
        };
      }),

    // ----------------------------------------------------------
    // Playhead and playback
    // ----------------------------------------------------------
    setPlayhead: (time, { snap = false } = {}) => {
      const value = Math.max(0, num(time, 0));
      set({ playhead: snap ? frame(value) : value });
    },

    setPlaying: (playing) => set({ isPlaying: Boolean(playing) }),

    togglePlay: () => set((state) => ({ isPlaying: !state.isPlaying })),

    // ----------------------------------------------------------
    // Zoom
    // ----------------------------------------------------------
    setZoom: (pixelsPerSecond) =>
      set({ zoom: clamp(num(pixelsPerSecond, DEFAULT_ZOOM), MIN_ZOOM, MAX_ZOOM) }),

    zoomIn: () => set((state) => ({ zoom: clamp(state.zoom * 1.25, MIN_ZOOM, MAX_ZOOM) })),

    zoomOut: () => set((state) => ({ zoom: clamp(state.zoom / 1.25, MIN_ZOOM, MAX_ZOOM) })),

    // Zooms so the whole video fits in the visible timeline width
    zoomToFit: (viewportWidth) => {
      const duration = Math.max(1, get().getTimelineDuration());
      const usable = Math.max(100, num(viewportWidth, 800) - 40);
      set({ zoom: clamp(usable / duration, MIN_ZOOM, MAX_ZOOM) });
    },

    // ----------------------------------------------------------
    // Snapping: clips "stick" to the playhead and to other clips
    // ----------------------------------------------------------
    setSnapEnabled: (enabled) => set({ snapEnabled: Boolean(enabled) }),

    toggleSnap: () => set((state) => ({ snapEnabled: !state.snapEnabled })),

    // Returns { time, snapped }. If a snap point is within about
    // 8 pixels, the time jumps to it.
    snapTime: (time, ignoreClipIds = []) => {
      const { snapEnabled, clips, playhead, zoom } = get();
      if (!snapEnabled) return { time, snapped: false };

      const ignore = new Set(ignoreClipIds);
      const points = [0, playhead];
      for (const clip of clips) {
        if (ignore.has(clip.id)) continue;
        points.push(clip.start, clipEnd(clip));
      }

      const threshold = 8 / zoom;
      let best = null;
      let bestDistance = threshold;
      for (const point of points) {
        const distance = Math.abs(point - time);
        if (distance <= bestDistance) {
          best = point;
          bestDistance = distance;
        }
      }
      return best === null ? { time, snapped: false } : { time: best, snapped: true };
    },

    // ----------------------------------------------------------
    // Selection
    // ----------------------------------------------------------
    selectClip: (clipId, { additive = false } = {}) => {
      set((state) => {
        if (!clipId) return { selectedClipIds: [] };
        if (!additive) return { selectedClipIds: [clipId] };
        const already = state.selectedClipIds.includes(clipId);
        return {
          selectedClipIds: already
            ? state.selectedClipIds.filter((id) => id !== clipId)
            : [...state.selectedClipIds, clipId]
        };
      });
    },

    selectClips: (clipIds) => set({ selectedClipIds: Array.isArray(clipIds) ? clipIds : [] }),

    selectAllClips: () => set((state) => ({ selectedClipIds: state.clips.map((clip) => clip.id) })),

    clearSelection: () => set({ selectedClipIds: [] }),

    // ----------------------------------------------------------
    // Saving, opening and undo/redo support
    // ----------------------------------------------------------

    // The data written into the project file
    getSerializable: () => ({
      tracks: clone(get().tracks),
      clips: clone(get().clips)
    }),

    // Loads timeline data read from a project file.
    // Damaged clips are repaired or skipped. Returns true on success.
    loadTimeline: (data) => {
      const source = data && typeof data === 'object' ? data : {};

      let tracks = (Array.isArray(source.tracks) ? source.tracks : [])
        .filter((track) => track && TRACK_TYPES.includes(track.type))
        .map((track) => ({
          id: track.id || createId('track'),
          type: track.type,
          name: String(track.name || TRACK_NAMES[track.type]),
          muted: Boolean(track.muted),
          locked: Boolean(track.locked),
          hidden: Boolean(track.hidden),
          volume: clamp(num(track.volume, 1), 0, 4)
        }));
      if (tracks.length === 0) tracks = createEmptyTimeline().tracks;

      const trackIds = new Set(tracks.map((track) => track.id));
      const clips = (Array.isArray(source.clips) ? source.clips : [])
        .filter((clip) => clip && trackIds.has(clip.trackId) && CLIP_TO_TRACK[clip.type])
        .map((clip) => createClip(clip));

      set({
        tracks,
        clips,
        playhead: 0,
        isPlaying: false,
        selectedClipIds: []
      });
      return true;
    },

    // Starts a new empty timeline
    resetTimeline: () => {
      set({
        ...createEmptyTimeline(),
        playhead: 0,
        isPlaying: false,
        zoom: DEFAULT_ZOOM,
        selectedClipIds: []
      });
    },

    // Used by the undo/redo store (historyStore.js)
    getSnapshot: () => ({ tracks: get().tracks, clips: get().clips }),

    restoreSnapshot: (snapshot) => {
      if (!snapshot || !Array.isArray(snapshot.tracks) || !Array.isArray(snapshot.clips)) {
        return false;
      }
      const existing = new Set(snapshot.clips.map((clip) => clip.id));
      set((state) => ({
        tracks: snapshot.tracks,
        clips: snapshot.clips,
        selectedClipIds: state.selectedClipIds.filter((id) => existing.has(id))
      }));
      touchProject();
      return true;
    }
  };
});

// ------------------------------------------------------------
// Handy ready-made selectors (used by components)
//   const tracks = useTimelineStore(selectTracks);
// ------------------------------------------------------------
export const selectTracks = (state) => state.tracks;
export const selectClips = (state) => state.clips;
export const selectPlayhead = (state) => state.playhead;
export const selectZoom = (state) => state.zoom;
export const selectSelectedClipIds = (state) => state.selectedClipIds;
export const selectIsPlaying = (state) => state.isPlaying;
