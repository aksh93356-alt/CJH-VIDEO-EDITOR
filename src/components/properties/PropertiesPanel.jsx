// ============================================================
// CJH VIDEO EDITOR - Properties panel (right side, "Edit" tab)
// Select ONE clip on the timeline to edit it:
//   - name and start time
//   - speed, slow motion and reverse (video and audio)
//   - volume, mute, fade in and fade out
//   - position, scale, rotation, flip and opacity
//   - crop
//   - color correction: brightness, contrast, saturation,
//     temperature, hue and blur
//   - chroma key (green screen)
//   - text: content, font, size, colors, outline, animations
//
// New in this version: the text font list also shows the fonts
// you imported with the Font button (assetStore.js).
//
// With nothing selected, it shows the project settings: video
// shape (16:9, 9:16...), frame rate and background color.
//
// Every change goes through timelineStore.js, so Undo and Redo
// work. Dragging a slider counts as one undo step.
//
// The preview shows everything except chroma key and color
// temperature. FFmpeg applies those at export (Phase 9).
// ============================================================

import React, { useState } from 'react';
import {
  Bold,
  Italic,
  AlignLeft,
  AlignCenter,
  AlignRight,
  FlipHorizontal,
  FlipVertical,
  RotateCcw,
  Lock
} from 'lucide-react';

import {
  useProjectStore,
  CANVAS_PRESETS,
  ALLOWED_FPS
} from '../../store/projectStore';
import { useTimelineStore, MIN_SPEED, MAX_SPEED } from '../../store/timelineStore';
import { useAssetStore, selectFontFamilies } from '../../store/assetStore';
import { TEXT_ANIMATIONS } from '../preview/PreviewPlayer';
import { clamp, formatTimecode } from '../../utils/timeFormat';

const SPEED_PRESETS = [0.25, 0.5, 1, 2, 4];

const FONT_FAMILIES = [
  'Segoe UI',
  'Arial',
  'Arial Black',
  'Calibri',
  'Cambria',
  'Comic Sans MS',
  'Consolas',
  'Courier New',
  'Georgia',
  'Impact',
  'Segoe Script',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana'
];

const DEFAULT_TRANSFORM = { x: 0, y: 0, scale: 1, rotation: 0, flipH: false, flipV: false };
const DEFAULT_CROP = { left: 0, top: 0, right: 0, bottom: 0 };
const DEFAULT_ADJUST = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  hue: 0,
  blur: 0
};

// ------------------------------------------------------------
// Small building blocks
// ------------------------------------------------------------

// A number box you can type in. The value is applied when you
// press Enter or click away, so half-typed numbers never break
// anything.
function NumberInput({ value, onCommit, min = -Infinity, max = Infinity, decimals = 0, width }) {
  const [draft, setDraft] = useState(null);

  const text = (n) => String(Number(Number(n).toFixed(decimals)));
  const shown = draft !== null ? draft : text(value);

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
      value={shown}
      style={width ? { width } : undefined}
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

// Label + slider + number box
function SliderField({ label, value, min, max, step = 1, decimals = 0, onChange }) {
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
      <NumberInput value={value} min={min} max={max} decimals={decimals} onCommit={onChange} />
    </div>
  );
}

function SwitchField({ label, value, onChange }) {
  return (
    <div className="field-row">
      <span className="field-label">{label}</span>
      <div className="grow" />
      <button
        type="button"
        role="switch"
        aria-checked={value}
        className={`switch ${value ? 'switch-on' : ''}`}
        onClick={() => onChange(!value)}
      />
    </div>
  );
}

function ColorField({ label, value, onChange }) {
  return (
    <div className="field-row">
      <span className="field-label">{label}</span>
      <input
        className="input input-color"
        type="color"
        value={value || '#000000'}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="field-value" style={{ flex: '0 0 auto' }}>
        {String(value || '').toUpperCase()}
      </span>
    </div>
  );
}

function SelectField({ label, value, onChange, children }) {
  return (
    <div className="field-row">
      <span className="field-label">{label}</span>
      <select
        className="select"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </div>
  );
}

