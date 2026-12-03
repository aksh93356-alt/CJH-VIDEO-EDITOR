// ============================================================
// CJH VIDEO EDITOR - Stickers panel
//   - Import stickers: shows a file picker (PNG, JPG, GIF, WebP).
//     The files are copied into the editor's own folder, so they
//     keep working offline.
//   - Click a sticker: adds it to the timeline at the playhead,
//     on a sticker track (created if needed).
//   - Select a sticker and click the bin to remove it from the
//     library. Stickers already on the timeline are not touched.
//
// The list comes from assetStore.js (File 47). Adding to the
// timeline uses addStickerClip from timelineStore.js.
// ============================================================

import React, { useState } from 'react';
import { Upload, Trash2, Sticker } from 'lucide-react';

import { useAssetStore } from '../../store/assetStore';
import { useTimelineStore } from '../../store/timelineStore';
import { getPlayableUrl } from '../../utils/fileHelpers';

export default function StickerPanel() {
  const stickers = useAssetStore((state) => state.stickers);
  const loaded = useAssetStore((state) => state.loaded);

  const [selectedKey, setSelectedKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState([]);

  const handleImport = async () => {
    if (busy) return;
    setBusy(true);
    setMessages([]);
    const result = await useAssetStore.getState().importAssets('sticker');
    setBusy(false);

    if (!result.ok) {
      setMessages([result.message]);
    } else if (!result.canceled) {
      const list = [...result.errors];
      if (result.added === 0 && result.errors.length === 0) {
        list.push('Those stickers were already in your library.');
      }
      setMessages(list.slice(0, 5));
    }
  };

  const handleAdd = (sticker) => {
    setSelectedKey(sticker.key);
    const id = useTimelineStore.getState().addStickerClip({
      path: sticker.path,
      name: sticker.name
    });
    if (!id) setMessages(['The sticker could not be added to the timeline.']);
  };

  const handleRemove = async () => {
    if (!selectedKey) return;
    const sticker = stickers.find((item) => item.key === selectedKey);
    if (!sticker) return;

    const used = useTimelineStore
      .getState()
      .clips.some((clip) => clip.type === 'sticker' && clip.sticker && clip.sticker.path === sticker.path);
    const text = used
      ? `Remove "${sticker.name}" from the library? It is used on the timeline, and those clips will lose their picture. Remove it anyway?`
      : `Remove "${sticker.name}" from the library?`;
    if (!window.confirm(text)) return;

    const result = await useAssetStore.getState().removeAsset('sticker', sticker.key);
    if (!result.ok) setMessages([result.message]);
    setSelectedKey(null);
  };

  return (
    <section className="panel" onClick={() => setSelectedKey(null)}>
      <div className="media-actions" onClick={(event) => event.stopPropagation()}>
        <button className="btn btn-primary grow" onClick={handleImport} disabled={busy}>
          <Upload size={15} />
          {busy ? 'Importing...' : 'Import stickers'}
        </button>
        <button
          className="btn btn-icon"
          onClick={handleRemove}
          disabled={!selectedKey}
          title="Remove the selected sticker from the library"
        >
          <Trash2 size={15} />
        </button>
      </div>

      {messages.length > 0 && (
        <div
          className="toast toast-warning"
          style={{ margin: 'var(--space-3)', animation: 'none', maxWidth: 'none' }}
          onClick={(event) => event.stopPropagation()}
        >
          {messages.map((text, index) => (
            <div key={index}>{text}</div>
          ))}
        </div>
      )}

      <div className="panel-body">
        {!loaded ? (
          <div className="empty-state">
            <div className="spinner" />
          </div>
        ) : stickers.length === 0 ? (
          <div className="empty-state">
            <Sticker size={28} />
            <div className="empty-state-title">No stickers yet</div>
            <div>
              Import your own PNG images (a transparent background works best). Ready-made
              sticker packs can be downloaded later.
            </div>
          </div>
        ) : (
          <div className="effects-grid">
            {stickers.map((sticker) => (
              <button
                key={sticker.key}
                className={`effect-card ${selectedKey === sticker.key ? 'effect-card-active' : ''}`}
                title={`${sticker.name} (click to add to the timeline)`}
                onClick={(event) => {
                  event.stopPropagation();
                  handleAdd(sticker);
                }}
              >
                <div className="effect-thumb">
                  <img src={getPlayableUrl(sticker.path)} alt="" draggable={false} />
                </div>
                <div className="effect-name">{sticker.name}</div>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
