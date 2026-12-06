// ============================================================
// CJH VIDEO EDITOR - Export dialog
//   1. Choose the size (480p to 4K), frame rate, codec, speed,
//      audio quality and, if you want, a custom bitrate.
//   2. Click Export, choose where to save the video.
//   3. Watch the progress bar. Cancel stops the export and
//      removes the unfinished file.
//   4. When it is done, open the folder or close the window.
//
// It builds the job with createExportPlan (src/engine/exportPlan.js,
// File 56) and runs it with export:start (electron/ipc/
// exportHandlers.js, File 57). Progress arrives on the channel
// "export:progress".
//
// Props:
//   open     true to show the dialog
//   onClose  called when the dialog should close
//
// While an export is running the dialog cannot be closed, so you
// never lose track of it. Use Cancel first.
// ============================================================

import React, { useEffect, useRef, useState } from 'react';
import { X, Download, FolderOpen, AlertTriangle, CheckCircle2 } from 'lucide-react';

import { useProjectStore } from '../../store/projectStore';
import { useTimelineStore } from '../../store/timelineStore';
import {
  EXPORT_HEIGHTS,
  EXPORT_FPS,
  VIDEO_CODECS,
  AUDIO_QUALITIES,
  ENCODE_SPEEDS,
  createExportPlan,
  getExportSize
} from '../../engine/exportPlan';
import { formatDuration, formatRemaining } from '../../utils/timeFormat';
import { formatFileSize } from '../../utils/fileHelpers';

const HEIGHT_LABELS = {
  480: '480p (SD)',
  720: '720p (HD)',
  1080: '1080p (Full HD)',
  1440: '1440p (2K)',
  2160: '2160p (4K)'
};

// The choices are remembered until the editor is closed
let lastOptions = null;

function defaultOptions(fps) {
  return {
    height: 1080,
    fps: EXPORT_FPS.includes(fps) ? fps : 30,
    codec: 'h264',
    speed: 'fast',
    audioQuality: 'high',
    customBitrate: false,
    bitrateKbps: 8000
  };
}

function Field({ label, children }) {
  return (
    <div className="field">
      <span className="text-secondary" style={{ fontSize: 'var(--font-size-sm)' }}>
        {label}
      </span>
      {children}
    </div>
  );
}

