// ============================================================
// CJH VIDEO EDITOR - Timeline track
// One horizontal row of the timeline. It:
//   - draws the clips that belong to this track (Clip.jsx)
//   - carries the attribute data-track-id, which Clip.jsx uses
//     to find the track under the mouse while dragging
//   - accepts media dragged from the media library and places
//     it on the timeline where it is dropped
//   - clears the selection when an empty part is clicked
//
// Also exported from this file: TrackHeader, the box on the left
// of each track with its name and the mute, lock and hide buttons.
// ============================================================

import React, { memo, useMemo, useState } from 'react';
import { Volume2, VolumeX, Lock, Unlock, Eye, EyeOff } from 'lucide-react';

import Clip from './Clip';
import { MEDIA_DRAG_TYPE } from '../media/MediaLibrary';
import { useProjectStore } from '../../store/projectStore';
import { useTimelineStore, canPlaceOnTrack } from '../../store/timelineStore';
import { DEFAULT_IMAGE_DURATION } from '../../utils/fileHelpers';

const ICON_SIZE = 14;

// ------------------------------------------------------------
// Header (left column): name and buttons
// ------------------------------------------------------------
export const TrackHeader = memo(function TrackHeader({ track }) {
  const update = (changes) => useTimelineStore.getState().updateTrack(track.id, changes);
  const canMute = track.type === 'video' || track.type === 'audio';

  return (
    <div className="track-header">
      <span className="track-header-name" title={track.name}>
        {track.name}
      </span>
      <div className="track-header-controls">
        {canMute && (
          <button
            className={`btn btn-icon btn-sm ${track.muted ? 'btn-active' : ''}`}
            onClick={() => update({ muted: !track.muted })}
            title={track.muted ? 'Unmute track' : 'Mute track'}
          >
            {track.muted ? <VolumeX size={ICON_SIZE} /> : <Volume2 size={ICON_SIZE} />}
          </button>
        )}
        <button
          className={`btn btn-icon btn-sm ${track.locked ? 'btn-active' : ''}`}
          onClick={() => update({ locked: !track.locked })}
          title={track.locked ? 'Unlock track' : 'Lock track'}
        >
          {track.locked ? <Lock size={ICON_SIZE} /> : <Unlock size={ICON_SIZE} />}
        </button>
        <button
          className={`btn btn-icon btn-sm ${track.hidden ? 'btn-active' : ''}`}
          onClick={() => update({ hidden: !track.hidden })}
          title={track.hidden ? 'Show track' : 'Hide track'}
        >
          {track.hidden ? <EyeOff size={ICON_SIZE} /> : <Eye size={ICON_SIZE} />}
        </button>
      </div>
    </div>
  );
});

// ------------------------------------------------------------
// The track row
// Props:
//   track      the track data from timelineStore
//   clips      only the clips of this track
//   mediaById  Map of media library items (id -> item)
//   zoom       pixels per second
//   selectedIds  ids of the selected clips
//   onSnap     passed down to each clip (yellow snap line)
// ------------------------------------------------------------
function Track({ track, clips, mediaById, zoom, selectedIds, onSnap }) {
  const [dragOver, setDragOver] = useState(false);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const isMediaDrag = (event) =>
    Array.from((event.dataTransfer && event.dataTransfer.types) || []).includes(MEDIA_DRAG_TYPE);

  const handleDragOver = (event) => {
    if (!isMediaDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!dragOver) setDragOver(true);
  };

  const handleDragLeave = () => setDragOver(false);

  const handleDrop = (event) => {
    if (!isMediaDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);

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

      // A file of the wrong kind (video on an audio track) is
      // placed on a matching track by addMediaClip.
      const useThisTrack = canPlaceOnTrack(item.type, track.type);
      const clipId = timeline.addMediaClip(item, {
        trackId: useThisTrack ? track.id : undefined,
        start: useThisTrack ? time : undefined
      });

      // Several files dropped together go one after another
      if (clipId) {
        time += item.type === 'image' ? DEFAULT_IMAGE_DURATION : item.duration || 0;
      }
    }
  };

  const classes = ['track'];
  if (track.locked) classes.push('track-locked');
  if (track.hidden) classes.push('track-hidden');
  if (dragOver) classes.push('track-drop-target');

  return (
    <div
      className={classes.join(' ')}
      data-track-id={track.id}
      style={{ backgroundSize: `${zoom}px 100%` }}
      onClick={() => useTimelineStore.getState().clearSelection()}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {clips.map((clip) => (
        <Clip
          key={clip.id}
          clip={clip}
          media={clip.mediaId ? mediaById.get(clip.mediaId) || null : null}
          zoom={zoom}
          selected={selectedSet.has(clip.id)}
          onSnap={onSnap}
        />
      ))}
    </div>
  );
}

export default memo(Track);
