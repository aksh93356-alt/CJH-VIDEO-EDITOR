// ============================================================
// CJH VIDEO EDITOR - Effects and transitions catalog
// The list of built-in effects and transitions. Each entry says:
//   - which settings it has (name, range, default value)
//   - how the PREVIEW draws it (CSS filter, or a CSS style)
//   - how the EXPORT draws it (an FFmpeg filter, or an xfade name)
// The effects panel, the preview player and the export plan
// (later files) all read this one file, so they always agree.
//
// A clip stores its effects like this (see timelineStore.js):
//   { id, enabled, type: 'grayscale', name: 'Black and white',
//     params: { amount: 100 } }
// and its transition like this:
//   transitionIn: { type: 'slideleft', duration: 0.5 }
//
// Entries with  previewExact: false  look similar, but not
// identical, in the preview. Entries with  css: null  are not
// drawn in the preview at all. Both are applied correctly by
// FFmpeg when you export.
// ============================================================

import { clamp } from '../utils/timeFormat';

// ------------------------------------------------------------
// Small helpers
// ------------------------------------------------------------
function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// Short numbers for filter text:  0.30000000000000004 -> 0.3
function r(value, digits = 3) {
  return Number(Number(value).toFixed(digits));
}

export const DEFAULT_TRANSITION_DURATION = 0.5;

// ------------------------------------------------------------
// Effects
// params: the settings shown as sliders in the effects panel
// css(p):    CSS filter text for the preview, or null
// ffmpeg(p): FFmpeg filter text for the export
// p always holds clean numbers (see resolveParams)
// ------------------------------------------------------------
export const EFFECT_CATEGORIES = ['Color', 'Blur and detail', 'Style'];

export const EFFECTS = [
  {
    type: 'grayscale',
    name: 'Black and white',
    category: 'Color',
    previewExact: true,
    params: [{ key: 'amount', label: 'Amount %', min: 0, max: 100, step: 1, default: 100 }],
    css: (p) => `grayscale(${p.amount}%)`,
    ffmpeg: (p) => `hue=s=${r(1 - p.amount / 100)}`
  },
  {
    type: 'sepia',
    name: 'Sepia',
    category: 'Color',
    previewExact: true,
    params: [{ key: 'amount', label: 'Amount %', min: 0, max: 100, step: 1, default: 100 }],
    css: (p) => `sepia(${p.amount}%)`,
    ffmpeg: (p) => {
      const t = p.amount / 100;
      const sepia = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];
      const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      const m = sepia.map((value, index) => r(identity[index] * (1 - t) + value * t));
      return (
        `colorchannelmixer=rr=${m[0]}:rg=${m[1]}:rb=${m[2]}` +
        `:gr=${m[3]}:gg=${m[4]}:gb=${m[5]}:br=${m[6]}:bg=${m[7]}:bb=${m[8]}`
      );
    }
  },
  {
    type: 'invert',
    name: 'Invert colors',
    category: 'Color',
    previewExact: true,
    params: [],
    css: () => 'invert(100%)',
    ffmpeg: () => 'negate'
  },
  {
    type: 'warm',
    name: 'Warm',
    category: 'Color',
    previewExact: false,
    params: [{ key: 'amount', label: 'Amount %', min: 0, max: 100, step: 1, default: 40 }],
    css: (p) => `sepia(${r(p.amount * 0.4)}%) saturate(${r(100 + p.amount * 0.2)}%)`,
    ffmpeg: (p) => {
      const v = r((p.amount / 100) * 0.25);
      return `colorbalance=rs=${v}:rm=${v}:bs=${-v}:bm=${-v}`;
    }
  },
  {
    type: 'cool',
    name: 'Cool',
    category: 'Color',
    previewExact: false,
    params: [{ key: 'amount', label: 'Amount %', min: 0, max: 100, step: 1, default: 40 }],
    css: (p) => `hue-rotate(${r(-p.amount * 0.2)}deg) saturate(${r(100 + p.amount * 0.1)}%)`,
    ffmpeg: (p) => {
      const v = r((p.amount / 100) * 0.25);
      return `colorbalance=rs=${-v}:rm=${-v}:bs=${v}:bm=${v}`;
    }
  },
  {
    type: 'faded',
    name: 'Faded film',
    category: 'Color',
    previewExact: false,
    params: [{ key: 'amount', label: 'Amount %', min: 0, max: 100, step: 1, default: 40 }],
    css: (p) =>
      `contrast(${r(100 - p.amount * 0.3)}%) brightness(${r(100 + p.amount * 0.1)}%) ` +
      `saturate(${r(100 - p.amount * 0.3)}%)`,
    ffmpeg: (p) =>
      `eq=contrast=${r(1 - p.amount * 0.003)}:brightness=${r(p.amount * 0.0005)}` +
      `:saturation=${r(1 - p.amount * 0.003)}`
  },
  {
    type: 'noir',
    name: 'Noir',
    category: 'Color',
    previewExact: true,
    params: [{ key: 'contrast', label: 'Contrast %', min: 100, max: 200, step: 1, default: 140 }],
    css: (p) => `grayscale(100%) contrast(${p.contrast}%)`,
    ffmpeg: (p) => `hue=s=0,eq=contrast=${r(p.contrast / 100)}`
  },
  {
    type: 'blur',
    name: 'Blur',
    category: 'Blur and detail',
    previewExact: true,
    params: [{ key: 'radius', label: 'Radius', min: 0, max: 30, step: 1, default: 6 }],
    css: (p) => (p.radius > 0 ? `blur(${p.radius}px)` : null),
    ffmpeg: (p) => (p.radius > 0 ? `gblur=sigma=${p.radius}` : 'null')
  },
  {
    type: 'sharpen',
    name: 'Sharpen',
    category: 'Blur and detail',
    previewExact: false,
    params: [{ key: 'amount', label: 'Amount', min: 0, max: 5, step: 0.1, default: 1.5 }],
    css: null,
    ffmpeg: (p) => `unsharp=5:5:${r(p.amount, 2)}`
  },
  {
    type: 'pixelate',
    name: 'Pixelate',
    category: 'Style',
    previewExact: false,
    params: [{ key: 'size', label: 'Block size', min: 2, max: 60, step: 1, default: 12 }],
    css: null,
    ffmpeg: (p) =>
      `scale=iw/${p.size}:ih/${p.size}:flags=bilinear,scale=iw*${p.size}:ih*${p.size}:flags=neighbor`
  },
  {
    type: 'vignette',
    name: 'Vignette',
    category: 'Style',
    previewExact: false,
    params: [{ key: 'strength', label: 'Strength %', min: 0, max: 100, step: 1, default: 50 }],
    css: null,
    // A wider lens angle gives a weaker vignette, so the angle shrinks as strength grows
    ffmpeg: (p) => {
      const maxAngle = Math.PI / 2;
      const minAngle = 0.2;
      return `vignette=angle=${r(maxAngle - (p.strength / 100) * (maxAngle - minAngle))}`;
    }
  },
  {
    type: 'grain',
    name: 'Film grain',
    category: 'Style',
    previewExact: false,
    params: [{ key: 'amount', label: 'Amount', min: 0, max: 60, step: 1, default: 20 }],
    css: null,
    ffmpeg: (p) => `noise=alls=${p.amount}:allf=t+u`
  }
];

