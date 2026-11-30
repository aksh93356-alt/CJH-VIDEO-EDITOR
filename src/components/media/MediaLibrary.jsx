// ============================================================
// CJH VIDEO EDITOR - Media library (left panel)
// Import videos, images and audio with the Import button or by
// dragging files in. Shows thumbnails, filters by type, adds
// clips to the timeline (double-click or button), removes
// media, and reconnects files that were moved or deleted.
//
// Media items can also be dragged onto the timeline. They carry
// their ids in the drag data "application/x-cjh-media"; the
// timeline component reads it in a later file.
// ============================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Film,
  Music,
  Image as ImageIcon,
  Trash2,
  Plus,
  Link2,
  AlertTriangle,
  X
} from 'lucide-react';

import { useProjectStore } from '../../store/projectStore';
import { useTimelineStore } from '../../store/timelineStore';
import { formatDuration } from '../../utils/timeFormat';
import {
  formatFileSize,
  formatResolution,
  getDroppedPaths,
  getPlayableUrl,
  isFileDrag
} from '../../utils/fileHelpers';

export const MEDIA_DRAG_TYPE = 'application/x-cjh-media';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'image', label: 'Images' }
];

const TYPE_ICONS = { video: Film, audio: Music, image: ImageIcon };

// ------------------------------------------------------------
// Small waveform shown on audio items
// ------------------------------------------------------------
function MiniWaveform({ peaks }) {
  const bars = useMemo(() => {
    if (!Array.isArray(peaks) || peaks.length === 0) return [];
    const count = 32;
    const step = peaks.length / count;
    const result = [];
    for (let i = 0; i < count; i += 1) {
      const value = peaks[Math.min(peaks.length - 1, Math.floor(i * step))] || 0;
      result.push(Math.max(0.08, value));
    }
    return result;
  }, [peaks]);

  if (bars.length === 0) return <Music size={22} />;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        width: '80%',
        height: '70%'
      }}
    >
      {bars.map((value, index) => (
        <div
          key={index}
          style={{
            flex: 1,
            height: `${value * 100}%`,
            borderRadius: 1,
            background: 'var(--track-audio)'
          }}
        />
      ))}
    </div>
  );
}

// ------------------------------------------------------------
// One item in the grid
// ------------------------------------------------------------
function MediaItem({ item, selected, onSelect, onOpen, onDragStart }) {
  const Icon = TYPE_ICONS[item.type] || Film;
  const thumbUrl = item.thumbnail ? getPlayableUrl(item.thumbnail) : '';
  const resolution = formatResolution(item.width, item.height);

  const tooltip = [
    item.name,
    resolution,
    item.type !== 'image' ? formatDuration(item.duration) : '',
    item.size ? formatFileSize(item.size) : '',
    item.missing ? 'FILE MISSING' : ''
  ]
    .filter(Boolean)
    .join('  |  ');

  return (
    <div
      className={`media-item ${selected ? 'media-item-selected' : ''}`}
      draggable={!item.missing}
      title={tooltip}
      onClick={(event) => onSelect(event, item.id)}
      onDoubleClick={() => onOpen(item)}
      onDragStart={(event) => onDragStart(event, item)}
    >
      <div className="media-thumb">
        {item.type === 'audio' ? (
          <MiniWaveform peaks={item.waveform} />
        ) : thumbUrl ? (
          <img src={thumbUrl} alt="" draggable={false} />
        ) : (
          <Icon size={22} />
        )}

        {item.missing && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'grid',
              placeItems: 'center',
              background: 'rgba(0, 0, 0, 0.65)',
              color: 'var(--warning)'
            }}
          >
            <AlertTriangle size={22} />
          </div>
        )}

        {item.type !== 'image' && item.duration > 0 && (
          <span className="media-duration">{formatDuration(item.duration)}</span>
        )}
      </div>
      <div className="media-name">{item.name}</div>
    </div>
  );
}

