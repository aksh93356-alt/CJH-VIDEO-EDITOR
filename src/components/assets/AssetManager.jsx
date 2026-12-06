// ============================================================
// CJH VIDEO EDITOR - Asset manager (the "Assets" window)
//
// Tab "Online packs":
//   - paste the address of your catalog.json and press Save
//   - Refresh loads the list of packs (needs internet)
//   - Download / Update installs a pack. After that it works
//     offline. A running download can be cancelled.
//   - Remove deletes an installed pack from this PC
//
// Tab "My library":
//   - Import your own stickers, fonts and music
//   - Music: "Add to timeline" puts it on an audio track at the
//     playhead
//   - Imported files can be removed. Files that came from a pack
//     are removed by removing the pack.
//
// Uses assetStore.js (File 62). Props:
//   open     true to show the window
//   onClose  called when the window should close
// The window cannot be closed while a download runs. Cancel first.
// ============================================================

import React, { useEffect, useState } from 'react';
import { X, Download, RefreshCw, Trash2, Upload, Plus, WifiOff } from 'lucide-react';

import { useAssetStore } from '../../store/assetStore';
import { useProjectStore } from '../../store/projectStore';
import { useTimelineStore } from '../../store/timelineStore';
import { formatFileSize } from '../../utils/fileHelpers';
import { formatDuration } from '../../utils/timeFormat';

const TYPE_LABELS = {
  sticker: 'Stickers',
  font: 'Fonts',
  music: 'Music',
  effect: 'Effects',
  transition: 'Transitions',
  template: 'Templates'
};

const LIBRARY_SECTIONS = [
  { type: 'sticker', title: 'Stickers', list: 'stickers' },
  { type: 'font', title: 'Fonts', list: 'fonts' },
  { type: 'music', title: 'Music', list: 'music' }
];

function Message({ message }) {
  if (!message) return null;
  return (
    <div
      className={`toast toast-${message.kind}`}
      style={{ animation: 'none', maxWidth: 'none', marginBottom: 'var(--space-3)' }}
    >
      {message.text}
    </div>
  );
}

