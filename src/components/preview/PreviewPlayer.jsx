// ============================================================
// CJH VIDEO EDITOR - Preview player (center panel)
// Plays the timeline: videos, images, audio, text and stickers
// at the playhead, in the right track order, with position,
// scale, rotation, opacity, crop, color adjustments, fades,
// speed, reverse, keyframes and text animations.
//
// New in this version:
//   - Effects (Black and white, Sepia, Blur...) are drawn on
//     video, image and sticker clips.
//   - Transitions are drawn at the start of video and image
//     clips (the new clip fades, wipes or slides in).
//
// Not shown in the preview (applied by FFmpeg at export time,
// built in the export phase): chroma key, the "temperature"
// color setting, and the effects Sharpen, Pixelate, Vignette
// and Film grain. In the preview a transition changes only the
// new clip; the exported video blends both clips.
//
// Position values (transform x and y) are a percent of the
// video width and height. 0 is the center.
// ============================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Film,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Volume2,
  VolumeX,
  Maximize
} from 'lucide-react';

import { useProjectStore } from '../../store/projectStore';
import { useTimelineStore } from '../../store/timelineStore';
import { clamp, formatTimecode } from '../../utils/timeFormat';
import { getPlayableUrl } from '../../utils/fileHelpers';
import { buildEffectsCssFilter, getTransitionPreviewStyle } from '../../engine/effectsCatalog';

// Text animations the preview understands (the properties
// panel uses this same list).
export const TEXT_ANIMATIONS = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'slide-up', label: 'Slide up' },
  { id: 'slide-down', label: 'Slide down' },
  { id: 'slide-left', label: 'Slide left' },
  { id: 'slide-right', label: 'Slide right' },
  { id: 'zoom', label: 'Zoom' },
  { id: 'typewriter', label: 'Typewriter' }
];

// Clips that start within this many seconds are loaded in advance,
// so there is no pause when the playhead reaches them.
const PRELOAD_SECONDS = 1.5;

// ------------------------------------------------------------
// Animation helpers
// ------------------------------------------------------------
function ease(name, p) {
  switch (name) {
    case 'ease-in':
      return p * p;
    case 'ease-out':
      return 1 - (1 - p) * (1 - p);
    case 'ease-in-out':
      return p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p);
    case 'hold':
      return 0;
    default:
      return p;
  }
}

// Value of an animated property at a time inside the clip
function keyframeValue(clip, property, local, fallback) {
  const list = clip.keyframes && clip.keyframes[property];
  if (!list || list.length === 0) return fallback;
  if (local <= list[0].time) return list[0].value;
  const last = list[list.length - 1];
  if (local >= last.time) return last.value;

  for (let i = 0; i < list.length - 1; i += 1) {
    const a = list[i];
    const b = list[i + 1];
    if (local >= a.time && local <= b.time) {
      const span = b.time - a.time;
      const p = span > 0 ? (local - a.time) / span : 1;
      return a.value + (b.value - a.value) * ease(a.easing, p);
    }
  }
  return fallback;
}

function fadeFactor(clip, local) {
  let factor = 1;
  if (clip.fadeIn > 0) factor = Math.min(factor, local / clip.fadeIn);
  if (clip.fadeOut > 0) factor = Math.min(factor, (clip.duration - local) / clip.fadeOut);
  return clamp(factor, 0, 1);
}

// Position in the source file for a moment on the timeline.
// A reversed clip plays its source window backwards.
function sourceTimeAt(clip, local) {
  const at = clamp(local, 0, clip.duration);
  const offset = clip.reverse ? (clip.duration - at) * clip.speed : at * clip.speed;
  return clip.sourceIn + offset;
}

function getVisual(clip, local) {
  const t = clip.transform;
  return {
    x: keyframeValue(clip, 'x', local, t.x),
    y: keyframeValue(clip, 'y', local, t.y),
    scale: keyframeValue(clip, 'scale', local, t.scale),
    rotation: keyframeValue(clip, 'rotation', local, t.rotation),
    opacity: clamp(keyframeValue(clip, 'opacity', local, clip.opacity) * fadeFactor(clip, local), 0, 1)
  };
}