// ------------------------------------------------------------
// The panel
// ------------------------------------------------------------
export default function MediaLibrary() {
  const media = useProjectStore((state) => state.project.media);
  const selectedIds = useProjectStore((state) => state.selectedMediaIds);
  const filter = useProjectStore((state) => state.mediaFilter);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null); // { done, total, current }
  const [messages, setMessages] = useState([]); // problems to show the user
  const [ffmpegOk, setFfmpegOk] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);

  // ----------------------------------------------------------
  // Is FFmpeg installed? Without it nothing can be imported.
  // ----------------------------------------------------------
  useEffect(() => {
    if (!window.cjh) return;
    window.cjh
      .invoke('media:getStatus')
      .then((status) => setFfmpegOk(Boolean(status && status.available)))
      .catch(() => setFfmpegOk(false));
  }, []);

  // ----------------------------------------------------------
  // Import progress sent by the main process
  // ----------------------------------------------------------
  useEffect(() => {
    if (!window.cjh) return undefined;
    return window.cjh.on('media:importProgress', (data) => setProgress(data));
  }, []);

  // ----------------------------------------------------------
  // Look for moved or deleted files whenever the list of files
  // changes (for example after opening a project).
  // ----------------------------------------------------------
  const fileKey = media.map((item) => `${item.id}|${item.path}`).join('\n');

  useEffect(() => {
    if (!window.cjh || media.length === 0) return;
    let cancelled = false;

    window.cjh
      .invoke('media:checkFiles', {
        files: media.map((item) => ({ id: item.id, path: item.path }))
      })
      .then((result) => {
        if (cancelled || !result) return;
        const missing = new Set(result.missingIds || []);
        const changed = media.some((item) => item.missing !== missing.has(item.id));
        if (changed) useProjectStore.getState().setMediaMissing([...missing]);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
    // fileKey changes only when files are added, removed or relinked
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey]);

  // ----------------------------------------------------------
  // Adding the result of an import to the library
  // ----------------------------------------------------------
  const finishImport = useCallback((result) => {
    setProgress(null);
    if (!result) return;

    const problems = [];
    if (result.message) problems.push(result.message);
    for (const error of result.errors || []) {
      const name = String(error.path || '').split(/[\\/]/).pop();
      problems.push(`${name || 'File'}: ${error.message}`);
    }

    const items = result.items || [];
    if (items.length > 0) {
      const added = useProjectStore.getState().addMedia(items);
      const skipped = items.length - added.length;
      if (skipped > 0) {
        problems.push(
          skipped === 1
            ? 'One file was already in the library and was skipped.'
            : `${skipped} files were already in the library and were skipped.`
        );
      }
    }
    if (problems.length > 0) setMessages(problems.slice(0, 6));
  }, []);

  const handleImportClick = useCallback(async () => {
    if (!window.cjh || busy) return;
    setMessages([]);
    setBusy(true);
    try {
      const result = await window.cjh.invoke('media:openDialog');
      if (result && !result.canceled) finishImport(result);
    } catch (error) {
      setProgress(null);
      setMessages([error.message || 'Import failed.']);
    } finally {
      setBusy(false);
    }
  }, [busy, finishImport]);

  const importPaths = useCallback(
    async (paths) => {
      if (!window.cjh || busy || paths.length === 0) return;
      setMessages([]);
      setBusy(true);
      try {
        finishImport(await window.cjh.invoke('media:import', { paths }));
      } catch (error) {
        setProgress(null);
        setMessages([error.message || 'Import failed.']);
      } finally {
        setBusy(false);
      }
    },
    [busy, finishImport]
  );

  // ----------------------------------------------------------
  // Drag and drop of files from Windows Explorer
  // ----------------------------------------------------------
  const handleDragEnter = (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragOver(true);
  };

  const handleDragOver = (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event) => {
    if (!isFileDrag(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };

  const handleDrop = (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragOver(false);

    const paths = getDroppedPaths(event.dataTransfer);
    if (paths.length === 0) {
      setMessages(['No supported video, audio or image files were found in what you dropped.']);
      return;
    }
    importPaths(paths);
  };

  // ----------------------------------------------------------
  // Selection, drag to timeline, add to timeline
  // ----------------------------------------------------------
  const handleSelect = (event, id) => {
    event.stopPropagation();
    useProjectStore.getState().selectMedia(id, { additive: event.ctrlKey || event.shiftKey });
  };

  const handleItemDragStart = (event, item) => {
    const state = useProjectStore.getState();
    const ids = state.selectedMediaIds.includes(item.id) ? state.selectedMediaIds : [item.id];
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData(MEDIA_DRAG_TYPE, JSON.stringify({ ids }));
    event.dataTransfer.setData('text/plain', item.name);
  };

  const addToTimeline = useCallback((items) => {
    const timeline = useTimelineStore.getState();
    const blocked = [];
    for (const item of items) {
      if (item.missing) {
        blocked.push(item.name);
        continue;
      }
      timeline.addMediaClip(item);
    }
    if (blocked.length > 0) {
      setMessages([`Cannot add missing files: ${blocked.join(', ')}. Use "Relink" first.`]);
    }
  }, []);

  const selectedItems = media.filter((item) => selectedIds.includes(item.id));

  const handleAddSelected = () => addToTimeline(selectedItems);

  const handleRemoveSelected = () => {
    if (selectedItems.length === 0) return;
    const ids = selectedItems.map((item) => item.id);
    const timeline = useTimelineStore.getState();
    const usedBy = timeline.clips.filter((clip) => clip.mediaId && ids.includes(clip.mediaId));

    const text =
      usedBy.length > 0
        ? `Remove ${ids.length} file(s) from the library? ${usedBy.length} clip(s) on the timeline use them and will also be deleted. Your original files on disk are not touched.`
        : `Remove ${ids.length} file(s) from the library? Your original files on disk are not touched.`;
    if (!window.confirm(text)) return;

    if (usedBy.length > 0) timeline.deleteClips(usedBy.map((clip) => clip.id));
    useProjectStore.getState().removeMedia(ids);
  };

  const handleRelink = async () => {
    const target = selectedItems.find((item) => item.missing);
    if (!target || !window.cjh) return;
    try {
      const result = await window.cjh.invoke('media:pickReplacement');
      if (result && !result.canceled && result.path) {
        useProjectStore.getState().relinkMedia(target.id, result.path);
      }
    } catch (error) {
      setMessages([error.message || 'Could not relink the file.']);
    }
  };

  // ----------------------------------------------------------
  // What is shown
  // ----------------------------------------------------------
  const visible = filter === 'all' ? media : media.filter((item) => item.type === filter);
  const hasMissingSelected = selectedItems.some((item) => item.missing);
  const percent =
    progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <section
      className="panel"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={() => useProjectStore.getState().clearMediaSelection()}
    >
      <div className="tabs">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            className={`tab ${filter === item.id ? 'tab-active' : ''}`}
            onClick={(event) => {
              event.stopPropagation();
              useProjectStore.getState().setMediaFilter(item.id);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="media-actions" onClick={(event) => event.stopPropagation()}>
        <button
          className="btn btn-primary grow"
          onClick={handleImportClick}
          disabled={busy || !ffmpegOk}
        >
          <Upload size={15} />
          {busy ? 'Importing...' : 'Import'}
        </button>
      </div>

      {!ffmpegOk && (
        <div
          className="toast toast-warning"
          style={{ margin: 'var(--space-3)', animation: 'none', maxWidth: 'none' }}
        >
          FFmpeg was not found. Run <span className="mono">npm run download-ffmpeg</span> in the
          project folder, then restart the editor.
        </div>
      )}

      {busy && progress && (
        <div style={{ padding: 'var(--space-3)' }}>
          <div className="progress">
            <div className="progress-bar" style={{ width: `${percent}%` }} />
          </div>
          <div className="progress-label">
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: '70%'
              }}
            >
              {progress.current || 'Finishing...'}
            </span>
            <span>
              {progress.done} / {progress.total}
            </span>
          </div>
        </div>
      )}

      {messages.length > 0 && (
        <div
          className="toast toast-error"
          style={{ margin: 'var(--space-3)', animation: 'none', maxWidth: 'none' }}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <div className="grow column" style={{ gap: 4 }}>
              {messages.map((text, index) => (
                <div key={index}>{text}</div>
              ))}
            </div>
            <button
              className="btn btn-icon btn-sm"
              onClick={() => setMessages([])}
              title="Close"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      <div className="panel-body panel-body-flush">
        {media.length === 0 ? (
          <div className={`dropzone ${dragOver ? 'dropzone-active' : ''}`}>
            <Upload size={26} />
            <div className="empty-state-title">Drop files here</div>
            <div>or click Import to add videos, images and audio</div>
          </div>
        ) : visible.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-title">Nothing here</div>
            <div>No files of this type in your library.</div>
          </div>
        ) : (
          <div
            className="media-grid"
            style={dragOver ? { outline: '2px dashed var(--accent)', outlineOffset: -6 } : undefined}
          >
            {visible.map((item) => (
              <MediaItem
                key={item.id}
                item={item}
                selected={selectedIds.includes(item.id)}
                onSelect={handleSelect}
                onOpen={(entry) => addToTimeline([entry])}
                onDragStart={handleItemDragStart}
              />
            ))}
          </div>
        )}
      </div>

      {selectedItems.length > 0 && (
        <div
          className="media-actions"
          style={{ borderTop: '1px solid var(--border-subtle)', borderBottom: 'none' }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            className="btn btn-sm grow"
            onClick={handleAddSelected}
            disabled={hasMissingSelected && selectedItems.every((item) => item.missing)}
            title="Add the selected files to the timeline (or double-click a file)"
          >
            <Plus size={14} /> Add to timeline
          </button>
          {hasMissingSelected && (
            <button className="btn btn-sm" onClick={handleRelink} title="Locate the missing file">
              <Link2 size={14} /> Relink
            </button>
          )}
          <button className="btn btn-sm btn-icon" onClick={handleRemoveSelected} title="Remove from library">
            <Trash2 size={15} />
          </button>
        </div>
      )}
    </section>
  );
}
