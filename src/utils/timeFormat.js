// ============================================================
// CJH VIDEO EDITOR - Time helpers
// Turns seconds into timecodes (00:01:23:15), reads timecodes
// typed by the user, and works out the ruler marks for the
// timeline. Every timeline file uses these same functions.
// ============================================================

const DEFAULT_FPS = 30;

// Keeps a number between a minimum and a maximum
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Whole frames per second (29.97 is counted as 30 on screen)
function nominalFps(fps) {
  const rounded = Math.round(Number(fps));
  return Number.isFinite(rounded) && rounded > 0 ? rounded : DEFAULT_FPS;
}

function pad(number, length = 2) {
  return String(number).padStart(length, '0');
}

function safeSeconds(seconds) {
  const value = Number(seconds);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// ------------------------------------------------------------
// Seconds <-> frames
// ------------------------------------------------------------
export function secondsToFrames(seconds, fps = DEFAULT_FPS) {
  return Math.round(safeSeconds(seconds) * nominalFps(fps));
}

export function framesToSeconds(frames, fps = DEFAULT_FPS) {
  const value = Number(frames);
  if (!Number.isFinite(value) || value < 0) return 0;
  return value / nominalFps(fps);
}

// Moves a time to the nearest frame, so clips line up exactly
export function snapToFrame(seconds, fps = DEFAULT_FPS) {
  return framesToSeconds(secondsToFrames(seconds, fps), fps);
}

// ------------------------------------------------------------
// Timecode: 00:01:23:15  (hours:minutes:seconds:frames)
// Used by the preview player and the timeline.
// ------------------------------------------------------------
export function formatTimecode(seconds, fps = DEFAULT_FPS) {
  const rate = nominalFps(fps);
  const totalFrames = secondsToFrames(seconds, rate);

  const frames = totalFrames % rate;
  const totalSeconds = Math.floor(totalFrames / rate);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);

  return `${pad(hours)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

// ------------------------------------------------------------
// Short duration for thumbnails and lists
//   65     ->  1:05
//   3725   ->  1:02:05
//   1.5    ->  0:01   (or 0:01.5 when decimals = 1)
// ------------------------------------------------------------
export function formatDuration(seconds, decimals = 0) {
  const value = safeSeconds(seconds);
  const factor = 10 ** decimals;
  const rounded = Math.floor(value * factor) / factor;

  const whole = Math.floor(rounded);
  const secs = whole % 60;
  const mins = Math.floor(whole / 60) % 60;
  const hours = Math.floor(whole / 3600);

  let secondsText = pad(secs);
  if (decimals > 0) {
    const fraction = Math.round((rounded - whole) * factor);
    secondsText += `.${String(fraction).padStart(decimals, '0')}`;
  }

  return hours > 0
    ? `${hours}:${pad(mins)}:${secondsText}`
    : `${mins}:${secondsText}`;
}

// ------------------------------------------------------------
// Time left, for export and AI progress  (for example "2m 05s")
// ------------------------------------------------------------
export function formatRemaining(seconds) {
  const value = safeSeconds(seconds);
  if (!Number.isFinite(Number(seconds)) || value <= 0) return '--';

  const whole = Math.ceil(value);
  const hours = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;

  if (hours > 0) return `${hours}h ${pad(mins)}m`;
  if (mins > 0) return `${mins}m ${pad(secs)}s`;
  return `${secs}s`;
}

// ------------------------------------------------------------
// Reads text typed by the user and returns seconds.
//   "90"           -> 90 seconds
//   "1:30"         -> 1 minute 30 seconds
//   "1:02:03"      -> 1 hour 2 minutes 3 seconds
//   "0:01:02:15"   -> includes frames
// Returns null when the text cannot be understood.
// ------------------------------------------------------------
export function parseTimecode(text, fps = DEFAULT_FPS) {
  if (typeof text === 'number') {
    return Number.isFinite(text) && text >= 0 ? text : null;
  }
  if (typeof text !== 'string') return null;

  const clean = text.trim();
  if (clean === '') return null;

  const parts = clean.split(':');
  if (parts.length > 4) return null;

  const numbers = parts.map((part) => (part.trim() === '' ? NaN : Number(part)));
  if (numbers.some((n) => !Number.isFinite(n) || n < 0)) return null;

  const rate = nominalFps(fps);

  if (numbers.length === 1) return numbers[0];
  if (numbers.length === 2) return numbers[0] * 60 + numbers[1];
  if (numbers.length === 3) return numbers[0] * 3600 + numbers[1] * 60 + numbers[2];
  return numbers[0] * 3600 + numbers[1] * 60 + numbers[2] + numbers[3] / rate;
}

// ------------------------------------------------------------
// Timeline ruler
// pixelsPerSecond is the zoom level. This chooses how many
// seconds apart the marks are, so labels never overlap.
// ------------------------------------------------------------
const RULER_STEPS = [
  0.04, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600
];

export function getRulerStep(pixelsPerSecond, minLabelSpacing = 80) {
  const pps = Number(pixelsPerSecond);
  if (!Number.isFinite(pps) || pps <= 0) return 1;

  for (const step of RULER_STEPS) {
    if (step * pps >= minLabelSpacing) return step;
  }
  return RULER_STEPS[RULER_STEPS.length - 1];
}

// Text above a ruler mark. Small steps show decimals.
export function formatRulerLabel(seconds, step = 1) {
  if (step < 1) return formatDuration(seconds, 1);
  return formatDuration(seconds, 0);
}

// Builds every mark the ruler must draw between two times.
// Returns: [{ time, major, label }]
export function buildRulerMarks(startSeconds, endSeconds, pixelsPerSecond) {
  const step = getRulerStep(pixelsPerSecond);
  const start = Math.max(0, safeSeconds(startSeconds));
  const end = Math.max(start, safeSeconds(endSeconds));

  const marks = [];
  const first = Math.floor(start / step);
  const last = Math.ceil(end / step);

  // Safety limit so a very small step can never freeze the editor
  if (last - first > 2000) return marks;

  for (let i = first; i <= last; i += 1) {
    const time = Math.round(i * step * 1000) / 1000;
    marks.push({
      time,
      major: i % 5 === 0,
      label: i % 5 === 0 ? formatRulerLabel(time, step) : ''
    });
  }
  return marks;
}