export default function ExportDialog({ open, onClose }) {
  const projectFps = useProjectStore((state) => state.project.settings.fps);
  const settings = useProjectStore((state) => state.project.settings);
  const projectName = useProjectStore((state) => state.project.name);
  const duration = useTimelineStore((state) =>
    state.clips.reduce((longest, clip) => Math.max(longest, clip.start + clip.duration), 0)
  );

  const [options, setOptions] = useState(() => lastOptions || defaultOptions(projectFps));
  const [bitrateText, setBitrateText] = useState(String((lastOptions || {}).bitrateKbps || 8000));
  const [status, setStatus] = useState('settings'); // settings | exporting | done | failed
  const [progress, setProgress] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [error, setError] = useState(null); // { message, log }
  const [info, setInfo] = useState(null); // result of a finished export
  const [notice, setNotice] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const mountedRef = useRef(true);
  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    []
  );

  // Progress messages from the main process
  useEffect(() => {
    if (!window.cjh) return undefined;
    return window.cjh.on('export:progress', (data) => {
      if (mountedRef.current) setProgress(data);
    });
  }, []);

  // Esc closes the dialog, but not while exporting
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape' && status !== 'exporting') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, status, onClose]);

  // Every time the dialog opens, start from the settings page
  useEffect(() => {
    if (open) {
      setStatus('settings');
      setProgress(null);
      setError(null);
      setInfo(null);
      setNotice('');
      setCancelling(false);
    }
  }, [open]);

  if (!open) return null;

  const change = (changes) => {
    setOptions((previous) => {
      const next = { ...previous, ...changes };
      lastOptions = next;
      return next;
    });
  };

  const size = getExportSize(settings, options.height);
  const bitrateValue = Number(bitrateText);
  const bitrateValid = Number.isFinite(bitrateValue) && bitrateValue >= 100 && bitrateValue <= 200000;
  const estimatedBytes =
    options.customBitrate && bitrateValid
      ? ((bitrateValue + 160) * 1000 * duration) / 8
      : 0;

  // ----------------------------------------------------------
  // Start
  // ----------------------------------------------------------
  const handleExport = async () => {
    if (!window.cjh) {
      setNotice('Exporting only works inside the CJH VIDEO EDITOR app.');
      return;
    }
    if (options.customBitrate && !bitrateValid) {
      setNotice('Enter a bitrate between 100 and 200000 kbps, or turn off the custom bitrate.');
      return;
    }
    setNotice('');
    useTimelineStore.getState().setPlaying(false);

    const plan = createExportPlan({
      height: options.height,
      fps: options.fps,
      codec: options.codec,
      speed: options.speed,
      audioQuality: options.audioQuality,
      bitrateKbps: options.customBitrate ? bitrateValue : 0
    });
    if (!plan.ok) {
      setNotice(plan.message);
      return;
    }

    let chosen;
    try {
      chosen = await window.cjh.invoke('export:chooseOutput', {
        suggestedName: projectName,
        extension: plan.extension
      });
    } catch (e) {
      setNotice(e.message || 'The save dialog failed.');
      return;
    }
    if (!chosen || !chosen.ok) {
      setNotice((chosen && chosen.message) || 'The save dialog failed.');
      return;
    }
    if (chosen.canceled) return;

    setWarnings(plan.warnings);
    setProgress({ percent: 0, seconds: 0, speed: 0, fps: 0, elapsed: 0, remaining: 0 });
    setCancelling(false);
    setStatus('exporting');

    let result;
    try {
      result = await window.cjh.invoke('export:start', {
        args: plan.args,
        filterScript: plan.filterScript,
        duration: plan.duration,
        outputPath: chosen.filePath,
        extension: plan.extension
      });
    } catch (e) {
      result = { ok: false, message: e.message || 'The export failed.' };
    }
    if (!mountedRef.current) return;

    if (result && result.ok && result.cancelled) {
      setStatus('settings');
      setNotice('The export was cancelled. No file was saved.');
    } else if (result && result.ok) {
      setInfo(result);
      setStatus('done');
    } else {
      setError({
        message: (result && result.message) || 'The export failed.',
        log: (result && result.log) || ''
      });
      setStatus('failed');
    }
  };

  const handleCancel = async () => {
    if (!window.cjh || cancelling) return;
    setCancelling(true);
    try {
      await window.cjh.invoke('export:cancel');
    } catch {
      // the export result will report what happened
    }
  };

  const handleShowFolder = () => {
    if (window.cjh && info && info.filePath) window.cjh.showInFolder(info.filePath);
  };

  // ----------------------------------------------------------
  // What is shown
  // ----------------------------------------------------------
  const exporting = status === 'exporting';
  const percent = progress ? Math.min(100, Math.max(0, progress.percent)) : 0;

  return (
    <div className="dialog-overlay">
      <div className="dialog" style={{ maxWidth: 560 }}>
        <div className="dialog-header">
          <div className="dialog-title">Export video</div>
          <button
            className="btn btn-icon"
            onClick={onClose}
            disabled={exporting}
            title={exporting ? 'Cancel the export first' : 'Close'}
          >
            <X size={16} />
          </button>
        </div>

        <div className="dialog-body">
          {status === 'settings' && (
            <>
              <div className="form-grid">
                <Field label="Size">
                  <select
                    className="select"
                    value={options.height}
                    onChange={(e) => change({ height: Number(e.target.value) })}
                  >
                    {EXPORT_HEIGHTS.map((height) => (
                      <option key={height} value={height}>
                        {HEIGHT_LABELS[height]}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label="Frame rate">
                  <select
                    className="select"
                    value={options.fps}
                    onChange={(e) => change({ fps: Number(e.target.value) })}
                  >
                    {EXPORT_FPS.map((fps) => (
                      <option key={fps} value={fps}>
                        {fps} fps
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label="Video format (codec)">
                  <select
                    className="select"
                    value={options.codec}
                    onChange={(e) => change({ codec: e.target.value })}
                  >
                    {VIDEO_CODECS.map((codec) => (
                      <option key={codec.id} value={codec.id}>
                        {codec.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label="Speed or quality">
                  <select
                    className="select"
                    value={options.speed}
                    onChange={(e) => change({ speed: e.target.value })}
                  >
                    {ENCODE_SPEEDS.map((speed) => (
                      <option key={speed.id} value={speed.id}>
                        {speed.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label="Audio quality">
                  <select
                    className="select"
                    value={options.audioQuality}
                    onChange={(e) => change({ audioQuality: e.target.value })}
                  >
                    {AUDIO_QUALITIES.map((quality) => (
                      <option key={quality.id} value={quality.id}>
                        {quality.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label="Video bitrate">
                  <div className="row">
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={options.customBitrate}
                        onChange={(e) => change({ customBitrate: e.target.checked })}
                      />
                      Custom
                    </label>
                    {options.customBitrate && (
                      <>
                        <input
                          className="input input-number"
                          type="text"
                          inputMode="numeric"
                          value={bitrateText}
                          onChange={(e) => {
                            setBitrateText(e.target.value);
                            const n = Number(e.target.value);
                            if (Number.isFinite(n) && n >= 100) change({ bitrateKbps: n });
                          }}
                        />
                        <span className="text-muted">kbps</span>
                      </>
                    )}
                  </div>
                </Field>
              </div>

              <div className="section" style={{ borderBottom: 'none', marginTop: 'var(--space-3)' }}>
                <div className="field-row">
                  <span className="field-label">Result</span>
                  <span className="mono">
                    {size.width} x {size.height}, {options.fps} fps, {formatDuration(duration)}
                  </span>
                </div>
                {estimatedBytes > 0 && (
                  <div className="field-row">
                    <span className="field-label">File size</span>
                    <span className="mono">about {formatFileSize(estimatedBytes)}</span>
                  </div>
                )}
                <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                  Without a custom bitrate, the quality is set automatically (constant quality).
                  {options.height >= 1440 && (
                    <>
                      {' '}
                      <strong>
                        {options.height === 2160 ? '4K' : '2K'} on an older computer can take many
                        times the length of the video.
                      </strong>{' '}
                      Keep the speed on Fast, and leave the PC alone while it works.
                    </>
                  )}
                </div>
              </div>

              {notice && (
                <div
                  className="toast toast-warning"
                  style={{ animation: 'none', maxWidth: 'none', marginTop: 'var(--space-3)' }}
                >
                  {notice}
                </div>
              )}
            </>
          )}

          {exporting && (
            <div className="column" style={{ gap: 'var(--space-3)' }}>
              <div>
                <div className="progress">
                  <div className="progress-bar" style={{ width: `${percent}%` }} />
                </div>
                <div className="progress-label">
                  <span>{cancelling ? 'Cancelling...' : `${percent.toFixed(1)} %`}</span>
                  <span>
                    {progress && progress.remaining > 0
                      ? `${formatRemaining(progress.remaining)} left`
                      : 'Calculating time left...'}
                  </span>
                </div>
              </div>

              <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                {progress && progress.elapsed > 0 && <>Elapsed {formatRemaining(progress.elapsed)}. </>}
                {progress && progress.speed > 0 && <>Speed {progress.speed.toFixed(2)}x. </>}
                {progress && progress.fps > 0 && <>{Math.round(progress.fps)} frames per second.</>}
              </div>

              {warnings.length > 0 && (
                <div className="toast toast-warning" style={{ animation: 'none', maxWidth: 'none' }}>
                  <div className="row" style={{ alignItems: 'flex-start' }}>
                    <AlertTriangle size={14} style={{ flex: '0 0 auto', marginTop: 2 }} />
                    <div className="column" style={{ gap: 4 }}>
                      {warnings.map((text, index) => (
                        <div key={index}>{text}</div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                Keep the editor open. Your computer will not go to sleep while exporting.
              </div>
            </div>
          )}

          {status === 'done' && info && (
            <div className="column" style={{ alignItems: 'center', textAlign: 'center' }}>
              <CheckCircle2 size={40} style={{ color: 'var(--success)' }} />
              <div className="empty-state-title">Your video is ready</div>
              <div className="text-secondary" style={{ wordBreak: 'break-all' }}>
                {info.filePath}
              </div>
              <div className="text-muted">
                {formatFileSize(info.size)}, made in {formatRemaining(info.seconds)}
              </div>
              {warnings.length > 0 && (
                <div
                  className="toast toast-warning"
                  style={{ animation: 'none', maxWidth: 'none', textAlign: 'left' }}
                >
                  {warnings.map((text, index) => (
                    <div key={index}>{text}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {status === 'failed' && error && (
            <div className="column">
              <div className="toast toast-error" style={{ animation: 'none', maxWidth: 'none' }}>
                {error.message}
              </div>
              {error.log && (
                <>
                  <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                    Technical details (copy this and send it to get help):
                  </div>
                  <textarea
                    className="textarea mono"
                    readOnly
                    value={error.log}
                    style={{ minHeight: 160, fontSize: 'var(--font-size-xs)' }}
                    onFocus={(e) => e.target.select()}
                  />
                </>
              )}
            </div>
          )}
        </div>

        <div className="dialog-footer">
          {status === 'settings' && (
            <>
              <button className="btn" onClick={onClose}>
                Close
              </button>
              <button className="btn btn-primary" onClick={handleExport} disabled={duration <= 0}>
                <Download size={15} /> Export...
              </button>
            </>
          )}

          {exporting && (
            <button className="btn btn-danger" onClick={handleCancel} disabled={cancelling}>
              {cancelling ? 'Cancelling...' : 'Cancel export'}
            </button>
          )}

          {status === 'done' && (
            <>
              <button className="btn" onClick={handleShowFolder}>
                <FolderOpen size={15} /> Show in folder
              </button>
              <button className="btn btn-primary" onClick={onClose}>
                Done
              </button>
            </>
          )}

          {status === 'failed' && (
            <>
              <button className="btn" onClick={onClose}>
                Close
              </button>
              <button className="btn btn-primary" onClick={() => setStatus('settings')}>
                Back to settings
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
