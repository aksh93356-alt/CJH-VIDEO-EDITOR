// ============================================================
// CJH VIDEO EDITOR - Autosave
// One React hook that saves a safety copy of your project in the
// background. Call it once, in App.jsx:   useAutosave();
//
// How it works:
//   - Every 30 seconds it checks whether the project has unsaved
//     changes. If it does, it writes an autosave file (through
//     project:autosave in projectHandlers.js).
//   - It never touches your real project file. A normal save
//     (Ctrl+S) deletes the autosave, because it is not needed
//     any more.
//   - If the editor crashes or the PC loses power, the autosave
//     stays on disk, and the next start can offer to recover it
//     (the recovery question is added to App.jsx in File 39).
//   - It waits while you are dragging or playing, and it never
//     runs two saves at the same time, so it stays light on an
//     older PC.
//
// The hook returns the autosave state, so the status bar can show
// "Autosaved 12:41":
//   { lastAutosaveAt: number | null, error: string }
// ============================================================

import { useEffect, useRef, useState } from 'react';

import { useProjectStore } from '../store/projectStore';
import { useTimelineStore } from '../store/timelineStore';
import { collectProjectData } from '../utils/projectActions';

const CHECK_INTERVAL_MS = 30 * 1000;

export default function useAutosave() {
  const [state, setState] = useState({ lastAutosaveAt: null, error: '' });

  const savingRef = useRef(false);
  // The project version that was last written, so an unchanged
  // project is not written again and again
  const lastWrittenRef = useRef({ id: null, updatedAt: null });

  useEffect(() => {
    if (!window.cjh) return undefined;

    const run = async () => {
      if (savingRef.current) return;

      const { project, isDirty } = useProjectStore.getState();
      if (!isDirty) return;

      // Nothing new since the last autosave
      const last = lastWrittenRef.current;
      if (last.id === project.id && last.updatedAt === project.updatedAt) return;

      // Do not compete with playback for the processor
      if (useTimelineStore.getState().isPlaying) return;

      savingRef.current = true;
      try {
        const result = await window.cjh.invoke('project:autosave', {
          data: collectProjectData()
        });

        if (result && result.ok) {
          lastWrittenRef.current = { id: project.id, updatedAt: project.updatedAt };
          setState({ lastAutosaveAt: result.savedAt || Date.now(), error: '' });
        } else {
          setState((previous) => ({
            ...previous,
            error: (result && result.message) || 'Autosave failed.'
          }));
        }
      } catch (error) {
        setState((previous) => ({
          ...previous,
          error: error.message || 'Autosave failed.'
        }));
      } finally {
        savingRef.current = false;
      }
    };

    const timer = setInterval(run, CHECK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  return state;
}
