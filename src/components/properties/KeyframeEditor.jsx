// ============================================================
// CJH VIDEO EDITOR - Keyframe editor (animation panel)
// Select ONE clip on the timeline, then:
//   1. Choose what to animate (position, scale, rotation,
//      opacity or volume).
//   2. Move the playhead to a moment inside the clip.
//   3. Click "Add keyframe". It stores the value at that moment.
//   4. Move the playhead to another moment and change the value
//      in the list (or add another keyframe).
// Between two keyframes the value changes smoothly. The easing
// of a keyframe decides HOW it changes until the next keyframe.
//
// While a property has keyframes, they override the normal value
// in the Edit panel. "Remove animation" deletes them.
//
// Keyframe times are seconds from the start of the clip (this is
// how timelineStore.js stores them). Every change goes through
// timelineStore.js, so Undo and Redo work. The preview player
// already draws x, y, scale, rotation, opacity and volume
// keyframes.
// ============================================================

import React, { useState } from 'react';
import { Diamond, Trash2, Lock } from 'lucide-react';

import { useTimelineStore } from '../../store/timelineStore';
import { clamp, formatDuration } from '../../utils/timeFormat';

// What can be animated.
//   factor: how the stored number relates to what is shown
//           (scale 1 is shown as 100 %)
//   types:  which kinds of clip can animate it
const PROPERTIES = [
  { key: 'x', label: 'Position X %', factor: 1, min: -200, max: 200, decimals: 1, types: ['video', 'image', 'text', 'sticker'] },
  { key: 'y', label: 'Position Y %', factor: 1, min: -200, max: 200, decimals: 1, types: ['video', 'image', 'text', 'sticker'] },
  { key: 'scale', label: 'Scale %', factor: 100, min: 5, max: 400, decimals: 0, types: ['video', 'image', 'text', 'sticker'] },
  { key: 'rotation', label: 'Rotation', factor: 1, min: -360, max: 360, decimals: 0, types: ['video', 'image', 'text', 'sticker'] },
  { key: 'opacity', label: 'Opacity %', factor: 100, min: 0, max: 100, decimals: 0, types: ['video', 'image', 'text', 'sticker'] },
  { key: 'volume', label: 'Volume %', factor: 100, min: 0, max: 100, decimals: 0, types: ['video', 'audio'] }
];

// Same names the preview player understands
const EASINGS = [
  { id: 'linear', label: 'Linear' },
  { id: 'ease-in', label: 'Ease in' },
  { id: 'ease-out', label: 'Ease out' },
  { id: 'ease-in-out', label: 'Ease in and out' },
  { id: 'hold', label: 'Hold (jump)' }
];

function applyEasing(name, p) {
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

// The normal (not animated) value of a property
function baseValue(clip, key) {
  if (key === 'opacity') return clip.opacity;
  if (key === 'volume') return clip.volume;
  return clip.transform[key];
}

// The value at a moment inside the clip (keyframes or normal value)
function valueAt(clip, key, local) {
  const list = clip.keyframes && clip.keyframes[key];
  if (!list || list.length === 0) return baseValue(clip, key);
  if (local <= list[0].time) return list[0].value;
  const last = list[list.length - 1];
  if (local >= last.time) return last.value;
  for (let i = 0; i < list.length - 1; i += 1) {
    const a = list[i];
    const b = list[i + 1];
    if (local >= a.time && local <= b.time) {
      const span = b.time - a.time;
      const p = span > 0 ? (local - a.time) / span : 1;
      return a.value + (b.value - a.value) * applyEasing(a.easing, p);
    }
  }
  return baseValue(clip, key);
}

// A number box. The value is applied on Enter or when you click away.
function NumberBox({ value, min, max, decimals, onCommit }) {
  const [draft, setDraft] = useState(null);
  const text = (n) => String(Number(Number(n).toFixed(decimals)));

  const commit = () => {
    if (draft === null) return;
    const number = Number(draft.replace(',', '.'));
    setDraft(null);
    if (draft.trim() !== '' && Number.isFinite(number)) onCommit(clamp(number, min, max));
  };

  return (
    <input
      className="input input-number"
      type="text"
      inputMode="decimal"
      value={draft !== null ? draft : text(value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          setDraft(null);
          event.currentTarget.blur();
        }
      }}
    />
  );
}

