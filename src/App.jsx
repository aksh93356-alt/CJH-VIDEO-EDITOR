// ============================================================
// CJH VIDEO EDITOR - Main screen (App shell)
// Draws the editor layout: top toolbar, left media library,
// center preview, right properties panel, bottom timeline and
// the status bar.
//
// New in this version:
//   - The left panel is now the real MediaLibrary component.
//   - Media can be dragged from the library onto a track.
//   - New project also clears the media library.
//
// Later files replace the simple parts (preview, properties,
// timeline, fixed panel sizes) with full components.
// ============================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  Undo2,
  Redo2,
  FilePlus2,
  Scissors,
  Trash2,
  Type,
  Plus,
  Volume2,
  VolumeX,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Film
} from 'lucide-react';

import MediaLibrary, { MEDIA_DRAG_TYPE } from './components/media/MediaLibrary';
import { useProjectStore, selectProjectName, selectIsDirty } from './store/projectStore';
import {
  useTimelineStore,
  selectTracks,
  selectClips,
  selectPlayhead,
  selectZoom,
  selectSelectedClipIds
} from './store/timelineStore';
import {
  useHistoryStore,
  startHistoryTracking,
  clearHistory,
  selectCanUndo,
  selectCanRedo
} from './store/historyStore';
import { buildRulerMarks, formatTimecode } from './utils/timeFormat';
import { DEFAULT_IMAGE_DURATION } from './utils/fileHelpers';

const TRACK_HEADER_ICON_SIZE = 14;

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
        <button className="btn btn-tool" onClick={handleAddText} title="Add text at playhead">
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
// Center: preview (the real player comes with PreviewPlayer.jsx)
// ------------------------------------------------------------
function PreviewPanel() {
  const playhead = useTimelineStore(selectPlayhead);
  const fps = useProjectStore((state) => state.project.settings.fps);
  const width = useProjectStore((state) => state.project.settings.width);
  const height = useProjectStore((state) => state.project.settings.height);
  const duration = useTimelineStore((state) =>
    state.clips.reduce((longest, clip) => Math.max(longest, clip.start + clip.duration), 0)
  );

  return (
    <section className="preview">
      <div className="preview-stage">
        <div
          className="preview-canvas"
          style={{ aspectRatio: `${width} / ${height}`, height: '100%', maxHeight: '100%' }}
        >
          <div className="preview-empty" style={{ height: '100%', justifyContent: 'center' }}>
            <Film size={28} />
            <span>
              {width} x {height} at {fps} fps
            </span>
          </div>
        </div>
      </div>
      <div className="preview-controls">
        <span className="timecode">{formatTimecode(playhead, fps)}</span>
        <span className="timecode timecode-total">/ {formatTimecode(duration, fps)}</span>
      </div>
    </section>
  );
}

// ------------------------------------------------------------
// Right panel: properties of the selected clip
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
// Bottom: timeline (tracks, clips, ruler and playhead)
// ------------------------------------------------------------
function TrackHeader({ track }) {
  const update = useTimelineStore.getState().updateTrack;
  const size = TRACK_HEADER_ICON_SIZE;

  return (
    <div className="track-header">
      <span className="track-header-name" title={track.name}>
        {track.name}
      </span>
      <div className="track-header-controls">
        {track.type !== 'text' && track.type !== 'sticker' && (
          <button
            className={`btn btn-icon btn-sm ${track.muted ? 'btn-active' : ''}`}
            onClick={() => update(track.id, { muted: !track.muted })}
            title={track.muted ? 'Unmute track' : 'Mute track'}
          >
            {track.muted ? <VolumeX size={size} /> : <Volume2 size={size} />}
          </button>
        )}
        <button
          className={`btn btn-icon btn-sm ${track.locked ? 'btn-active' : ''}`}
          onClick={() => update(track.id, { locked: !track.locked })}
          title={track.locked ? 'Unlock track' : 'Lock track'}
        >
          {track.locked ? <Lock size={size} /> : <Unlock size={size} />}
        </button>
        <button
          className={`btn btn-icon btn-sm ${track.hidden ? 'btn-active' : ''}`}
          onClick={() => update(track.id, { hidden: !track.hidden })}
          title={track.hidden ? 'Show track' : 'Hide track'}
        >
          {track.hidden ? <EyeOff size={size} /> : <Eye size={size} />}
        </button>
      </div>
    </div>
  );
}

