// ============================================================
// CJH VIDEO EDITOR - Main screen (App shell)
// Draws the editor layout: top toolbar, left media library,
// center preview player, right side panels, bottom timeline
// and the status bar.
//
// New in this version:
//   - An Assets button in the toolbar that opens the Asset
//     manager (AssetManager.jsx): download packs, import your
//     own stickers, fonts and music.
//
// Earlier features are unchanged: Open, Save, Save as, recent
// projects, autosave, crash recovery, shortcuts, stickers,
// fonts, effects, animation, voice-over, audio mixer, export
// and messages.
// ============================================================

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Undo2,
  Redo2,
  FilePlus2,
  FolderOpen,
  Save,
  FileDown,
  ChevronDown,
  Scissors,
  Trash2,
  Type,
  FileType,
  Package,
  Download
} from 'lucide-react';

import MediaLibrary from './components/media/MediaLibrary';
import PreviewPlayer from './components/preview/PreviewPlayer';
import Timeline from './components/timeline/Timeline';
import PropertiesPanel from './components/properties/PropertiesPanel';
import EffectsPanel from './components/properties/EffectsPanel';
import KeyframeEditor from './components/properties/KeyframeEditor';
import StickerPanel from './components/assets/StickerPanel';
import AssetManager from './components/assets/AssetManager';
import VoiceOverRecorder from './components/audio/VoiceOverRecorder';
import AudioMixer from './components/audio/AudioMixer';
import ExportDialog from './components/export/ExportDialog';
import useShortcuts from './hooks/useShortcuts';
import useAutosave from './hooks/useAutosave';
import { useProjectStore, selectProjectName, selectIsDirty } from './store/projectStore';
import { useTimelineStore, selectSelectedClipIds } from './store/timelineStore';
import { useAssetStore } from './store/assetStore';
import {
  useHistoryStore,
  startHistoryTracking,
  selectCanUndo,
  selectCanRedo
} from './store/historyStore';
import {
  startNewProject,
  openProject,
  openProjectPath,
  saveProject,
  saveProjectAs,
  findAutosaves,
  recoverAutosave,
  discardAutosave
} from './utils/projectActions';

