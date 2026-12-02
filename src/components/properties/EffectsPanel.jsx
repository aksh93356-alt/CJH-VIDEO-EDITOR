// ============================================================
// CJH VIDEO EDITOR - Effects and transitions panel
// Select ONE video, image or sticker clip on the timeline:
//   Effects tab:      click an effect to add it to the clip,
//                     then adjust its sliders, switch it on or
//                     off, or remove it. A clip can have several
//                     effects. They are applied in the order shown.
//   Transitions tab:  click a transition to set how the clip
//                     starts (it blends in from the clip before
//                     it). Set the length, or remove it.
//
// The lists come from src/engine/effectsCatalog.js. Every change
// goes through timelineStore.js, so Undo and Redo work.
//
// This panel has its own small Effects / Transitions tabs. File 43
// (App.jsx) puts it next to the Properties panel as a second tab
// on the right side.
// ============================================================

import React, { useState } from 'react';
import { Sparkles, Trash2, Eye, EyeOff, Lock } from 'lucide-react';

import { useTimelineStore } from '../../store/timelineStore';
import {
  EFFECTS,
  EFFECT_CATEGORIES,
  TRANSITIONS,
  TRANSITION_GROUPS,
  DEFAULT_TRANSITION_DURATION,
  getEffectDefinition,
  getTransitionDefinition,
  resolveParams,
  createEffect,
  createTransition
} from '../../engine/effectsCatalog';
import { clamp } from '../../utils/timeFormat';

// Clips that can have effects and transitions
const EFFECT_CLIP_TYPES = ['video', 'image', 'sticker'];
const TRANSITION_CLIP_TYPES = ['video', 'image'];

// ------------------------------------------------------------
// Small building blocks
// ------------------------------------------------------------
function Note({ children }) {
  return (
    <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)', margin: '4px 0 8px' }}>
      {children}
    </div>
  );
}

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

function SliderRow({ label, value, min, max, step = 1, decimals = 0, onChange }) {
  return (
    <div className="field-row">
      <span className="field-label">{label}</span>
      <input
        className="slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={clamp(value, min, max)}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <NumberBox value={value} min={min} max={max} decimals={decimals} onCommit={onChange} />
    </div>
  );
}

function LockedNotice() {
  return (
    <div
      className="toast toast-warning row"
      style={{ animation: 'none', maxWidth: 'none', marginBottom: 'var(--space-3)' }}
    >
      <Lock size={14} />
      <span>This track is locked. Unlock it to change effects.</span>
    </div>
  );
}