function TimelinePanel() {
  const tracks = useTimelineStore(selectTracks);
  const clips = useTimelineStore(selectClips);
  const playhead = useTimelineStore(selectPlayhead);
  const zoom = useTimelineStore(selectZoom);
  const selectedIds = useTimelineStore(selectSelectedClipIds);

  // The track that a media file is being dragged over
  const [dropTrackId, setDropTrackId] = useState(null);

  const duration = useMemo(
    () => clips.reduce((longest, clip) => Math.max(longest, clip.start + clip.duration), 0),
    [clips]
  );

  // The timeline is always a little longer than the video
  const visibleSeconds = Math.max(30, duration + 10);
  const contentWidth = Math.ceil(visibleSeconds * zoom);
  const marks = useMemo(
    () => buildRulerMarks(0, visibleSeconds, zoom),
    [visibleSeconds, zoom]
  );

  const handleRulerClick = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const time = (event.clientX - rect.left) / zoom;
    useTimelineStore.getState().setPlayhead(time, { snap: true });
  };

  const handleClipClick = (event, clipId) => {
    event.stopPropagation();
    useTimelineStore.getState().selectClip(clipId, { additive: event.ctrlKey || event.shiftKey });
  };

  // ----------------------------------------------------------
  // Dropping media from the library onto a track
  // ----------------------------------------------------------
  const isMediaDrag = (event) =>
    Array.from(event.dataTransfer.types || []).includes(MEDIA_DRAG_TYPE);

  const handleTrackDragOver = (event, track) => {
    if (!isMediaDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (dropTrackId !== track.id) setDropTrackId(track.id);
  };

  const handleTrackDrop = (event, track) => {
    if (!isMediaDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropTrackId(null);

    let ids = [];
    try {
      const data = JSON.parse(event.dataTransfer.getData(MEDIA_DRAG_TYPE));
      ids = Array.isArray(data.ids) ? data.ids : [];
    } catch {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    let time = Math.max(0, (event.clientX - rect.left) / zoom);

    const library = useProjectStore.getState().project.media;
    const timeline = useTimelineStore.getState();

    for (const id of ids) {
      const item = library.find((entry) => entry.id === id);
      if (!item || item.missing) continue;

      const clipId = timeline.addMediaClip(item, { trackId: track.id, start: time });
      if (clipId) {
        // Several files dropped together are placed one after another
        time += item.type === 'image' ? DEFAULT_IMAGE_DURATION : item.duration || 0;
      }
    }
  };

  const store = useTimelineStore.getState();

  return (
    <section className="timeline">
      <div className="timeline-toolbar">
        <button className="btn btn-sm" onClick={() => store.addTrack('video')}>
          <Plus size={14} /> Video track
        </button>
        <button className="btn btn-sm" onClick={() => store.addTrack('audio')}>
          <Plus size={14} /> Audio track
        </button>
        <div className="toolbar-spacer" />
        <div className="timeline-zoom">
          <button
            className="btn btn-icon btn-sm"
            onClick={() => useTimelineStore.getState().zoomOut()}
            title="Zoom out"
          >
            -
          </button>
          <span className="mono">{Math.round(zoom)} px/s</span>
          <button
            className="btn btn-icon btn-sm"
            onClick={() => useTimelineStore.getState().zoomIn()}
            title="Zoom in"
          >
            +
          </button>
        </div>
      </div>

      <div className="timeline-body">
        <div className="timeline-headers">
          {tracks.map((track) => (
            <TrackHeader key={track.id} track={track} />
          ))}
        </div>

        <div className="timeline-scroll">
          <div className="timeline-content" style={{ width: contentWidth }}>
            <div className="timeline-ruler" onClick={handleRulerClick}>
              {marks.map((mark) => (
                <React.Fragment key={mark.time}>
                  <div
                    className={`ruler-mark ${mark.major ? 'ruler-mark-major' : ''}`}
                    style={{ left: mark.time * zoom }}
                  />
                  {mark.label && (
                    <div className="ruler-label" style={{ left: mark.time * zoom }}>
                      {mark.label}
                    </div>
                  )}
                </React.Fragment>
              ))}
            </div>

            {tracks.map((track) => (
              <div
                key={track.id}
                className={`track ${track.locked ? 'track-locked' : ''} ${
                  track.hidden ? 'track-hidden' : ''
                } ${dropTrackId === track.id ? 'track-drop-target' : ''}`}
                style={{ backgroundSize: `${zoom}px 100%` }}
                onClick={() => useTimelineStore.getState().clearSelection()}
                onDragOver={(event) => handleTrackDragOver(event, track)}
                onDragLeave={() => setDropTrackId((current) => (current === track.id ? null : current))}
                onDrop={(event) => handleTrackDrop(event, track)}
              >
                {clips
                  .filter((clip) => clip.trackId === track.id)
                  .map((clip) => (
                    <div
                      key={clip.id}
                      className={`clip clip-${clip.type} ${
                        selectedIds.includes(clip.id) ? 'clip-selected' : ''
                      }`}
                      style={{ left: clip.start * zoom, width: clip.duration * zoom }}
                      onClick={(event) => handleClipClick(event, clip.id)}
                    >
                      <span className="clip-label">{clip.name || clip.type}</span>
                    </div>
                  ))}
              </div>
            ))}

            <div className="playhead" style={{ left: playhead * zoom }}>
              <div className="playhead-head" />
            </div>
          </div>
        </div>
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

  return (
    <div className="app">
      <Toolbar />

      <div className="app-body" style={{ flexDirection: 'column' }}>
        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          <div style={{ width: 300, flex: '0 0 300px', borderRight: '1px solid var(--border-default)' }}>
            <MediaLibrary />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PreviewPanel />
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
          <TimelinePanel />
        </div>
      </div>

      <StatusBar />
    </div>
  );
}
