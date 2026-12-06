// ============================================================
// CJH VIDEO EDITOR - Asset store
// Keeps the lists of installed stickers, fonts and music, the
// catalog of downloadable packs, and the progress of a download.
// Talks to electron/ipc/assetHandlers.js (File 61).
//
// Fonts: every font (imported or from a pack) is registered with
// the browser (FontFace), so text clips in the preview can use it
// by its family name. The Edit panel reads fontFamilies.
//
// Every action returns { ok: true, ... } or { ok: false, message }
// and never throws.
//
// Call loadAssets() once when the app starts (App.jsx).
// ============================================================

import { create } from 'zustand';
import { getPlayableUrl } from '../utils/fileHelpers';

const NOT_AVAILABLE = {
  ok: false,
  message: 'This only works inside the CJH VIDEO EDITOR app.'
};

// Kinds whose files you can import yourself
const LIST_NAMES = { sticker: 'stickers', font: 'fonts', music: 'music' };

// Fonts already registered with the browser (by asset key)
const registeredFonts = new Set();

async function registerFont(asset) {
  const family = asset.meta && asset.meta.family;
  if (!family || registeredFonts.has(asset.key)) return;

  try {
    const face = new FontFace(family, `url("${getPlayableUrl(asset.path)}")`);
    await face.load();
    document.fonts.add(face);
    registeredFonts.add(asset.key);
  } catch (error) {
    console.warn('Could not load font:', family, error);
  }
}

async function registerFonts(fonts) {
  await Promise.all(fonts.map(registerFont));
}

async function callList(type) {
  const result = await window.cjh.invoke('asset:list', { type });
  return result && result.ok ? result.items : [];
}

