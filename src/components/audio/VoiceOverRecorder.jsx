// ============================================================
// CJH VIDEO EDITOR - Voice-over recorder
//   1. Choose your microphone (and press "Test" to see the level).
//   2. Move the playhead to where the voice-over should start.
//   3. Press Record. After a 3 second countdown, recording begins.
//      With "Play the video while recording" on, the timeline
//      plays so you can speak in time with the picture.
//   4. Press Stop. The recording is sent to the main process
//      (media:saveRecording, File 51), converted to WAV, added to
//      the media library, and placed on an audio track at the
//      point where you started.
//
// The microphone is only open while testing or recording, never
// the rest of the time.
//
// Use headphones when recording while the video plays. Otherwise
// the microphone also records the sound from your speakers.
//
// Needs the voice-over command from File 51 and the microphone
// permission already allowed in electron/main.js.
// ============================================================

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Square, X, RefreshCw } from 'lucide-react';

import { useProjectStore } from '../../store/projectStore';
import { useTimelineStore } from '../../store/timelineStore';
import { formatDuration } from '../../utils/timeFormat';

const COUNTDOWN_SECONDS = 3;

// Best format the browser can record (the main process converts it to WAV)
function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const options = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'];
  return options.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

// A clear sentence for the most common microphone problems
function describeError(error) {
  const name = error && error.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The microphone is blocked. In Windows open Settings, Privacy and security, Microphone, and allow desktop apps to use it.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No microphone was found. Plug one in or choose another one from the list.';
  }
  if (name === 'NotReadableError') {
    return 'The microphone is being used by another program. Close that program and try again.';
  }
  return (error && error.message) || 'The microphone could not be started.';
}