// ------------------------------------------------------------
// The editor for one clip
// ------------------------------------------------------------
function ClipKeyframes({ clip }) {
  const playhead = useTimelineStore((state) => state.playhead);
  const locked = useTimelineStore((state) => {
    const track = state.tracks.find((item) => item.id === clip.trackId);
    return !track || track.locked;
  });

  const available = PROPERTIES.filter((item) => item.types.includes(clip.type));
  const [propertyKey, setPropertyKey] = useState(available[0] ? available[0].key : 'x');
  const property = available.find((item) => item.key === propertyKey) || available[0];

  const store = () => useTimelineStore.getState();

  if (!property) {
    return (
      <div className="empty-state">
        <div className="empty-state-title">Nothing to animate</div>
        <div>This clip has no properties that can be animated.</div>
      </div>
    );
  }

  const list = (clip.keyframes && clip.keyframes[property.key]) || [];
  const local = playhead - clip.start;
  const inside = local >= 0 && local <= clip.duration;
  const toShown = (value) => value * property.factor;
  const toStored = (value) => value / property.factor;

  const addKeyframe = () => {
    if (!inside) return;
    const value = valueAt(clip, property.key, local);
    store().setKeyframe(clip.id, property.key, local, value, 'linear');
  };

  const changeValue = (keyframe, shown) => {
    store().setKeyframe(clip.id, property.key, keyframe.time, toStored(shown), keyframe.easing);
  };

  const changeEasing = (keyframe, easing) => {
    store().setKeyframe(clip.id, property.key, keyframe.time, keyframe.value, easing);
  };

  const goTo = (time) => store().setPlayhead(clip.start + time, { snap: true });

  const handleBarClick = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    goTo(fraction * clip.duration);
  };

  const currentShown = toShown(valueAt(clip, property.key, clamp(local, 0, clip.duration)));
  const animatedKeys = available.filter((item) => clip.keyframes && clip.keyframes[item.key]);

  return (
    <>
      {locked && (
        <div
          className="toast toast-warning row"
          style={{ animation: 'none', maxWidth: 'none', marginBottom: 'var(--space-3)' }}
        >
          <Lock size={14} />
          <span>This track is locked. Unlock it to change keyframes.</span>
        </div>
      )}

      <div style={locked ? { opacity: 0.55, pointerEvents: 'none' } : undefined}>
        <div className="section">
          <div className="section-title">
            <span>Animate</span>
            {animatedKeys.length > 0 && (
              <button
                className="btn btn-sm"
                onClick={() => store().clearKeyframes(clip.id)}
                title="Remove every keyframe of this clip"
              >
                Remove all
              </button>
            )}
          </div>

          <div className="field-row">
            <span className="field-label">Property</span>
            <select
              className="select"
              value={property.key}
              onChange={(event) => setPropertyKey(event.target.value)}
            >
              {available.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                  {clip.keyframes && clip.keyframes[item.key] ? '  (animated)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="field-row">
            <span className="field-label">Now</span>
            <span className="mono">
              {inside ? `${Number(currentShown.toFixed(property.decimals))}` : '--'}
            </span>
            <div className="grow" />
            <button
              className="btn btn-primary btn-sm"
              onClick={addKeyframe}
              disabled={!inside}
              title={
                inside
                  ? 'Store the current value at the playhead'
                  : 'Move the playhead inside this clip first'
              }
            >
              <Diamond size={13} /> Add keyframe
            </button>
          </div>

          {!inside && (
            <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)', marginBottom: 8 }}>
              The playhead is outside this clip. Click the ruler or the bar below.
            </div>
          )}

          <div
            className="keyframe-bar"
            onClick={handleBarClick}
            title="Click to move the playhead inside the clip"
            style={{ cursor: 'pointer' }}
          >
            {inside && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${(local / clip.duration) * 100}%`,
                  width: 2,
                  marginLeft: -1,
                  background: 'var(--playhead)',
                  pointerEvents: 'none'
                }}
              />
            )}
            {list.map((keyframe) => (
              <div
                key={keyframe.time}
                className={`keyframe-diamond ${
                  Math.abs(keyframe.time - local) < 0.02 ? 'keyframe-diamond-selected' : ''
                }`}
                style={{ left: `${(keyframe.time / clip.duration) * 100}%` }}
                title={`${formatDuration(keyframe.time, 2)} (click to go there)`}
                onClick={(event) => {
                  event.stopPropagation();
                  goTo(keyframe.time);
                }}
              />
            ))}
          </div>
          <div
            className="row"
            style={{ justifyContent: 'space-between', marginTop: 4 }}
          >
            <span className="mono text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
              0:00
            </span>
            <span className="mono text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
              {formatDuration(clip.duration, 1)}
            </span>
          </div>
        </div>

        <div className="section">
          <div className="section-title">
            <span>
              {property.label} keyframes ({list.length})
            </span>
            {list.length > 0 && (
              <button
                className="btn btn-sm"
                onClick={() => store().clearKeyframes(clip.id, property.key)}
              >
                Remove animation
              </button>
            )}
          </div>

          {list.length === 0 ? (
            <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
              No keyframes yet. Move the playhead into the clip and click Add keyframe. Add a
              second one at another moment, then change its value.
            </div>
          ) : (
            list.map((keyframe, index) => (
              <div key={keyframe.time} className="field-row">
                <button
                  className="btn btn-sm mono"
                  style={{ flex: '0 0 56px' }}
                  onClick={() => goTo(keyframe.time)}
                  title="Go to this keyframe"
                >
                  {formatDuration(keyframe.time, 2)}
                </button>
                <NumberBox
                  value={toShown(keyframe.value)}
                  min={property.min}
                  max={property.max}
                  decimals={property.decimals}
                  onCommit={(shown) => changeValue(keyframe, shown)}
                />
                {index < list.length - 1 ? (
                  <select
                    className="select"
                    value={keyframe.easing || 'linear'}
                    onChange={(event) => changeEasing(keyframe, event.target.value)}
                    title="How the value changes until the next keyframe"
                  >
                    {EASINGS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="grow text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                    last
                  </div>
                )}
                <button
                  className="btn btn-icon btn-sm"
                  onClick={() => store().removeKeyframe(clip.id, property.key, keyframe.time)}
                  title="Delete this keyframe"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          )}

          {property.key === 'volume' && (
            <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)', marginTop: 6 }}>
              Volume keyframes go up to 100 % here. For a quiet-to-loud effect, set the clip
              volume in the Edit tab first.
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------
// The panel
// ------------------------------------------------------------
export default function KeyframeEditor() {
  const selectedCount = useTimelineStore((state) => state.selectedClipIds.length);
  const clip = useTimelineStore((state) =>
    state.selectedClipIds.length === 1
      ? state.clips.find((item) => item.id === state.selectedClipIds[0]) || null
      : null
  );

  return (
    <section className="panel">
      <div className="panel-body">
        {selectedCount === 0 && (
          <div className="empty-state">
            <div className="empty-state-title">Nothing selected</div>
            <div>Select a clip on the timeline to animate it.</div>
          </div>
        )}
        {selectedCount > 1 && (
          <div className="empty-state">
            <div className="empty-state-title">{selectedCount} clips selected</div>
            <div>Select a single clip to animate it.</div>
          </div>
        )}
        {clip && <ClipKeyframes key={clip.id} clip={clip} />}
      </div>
    </section>
  );
}