function buildTransform(clip, visual, extra = '') {
  const sx = clip.transform.flipH ? -visual.scale : visual.scale;
  const sy = clip.transform.flipV ? -visual.scale : visual.scale;
  return `translate(${visual.x}%, ${visual.y}%) ${extra} rotate(${visual.rotation}deg) scale(${sx}, ${sy})`;
}

// Color settings of the clip, followed by its effects, as one CSS filter
function buildFilter(clip) {
  const adjust = clip.adjust;
  const parts = [];
  if (adjust.brightness) parts.push(`brightness(${Math.max(0, 1 + adjust.brightness / 100)})`);
  if (adjust.contrast) parts.push(`contrast(${Math.max(0, 1 + adjust.contrast / 100)})`);
  if (adjust.saturation) parts.push(`saturate(${Math.max(0, 1 + adjust.saturation / 100)})`);
  if (adjust.hue) parts.push(`hue-rotate(${adjust.hue}deg)`);
  if (adjust.blur) parts.push(`blur(${Math.max(0, adjust.blur)}px)`);

  const effects = buildEffectsCssFilter(clip.effects);
  if (effects) parts.push(effects);

  return parts.length > 0 ? parts.join(' ') : undefined;
}

function buildClipPath(crop) {
  const { left, top, right, bottom } = crop;
  if (!left && !top && !right && !bottom) return undefined;
  return `inset(${top}% ${right}% ${bottom}% ${left}%)`;
}

// Style of the incoming clip while its transition runs, or
// undefined when there is no transition (or it has finished)
function getClipTransitionStyle(clip, local) {
  const transition = clip.transitionIn;
  if (!transition || (clip.type !== 'video' && clip.type !== 'image')) return undefined;
  if (!(transition.duration > 0) || local >= transition.duration) return undefined;
  return getTransitionPreviewStyle(transition.type, local / transition.duration);
}

// What a text animation looks like right now
function getTextAnimation(clip, local) {
  const text = clip.text;
  const length = Math.max(0.05, Math.min(text.animationDuration || 0.5, clip.duration / 2));

  let mode = 'none';
  let p = 1;
  if (text.animationIn !== 'none' && local < length) {
    mode = text.animationIn;
    p = clamp(local / length, 0, 1);
  } else if (text.animationOut !== 'none' && clip.duration - local < length) {
    mode = text.animationOut;
    p = clamp((clip.duration - local) / length, 0, 1);
  }

  const smooth = 1 - (1 - p) * (1 - p);
  const result = { opacity: 1, extra: '', visibleFraction: 1 };

  if (mode === 'fade') result.opacity = p;
  else if (mode === 'slide-up') {
    result.opacity = p;
    result.extra = `translateY(${(1 - smooth) * 15}%)`;
  } else if (mode === 'slide-down') {
    result.opacity = p;
    result.extra = `translateY(${-(1 - smooth) * 15}%)`;
  } else if (mode === 'slide-left') {
    result.opacity = p;
    result.extra = `translateX(${(1 - smooth) * 15}%)`;
  } else if (mode === 'slide-right') {
    result.opacity = p;
    result.extra = `translateX(${-(1 - smooth) * 15}%)`;
  } else if (mode === 'zoom') {
    result.opacity = p;
    result.extra = `scale(${0.5 + 0.5 * smooth})`;
  } else if (mode === 'typewriter') {
    result.visibleFraction = p;
  }
  return result;
}

// ------------------------------------------------------------
// Wrapper that carries the transition style of a clip.
// It is always present around video and image clips, so the
// video element is never recreated when a transition starts
// or ends.
// ------------------------------------------------------------
function TransitionWrap({ zIndex, style, children }) {
  const s = style || {};
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex,
        opacity: s.opacity,
        transform: s.transform,
        clipPath: s.clipPath,
        pointerEvents: 'none'
      }}
    >
      {children}
    </div>
  );
}