// ------------------------------------------------------------
// Tab 1: online packs
// ------------------------------------------------------------
function OnlineTab() {
  const catalogUrl = useAssetStore((s) => s.catalogUrl);
  const catalog = useAssetStore((s) => s.catalog);
  const catalogLoaded = useAssetStore((s) => s.catalogLoaded);
  const downloading = useAssetStore((s) => s.downloading);

  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  const store = () => useAssetStore.getState();
  const urlText = draft !== null ? draft : catalogUrl;

  const refresh = async () => {
    setMessage(null);
    setLoading(true);
    const result = await store().fetchCatalog();
    setLoading(false);
    if (!result.ok) setMessage({ kind: 'error', text: result.message });
    else if (result.count === 0) setMessage({ kind: 'warning', text: 'The catalog has no packs.' });
  };

  const saveUrl = async () => {
    setMessage(null);
    const result = await store().setCatalogUrl(urlText);
    if (!result.ok) {
      setMessage({ kind: 'error', text: result.message });
      return;
    }
    setDraft(null);
    setMessage({ kind: 'success', text: urlText.trim() ? 'Address saved.' : 'Address removed.' });
  };

  const install = async (pack) => {
    setMessage(null);
    const result = await store().installPack(pack.type, pack.id);
    if (!result.ok) setMessage({ kind: 'error', text: result.message });
    else if (result.cancelled) setMessage({ kind: 'warning', text: 'The download was cancelled.' });
    else {
      setMessage({
        kind: 'success',
        text: `"${pack.name}" installed (${result.count} ${result.count === 1 ? 'file' : 'files'}). It now works offline.`
      });
    }
  };

  const remove = async (pack) => {
    if (!window.confirm(`Remove the pack "${pack.name}" from this computer?`)) return;
    const result = await store().removePack(pack.type, pack.id);
    if (!result.ok) setMessage({ kind: 'error', text: result.message });
  };

  const busy = Boolean(downloading);

  return (
    <>
      {!online && (
        <div
          className="toast toast-warning row"
          style={{ animation: 'none', maxWidth: 'none', marginBottom: 'var(--space-3)' }}
        >
          <WifiOff size={14} />
          <span>You are offline. Downloads need internet. Installed packs still work.</span>
        </div>
      )}

      <div className="section">
        <div className="section-title">
          <span>Catalog address</span>
        </div>
        <div className="row">
          <input
            className="input"
            type="text"
            placeholder="https://raw.githubusercontent.com/you/cjh-assets/main/catalog.json"
            value={urlText}
            onChange={(e) => setDraft(e.target.value)}
            disabled={busy}
          />
          <button className="btn" onClick={saveUrl} disabled={busy || draft === null}>
            Save
          </button>
          <button
            className="btn btn-primary"
            onClick={refresh}
            disabled={busy || loading || !catalogUrl || !online}
          >
            <RefreshCw size={14} className={loading ? 'anim-spin' : ''} /> Refresh
          </button>
        </div>
        <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)', marginTop: 6 }}>
          Only paste an address you made or trust. Each pack is checked against a checksum
          before it is installed.
        </div>
      </div>

      <Message message={message} />

      {!catalogUrl ? (
        <div className="empty-state" style={{ height: 'auto', padding: 'var(--space-5)' }}>
          <div className="empty-state-title">No catalog yet</div>
          <div>
            The editor works fully offline without one. To download packs, host a catalog.json
            file and paste its address above.
          </div>
        </div>
      ) : !catalogLoaded ? (
        <div className="empty-state" style={{ height: 'auto', padding: 'var(--space-5)' }}>
          <div>Press Refresh to load the list of packs.</div>
        </div>
      ) : catalog.length === 0 ? (
        <div className="empty-state" style={{ height: 'auto', padding: 'var(--space-5)' }}>
          <div>The catalog has no packs.</div>
        </div>
      ) : (
        <div className="column" style={{ gap: 'var(--space-3)' }}>
          {catalog.map((pack) => {
            const active = downloading && downloading.type === pack.type && downloading.id === pack.id;
            const installed = pack.installedVersion !== null;
            return (
              <div key={`${pack.type}/${pack.id}`} className="section" style={{ padding: 'var(--space-3) 0' }}>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="row">
                      <strong>{pack.name}</strong>
                      <span className="badge">{TYPE_LABELS[pack.type] || pack.type}</span>
                      {installed && !pack.updateAvailable && (
                        <span className="badge badge-success">Installed</span>
                      )}
                      {pack.updateAvailable && <span className="badge badge-warning">Update</span>}
                    </div>
                    {pack.description && (
                      <div className="text-secondary" style={{ fontSize: 'var(--font-size-sm)' }}>
                        {pack.description}
                      </div>
                    )}
                    <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                      Version {pack.version}
                      {pack.size > 0 && <> , {formatFileSize(pack.size)}</>}
                    </div>
                  </div>

                  {!active && (
                    <div className="row">
                      {installed && (
                        <button className="btn btn-icon" onClick={() => remove(pack)} disabled={busy} title="Remove from this computer">
                          <Trash2 size={15} />
                        </button>
                      )}
                      {(!installed || pack.updateAvailable) && (
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => install(pack)}
                          disabled={busy || !online}
                        >
                          <Download size={13} /> {installed ? 'Update' : 'Download'}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {active && (
                  <div style={{ marginTop: 'var(--space-2)' }}>
                    <div className="progress">
                      <div className="progress-bar" style={{ width: `${downloading.percent}%` }} />
                    </div>
                    <div className="progress-label">
                      <span>
                        {downloading.stage === 'unpacking' ? 'Unpacking...' : `${downloading.percent.toFixed(0)} %`}
                      </span>
                      <button className="btn btn-sm" onClick={() => useAssetStore.getState().cancelDownload()}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------
// Tab 2: my library
// ------------------------------------------------------------
function LibraryTab() {
  const stickers = useAssetStore((s) => s.stickers);
  const fonts = useAssetStore((s) => s.fonts);
  const music = useAssetStore((s) => s.music);
  const installedPacks = useAssetStore((s) => s.installedPacks);
  const lists = { stickers, fonts, music };

  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  const store = () => useAssetStore.getState();

  const handleImport = async (type) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await store().importAssets(type);
    setBusy(false);
    if (!result.ok) setMessage({ kind: 'error', text: result.message });
    else if (!result.canceled) {
      if (result.errors.length > 0) {
        setMessage({ kind: 'warning', text: result.errors.slice(0, 3).join(' ') });
      } else if (result.added === 0) {
        setMessage({ kind: 'warning', text: 'Those files were already in your library.' });
      } else {
        setMessage({ kind: 'success', text: `${result.added} imported.` });
      }
    }
  };

  const handleRemove = async (type, item) => {
    if (!window.confirm(`Remove "${item.name}" from the library?`)) return;
    const result = await store().removeAsset(type, item.key);
    if (!result.ok) setMessage({ kind: 'error', text: result.message });
  };

  // Imports the music file into the project library, then puts it on the timeline
  const addMusic = async (item) => {
    if (!window.cjh) return;
    setMessage(null);
    try {
      const result = await window.cjh.invoke('media:import', { paths: [item.path] });
      if (!result || !result.ok || !result.items || result.items.length === 0) {
        const reason = result && result.errors && result.errors[0] && result.errors[0].message;
        throw new Error(reason || 'The music file could not be read.');
      }
      const project = useProjectStore.getState();
      const added = project.addMedia(result.items);
      const media =
        added[0] ||
        project.project.media.find((m) => m.path.toLowerCase() === item.path.toLowerCase());
      if (!media) throw new Error('The music could not be added to the library.');

      const clipId = useTimelineStore.getState().addMediaClip(media, {
        start: useTimelineStore.getState().playhead
      });
      setMessage(
        clipId
          ? { kind: 'success', text: `"${item.name}" was added to the timeline.` }
          : { kind: 'warning', text: 'There was no room for it on the timeline.' }
      );
    } catch (error) {
      setMessage({ kind: 'error', text: error.message });
    }
  };

  const removePack = async (pack) => {
    if (!window.confirm(`Remove the pack "${pack.name}" from this computer?`)) return;
    const result = await store().removePack(pack.type, pack.id);
    if (!result.ok) setMessage({ kind: 'error', text: result.message });
  };

  return (
    <>
      <Message message={message} />

      {LIBRARY_SECTIONS.map(({ type, title, list }) => {
        const items = lists[list];
        return (
          <div className="section" key={type}>
            <div className="section-title">
              <span>
                {title} ({items.length})
              </span>
              <button className="btn btn-sm" onClick={() => handleImport(type)} disabled={busy}>
                <Upload size={13} /> Import
              </button>
            </div>

            {items.length === 0 ? (
              <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
                Nothing here yet.
              </div>
            ) : (
              <div style={{ maxHeight: 170, overflowY: 'auto' }}>
                {items.map((item) => (
                  <div key={item.key} className="field-row" style={{ marginBottom: 2 }}>
                    <span
                      className="grow"
                      style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      title={item.name}
                    >
                      {item.name}
                    </span>
                    <span className="badge">{item.source === 'downloaded' ? 'Pack' : 'Yours'}</span>
                    {type === 'music' && (
                      <button className="btn btn-sm" onClick={() => addMusic(item)} title="Add to the timeline at the playhead">
                        <Plus size={13} /> Add
                      </button>
                    )}
                    {item.source === 'imported' && (
                      <button className="btn btn-icon btn-sm" onClick={() => handleRemove(type, item)} title="Remove">
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}

      <div className="section" style={{ borderBottom: 'none' }}>
        <div className="section-title">
          <span>Installed packs ({installedPacks.length})</span>
        </div>
        {installedPacks.length === 0 ? (
          <div className="text-muted" style={{ fontSize: 'var(--font-size-xs)' }}>
            No packs installed.
          </div>
        ) : (
          installedPacks.map((pack) => (
            <div key={`${pack.type}/${pack.id}`} className="field-row">
              <span className="grow">
                {pack.name}{' '}
                <span className="text-muted">
                  ({TYPE_LABELS[pack.type] || pack.type}, v{pack.version}, {pack.count} files)
                </span>
              </span>
              <button className="btn btn-icon btn-sm" onClick={() => removePack(pack)} title="Remove pack">
                <Trash2 size={13} />
              </button>
            </div>
          ))
        )}
      </div>
    </>
  );
}

// ------------------------------------------------------------
// The window
// ------------------------------------------------------------
export default function AssetManager({ open, onClose }) {
  const [tab, setTab] = useState('online');
  const downloading = useAssetStore((s) => s.downloading);
  const busy = Boolean(downloading);

  useEffect(() => {
    if (!open) return undefined;
    useAssetStore.getState().loadPacks();
    const onKey = (event) => {
      if (event.key === 'Escape' && !useAssetStore.getState().downloading) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="dialog-overlay">
      <div className="dialog dialog-wide" style={{ height: '80vh' }}>
        <div className="dialog-header">
          <div className="dialog-title">Assets</div>
          <button
            className="btn btn-icon"
            onClick={onClose}
            disabled={busy}
            title={busy ? 'Cancel the download first' : 'Close'}
          >
            <X size={16} />
          </button>
        </div>

        <div className="tabs">
          <button className={`tab ${tab === 'online' ? 'tab-active' : ''}`} onClick={() => setTab('online')}>
            Online packs
          </button>
          <button className={`tab ${tab === 'library' ? 'tab-active' : ''}`} onClick={() => setTab('library')}>
            My library
          </button>
        </div>

        <div className="dialog-body">{tab === 'online' ? <OnlineTab /> : <LibraryTab />}</div>
      </div>
    </div>
  );
}