function sortByName(list) {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export const useAssetStore = create((set, get) => ({
  stickers: [],
  fonts: [],
  music: [],
  loaded: false,

  // Downloadable packs
  catalogUrl: '',
  catalog: [], // packs offered by the catalog
  catalogLoaded: false,
  installedPacks: [],
  downloading: null, // { type, id, stage, percent } while a download runs

  // Reads the lists from the database and registers the fonts
  loadAssets: async () => {
    if (!window.cjh) return;
    try {
      const [stickers, fonts, music] = await Promise.all([
        callList('sticker'),
        callList('font'),
        callList('music')
      ]);
      await registerFonts(fonts);
      set({ stickers, fonts, music, loaded: true });
    } catch (error) {
      console.warn('Could not load assets:', error);
      set({ loaded: true });
    }
    get().loadPacks();
  },

  // type: 'sticker', 'font' or 'music'. Shows the file picker.
  // Returns { ok, canceled, added, errors }
  importAssets: async (type) => {
    if (!window.cjh) return NOT_AVAILABLE;
    const listName = LIST_NAMES[type];
    if (!listName) return { ok: false, message: 'This kind of asset cannot be imported.' };

    try {
      const result = await window.cjh.invoke('asset:import', { type });
      if (!result || !result.ok) {
        return { ok: false, message: (result && result.message) || 'The import failed.' };
      }
      if (result.canceled) return { ok: true, canceled: true, added: 0, errors: [] };

      if (type === 'font') await registerFonts(result.items);

      const known = new Set(get()[listName].map((item) => item.key));
      const fresh = result.items.filter((item) => !known.has(item.key));
      set({ [listName]: sortByName([...get()[listName], ...fresh]) });

      return {
        ok: true,
        canceled: false,
        added: fresh.length,
        errors: (result.errors || []).map((item) => item.message)
      };
    } catch (error) {
      return { ok: false, message: error.message || 'The import failed.' };
    }
  },

  removeAsset: async (type, key) => {
    if (!window.cjh) return NOT_AVAILABLE;
    const listName = LIST_NAMES[type];
    if (!listName) return { ok: false, message: 'This kind of asset cannot be removed here.' };

    try {
      const result = await window.cjh.invoke('asset:remove', { type, key });
      if (!result || !result.ok) {
        return { ok: false, message: (result && result.message) || 'Could not remove it.' };
      }
      set({ [listName]: get()[listName].filter((item) => item.key !== key) });
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error.message || 'Could not remove it.' };
    }
  },

  // ----------------------------------------------------------
  // Catalog and packs
  // ----------------------------------------------------------

  // Reads the saved catalog address and the packs installed here
  loadPacks: async () => {
    if (!window.cjh) return;
    try {
      const [url, packs] = await Promise.all([
        window.cjh.invoke('asset:getCatalogUrl'),
        window.cjh.invoke('asset:listPacks')
      ]);
      set({
        catalogUrl: url && url.ok ? url.url : '',
        installedPacks: packs && packs.ok ? packs.items : []
      });
    } catch (error) {
      console.warn('Could not load packs:', error);
    }
  },

  // Saves the catalog address. An empty text clears it.
  setCatalogUrl: async (url) => {
    if (!window.cjh) return NOT_AVAILABLE;
    try {
      const result = await window.cjh.invoke('asset:setCatalogUrl', { url });
      if (!result || !result.ok) {
        return { ok: false, message: (result && result.message) || 'The address was not saved.' };
      }
      set({ catalogUrl: result.url, catalog: [], catalogLoaded: false });
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error.message || 'The address was not saved.' };
    }
  },

  // Downloads the list of packs (needs internet)
  fetchCatalog: async () => {
    if (!window.cjh) return NOT_AVAILABLE;
    try {
      const result = await window.cjh.invoke('asset:fetchCatalog');
      if (!result || !result.ok) {
        return { ok: false, message: (result && result.message) || 'The catalog could not be loaded.' };
      }
      set({ catalog: result.packs, catalogLoaded: true });
      return { ok: true, count: result.packs.length };
    } catch (error) {
      return { ok: false, message: error.message || 'The catalog could not be loaded.' };
    }
  },

  // Downloads and installs one pack. Progress is in "downloading".
  installPack: async (type, id) => {
    if (!window.cjh) return NOT_AVAILABLE;
    if (get().downloading) return { ok: false, message: 'A download is already running.' };

    set({ downloading: { type, id, stage: 'downloading', percent: 0 } });
    try {
      const result = await window.cjh.invoke('asset:installPack', { type, id });
      if (!result || !result.ok) {
        return { ok: false, message: (result && result.message) || 'The pack could not be installed.' };
      }
      if (result.cancelled) return { ok: true, cancelled: true };

      await get().loadAssets(); // new stickers, fonts and music appear, and fonts are registered
      await get().fetchCatalog(); // the pack is now marked as installed
      return { ok: true, cancelled: false, count: result.count };
    } catch (error) {
      return { ok: false, message: error.message || 'The pack could not be installed.' };
    } finally {
      set({ downloading: null });
    }
  },

  cancelDownload: async () => {
    if (!window.cjh) return;
    try {
      await window.cjh.invoke('asset:cancelDownload');
    } catch {
      // the install result reports what happened
    }
  },

  removePack: async (type, id) => {
    if (!window.cjh) return NOT_AVAILABLE;
    try {
      const result = await window.cjh.invoke('asset:removePack', { type, id });
      if (!result || !result.ok) {
        return { ok: false, message: (result && result.message) || 'The pack could not be removed.' };
      }
      await get().loadAssets();
      if (get().catalogLoaded) await get().fetchCatalog();
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error.message || 'The pack could not be removed.' };
    }
  }
}));

// Progress messages from the main process. This is started once,
// when the file is loaded, and lives as long as the editor.
if (typeof window !== 'undefined' && window.cjh) {
  window.cjh.on('asset:downloadProgress', (data) => {
    const current = useAssetStore.getState().downloading;
    if (current && current.type === data.type && current.id === data.id) {
      useAssetStore.setState({ downloading: { ...current, stage: data.stage, percent: data.percent } });
    }
  });
}

// Names of the fonts you can use in text clips
export const selectFontFamilies = (state) =>
  state.fonts.map((font) => (font.meta && font.meta.family) || font.name);