// ------------------------------------------------------------
// Project name (click, type, press Enter)
// ------------------------------------------------------------
function ProjectName() {
  const name = useProjectStore(selectProjectName);
  const isDirty = useProjectStore(selectIsDirty);
  const [draft, setDraft] = useState(null);

  const commit = () => {
    if (draft !== null) useProjectStore.getState().setProjectName(draft);
    setDraft(null);
  };

  return (
    <div className="row" title="Project name (click to rename)">
      <input
        className="input"
        type="text"
        value={draft !== null ? draft : name}
        style={{ width: 200, height: 26 }}
        maxLength={120}
        onFocus={(event) => event.target.select()}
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
      {isDirty && (
        <span className="text-muted" title="Unsaved changes">
          *
        </span>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Recent projects menu
// ------------------------------------------------------------
function RecentMenu({ onResult }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const wrapperRef = useRef(null);

  const load = async () => {
    if (!window.cjh) return;
    try {
      const result = await window.cjh.invoke('project:getRecent');
      setItems(result && result.ok ? result.items : []);
    } catch {
      setItems([]);
    }
  };

  const toggle = () => {
    if (!open) load();
    setOpen((value) => !value);
  };

  // Close when clicking elsewhere
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  const openRecent = async (item) => {
    setOpen(false);
    onResult(await openProjectPath(item.path), `Opened ${item.name}`);
  };

  const clearList = async () => {
    setOpen(false);
    if (window.cjh) await window.cjh.invoke('project:clearRecent');
  };

  return (
    <div ref={wrapperRef} style={{ position: 'relative' }}>
      <button className="btn btn-tool" onClick={toggle} title="Recent projects">
        <ChevronDown size={18} />
        <span>Recent</span>
      </button>

      {open && (
        <div
          className="context-menu"
          style={{ position: 'absolute', top: '100%', left: 0, minWidth: 260 }}
        >
          {items.length === 0 && (
            <div className="text-muted" style={{ padding: '6px 8px' }}>
              No recent projects yet
            </div>
          )}
          {items.map((item) => (
            <button
              key={item.path}
              className="context-menu-item"
              disabled={!item.exists}
              title={item.path}
              onClick={() => openRecent(item)}
            >
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  maxWidth: 220
                }}
              >
                {item.name}
              </span>
              {!item.exists && <span className="context-menu-shortcut">missing</span>}
            </button>
          ))}
          {items.length > 0 && (
            <>
              <div className="context-menu-divider" />
              <button className="context-menu-item" onClick={clearList}>
                Clear list
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Top toolbar
// ------------------------------------------------------------
function Toolbar({ onResult, onImportFont, onAssets, onExport }) {
  const canUndo = useHistoryStore(selectCanUndo);
  const canRedo = useHistoryStore(selectCanRedo);
  const selectedIds = useTimelineStore(selectSelectedClipIds);

  const handleNew = () => {
    if (startNewProject()) onResult({ ok: true }, 'New project started');
  };
  const handleOpen = async () => onResult(await openProject(), 'Project opened');
  const handleSave = async () => onResult(await saveProject(), 'Project saved');
  const handleSaveAs = async () => onResult(await saveProjectAs(), 'Project saved');

  const handleSplit = () => useTimelineStore.getState().splitAtPlayhead();
  const handleDelete = () => useTimelineStore.getState().deleteClips(selectedIds);
  const handleAddText = () => useTimelineStore.getState().addTextClip();

  return (
    <header className="toolbar">
      <div className="toolbar-brand">
        <div className="toolbar-logo">C</div>
        <span>CJH VIDEO EDITOR</span>
      </div>

      <div className="toolbar-group">
        <button className="btn btn-tool" onClick={handleNew} title="New project">
          <FilePlus2 size={18} />
          <span>New</span>
        </button>
        <button className="btn btn-tool" onClick={handleOpen} title="Open project (Ctrl+O)">
          <FolderOpen size={18} />
          <span>Open</span>
        </button>
        <RecentMenu onResult={onResult} />
        <button className="btn btn-tool" onClick={handleSave} title="Save project (Ctrl+S)">
          <Save size={18} />
          <span>Save</span>
        </button>
        <button
          className="btn btn-tool"
          onClick={handleSaveAs}
          title="Save as a new file (Ctrl+Shift+S)"
        >
          <FileDown size={18} />
          <span>Save as</span>
        </button>
      </div>

      <div className="toolbar-divider" />

      <div className="toolbar-group">
        <button
          className="btn btn-tool"
          onClick={() => useHistoryStore.getState().undo()}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
        >
          <Undo2 size={18} />
          <span>Undo</span>
        </button>
        <button
          className="btn btn-tool"
          onClick={() => useHistoryStore.getState().redo()}
          disabled={!canRedo}
          title="Redo (Ctrl+Y)"
        >
          <Redo2 size={18} />
          <span>Redo</span>
        </button>
      </div>

      <div className="toolbar-divider" />

      <div className="toolbar-group">
        <button className="btn btn-tool" onClick={handleSplit} title="Split at playhead (S)">
          <Scissors size={18} />
          <span>Split</span>
        </button>
        <button
          className="btn btn-tool"
          onClick={handleDelete}
          disabled={selectedIds.length === 0}
          title="Delete selected clips (Delete)"
        >
          <Trash2 size={18} />
          <span>Delete</span>
        </button>
        <button className="btn btn-tool" onClick={handleAddText} title="Add text at playhead (T)">
          <Type size={18} />
          <span>Text</span>
        </button>
        <button
          className="btn btn-tool"
          onClick={onImportFont}
          title="Import your own font (TTF or OTF) for text clips"
        >
          <FileType size={18} />
          <span>Font</span>
        </button>
        <button
          className="btn btn-tool"
          onClick={onAssets}
          title="Assets: download packs, import stickers, fonts and music"
        >
          <Package size={18} />
          <span>Assets</span>
        </button>
      </div>

      <div className="toolbar-spacer" />

      <ProjectName />

      <button className="btn btn-primary" onClick={onExport} title="Export video (Ctrl+E)">
        <Download size={16} />
        Export
      </button>
    </header>
  );
}

// ------------------------------------------------------------
// Right side: Edit, Effects, Animate, Stickers, Record, Audio
// All panels stay mounted and only one is shown, so each panel
// remembers its own state (for example Effects or Transitions).
// ------------------------------------------------------------
const RIGHT_TABS = [
  { id: 'properties', label: 'Edit', Panel: PropertiesPanel },
  { id: 'effects', label: 'Effects', Panel: EffectsPanel },
  { id: 'animate', label: 'Animate', Panel: KeyframeEditor },
  { id: 'stickers', label: 'Stickers', Panel: StickerPanel },
  { id: 'record', label: 'Record', Panel: VoiceOverRecorder },
  { id: 'audio', label: 'Audio', Panel: AudioMixer }
];

function RightPanel() {
  const [tab, setTab] = useState('properties');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="tabs" style={{ borderBottom: '1px solid var(--border-default)' }}>
        {RIGHT_TABS.map((item) => (
          <button
            key={item.id}
            className={`tab ${tab === item.id ? 'tab-active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {RIGHT_TABS.map(({ id, Panel }) => (
        <div key={id} style={{ flex: 1, minHeight: 0 }} className={tab === id ? '' : 'hidden'}>
          <Panel />
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------
// Crash recovery question (shown at startup)
// ------------------------------------------------------------
function RecoveryDialog({ items, onRecover, onDiscard, onClose }) {
  return (
    <div className="dialog-overlay">
      <div className="dialog">
        <div className="dialog-header">
          <div className="dialog-title">Recover your work?</div>
        </div>
        <div className="dialog-body">
          <p className="text-secondary" style={{ marginBottom: 'var(--space-3)' }}>
            The editor did not close normally last time. These automatic backups were found:
          </p>
          <div className="column">
            {items.map((item) => (
              <div key={item.projectId} className="row">
                <div className="grow" style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 600,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {item.name}
                  </div>
                  <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                    Saved {new Date(item.savedAt).toLocaleString()}
                  </div>
                </div>
                <button className="btn btn-primary btn-sm" onClick={() => onRecover(item)}>
                  Recover
                </button>
                <button className="btn btn-sm" onClick={() => onDiscard(item)}>
                  Discard
                </button>
              </div>
            ))}
          </div>
        </div>
        <div className="dialog-footer">
          <button className="btn" onClick={onClose}>
            Decide later
          </button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Bottom status bar
// ------------------------------------------------------------
function StatusBar({ autosave }) {
  const [info, setInfo] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);
  const clipCount = useTimelineStore((state) => state.clips.length);
  const mediaCount = useProjectStore((state) => state.project.media.length);

  useEffect(() => {
    if (window.cjh) {
      window.cjh.getInfo().then(setInfo).catch(() => {});
    }
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  return (
    <footer className="statusbar">
      <div className="statusbar-item">
        <span className={`status-dot ${online ? 'status-dot-online' : 'status-dot-offline'}`} />
        {online ? 'Online' : 'Offline mode'}
      </div>
      <div className="statusbar-item">{mediaCount} media files</div>
      <div className="statusbar-item">{clipCount} clips</div>
      {autosave.error ? (
        <div className="statusbar-item text-danger" title={autosave.error}>
          Autosave failed
        </div>
      ) : (
        autosave.lastAutosaveAt && (
          <div className="statusbar-item">
            Autosaved {new Date(autosave.lastAutosaveAt).toLocaleTimeString()}
          </div>
        )
      )}
      <div className="statusbar-spacer" />
      <div className="statusbar-item">{info ? `Version ${info.version}` : 'Version --'}</div>
    </footer>
  );
}

// ------------------------------------------------------------
// The whole editor
// ------------------------------------------------------------
export default function App() {
  const [toasts, setToasts] = useState([]);
  const [recoveries, setRecoveries] = useState([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const toastCounter = useRef(0);

  // Start recording undo/redo steps once, when the app opens
  useEffect(() => {
    const stop = startHistoryTracking();
    return stop;
  }, []);

  // Load the installed stickers, fonts and music once, when the app opens
  useEffect(() => {
    useAssetStore.getState().loadAssets();
  }, []);

  // Keyboard shortcuts and background autosave
  useShortcuts();
  const autosave = useAutosave();

  // ----------------------------------------------------------
  // Messages
  // ----------------------------------------------------------
  const showToast = useCallback((text, kind) => {
    toastCounter.current += 1;
    const id = toastCounter.current;
    setToasts((list) => [...list.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), 4500);
  }, []);

  // Shows the result of New, Open or Save. Stays silent when the
  // user closed a dialog without choosing.
  const handleResult = useCallback(
    (result, successText) => {
      if (!result) return;
      if (!result.ok) showToast(result.message || 'Something went wrong.', 'error');
      else if (!result.canceled && successText) showToast(successText, 'success');
    },
    [showToast]
  );

  // ----------------------------------------------------------
  // Export and Assets windows
  // ----------------------------------------------------------
  const openExport = useCallback(() => {
    if (useTimelineStore.getState().getTimelineDuration() <= 0) {
      showToast('Add a clip to the timeline before exporting.', 'warning');
      return;
    }
    useTimelineStore.getState().setPlaying(false);
    setExportOpen(true);
  }, [showToast]);

  const closeExport = useCallback(() => setExportOpen(false), []);

  const openAssets = useCallback(() => {
    useTimelineStore.getState().setPlaying(false);
    setAssetsOpen(true);
  }, []);

  const closeAssets = useCallback(() => setAssetsOpen(false), []);

  // ----------------------------------------------------------
  // Import a font (toolbar button)
  // ----------------------------------------------------------
  const handleImportFont = useCallback(async () => {
    const result = await useAssetStore.getState().importAssets('font');
    if (!result.ok) {
      showToast(result.message || 'The font could not be imported.', 'error');
      return;
    }
    if (result.canceled) return;

    if (result.added > 0) {
      showToast(
        result.added === 1 ? 'Font imported.' : `${result.added} fonts imported.`,
        'success'
      );
    } else if (result.errors.length === 0) {
      showToast('That font was already in your library.', 'warning');
    }
    for (const message of result.errors.slice(0, 2)) showToast(message, 'error');
  }, [showToast]);

  // ----------------------------------------------------------
  // Ctrl+S, Ctrl+Shift+S, Ctrl+O, Ctrl+E
  // (These work even while typing in a text box.)
  // ----------------------------------------------------------
  useEffect(() => {
    const onKeyDown = async (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.repeat) return;
      const key = event.key.toLowerCase();

      if (key === 's') {
        event.preventDefault();
        handleResult(
          event.shiftKey ? await saveProjectAs() : await saveProject(),
          'Project saved'
        );
      } else if (key === 'o') {
        event.preventDefault();
        handleResult(await openProject(), 'Project opened');
      } else if (key === 'e') {
        event.preventDefault();
        openExport();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleResult, openExport]);

  // ----------------------------------------------------------
  // After a crash: look for autosaves when the editor starts
  // ----------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    findAutosaves().then((items) => {
      if (!cancelled && items.length > 0) setRecoveries(items);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRecover = async (item) => {
    const result = await recoverAutosave(item.projectId);
    if (result.ok) {
      setRecoveries([]);
      showToast('Project recovered. Save it to keep it.', 'success');
    } else {
      showToast(result.message || 'The autosave could not be recovered.', 'error');
    }
  };

  const handleDiscard = async (item) => {
    await discardAutosave(item.projectId);
    setRecoveries((list) => list.filter((entry) => entry.projectId !== item.projectId));
  };

  return (
    <div className="app">
      <Toolbar
        onResult={handleResult}
        onImportFont={handleImportFont}
        onAssets={openAssets}
        onExport={openExport}
      />

      <div className="app-body" style={{ flexDirection: 'column' }}>
        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          <div style={{ width: 300, flex: '0 0 300px', borderRight: '1px solid var(--border-default)' }}>
            <MediaLibrary />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <PreviewPlayer />
          </div>
          <div style={{ width: 400, flex: '0 0 400px', borderLeft: '1px solid var(--border-default)' }}>
            <RightPanel />
          </div>
        </div>

        <div
          style={{
            height: 300,
            flex: '0 0 300px',
            borderTop: '1px solid var(--border-default)'
          }}
        >
          <Timeline />
        </div>
      </div>

      <StatusBar autosave={autosave} />

      <ExportDialog open={exportOpen} onClose={closeExport} />
      <AssetManager open={assetsOpen} onClose={closeAssets} />

      {recoveries.length > 0 && (
        <RecoveryDialog
          items={recoveries}
          onRecover={handleRecover}
          onDiscard={handleDiscard}
          onClose={() => setRecoveries([])}
        />
      )}

      <div className="toast-container">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.kind || 'info'}`}>
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}
