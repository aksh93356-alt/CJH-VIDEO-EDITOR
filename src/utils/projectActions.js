// ============================================================
// CJH VIDEO EDITOR - Project actions (interface side)
// The functions behind the New, Open, Save and Save as buttons.
// They gather the project (projectStore) and the timeline
// (timelineStore) into one project file, send it to the main
// process (projectHandlers.js), and load a project back.
//
// Every action returns a result object, and never throws:
//   { ok: true, ... }                       it worked
//   { ok: true, canceled: true }            the user closed a dialog
//   { ok: false, message: '...' }           something went wrong
// The buttons show "message" to the user (File 39).
// ============================================================

import { useProjectStore } from '../store/projectStore';
import { useTimelineStore } from '../store/timelineStore';
import { clearHistory } from '../store/historyStore';

const NOT_AVAILABLE = {
  ok: false,
  message: 'Saving and opening projects only works inside the CJH VIDEO EDITOR app.'
};

// ------------------------------------------------------------
// Gathering and loading
// ------------------------------------------------------------

// Everything that makes up the project, in one object
export function collectProjectData() {
  const data = useProjectStore.getState().getSerializable();
  return {
    ...data,
    timeline: useTimelineStore.getState().getSerializable()
  };
}

// Puts a project (read from a file) into the editor.
// Returns true on success.
export function applyProjectData(data, filePath = null) {
  const loaded = useProjectStore.getState().loadProject(data, filePath);
  if (!loaded) return false;

  const timeline = useTimelineStore.getState();
  timeline.setPlaying(false);
  timeline.loadTimeline(data.timeline);

  // Undo steps of the previous project must not be reachable
  clearHistory();
  return true;
}

// ------------------------------------------------------------
// New project
// ------------------------------------------------------------

// Asks first when there are unsaved changes.
// Returns true when a new project was started.
export function startNewProject() {
  const project = useProjectStore.getState();
  if (project.isDirty && !window.confirm('Start a new project? Unsaved changes will be lost.')) {
    return false;
  }

  useTimelineStore.getState().setPlaying(false);
  project.newProject();
  useTimelineStore.getState().resetTimeline();
  clearHistory();

  // The old project no longer needs its autosave
  return true;
}

// ------------------------------------------------------------
// Save and Save as
// ------------------------------------------------------------
async function saveWith(channel) {
  if (!window.cjh) return NOT_AVAILABLE;

  const store = useProjectStore.getState();
  const data = collectProjectData();

  // Ignore changes made while the dialog is open: remember what was saved
  const savedUpdatedAt = store.project.updatedAt;

  try {
    const result = await window.cjh.invoke(channel, {
      data,
      filePath: store.project.filePath
    });

    if (!result || !result.ok) {
      return { ok: false, message: (result && result.message) || 'The project could not be saved.' };
    }
    if (result.canceled) return { ok: true, canceled: true };

    const after = useProjectStore.getState();
    after.markSaved(result.filePath);

    // The project name in the file is the name when saving
    // started. If the user changed something during the save,
    // the project stays marked as having unsaved changes.
    if (after.project.updatedAt !== savedUpdatedAt) after.setDirty();

    return { ok: true, canceled: false, filePath: result.filePath, name: result.name };
  } catch (error) {
    return { ok: false, message: error.message || 'The project could not be saved.' };
  }
}

export function saveProject() {
  return saveWith('project:save');
}

export function saveProjectAs() {
  return saveWith('project:saveAs');
}

// ------------------------------------------------------------
// Open
// ------------------------------------------------------------
function confirmDiscard() {
  const project = useProjectStore.getState();
  return !project.isDirty || window.confirm('Open another project? Unsaved changes will be lost.');
}

// Shows the Open dialog
export async function openProject() {
  if (!window.cjh) return NOT_AVAILABLE;
  if (!confirmDiscard()) return { ok: true, canceled: true };

  try {
    const result = await window.cjh.invoke('project:open');
    return finishOpen(result);
  } catch (error) {
    return { ok: false, message: error.message || 'The project could not be opened.' };
  }
}

// Opens a known file (the "recent projects" list)
export async function openProjectPath(filePath) {
  if (!window.cjh) return NOT_AVAILABLE;
  if (!confirmDiscard()) return { ok: true, canceled: true };

  try {
    const result = await window.cjh.invoke('project:openPath', { filePath });
    return finishOpen(result);
  } catch (error) {
    return { ok: false, message: error.message || 'The project could not be opened.' };
  }
}

function finishOpen(result) {
  if (!result || !result.ok) {
    return { ok: false, message: (result && result.message) || 'The project could not be opened.' };
  }
  if (result.canceled) return { ok: true, canceled: true };

  if (!applyProjectData(result.data, result.filePath)) {
    return { ok: false, message: 'The project data could not be loaded.' };
  }
  return { ok: true, canceled: false, filePath: result.filePath };
}

// ------------------------------------------------------------
// Recovery after a crash (used by the autosave file, next)
// ------------------------------------------------------------

// Autosaves that were left behind. Returns a list (maybe empty).
export async function findAutosaves() {
  if (!window.cjh) return [];
  try {
    const result = await window.cjh.invoke('project:listAutosaves');
    return result && result.ok ? result.items : [];
  } catch {
    return [];
  }
}

// Loads one autosave into the editor. The recovered project is
// marked as having unsaved changes, so the user saves it again.
export async function recoverAutosave(projectId) {
  if (!window.cjh) return NOT_AVAILABLE;

  try {
    const result = await window.cjh.invoke('project:readAutosave', { projectId });
    if (!result || !result.ok) {
      return { ok: false, message: (result && result.message) || 'The autosave could not be read.' };
    }

    const original = (result.data.project && result.data.project.filePath) || null;
    if (!applyProjectData(result.data, original)) {
      return { ok: false, message: 'The autosave could not be loaded.' };
    }
    useProjectStore.getState().setDirty();
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error.message || 'The autosave could not be recovered.' };
  }
}

// Throws an autosave away
export async function discardAutosave(projectId) {
  if (!window.cjh) return false;
  try {
    const result = await window.cjh.invoke('project:clearAutosave', { projectId });
    return Boolean(result && result.ok);
  } catch {
    return false;
  }
}