export default function VoiceOverRecorder() {
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState('');
  const [status, setStatus] = useState('idle'); // idle | countdown | recording | saving
  const [countdown, setCountdown] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [testing, setTesting] = useState(false);
  const [playAlong, setPlayAlong] = useState(true);
  const [message, setMessage] = useState(null); // { kind, text }

  const streamRef = useRef(null);
  const audioContextRef = useRef(null);
  const frameRef = useRef(0);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(0);
  const tokenRef = useRef(null); // cancels a running countdown
  const startAtRef = useRef(0); // playhead time where recording began
  const discardRef = useRef(false);

  // ----------------------------------------------------------
  // Level meter and microphone stream
  // ----------------------------------------------------------
  const stopMeter = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    frameRef.current = 0;
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    setLevel(0);
  }, []);

  const stopStream = useCallback(() => {
    stopMeter();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, [stopMeter]);

  const startMeter = useCallback((stream) => {
    try {
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      audioContextRef.current = context;

      const samples = new Uint8Array(analyser.fftSize);
      let last = 0;
      const loop = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i += 1) {
          const value = (samples[i] - 128) / 128;
          sum += value * value;
        }
        const next = Math.min(1, Math.sqrt(sum / samples.length) * 3);
        if (Math.abs(next - last) > 0.01) {
          last = next;
          setLevel(next);
        }
        frameRef.current = requestAnimationFrame(loop);
      };
      loop();
    } catch {
      // the meter is only a help; recording works without it
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const inputs = all.filter((device) => device.kind === 'audioinput');
      setDevices(inputs);
      setDeviceId((current) =>
        current && inputs.some((device) => device.deviceId === current)
          ? current
          : inputs[0]
          ? inputs[0].deviceId
          : ''
      );
    } catch {
      setDevices([]);
    }
  }, []);

  // Opens the microphone. Throws when it cannot be used.
  const openStream = useCallback(async () => {
    stopStream();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false
      }
    });
    streamRef.current = stream;
    startMeter(stream);
    refreshDevices(); // names are only available after permission is given
    return stream;
  }, [deviceId, refreshDevices, startMeter, stopStream]);

  // ----------------------------------------------------------
  // Start: list the microphones, and keep the list up to date
  // ----------------------------------------------------------
  useEffect(() => {
    refreshDevices();
    if (!navigator.mediaDevices) return undefined;
    navigator.mediaDevices.addEventListener('devicechange', refreshDevices);
    return () => navigator.mediaDevices.removeEventListener('devicechange', refreshDevices);
  }, [refreshDevices]);

  // ----------------------------------------------------------
  // Leaving the panel or closing the editor: let go of everything
  // ----------------------------------------------------------
  useEffect(
    () => () => {
      if (tokenRef.current) tokenRef.current.cancelled = true;
      discardRef.current = true;
      clearInterval(timerRef.current);
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // already stopped
        }
      }
      stopStream();
    },
    [stopStream]
  );

  // ----------------------------------------------------------
  // Test the microphone (shows the level, records nothing)
  // ----------------------------------------------------------
  const handleTest = async () => {
    setMessage(null);
    if (testing) {
      stopStream();
      setTesting(false);
      return;
    }
    try {
      await openStream();
      setTesting(true);
    } catch (error) {
      setMessage({ kind: 'error', text: describeError(error) });
    }
  };

  // ----------------------------------------------------------
  // Finishing a recording: convert, import, place on the timeline
  // ----------------------------------------------------------
  const finishRecording = async (mimeType) => {
    clearInterval(timerRef.current);
    useTimelineStore.getState().setPlaying(false);
    stopStream();

    if (discardRef.current) {
      setStatus('idle');
      return;
    }

    setStatus('saving');
    try {
      const blob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' });
      chunksRef.current = [];
      const data = new Uint8Array(await blob.arrayBuffer());

      const result = await window.cjh.invoke('media:saveRecording', { data, mimeType });
      if (!result || !result.ok) {
        throw new Error((result && result.message) || 'The recording could not be saved.');
      }

      const added = useProjectStore.getState().addMedia(result.item);
      const media =
        added[0] ||
        useProjectStore.getState().project.media.find((item) => item.path === result.item.path);
      if (!media) throw new Error('The recording could not be added to the library.');

      const clipId = useTimelineStore
        .getState()
        .addMediaClip(media, { start: startAtRef.current });

      setMessage(
        clipId
          ? { kind: 'success', text: 'Voice-over added to the timeline.' }
          : {
              kind: 'warning',
              text: 'The recording was saved in your media library, but there was no room for it on the timeline.'
            }
      );
    } catch (error) {
      setMessage({ kind: 'error', text: error.message || 'The recording could not be saved.' });
    }
    setStatus('idle');
  };

  // ----------------------------------------------------------
  // Record (countdown first)
  // ----------------------------------------------------------
  const handleRecord = async () => {
    if (status !== 'idle') return;
    if (!window.cjh || typeof MediaRecorder === 'undefined') {
      setMessage({ kind: 'error', text: 'Recording only works inside the CJH VIDEO EDITOR app.' });
      return;
    }

    setMessage(null);
    setTesting(false);
    useTimelineStore.getState().setPlaying(false);

    let stream;
    try {
      stream = await openStream();
    } catch (error) {
      setMessage({ kind: 'error', text: describeError(error) });
      return;
    }

    // Countdown (Cancel stops it)
    const token = { cancelled: false };
    tokenRef.current = token;
    setStatus('countdown');
    for (let n = COUNTDOWN_SECONDS; n > 0; n -= 1) {
      setCountdown(n);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (token.cancelled) return;
    }

    // Recording
    try {
      const timeline = useTimelineStore.getState();
      startAtRef.current = timeline.playhead;
      discardRef.current = false;
      chunksRef.current = [];

      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => finishRecording(recorder.mimeType || mimeType);
      recorder.start(1000);

      const startedAt = performance.now();
      setElapsed(0);
      timerRef.current = setInterval(
        () => setElapsed((performance.now() - startedAt) / 1000),
        200
      );
      setStatus('recording');
      if (playAlong) timeline.setPlaying(true);
    } catch (error) {
      stopStream();
      setStatus('idle');
      setMessage({ kind: 'error', text: describeError(error) });
    }
  };

  const handleStop = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state === 'recording') recorder.stop();
  };

  // Cancel during the countdown, or throw away a running recording
  const handleCancel = () => {
    if (status === 'countdown') {
      if (tokenRef.current) tokenRef.current.cancelled = true;
      stopStream();
      setStatus('idle');
      return;
    }
    if (status === 'recording') {
      discardRef.current = true;
      handleStop();
    }
  };

  // ----------------------------------------------------------
  // What is shown
  // ----------------------------------------------------------
  const idle = status === 'idle';
  const meterOn = testing || status === 'countdown' || status === 'recording';

  return (
    <section className="panel">
      <div className="panel-body">
        <div className="section">
          <div className="section-title">
            <span>Microphone</span>
            <button
              className="btn btn-icon btn-sm"
              onClick={refreshDevices}
              disabled={!idle}
              title="Look for microphones again"
            >
              <RefreshCw size={13} />
            </button>
          </div>

          <div className="field-row">
            <select
              className="select"
              value={deviceId}
              disabled={!idle || testing}
              onChange={(event) => setDeviceId(event.target.value)}
            >
              {devices.length === 0 && <option value="">Default microphone</option>}
              {devices.map((device, index) => (
                <option key={device.deviceId || index} value={device.deviceId}>
                  {device.label || `Microphone ${index + 1}`}
                </option>
              ))}
            </select>
          </div>

          <div className="field-row">
            <div className="progress grow" title="Microphone level">
              <div
                className="progress-bar"
                style={{
                  width: `${meterOn ? Math.round(level * 100) : 0}%`,
                  transition: 'none',
                  background: level > 0.9 ? 'var(--danger)' : undefined
                }}
              />
            </div>
            <button
              className={`btn btn-sm ${testing ? 'btn-active' : ''}`}
              onClick={handleTest}
              disabled={!idle}
            >
              {testing ? 'Stop test' : 'Test'}
            </button>
          </div>
          <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
            Speak and watch the bar. If it turns red, you are too loud.
          </div>
        </div>

        <div className="section">
          <div className="section-title">
            <span>Record</span>
          </div>

          <div className="field-row">
            <span className="field-label" style={{ flex: '1 1 auto' }}>
              Play the video while recording
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={playAlong}
              className={`switch ${playAlong ? 'switch-on' : ''}`}
              onClick={() => setPlayAlong((value) => !value)}
              disabled={!idle}
            />
          </div>
          <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)', marginBottom: 12 }}>
            The recording starts where the playhead is now. Use headphones, or the microphone will
            also record your speakers.
          </div>

          {idle && (
            <button className="btn btn-primary btn-block" onClick={handleRecord}>
              <Mic size={15} /> Record
            </button>
          )}

          {status === 'countdown' && (
            <div className="column" style={{ alignItems: 'center' }}>
              <div style={{ fontSize: 48, fontWeight: 700, lineHeight: 1 }}>{countdown}</div>
              <div className="text-muted">Get ready...</div>
              <button className="btn btn-block" onClick={handleCancel}>
                <X size={15} /> Cancel
              </button>
            </div>
          )}

          {status === 'recording' && (
            <div className="column">
              <div className="row" style={{ justifyContent: 'center' }}>
                <span
                  className="status-dot"
                  style={{ background: 'var(--danger)', width: 10, height: 10 }}
                />
                <span className="timecode">Recording {formatDuration(elapsed, 1)}</span>
              </div>
              <button className="btn btn-danger btn-block" onClick={handleStop}>
                <Square size={14} /> Stop and add to timeline
              </button>
              <button className="btn btn-block" onClick={handleCancel}>
                <X size={15} /> Throw away
              </button>
            </div>
          )}

          {status === 'saving' && (
            <div className="row" style={{ justifyContent: 'center', padding: 'var(--space-3) 0' }}>
              <div className="spinner" />
              <span className="text-secondary">Saving the recording...</span>
            </div>
          )}
        </div>

        {message && (
          <div
            className={`toast toast-${message.kind}`}
            style={{ animation: 'none', maxWidth: 'none' }}
          >
            {message.text}
          </div>
        )}
      </div>
    </section>
  );
}
