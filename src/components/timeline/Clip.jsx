// ============================================================
// CJH VIDEO EDITOR - Timeline clip
// One clip on a track. It handles:
//   - click to select (Ctrl or Shift + click adds to selection)
//   - drag the clip body to move it (also to another track of
//     the same kind, and several selected clips together)
//   - drag the left or right edge to trim it
//   - snapping to the playhead and to other clips
// It also draws the clip's thumbnail (video and images), sound
// waveform (audio), fade in/out, keyframe markers, a transition
// mark, and speed and reverse labels.
//
// Track.jsx (next file) places clips inside a track and gives the
// track the attribute data-track-id, which this file uses to find
// the track under the mouse while dragging.
// ============================================================

import React, { memo, useMemo, useRef, useState } from 'react';

import { useTimelineStore } from '../../store/timelineStore';
import { clamp } from '../../utils/timeFormat';
import { getPlayableUrl } from '../../utils/fileHelpers';

// The mouse must move this many pixels before a click becomes a drag
const DRAG_THRESHOLD = 3;
const MAX_WAVE_BARS = 300;

// ------------------------------------------------------------
// Waveform bars for the part of the audio file this clip uses
// ------------------------------------------------------------
function buildWaveBars(clip, media, widthPx) {
  if (clip.type !== 'audio' || !media) return null;
  const peaks = media.waveform;
  if (!Array.isArray(peaks) || peaks.length === 0 || !(media.duration > 0)) return null;

  const total = peaks.length;
  const sourceStart = clip.sourceIn;
  const sourceLength = clip.duration * clip.speed;

  const first = clamp(Math.floor((sourceStart / media.duration) * total), 0, total - 1);
  const last = clamp(Math.ceil(((sourceStart + sourceLength) / media.duration) * total), first + 1, total);
  const slice = peaks.slice(first, last);
  if (slice.length === 0) return null;

  const count = clamp(Math.round(widthPx / 3), 1, MAX_WAVE_BARS);
  const bars = [];
  for (let i = 0; i < count; i += 1) {
    const from = Math.floor((i * slice.length) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * slice.length) / count));
    let peak = 0;
    for (let j = from; j < to && j < slice.length; j += 1) {
      if (slice[j] > peak) peak = slice[j];
    }
    bars.push(peak);
  }
  return clip.reverse ? bars.reverse() : bars;
}