// ------------------------------------------------------------
// Transitions
// "xfade" is the name FFmpeg uses for the same transition.
// preview(p) says how the INCOMING clip looks while the
// transition runs. p goes from 0 (just started) to 1 (finished).
// It returns any of:  opacity, transform, clipPath
// The old clip keeps playing underneath, so slide and zoom
// transitions look simpler in the preview than in the export.
// ------------------------------------------------------------
export const TRANSITION_GROUPS = ['Fade', 'Wipe', 'Slide', 'Shape'];

const fadeIn = (p) => ({ opacity: p });

export const TRANSITIONS = [
  { type: 'fade', name: 'Fade', group: 'Fade', xfade: 'fade', preview: fadeIn },
  { type: 'dissolve', name: 'Dissolve', group: 'Fade', xfade: 'dissolve', preview: fadeIn },
  { type: 'fadeblack', name: 'Fade through black', group: 'Fade', xfade: 'fadeblack', preview: fadeIn },
  { type: 'fadewhite', name: 'Fade through white', group: 'Fade', xfade: 'fadewhite', preview: fadeIn },

  {
    type: 'wipeleft',
    name: 'Wipe left',
    group: 'Wipe',
    xfade: 'wipeleft',
    preview: (p) => ({ clipPath: `inset(0 0 0 ${r((1 - p) * 100)}%)` })
  },
  {
    type: 'wiperight',
    name: 'Wipe right',
    group: 'Wipe',
    xfade: 'wiperight',
    preview: (p) => ({ clipPath: `inset(0 ${r((1 - p) * 100)}% 0 0)` })
  },
  {
    type: 'wipeup',
    name: 'Wipe up',
    group: 'Wipe',
    xfade: 'wipeup',
    preview: (p) => ({ clipPath: `inset(${r((1 - p) * 100)}% 0 0 0)` })
  },
  {
    type: 'wipedown',
    name: 'Wipe down',
    group: 'Wipe',
    xfade: 'wipedown',
    preview: (p) => ({ clipPath: `inset(0 0 ${r((1 - p) * 100)}% 0)` })
  },

  {
    type: 'slideleft',
    name: 'Slide left',
    group: 'Slide',
    xfade: 'slideleft',
    preview: (p) => ({ transform: `translateX(${r((1 - p) * 100)}%)` })
  },
  {
    type: 'slideright',
    name: 'Slide right',
    group: 'Slide',
    xfade: 'slideright',
    preview: (p) => ({ transform: `translateX(${r(-(1 - p) * 100)}%)` })
  },
  {
    type: 'slideup',
    name: 'Slide up',
    group: 'Slide',
    xfade: 'slideup',
    preview: (p) => ({ transform: `translateY(${r((1 - p) * 100)}%)` })
  },
  {
    type: 'slidedown',
    name: 'Slide down',
    group: 'Slide',
    xfade: 'slidedown',
    preview: (p) => ({ transform: `translateY(${r(-(1 - p) * 100)}%)` })
  },

  {
    type: 'circleopen',
    name: 'Circle open',
    group: 'Shape',
    xfade: 'circleopen',
    preview: (p) => ({ clipPath: `circle(${r(p * 75)}% at 50% 50%)` })
  },
  {
    type: 'zoomin',
    name: 'Zoom in',
    group: 'Shape',
    xfade: 'zoomin',
    preview: (p) => ({ opacity: p, transform: `scale(${r(0.6 + 0.4 * p)})` })
  },
  { type: 'pixelize', name: 'Pixelize', group: 'Shape', xfade: 'pixelize', preview: fadeIn },
  { type: 'radial', name: 'Radial', group: 'Shape', xfade: 'radial', preview: fadeIn }
];