function Section({ title, onReset, children }) {
  return (
    <div className="section">
      <div className="section-title">
        <span>{title}</span>
        {onReset && (
          <button className="btn btn-icon btn-sm" onClick={onReset} title="Reset to default">
            <RotateCcw size={13} />
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

function Note({ children }) {
  return (
    <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)', margin: '4px 0 8px' }}>
      {children}
    </div>
  );
}

// ------------------------------------------------------------
// Project settings (shown when no clip is selected)
// ------------------------------------------------------------
function ProjectSettings() {
  const settings = useProjectStore((state) => state.project.settings);
  const update = (changes) => useProjectStore.getState().updateSettings(changes);

  return (
    <>
      <Section title="Project">
        <SelectField
          label="Shape"
          value={settings.canvasId}
          onChange={(canvasId) => update({ canvasId })}
        >
          {settings.canvasId === 'custom' && <option value="custom">Custom</option>}
          {CANVAS_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </SelectField>

        <div className="field-row">
          <span className="field-label">Size</span>
          <span className="mono">
            {settings.width} x {settings.height}
          </span>
        </div>

        <SelectField
          label="Frame rate"
          value={String(settings.fps)}
          onChange={(fps) => update({ fps: Number(fps) })}
        >
          {ALLOWED_FPS.map((fps) => (
            <option key={fps} value={String(fps)}>
              {fps} fps
            </option>
          ))}
        </SelectField>

        <ColorField
          label="Background"
          value={settings.backgroundColor}
          onChange={(backgroundColor) => update({ backgroundColor })}
        />
        <Note>
          The export size (480p to 4K) is chosen later in the Export dialog. Select a clip on the
          timeline to edit it.
        </Note>
      </Section>
    </>
  );
}

// ------------------------------------------------------------
// Text settings
// ------------------------------------------------------------
function TextSection({ clip, set }) {
  const text = clip.text;
  const setText = (changes) => set({ text: changes });

  // Your imported fonts come first, then the common Windows fonts
  const importedFonts = useAssetStore(selectFontFamilies);
  const known = new Set([...importedFonts, ...FONT_FAMILIES]);
  const fonts = known.has(text.fontFamily)
    ? [...importedFonts, ...FONT_FAMILIES]
    : [text.fontFamily, ...importedFonts, ...FONT_FAMILIES];

  return (
    <>
      <Section title="Text">
        <div className="field">
          <textarea
            className="textarea"
            value={text.content}
            placeholder="Type your text"
            onChange={(event) => setText({ content: event.target.value })}
          />
        </div>

        <SelectField
          label="Font"
          value={text.fontFamily}
          onChange={(fontFamily) => setText({ fontFamily })}
        >
          {importedFonts.length > 0 && (
            <optgroup label="Your fonts">
              {importedFonts.map((font) => (
                <option key={`mine-${font}`} value={font}>
                  {font}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Windows fonts">
            {fonts
              .filter((font) => !importedFonts.includes(font))
              .map((font) => (
                <option key={font} value={font}>
                  {font}
                </option>
              ))}
          </optgroup>
        </SelectField>

        <SliderField
          label="Size"
          value={text.fontSize}
          min={12}
          max={300}
          onChange={(fontSize) => setText({ fontSize })}
        />

        <div className="field-row">
          <span className="field-label">Style</span>
          <button
            className={`btn btn-icon btn-sm ${text.bold ? 'btn-active' : ''}`}
            onClick={() => setText({ bold: !text.bold })}
            title="Bold"
          >
            <Bold size={15} />
          </button>
          <button
            className={`btn btn-icon btn-sm ${text.italic ? 'btn-active' : ''}`}
            onClick={() => setText({ italic: !text.italic })}
            title="Italic"
          >
            <Italic size={15} />
          </button>
          <div className="toolbar-divider" />
          {[
            ['left', AlignLeft, 'Align left'],
            ['center', AlignCenter, 'Align center'],
            ['right', AlignRight, 'Align right']
          ].map(([value, Icon, title]) => (
            <button
              key={value}
              className={`btn btn-icon btn-sm ${text.align === value ? 'btn-active' : ''}`}
              onClick={() => setText({ align: value })}
              title={title}
            >
              <Icon size={15} />
            </button>
          ))}
        </div>

        <SliderField
          label="Spacing"
          value={text.letterSpacing}
          min={-5}
          max={40}
          onChange={(letterSpacing) => setText({ letterSpacing })}
        />
        <ColorField label="Color" value={text.color} onChange={(color) => setText({ color })} />
        <SwitchField label="Shadow" value={text.shadow} onChange={(shadow) => setText({ shadow })} />
      </Section>

      <Section title="Outline and background">
        <SliderField
          label="Outline"
          value={text.strokeWidth}
          min={0}
          max={20}
          onChange={(strokeWidth) => setText({ strokeWidth })}
        />
        {text.strokeWidth > 0 && (
          <ColorField
            label="Outline color"
            value={text.strokeColor}
            onChange={(strokeColor) => setText({ strokeColor })}
          />
        )}
        <SwitchField
          label="Background"
          value={Boolean(text.backgroundColor)}
          onChange={(on) => setText({ backgroundColor: on ? '#000000' : '' })}
        />
        {text.backgroundColor && (
          <ColorField
            label="Box color"
            value={text.backgroundColor}
            onChange={(backgroundColor) => setText({ backgroundColor })}
          />
        )}
      </Section>

      <Section title="Text animation">
        <SelectField
          label="In"
          value={text.animationIn}
          onChange={(animationIn) => setText({ animationIn })}
        >
          {TEXT_ANIMATIONS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Out"
          value={text.animationOut}
          onChange={(animationOut) => setText({ animationOut })}
        >
          {TEXT_ANIMATIONS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </SelectField>
        <SliderField
          label="Length (s)"
          value={text.animationDuration}
          min={0.1}
          max={3}
          step={0.1}
          decimals={1}
          onChange={(animationDuration) => setText({ animationDuration })}
        />
      </Section>
    </>
  );
}

// ------------------------------------------------------------
// Settings of one selected clip
// ------------------------------------------------------------
function ClipProperties({ clip }) {
  const fps = useProjectStore((state) => state.project.settings.fps);
  const track = useTimelineStore((state) => state.tracks.find((item) => item.id === clip.trackId));
  const locked = !track || track.locked;

  const store = () => useTimelineStore.getState();
  const set = (changes) => store().updateClip(clip.id, changes);
  const setTransform = (changes) => set({ transform: changes });
  const setCrop = (changes) => set({ crop: changes });
  const setAdjust = (changes) => set({ adjust: changes });
  const setChroma = (changes) => set({ chroma: changes });

  const isMedia = clip.type === 'video' || clip.type === 'audio';
  const isPicture = clip.type !== 'audio';
  const canCrop = clip.type === 'video' || clip.type === 'image' || clip.type === 'sticker';
  const canColor = canCrop;
  const canChroma = clip.type === 'video' || clip.type === 'image';

  const animatedProps = ['x', 'y', 'scale', 'rotation', 'opacity'].filter(
    (name) => clip.keyframes && clip.keyframes[name]
  );
  const t = clip.transform;

  return (
    <>
      {locked && (
        <div
          className="toast toast-warning row"
          style={{ animation: 'none', maxWidth: 'none', marginBottom: 'var(--space-3)' }}
        >
          <Lock size={14} />
          <span>This track is locked. Unlock it to edit the clip.</span>
        </div>
      )}

      <div style={locked ? { opacity: 0.55, pointerEvents: 'none' } : undefined}>
        <Section title="Clip">
          <div className="field-row">
            <span className="field-label">Name</span>
            <input
              className="input"
              type="text"
              value={clip.name}
              onChange={(event) => set({ name: event.target.value })}
            />
          </div>
          <div className="field-row">
            <span className="field-label">Type</span>
            <span className="badge">{clip.type}</span>
          </div>
          <div className="field-row">
            <span className="field-label">Start (s)</span>
            <NumberInput
              value={clip.start}
              min={0}
              decimals={2}
              onCommit={(value) => store().moveClip(clip.id, value)}
            />
          </div>
          <div className="field-row">
            <span className="field-label">Duration</span>
            <span className="mono">{formatTimecode(clip.duration, fps)}</span>
          </div>
        </Section>

        {isMedia && (
          <Section title="Speed">
            <div className="row" style={{ marginBottom: 'var(--space-2)', flexWrap: 'wrap' }}>
              {SPEED_PRESETS.map((speed) => (
                <button
                  key={speed}
                  className={`btn btn-sm ${clip.speed === speed ? 'btn-active' : ''}`}
                  onClick={() => store().setClipSpeed(clip.id, speed)}
                >
                  {speed}x
                </button>
              ))}
            </div>
            <div className="field-row">
              <span className="field-label">Custom</span>
              <div className="grow" />
              <NumberInput
                value={clip.speed}
                min={MIN_SPEED}
                max={MAX_SPEED}
                decimals={2}
                onCommit={(value) => store().setClipSpeed(clip.id, value)}
              />
            </div>
            <SwitchField
              label="Reverse"
              value={clip.reverse}
              onChange={(value) => store().setClipReverse(clip.id, value)}
            />
            <Note>
              Below 1x is slow motion. Changing the speed changes the clip length. A reversed clip
              is silent in the preview; the exported video will reverse the sound too.
            </Note>
          </Section>
        )}

        {isMedia && (
          <Section title="Audio" onReset={() => set({ volume: 1, muted: false })}>
            <SliderField
              label="Volume %"
              value={Math.round(clip.volume * 100)}
              min={0}
              max={400}
              onChange={(value) => set({ volume: value / 100 })}
            />
            <SwitchField label="Mute clip" value={clip.muted} onChange={(muted) => set({ muted })} />
            <Note>The preview plays up to 100%. Higher values are applied when you export.</Note>
          </Section>
        )}

        <Section title="Fade" onReset={() => set({ fadeIn: 0, fadeOut: 0 })}>
          <SliderField
            label="Fade in (s)"
            value={clip.fadeIn}
            min={0}
            max={Math.max(0.1, Math.min(10, clip.duration))}
            step={0.1}
            decimals={1}
            onChange={(fadeIn) => set({ fadeIn })}
          />
          <SliderField
            label="Fade out (s)"
            value={clip.fadeOut}
            min={0}
            max={Math.max(0.1, Math.min(10, clip.duration))}
            step={0.1}
            decimals={1}
            onChange={(fadeOut) => set({ fadeOut })}
          />
        </Section>

        {isPicture && (
          <Section
            title="Position and size"
            onReset={() => set({ transform: DEFAULT_TRANSFORM, opacity: 1 })}
          >
            {animatedProps.length > 0 && (
              <div className="toast toast-warning" style={{ animation: 'none', maxWidth: 'none', marginBottom: 8 }}>
                <div>Animated: {animatedProps.join(', ')}. Keyframes override these values.</div>
                <button
                  className="btn btn-sm"
                  style={{ marginTop: 6 }}
                  onClick={() => store().clearKeyframes(clip.id)}
                >
                  Remove animation
                </button>
              </div>
            )}
            <SliderField
              label="Position X %"
              value={t.x}
              min={-100}
              max={100}
              decimals={1}
              step={0.5}
              onChange={(x) => setTransform({ x })}
            />
            <SliderField
              label="Position Y %"
              value={t.y}
              min={-100}
              max={100}
              decimals={1}
              step={0.5}
              onChange={(y) => setTransform({ y })}
            />
            <SliderField
              label="Scale %"
              value={Math.round(t.scale * 100)}
              min={5}
              max={400}
              onChange={(value) => setTransform({ scale: value / 100 })}
            />
            <SliderField
              label="Rotation"
              value={t.rotation}
              min={-180}
              max={180}
              onChange={(rotation) => setTransform({ rotation })}
            />
            <SliderField
              label="Opacity %"
              value={Math.round(clip.opacity * 100)}
              min={0}
              max={100}
              onChange={(value) => set({ opacity: value / 100 })}
            />
            <div className="field-row">
              <span className="field-label">Flip</span>
              <button
                className={`btn btn-icon btn-sm ${t.flipH ? 'btn-active' : ''}`}
                onClick={() => setTransform({ flipH: !t.flipH })}
                title="Flip horizontally"
              >
                <FlipHorizontal size={15} />
              </button>
              <button
                className={`btn btn-icon btn-sm ${t.flipV ? 'btn-active' : ''}`}
                onClick={() => setTransform({ flipV: !t.flipV })}
                title="Flip vertically"
              >
                <FlipVertical size={15} />
              </button>
            </div>
          </Section>
        )}

        {canCrop && (
          <Section title="Crop" onReset={() => set({ crop: DEFAULT_CROP })}>
            {[
              ['left', 'Left %', 'right'],
              ['right', 'Right %', 'left'],
              ['top', 'Top %', 'bottom'],
              ['bottom', 'Bottom %', 'top']
            ].map(([side, label, opposite]) => (
              <SliderField
                key={side}
                label={label}
                value={clip.crop[side]}
                min={0}
                max={Math.max(0, 95 - clip.crop[opposite])}
                onChange={(value) => setCrop({ [side]: value })}
              />
            ))}
          </Section>
        )}

        {canColor && (
          <Section title="Color correction" onReset={() => set({ adjust: DEFAULT_ADJUST })}>
            <SliderField
              label="Brightness"
              value={clip.adjust.brightness}
              min={-100}
              max={100}
              onChange={(brightness) => setAdjust({ brightness })}
            />
            <SliderField
              label="Contrast"
              value={clip.adjust.contrast}
              min={-100}
              max={100}
              onChange={(contrast) => setAdjust({ contrast })}
            />
            <SliderField
              label="Saturation"
              value={clip.adjust.saturation}
              min={-100}
              max={100}
              onChange={(saturation) => setAdjust({ saturation })}
            />
            <SliderField
              label="Temperature"
              value={clip.adjust.temperature}
              min={-100}
              max={100}
              onChange={(temperature) => setAdjust({ temperature })}
            />
            <SliderField
              label="Hue"
              value={clip.adjust.hue}
              min={-180}
              max={180}
              onChange={(hue) => setAdjust({ hue })}
            />
            <SliderField
              label="Blur"
              value={clip.adjust.blur}
              min={0}
              max={40}
              onChange={(blur) => setAdjust({ blur })}
            />
            <Note>Temperature is not drawn in the preview yet. It is applied when you export.</Note>
          </Section>
        )}

        {canChroma && (
          <Section
            title="Green screen (chroma key)"
            onReset={() =>
              set({ chroma: { enabled: false, color: '#00ff00', similarity: 0.3, smoothness: 0.1 } })
            }
          >
            <SwitchField
              label="Enable"
              value={clip.chroma.enabled}
              onChange={(enabled) => setChroma({ enabled })}
            />
            {clip.chroma.enabled && (
              <>
                <ColorField
                  label="Key color"
                  value={clip.chroma.color}
                  onChange={(color) => setChroma({ color })}
                />
                <SliderField
                  label="Similarity"
                  value={clip.chroma.similarity}
                  min={0.01}
                  max={1}
                  step={0.01}
                  decimals={2}
                  onChange={(similarity) => setChroma({ similarity })}
                />
                <SliderField
                  label="Smoothness"
                  value={clip.chroma.smoothness}
                  min={0}
                  max={1}
                  step={0.01}
                  decimals={2}
                  onChange={(smoothness) => setChroma({ smoothness })}
                />
              </>
            )}
            <Note>Chroma key is applied by FFmpeg when you export. It is not shown in the preview.</Note>
          </Section>
        )}

        {clip.type === 'text' && <TextSection clip={clip} set={set} />}
      </div>
    </>
  );
}

// ------------------------------------------------------------
// The panel
// ------------------------------------------------------------
export default function PropertiesPanel() {
  const selectedCount = useTimelineStore((state) => state.selectedClipIds.length);
  const clip = useTimelineStore((state) =>
    state.selectedClipIds.length === 1
      ? state.clips.find((item) => item.id === state.selectedClipIds[0]) || null
      : null
  );

  return (
    <section className="panel">
      <div className="tabs">
        <button className="tab tab-active">Properties</button>
      </div>
      <div className="panel-body">
        {selectedCount === 0 && <ProjectSettings />}

        {selectedCount > 1 && (
          <div className="empty-state">
            <div className="empty-state-title">{selectedCount} clips selected</div>
            <div>Select a single clip to edit its properties.</div>
          </div>
        )}

        {clip && <ClipProperties key={clip.id} clip={clip} />}
      </div>
    </section>
  );
}