// ------------------------------------------------------------
// Effects tab
// ------------------------------------------------------------
function AppliedEffect({ clipId, effect }) {
  const definition = getEffectDefinition(effect.type);
  const store = () => useTimelineStore.getState();

  // An effect from a download that is no longer installed
  if (!definition) {
    return (
      <div className="section">
        <div className="section-title">
          <span>{effect.name || effect.type}</span>
          <button
            className="btn btn-icon btn-sm"
            onClick={() => store().removeClipEffect(clipId, effect.id)}
            title="Remove effect"
          >
            <Trash2 size={13} />
          </button>
        </div>
        <Note>This effect is not installed, so it is skipped.</Note>
      </div>
    );
  }

  const params = resolveParams(definition, effect.params);
  const on = effect.enabled !== false;

  return (
    <div className="section" style={on ? undefined : { opacity: 0.6 }}>
      <div className="section-title">
        <span>{definition.name}</span>
        <span className="row" style={{ gap: 0 }}>
          <button
            className={`btn btn-icon btn-sm ${on ? '' : 'btn-active'}`}
            onClick={() => store().updateClipEffect(clipId, effect.id, { enabled: !on })}
            title={on ? 'Switch off' : 'Switch on'}
          >
            {on ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
          <button
            className="btn btn-icon btn-sm"
            onClick={() => store().removeClipEffect(clipId, effect.id)}
            title="Remove effect"
          >
            <Trash2 size={13} />
          </button>
        </span>
      </div>

      {definition.params.map((item) => (
        <SliderRow
          key={item.key}
          label={item.label}
          value={params[item.key]}
          min={item.min}
          max={item.max}
          step={item.step}
          decimals={item.step < 1 ? 1 : 0}
          onChange={(value) =>
            store().updateClipEffect(clipId, effect.id, { params: { [item.key]: value } })
          }
        />
      ))}

      {!definition.css && <Note>Not drawn in the preview. It is applied when you export.</Note>}
      {definition.css && !definition.previewExact && (
        <Note>The preview is approximate. The export is more accurate.</Note>
      )}
    </div>
  );
}

function EffectsTab({ clip }) {
  const applied = clip.effects || [];

  const addEffect = (type) => {
    const effect = createEffect(type);
    if (effect) useTimelineStore.getState().addClipEffect(clip.id, effect);
  };

  return (
    <>
      <div className="section-title" style={{ marginBottom: 'var(--space-2)' }}>
        <span>On this clip ({applied.length})</span>
      </div>

      {applied.length === 0 ? (
        <Note>No effects yet. Click one below to add it.</Note>
      ) : (
        applied.map((effect) => <AppliedEffect key={effect.id} clipId={clip.id} effect={effect} />)
      )}

      <div className="section" style={{ borderBottom: 'none' }}>
        {EFFECT_CATEGORIES.map((category) => (
          <div key={category} style={{ marginBottom: 'var(--space-3)' }}>
            <div className="section-title">{category}</div>
            <div className="effects-grid">
              {EFFECTS.filter((effect) => effect.category === category).map((effect) => (
                <button
                  key={effect.type}
                  className="effect-card"
                  onClick={() => addEffect(effect.type)}
                  title={`Add ${effect.name}${effect.css ? '' : ' (export only)'}`}
                >
                  <div className="effect-thumb">
                    <Sparkles size={22} />
                  </div>
                  <div className="effect-name">{effect.name}</div>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

// ------------------------------------------------------------
// Transitions tab
// ------------------------------------------------------------
function TransitionsTab({ clip }) {
  const current = clip.transitionIn;
  const currentDefinition = current ? getTransitionDefinition(current.type) : null;
  const store = () => useTimelineStore.getState();

  const choose = (type) => {
    const duration = current ? current.duration : DEFAULT_TRANSITION_DURATION;
    const transition = createTransition(type, duration);
    if (transition) store().setClipTransition(clip.id, transition);
  };

  const maxLength = Math.max(0.1, Math.min(3, clip.duration));

  return (
    <>
      <div className="section">
        <div className="section-title">
          <span>Start of this clip</span>
          {current && (
            <button
              className="btn btn-sm"
              onClick={() => store().setClipTransition(clip.id, null)}
            >
              Remove
            </button>
          )}
        </div>

        {current ? (
          <>
            <div className="field-row">
              <span className="field-label">Transition</span>
              <span className="badge">
                {currentDefinition ? currentDefinition.name : current.type}
              </span>
            </div>
            <SliderRow
              label="Length (s)"
              value={current.duration}
              min={0.1}
              max={maxLength}
              step={0.1}
              decimals={1}
              onChange={(duration) =>
                store().setClipTransition(clip.id, { type: current.type, duration })
              }
            />
          </>
        ) : (
          <Note>No transition. Click one below to add it.</Note>
        )}
        <Note>
          A transition blends from the clip before it, so it works best when this clip starts
          right after another clip on the same track. In the preview only the new clip changes.
          The exported video shows both clips blending.
        </Note>
      </div>

      {TRANSITION_GROUPS.map((group) => (
        <div key={group} style={{ marginBottom: 'var(--space-3)' }}>
          <div className="section-title">{group}</div>
          <div className="effects-grid">
            {TRANSITIONS.filter((item) => item.group === group).map((item) => (
              <button
                key={item.type}
                className={`effect-card ${
                  current && current.type === item.type ? 'effect-card-active' : ''
                }`}
                onClick={() => choose(item.type)}
                title={item.name}
              >
                <div className="effect-thumb">
                  <Sparkles size={22} />
                </div>
                <div className="effect-name">{item.name}</div>
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

// ------------------------------------------------------------
// The panel
// ------------------------------------------------------------
export default function EffectsPanel() {
  const [tab, setTab] = useState('effects');

  const selectedCount = useTimelineStore((state) => state.selectedClipIds.length);
  const clip = useTimelineStore((state) =>
    state.selectedClipIds.length === 1
      ? state.clips.find((item) => item.id === state.selectedClipIds[0]) || null
      : null
  );
  const locked = useTimelineStore((state) => {
    if (state.selectedClipIds.length !== 1) return false;
    const selected = state.clips.find((item) => item.id === state.selectedClipIds[0]);
    const track = selected && state.tracks.find((item) => item.id === selected.trackId);
    return !track || track.locked;
  });

  const supportsEffects = clip && EFFECT_CLIP_TYPES.includes(clip.type);
  const supportsTransitions = clip && TRANSITION_CLIP_TYPES.includes(clip.type);

  let body;
  if (selectedCount === 0) {
    body = (
      <div className="empty-state">
        <div className="empty-state-title">Nothing selected</div>
        <div>Select a video or image clip on the timeline to add effects and transitions.</div>
      </div>
    );
  } else if (selectedCount > 1) {
    body = (
      <div className="empty-state">
        <div className="empty-state-title">{selectedCount} clips selected</div>
        <div>Select a single clip to add effects and transitions.</div>
      </div>
    );
  } else if (tab === 'effects' && !supportsEffects) {
    body = (
      <div className="empty-state">
        <div className="empty-state-title">No effects for this clip</div>
        <div>Effects work on video, image and sticker clips.</div>
      </div>
    );
  } else if (tab === 'transitions' && !supportsTransitions) {
    body = (
      <div className="empty-state">
        <div className="empty-state-title">No transitions for this clip</div>
        <div>Transitions work on video and image clips.</div>
      </div>
    );
  } else {
    body = (
      <>
        {locked && <LockedNotice />}
        <div style={locked ? { opacity: 0.55, pointerEvents: 'none' } : undefined}>
          {tab === 'effects' ? (
            <EffectsTab key={clip.id} clip={clip} />
          ) : (
            <TransitionsTab key={clip.id} clip={clip} />
          )}
        </div>
      </>
    );
  }

  return (
    <div className="panel">
      <div className="tabs">
        <button
          className={`tab ${tab === 'effects' ? 'tab-active' : ''}`}
          onClick={() => setTab('effects')}
        >
          Effects
        </button>
        <button
          className={`tab ${tab === 'transitions' ? 'tab-active' : ''}`}
          onClick={() => setTab('transitions')}
        >
          Transitions
        </button>
      </div>
      <div className="panel-body">{body}</div>
    </div>
  );
}