// ------------------------------------------------------------
// A video or audio file on the timeline
// ------------------------------------------------------------
function MediaLayer({ clip, media, track, local, active, playing, masterVolume, masterMuted, fps }) {
  const ref = useRef(null);
  const url = useMemo(() => getPlayableUrl(media.path), [media.path]);
  const isVideo = clip.type === 'video';

  // Sound level: clip x track x fades x animation x master (browsers cap at 1)
  const volume = clamp(
    keyframeValue(clip, 'volume', local, clip.volume) *
      track.volume *
      fadeFactor(clip, local) *
      masterVolume,
    0,
    1
  );
  const muted = masterMuted || track.muted || clip.muted || !active || !media.hasAudio;

  // Keep the file in step with the playhead
  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const target = sourceTimeAt(clip, active ? local : 0);
    element.playbackRate = clamp(clip.speed, 0.0625, 16);
    element.volume = volume;
    element.muted = muted;

    const wantPlay = active && playing && !clip.reverse;
    if (wantPlay) {
      if (Math.abs(element.currentTime - target) > 0.35) element.currentTime = target;
      if (element.paused) element.play().catch(() => {});
    } else {
      if (!element.paused) element.pause();
      const tolerance = active && clip.reverse ? 1 / (fps * 2) : 0.02;
      if (Math.abs(element.currentTime - target) > tolerance) element.currentTime = target;
    }
  });

  // Stop playing when the clip leaves the screen
  useEffect(
    () => () => {
      if (ref.current) ref.current.pause();
    },
    []
  );

  if (!isVideo) {
    return <audio ref={ref} src={url} preload="auto" />;
  }

  const visual = getVisual(clip, local);
  const style = {
    position: 'absolute',
    inset: 0,
    opacity: visual.opacity,
    visibility: active ? 'visible' : 'hidden',
    transform: buildTransform(clip, visual),
    clipPath: buildClipPath(clip.crop),
    filter: buildFilter(clip),
    pointerEvents: 'none'
  };

  return (
    <div style={style}>
      <video
        ref={ref}
        src={url}
        preload="auto"
        playsInline
        disablePictureInPicture
        draggable={false}
        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
      />
    </div>
  );
}

// ------------------------------------------------------------
// An image, a sticker, or a text clip
// ------------------------------------------------------------
function VisualLayer({ clip, media, local }) {
  const visual = getVisual(clip, local);

  if (clip.type === 'text') {
    const text = clip.text;
    const animation = getTextAnimation(clip, local);
    const content = String(text.content || '');
    const shown =
      animation.visibleFraction < 1
        ? content.slice(0, Math.ceil(content.length * animation.visibleFraction))
        : content;

    return (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '4%',
          opacity: visual.opacity * animation.opacity,
          transform: buildTransform(clip, visual, animation.extra),
          pointerEvents: 'none'
        }}
      >
        <span
          style={{
            maxWidth: '100%',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            textAlign: text.align,
            fontFamily: `"${text.fontFamily}", "Segoe UI", sans-serif`,
            fontSize: text.fontSize,
            fontWeight: text.bold ? 700 : 400,
            fontStyle: text.italic ? 'italic' : 'normal',
            letterSpacing: text.letterSpacing,
            color: text.color,
            lineHeight: 1.2,
            WebkitTextStroke: text.strokeWidth > 0 ? `${text.strokeWidth}px ${text.strokeColor}` : undefined,
            paintOrder: 'stroke fill',
            background: text.backgroundColor || 'transparent',
            padding: text.backgroundColor ? '0.15em 0.4em' : 0,
            textShadow: text.shadow ? '0 2px 8px rgba(0, 0, 0, 0.7)' : 'none'
          }}
        >
          {shown}
        </span>
      </div>
    );
  }

  const source = clip.type === 'sticker' ? clip.sticker && clip.sticker.path : media && media.path;
  if (!source) return null;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        opacity: visual.opacity,
        transform: buildTransform(clip, visual),
        clipPath: buildClipPath(clip.crop),
        filter: buildFilter(clip),
        pointerEvents: 'none'
      }}
    >
      <img
        src={getPlayableUrl(source)}
        alt=""
        draggable={false}
        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
      />
    </div>
  );
}

