// ============================================================
// CJH VIDEO EDITOR - Main screen (App shell)
// Draws the editor layout: top toolbar, left media library,
// center preview player, right properties panel, bottom
// timeline and the status bar.
//
// New in this version:
//   - The right panel is now the real PropertiesPanel component
//     (speed, reverse, volume, fades, position, scale, rotation,
//     opacity, crop, color correction, chroma key, text).
//   - The old small built-in panel was removed from this file.
//
// Later files replace the fixed panel sizes with resizable
// panels and add the effects panel.
// ============================================================

import React, { useEffect, useState } from 'react';
import { Undo2, Redo2, FilePlus2, Scissors, Trash2, Type } from 'lucide-react';

import MediaLibrary from './components/media/MediaLibrary';
import PreviewPlayer from './components/preview/PreviewPlayer';
import Timeline from './components/timeline/Timeline';
import PropertiesPanel from './components/properties/PropertiesPanel';
import useShortcuts from './hooks/useShortcuts';
import { useProjectStore, selectProjectName, selectIsDirty } from './store/projectStore';
import { useTimelineStore, selectSelectedClipIds } from './store/timelineStore';
import {
  useHistoryStore,
  startHistoryTracking,
  clearHistory,
  selectCanUndo,
  selectCanRedo
} from './store/historyStore';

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
          <div style={{ width: 340, flex: '0 0 340px', borderLeft: '1px solid var(--border-default)' }}>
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
