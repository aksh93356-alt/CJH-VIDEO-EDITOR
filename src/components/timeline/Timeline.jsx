// ============================================================
// CJH VIDEO EDITOR - Timeline panel
// The whole bottom panel:
//   - toolbar: add tracks, snap on/off, zoom, fit to window
//   - track headers on the left (name, mute, lock, hide)
//   - time ruler (click or drag it to move the playhead)
//   - tracks with clips (Track.jsx and Clip.jsx)
//   - the red playhead (Playhead.jsx) and the yellow snap line
//
// Extras:
//   - Ctrl + mouse wheel zooms around the mouse position
//   - while the video plays, the timeline scrolls to follow it
//   - the headers on the left scroll up and down together with
//     the tracks
// ============================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Magnet, ZoomIn, ZoomOut } from 'lucide-react';

import Track, { TrackHeader } from './Track';
import Playhead from './Playhead';
import { useProjectStore } from '../../store/projectStore';
import { useTimelineStore, MIN_ZOOM, MAX_ZOOM } from '../../store/timelineStore';
import { buildRulerMarks } from '../../utils/timeFormat';

export default function Timeline() {
  const tracks = useTimelineStore((state) => state.tracks);
  const clips = useTimelineStore((state) => state.clips);
  const zoom = useTimelineStore((state) => state.zoom);
  const snapEnabled = useTimelineStore((state) => state.snapEnabled);
  const selectedIds = useTimelineStore((state) => state.selectedClipIds);
  const media = useProjectStore((state) => state.project.media);

  const scrollRef = useRef(null);
  const headersRef = useRef(null);
  const rulerDragRef = useRef(false);

  // Time (seconds) where a clip is snapping, or null
  const [snapAt, setSnapAt] = useState(null);

  // ----------------------------------------------------------
  // Data prepared for drawing
  // ----------------------------------------------------------
  const mediaById = useMemo(() => new Map(media.map((item) => [item.id, item])), [media]);

  const clipsByTrack = useMemo(() => {
    const groups = new Map();
    for (const track of tracks) groups.set(track.id, []);
    for (const clip of clips) {
      const list = groups.get(clip.trackId);
      if (list) list.push(clip);
    }
    return groups;
  }, [tracks, clips]);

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

  // ----------------------------------------------------------
  // Keep the track headers level with the tracks
  // ----------------------------------------------------------
  const handleScroll = (event) => {
    if (headersRef.current) headersRef.current.scrollTop = event.currentTarget.scrollTop;
  };

  // ----------------------------------------------------------
  // Ruler: click or drag to move the playhead
  // ----------------------------------------------------------
  const timeFromRuler = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(0, (event.clientX - rect.left) / zoom);
  };

  const handleRulerDown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    rulerDragRef.current = true;
    useTimelineStore.getState().setPlayhead(timeFromRuler(event), { snap: true });
  };

  const handleRulerMove = (event) => {
    if (!rulerDragRef.current) return;
    useTimelineStore.getState().setPlayhead(timeFromRuler(event), { snap: true });
  };

  const handleRulerUp = (event) => {
    rulerDragRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  // ----------------------------------------------------------
  // Ctrl + wheel zooms around the mouse. This listener must be
  // added by hand, because React wheel events cannot cancel the
  // normal scrolling.
  // ----------------------------------------------------------
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;

    const onWheel = (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();

      const store = useTimelineStore.getState();
      const rect = element.getBoundingClientRect();
      const offsetX = event.clientX - rect.left;
      const timeUnderMouse = (element.scrollLeft + offsetX) / store.zoom;

      store.setZoom(store.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15));

      requestAnimationFrame(() => {
        element.scrollLeft = Math.max(
          0,
          timeUnderMouse * useTimelineStore.getState().zoom - offsetX
        );
      });
    };

    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  // ----------------------------------------------------------
  // While playing, scroll sideways so the playhead stays visible
  // (this listens to the store directly, so the whole timeline
  // does not redraw on every frame)
  // ----------------------------------------------------------
  useEffect(() => {
    const unsubscribe = useTimelineStore.subscribe((state, previous) => {
      if (!state.isPlaying || state.playhead === previous.playhead) return;
      const element = scrollRef.current;
      if (!element) return;

      const x = state.playhead * state.zoom;
      const left = element.scrollLeft;
      const right = left + element.clientWidth;
      if (x > right - 40 || x < left) {
        element.scrollLeft = Math.max(0, x - 80);
      }
    });
    return unsubscribe;
  }, []);

  // ----------------------------------------------------------
  // Toolbar actions
  // ----------------------------------------------------------
  const handleFit = () => {
    const element = scrollRef.current;
    useTimelineStore.getState().zoomToFit(element ? element.clientWidth : 800);
    if (element) element.scrollLeft = 0;
  };

  const handleZoomSlider = (event) => {
    useTimelineStore.getState().setZoom(Math.exp(Number(event.target.value)));
  };

  const handleSnap = useCallback((time) => setSnapAt(time), []);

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

        <div className="toolbar-divider" />

        <button
          className={`btn btn-sm ${snapEnabled ? 'btn-active' : ''}`}
          onClick={() => useTimelineStore.getState().toggleSnap()}
          title="Snap clips to the playhead and to other clips"
        >
          <Magnet size={14} /> Snap
        </button>

        <div className="toolbar-spacer" />

        <div className="timeline-zoom">
          <button className="btn btn-sm" onClick={handleFit} title="Fit the whole video in the window">
            Fit
          </button>
          <button
            className="btn btn-icon btn-sm"
            onClick={() => useTimelineStore.getState().zoomOut()}
            title="Zoom out"
          >
            <ZoomOut size={15} />
          </button>
          <input
            className="slider"
            type="range"
            min={Math.log(MIN_ZOOM)}
            max={Math.log(MAX_ZOOM)}
            step="0.01"
            value={Math.log(zoom)}
            onChange={handleZoomSlider}
            style={{ flex: '0 0 110px' }}
            title="Zoom (or hold Ctrl and use the mouse wheel)"
          />
          <button
            className="btn btn-icon btn-sm"
            onClick={() => useTimelineStore.getState().zoomIn()}
            title="Zoom in"
          >
            <ZoomIn size={15} />
          </button>
        </div>
      </div>

      <div className="timeline-body">
        <div className="timeline-headers" ref={headersRef}>
          {tracks.map((track) => (
            <TrackHeader key={track.id} track={track} />
          ))}
          {/* Extra space so the headers can scroll as far as the tracks */}
          <div style={{ flex: '0 0 16px' }} />
        </div>

        <div className="timeline-scroll" ref={scrollRef} onScroll={handleScroll}>
          <div className="timeline-content" style={{ width: contentWidth, minWidth: '100%' }}>
            <div
              className="timeline-ruler"
              onPointerDown={handleRulerDown}
              onPointerMove={handleRulerMove}
              onPointerUp={handleRulerUp}
              onPointerCancel={handleRulerUp}
            >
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
              <Track
                key={track.id}
                track={track}
                clips={clipsByTrack.get(track.id) || []}
                mediaById={mediaById}
                zoom={zoom}
                selectedIds={selectedIds}
                onSnap={handleSnap}
              />
            ))}

            <div style={{ height: 16 }} />

            {snapAt !== null && <div className="snap-line" style={{ left: snapAt * zoom }} />}

            <Playhead zoom={zoom} />
          </div>
        </div>
      </div>
    </section>
  );
}
