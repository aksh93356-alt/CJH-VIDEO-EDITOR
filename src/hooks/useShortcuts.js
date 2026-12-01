// ============================================================
// CJH VIDEO EDITOR - Keyboard shortcuts
// One React hook that listens to the keyboard for the whole
// editor. Call it once, in App.jsx:   useShortcuts();
//
// Shortcuts are ignored while you type in a text box, a number
// box or a dropdown, so typing a name never deletes a clip.
//
// SHORTCUTS (also exported as a list for a help dialog later)
// ============================================================

import { useEffect } from 'react';

import { useTimelineStore } from '../store/timelineStore';
import { useProjectStore } from '../store/projectStore';
import { undo, redo } from '../store/historyStore';
import { clamp } from '../utils/timeFormat';

// Shown in a help dialog in a later file
export const SHORTCUTS = [
  { keys: 'Space', action: 'Play or pause' },
  { keys: 'S', action: 'Split at the playhead' },
  { keys: 'Delete or Backspace', action: 'Delete selected clips' },
  { keys: 'Shift + Delete', action: 'Delete and close the gap (ripple delete)' },
  { keys: 'Ctrl + Z', action: 'Undo' },
  { keys: 'Ctrl + Y or Ctrl + Shift + Z', action: 'Redo' },
  { keys: 'Ctrl + D', action: 'Duplicate selected clips' },
  { keys: 'Ctrl + A', action: 'Select all clips' },
  { keys: 'Esc', action: 'Clear the selection' },
  { keys: 'Left or Right arrow', action: 'Move the playhead one frame' },
  { keys: 'Shift + Left or Right', action: 'Move the playhead one second' },
  { keys: 'Home or End', action: 'Go to the start or the end' },
  { keys: '+ or -', action: 'Zoom the timeline in or out' },
  { keys: 'N', action: 'Turn snapping on or off' },
  { keys: 'T', action: 'Add a text clip at the playhead' }
];

// True when the user is typing, so shortcuts must stay quiet
function isTypingTarget(target) {
  if (!target || !target.tagName) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  if (tag === 'input') {
    // Sliders and checkboxes do not take typed text
    const type = (target.type || 'text').toLowerCase();
    return !['range', 'checkbox', 'radio', 'button'].includes(type);
  }
  return false;
}

function stepPlayhead(seconds) {
  const timeline = useTimelineStore.getState();
  timeline.setPlaying(false);
  const end = timeline.getTimelineDuration();
  timeline.setPlayhead(clamp(timeline.playhead + seconds, 0, end), { snap: true });
}

export default function useShortcuts() {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (isTypingTarget(event.target)) return;

      const timeline = useTimelineStore.getState();
      const key = event.key.toLowerCase();
      const ctrl = event.ctrlKey || event.metaKey;
      const fps = useProjectStore.getState().project.settings.fps || 30;

      // ---------- Ctrl shortcuts ----------
      if (ctrl) {
        if (key === 'z' && !event.shiftKey) {
          event.preventDefault();
          undo();
        } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
          event.preventDefault();
          redo();
        } else if (key === 'd' && !event.repeat) {
          event.preventDefault();
          if (timeline.selectedClipIds.length > 0) {
            timeline.duplicateClips(timeline.selectedClipIds);
          }
        } else if (key === 'a' && !event.repeat) {
          event.preventDefault();
          timeline.selectAllClips();
        } else if (key === '=' || key === '+') {
          event.preventDefault();
          timeline.zoomIn();
        } else if (key === '-') {
          event.preventDefault();
          timeline.zoomOut();
        }
        return;
      }

      if (event.altKey) return;

      // ---------- Playback ----------
      if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat && timeline.getTimelineDuration() > 0) timeline.togglePlay();
        return;
      }

      switch (key) {
        case 's':
          if (event.repeat) return;
          event.preventDefault();
          timeline.splitAtPlayhead();
          break;

        case 'delete':
        case 'backspace':
          if (event.repeat) return;
          event.preventDefault();
          if (timeline.selectedClipIds.length > 0) {
            if (event.shiftKey) timeline.rippleDeleteClips(timeline.selectedClipIds);
            else timeline.deleteClips(timeline.selectedClipIds);
          }
          break;

        case 'escape':
          timeline.clearSelection();
          break;

        case 'arrowleft':
          event.preventDefault();
          stepPlayhead(event.shiftKey ? -1 : -1 / fps);
          break;

        case 'arrowright':
          event.preventDefault();
          stepPlayhead(event.shiftKey ? 1 : 1 / fps);
          break;

        case 'home':
          event.preventDefault();
          timeline.setPlaying(false);
          timeline.setPlayhead(0);
          break;

        case 'end':
          event.preventDefault();
          timeline.setPlaying(false);
          timeline.setPlayhead(timeline.getTimelineDuration());
          break;

        case '+':
        case '=':
          timeline.zoomIn();
          break;

        case '-':
          timeline.zoomOut();
          break;

        case 'n':
          if (event.repeat) return;
          timeline.toggleSnap();
          break;

        case 't':
          if (event.repeat) return;
          event.preventDefault();
          timeline.addTextClip();
          break;

        default:
          break;
      }
    };

    // A focused button would also "click" when Space is released.
    // This stops that, so Space only plays and pauses.
    const handleKeyUp = (event) => {
      if (event.code === 'Space' && !isTypingTarget(event.target)) {
        event.preventDefault();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);
}