// ------------------------------------------------------------
// The clip
// Props:
//   clip    the clip data from timelineStore
//   media   the media library item it plays (or null)
//   zoom    pixels per second
//   selected  true when the clip is selected
//   onSnap  optional: called with a time (seconds) while the clip
//           snaps to something, and with null when it does not.
//           The timeline uses it to draw the yellow snap line.
// ------------------------------------------------------------
function Clip({ clip, media, zoom, selected, onSnap }) {
  const dragRef = useRef(null);
  const [preview, setPreview] = useState(null); // { x, y } offset while moving

  const width = Math.max(2, clip.duration * zoom);

  // ----------------------------------------------------------
  // Things drawn inside the clip
  // ----------------------------------------------------------
  const waveBars = useMemo(
    () => buildWaveBars(clip, media, width),
    [clip.type, clip.sourceIn, clip.duration, clip.speed, clip.reverse, media, width]
  );

  const thumbnailUrl =
    media && media.thumbnail && (clip.type === 'video' || clip.type === 'image')
      ? getPlayableUrl(media.thumbnail)
      : '';

  const keyframeTimes = useMemo(() => {
    const times = new Set();
    for (const list of Object.values(clip.keyframes || {})) {
      for (const item of list) times.add(item.time);
    }
    return [...times];
  }, [clip.keyframes]);

  // ----------------------------------------------------------
  // Starting a drag (body = move, edges = trim)
  // ----------------------------------------------------------
  const begin = (event, mode) => {
    if (event.button !== 0) return;
    event.stopPropagation();

    const timeline = useTimelineStore.getState();

    // Ctrl or Shift + click only changes the selection
    if (event.ctrlKey || event.shiftKey) {
      timeline.selectClip(clip.id, { additive: true });
      return;
    }

    let ids = timeline.selectedClipIds;
    if (!ids.includes(clip.id)) {
      timeline.selectClip(clip.id);
      ids = [clip.id];
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origStart: clip.start,
      origEnd: clip.start + clip.duration,
      duration: clip.duration,
      ids,
      moved: false,
      start: clip.start,
      trackId: clip.trackId
    };
  };

  // ----------------------------------------------------------
  // While dragging
  // ----------------------------------------------------------
  const handleMove = (event) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;

    const dxPx = event.clientX - drag.startX;
    const dyPx = event.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dxPx, dyPx) < DRAG_THRESHOLD) return;
      drag.moved = true;
    }

    const timeline = useTimelineStore.getState();
    const dx = dxPx / zoom;

    if (drag.mode === 'move') {
      const ignore = drag.ids;
      const raw = drag.origStart + dx;
      const head = timeline.snapTime(raw, ignore);
      const tail = timeline.snapTime(raw + drag.duration, ignore);

      let start = raw;
      let snapAt = null;
      if (head.snapped) {
        start = head.time;
        snapAt = head.time;
      } else if (tail.snapped) {
        start = tail.time - drag.duration;
        snapAt = tail.time;
      }
      drag.start = Math.max(0, start);

      // Which track is under the mouse?
      const under = document
        .elementsFromPoint(event.clientX, event.clientY)
        .find((element) => element.dataset && element.dataset.trackId);
      if (under) drag.trackId = under.dataset.trackId;

      setPreview({ x: (drag.start - drag.origStart) * zoom, y: dyPx });
      if (onSnap) onSnap(snapAt);
      return;
    }

    // Trimming: the edge follows the mouse (the store keeps it in
    // range). The change shows live in the timeline and the preview.
    const edge = drag.mode === 'trim-start' ? 'start' : 'end';
    const raw = (edge === 'start' ? drag.origStart : drag.origEnd) + dx;
    const snap = timeline.snapTime(raw, [clip.id]);
    timeline.trimClip(clip.id, edge, snap.time);
    if (onSnap) onSnap(snap.snapped ? snap.time : null);
  };

  // ----------------------------------------------------------
  // Letting go of the mouse
  // ----------------------------------------------------------
  const finish = (event, cancelled) => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;

    dragRef.current = null;
    setPreview(null);
    if (onSnap) onSnap(null);

    const timeline = useTimelineStore.getState();

    // A plain click on one clip of a group selects only that clip
    if (!drag.moved) {
      if (!cancelled && drag.ids.length > 1) timeline.selectClip(clip.id);
      return;
    }
    if (cancelled || drag.mode !== 'move') return;

    if (drag.ids.length > 1) {
      timeline.moveClips(drag.ids, drag.start - drag.origStart);
    } else {
      timeline.moveClip(clip.id, drag.start, drag.trackId);
    }
  };

  // ----------------------------------------------------------
  // Look of the clip
  // ----------------------------------------------------------
  const classes = ['clip', `clip-${clip.type}`];
  if (selected) classes.push('clip-selected');
  if (preview) classes.push('clip-dragging');

  const style = {
    left: clip.start * zoom,
    width
  };
  if (preview) {
    style.transform = `translate(${preview.x}px, ${preview.y}px)`;
    style.transition = 'none';
  }

  const labelParts = [];
  if (clip.reverse) labelParts.push('REV');
  if (clip.speed !== 1) labelParts.push(`${Math.round(clip.speed * 100) / 100}x`);
  labelParts.push(clip.name || clip.type);

  return (
    <div
      className={classes.join(' ')}
      style={style}
      data-clip-id={clip.id}
      title={clip.name || clip.type}
      onPointerDown={(event) => begin(event, 'move')}
      onPointerMove={handleMove}
      onPointerUp={(event) => finish(event, false)}
      onPointerCancel={(event) => finish(event, true)}
      onClick={(event) => event.stopPropagation()}
    >
      {thumbnailUrl && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            opacity: 0.55,
            pointerEvents: 'none',
            backgroundImage: `url("${thumbnailUrl}")`,
            backgroundRepeat: 'repeat-x',
            backgroundSize: 'auto 100%',
            backgroundPosition: 'left center'
          }}
        />
      )}

      {waveBars && (
        <svg
          className="clip-waveform"
          viewBox={`0 0 ${waveBars.length} 100`}
          preserveAspectRatio="none"
          width="100%"
          height="100%"
        >
          {waveBars.map((value, index) => {
            const height = Math.max(3, value * 90);
            return (
              <rect
                key={index}
                x={index + 0.1}
                y={50 - height / 2}
                width={0.8}
                height={height}
                fill="#ffffff"
              />
            );
          })}
        </svg>
      )}

      {clip.fadeIn > 0 && (
        <div className="clip-fade" style={{ left: 0, width: Math.min(width, clip.fadeIn * zoom) }} />
      )}
      {clip.fadeOut > 0 && (
        <div
          className="clip-fade"
          style={{
            right: 0,
            width: Math.min(width, clip.fadeOut * zoom),
            background: 'linear-gradient(to left, rgba(0, 0, 0, 0.5), transparent)'
          }}
        />
      )}

      {clip.transitionIn && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: Math.min(width, clip.transitionIn.duration * zoom),
            background: 'linear-gradient(135deg, rgba(255, 255, 255, 0.4) 50%, transparent 50%)',
            pointerEvents: 'none'
          }}
          title={`Transition: ${clip.transitionIn.type}`}
        />
      )}

      <span className="clip-label">{labelParts.join(' ')}</span>

      {keyframeTimes.map((time) => (
        <div key={time} className="clip-keyframe" style={{ left: time * zoom }} />
      ))}

      <div
        className="clip-handle clip-handle-left"
        title="Drag to trim the start"
        onPointerDown={(event) => begin(event, 'trim-start')}
      />
      <div
        className="clip-handle clip-handle-right"
        title="Drag to trim the end"
        onPointerDown={(event) => begin(event, 'trim-end')}
      />
    </div>
  );
}

export default memo(Clip);