// ------------------------------------------------------------
// The player
// ------------------------------------------------------------
export default function PreviewPlayer() {
  const tracks = useTimelineStore((state) => state.tracks);
  const clips = useTimelineStore((state) => state.clips);
  const playhead = useTimelineStore((state) => state.playhead);
  const isPlaying = useTimelineStore((state) => state.isPlaying);
  const settings = useProjectStore((state) => state.project.settings);
  const media = useProjectStore((state) => state.project.media);

  const [masterVolume, setMasterVolume] = useState(1);
  const [masterMuted, setMasterMuted] = useState(false);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const stageRef = useRef(null);

  const { width: projectWidth, height: projectHeight, fps } = settings;

  const duration = useMemo(
    () => clips.reduce((longest, clip) => Math.max(longest, clip.start + clip.duration), 0),
    [clips]
  );

  // At the very end, show the last frame instead of black
  const time =
    duration > 0 && playhead >= duration ? Math.max(0, duration - 1 / fps) : playhead;

  // ----------------------------------------------------------
  // Size of the picture: as large as fits, with the right shape
  // ----------------------------------------------------------
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return undefined;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0].contentRect;
      setBox({ width: rect.width, height: rect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const aspect = projectWidth / projectHeight;
  let canvasWidth = box.width;
  let canvasHeight = canvasWidth / aspect;
  if (canvasHeight > box.height) {
    canvasHeight = box.height;
    canvasWidth = canvasHeight * aspect;
  }
  canvasWidth = Math.max(0, Math.floor(canvasWidth));
  canvasHeight = Math.max(0, Math.floor(canvasHeight));
  const scale = canvasWidth / projectWidth;

  // ----------------------------------------------------------
  // Playback clock. Moves the playhead while playing, and stops
  // at the end of the last clip. Clicking the ruler while playing
  // jumps there and carries on.
  // ----------------------------------------------------------
  useEffect(() => {
    if (!isPlaying) return undefined;

    const timeline = useTimelineStore.getState();
    if (timeline.getTimelineDuration() <= 0) {
      timeline.setPlaying(false);
      return undefined;
    }

    let base = timeline.playhead;
    if (base >= timeline.getTimelineDuration() - 0.001) {
      base = 0;
      timeline.setPlayhead(0);
    }

    let startedAt = performance.now();
    let lastSet = base;
    let frameId = 0;

    const tick = (now) => {
      const state = useTimelineStore.getState();

      if (Math.abs(state.playhead - lastSet) > 0.001) {
        base = state.playhead; // the user moved the playhead
        startedAt = now;
      }

      const end = state.getTimelineDuration();
      const next = base + (now - startedAt) / 1000;
      if (next >= end) {
        state.setPlayhead(end);
        state.setPlaying(false);
        return;
      }

      lastSet = next;
      state.setPlayhead(next);
      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [isPlaying]);

  // ----------------------------------------------------------
  // What is on screen right now
  // ----------------------------------------------------------
  const mediaById = useMemo(() => new Map(media.map((item) => [item.id, item])), [media]);

  const layers = [];
  for (const clip of clips) {
    const trackIndex = tracks.findIndex((item) => item.id === clip.trackId);
    if (trackIndex < 0) continue;
    const track = tracks[trackIndex];
    if (track.hidden) continue;

    const end = clip.start + clip.duration;
    const active = time >= clip.start && time < end;
    const upcoming = !active && clip.start > time && clip.start - time <= PRELOAD_SECONDS;
    const zIndex = tracks.length - trackIndex; // top track draws over the others
    const local = active ? time - clip.start : 0;

    if (clip.type === 'audio') {
      if (!active && !upcoming) continue;
      const file = mediaById.get(clip.mediaId);
      if (!file || file.missing) continue;
      layers.push(
        <MediaLayer
          key={clip.id}
          clip={clip}
          media={file}
          track={track}
          local={local}
          active={active}
          playing={isPlaying}
          masterVolume={masterVolume}
          masterMuted={masterMuted}
          fps={fps}
        />
      );
    } else if (clip.type === 'video') {
      if (!active && !upcoming) continue;
      const file = mediaById.get(clip.mediaId);
      if (!file || file.missing) continue;
      layers.push(
        <TransitionWrap
          key={clip.id}
          zIndex={zIndex}
          style={active ? getClipTransitionStyle(clip, local) : undefined}
        >
          <MediaLayer
            clip={clip}
            media={file}
            track={track}
            local={local}
            active={active}
            playing={isPlaying}
            masterVolume={masterVolume}
            masterMuted={masterMuted}
            fps={fps}
          />
        </TransitionWrap>
      );
    } else if (active) {
      const file = clip.type === 'image' ? mediaById.get(clip.mediaId) : null;
      if (clip.type === 'image' && (!file || file.missing)) continue;
      layers.push(
        <TransitionWrap key={clip.id} zIndex={zIndex} style={getClipTransitionStyle(clip, local)}>
          <VisualLayer clip={clip} media={file} local={local} />
        </TransitionWrap>
      );
    }
  }

  // ----------------------------------------------------------
  // Buttons
  // ----------------------------------------------------------
  const handlePlayPause = () => {
    if (duration <= 0) return;
    useTimelineStore.getState().togglePlay();
  };

  const handleStart = () => {
    const state = useTimelineStore.getState();
    state.setPlayhead(0);
  };

  const handleEnd = () => {
    const state = useTimelineStore.getState();
    state.setPlaying(false);
    state.setPlayhead(state.getTimelineDuration());
  };

  const handleStep = (direction) => {
    const state = useTimelineStore.getState();
    state.setPlaying(false);
    const next = clamp(state.playhead + direction / fps, 0, state.getTimelineDuration());
    state.setPlayhead(next, { snap: true });
  };

  const handleFullscreen = () => {
    if (window.cjh) window.cjh.toggleFullscreen();
  };

  const isEmpty = clips.length === 0;

  return (
    <section className="preview">
      <div className="preview-stage" ref={stageRef} onClick={handlePlayPause}>
        <div
          className="preview-canvas"
          style={{
            width: canvasWidth,
            height: canvasHeight,
            background: settings.backgroundColor
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: projectWidth,
              height: projectHeight,
              transform: `scale(${scale})`,
              transformOrigin: '0 0',
              overflow: 'hidden'
            }}
          >
            {layers}
          </div>

          {isEmpty && (
            <div
              className="preview-empty"
              style={{ position: 'absolute', inset: 0, justifyContent: 'center' }}
            >
              <Film size={28} />
              <span>
                {projectWidth} x {projectHeight} at {fps} fps
              </span>
              <span>Import a video and add it to the timeline</span>
            </div>
          )}
        </div>
      </div>

      <div className="preview-controls">
        <div className="transport">
          <button className="btn btn-icon" onClick={handleStart} title="Go to start">
            <SkipBack size={16} />
          </button>
          <button className="btn btn-icon" onClick={() => handleStep(-1)} title="Back one frame">
            <ChevronLeft size={16} />
          </button>
          <button
            className="btn-play"
            onClick={handlePlayPause}
            disabled={duration <= 0}
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button className="btn btn-icon" onClick={() => handleStep(1)} title="Forward one frame">
            <ChevronRight size={16} />
          </button>
          <button className="btn btn-icon" onClick={handleEnd} title="Go to end">
            <SkipForward size={16} />
          </button>
        </div>

        <span className="timecode">{formatTimecode(playhead, fps)}</span>
        <span className="timecode timecode-total">/ {formatTimecode(duration, fps)}</span>

        <div className="toolbar-spacer" />

        <button
          className={`btn btn-icon ${masterMuted ? 'btn-active' : ''}`}
          onClick={() => setMasterMuted((value) => !value)}
          title={masterMuted ? 'Unmute preview' : 'Mute preview'}
        >
          {masterMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
        <input
          className="slider"
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={masterVolume}
          onChange={(event) => setMasterVolume(Number(event.target.value))}
          style={{ flex: '0 0 80px' }}
          title="Preview volume (does not change your video)"
        />
        <button className="btn btn-icon" onClick={handleFullscreen} title="Full screen">
          <Maximize size={16} />
        </button>
      </div>
    </section>
  );
}
