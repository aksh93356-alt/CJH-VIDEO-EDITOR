// ============================================================
// CJH VIDEO EDITOR - Audio mixer
//   Tracks:  one row per video and audio track, with a volume
//            slider (0 to 400 %) and a mute button. The track
//            volume multiplies the volume of every clip on it.
//   Fades:   set a fade in and a fade out length, then apply
//            them to the selected clips or to every audio clip.
//
// The preview plays up to 100 % (browsers cannot go louder).
// Higher values are applied when you export.
//
// Every change goes through timelineStore.js, so Undo and Redo
// work. Clips on a locked track are skipped by the fade tools.
// ============================================================

import React, { useState } from 'react';
import { Volume2, VolumeX, RotateCcw } from 'lucide-react';

import { useTimelineStore } from '../../store/timelineStore';
import { clamp } from '../../utils/timeFormat';

// A number box. The value is applied on Enter or when you click away.
function NumberBox({ value, min, max, decimals = 0, onCommit }) {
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
// One track
// ------------------------------------------------------------
function TrackRow({ track }) {
  const update = (changes) => useTimelineStore.getState().updateTrack(track.id, changes);
  const percent = Math.round(track.volume * 100);

  return (
    <div className="section" style={track.muted ? { opacity: 0.6 } : undefined}>
      <div className="section-title">
        <span className="row">
          {track.name}
          <span className="badge">{track.type}</span>
        </span>
        <span className="row" style={{ gap: 0 }}>
          <button
            className="btn btn-icon btn-sm"
            onClick={() => update({ volume: 1 })}
            title="Reset volume to 100 %"
          >
            <RotateCcw size={13} />
          </button>
          <button
            className={`btn btn-icon btn-sm ${track.muted ? 'btn-active' : ''}`}
            onClick={() => update({ muted: !track.muted })}
            title={track.muted ? 'Unmute track' : 'Mute track'}
          >
            {track.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
        </span>
      </div>

      <div className="field-row">
        <input
          className="slider"
          type="range"
          min={0}
          max={400}
          step={1}
          value={clamp(percent, 0, 400)}
          onChange={(event) => update({ volume: Number(event.target.value) / 100 })}
        />
        <NumberBox
          value={percent}
          min={0}
          max={400}
          onCommit={(value) => update({ volume: value / 100 })}
        />
        <span className="text-muted">%</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// The panel
// ------------------------------------------------------------
export default function AudioMixer() {
  const tracks = useTimelineStore((state) => state.tracks);
  const selectedCount = useTimelineStore((state) => state.selectedClipIds.length);

  const [fadeIn, setFadeIn] = useState(0.5);
  const [fadeOut, setFadeOut] = useState(0.5);
  const [message, setMessage] = useState('');

  const mixable = tracks.filter((track) => track.type === 'video' || track.type === 'audio');

  // Applies fades to clips. Returns how many clips were changed.
  const applyFades = (pickClips, fadeInValue, fadeOutValue) => {
    const store = useTimelineStore.getState();
    const targets = store.clips.filter(pickClips);
    let changed = 0;
    for (const clip of targets) {
      if (store.updateClip(clip.id, { fadeIn: fadeInValue, fadeOut: fadeOutValue })) changed += 1;
    }
    return { total: targets.length, changed };
  };

  const report = ({ total, changed }, what) => {
    if (total === 0) setMessage(`There are no ${what} to change.`);
    else if (changed < total) {
      setMessage(`Changed ${changed} of ${total} clips. The others are on locked tracks.`);
    } else {
      setMessage(`Changed ${changed} ${changed === 1 ? 'clip' : 'clips'}.`);
    }
  };

  const isSound = (clip) => clip.type === 'audio' || clip.type === 'video';

  const applyToSelected = () => {
    const selected = new Set(useTimelineStore.getState().selectedClipIds);
    report(applyFades((clip) => selected.has(clip.id) && isSound(clip), fadeIn, fadeOut), 'selected video or audio clips');
  };

  const applyToAllAudio = () => {
    report(applyFades((clip) => clip.type === 'audio', fadeIn, fadeOut), 'audio clips');
  };

  const clearAll = () => {
    report(applyFades(isSound, 0, 0), 'video or audio clips');
  };

  return (
    <section className="panel">
      <div className="panel-body">
        <div className="section-title" style={{ marginBottom: 'var(--space-2)' }}>
          <span>Tracks</span>
        </div>

        {mixable.length === 0 ? (
          <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
            There are no video or audio tracks yet.
          </div>
        ) : (
          mixable.map((track) => <TrackRow key={track.id} track={track} />)
        )}

        <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)', margin: '4px 0 12px' }}>
          Track volume multiplies the volume of every clip on that track. The preview plays up to
          100 %. Higher values are applied when you export.
        </div>

        <div className="section" style={{ borderBottom: 'none' }}>
          <div className="section-title">
            <span>Quick fades</span>
          </div>

          <div className="field-row">
            <span className="field-label">Fade in (s)</span>
            <input
              className="slider"
              type="range"
              min={0}
              max={5}
              step={0.1}
              value={fadeIn}
              onChange={(event) => setFadeIn(Number(event.target.value))}
            />
            <NumberBox value={fadeIn} min={0} max={5} decimals={1} onCommit={setFadeIn} />
          </div>
          <div className="field-row">
            <span className="field-label">Fade out (s)</span>
            <input
              className="slider"
              type="range"
              min={0}
              max={5}
              step={0.1}
              value={fadeOut}
              onChange={(event) => setFadeOut(Number(event.target.value))}
            />
            <NumberBox value={fadeOut} min={0} max={5} decimals={1} onCommit={setFadeOut} />
          </div>

          <div className="column" style={{ marginTop: 'var(--space-2)' }}>
            <button
              className="btn btn-primary btn-block"
              onClick={applyToSelected}
              disabled={selectedCount === 0}
              title="Apply to the clips selected on the timeline"
            >
              Apply to selected clips
            </button>
            <button className="btn btn-block" onClick={applyToAllAudio}>
              Apply to all audio clips
            </button>
            <button className="btn btn-block" onClick={clearAll}>
              Remove all fades
            </button>
          </div>

          {message && (
            <div
              className="toast"
              style={{ animation: 'none', maxWidth: 'none', marginTop: 'var(--space-3)' }}
            >
              {message}
            </div>
          )}

          <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)', marginTop: 8 }}>
            Fades are limited to the length of each clip. Fades on a video clip also fade its
            picture. Use the Edit tab to set fades for one clip only.
          </div>
        </div>
      </div>
    </section>
  );
}
