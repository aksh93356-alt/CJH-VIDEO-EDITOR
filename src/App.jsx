// ============================================================
// CJH VIDEO EDITOR - Main screen (App shell)
// Draws the editor layout: top toolbar, left media library,
// center preview player, right properties panel, bottom
// timeline and the status bar.
//
// New in this version:
//   - Keyboard shortcuts are switched on (useShortcuts).
//     Space plays, S splits, Delete deletes, Ctrl+Z undoes...
//
// Later files replace the remaining simple parts (properties
// panel, fixed panel sizes) with full components.
// ============================================================

import React, { useEffect, useState } from 'react';
import { Undo2, Redo2, FilePlus2, Scissors, Trash2, Type } from 'lucide-react';

import MediaLibrary from './components/media/MediaLibrary';
import PreviewPlayer from './components/preview/PreviewPlayer';
import Timeline from './components/timeline/Timeline';
import useShortcuts from './hooks/useShortcuts';
import { useProjectStore, selectProjectName, selectIsDirty } from './store/projectStore';
import { useTimelineStore, selectClips, selectSelectedClipIds } from './store/timelineStore';
import {
  useHistoryStore,
  startHistoryTracking,
  clearHistory,
  selectCanUndo,
  selectCanRedo
} from './store/historyStore';
import { formatTimecode } from './utils/timeFormat';

// ------------------------------------------------------------
// Top toolbar
// ------------------------------------------------------------
function Toolbar() {
  const projectName = useProjectStore(selectProjectName);
  const isDirty = useProjectStore(selectIsDirty);
  const canUndo = useHistoryStore(selectCanUndo);
  const canRedo = useHistoryStore(selectCanRedo);
  const selectedIds = useTimelineStore(selectSelectedClipIds);

  const handleNew = () => {
    if (isDirty && !window.confirm('Start a new project? Unsaved changes will be lost.')) return;
    useTimelineStore.getState().setPlaying(false);
    useProjectStore.getState().newProject();
    useTimelineStore.getState().resetTimeline();
    clearHistory();
  };

  const handleSplit = () => useTimelineStore.getState().splitAtPlayhead();
  const handleDelete = () => useTimelineStore.getState().deleteClips(selectedIds);
  const handleAddText = () => useTimelineStore.getState().addTextClip();

  return (
    <header className="toolbar">
      <div className="toolbar-brand">
        <div className="toolbar-logo">C</div>
        <span>CJH VIDEO EDITOR</span>
      </div>

      <div className="toolbar-group">
        <button className="btn btn-tool" onClick={handleNew} title="New project">
          <FilePlus2 size={18} />
          <span>New</span>
        </button>
      </div>

      <div className="toolbar-divider" />

      <div className="toolbar-group">
        <button
          className="btn btn-tool"
          onClick={() => useHistoryStore.getState().undo()}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
        >
          <Undo2 size={18} />
          <span>Undo</span>
        </button>
        <button
          className="btn btn-tool"
          onClick={() => useHistoryStore.getState().redo()}
          disabled={!canRedo}
          title="Redo (Ctrl+Y)"
        >
          <Redo2 size={18} />
          <span>Redo</span>
        </button>
      </div>

      <div className="toolbar-divider" />

      <div className="toolbar-group">
        <button className="btn btn-tool" onClick={handleSplit} title="Split at playhead (S)">
          <Scissors size={18} />
          <span>Split</span>
        </button>
        <button
          className="btn btn-tool"
          onClick={handleDelete}
          disabled={selectedIds.length === 0}
          title="Delete selected clips (Delete)"
        >
          <Trash2 size={18} />
          <span>Delete</span>
        </button>
        <button className="btn btn-tool" onClick={handleAddText} title="Add text at playhead (T)">
          <Type size={18} />
          <span>Text</span>
        </button>
      </div>

      <div className="toolbar-spacer" />

      <div className="toolbar-project-name" title={projectName}>
        {projectName}
        {isDirty ? ' *' : ''}
      </div>
    </header>
  );
}

// ------------------------------------------------------------
// Right panel: properties of the selected clip
// (replaced by the full PropertiesPanel component in File 33)
// ------------------------------------------------------------
function PropertiesPanel() {
  const selectedIds = useTimelineStore(selectSelectedClipIds);
  const clips = useTimelineStore(selectClips);
  const fps = useProjectStore((state) => state.project.settings.fps);

  const clip = selectedIds.length === 1 ? clips.find((item) => item.id === selectedIds[0]) : null;

  return (
    <section className="panel">
      <div className="tabs">
        <button className="tab tab-active">Properties</button>
      </div>
      <div className="panel-body">
        {selectedIds.length === 0 && (
          <div className="empty-state">
            <div className="empty-state-title">Nothing selected</div>
            <div>Select a clip on the timeline to see its properties.</div>
          </div>
        )}

        {selectedIds.length > 1 && (
          <div className="empty-state">
            <div className="empty-state-title">{selectedIds.length} clips selected</div>
          </div>
        )}

        {clip && (
          <div className="section">
            <div className="section-title">{clip.name || 'Clip'}</div>
            <div className="field-row">
              <span className="field-label">Type</span>
              <span className="badge">{clip.type}</span>
            </div>
            <div className="field-row">
              <span className="field-label">Start</span>
              <span className="mono">{formatTimecode(clip.start, fps)}</span>
            </div>
            <div className="field-row">
              <span className="field-label">Duration</span>
              <span className="mono">{formatTimecode(clip.duration, fps)}</span>
            </div>
            <div className="field-row">
              <span className="field-label">Speed</span>
              <span className="mono">{clip.speed}x</span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------------------
// Bottom status bar
// ------------------------------------------------------------
function StatusBar() {
  const [info, setInfo] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);
  const clipCount = useTimelineStore((state) => state.clips.length);
  const mediaCount = useProjectStore((state) => state.project.media.length);

  useEffect(() => {
    if (window.cjh) {
      window.cjh.getInfo().then(setInfo).catch(() => {});
    }
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  return (
    <footer className="statusbar">
      <div className="statusbar-item">
        <span className={`status-dot ${online ? 'status-dot-online' : 'status-dot-offline'}`} />
        {online ? 'Online' : 'Offline mode'}
      </div>
      <div className="statusbar-item">{mediaCount} media files</div>
      <div className="statusbar-item">{clipCount} clips</div>
      <div className="statusbar-spacer" />
      <div className="statusbar-item">{info ? `Version ${info.version}` : 'Version --'}</div>
    </footer>
  );
}

// ------------------------------------------------------------
// The whole editor
// ------------------------------------------------------------
export default function App() {
  // Start recording undo/redo steps once, when the app opens
  useEffect(() => {
    const stop = startHistoryTracking();
    return stop;
  }, []);

  // Keyboard shortcuts for the whole editor
  useShortcuts();

  return (
    <div className="app">
      <Toolbar />

      <div className="app-body" style={{ flexDirection: 'column' }}>
        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          <div style={{ width: 300, flex: '0 0 300px', borderRight: '1px solid var(--border-default)' }}>
            <MediaLibrary />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PreviewPlayer />
          </div>
          <div style={{ width: 320, flex: '0 0 320px', borderLeft: '1px solid var(--border-default)' }}>
            <PropertiesPanel />
          </div>
        </div>

        <div
          style={{
            height: 300,
            flex: '0 0 300px',
            borderTop: '1px solid var(--border-default)'
          }}
        >
          <Timeline />
        </div>
      </div>

      <StatusBar />
    </div>
  );
}
