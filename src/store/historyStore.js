// ============================================================
// CJH VIDEO EDITOR - History store (Undo and Redo)
// Watches the timeline. Every time the tracks or clips change,
// the previous state is saved, so Ctrl+Z can go back to it and
// Ctrl+Y can go forward again.
//
// Moving the playhead, zooming and selecting clips are NOT
// recorded, because they are not edits.
//
// How to use it (later files do this):
//   startHistoryTracking();            // once, when the app starts
//   useHistoryStore.getState().undo();
//   useHistoryStore.getState().redo();
//   clearHistory();                    // after opening or creating a project
// ============================================================

import { create } from 'zustand';
import { useTimelineStore } from './timelineStore';

// Most steps that can be undone. Older steps are forgotten.
export const MAX_HISTORY = 100;

// Changes that happen very close together count as ONE step.
// Example: dragging a slider fires many changes, but one Ctrl+Z
// should undo the whole drag.
const MERGE_WINDOW_MS = 350;

// ------------------------------------------------------------
// Internal state (not shown in the interface)
// ------------------------------------------------------------
let isRestoring = false; // true while undo or redo is applying a snapshot
let lastChangeAt = 0; // time of the last recorded change
let stopWatching = null; // function that stops listening to the timeline

// ------------------------------------------------------------
// The store
// past:   states we can go back to (the newest is last)
// future: states we can go forward to after an undo
// ------------------------------------------------------------
export const useHistoryStore = create((set, get) => ({
  past: [],
  future: [],

  // Saves a state so it can be undone. Called automatically.
  record: (snapshot) => {
    set((state) => {
      const past = [...state.past, snapshot];
      if (past.length > MAX_HISTORY) past.shift();
      return { past, future: [] }; // a new edit erases the redo list
    });
  },

  // Ctrl+Z. Returns true if something was undone.
  undo: () => {
    const { past, future } = get();
    if (past.length === 0) return false;

    const timeline = useTimelineStore.getState();
    const current = timeline.getSnapshot();
    const target = past[past.length - 1];

    isRestoring = true;
    const done = timeline.restoreSnapshot(target);
    isRestoring = false;
    if (!done) return false;

    lastChangeAt = 0;
    set({
      past: past.slice(0, -1),
      future: [...future, current]
    });
    return true;
  },

  // Ctrl+Y or Ctrl+Shift+Z. Returns true if something was redone.
  redo: () => {
    const { past, future } = get();
    if (future.length === 0) return false;

    const timeline = useTimelineStore.getState();
    const current = timeline.getSnapshot();
    const target = future[future.length - 1];

    isRestoring = true;
    const done = timeline.restoreSnapshot(target);
    isRestoring = false;
    if (!done) return false;

    lastChangeAt = 0;
    set({
      past: [...past, current],
      future: future.slice(0, -1)
    });
    return true;
  },

  // Forgets everything (used when a project is opened or created)
  clear: () => {
    lastChangeAt = 0;
    set({ past: [], future: [] });
  }
}));

// ------------------------------------------------------------
// Start watching the timeline. Safe to call more than once:
// it only starts one watcher. Returns a function that stops it.
// ------------------------------------------------------------
export function startHistoryTracking() {
  if (stopWatching) return stopWatching;

  const unsubscribe = useTimelineStore.subscribe((state, previous) => {
    if (isRestoring) return; // undo and redo must not record themselves

    // Only real edits matter: the list of tracks or the list of clips
    if (state.tracks === previous.tracks && state.clips === previous.clips) return;

    const now = Date.now();
    const history = useHistoryStore.getState();
    const mergeWithLast = history.past.length > 0 && now - lastChangeAt < MERGE_WINDOW_MS;
    lastChangeAt = now;

    if (mergeWithLast) {
      // Same step as the one before: the older saved state is already
      // the right place to go back to. Only the redo list must be erased.
      if (history.future.length > 0) useHistoryStore.setState({ future: [] });
      return;
    }

    history.record({ tracks: previous.tracks, clips: previous.clips });
  });

  stopWatching = () => {
    unsubscribe();
    stopWatching = null;
  };
  return stopWatching;
}

// Forgets all undo and redo steps
export function clearHistory() {
  useHistoryStore.getState().clear();
}

// Shortcuts for the keyboard handler and the toolbar buttons
export function undo() {
  return useHistoryStore.getState().undo();
}

export function redo() {
  return useHistoryStore.getState().redo();
}

// ------------------------------------------------------------
// Handy ready-made selectors (used by components)
//   const canUndo = useHistoryStore(selectCanUndo);
// ------------------------------------------------------------
export const selectCanUndo = (state) => state.past.length > 0;
export const selectCanRedo = (state) => state.future.length > 0;
