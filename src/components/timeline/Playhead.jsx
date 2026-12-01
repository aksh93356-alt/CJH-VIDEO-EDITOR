// ============================================================
// CJH VIDEO EDITOR - Playhead
// The red line that shows the current time on the timeline.
// Drag its red head left or right to scrub through the video.
//
// It must be placed inside the scrolling timeline content (the
// element with the class "timeline-content"), because it measures
// the mouse position from the left edge of its parent. This is
// how it stays correct when the timeline is scrolled sideways.
// Timeline.jsx (a later file) does this.
// ============================================================

import React, { memo, useRef } from 'react';

import { useTimelineStore } from '../../store/timelineStore';

// ------------------------------------------------------------
// Props:
//   zoom   pixels per second
// ------------------------------------------------------------
function Playhead({ zoom }) {
  const playhead = useTimelineStore((state) => state.playhead);
  const rootRef = useRef(null);
  const draggingRef = useRef(false);

  // Turns the mouse position into a time on the timeline
  const timeFromPointer = (event) => {
    const parent = rootRef.current && rootRef.current.parentElement;
    if (!parent) return 0;
    const rect = parent.getBoundingClientRect();
    return Math.max(0, (event.clientX - rect.left) / zoom);
  };

  const handlePointerDown = (event) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();

    // Scrubbing and playing at the same time would fight each other
    useTimelineStore.getState().setPlaying(false);

    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    useTimelineStore.getState().setPlayhead(timeFromPointer(event), { snap: true });
  };

  const handlePointerMove = (event) => {
    if (!draggingRef.current) return;
    useTimelineStore.getState().setPlayhead(timeFromPointer(event), { snap: true });
  };

  const stopDragging = (event) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div ref={rootRef} className="playhead" style={{ left: playhead * zoom }}>
      <div
        className="playhead-head"
        title="Drag to scrub"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={stopDragging}
        onPointerCancel={stopDragging}
      />
    </div>
  );
}

export default memo(Playhead);