// ------------------------------------------------------------
// Looking things up
// ------------------------------------------------------------
const effectMap = new Map(EFFECTS.map((effect) => [effect.type, effect]));
const transitionMap = new Map(TRANSITIONS.map((item) => [item.type, item]));

export function getEffectDefinition(type) {
  return effectMap.get(type) || null;
}

export function getTransitionDefinition(type) {
  return transitionMap.get(type) || null;
}

// Clean settings: missing values get the default, and every value
// is kept inside its range. Damaged project data cannot break a filter.
export function resolveParams(definition, params) {
  const source = params && typeof params === 'object' ? params : {};
  const result = {};
  for (const item of definition.params) {
    result[item.key] = clamp(num(source[item.key], item.default), item.min, item.max);
  }
  return result;
}

// The default settings of an effect
export function defaultParams(type) {
  const definition = getEffectDefinition(type);
  return definition ? resolveParams(definition, {}) : {};
}

// Ready to give to timelineStore.addClipEffect(clipId, ...)
export function createEffect(type) {
  const definition = getEffectDefinition(type);
  if (!definition) return null;
  return { type: definition.type, name: definition.name, params: defaultParams(type) };
}

// Ready to give to timelineStore.setClipTransition(clipId, ...)
export function createTransition(type, duration = DEFAULT_TRANSITION_DURATION) {
  const definition = getTransitionDefinition(type);
  if (!definition) return null;
  return { type: definition.type, duration };
}

// ------------------------------------------------------------
// For the preview player
// ------------------------------------------------------------

// All enabled effects of a clip as ONE CSS filter text, or undefined.
// Effects without a preview are skipped.
export function buildEffectsCssFilter(effects) {
  const parts = [];
  for (const effect of Array.isArray(effects) ? effects : []) {
    if (!effect || effect.enabled === false) continue;
    const definition = getEffectDefinition(effect.type);
    if (!definition || !definition.css) continue;
    const text = definition.css(resolveParams(definition, effect.params));
    if (text) parts.push(text);
  }
  return parts.length > 0 ? parts.join(' ') : undefined;
}

// Style of the incoming clip while its transition runs.
// progress: 0 to 1. Returns {} when there is nothing to change.
export function getTransitionPreviewStyle(type, progress) {
  const definition = getTransitionDefinition(type);
  if (!definition) return {};
  return definition.preview(clamp(num(progress, 1), 0, 1));
}

// ------------------------------------------------------------
// For the export plan
// ------------------------------------------------------------

// The enabled effects of a clip as a list of FFmpeg filter texts,
// in the same order as on the clip. Join them with commas.
export function buildEffectsFfmpegFilters(effects) {
  const filters = [];
  for (const effect of Array.isArray(effects) ? effects : []) {
    if (!effect || effect.enabled === false) continue;
    const definition = getEffectDefinition(effect.type);
    if (!definition) continue;
    const text = definition.ffmpeg(resolveParams(definition, effect.params));
    if (text && text !== 'null') filters.push(text);
  }
  return filters;
}

// The name FFmpeg's xfade filter uses. Unknown types become a plain fade.
export function getTransitionXfadeName(type) {
  const definition = getTransitionDefinition(type);
  return definition ? definition.xfade : 'fade';
}
